/**
 * Prism's picture processor (17 §Prism): the world as two scrolling layers and a sprite list, composited one
 * scanline at a time into a 224-pixel-high indexed picture, exactly as the hardware it pretends to be.
 *
 *   Field layer (BG-B, back)  8 × 8 tiles from the pattern atlas: dithered light lingering round sounding matter,
 *                             the Bang's flood, and garbage tiles under Corruption. Scrolls per line (bass wobble).
 *   Ring layer  (BG-A, front) the chip's pattern RAM drawn as pixels: Pulses, Beat Rings, Strings, Streams, Void rims,
 *                             trails. Scrolls per line (the kick's scroll shock travels through it).
 *   Sprites (top)             Masses (stepped sizes), motes, Sparks, Pulsars, Visitors, pins, Void cores, cursors,
 *                             particles. AT MOST 23 ON ANY SCANLINE: Prism's 23. The rest of that line is not drawn.
 *
 * When a line overflows, the order in which sprites claim the 23 slots rotates (the old multiplexing trick), so a
 * crowded line flickers rather than losing the same sprite for good. Under Safe Light the rotation is slow.
 *
 * How Prism shows the sound (17 table):
 *   pitch → sprite wobble rate   loudness → palette brightness   harshness → palette cycling speed
 *   kick → per-line scroll shock   over budget → sprites flicker and vanish
 * Plus the shared return path (04): flashes light the sprite's palette up, echoes leave ghost rings, clipping splits
 * the colour at the edges (in the output shader), bass wobbles the field, timbre steps step the colour, Pressure 3
 * sharers take turns, Pressure 4 collapses the palette, silence lets the field and the trails fade to black.
 *
 * Output: `out`, one byte a pixel: bits 0..5 the colour (CRAM index), bit 6 shadow, bit 7 highlight.
 * Pure TypeScript, allocation-free in steady state (no GL, no DOM): tests and screenshots run it in Node.
 */
