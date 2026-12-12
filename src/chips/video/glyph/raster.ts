/**
 * Glyph's rasteriser (17 §Glyph): the world as a grid of character cells, 23 across the short side.
 * Each cell holds ONE symbol from the 256-glyph character ROM and just TWO colours (ink and paper)
 * from a 16-colour palette. When two objects land in the same cell they must share colours: the
 * louder one keeps the ink, the other's colour bleeds into the paper. That is attribute clash, and
 * on Glyph it is the over-budget look ("colours clash between neighbouring objects").
 *
 * Pure and allocation-free in steady state (no DOM, no GL), so the Canvas 2D fallback (20 §3) and the
 * Session 3 GPU Glyph chip share it: the GPU version uploads `code`, `ink`, `paper`, `inkI`, `paperI`
 * and `rowShift` as small textures and draws them from a font texture.
 *
 * How Glyph shows the sound (17 table):
 *   pitch → which character is shown  ·  loudness → colour intensity  ·  harshness → denser characters
 *   kick → whole rows shift  ·  over budget → colour clash.
 * Plus the shared return path (04): echo → ghost rings of dots, clipping → split at the edges,
 * bass → row wobble, timbre steps → ink steps, silence → cells fade to dots, then to black.
 *
 * Shapes (07 "Never colour alone"), each kind distinct in greyscale:
 *   Pulse   a ring of line characters (- / | \) that follows the circle; kick rings are '#', snares double
 *   Spark   '*' head with a short directional streak
 *   Mass    a disc of symbols denser toward the centre (@%#*+=-:.), with orbiting 'o' motes
 *   Stream  a long line of flowing punctuation (. , : ; ~) with an arrow head
 *   Pulsar  a fixed starburst core with = and ‖ arms that breathe on the beat; Pulses leave it
 *   String  a straight run of line characters between '+' pins; '~' while it vibrates
 *   Void    true-black cells ringed by shade blocks; filled rim memory shows as solid blocks
 *   Visitor a mint diamond that jitters. The Swarm's silent boids are drifting punctuation (' ` , .) round it; the
 *           Hive's live cells are shade blocks on three Beat Rings, densest where the sweep is
 */
