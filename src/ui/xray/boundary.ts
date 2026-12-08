/**
 * The boundary readout (18-lore.md "New design hooks"): a thin line of bits running clockwise
 * around the screen's perimeter, fed by the live world state.
 *
 * Bits never change in place. New bits enter at the top-left corner and the whole line moves
 * steadily, like a ticker, so it reads as data flowing on the edge, never as flicker (Safe Light).
 * The source is a word queue refilled from the snapshot: one FNV-1a hash per object (id, kind,
 * quantised position, units) plus the unit-owner mask from the Chip Report.
 *
 * Rendering is one 1-pixel-high strip canvas (rebuilt only when the line steps) blitted along the
 * four edges with four drawImage calls.
 */
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_MAX_OBJECTS, REPORT_UNITS_BASE } from '../../core/protocol';
import { Kind } from '../../core/types';

/** css px per strip pixel. Each bit is one strip pixel, followed by a gap pixel. */
const CELL = 2;
const THICK = 1;
const INSET = 1;
const WORDS = 96;

export class Boundary {
  private strip: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private img: ImageData | null = null;
  private px: Uint32Array | null = null;
  /** Ring of strip values: 0 gap, 1 zero bit, 2 one bit. */
  private cells = new Uint8Array(0);
  private head = 0;
  private n = 0;
  private acc = 0;
  private dirty = true;
  private words = new Uint32Array(WORDS);
  private wordN = 0;
  private wordI = 0;
  private bitI = 32;
  private cur = 0;
  private phase = 0;
  private wordsSinceSep = 0;
  private w = 0;
  private h = 0;
  private primed = false;

  constructor() {
    this.strip = document.createElement('canvas');
    this.strip.height = 1;
    this.g = this.strip.getContext('2d')!;
  }

  resize(w: number, h: number): void {
    const n = Math.max(8, Math.ceil((2 * (w + h)) / CELL));
    this.w = w;
    this.h = h;
    if (n === this.n) return;
    const old = this.cells;
    this.cells = new Uint8Array(n);
    for (let i = 0; i < Math.min(n, old.length); i++) this.cells[i] = old[(this.head + i) % old.length];
    this.head = 0;
    this.n = n;
    this.strip.width = n;
    this.img = this.g.createImageData(n, 1);
    this.px = new Uint32Array(this.img.data.buffer);
    this.dirty = true;
  }

  /** Refill the word queue from the world (call when a new snapshot arrives). */
  feed(snap: Float64Array, report: Float64Array | null): void {
    if (this.wordI < this.wordN) return; // still reading the last state
    let n = 0;
    const count = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
    for (let i = 0; i < count && n < WORDS - 2; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = snap[o + OF.kind];
      if (kind === Kind.Spark) continue; // too many, too fast
      const units = kind === Kind.Mass ? snap[o + OE.mass.units] : kind === Kind.String ? snap[o + OE.string.units] : kind === Kind.Stream ? snap[o + OE.stream.units] : 0;
      let hsh = 0x811c9dc5;
      hsh = fnv(hsh, snap[o + OF.id] | 0);
      hsh = fnv(hsh, kind | 0);
      hsh = fnv(hsh, Math.round(snap[o + OF.x] * 256));
      hsh = fnv(hsh, Math.round(snap[o + OF.y] * 256));
      hsh = fnv(hsh, units | 0);
      this.words[n++] = hsh >>> 0;
    }
    if (report) {
      let mask = 0;
      for (let i = 0; i < 23; i++) if (report[REPORT_UNITS_BASE + i] >= 0) mask |= 1 << i;
      this.words[n++] = mask >>> 0;
    }
    this.words[n++] = fnv(0x811c9dc5, Math.floor(snap[SH.beat] * 4)) >>> 0;
    this.wordN = n;
    this.wordI = 0;
    if (!this.primed && this.n > 0) {
      // First state: fill the whole perimeter at once, so the readout is never half-drawn.
      this.primed = true;
      for (let i = this.n - 1; i >= 0; i--) this.cells[i] = this.nextCell();
      this.dirty = true;
    }
  }

  private nextCell(): number {
    // Alternate bit, gap; three gaps between words.
    if (this.phase > 0) {
      this.phase--;
      return 0;
    }
    if (this.bitI >= 32) {
      if (this.wordN === 0) {
        this.phase = 1;
        return 1;
      }
      this.cur = this.words[this.wordI % this.wordN];
      this.wordI++;
      this.bitI = 0;
      if (++this.wordsSinceSep >= 1) {
        this.wordsSinceSep = 0;
        this.phase = 2;
        return 0;
      }
    }
    const b = (this.cur >>> (31 - this.bitI)) & 1;
    this.bitI++;
    this.phase = 1;
    return b ? 2 : 1;
  }

  /** Advance the line; `speed` in css px per second. */
  step(dtS: number, speed: number): number {
    if (this.n === 0) return 0;
    this.acc += (dtS * speed) / CELL;
    let steps = Math.floor(this.acc);
    if (steps > this.n) steps = this.n;
    this.acc -= Math.floor(this.acc);
    for (let s = 0; s < steps; s++) {
      this.head = (this.head - 1 + this.n) % this.n;
      this.cells[this.head] = this.nextCell();
    }
    if (steps > 0) this.dirty = true;
    return this.acc;
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number, rgb: [number, number, number]): void {
    if (!this.px || !this.img || this.n === 0) return;
    if (this.dirty) {
      this.dirty = false;
      const [r, g, b] = rgb;
      const lo = (0x10 << 24) | (b << 16) | (g << 8) | r;
      const hi = (0x4c << 24) | (b << 16) | (g << 8) | r;
      for (let i = 0; i < this.n; i++) {
        const v = this.cells[(this.head + i) % this.n];
        this.px[i] = v === 2 ? hi : v === 1 ? lo : 0;
      }
      this.g.putImageData(this.img, 0, 0);
    }
    const frac = this.acc * CELL;
    const w = this.w;
    const h = this.h;
    const topN = Math.ceil(w / CELL);
    const sideN = Math.ceil(h / CELL);
    ctx.imageSmoothingEnabled = false;
    // top → right → bottom → left (clockwise), each edge drawn in its own rotated frame.
    let s0 = 0;
    const edge = (len: number, ox: number, oy: number, cos: number, sin: number): void => {
      const n = Math.min(len, this.n - s0);
      if (n <= 0) return;
      ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, ox * dpr, oy * dpr);
      ctx.drawImage(this.strip, s0, 0, n, 1, frac, 0, n * CELL, THICK);
      s0 += len;
    };
    edge(topN, 0, INSET, 1, 0);
    edge(sideN, w - INSET, 0, 0, 1);
    edge(topN, w, h - INSET, -1, 0);
    edge(sideN, INSET, h, 0, -1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function fnv(h: number, v: number): number {
  let x = h;
  for (let k = 0; k < 4; k++) {
    x ^= (v >>> (k * 8)) & 0xff;
    x = Math.imul(x, 0x01000193);
  }
  return x >>> 0;
}