import { VState, Visitor } from '../../../visitors/types';
import { SH, OF, OE, Evt, RH, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { HDR } from '../../../memory/map';
import { CHAR_ROM } from '../../../ui/font/charrom';
import type { VideoFrame, ScreenInfo } from '../types';
import { PixelLattice, ShockFollow, followPoints, shiftGrid } from '../pixel-camera';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { harshStep, sharingIds, sharingTurn, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';
import { WorldRead, hash01, pitchOctaves } from '../world-read';
import { PT, BALLS, PRISM_TILES, PRISM_ATLAS_BYTES, BAYER, readAtlas, type Pattern } from './patterns';
import { CRAM, CRAM_SIZE, HUE, buildCram, buildShadeLut } from './cram';
import { mirrorXor } from './mirror';
import { ShockRings } from '../shock';
import { homeInView, seamCell, seamImages } from '../view-anchor';

/** Pixels along the short side (17: "About 224 pixels"). */
export const PRISM_SHORT = 224;
/** Prism's 23: sprites per scanline. */
export const SPRITES_PER_LINE = 23;
/** Largest hardware sprite (tiles per side); bigger patterns are built from several. */
const HW_TILES = 4;
const MAX_SPRITES = 320;
const PARTICLE_CAP = 128;
const PART = 8; // x, y, vx, vy, birth, life, hue, shift
/** Pitch → sprite wobble rate, Hz: half a sway a second at 55 Hz, one more per octave (17: pitch → sprite wobble rate). */
export const wobbleHz = (pitch: number): number => 0.5 + 1.1 * pitchOctaves(pitch);
/** Output bits. */
export const OUT_SHADOW = 0x40;
export const OUT_HILITE = 0x80;

/** Sprite modes. */
/** normal; hole (opaque true black); shadow / highlight (darken / brighten what's under it); dim (drawn in shadow: muted or dying matter). */
export const MODE = { normal: 0, hole: 1, shadow: 2, highlight: 3, dim: 4 } as const;

export interface PrismStats {
  /** Most sprites any line wanted (can exceed 23). */
  worstLine: number;
  /** Sprites that lost at least one line this frame. */
  dropped: number;
  /** Sprite-lines not drawn this frame. */
  droppedLines: number;
  sprites: number;
  /** Most sprites actually drawn on one line (never more than 23). */
  maxDrawn: number;
}

/** Stream energies (27) on Prism's ring layer: Plasma magenta, Fire ember, Lightning cyan, Acid green. */
const ENERGY_HUE = [Kind.Stream, Kind.Mass, Kind.Pulse, Kind.String];

export class PrismPPU {
  /** Stream energies (27): shapes plotted on the ring layer, in su through pxX / pxY (energy-shapes.ts). */
  private eCode: number = Kind.Stream;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I) => this.line(this.pxX(x0), this.pxY(y0), this.pxX(x1), this.pxY(y1), this.eCode, I, I),
    dot: (x, y, r, I) => {
      const R = r * this.S;
      const px = this.pxX(x);
      const py = this.pxY(y);
      this.plot(px, py, this.eCode, I);
      for (let k = 1; k <= Math.min(6, Math.floor(R)); k++) this.circle(px, py, k, this.eCode, I * (1 - (k / (R + 1)) * 0.5));
    },
    ring: (x, y, r, I) => this.circle(this.pxX(x), this.pxY(y), r * this.S, this.eCode, I),
    tone: (e) => {
      this.eCode = ENERGY_HUE[e] ?? Kind.Stream;
    },
  };

  /** Annihilation shock rings (22 §Collisions). */
  readonly shock = new ShockRings();
  /** The camera (26, N1): picture pixels at whole-number sizes on a world-anchored lattice (pixel-camera.ts). */
  readonly lat = new PixelLattice(PRISM_SHORT);
  private readonly shockFollow = new ShockFollow();
  /** The world's centre (Home) in this frame's view: where the Bang lands (26 N1, rule 1). */
  private readonly homeV = { x: 0, y: 0 };
  /** Ring copies across the field's seam (view-anchor.ts): offsets (su), the copy being drawn, its cell's half-size (px). */
  private readonly seam = new Float64Array(18);
  private readonly seamHalf: [number, number] = [0, 0];
  private seamOx = 0;
  private seamOy = 0;
  private clipHx = 0;
  private clipHy = 0;
  W = 1;
  H = 1;
  /** View position of the picture's left edge and top edge (su). */
  x0 = 0;
  yTop = 0;
  /** Picture pixels per view su (224 at Home). */
  S: number = PRISM_SHORT;
  /** Away from Home: the lattice phase of the dither (0..3) and of the 8 × 8 field tiles (0..7). 0 at Home. */
  private bx = 0;
  private by = 0;
  private tox = 0;
  private toy = 0;
  out = new Uint8Array(1);
  // Ring layer (BG-A): level and code per pixel. Codes 0..9 = hue, 16 + c = cycle colour c.
  private planeL = new Float32Array(1);
  private planeC = new Uint8Array(1);
  // Field layer (BG-B): energy, hue and tile per 8 × 8 cell.
  TC = 1;
  TR = 1;
  private tileE = new Float32Array(1);
  private tileHue = new Uint8Array(1);
  tileIdx = new Uint8Array(1);
  private rowHas = new Uint8Array(1);
  scrollA = new Int16Array(1);
  scrollB = new Int16Array(1);
  // Sprites, struct of arrays, in OAM order (lower index = in front).
  n = 0;
  private sx = new Int16Array(MAX_SPRITES);
  private sy = new Int16Array(MAX_SPRITES);
  private px0 = new Int16Array(MAX_SPRITES);
  private py0 = new Int16Array(MAX_SPRITES);
  private sw = new Uint8Array(MAX_SPRITES);
  private sh = new Uint8Array(MAX_SPRITES);
  readonly st0 = new Uint8Array(MAX_SPRITES);
  private stride = new Uint8Array(MAX_SPRITES);
  readonly sHue = new Uint8Array(MAX_SPRITES);
  private sShift = new Uint8Array(MAX_SPRITES);
  readonly sMode = new Uint8Array(MAX_SPRITES);
  private sSwap = new Uint8Array(MAX_SPRITES);
  private wobA = new Float32Array(MAX_SPRITES);
  private wobPh = new Float32Array(MAX_SPRITES);
  /** 0 = fixed in front (touch, Void cores), 1 = takes turns when a line is full. */
  private sCls = new Uint8Array(MAX_SPRITES);
  readonly sKind = new Int8Array(MAX_SPRITES);
  private sKey = new Float64Array(MAX_SPRITES);
  readonly sDropped = new Uint8Array(MAX_SPRITES);
  private lineSel = new Int16Array(SPRITES_PER_LINE);
  private order = new Int16Array(MAX_SPRITES);
  private prevA = new Map<number, number>();
  private prevB = new Map<number, number>();
  /** Multiplexing: the rotation of the claim order, and when it last turned. */
  private rot = 0;
  private rotWall = 0;
  private overflowed = false;
  // The colour RAM.
  readonly cram = new Uint16Array(CRAM_SIZE);
  readonly cramRGBA = new Uint8Array(CRAM_SIZE * 4);
  private xor = new Uint16Array(CRAM_SIZE);
  private lut = new Uint8Array(10 * 4 * 16);
  private cycle = 0;
  mirrorDiffs = 0;
  // The pattern atlas, live from Working Memory.
  readonly atlasRaw = new Uint8Array(PRISM_ATLAS_BYTES);
  readonly atlasPx = new Uint8Array(PRISM_TILES * 64);
  atlasChanged = true;
  readonly world = new WorldRead();
  readonly stats: PrismStats = { worstLine: 0, dropped: 0, droppedLines: 0, sprites: 0, maxDrawn: 0 };
  /** Edge colour split (clipping), output pixels. */
  split = 0;
  /** Particle density from the quality level (0 = off). */
  particleScale = 1;
  /** Bits per channel this frame (Crunch). */
  bits = 3;
  tearLine = -1;
  private parts = new Float32Array(PARTICLE_CAP * PART);
  private partCursor = 0;
  private wall = 0;
  private frameNo = 0;
  private shareIds = new Float64Array(48);
  private partner = new Int32Array(256);
  private lastTouchIds = new Float64Array(16).fill(-1);
  private lastTouchCount = 0;
  private glitch = 0;
  private stage = 0;
  private sinkBound = (type: number, x: number, y: number, st: number, id: number, kind: number) => this.onEvent(type, x, y, st, id, kind);
  /** The Swarm's motes churn on their own clock, which stops in Hold (motion 0) and slows for reduced motion. */
  private moteClock = 0;
  private readonly vp = { x: 0, y: 0 };

  constructor() {
    buildShadeLut(this.lut);
    readAtlas(null, this.atlasRaw, this.atlasPx);
  }

  /** Size the picture for a world of worldW × worldH su (short side = 1 = 224 px). */
  resize(worldW: number, worldH: number): void {
    this.S = PRISM_SHORT;
    this.bx = this.by = this.tox = this.toy = 0;
    const W = Math.max(1, Math.ceil(worldW * this.S - 1e-6));
    const H = Math.max(1, Math.ceil(worldH * this.S - 1e-6));
    this.x0 = -W / 2 / this.S;
    this.yTop = H / 2 / this.S;
    this.alloc(W, H, Math.ceil(H / 8));
  }

  /**
   * Lay the picture for this frame's screen and camera (26, N1). At Home: exactly `resize`. Away from it: picture
   * pixels are 1, 2 or 3 times their Home size on a lattice fixed to the world; the ring layer's trails, the field
   * tiles, the dither, particles, the panic sweep and shock rings all move with the world.
   */
  place(sc: ScreenInfo): void {
    const L = this.lat;
    L.update(sc);
    homeInView(sc, this.homeV);
    followPoints(this.parts, PARTICLE_CAP, PART, L.dx, L.dy);
    const Wd = this.world;
    Wd.panicX -= L.dx;
    Wd.panicY -= L.dy;
    Wd.kickX -= L.dx;
    Wd.kickY -= L.dy;
    if (L.home) {
      this.resize(sc.worldW, sc.worldH);
      return;
    }
    this.S = L.k;
    this.x0 = L.x0;
    this.yTop = L.yTop;
    this.bx = L.ix & 3;
    this.by = L.iy & 3;
    this.tox = L.ix & 7;
    this.toy = L.iy & 7;
    if (!this.alloc(L.w, L.h, Math.ceil(L.h / 8) + 1) && L.kept && (L.shiftX !== 0 || L.shiftY !== 0)) {
      shiftGrid(this.planeL, this.W, this.H, L.shiftX, L.shiftY);
      shiftGrid(this.planeC, this.W, this.H, L.shiftX, L.shiftY);
      // Tiles move when the lattice crosses a multiple of 8.
      const tx = Math.floor(L.ix / 8) - Math.floor((L.ix - L.shiftX) / 8);
      const ty = Math.floor(L.iy / 8) - Math.floor((L.iy - L.shiftY) / 8);
      shiftGrid(this.tileE, this.TC, this.TR, tx, ty);
      shiftGrid(this.tileHue, this.TC, this.TR, tx, ty);
    }
  }

  /** (Re)allocate the layers for a W × H picture with TR tile rows; false if they were already that size. */
  private alloc(W: number, H: number, TR: number): boolean {
    if (W === this.W && H === this.H && TR === this.TR) return false;
    this.W = W;
    this.H = H;
    const N = W * H;
    this.out = new Uint8Array(N);
    this.planeL = new Float32Array(N);
    this.planeC = new Uint8Array(N);
    this.TC = Math.ceil(W / 8) + 1;
    this.TR = TR;
    const T = this.TC * this.TR;
    this.tileE = new Float32Array(T);
    this.tileHue = new Uint8Array(T);
    this.tileIdx = new Uint8Array(T);
    this.rowHas = new Uint8Array(this.TR);
    this.scrollA = new Int16Array(H);
    this.scrollB = new Int16Array(H);
    return true;
  }

  /** World → picture pixel (floats). */
  pxX(x: number): number {
    return (x - this.x0) * this.S;
  }
  pxY(y: number): number {
    return (this.yTop - y) * this.S;
  }

  // ───────────────────────── ring layer ─────────────────────────

  /** Light one pixel of the ring layer. Same colour adds; a brighter different colour takes the pixel. */
  plot(x: number, y: number, code: number, L: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.W || iy >= this.H || !(L > 0.02)) return;
    const i = iy * this.W + ix;
    const cur = this.planeL[i];
    if (this.planeC[i] === code) this.planeL[i] = Math.min(1.6, Math.max(cur, L) + Math.min(cur, L) * 0.25);
    else if (L >= cur) {
      this.planeC[i] = code;
      this.planeL[i] = Math.min(1.6, L);
    }
  }

  /**
   * A circle on the ring layer. style: 0 solid, 1 dashed (rings that don't strike), 2 dotted (Beat Rings),
   * `thick` 2 doubles it (kicks), `mod` scales light per pixel (interference).
   */
  circle(cx: number, cy: number, R: number, code: number, L: number, style = 0, thick = 1, mod?: (x: number, y: number) => number, warp?: (a: number) => number): void {
    if (!(R > 0.4) || L < 0.02) return;
    if (cx + R < -2 || cx - R > this.W + 2 || cy + R < -2 || cy - R > this.H + 2) return;
    const steps = Math.min(4096, Math.ceil(Math.PI * 2 * (R + 2) * 1.15) + 8);
    // Rotate a unit vector step by step (no trig per pixel).
    const da = (Math.PI * 2) / steps;
    const cd = Math.cos(da);
    const sd = Math.sin(da);
    let ca = 1;
    let sa = 0;
    const W = this.W;
    const H = this.H;
    for (let k = 0; k < steps; k++) {
      const c0 = ca;
      const s0 = sa;
      ca = c0 * cd - s0 * sd;
      sa = c0 * sd + s0 * cd;
      if (style === 1 && k % 6 >= 3) continue;
      if (style === 2 && (k & 3) !== 0) continue;
      const r = warp ? R + warp(k * da) : R;
      const x = cx + c0 * r;
      const y = cy + s0 * r;
      if (x < -1.5 || y < -1.5 || x > W + 0.5 || y > H + 0.5) continue;
      // A copy across the seam keeps to its own cell, where it's the nearest copy (26 N1).
      if (this.clipHx > 0 && (Math.abs(x - cx) > this.clipHx || Math.abs(y - cy) > this.clipHy)) continue;
      const l = mod ? L * mod(x - this.seamOx * this.S, y + this.seamOy * this.S) : L;
      this.plot(x, y, code, l);
      if (thick > 1) this.plot(x + c0, y + s0, code, l * 0.85);
    }
  }

  /**
   * Ring copies across the field's seam (26 N1: wavefronts wrap with the field): list the copies of a ring at view
   * (x, y) su reaching `reach` su that show in the view. One, at (0, 0) and unclipped, while the field is closed.
   * Copies are ring-layer pixels, so they never take a sprite slot.
   */
  private seamBegin(sc: ScreenInfo, x: number, y: number, reach: number): number {
    seamCell(sc, this.seamHalf);
    return seamImages(x, y, reach, sc, this.seam);
  }
  /** Draw copy `i` next: its offset (su; x right, y up), and its cell as the clip in picture px (none while closed). */
  private seamAt(i: number): void {
    this.seamOx = this.seam[2 * i];
    this.seamOy = this.seam[2 * i + 1];
    this.clipHx = this.seamHalf[0] * this.S;
    this.clipHy = this.seamHalf[1] * this.S;
  }
  private seamEnd(): void {
    this.seamOx = this.seamOy = this.clipHx = this.clipHy = 0;
  }

  /** A line on the ring layer, with an optional sideways offset along it (vibration). */
  line(ax: number, ay: number, bx: number, by: number, code: number, L0: number, L1: number, off?: (u: number) => number, thick = 1): void {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.min(4096, Math.max(1, Math.ceil(len / 0.7)));
    const nx = len > 1e-6 ? -(by - ay) / len : 0;
    const ny = len > 1e-6 ? (bx - ax) / len : 1;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const o = off ? off(u) : 0;
      const x = ax + (bx - ax) * u + nx * o;
      const y = ay + (by - ay) * u + ny * o;
      const L = L0 + (L1 - L0) * u;
      this.plot(x, y, code, L);
      if (thick > 1) this.plot(x + nx, y + ny, code, L * 0.8);
    }
  }

  // ───────────────────────── field layer ─────────────────────────

  /** Light lingering on the void: energy into the 8 × 8 cells round a point (px). The brighter source takes the cell's hue. */
  field(x: number, y: number, R: number, hue: number, E: number): void {
    if (!(E > 0.01)) return;
    // Tile (c, r) covers picture px c·8 − tox .. (the lattice phase: 0 at Home).
    x += this.tox;
    y += this.toy;
    const c0 = Math.max(0, Math.floor((x - R) / 8));
    const c1 = Math.min(this.TC - 1, Math.floor((x + R) / 8));
    const r0 = Math.max(0, Math.floor((y - R) / 8));
    const r1 = Math.min(this.TR - 1, Math.floor((y + R) / 8));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const d = Math.hypot(c * 8 + 4 - x, r * 8 + 4 - y) / Math.max(1, R);
        if (d >= 1) continue;
        const e = E * (1 - d);
        const i = r * this.TC + c;
        if (e > this.tileE[i] * 0.6) this.tileHue[i] = hue;
        this.tileE[i] = Math.min(1.2, this.tileE[i] + e);
      }
    }
  }

  // ───────────────────────── sprites ─────────────────────────

  /**
   * Add a sprite (a pattern, centred on px cx, cy). Patterns bigger than 32 px become several hardware sprites, and
   * each one needs its own slot on every line it covers.
   */
  sprite(p: Pattern, cx: number, cy: number, hue: number, shift: number, mode: number, cls: number, key: number, kind: number, wobA = 0, wobPh = 0, swap = 0): void {
    const Wp = p.w * 8;
    const Hp = p.h * 8;
    const x = Math.round(cx - Wp / 2);
    const y = Math.round(cy - Hp / 2);
    if (x + Wp + 4 < 0 || y + Hp < 0 || x - 4 > this.W || y > this.H) return;
    for (let qy = 0; qy < p.h; qy += HW_TILES) {
      for (let qx = 0; qx < p.w; qx += HW_TILES) {
        const k = this.n;
        if (k >= MAX_SPRITES) return;
        this.n++;
        this.sx[k] = x + qx * 8;
        this.sy[k] = y + qy * 8;
        this.sw[k] = Math.min(HW_TILES, p.w - qx) * 8;
        this.sh[k] = Math.min(HW_TILES, p.h - qy) * 8;
        this.st0[k] = p.t0 + qy * p.w + qx;
        this.stride[k] = p.w;
        this.sHue[k] = hue;
        this.sShift[k] = Math.max(0, Math.min(3, shift | 0));
        this.sMode[k] = mode;
        this.sCls[k] = cls;
        this.sKind[k] = kind;
        this.sKey[k] = key * 16 + qy + qx / 4;
        this.wobA[k] = wobA;
        this.wobPh[k] = wobPh;
        this.sSwap[k] = swap;
      }
    }
  }

  /** Where the cycle palette has turned to (0..15). */
  get cyclePos(): number {
    return this.cycle;
  }

  /** This frame's sprites (diagnostics and tests; allocates). */
  get sprites(): Array<{ kind: number; hue: number; shift: number; mode: number; t0: number; dropped: boolean }> {
    const a = [];
    for (let k = 0; k < this.n; k++) a.push({ kind: this.sKind[k], hue: this.sHue[k], shift: this.sShift[k], mode: this.sMode[k], t0: this.st0[k], dropped: this.sDropped[k] > 0 });
    return a;
  }

  /** The smallest stepped ball at least as big as a diameter (px). */
  static ballFor(diameterPx: number): Pattern {
    for (const b of BALLS) if (b.w * 8 >= diameterPx * 0.92) return b;
    return BALLS[BALLS.length - 1];
  }

  // ───────────────────────── particles (sprites, within the limit) ─────────────────────────

  private burst(x: number, y: number, n: number, speed: number, hue: number, life: number): void {
    const count = Math.floor(n * this.particleScale);
    const d = this.parts;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      const o = this.partCursor * PART;
      this.partCursor = (this.partCursor + 1) % PARTICLE_CAP;
      d[o] = x;
      d[o + 1] = y;
      d[o + 2] = Math.cos(a) * s;
      d[o + 3] = Math.sin(a) * s;
      d[o + 4] = this.wall;
      d[o + 5] = life * (0.6 + Math.random() * 0.6);
      d[o + 6] = hue;
      d[o + 7] = 1;
    }
  }

  private onEvent(type: number, x: number, y: number, st: number, _id: number, kind: number): void {
    switch (type) {
      case Evt.flash:
        this.burst(x, y, 2 + 5 * st, 0.25 + 0.3 * st, kind, 0.45);
        break;
      case Evt.collision:
        this.burst(x, y, 4 + 6 * st, 0.4, HUE.white, 0.4);
        break;
      case Evt.fuse:
      case Evt.split:
        this.burst(x, y, 9, 0.35, kind, 0.6);
        break;
      case Evt.edgeHit:
        this.burst(x, y, 3 + 4 * st, 0.3, kind, 0.35);
        break;
      case Evt.bang:
        // From the world's centre (Home), where the World throws matter from (26 N1).
        for (let k = 0; k < 7; k++) this.burst(this.homeV.x, this.homeV.y, 9, 1.2, k, 1.2);
        break;
      default:
        break;
    }
  }

  // ───────────────────────── one frame ─────────────────────────

  /** Build the layers and sprite list for this frame, then composite every scanline. */
  build(f: VideoFrame): void {
    this.place(f.screen);
    this.wall = f.wall;
    this.frameNo++;
    const Wd = this.world;
    Wd.update(f, this.sinkBound);
    this.shock.update(f.fired, f.wall, f.reducedMotion);
    this.shockFollow.apply(this.shock, this.lat.dx, this.lat.dy);
    const s = f.snap;
    const rep = f.report;
    const n = Wd.n;
    const dt = f.dt;
    const rm = f.reducedMotion;
    const motion = (rm ? 0.25 : 1) * Wd.motionMul;
    this.moteClock = (this.moteClock + dt * motion) % 3600;
    const mem = f.memory;
    this.glitch = mem ? Math.min(1, (mem[HDR.videoGlitch] ?? 0) / 255) : 0;
    const snapStage = f.hasWorld ? s[SH.corruptionStage] | 0 : 0;
    this.stage = Math.max(0, Math.min(5, Math.max(snapStage, mem ? (mem[HDR.corruptionStage] ?? 0) % 6 : 0)));

    // The live pattern atlas and the colour RAM.
    if (readAtlas(mem, this.atlasRaw, this.atlasPx)) this.atlasChanged = true;
    this.mirrorDiffs = mirrorXor(mem, s, f.hasWorld, this.xor);
    const c = Math.max(0, Math.min(1, f.crunch));
    this.bits = c > 0.86 ? 1 : c > 0.62 ? 2 : 3;
    // Harshness → palette cycling speed. Streams flow at their base rate; harsh sound spins the palette.
    const cycleHz = 5 + 38 * Wd.harsh;
    this.cycle = (this.cycle + dt * cycleHz * Wd.motionMul) % CRAM.cycleSteps;
    const bAge = Wd.bangAge;
    const bang = bAge >= 0 && bAge < 0.9 ? Math.exp(-bAge * 4) : 0;
    buildCram(
      { palette: f.palette, loud: Wd.energy, cycle: this.cycle, bits: this.bits, collapse: Wd.collapse > 0.5, bangTint: bang * (f.safeLight ? 0.16 : 0.32), xor: this.mirrorDiffs > 0 ? this.xor : null },
      this.cram,
      this.cramRGBA,
    );
    this.split = Wd.clip;

    // Persistence: the ring layer leaves short trails, the field lingers with the audio decay (07 Background).
    const keepA = Math.exp((-dt * Wd.decayMul) / (0.022 + Wd.tau * 0.16));
    const keepB = Math.exp((-dt * Wd.decayMul) / (0.12 + Wd.tau * 1.6));
    const N = this.W * this.H;
    const pl = this.planeL;
    for (let i = 0; i < N; i++) {
      const L = pl[i];
      if (L === 0) continue;
      const k = L * keepA;
      pl[i] = k < 0.05 ? 0 : k;
    }
    const T = this.TC * this.TR;
    for (let i = 0; i < T; i++) {
      const e = this.tileE[i] * keepB;
      this.tileE[i] = e < 0.04 ? 0 : e;
    }

    // Per-line scroll: the kick's shock travels out through the lines from the anchor; bass wobbles the field.
    const kEnv = Wd.kickEnv(0.12);
    const kAge = Wd.kickAge;
    const ky = this.pxY(Wd.kickY);
    const bass = Wd.bassEnergy;
    for (let y = 0; y < this.H; y++) {
      const d = Math.abs(y - ky);
      const shock = kEnv > 0.01 ? kEnv * 6 * Math.sin(d * 0.3 - kAge * 38) * Math.exp(-d / (this.H * 0.45)) : 0;
      const wob = bass > 0.01 ? bass * Math.sin(y * 0.07 + f.wall * 4.1) : 0;
      this.scrollA[y] = Math.round((shock + wob) * motion);
      this.scrollB[y] = Math.round((shock * 0.5 + wob * 2.2) * motion);
    }

    // Sprites: start a fresh list.
    this.n = 0;
    const started = Wd.started;

    // Fixed sprites first (always in front, never take turns): fingers, the breathing point, Void cores.
    this.touches(f);
    if (!started) {
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      this.sprite(PT.mote, this.pxX(0), this.pxY(0), HUE.accent, br > 0.66 ? 2 : br > 0.33 ? 1 : 0, MODE.normal, 0, -1, -1);
    }
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (s[o + OF.kind] !== Kind.Void) continue;
      const core = Math.max(4 / this.S, s[o + OE.void.core] || s[o + OF.radius]);
      // The core is a hole: true black, whatever passes behind it.
      this.sprite(PrismPPU.ballFor(core * 2 * this.S), this.pxX(s[o + OF.x]), this.pxY(s[o + OF.y]), 0, 0, MODE.hole, 0, s[o + OF.id], Kind.Void);
    }

    // Beat Rings around Pulsars: dotted rings, the ring of the beat about to land a little brighter.
    const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
    const spacing = snapSpacing(s);
    if (ringA > 0.001 && started) {
      const bpb = s[SH.beatsPerBar] || 4;
      const fb = s[SH.beat] - Math.floor(s[SH.beat] / bpb) * bpb;
      for (let i = 0; i < n; i++) {
        const o = SNAP_HEADER + i * OBJ_STRIDE;
        if (s[o + OF.kind] !== Kind.Pulsar) continue;
        const anchor = (s[o + OF.flags] & Flag.Anchor) !== 0;
        const kmax = anchor ? 9 : 4;
        // Wavefronts wrap with the field: each copy across the seam that reaches the view (one while closed).
        const qx = s[o + OF.x];
        const qy = s[o + OF.y];
        const copies = this.seamBegin(f.screen, qx, qy, kmax * spacing + 2 / this.S);
        for (let ci = 0; ci < copies; ci++) {
          this.seamAt(ci);
          for (let k = 1; k <= kmax; k++) {
            const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
            const L = (ringA * (anchor ? 0.34 : 0.22) * (k % bpb === 0 ? 1.4 : 1) * (1 + near * 1.5)) / (1 + k * 0.1);
            this.circle(this.pxX(qx + this.seamOx), this.pxY(qy + this.seamOy), k * spacing * this.S, Kind.Pulsar, L, 2);
          }
        }
        this.seamEnd();
      }
    }

    interferencePartners(s, n, this.partner);
    const shareN = sharingIds(rep, this.shareIds);
    const tickRate = rep && rep[RH.tickRate] > 0 ? rep[RH.tickRate] : 60;
    const turn = sharingTurn(f.time, f.wall, tickRate, f.safeLight ? 2.5 : 6, shareN);
    for (let i = 0; i < n; i++) this.matter(f, i, spacing, shareN, turn, motion);
    // Stream energies (27): Acid pools and drops, Lightning arcs.
    drawEnergyFx(s, f.sampleRate, 0.9, f.reducedMotion, this.eSink);

    // The panic sweep: a bright ring racing out at the World's doom speed.
    const pAge = Wd.panicAge;
    if (pAge >= 0 && pAge < 2) {
      const R = pAge * PANIC_SPEED * this.S;
      const fade = 1 - pAge / 2;
      this.circle(this.pxX(Wd.panicX), this.pxY(Wd.panicY), R, HUE.accent, 1.3 * fade, 0, 2);
      this.circle(this.pxX(Wd.panicX), this.pxY(Wd.panicY), R - 3, HUE.white, 0.7 * fade);
    }
    // The Bang: a shockwave and a flood of the field (a bloom, not a white-out).
    if (bAge >= 0 && bAge < 1.8) {
      const fade = Math.pow(1 - bAge / 1.8, 2);
      // Centred on the world's centre (Home), where the World throws matter from, at its world size (26 N1, rule 1).
      // Off screen, the part that reaches the view comes in from Home's direction. The field's flood stays screen-wide.
      const hx = this.pxX(this.homeV.x);
      const hy = this.pxY(this.homeV.y);
      this.circle(hx, hy, bAge * 1.45 * this.S, HUE.white, (f.safeLight ? 1 : 1.4) * fade, 0, 2);
      this.circle(hx, hy, bAge * 1.45 * 0.82 * this.S, Kind.Pulse, 0.8 * fade);
      const flood = bang * (f.safeLight ? 0.34 : 0.6);
      if (flood > 0.13) for (let i = 0; i < T; i++) if (this.tileE[i] < flood) {
        this.tileE[i] = flood;
        this.tileHue[i] = HUE.accent;
      }
    }
    // Annihilation: a ring of star sprites flung outward round a thin ring-layer line (by shape: a crown of
    // sprites, which claim slots on their lines like any sprite). Brightness steps up, then down (Safe Light).
    for (let si = 0; si < this.shock.count; si++) {
      const sk = this.shock.list[si];
      const cx = this.pxX(sk.x);
      const cy = this.pxY(sk.y);
      const R = sk.r * this.S;
      this.circle(cx, cy, R, HUE.white, 1.2 * sk.level);
      const shift = sk.level > 0.6 ? 3 : sk.level > 0.3 ? 2 : sk.level > 0.08 ? 1 : 0;
      if (sk.level > 0.03) {
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2 + sk.slot * 0.5;
          this.sprite(k & 1 ? PT.sparkB : PT.sparkA, cx + Math.cos(a) * (R + 3), cy + Math.sin(a) * (R + 3), HUE.white, shift, MODE.normal, 1, -100 - sk.slot * 16 - k, -1);
        }
      }
    }
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      this.circle(this.pxX(f.firstTouch.x), this.pxY(f.firstTouch.y), (0.02 + age * 0.55) * this.S, Kind.Pulse, Math.exp(-age * 1.1) * 1.4);
    }

    this.particles(motion);
    this.tiles(f);
    this.composite(f);
  }

  private matter(f: VideoFrame, i: number, spacing: number, shareN: number, turn: number, motion: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    const id = s[o + OF.id];
    const x = this.pxX(s[o + OF.x]);
    const y = this.pxY(s[o + OF.y]);
    const rad = s[o + OF.radius];
    const flags = s[o + OF.flags];
    const temp = Math.max(0, s[o + OF.temperature]);
    const rep = f.report;
    const Wd = this.world;
    const vo = f.voices.get(id);
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharing = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    const dying = (flags & Flag.Dying) !== 0;
    const flash = Wd.flashLevel(id);
    // Muted and dying matter is drawn in shadow (half brightness, same shape and colour).
    const sMode = muted || dying ? MODE.dim : MODE.normal;
    // Loudness → the sprite moves up a palette (base → lit → hot); a flash lights it further.
    let shift = (amp > 0.7 ? 1 : 0) + (flash > 0.35 ? 1 : 0);
    let I = 0.55 + 0.35 * Math.min(1, temp) + amp * 0.8 + flash * 0.9;
    if (dying) {
      I *= 0.45;
      shift = 0;
    }
    if (muted) {
      I *= 0.35;
      shift = 0;
    }
    // Pressure 3: small sharing objects take turns (slowed for Safe Light).
    let off = false;
    if (sharing && rad < 0.06 && shareN > 1 && !sharingLit(rankOf(this.shareIds, shareN, id), shareN, turn)) off = true;
    // Timbre steps → the colour steps with the recipe.
    const step = muted ? 0 : harshStep(harsh);
    let hue = Math.min(7, kind);
    if (kind !== Kind.Visitor && kind !== Kind.Void && step >= 2) hue = step === 3 ? HUE.white : HUE.accent;
    // Pitch → wobble rate (low notes sway slowly, high ones shiver); loudness → how far.
    const t = Number.isFinite(f.time) ? f.time : f.wall;
    const wobA = amp > 0.04 && pitch > 20 ? (1 + 2 * amp) * (f.reducedMotion ? 0.35 : 1) * Wd.motionMul : 0;
    const wobPh = (t * wobbleHz(pitch) * Math.PI * 2 + id * 1.7) % (Math.PI * 2);
    const swap = this.glitch > 0.004 || this.stage >= 3 ? (hash01(id, Math.floor(f.wall * 2.2)) < this.glitch * 0.3 + (this.stage >= 3 ? 0.05 : 0) ? 1 : 0) : 0;

    switch (kind) {
      case Kind.Pulse: {
        const strength = Math.max(0, s[o + OE.pulse.strength]);
        const rk = s[o + OE.pulse.ringKind] | 0;
        const strikes = (flags & Flag.Strikes) !== 0;
        const echo = (flags & Flag.Echo) !== 0;
        const kick = rk === 1 || rk === 3;
        const snare = rk === 2 || rk === 3;
        let Ip = Math.pow(strength, 1.4) * (strikes ? 1.15 : 0.45) * (echo ? 0.6 : 1) * (dying ? 0.4 : 1) * (muted ? 0.35 : 1);
        if (Ip < 0.03 || rad <= 0) break;
        Ip = Math.min(1.3, Ip);
        const R = rad * this.S;
        const src = s[o + OE.pulse.source];
        const si = Wd.idIndex.get(src);
        let mod: ((x: number, y: number) => number) | undefined;
        if (si !== undefined && this.partner[si] >= 0) {
          const ps = SNAP_HEADER + si * OBJ_STRIDE;
          const pp = SNAP_HEADER + this.partner[si] * OBJ_STRIDE;
          const ax = this.pxX(s[ps + OF.x]), ay = this.pxY(s[ps + OF.y]), bx = this.pxX(s[pp + OF.x]), by = this.pxY(s[pp + OF.y]);
          const sp = spacing * this.S;
          mod = (px, py) => 0.1 + 0.9 * interferenceFactor(px, py, ax, ay, bx, by, sp);
        }
        const echoes = rep ? Math.min(2, rep[RH.echoCount]) : 0;
        const ghosts = echo ? 2 : echoes > 0 && strikes ? 1 : 0;
        // Across the seam too (an echo's origin is a mirror image outside the world: it doesn't wrap).
        const copies = echo ? 1 : this.seamBegin(f.screen, s[o + OF.x], s[o + OF.y], rad + 2 / this.S);
        for (let ci = 0; ci < copies; ci++) {
          if (!echo) this.seamAt(ci);
          const cx = x + this.seamOx * this.S;
          const cy = y - this.seamOy * this.S;
          this.circle(cx, cy, R, Kind.Pulse, Ip, strikes ? 0 : 1, kick && strikes ? 2 : 1, mod);
          if (snare && strikes) this.circle(cx, cy, R - 3, Kind.Pulse, Ip * 0.8, 0, 1, mod);
          for (let k = 1; k <= ghosts; k++) this.circle(cx, cy, R - 4 - k * 4, Kind.Pulse, Ip * Math.pow(0.45, k), 1, 1, mod);
        }
        this.seamEnd();
        break;
      }
      case Kind.Spark: {
        const audible = (flags & Flag.Audible) !== 0;
        const life = Math.max(0, Math.min(1, s[o + OE.spark.life] * 2));
        const vx = s[o + OF.vx] * this.S;
        const vy = -s[o + OF.vy] * this.S;
        const Is = I * life * (audible ? 1.1 : 0.6);
        // The streak: the head's path this frame on the ring layer; persistence turns it into a short trail.
        const tl = Math.min(0.05, Math.max(f.dt, 1 / 60)) * 1.6;
        this.line(x - vx * tl, y - vy * tl, x, y, Kind.Spark, Is * 0.4, Is * 0.95);
        if (!off) this.sprite(audible ? (Math.floor(f.wall * 8 + id) & 1 ? PT.sparkB : PT.sparkA) : PT.dot, x, y, hue, Math.min(3, shift + (life > 0.6 ? 1 : 0)), sMode, 1, id, kind, 0, 0, swap);
        break;
      }
      case Kind.Mass: {
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const R = Math.max(rad * this.S, 2);
        // A strong flash: a highlight sprite one size up brightens the body and the light round it (shadow and highlight, 17).
        if (!off && flash > 0.6 && !muted) this.sprite(PrismPPU.ballFor(R * 2 + 16), x, y, 0, 0, MODE.highlight, 1, id + 0.5, kind);
        if (!off) this.sprite(PrismPPU.ballFor(R * 2), x, y, hue, Math.min(2, shift + (glow > 0.8 ? 1 : 0)), sMode, 1, id, kind, wobA, wobPh, swap);
        // Light lingering round a sounding body: the field holds it, in dithered tiles.
        this.field(x, y, R + 10, hue === HUE.white ? Kind.Mass : hue, (amp * 0.55 + flash * 0.7 + glow * 0.25) * (muted ? 0.3 : 1));
        // Motes (= units held), orbiting: each one is a sprite, so a busy line runs out of slots.
        const spin = s[o + OE.mass.spin];
        for (let u = 0; u < units; u++) {
          const ring = u % 3;
          const orbit = Math.max(R * (1.5 + ring * 0.35), R + 5 + ring * 4);
          const speed = (0.9 + ring * 0.35) * (1 + Math.abs(spin) * 0.5) * (ring === 1 ? -1 : 1) * Math.max(0.05, motion);
          const a = f.wall * speed + u * Math.PI * 2 * 0.618 + id;
          const front = Math.sin(a) < 0;
          this.sprite(PT.mote, x + Math.cos(a) * orbit, y + Math.sin(a) * orbit * (0.55 + ring * 0.15), Math.min(7, kind), front ? 1 : 0, sMode, 1, id * 32 + u + 1, kind, 0, 0, swap);
        }
        break;
      }
      case Kind.Stream: {
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        if (count < 2) break;
        const thick = Math.max(0, s[o + OE.stream.width]) * this.S > 5 ? 3 : 2;
        let ax = this.pxX(s[SNAP_POINTS_BASE + first * 2]);
        let ay = this.pxY(s[SNAP_POINTS_BASE + first * 2 + 1]);
        let arc = 0;
        const Iw = Math.min(1.3, I * 1.1);
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = this.pxX(s[pb]);
          const by = this.pxY(s[pb + 1]);
          const seg = Math.hypot(bx - ax, by - ay);
          const steps = Math.max(1, Math.ceil(seg / 0.7));
          const nx = seg > 1e-6 ? -(by - ay) / seg : 0;
          const ny = seg > 1e-6 ? (bx - ax) / seg : 1;
          for (let k = 1; k <= steps; k++) {
            const u = k / steps;
            arc += seg / steps;
            const head = (p - 1 + u) / (count - 1);
            // Cycle colour by distance along the stream: palette cycling makes it flow without moving a pixel.
            const code = 16 + (Math.floor(arc / 2) % CRAM.cycleSteps);
            const L = (muted ? 0.3 : 1) * Iw * (0.45 + 0.65 * head * head);
            const px = ax + (bx - ax) * u;
            const py = ay + (by - ay) * u;
            this.plot(px, py, code, L);
            this.plot(px + nx, py + ny, code, L * 0.85);
            if (thick > 2) this.plot(px - nx, py - ny, code, L * 0.7);
          }
          ax = bx;
          ay = by;
        }
        if (!off) this.sprite(PT.bead, ax, ay, Kind.Stream, shift, sMode, 1, id, kind, wobA, wobPh, swap);
        this.field(ax, ay, 12, Kind.Stream, amp * 0.4 + flash * 0.5);
        drawStreamEnergy(s, o, f.time, Iw, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        this.sprite(breath > 0.45 ? PT.pulsarB : PT.pulsarA, x, y, hue, Math.min(3, shift + (anchor ? 1 : 0)), sMode, 1, id, kind, wobA, wobPh, swap);
        if (anchor) this.circle(x, y, 10 + breath * 3, Kind.Pulsar, 0.35 + 0.5 * breath, 2);
        this.field(x, y, 14 + breath * 8, Kind.Pulsar, 0.08 + breath * 0.3 + flash * 0.5);
        break;
      }
      case Kind.String: {
        const x2 = this.pxX(s[o + OE.string.x2]);
        const y2 = this.pxY(s[o + OE.string.y2]);
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const sph = s[o + OE.string.phase];
        const vib = Math.min(0.06, ampV) * Math.cos(sph) * this.S;
        const Is = I * (0.85 + Math.min(1, ampV * 30) * 0.5);
        const jag = step >= 2;
        this.line(x, y, x2, y2, hue === HUE.white ? Kind.String : hue, Is, Is, (u) => {
          const w = Math.sin(Math.PI * u);
          return jag ? vib * Math.sign(w) * Math.round(Math.abs(w) * 3) / 3 : vib * w;
        });
        this.sprite(PT.pin, x, y, hue, shift, sMode, 1, id * 2, kind, 0, 0, swap);
        this.sprite(PT.pin, x2, y2, hue, shift, sMode, 1, id * 2 + 1, kind, 0, 0, swap);
        break;
      }
      case Kind.Void: {
        const core = Math.max(4 / this.S, s[o + OE.void.core] || rad) * this.S;
        const fill = Math.max(0, Math.min(1, s[o + OE.void.rim]));
        const pages = 6;
        const lit = Math.round(fill * pages);
        const Iv = dying ? 0.5 : 1;
        const tw = f.wall * 0.9 * Math.max(0.1, motion);
        // The warped rim: the radius bends with angle, slowly turning; rim memory pages fill clockwise from the top.
        const ball = PrismPPU.ballFor(core * 2).w * 8 * 0.5;
        const Rr = Math.max(core, ball * 0.92) + 1.5;
        const steps = Math.ceil(Math.PI * 2 * Rr * 1.2) + 8;
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          const r = Rr + 1.3 * Math.sin(5 * a + tw);
          const ca = Math.atan2(Math.cos(a), -Math.sin(a));
          const pg = Math.floor((((ca + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2)) * pages);
          const full = pg < lit;
          this.plot(x + Math.cos(a) * r, y + Math.sin(a) * r, Kind.Void, (full ? 1.2 : 0.6) * Iv);
          if (full) this.plot(x + Math.cos(a) * (r + 1), y + Math.sin(a) * (r + 1), Kind.Void, 0.9 * Iv);
        }
        this.circle(x, y, Rr + 6, Kind.Void, 0.26 * Iv, 2, 1, undefined, (a) => 2 * Math.sin(3 * a - tw * 0.7));
        break;
      }
      case Kind.Visitor: {
        const tv = f.wall + id * 1.7;
        const jx = (Math.sin(tv * 2.3) * 0.6 + Math.sin(tv * 7.9) * 0.3 * (Math.floor(tv * 3) % 2)) * 5;
        const jy = (Math.cos(tv * 1.7) * 0.6 + Math.sin(tv * 11.3) * 0.3) * 5;
        const vx = x + jx * Math.max(0.2, motion);
        const vy = y + jy * Math.max(0.2, motion);
        this.sprite(Math.floor(f.wall * 3) & 1 ? PT.visitorB : PT.visitorA, vx, vy, Kind.Visitor, 0, sMode, 1, id, kind);
        // The Surveyor's markers round its Pulsar: o per onset, brighter on its step, a cross if the player placed it.
        const mp = s[o + OE.visitor.type] === 1 ? Wd.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (mp !== undefined) {
          const po = SNAP_HEADER + mp * OBJ_STRIDE;
          const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
          const cur = Math.floor((bars - Math.floor(bars)) * 16);
          const pxp = this.pxX(s[po + OF.x]);
          const pyp = this.pxY(s[po + OF.y]);
          for (let stp = 0; stp < 16; stp++) {
            if (!((s[o + OF.e4] >> stp) & 1)) continue;
            const ma = Math.PI / 2 - (stp / 16) * Math.PI * 2;
            const mx = pxp + Math.cos(ma) * 20;
            const my = pyp - Math.sin(ma) * 20;
            const placed = (s[o + OF.e5] >> stp) & 1;
            const L = cur === stp ? 1.2 : 0.55;
            this.plot(mx, my, Kind.Visitor, L);
            this.plot(mx + 1, my, Kind.Visitor, L);
            this.plot(mx, my + 1, Kind.Visitor, L);
            this.plot(mx + 1, my + 1, Kind.Visitor, placed ? L : L * 0.3);
            if (placed) {
              this.plot(mx - 1, my - 1, Kind.Visitor, L);
              this.plot(mx + 2, my + 2, Kind.Visitor, L);
            }
          }
        }
        // The Saucer's beam while it scans: a widening cone to its target, a rung climbing as the sweep rises.
        const bp = s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning ? Wd.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (bp !== undefined) {
          const to = SNAP_HEADER + bp * OBJ_STRIDE;
          const bx = this.pxX(s[to + OF.x]);
          const by = this.pxY(s[to + OF.y]);
          const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
          const len = Math.hypot(bx - vx, by - vy);
          const nx = len > 1e-6 ? -(by - vy) / len : 0;
          const ny = len > 1e-6 ? (bx - vx) / len : 1;
          const wide = 12;
          this.line(vx, vy, bx - nx * wide, by - ny * wide, Kind.Visitor, 0.8, 0.5);
          this.line(vx, vy, bx + nx * wide, by + ny * wide, Kind.Visitor, 0.8, 0.5);
          const u = 1 - sw;
          const rx = vx + (bx - vx) * u;
          const ry = vy + (by - vy) * u;
          this.line(rx - nx * wide * u, ry - ny * wide * u, rx + nx * wide * u, ry + ny * wide * u, Kind.Visitor, 1.1, 1.1);
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(s, o, sMode, amp);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, amp, spacing);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The Swarm's silent boids (e4 flock size; e5 of them are real Sparks, drawn as Sparks): one-tile mint sprites
   * churning round the body, a palette brighter while its hat cloud plays (rule 1: caused by a sound). They are
   * ordinary sprites that take turns (class 1): on a crowded line they rotate out with everything else that takes
   * turns, and they can never push out a finger or a Void core, which claim their slots first. They thin with the
   * particle budget.
   */
  private swarmMotes(s: Float64Array, o: number, mode: number, amp: number): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.floor(Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0)) * this.particleScale);
    if (silent <= 0) return;
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const t = this.moteClock;
    const p = this.vp;
    const shift = amp > 0.5 ? 2 : amp > 0.12 ? 1 : 0;
    for (let i = 0; i < silent; i++) {
      swarmMote(i, flock, x, y, t, p);
      this.sprite(PT.dot, this.pxX(p.x), this.pxY(p.y), Kind.Visitor, (i & 3) === 0 ? Math.min(3, shift + 1) : shift, mode, 1, -2, Kind.Visitor);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells; ring r step s = bit 16r + s):
   * a 2 × 2 mint block per live cell on the ring layer (like the Surveyor's markers, so they take no sprite slots),
   * brighter as the once-a-bar sweep crosses it (when it ticks). No live cells: nothing. No Pulsar: e3 is the
   * Hive's own id (it is its own centre and sits still), so the cells ring the body.
   */
  private hiveCells(s: Float64Array, o: number, amp: number, spacing: number): void {
    const ci = this.world.idIndex.get(s[o + OE.visitor.target]);
    const cells = s[o + OF.e4];
    if (ci === undefined || !(cells > 0)) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const cur = Math.floor((bars - Math.floor(bars)) * 16) % 16;
    const p = this.vp;
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        hiveCellPos(cx, cy, spacing, ring, st, p);
        const L = st === cur ? 1.1 + 0.4 * amp : 0.5 - ring * 0.06;
        const mx = Math.round(this.pxX(p.x)) - 1;
        const my = Math.round(this.pxY(p.y)) - 1;
        this.plot(mx, my, Kind.Visitor, L);
        this.plot(mx + 1, my, Kind.Visitor, L);
        this.plot(mx, my + 1, Kind.Visitor, L);
        this.plot(mx + 1, my + 1, Kind.Visitor, L);
      }
    }
  }

  private particles(motion: number): void {
    const d = this.parts;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const o = i * PART;
      const life = d[o + 5];
      if (!(life > 0)) continue;
      const age = this.wall - d[o + 4];
      if (age < 0 || age > life) {
        d[o + 5] = 0;
        continue;
      }
      const k = (1 - Math.exp(-2.2 * age)) / 2.2;
      const x = d[o] + d[o + 2] * k * Math.max(0.1, motion);
      const y = d[o + 1] + d[o + 3] * k * Math.max(0.1, motion);
      const u = age / life;
      this.sprite(PT.dot, this.pxX(x), this.pxY(y), d[o + 6], u < 0.3 ? 2 : u < 0.65 ? 1 : 0, MODE.normal, 1, -2, -1);
    }
  }

  private touches(f: VideoFrame): void {
    const t = f.touches;
    const cnt = Math.min(10, t.count);
    for (let k = 0; k < cnt; k++) {
      const o = 4 + k * 8;
      const id = t.data[o];
      const x = t.data[o + 1];
      const y = t.data[o + 2];
      const state = t.data[o + 4] | 0;
      const charge = state === 2 ? Math.max(0, t.data[o + 6]) : 0;
      this.sprite(PT.cursor, this.pxX(x), this.pxY(y), HUE.accent, 1, MODE.normal, 0, -3 - k, -1);
      if (charge > 4 / this.S) this.circle(this.pxX(x), this.pxY(y), charge * this.S, HUE.accent, 0.8, 1);
      let isNew = true;
      for (let j = 0; j < this.lastTouchCount; j++) if (this.lastTouchIds[j] === id) isNew = false;
      if (isNew) this.burst(x, y, 6, 0.25, HUE.accent, 0.4);
    }
    for (let k = 0; k < cnt; k++) this.lastTouchIds[k] = t.data[4 + k * 8];
    this.lastTouchCount = cnt;
  }

  /** The field's energy → dither tiles; Corruption → wrong and garbage tiles. */
  private tiles(f: VideoFrame): void {
    const T = this.TC * this.TR;
    this.rowHas.fill(0);
    const staged = f.hasWorld && f.snap[SH.stagedUntil] > 0 && (Number.isNaN(f.sample) || f.snap[SH.stagedUntil] > f.sample);
    const garbage = this.stage >= 5 && staged ? 0.55 : this.stage >= 4 ? 0.02 : 0;
    const wrong = this.glitch * 0.08;
    const bucket = Math.floor(f.wall / 0.45);
    for (let i = 0; i < T; i++) {
      const e = this.tileE[i];
      let t = e >= 0.55 ? PT.dither50.t0 : e >= 0.3 ? PT.dither25.t0 : e >= 0.12 ? PT.dither12.t0 : 0;
      if (garbage > 0 && hash01(i, bucket) < garbage) {
        t = (hash01(i * 7 + 3, bucket) * PRISM_TILES) | 0;
        this.tileHue[i] = (hash01(i * 13 + 5, bucket) * 10) | 0;
      } else if (t > 0 && wrong > 0 && hash01(i, bucket + 77) < wrong) t = (t + 1 + ((hash01(i, bucket + 91) * 120) | 0)) % PRISM_TILES;
      this.tileIdx[i] = t;
      if (t) this.rowHas[(i / this.TC) | 0] = 1;
    }
  }

  // ───────────────────────── the scanline compositor ─────────────────────────

  private composite(f: VideoFrame): void {
    const W = this.W;
    const H = this.H;
    const out = this.out;
    const atlas = this.atlasPx;
    const lut = this.lut;
    const pl = this.planeL;
    const pc = this.planeC;
    const n = this.n;
    const st = this.stats;
    st.worstLine = 0;
    st.dropped = 0;
    st.droppedLines = 0;
    st.sprites = n;
    st.maxDrawn = 0;
    this.sDropped.fill(0, 0, n);

    // Tearing (Crunch high: sprites tear): above the tear line, sprites still show where they were last frame.
    const c = Math.max(0, Math.min(1, f.crunch));
    this.tearLine = c > 0.6 ? Math.floor(((this.frameNo * 0.382) % 1) * H) : -1;
    const prev = this.prevA;
    const next = this.prevB;
    next.clear();
    for (let k = 0; k < n; k++) {
      const key = this.sKey[k];
      const p = this.tearLine >= 0 ? prev.get(key) : undefined;
      this.px0[k] = p !== undefined ? Math.floor(p / 65536) - 16384 : this.sx[k];
      this.py0[k] = p !== undefined ? (p % 65536) - 16384 : this.sy[k];
      if (key >= 0) next.set(key, (this.sx[k] + 16384) * 65536 + (this.sy[k] + 16384));
    }
    this.prevA = next;
    this.prevB = prev;

    // The claim order: fixed sprites first, then the rest from a rotating start (multiplexing).
    let nf = 0;
    for (let k = 0; k < n; k++) if (this.sCls[k] === 0) this.order[nf++] = k;
    const nr = n - nf;
    const flickHz = f.safeLight ? 6 : 20;
    if (this.overflowed && f.wall - this.rotWall >= 1 / flickHz) {
      this.rotWall = f.wall;
      this.rot += 7;
    }
    let j = 0;
    for (let k = 0; k < n; k++) {
      if (this.sCls[k] === 0) continue;
      this.order[nf + ((j + (nr > 0 ? this.rot % nr : 0)) % Math.max(1, nr))] = k;
      j++;
    }
    let overflow = false;
    const glow = this.planeGlowLut;
    const tileIdx = this.tileIdx;
    const tileHue = this.tileHue;
    const TC = this.TC;
    const order = this.order;
    const sy = this.sy;
    const shh = this.sh;
    const py0 = this.py0;
    const sel = this.lineSel;
    const tearLine = this.tearLine;
    const B4 = BAYER;

    for (let y = 0; y < H; y++) {
      const base = y * W;
      out.fill(0, base, base + W);
      // Field layer.
      const ty = (y + this.toy) >> 3;
      if (ty < this.TR && this.rowHas[ty]) {
        const sB = this.scrollB[y] - this.tox;
        const fy = ((y + this.toy) & 7) * 8;
        const trow = ty * TC;
        for (let x = 0; x < W; x++) {
          const X = x - sB;
          if (X < 0) continue;
          const tx = X >> 3;
          if (tx >= TC) continue;
          const ti = trow + tx;
          const t = tileIdx[ti];
          if (t === 0) continue;
          const p = atlas[t * 64 + fy + (X & 7)];
          if (p === 0) continue;
          out[base + x] = lut[tileHue[ti] * 64 + p];
        }
      }
      // Ring layer.
      const sA = this.scrollA[y];
      const brow = ((y + this.by) & 3) * 4;
      const bx = this.bx;
      for (let x = 0; x < W; x++) {
        const X = x - sA;
        if (X < 0 || X >= W) continue;
        const i = base + X;
        const L = pl[i];
        if (L < 0.07) continue;
        const code = pc[i];
        let idx: number;
        if (code >= 16) {
          if (L >= 0.35) idx = CRAM.cycle + (code - 16);
          else if (B4[brow + ((x + bx) & 3)] < L * 2.5) idx = CRAM.dim + Kind.Stream;
          else continue;
        } else {
          const sh = L >= 1.05 ? 3 : L >= 0.5 ? 2 : L >= 0.26 ? 1 : B4[brow + ((x + bx) & 3)] < (L - 0.07) / 0.19 ? 1 : 0;
          if (sh === 0) continue;
          idx = glow[code * 4 + sh];
        }
        out[base + x] = idx;
      }
      // Sprites: claim up to 23 slots on this line.
      let cnt = 0;
      let want = 0;
      const tear = y < tearLine;
      for (let q = 0; q < n; q++) {
        const k = order[q];
        const yy = tear ? py0[k] : sy[k];
        if (y < yy || y >= yy + shh[k]) continue;
        want++;
        if (cnt < SPRITES_PER_LINE) sel[cnt++] = k;
        else {
          if (!this.sDropped[k]) st.dropped++;
          this.sDropped[k] = 1;
          st.droppedLines++;
        }
      }
      if (want > st.worstLine) st.worstLine = want;
      if (cnt > st.maxDrawn) st.maxDrawn = cnt;
      if (want > SPRITES_PER_LINE) overflow = true;
      // Draw the claimed ones back to front (higher OAM index first), so the front sprite wins.
      for (let a = 1; a < cnt; a++) {
        const v = this.lineSel[a];
        let b = a - 1;
        while (b >= 0 && this.lineSel[b] < v) {
          this.lineSel[b + 1] = this.lineSel[b];
          b--;
        }
        this.lineSel[b + 1] = v;
      }
      for (let q = 0; q < cnt; q++) {
        const k = this.lineSel[q];
        const x0 = tear ? this.px0[k] : this.sx[k];
        const r = y - (tear ? this.py0[k] : this.sy[k]);
        const dx = this.wobA[k] > 0 ? Math.round(this.wobA[k] * Math.sin(r * 0.52 + this.wobPh[k])) : 0;
        const tr = r >> 3;
        const fy = (r & 7) * 8;
        const w = this.sw[k];
        const hueOff = (this.sHue[k] * 4 + this.sShift[k]) * 16;
        const mode = this.sMode[k];
        const swap = this.sSwap[k] ? 16 : 0;
        const t0 = this.st0[k] + tr * this.stride[k];
        for (let px = 0; px < w; px++) {
          const X = x0 + px + dx;
          if (X < 0 || X >= W) continue;
          const p = atlas[((t0 + (px >> 3)) & 127) * 64 + fy + (px & 7)];
          if (p === 0) continue;
          const o = base + X;
          if (mode === MODE.normal) out[o] = lut[hueOff + p] ^ swap;
          else if (mode === MODE.hole) out[o] = CRAM.black;
          else if (mode === MODE.dim) out[o] = (lut[hueOff + p] ^ swap) | OUT_SHADOW;
          else if (mode === MODE.shadow) out[o] |= OUT_SHADOW;
          else out[o] |= OUT_HILITE;
        }
      }
    }
    this.overflowed = overflow;
  }

  /** Ring-layer shades per code (0..9) × shade (0..3) → CRAM index. */
  private planeGlowLut = (() => {
    const t = new Uint8Array(10 * 4);
    const lut = new Uint8Array(10 * 4 * 16);
    buildShadeLut(lut);
    for (let h = 0; h < 10; h++) for (let s = 1; s < 4; s++) t[h * 4 + s] = lut[h * 4 * 16 + s];
    return t;
  })();

  // ───────────────────────── boot screen ─────────────────────────

  /**
   * Prism's own boot screen: the logo drops in, in palette-cycled colours, and the machine checks itself in 8 × 8
   * text from the built-in character ROM (the interface's font, never Working Memory: 17).
   */
  boot(f: VideoFrame, u: number, lines: readonly string[]): void {
    // Boot text is screen space: the Home layout over the whole screen at any zoom.
    const z = f.screen.zoom ?? 1;
    this.resize(f.screen.worldW * z, f.screen.worldH * z);
    this.cycle = (this.cycle + f.dt * 12) % CRAM.cycleSteps;
    buildCram({ palette: f.palette, loud: 1, cycle: this.cycle, bits: 3, collapse: false, bangTint: 0, xor: null }, this.cram, this.cramRGBA);
    this.split = 0;
    this.n = 0;
    this.out.fill(0);
    this.planeL.fill(0);
    this.tileE.fill(0);
    const W = this.W;
    const H = this.H;
    // The logo: P R I S M at double size, dropping from the top and settling with a bounce.
    const word = 'PRISM';
    const drop = Math.min(1, u * 2.4);
    const bounce = drop < 1 ? (1 - drop) * (1 - drop) : 0;
    const ly = Math.round(H * 0.3 - bounce * H * 0.5);
    const lx = Math.round(W / 2 - word.length * 8);
    for (let k = 0; k < word.length; k++) this.textChar(word.charCodeAt(k), lx + k * 16, ly, 2, -1 - k);
    // The self-test, a line at a time.
    let reveal = Math.floor(Math.max(0, u * 1.5 - 0.25) * 92);
    const y0 = Math.round(H * 0.3 + 26);
    const x0 = Math.round(W / 2 - 9 * 6);
    for (let li = 0; li < lines.length && reveal > 0; li++) {
      const l = lines[li];
      for (let k = 0; k < l.length && reveal > 0; k++, reveal--) this.textChar(l.charCodeAt(k), x0 + k * 6, y0 + li * 10, 1, li === lines.length - 1 ? CRAM.accentLit : CRAM.accent);
    }
  }

  /** Draw one character from the built-in ROM straight into the picture. colour < 0: cycle colour (logo). */
  private textChar(code: number, x: number, y: number, scale: number, colour: number): void {
    for (let r = 0; r < 8; r++) {
      const bits = CHAR_ROM[(code & 255) * 8 + r];
      for (let c = 0; c < 8; c++) {
        if (!((bits >> (7 - c)) & 1)) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const X = x + c * scale + sx;
            const Y = y + r * scale + sy;
            if (X < 0 || Y < 0 || X >= this.W || Y >= this.H) continue;
            this.out[Y * this.W + X] = colour >= 0 ? colour : CRAM.cycle + ((r + c - colour * 3) % CRAM.cycleSteps);
          }
        }
      }
    }
  }
}

/** The finished picture as sRGB RGBA bytes (tests, screenshots, the flash analyser). Same maths as the output shader at scale 1. */
export function resolveRGBA(ppu: PrismPPU, dst: Uint8Array): void {
  const out = ppu.out;
  const pal = ppu.cramRGBA;
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    const c = (v & 63) * 4;
    let r = pal[c] / 255;
    let g = pal[c + 1] / 255;
    let b = pal[c + 2] / 255;
    if (v & OUT_SHADOW) {
      r *= 0.5;
      g *= 0.5;
      b *= 0.5;
    }
    if (v & OUT_HILITE) {
      r += (1 - r) * 0.35;
      g += (1 - g) * 0.35;
      b += (1 - b) * 0.35;
    }
    dst[i * 4] = Math.round(r * 255);
    dst[i * 4 + 1] = Math.round(g * 255);
    dst[i * 4 + 2] = Math.round(b * 255);
    dst[i * 4 + 3] = 255;
  }
}
