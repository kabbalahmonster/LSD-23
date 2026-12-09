/**
 * The Working Memory map (13-corruption.md "Seeing inside"): all 64 KB as a 256 × 256 grid, one
 * cell per byte, one row per 256 bytes (so every region of map.ts is a horizontal band).
 *
 *  - Clean bytes are dim, with a faint texture of their value.
 *  - Damaged bytes (different from the baseline) glow hot.
 *  - Healing bytes (back to baseline) fade out through mint.
 *  - Live regions (DAC, scratch) are never "damaged": they show their data as a quiet shimmer.
 *  - Evt.damage samples sparkle for a moment.
 *
 * Cheap by construction: `scan()` re-reads only a few rows per frame (a full pass every ~16
 * frames), writes into a preallocated ImageData, and keeps a 64 × 64 max-pooled bloom layer that
 * is drawn scaled up with smoothing for the glow. No per-frame allocation.
 */
import { MEM_SIZE, REGIONS, R } from '../../memory/map';

export const MAP_SIDE = 256;
const BLOOM_SIDE = 64;
const HEAL_S = 1.4;
const SPARKS = 32;
const SPARK_MS = 700;

/** Cell states. */
const CLEAN = 0;
const DAMAGED = 1;
const HEALING = 2;

export class MemMap {
  readonly img: HTMLCanvasElement;
  readonly bloom: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly bg: CanvasRenderingContext2D;
  private readonly data: ImageData;
  private readonly bloomData: ImageData;
  private readonly px: Uint32Array;
  private readonly bpx: Uint32Array;
  private readonly base = new Uint8Array(MEM_SIZE);
  private readonly state = new Uint8Array(MEM_SIZE);
  private readonly heat = new Float32Array(MEM_SIZE);
  private readonly live = new Uint8Array(MAP_SIDE);
  private readonly rowAt = new Float64Array(MAP_SIDE);
  private readonly bloomMax = new Float32Array(BLOOM_SIDE);
  private readonly sparkA = new Int32Array(SPARKS).fill(-1);
  private readonly sparkT = new Float64Array(SPARKS);
  private sparkN = 0;
  private cursor = 0;
  private hasBase = false;
  private hasClean = false;
  private rebaseAt = Infinity;
  private dirty = true;
  private lo = 0;
  private hi = MAP_SIDE;
  /** Bytes currently damaged (healing regions only). */
  damaged = 0;

  constructor() {
    this.img = document.createElement('canvas');
    this.img.width = this.img.height = MAP_SIDE;
    this.bloom = document.createElement('canvas');
    this.bloom.width = this.bloom.height = BLOOM_SIDE;
    this.g = this.img.getContext('2d')!;
    this.bg = this.bloom.getContext('2d')!;
    this.data = this.g.createImageData(MAP_SIDE, MAP_SIDE);
    this.bloomData = this.bg.createImageData(BLOOM_SIDE, BLOOM_SIDE);
    this.px = new Uint32Array(this.data.data.buffer);
    this.bpx = new Uint32Array(this.bloomData.data.buffer);
    for (const r of REGIONS) if (!r.heals) for (let row = r.start >> 8; row < r.end >> 8; row++) this.live[row] = 1;
  }

  /**
   * The reference: the Sim's Clean Image (never a guess from live memory, which may already be damaged, and
   * which legitimate edits move). Asked for when X-Ray opens, after a rewrite, and every couple of seconds.
   */
  setClean(clean: Uint8Array): void {
    if (clean.length < MEM_SIZE) return;
    this.base.set(clean.subarray(0, MEM_SIZE));
    this.hasBase = true;
    this.hasClean = true;
    this.rebaseAt = Infinity;
  }

  /** Re-take the baseline soon (after a Dimension load or chip swap rewrites the Clean Image). */
  rebaseSoon(now: number, delayMs = 300): void {
    this.rebaseAt = now + delayMs;
  }

  /** Forget the baseline (memory went away or was replaced). */
  reset(): void {
    this.hasBase = false;
    this.hasClean = false;
    this.state.fill(0);
    this.heat.fill(0);
    this.damaged = 0;
    this.touch(0, MAP_SIDE);
  }

  private touch(lo: number, hi: number): void {
    if (!this.dirty) {
      this.lo = lo;
      this.hi = hi;
    } else {
      this.lo = Math.min(this.lo, lo);
      this.hi = Math.max(this.hi, hi);
    }
    this.dirty = true;
  }

  /** A sampled Corruption hit (Evt.damage). */
  damage(addr: number, now: number): void {
    const a = addr & 0xffff;
    const i = this.sparkN++ % SPARKS;
    this.sparkA[i] = a;
    this.sparkT[i] = now;
    if (this.hasBase && !this.live[a >> 8]) {
      if (this.state[a] !== DAMAGED) this.damaged++;
      this.state[a] = DAMAGED;
      this.heat[a] = 1;
      this.px[a] = rgba(255, 150, 120);
      this.touch(a >> 8, (a >> 8) + 1);
    }
  }