import { VState, Visitor } from '../../../visitors/types';
import { SH, OF, OE, EF, Evt, EVT_SLOT, RH, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE } from '../../../core/protocol';
import { Kind, Flag, Role } from '../../../core/types';
import type { VideoFrame, ScreenInfo } from '../types';
import { PixelLattice, ShockFollow, followPoints, shiftGrid } from '../pixel-camera';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { ShockRings } from '../shock';
import { homeInView, seamCell, seamImages } from '../view-anchor';
import { harshStep, sharingIds, sharingTurn, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, holdLook, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';

export const GLYPH_CELLS = 23;
export const GLYPH_PX = 8;

/** The 16-colour Glyph palette (indices). Built per frame from the Dimension palette. */
export const GP = {
  black: 0,
  tint: 1,
  /** 2..9: matter kinds 0..7. */
  kind: 2,
  accent: 10,
  white: 11,
  /** 12..15: the cycle ramp (dark → accent → white), used when the palette collapses. */
  ramp: 12,
} as const;
export const GLYPH_PALETTE_SIZE = 16;

/** Character codes used by the rasteriser (CHAR_ROM layout: ASCII, 0x00–0x1F console graphics). */
export const CH = {
  space: 0x20,
  dot: 0x2e,
  comma: 0x2c,
  colon: 0x3a,
  semi: 0x3b,
  tilde: 0x7e,
  dash: 0x2d,
  pipe: 0x7c,
  slash: 0x2f,
  back: 0x5c,
  star: 0x2a,
  plus: 0x2b,
  hash: 0x23,
  at: 0x40,
  pct: 0x25,
  eq: 0x3d,
  o: 0x6f,
  O: 0x4f,
  quote: 0x27,
  tick: 0x60,
  gt: 0x3e,
  lt: 0x3c,
  caret: 0x5e,
  v: 0x76,
  x: 0x78,
  pip: 0x01,
  diamond: 0x07,
  /** Two vertical bars (the Hold icon): a Pulsar's vertical arms. */
  bars: 0x0d,
  starburst: 0x0f,
  noise: 0x14,
  shade25: 0x1a,
  shade50: 0x1b,
  shade75: 0x1c,
  block: 0x1d,
} as const;

/**
 * Punctuation never takes the Visitor attribute blink (the shader mirrors this list): dozens of the Swarm's tiny
 * marks turning into solid inverse cells at once would be a flash, not an attribute.
 */
export function blinkExempt(code: number): boolean {
  return code === CH.dot || code === CH.comma || code === CH.quote || code === CH.tick;
}

/** The Swarm's silent boids: light punctuation. */
const SWARM_MOTES = [CH.quote, CH.tick, CH.comma, CH.dot];

/** Mass density ramps, centre → edge. Low notes are drawn in shade blocks, higher ones in ASCII (pitch → character). */
const MASS_ASCII = [CH.at, CH.pct, CH.hash, CH.star, CH.plus, CH.eq, CH.dash, CH.colon, CH.dot];
const MASS_BLOCK = [CH.block, CH.shade75, CH.shade75, CH.shade50, CH.shade50, CH.shade25, CH.shade25, CH.colon, CH.dot];
/** Stream punctuation, light (high notes) → heavy (low notes). */
const STREAM_LIGHT = [CH.dot, CH.comma, CH.tick, CH.quote, CH.dot, CH.comma];
const STREAM_HEAVY = [CH.colon, CH.semi, CH.tilde, CH.eq, CH.tilde, CH.semi];
/** Line characters by tangent direction (0 = horizontal, 1 = rising /, 2 = vertical, 3 = falling \). */
const LINE = [CH.dash, CH.slash, CH.pipe, CH.back];
const LINE_HARSH = [CH.eq, CH.slash, CH.pipe, CH.back];

/** Intensity steps of the ink: the "BRIGHT" attribute, four levels (loudness → colour intensity). */
export const INK_LEVELS = [0, 0.16, 0.34, 0.6, 0.82, 1] as const;
export function inkLevel(I: number): number {
  if (I < 0.07) return 0;
  if (I < 0.2) return 0.16;
  if (I < 0.4) return 0.34;
  if (I < 0.65) return 0.6;
  if (I < 0.88) return 0.82;
  return 1;
}

const PARTICLE_CAP = 384;
const PART = 9; // x, y, vx, vy, birth, life, code, hue, I

export interface GlyphGlobals {
  /** Clipping → RGB split at the screen edges (buffer px). */
  split: number;
  /** Bang (and only under Safe Light's limits): paper floods with the accent, never a white-out. */
  invert: number;
  /** 0..1: the tint shows on empty paper while the world is lit; silence → 0 → black. */
  presence: number;
  /** Pressure 4 "Crush": palette collapses, light gets chunky. 0..1. */
  collapse: number;
  /** Before the first touch: only the breathing point. */
  black: boolean;
  /** Safe Light-compliant slow attribute blink phase (0/1), ≤ 1 Hz. */
  blink: number;
}

/** Stream energies (27) in Glyph's inks: Plasma magenta, Fire ember, Lightning cyan, Acid green. */
const ENERGY_INK = [GP.kind + Kind.Stream, GP.kind + Kind.Mass, GP.kind + Kind.Pulse, GP.kind + Kind.String];
const lineCode = (_u: number, dir: number): number => LINE[dir];

export class GlyphRaster {
  /** Stream energies (27): shapes drawn in characters (energy-shapes.ts). */
  private eHue: number = GP.kind + Kind.Stream;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I) => {
      if (I >= 0.03) this.line(x0, y0, x1, y1, this.eHue, I, I, lineCode);
    },
    dot: (x, y, r, I) => {
      if (I < 0.03) return;
      this.put(this.colOf(x), this.rowOf(y), r > this.cell * 0.6 ? CH.O : r > this.cell * 0.25 ? CH.o : CH.dot, this.eHue, I);
    },
    ring: (x, y, r, I) => {
      if (I >= 0.03) this.ring(x, y, r, this.eHue, I, 'dots');
    },
    tone: (e) => {
      this.eHue = ENERGY_INK[e] ?? ENERGY_INK[0];
    },
  };

  /** Annihilation shock rings (22 §Collisions): a ring of stars with a dotted wake. */
  readonly shock = new ShockRings();
  /** The camera (26, N1): cells at whole-number sizes on a world-anchored grid (pixel-camera.ts). */
  readonly lat = new PixelLattice(GLYPH_CELLS);
  private readonly shockFollow = new ShockFollow();
  /** The world's centre (Home) in this frame's view: where the Bang lands (26 N1, rule 1). */
  private readonly homeV = { x: 0, y: 0 };
  /** Ring copies across the field's seam (view-anchor.ts): offsets, the copy being drawn and its cell's half-size. */
  private readonly seam = new Float64Array(18);
  private readonly seamHalf: [number, number] = [0, 0];
  private seamOx = 0;
  private seamOy = 0;
  private clipHx = 0;
  private clipHy = 0;
  cols = 1;
  rows = 1;
  /** Cell size in view su (1/23 at Home), and the view position of the grid's top-left corner. */
  cell = 1 / GLYPH_CELLS;
  x0 = 0;
  yTop = 0;
  code = new Uint8Array(1);
  ink = new Uint8Array(1);
  paper = new Uint8Array(1);
  inkI = new Float32Array(1);
  paperI = new Float32Array(1);
  /** Per-row horizontal shift in buffer px (kick shove, bass wobble). */
  rowShift = new Float32Array(1);
  private pri = new Float32Array(1);
  private stamp = new Uint32Array(1);
  /** Void cores: nothing can be drawn there this frame. */
  private lock = new Uint8Array(1);
  private frameNo = 1;
  /** Clashes this frame (over-budget stat). */
  clashes = 0;
  /** RGB (0..1) of the 16 palette entries, rebuilt each frame from the Dimension palette. */
  readonly pal = new Float32Array(GLYPH_PALETTE_SIZE * 3);
  readonly g: GlyphGlobals = { split: 0, invert: 0, presence: 0, collapse: 0, black: true, blink: 0 };

  private parts = new Float32Array(PARTICLE_CAP * PART);
  private partCursor = 0;
  private idIndex = new Map<number, number>();
  private flashId = new Float64Array(64).fill(-1);
  private flashAt = new Float64Array(64);
  private flashS = new Float32Array(64);
  private flashCursor = 0;
  private shareIds = new Float64Array(48);
  private partner = new Int32Array(256);
  private lastKickSample = -1;
  private kickWall = -10;
  private kickLevel = 0;
  private kickRow = 0;
  private bangWall = -10;
  private panicWall = -10;
  private panicX = 0;
  private panicY = 0;
  private holdSince = -1;
  private energy = 0;
  private wall = 0;
  private lastTouchIds = new Float64Array(16).fill(-1);
  private lastTouchCount = 0;
  /** Particle density from the quality level (0 = off). */
  particleScale = 1;

  /** Size the grid for a world of worldW × worldH su (short side = 1). */
  resize(worldW: number, worldH: number): void {
    const cols = Math.max(1, Math.ceil(worldW * GLYPH_CELLS - 1e-6));
    const rows = Math.max(1, Math.ceil(worldH * GLYPH_CELLS - 1e-6));
    this.cell = 1 / GLYPH_CELLS;
    this.x0 = (-cols * this.cell) / 2;
    this.yTop = (rows * this.cell) / 2;
    this.alloc(cols, rows);
  }

  /**
   * Lay the grid for this frame's screen and camera (26, N1). At Home: exactly `resize`. Away from it: cells are
   * 1, 2 or 3 times their Home size on a grid fixed to the world, and the phosphor, the particles, the panic sweep
   * and the shock rings move with the world.
   */
  place(sc: ScreenInfo): void {
    const L = this.lat;
    L.update(sc);
    homeInView(sc, this.homeV);
    followPoints(this.parts, PARTICLE_CAP, PART, L.dx, L.dy);
    this.panicX -= L.dx;
    this.panicY -= L.dy;
    if (L.home) {
      this.resize(sc.worldW, sc.worldH);
      return;
    }
    this.cell = 1 / L.k;
    this.x0 = L.x0;
    this.yTop = L.yTop;
    if (!this.alloc(L.w, L.h) && L.kept && (L.shiftX !== 0 || L.shiftY !== 0)) {
      const w = this.cols;
      const h = this.rows;
      shiftGrid(this.code, w, h, L.shiftX, L.shiftY, CH.space);
      shiftGrid(this.ink, w, h, L.shiftX, L.shiftY);
      shiftGrid(this.paper, w, h, L.shiftX, L.shiftY);
      shiftGrid(this.inkI, w, h, L.shiftX, L.shiftY);
      shiftGrid(this.paperI, w, h, L.shiftX, L.shiftY);
    }
  }

  /** (Re)allocate the cell arrays for cols × rows; false if they were already that size. */
  private alloc(cols: number, rows: number): boolean {
    if (cols === this.cols && rows === this.rows) return false;
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.code = new Uint8Array(n).fill(CH.space);
    this.ink = new Uint8Array(n);
    this.paper = new Uint8Array(n);
    this.inkI = new Float32Array(n);
    this.paperI = new Float32Array(n);
    this.pri = new Float32Array(n);
    this.stamp = new Uint32Array(n);
    this.lock = new Uint8Array(n);
    this.rowShift = new Float32Array(rows);
    return true;
  }

  /** Cell column / row of a world position (may be out of range). */
  colOf(x: number): number {
    return Math.floor((x - this.x0) / this.cell);
  }
  rowOf(y: number): number {
    return Math.floor((this.yTop - y) / this.cell);
  }
  /** World centre of a cell. */
  cx(c: number): number {
    return this.x0 + (c + 0.5) * this.cell;
  }
  cy(r: number): number {
    return this.yTop - (r + 0.5) * this.cell;
  }

  /**
   * Write one symbol. Highest intensity keeps the ink; a different colour that loses becomes the paper
   * (attribute clash). Same colour adds (07 mixing rule: light adds).
   */
  put(c: number, r: number, code: number, hue: number, I: number, clash = true): void {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows || !(I > 0.02)) return;
    const i = r * this.cols + c;
    if (this.lock[i]) return;
    if (!clash) {
      // Decoration (beat rings, punctuation, trails): never clashes, only shows where nothing brighter is.
      if (I > this.pri[i] && (this.stamp[i] !== this.frameNo || this.ink[i] === hue || I > this.pri[i] * 1.5)) {
        // Not stamped: matter written later in the frame replaces decoration without a clash.
        this.code[i] = code;
        this.ink[i] = hue;
        this.inkI[i] = I;
        this.pri[i] = I;
      }
      return;
    }
    if (this.stamp[i] !== this.frameNo) {
      this.stamp[i] = this.frameNo;
      if (I >= this.pri[i]) {
        this.code[i] = code;
        this.ink[i] = hue;
        this.inkI[i] = I;
        this.pri[i] = I;
      }
      return;
    }
    if (I > this.pri[i]) {
      if (this.ink[i] !== hue && this.inkI[i] > 0.1) {
        this.paper[i] = this.ink[i];
        this.paperI[i] = Math.max(this.paperI[i], Math.min(0.5, this.inkI[i] * 0.45));
        this.clashes++;
      }
      this.code[i] = code;
      this.ink[i] = hue;
      this.inkI[i] = I;
      this.pri[i] = I;
    } else if (hue !== this.ink[i]) {
      if (this.paperI[i] < I * 0.45) {
        this.paper[i] = hue;
        this.paperI[i] = Math.min(0.5, I * 0.45);
        this.clashes++;
      }
    } else {
      this.inkI[i] = Math.min(1.6, this.inkI[i] + I * 0.25);
    }
  }

  /** Paper only (glow behind symbols, the Bang's flood). */
  paperAt(c: number, r: number, hue: number, I: number): void {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return;
    const i = r * this.cols + c;
    if (this.lock[i]) return;
    if (I > this.paperI[i]) {
      this.paper[i] = hue;
      this.paperI[i] = Math.min(0.5, I);
    }
  }

  /** True black: a Void's core. Clears and locks the cell for the rest of the frame. */
  private blackout(c: number, r: number): void {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return;
    const i = r * this.cols + c;
    this.lock[i] = 1;
    this.code[i] = CH.space;
    this.inkI[i] = 0;
    this.paperI[i] = 0;
  }

  // ───────────────────────── palette ─────────────────────────

  private buildPalette(f: VideoFrame): void {
    const p = this.pal;
    const P = f.palette;
    const set = (k: number, r: number, g: number, b: number) => {
      p[k * 3] = r;
      p[k * 3 + 1] = g;
      p[k * 3 + 2] = b;
    };
    set(GP.black, 0, 0, 0);
    // The void's tint, lifted so it is visible as paper (it is used only at low intensity).
    set(GP.tint, Math.min(1, P.tint[0] * 4 + 0.02), Math.min(1, P.tint[1] * 4 + 0.02), Math.min(1, P.tint[2] * 4 + 0.03));
    for (let k = 0; k < 8; k++) set(GP.kind + k, P.kinds[k * 3], P.kinds[k * 3 + 1], P.kinds[k * 3 + 2]);
    set(GP.accent, P.accent[0], P.accent[1], P.accent[2]);
    set(GP.white, 1, 0.96, 0.9);
    for (let k = 0; k < 4; k++) {
      const s = [2, 6, 10, 15][k];
      set(GP.ramp + k, P.ramp[s * 3], P.ramp[s * 3 + 1], P.ramp[s * 3 + 2]);
    }
  }

  // ───────────────────────── particles (punctuation) ─────────────────────────

  private spark(x: number, y: number, vx: number, vy: number, life: number, code: number, hue: number, I: number): void {
    const o = this.partCursor * PART;
    this.partCursor = (this.partCursor + 1) % PARTICLE_CAP;
    const d = this.parts;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = vx;
    d[o + 3] = vy;
    d[o + 4] = this.wall;
    d[o + 5] = life;
    d[o + 6] = code;
    d[o + 7] = hue;
    d[o + 8] = I;
  }

  private burst(x: number, y: number, n: number, speed: number, hue: number, I: number, life: number): void {
    const count = Math.floor(n * this.particleScale);
    const codes = [CH.dot, CH.quote, CH.comma, CH.star, CH.tick, CH.dot];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.spark(x, y, Math.cos(a) * s, Math.sin(a) * s, life * (0.6 + Math.random() * 0.6), codes[(Math.random() * codes.length) | 0], hue, I);
    }
  }

  private flashLevel(id: number): number {
    let best = 0;
    for (let k = 0; k < 64; k++) {
      if (this.flashId[k] !== id) continue;
      const age = this.wall - this.flashAt[k];
      if (age < 0 || age > 0.6) continue;
      best = Math.max(best, this.flashS[k] * Math.exp(-age / 0.14));
    }
    return best;
  }

  // ───────────────────────── build ─────────────────────────

  build(f: VideoFrame): void {
    this.place(f.screen);
    this.wall = f.wall;
    this.frameNo = (this.frameNo + 1) >>> 0 || 1;
    this.clashes = 0;
    this.buildPalette(f);
    const s = f.snap;
    const rep = f.report;
    const n = f.hasWorld ? Math.min(256, s[SH.objectCount] | 0) : 0;
    const started = f.touched || (f.hasWorld && s[SH.started] > 0);
    const g = this.g;
    g.black = !started;
    const dt = f.dt;
    const rm = f.reducedMotion;
    const sr = f.sampleRate > 0 ? f.sampleRate : 48000;

    // Hold: the world is frozen and the light hangs.
    const hold = f.hasWorld ? s[SH.hold] | 0 : 0;
    if (hold > 0 && this.holdSince < 0) this.holdSince = f.wall;
    if (hold === 0) this.holdSince = -1;
    const hl = holdLook(hold, this.holdSince < 0 ? 0 : f.wall - this.holdSince);

    // Persistence: phosphor in text mode. Lit cells fade, and on the way down turn into dots.
    const el = f.hasWorld ? s[SH.elasticity] : 0.5;
    const echoes = rep ? Math.min(4, rep[RH.echoCount]) : 0;
    const tau = 0.05 + 0.18 * el * el + 0.04 * echoes;
    const keep = Math.exp((-dt * hl.decay) / tau);
    const keepPaper = Math.exp((-dt * hl.decay) / 0.12);
    const N = this.cols * this.rows;
    for (let i = 0; i < N; i++) {
      this.lock[i] = 0;
      let I = this.inkI[i] * keep;
      if (I < 0.07) {
        I = 0;
        this.code[i] = CH.space;
      } else if (I < 0.5 && this.code[i] !== CH.space && this.code[i] !== CH.dot) {
        // Left behind: the symbol fades to a dot (a moving object trails dots, not copies of itself).
        this.code[i] = CH.dot;
        I *= 0.6;
      }
      this.inkI[i] = I;
      this.pri[i] = I * 0.6;
      this.paperI[i] *= keepPaper;
      if (this.paperI[i] < 0.03) this.paperI[i] = 0;
    }

    // Master signals.
    let voiceSum = 0;
    if (rep) {
      const vc = Math.min(48, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) voiceSum += rep[80 + v * 8 + VF.amp];
    }
    let heatSum = 0;
    for (let i = 0; i < n; i++) heatSum += s[SNAP_HEADER + i * OBJ_STRIDE + OF.temperature];
    const target = rep ? Math.min(1, Math.max(rep[RH.peak], voiceSum * 0.25)) : Math.min(1, heatSum * 0.15);
    this.energy += (target - this.energy) * Math.min(1, dt * (target > this.energy ? 8 : 0.9));
    const presT = started ? Math.min(1, this.energy * 2.5 + (n > 0 ? 0.15 : 0)) : 0;
    g.presence += (presT - g.presence) * Math.min(1, dt * 0.8);
    const clip = rep ? Math.min(1, rep[RH.clipping] * 0.6 + Math.max(0, rep[RH.gainReduction]) / 12) : 0;
    g.split += (clip - g.split) * Math.min(1, dt * (clip > g.split ? 20 : 3));
    const pressure = rep ? rep[RH.pressure] | 0 : 1;
    g.collapse += ((pressure >= 4 ? 1 : 0) - g.collapse) * Math.min(1, dt * (pressure >= 4 ? 6 : 1.5));
    // Slow attribute blink: toggles every two beats (about 0.5 Hz at 124 BPM; under 1 Hz at any tempo
    // up to 240), well under Safe Light's 3 flashes/s even if it covered the screen. Caused by the beat.
    const bb = f.hasWorld && s[SH.bpm] > 0 ? s[SH.beat] / 2 : f.wall * 0.5;
    g.blink = Math.floor(bb) & 1;

    this.idIndex.clear();
    for (let i = 0; i < n; i++) this.idIndex.set(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);

    // Events whose sound has landed.
    this.events(f, n);
    this.shock.update(f.fired, f.wall, f.reducedMotion);
    this.shockFollow.apply(this.shock, this.lat.dx, this.lat.dy);

    // Kick → whole rows shift (a speaker-cone shove in text mode), bass → row wobble.
    const kickT = Math.max(rep ? rep[RH.lastKickTime] : -1, f.hasWorld ? s[SH.lastKickTime] : -1);
    if (kickT > this.lastKickSample && (Number.isNaN(f.sample) || kickT <= f.sample + sr * 0.004)) {
      this.lastKickSample = kickT;
      const age = Number.isNaN(f.sample) ? 0 : Math.max(0, (f.sample - kickT) / sr);
      if (age < 0.15) {
        this.kickWall = f.wall - age;
        this.kickLevel = rep && rep[RH.kickLevel] > 0 ? rep[RH.kickLevel] : 0.8;
        const ai = this.idIndex.get(s[SH.anchorId]);
        this.kickRow = ai !== undefined ? this.rowOf(s[SNAP_HEADER + ai * OBJ_STRIDE + OF.y]) : this.rows / 2;
      }
    }
    const kAge = f.wall - this.kickWall;
    const kEnv = kAge >= 0 && kAge < 0.4 ? this.kickLevel * Math.exp(-kAge / 0.07) : 0;
    const motion = (rm ? 0.25 : 1) * hl.motion;
    const bass = rep ? rep[RH.bassEnergy] : 0;
    for (let r = 0; r < this.rows; r++) {
      const fall = Math.exp(-Math.abs(r - this.kickRow) / Math.max(3, this.rows * 0.35));
      this.rowShift[r] = (kEnv * 4 * fall + Math.sin(r * 0.9 + f.wall * 5.3) * bass * 1.3) * motion;
    }

    // Bang: paper floods with the accent (a bloom of colour, not a white-out), punctuation flies.
    const bAge = f.wall - this.bangWall;
    g.invert = bAge >= 0 && bAge < 0.9 ? Math.exp(-bAge * 4) * (f.safeLight ? 0.35 : 0.6) : 0;

    // Beat Rings around Pulsars: faint dotted rings, the ring of the beat about to land a little brighter.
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
        const px = s[o + OF.x];
        const py = s[o + OF.y];
        const copies = this.seamBegin(f.screen, px, py, kmax * spacing + this.cell);
        for (let ci = 0; ci < copies; ci++) {
          this.seamAt(ci);
          for (let k = 1; k <= kmax; k++) {
            const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
            const I = (ringA * (anchor ? 0.16 : 0.1) * (k % bpb === 0 ? 1.5 : 1) * (1 + near * 1.6)) / (1 + k * 0.12);
            this.ring(px + this.seamOx, py + this.seamOy, k * spacing, GP.kind + Kind.Pulsar, I, 'beat');
          }
        }
        this.seamEnd();
      }
    }

    // Interference pairs (nodes dark, antinodes bright).
    interferencePartners(s, n, this.partner);

    // Matter.
    const shareN = sharingIds(rep, this.shareIds);
    const tickRate = rep && rep[RH.tickRate] > 0 ? rep[RH.tickRate] : 60;
    const turn = sharingTurn(f.time, f.wall, tickRate, f.safeLight ? 2.5 : 6, shareN);
    for (let i = 0; i < n; i++) this.matter(f, i, spacing, shareN, turn, hl.motion);
    // Stream energies (27): Acid pools and drops, Lightning arcs.
    drawEnergyFx(s, f.sampleRate, 0.9, f.reducedMotion, this.eSink);

    // The panic sweep: a bright wipe racing out from the centre; matter fades as it passes.
    const pAge = f.wall - this.panicWall;
    if (pAge >= 0 && pAge < 2) {
      const R = pAge * PANIC_SPEED;
      const fade = 1 - pAge / 2;
      this.ring(this.panicX, this.panicY, R, GP.accent, 1.2 * fade, 'heavy');
      this.ring(this.panicX, this.panicY, R - this.cell, GP.white, 0.6 * fade, 'line');
    }
    // Bang shockwave.
    if (bAge >= 0 && bAge < 1.8) {
      const fade = Math.pow(1 - bAge / 1.8, 2);
      // Centred on the world's centre (Home), where the World throws matter from, at its world size (26 N1, rule 1).
      // Off screen, the part that reaches the view comes in from Home's direction. The paper flood stays screen-wide.
      const hx = this.homeV.x;
      const hy = this.homeV.y;
      this.ring(hx, hy, bAge * 1.45, GP.white, (f.safeLight ? 0.9 : 1.3) * fade, 'heavy');
      this.ring(hx, hy, bAge * 1.45 * 0.82, GP.kind + Kind.Pulse, 0.7 * fade, 'line');
      if (g.invert > 0.02) for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.paperAt(c, r, GP.accent, g.invert);
    }

    // Annihilation: a ring of '*' characters racing out (no other ring is made of stars) with a dotted wake one
    // cell inside it. Ramped and faded (Safe Light); characters only, never a flood of paper.
    for (let si = 0; si < this.shock.count; si++) {
      const sk = this.shock.list[si];
      this.ring(sk.x, sk.y, Math.max(this.cell * 0.6, sk.r), GP.white, 1.3 * sk.level, 'shock');
      if (sk.r > this.cell * 1.6) this.ring(sk.x, sk.y, sk.r - this.cell, GP.accent, 0.5 * sk.level, 'dots');
    }

    // Punctuation particles.
    this.particles(motion);

    // Touches: instant (rule 2).
    this.touches(f);

    // Before the first touch: one breathing point.
    if (!started) {
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      this.put(this.colOf(0), this.rowOf(0), CH.pip, GP.accent, 0.25 + 0.5 * br);
    }
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      this.ring(f.firstTouch.x, f.firstTouch.y, 0.02 + age * 0.55, GP.kind + Kind.Pulse, Math.exp(-age * 1.1) * 1.4, 'line');
    }

    // Pressure 4: the palette collapses and light gets chunky (handled per cell by the renderer, via g.collapse).
    void Role;
  }

  // ───────────────────────── shapes ─────────────────────────

  /**
   * A ring of characters at radius R. 'line' follows the circle with - / | \, 'heavy' uses '#',
   * 'dots' uses '.', 'shock' (annihilation) uses '*'. `mod` (optional) scales intensity per cell (interference).
   */
  ring(x: number, y: number, R: number, hue: number, I: number, style: 'line' | 'heavy' | 'dots' | 'harsh' | 'beat' | 'shock', mod?: (cx: number, cy: number) => number): void {
    if (R <= 0 || I < 0.02) return;
    const h = this.cell;
    const r0 = Math.max(0, this.rowOf(y + R + h));
    const r1 = Math.min(this.rows - 1, this.rowOf(y - R - h));
    const c0 = Math.max(0, this.colOf(x - R - h));
    const c1 = Math.min(this.cols - 1, this.colOf(x + R + h));
    const half = h * 0.5;
    const ro = (R + half) * (R + half);
    const ri = R > half ? (R - half) * (R - half) : 0;
    for (let r = r0; r <= r1; r++) {
      const py = this.cy(r);
      const dy = py - y;
      const outer = ro - dy * dy;
      if (outer < 0) continue;
      // Only the columns whose centres can lie in the annulus: two short runs per row.
      const xo = Math.sqrt(outer);
      const inner = ri - dy * dy;
      const xi = inner > 0 ? Math.sqrt(inner) : 0;
      const la = Math.max(c0, this.colOf(x - xo) - 1);
      const lb = Math.min(c1, this.colOf(x - xi) + 1);
      const ra = Math.max(c0, this.colOf(x + xi) - 1);
      const rb = Math.min(c1, this.colOf(x + xo) + 1);
      for (let c = la; c <= rb; c++) {
        if (c > lb && c < ra) c = ra;
        const px = this.cx(c);
        const dx = px - x;
        const d = Math.sqrt(dx * dx + dy * dy);
        const e = Math.abs(d - R);
        if (e > half) continue;
        // A copy across the seam keeps to its own cell, where it's the nearest copy (26 N1).
        if (this.clipHx > 0 && (Math.abs(px - x) > this.clipHx || Math.abs(py - y) > this.clipHy)) continue;
        let k = I * (1 - (e / half) * 0.35);
        if (mod) k *= mod(px - this.seamOx, py - this.seamOy);
        if (k < 0.03) continue;
        let code: number;
        if (style === 'beat') {
          // Every other cell around the circle, decoration only: never reads as a Pulse.
          if ((((Math.atan2(dy, dx) / (Math.PI * 2)) * R) / h) * 2 % 2 < 1) continue;
          this.put(c, r, CH.dot, hue, k, false);
          continue;
        }
        if (style === 'dots') code = CH.dot;
        else if (style === 'heavy') code = CH.hash;
        else if (style === 'shock') code = CH.star;
        else {
          // Tangent direction: perpendicular to the radius. Angle of the normal folded to 0..π.
          let a = Math.atan2(dy, dx);
          if (a < 0) a += Math.PI;
          const sector = Math.floor(((a + Math.PI / 8) % Math.PI) / (Math.PI / 4)); // 0: normal → |, 1: \, 2: -, 3: /
          const dir = sector === 0 ? 2 : sector === 1 ? 3 : sector === 2 ? 0 : 1;
          code = style === 'harsh' ? LINE_HARSH[dir] : LINE[dir];
        }
        this.put(c, r, code, hue, k, style !== 'dots');
      }
    }
  }

  /**
   * Ring copies across the field's seam (26 N1: wavefronts wrap with the field): list the copies of a ring at view
   * (x, y) reaching `reach` su that show in the view. One, at (0, 0) and unclipped, while the field is closed.
   */
  private seamBegin(sc: ScreenInfo, x: number, y: number, reach: number): number {
    seamCell(sc, this.seamHalf);
    return seamImages(x, y, reach, sc, this.seam);
  }
  /** Draw copy `i` next: its offset, and its cell as the clip (none while closed). */
  private seamAt(i: number): void {
    this.seamOx = this.seam[2 * i];
    this.seamOy = this.seam[2 * i + 1];
    this.clipHx = this.seamHalf[0];
    this.clipHy = this.seamHalf[1];
  }
  private seamEnd(): void {
    this.seamOx = this.seamOy = this.clipHx = this.clipHy = 0;
  }

  /** A run of characters along a segment (Strings, streaks). */
  private line(ax: number, ay: number, bx: number, by: number, hue: number, I0: number, I1: number, codeFn: (u: number, dir: number) => number, offFn?: (u: number) => number): void {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    const ux = len > 1e-6 ? (bx - ax) / len : 1;
    const uy = len > 1e-6 ? (by - ay) / len : 0;
    let ang = Math.atan2(uy, ux);
    if (ang < 0) ang += Math.PI;
    const sector = Math.floor(((ang + Math.PI / 8) % Math.PI) / (Math.PI / 4)); // 0 -, 1 /, 2 |, 3 \
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const off = offFn ? offFn(u) : 0;
      const x = ax + (bx - ax) * u - uy * off;
      const y = ay + (by - ay) * u + ux * off;
      this.put(this.colOf(x), this.rowOf(y), codeFn(u, sector), hue, I0 + (I1 - I0) * u);
    }
  }

  private matter(f: VideoFrame, i: number, spacing: number, shareN: number, turn: number, motion: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    const id = s[o + OF.id];
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const rad = s[o + OF.radius];
    const flags = s[o + OF.flags];
    const temp = Math.max(0, s[o + OF.temperature]);
    const rep = f.report;
    const vo = f.voices.get(id);
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharing = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    const dying = (flags & Flag.Dying) !== 0;
    const col = this.colOf(x);
    const row = this.rowOf(y);
    // Loudness → colour intensity (temperature stands in before audio).
    let I = 0.5 + 0.35 * Math.min(1, temp) + amp * 0.9 + this.flashLevel(id) * 0.9;
    if (dying) I *= 0.45;
    if (muted) I *= 0.32;
    // Pressure 3: sharing objects take turns, slowed for Safe Light, small objects only.
    if (sharing && rad < 0.06 && shareN > 1) I *= sharingLit(rankOf(this.shareIds, shareN, id), shareN, turn) ? 1.15 : 0.35;
    // Timbre steps → ink steps: the colour steps with the recipe (muted matter keeps its own colour, dimmed).
    const step = muted ? 0 : harshStep(harsh);
    let hue = GP.kind + Math.min(7, kind);
    if (kind !== Kind.Visitor && kind !== Kind.Void && step >= 2) hue = step === 3 ? GP.white : GP.accent;
    // Pitch → which character: low notes heavy, high notes light.
    const low = pitch > 0 && pitch < 160;
    const dense = harsh > 0.5; // harshness → denser characters

    switch (kind) {
      case Kind.Pulse: {
        const strength = Math.max(0, s[o + OE.pulse.strength]);
        const rk = s[o + OE.pulse.ringKind] | 0;
        const strikes = (flags & Flag.Strikes) !== 0;
        const echo = (flags & Flag.Echo) !== 0;
        const kick = rk === 1 || rk === 3;
        const snare = rk === 2 || rk === 3;
        let Ip = Math.pow(strength, 1.4) * (strikes ? 1 : 0.3) * (echo ? 0.6 : 1) * (dying ? 0.4 : 1) * (muted ? 0.32 : 1);
        if (Ip < 0.03 || rad <= 0) break;
        Ip = Math.min(1.2, Ip);
        const src = s[o + OE.pulse.source];
        const si = this.idIndex.get(src);
        let mod: ((cx: number, cy: number) => number) | undefined;
        if (si !== undefined && this.partner[si] >= 0) {
          const ps = SNAP_HEADER + si * OBJ_STRIDE;
          const pp = SNAP_HEADER + this.partner[si] * OBJ_STRIDE;
          const ax = s[ps + OF.x], ay = s[ps + OF.y], bx = s[pp + OF.x], by = s[pp + OF.y];
          mod = (cx, cy) => 0.12 + 0.88 * interferenceFactor(cx, cy, ax, ay, bx, by, spacing);
        }
        const style = !strikes ? 'dots' : kick ? 'heavy' : 'line';
        const ghosts = echo ? 2 : (rep ? Math.min(2, rep[RH.echoCount]) : 0) > 0 && strikes ? 1 : 0;
        // Across the seam too (an echo's origin is a mirror image outside the world: it doesn't wrap).
        const copies = echo ? 1 : this.seamBegin(f.screen, x, y, rad + this.cell);
        for (let ci = 0; ci < copies; ci++) {
          if (!echo) this.seamAt(ci);
          const cx = x + this.seamOx;
          const cy = y + this.seamOy;
          this.ring(cx, cy, rad, GP.kind + Kind.Pulse, Ip, style, mod);
          if (snare && strikes) this.ring(cx, cy, rad - this.cell * 0.9, GP.kind + Kind.Pulse, Ip * 0.8, 'line', mod);
          // Echo → ghost rings of dots trailing inside.
          for (let k = 1; k <= ghosts; k++) this.ring(cx, cy, rad - this.cell * (1 + k * 1.2), GP.kind + Kind.Pulse, Ip * Math.pow(0.45, k), 'dots', mod);
        }
        this.seamEnd();
        break;
      }
      case Kind.Spark: {
        const audible = (flags & Flag.Audible) !== 0;
        const life = Math.max(0, Math.min(1, s[o + OE.spark.life] * 2));
        const vx = s[o + OF.vx];
        const vy = s[o + OF.vy];
        const sp = Math.hypot(vx, vy);
        const Is = I * life * (audible ? 1.1 : 0.6);
        if (sp > 0.05) {
          const len = Math.min(2.5, 0.6 + sp * 2.5) * this.cell;
          this.line(x - (vx / sp) * len, y - (vy / sp) * len, x, y, hue, Is * 0.35, Is * 0.8, (_u, dir) => LINE[dir]);
        }
        this.put(col, row, audible ? CH.star : CH.plus, hue, Is);
        break;
      }
      case Kind.Mass: {
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const R = Math.max(rad, 0.01);
        const ramp = low ? MASS_BLOCK : MASS_ASCII;
        const Im = I * (0.75 + glow * 0.6);
        const shift = dense ? -2 : 0;
        if (R < this.cell * 0.75) {
          this.put(col, row, R < this.cell * 0.4 ? (low ? CH.shade75 : CH.o) : low ? CH.block : CH.at, hue, Im);
        } else {
          const rr = Math.ceil(R / this.cell) + 1;
          for (let r = row - rr; r <= row + rr; r++) {
            for (let c = col - rr; c <= col + rr; c++) {
              const d = Math.hypot(this.cx(c) - x, this.cy(r) - y) / R;
              if (d > 1.05) continue;
              const k = Math.max(0, Math.min(ramp.length - 1, Math.floor(d * (ramp.length - 1)) + shift));
              this.put(c, r, ramp[k], hue, Im * (1 - d * 0.45));
            }
          }
        }
        // Motes (= units held), orbiting.
        const spin = s[o + OE.mass.spin];
        for (let u = 0; u < units; u++) {
          const ring = u % 3;
          const orbit = Math.max(R * (1.5 + ring * 0.35), R + this.cell * (1 + ring * 0.7));
          const speed = (0.9 + ring * 0.35) * (1 + Math.abs(spin) * 0.5) * (ring === 1 ? -1 : 1) * Math.max(0.05, motion);
          const a = f.wall * speed + u * Math.PI * 2 * 0.618 + id;
          const mx = x + Math.cos(a) * orbit;
          const my = y + Math.sin(a) * orbit * (0.55 + ring * 0.15);
          this.put(this.colOf(mx), this.rowOf(my), Math.sin(a) < 0 ? CH.o : CH.dot, hue, Im * (Math.sin(a) < 0 ? 0.85 : 0.5));
        }
        break;
      }
      case Kind.Stream: {
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        if (count < 2) break;
        const set = low ? STREAM_HEAVY : STREAM_LIGHT;
        let ax = s[SNAP_POINTS_BASE + first * 2];
        let ay = s[SNAP_POINTS_BASE + first * 2 + 1];
        let arc = 0;
        const flow = f.wall * 9 * Math.max(0.05, motion);
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = s[pb];
          const by = s[pb + 1];
          const seg = Math.hypot(bx - ax, by - ay);
          const steps = Math.max(1, Math.ceil(seg / (this.cell * 0.5)));
          for (let k = 1; k <= steps; k++) {
            const u = k / steps;
            arc += seg / steps;
            const head = (p - 1 + u) / (count - 1);
            const ci = Math.floor(arc / (this.cell * 0.6) - flow);
            const code = dense ? STREAM_HEAVY[((ci % 6) + 6) % 6] : set[((ci % set.length) + set.length) % set.length];
            this.put(this.colOf(ax + (bx - ax) * u), this.rowOf(ay + (by - ay) * u), code, hue, I * (0.42 + 0.7 * head * head));
          }
          ax = bx;
          ay = by;
        }
        // Head: an arrow pointing along the flow.
        const pl = SNAP_POINTS_BASE + (first + count - 2) * 2;
        const dx = ax - s[pl];
        const dy = ay - s[pl + 1];
        const headCode = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? CH.gt : CH.lt) : dy > 0 ? CH.caret : CH.v;
        this.put(this.colOf(ax), this.rowOf(ay), headCode, hue, Math.min(1.3, I * 1.1));
        drawStreamEnergy(s, o, f.time, I, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        const Ic = I * (anchor ? 1.1 : 0.9) * (0.75 + 0.5 * breath);
        // A beacon, not a spark: the starburst core with sturdy double arms (= and ‖) that breathe.
        this.put(col, row, CH.starburst, GP.white, Ic * 0.9);
        this.put(col, row, CH.starburst, hue, Ic);
        const arm = breath > 0.45 ? 2 : 1;
        for (let k = 1; k <= arm; k++) {
          const Ia = Ic * (k === 1 ? 0.75 : 0.5 * breath);
          this.put(col - k, row, CH.eq, hue, Ia);
          this.put(col + k, row, CH.eq, hue, Ia);
          this.put(col, row - k, CH.bars, hue, Ia);
          this.put(col, row + k, CH.bars, hue, Ia);
        }
        if (anchor) {
          const Id = Ic * (0.35 + 0.4 * breath);
          this.put(col - 1, row - 1, CH.back, hue, Id);
          this.put(col + 1, row + 1, CH.back, hue, Id);
          this.put(col + 1, row - 1, CH.slash, hue, Id);
          this.put(col - 1, row + 1, CH.slash, hue, Id);
        }
        break;
      }
      case Kind.String: {
        const x2 = s[o + OE.string.x2];
        const y2 = s[o + OE.string.y2];
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const ph = s[o + OE.string.phase];
        const vib = Math.min(0.06, ampV) * Math.cos(ph);
        const vibrating = ampV > 0.004;
        const Is = I * (0.8 + Math.min(1, ampV * 30) * 0.5);
        this.line(
          x,
          y,
          x2,
          y2,
          hue,
          Is,
          Is,
          (_u, dir) => (vibrating ? CH.tilde : dense ? LINE_HARSH[dir] : LINE[dir]),
          (u) => vib * Math.sin(Math.PI * u),
        );
        this.put(col, row, CH.plus, hue, Is * 1.1);
        this.put(this.colOf(x2), this.rowOf(y2), CH.plus, hue, Is * 1.1);
        break;
      }
      case Kind.Void: {
        // At least a 3 × 3 hole, so the true-black disc reads even when the core is one cell wide.
        const core = Math.max(this.cell * 1.25, s[o + OE.void.core] || rad);
        const fill = Math.max(0, Math.min(1, s[o + OE.void.rim]));
        const rr = Math.ceil(core / this.cell) + 2;
        const pages = 6;
        const lit = Math.round(fill * pages);
        const Iv = dying ? 0.5 : 1;
        for (let r = row - rr; r <= row + rr; r++) {
          for (let c = col - rr; c <= col + rr; c++) {
            const dx = this.cx(c) - x;
            const dy = this.cy(r) - y;
            const d = Math.hypot(dx, dy);
            if (d < core) this.blackout(c, r);
            else if (d < core + this.cell * 1.05) {
              // Rim memory: six pages around the rim, filled clockwise from the top as it captures.
              let a = Math.atan2(dx, dy);
              if (a < 0) a += Math.PI * 2;
              const page = Math.floor((a / (Math.PI * 2)) * pages);
              const full = page < lit;
              // The warped rim: empty pages shimmer slowly between two light shades.
              const wob = (Math.floor(f.wall * 1.3 + a * 2) & 1) === 0;
              this.put(c, r, full ? CH.shade75 : wob ? CH.shade25 : CH.shade50, GP.kind + Kind.Void, (full ? 1 : 0.62) * Iv);
            } else if (d < core + this.cell * 2.1) {
              // Warped surroundings: a faint second rim of dots that drifts round.
              const a = Math.atan2(dx, dy) + f.wall * 0.4 * Math.max(0.1, motion);
              if ((Math.floor(a * 3) & 1) === 0) this.put(c, r, CH.dot, GP.kind + Kind.Void, 0.3 * Iv, false);
            }
          }
        }
        break;
      }
      case Kind.Visitor: {
        const t = f.wall + id * 1.7;
        const jx = (Math.sin(t * 2.3) * 0.6 + Math.sin(t * 7.9) * 0.3 * (Math.floor(t * 3) % 2)) * this.cell;
        const jy = (Math.cos(t * 1.7) * 0.6 + Math.sin(t * 11.3) * 0.3) * this.cell;
        const vc = this.colOf(x + jx);
        const vr = this.rowOf(y + jy);
        this.put(vc, vr, CH.diamond, GP.kind + Kind.Visitor, I);
        const a = t * 3.7;
        this.put(this.colOf(x + jx + Math.cos(a) * this.cell * 1.6), this.rowOf(y + jy + Math.sin(a * 1.3) * this.cell * 1.6), CH.dot, GP.kind + Kind.Visitor, I * 0.8);
        // The Surveyor's markers (type 1; e3 Pulsar, e4 step mask, e5 player-placed): o per onset, O on its step, x if the
        // player placed it. Step 0 at the top, clockwise; 3 cells out, because a Pulsar's arms cover the first 2.
        const mp = s[o + OE.visitor.type] === 1 ? this.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (mp !== undefined) {
          const po = SNAP_HEADER + mp * OBJ_STRIDE;
          const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
          const cur = Math.floor((bars - Math.floor(bars)) * 16);
          for (let st = 0; st < 16; st++) {
            if (!((s[o + OF.e4] >> st) & 1)) continue;
            const ma = Math.PI / 2 - (st / 16) * Math.PI * 2;
            const placed = (s[o + OF.e5] >> st) & 1;
            this.put(this.colOf(s[po + OF.x] + Math.cos(ma) * this.cell * 3), this.rowOf(s[po + OF.y] + Math.sin(ma) * this.cell * 3), placed ? CH.x : cur === st ? CH.O : CH.o, GP.kind + Kind.Visitor, cur === st ? I * 1.2 : I * 0.55);
          }
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(f, s, o, x, y, I, amp, motion);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, I, amp, spacing);
        // The Saucer's beam while it scans (audible as the rising sweep, rule 1): / : \\ cells widening from the Saucer down
        // to its target, and a row of = climbing back up as the sweep rises (e4 = 0..1).
        const bp = s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning ? this.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (bp !== undefined) {
          const to = SNAP_HEADER + bp * OBJ_STRIDE;
          const ax = x + jx, ay = y + jy, bx = s[to + OF.x], by = s[to + OF.y];
          const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / this.cell));
          const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
          const hue = GP.kind + Kind.Visitor;
          const rung = Math.max(1, Math.min(steps, Math.round((1 - sw) * steps)));
          for (let k = 1; k <= steps; k++) {
            const u = k / steps;
            const bc = this.colOf(ax + (bx - ax) * u);
            const br = this.rowOf(ay + (by - ay) * u);
            const lit = k === rung;
            const bi = I * (lit ? 0.9 : 0.5);
            // Not decoration: on the target it must still show, and clashing with what it scans is this chip's way.
            this.put(bc, br, lit ? CH.eq : CH.colon, hue, bi);
            this.put(bc - k, br, CH.slash, hue, bi);
            this.put(bc + k, br, CH.back, hue, bi);
            if (lit) for (let w = 1; w < k; w++) {
              this.put(bc - w, br, CH.eq, hue, bi);
              this.put(bc + w, br, CH.eq, hue, bi);
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }

  private readonly vp = { x: 0, y: 0 };

  /**
   * The Swarm's silent boids (e4 flock size; e5 of them are real Sparks, drawn as '*'): punctuation drifting round
   * the diamond, brighter while its hat cloud plays (rule 1: caused by a sound). Decoration, so it never clashes,
   * and it thins with the particle budget like the rest of Glyph's punctuation.
   */
  private swarmMotes(f: VideoFrame, s: Float64Array, o: number, x: number, y: number, I: number, amp: number, motion: number): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.floor(Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0)) * this.particleScale);
    if (silent <= 0) return;
    const hue = GP.kind + Kind.Visitor;
    const Im = Math.min(1, I * 0.32 + amp * 0.6);
    const t = f.wall * Math.max(0.1, motion) * (f.reducedMotion ? 0.4 : 1);
    const p = this.vp;
    for (let i = 0; i < silent; i++) {
      swarmMote(i, flock, x, y, t, p);
      this.put(this.colOf(p.x), this.rowOf(p.y), SWARM_MOTES[i & 3], hue, Im, false);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells; ring r step s = bit 16r + s):
   * a shade block per live cell, the densest shade as the once-a-bar sweep crosses it (when it ticks). Shades, not
   * solid blocks, so the Visitor blink inverts them instead of blanking them. They're the sound's
   * own pattern, so they clash like matter. No Pulsar: e3 is the
   * Hive's own id (it is its own centre and sits still), so the cells ring the diamond.
   */
  private hiveCells(s: Float64Array, o: number, I: number, amp: number, spacing: number): void {
    const ci = this.idIndex.get(s[o + OE.visitor.target]);
    const cells = s[o + OF.e4];
    if (ci === undefined || !(cells > 0)) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const cur = Math.floor((bars - Math.floor(bars)) * 16) % 16;
    const hue = GP.kind + Kind.Visitor;
    const p = this.vp;
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        hiveCellPos(cx, cy, spacing, ring, st, p);
        const on = st === cur;
        this.put(this.colOf(p.x), this.rowOf(p.y), on ? CH.shade75 : ring === 0 ? CH.shade50 : CH.shade25, hue, on ? Math.min(1.3, I * 1.1 + amp * 0.4) : I * (0.6 - ring * 0.08));
      }
    }
  }

  private events(f: VideoFrame, n: number): void {
    const ev = f.fired;
    const s = f.snap;
    void n;
    for (let e = 0; e < ev.count; e++) {
      const o = e * EVT_SLOT;
      const d = ev.data;
      const type = d[o + EF.type];
      const st = Math.max(0, Math.min(1.5, d[o + EF.strength]));
      const id = d[o + EF.id];
      const oi = this.idIndex.get(id);
      const x = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x] : d[o + EF.x];
      const y = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.y] : d[o + EF.y];
      let kind = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.kind] : d[o + EF.kind];
      if (!(kind >= 0 && kind < 8)) kind = Kind.Pulse;
      const hue = GP.kind + (kind | 0);
      switch (type) {
        case Evt.flash: {
          const k = this.flashCursor;
          this.flashCursor = (k + 1) % 64;
          this.flashId[k] = id;
          this.flashAt[k] = this.wall;
          this.flashS[k] = st;
          this.burst(x, y, 3 + 8 * st, 0.25 + 0.3 * st, hue, 0.9, 0.5);
          // Paper glow under the flash for a moment.
          const c = this.colOf(x);
          const r = this.rowOf(y);
          this.paperAt(c, r, hue, 0.2 * st);
          break;
        }
        case Evt.collision:
          this.burst(d[o + EF.x], d[o + EF.y], 6 + 10 * st, 0.4, GP.white, 1, 0.45);
          break;
        case Evt.fuse:
        case Evt.split:
          this.burst(x, y, 14, 0.35, hue, 1, 0.7);
          break;
        case Evt.edgeHit:
          this.burst(x, y, 4 + 6 * st, 0.3, hue, 0.8, 0.35);
          break;
        case Evt.bang:
          if (this.wall > this.bangWall + 0.5) {
            this.bangWall = this.wall;
            for (let k = 0; k < 7; k++) this.burst(this.homeV.x, this.homeV.y, 18, 1.2, GP.kind + k, 1.2, 1.3);
          }
          break;
        case Evt.panicSweep:
          this.panicWall = this.wall;
          this.panicX = d[o + EF.x] || 0;
          this.panicY = d[o + EF.y] || 0;
          break;
        default:
          break;
      }
    }
    // The Bang from the snapshot too (the event can be missed across a chip swap).
    const bt = f.hasWorld ? s[SH.bangTime] : 0;
    if (bt > 0 && !Number.isNaN(f.sample)) {
      const age = (f.sample - bt) / (f.sampleRate || 48000);
      if (age >= 0 && age < 2 && this.wall - age > this.bangWall + 0.5) {
        this.bangWall = this.wall - age;
        for (let k = 0; k < 7; k++) this.burst(this.homeV.x, this.homeV.y, 18, 1.2, GP.kind + k, 1.2, 1.3);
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
      this.put(this.colOf(x), this.rowOf(y), d[o + 6], d[o + 7], d[o + 8] * Math.pow(1 - age / life, 1.3), false);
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
      this.put(this.colOf(x), this.rowOf(y), CH.plus, GP.accent, 1.1);
      if (charge > this.cell) this.ring(x, y, charge, GP.accent, 0.7, 'dots');
      let isNew = true;
      for (let j = 0; j < this.lastTouchCount; j++) if (this.lastTouchIds[j] === id) isNew = false;
      if (isNew) this.burst(x, y, 6, 0.25, GP.accent, 1, 0.4);
    }
    for (let k = 0; k < cnt; k++) this.lastTouchIds[k] = t.data[4 + k * 8];
    this.lastTouchCount = cnt;
  }

  /** Index of a cell (tests). */
  at(c: number, r: number): number {
    return r * this.cols + c;
  }
}