  /** Re-read `rows` rows of memory (in blocks of 4, for the bloom pool). */
  scan(mem: Uint8Array | null, now: number, rows = 16): void {
    if (!mem || mem.length < MEM_SIZE) return;
    // Live memory is the reference only until the Clean Image arrives (and on a Sim that can't send one).
    if (this.hasClean) this.rebaseAt = Infinity;
    else if (!this.hasBase || now >= this.rebaseAt) {
      this.base.set(mem.subarray(0, MEM_SIZE));
      if (!this.hasBase) {
        this.state.fill(0);
        this.heat.fill(0);
        this.damaged = 0;
      } else {
        // Anything that was glowing fades out as healing; the new baseline is the clean truth.
        for (let a = 0; a < MEM_SIZE; a++) if (this.state[a] === DAMAGED) this.state[a] = HEALING;
        this.damaged = 0;
      }
      const first = !this.hasBase;
      this.hasBase = true;
      this.rebaseAt = Infinity;
      if (first) rows = MAP_SIDE; // paint the whole map once, then trickle
    }
    const blocks = Math.max(1, rows >> 2);
    for (let b = 0; b < blocks; b++) {
      const row0 = this.cursor;
      this.cursor = (this.cursor + 4) & (MAP_SIDE - 1);
      this.bloomMax.fill(0);
      for (let r = row0; r < row0 + 4; r++) this.scanRow(mem, r, now);
      this.touch(row0, row0 + 4);
      const by = row0 >> 2;
      for (let bx = 0; bx < BLOOM_SIDE; bx++) {
        const h = this.bloomMax[bx];
        // Hot pink-amber halo, alpha carries the heat (premultiplied-ish in RGBA little-endian).
        const al = Math.min(255, (h * 230) | 0);
        this.bpx[by * BLOOM_SIDE + bx] = (al << 24) | (0x60 << 16) | (0x5a << 8) | 0xff;
      }
    }
  }

  private scanRow(mem: Uint8Array, row: number, now: number): void {
    const dt = this.rowAt[row] > 0 ? Math.min(1, (now - this.rowAt[row]) / 1000) : 0;
    this.rowAt[row] = now;
    const a0 = row << 8;
    const px = this.px;
    if (this.live[row]) {
      // Live data: a quiet teal shimmer of the byte values. Never "damage".
      const dac = a0 >= R.dac.start && a0 < R.dac.end;
      for (let c = 0; c < MAP_SIDE; c++) {
        const v = mem[a0 + c];
        const l = 10 + (v >> 3);
        px[a0 + c] = dac ? rgba(l >> 1, l + 6, l + 4) : rgba(l >> 1, (l >> 1) + 2, l);
      }
      return;
    }
    const base = this.base;
    const st = this.state;
    const heat = this.heat;
    const bm = this.bloomMax;
    for (let c = 0; c < MAP_SIDE; c++) {
      const a = a0 + c;
      const v = mem[a];
      let s = st[a];
      if (v !== base[a]) {
        if (s !== DAMAGED) {
          this.damaged++;
          st[a] = s = DAMAGED;
        }
        heat[a] = 1;
      } else if (s === DAMAGED) {
        this.damaged--;
        st[a] = s = HEALING;
      }
      if (s === HEALING) {
        const h = heat[a] - dt / HEAL_S;
        if (h <= 0) {
          heat[a] = 0;
          st[a] = s = CLEAN;
        } else heat[a] = h;
      }
      if (s === CLEAN) {
        // Dim slate with a whisper of the value, so tables read as texture.
        const l = 9 + (v >> 4);
        px[a] = rgba(l, l + 3, l + 10);
      } else if (s === DAMAGED) {
        // Hot: magenta to amber by the new value's high bits.
        const k = v / 255;
        px[a] = rgba(255, (70 + 120 * k) | 0, (210 - 150 * k) | 0);
        if (bm[c >> 2] < 1) bm[c >> 2] = 1;
      } else {
        // Healing: mint fading back to slate.
        const h = heat[a];
        const l = 9 + (v >> 4);
        px[a] = rgba((l + (125 - l) * h) | 0, (l + 3 + (255 - l) * h * 0.85) | 0, (l + 10 + (207 - l) * h * 0.8) | 0);
        const bh = h * 0.35;
        if (bm[c >> 2] < bh) bm[c >> 2] = bh;
      }
    }
  }

  /** Push pending pixels to the canvases (once per frame at most). */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.g.putImageData(this.data, 0, 0, 0, this.lo, MAP_SIDE, this.hi - this.lo);
    this.bg.putImageData(this.bloomData, 0, 0);
  }

  /** Draw the map at (x, y) css px, `size` css px square. */
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, now: number, reduced: boolean): void {
    this.flush();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.92;
    ctx.drawImage(this.img, x, y, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.55;
    const pad = size / 64;
    ctx.drawImage(this.bloom, x - pad, y - pad, size + 2 * pad, size + 2 * pad);
    // Sparkles: a small plus at each sampled hit, fading.
    const cell = size / MAP_SIDE;
    const arm = Math.max(1.5, cell * 2);
    for (let i = 0; i < SPARKS; i++) {
      const a = this.sparkA[i];
      if (a < 0) continue;
      const k = (now - this.sparkT[i]) / SPARK_MS;
      if (k >= 1) {
        this.sparkA[i] = -1;
        continue;
      }
      const cx = x + ((a & 255) + 0.5) * cell;
      const cy = y + ((a >> 8) + 0.5) * cell;
      const al = reduced ? 0.6 * (1 - k) : 0.75 * (1 - k) * (0.75 + 0.25 * Math.cos(k * 9));
      ctx.globalAlpha = al;
      ctx.fillStyle = '#ffd6f4';
      ctx.fillRect(cx - arm, cy - 0.5, arm * 2, 1);
      ctx.fillRect(cx - 0.5, cy - arm, 1, arm * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false;
  }
}

/** Little-endian RGBA → Uint32 (opaque). */
function rgba(r: number, g: number, b: number): number {
  return (0xff << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}
