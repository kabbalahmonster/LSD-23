/**
 * Silt: the slow LCD (17 §Silt). The handheld's screen: about 144 pixels on the short side, 4 shades,
 * a slow crystal and a refresh you can see.
 *
 * Each frame:
 *   1. Raster: the world into a small buffer of light (additive, 07's mixing rule), each pixel
 *      remembering which dither pattern its brightest contributor asked for.
 *   2. Shade: 4 shades with ordered dither. Pitch → dither pattern (low notes: coarse blobs; high
 *      notes: a fine checker); harshness → dither roughness (the pattern breaks into noise that
 *      changes every tick); loudness → how deep into the shades it drives the crystal.
 *   3. Refresh, its 23: on every chip tick the controller rewrites at most 23 rows, walking down the
 *      screen from where it stopped and skipping rows that haven't changed. A calm screen keeps up;
 *      a busy one can't, and the rows it hasn't reached yet still show the old picture, so motion
 *      tears in a rolling band ("refresh falls behind and motion tears"). A whole-screen flash
 *      becomes a band rolling down the screen, about ten times a second at most.
 *   4. Crystal: each pixel creeps towards the shade it was last written, quickly on and slowly off.
 *      The slow fall is the ghosting, and it lasts as long as the sound's decay (07 §Background).
 *      A kick jolts the crystal: the picture smears down a pixel or two, then settles.
 *
 * The screen runs in negative (backlit) mode: an unwritten crystal passes no light, so the void and
 * silence are black. Pure CPU, allocation-free in steady state; the GPU only scales the result up.
 */
import { SH, OF, OE, VF, EF, Evt, EVT_SLOT, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { VState, Visitor } from '../../../visitors/types';
import type { VideoFrame, ScreenInfo } from '../types';
import { PixelLattice, ShockFollow, followPoints, shiftGrid } from '../pixel-camera';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { harshStep, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';
import { FrameSignals, hash01 } from '../signals';
import { homeInView, seamCell, seamImages } from '../view-anchor';
import { PAT, PITCH_PATTERNS, ROW_DEAD, ROW_INVERT, SILT_ROW_SLOTS, type SiltTable } from './table';

/** Pixels along the short side (17: about 144). */
export const SILT_PX = 144;
/** Its 23: rows refreshed per tick. A hard limit in code, never read from memory (rule 7). */
export const SILT_ROWS_PER_TICK = 23;
/** At most this many chip ticks are caught up in one frame (a stalled tab doesn't flood the refresh). */
const MAX_TICKS_PER_FRAME = 6;
const SPECKS = 160;
const SPECK_F = 6; // x, y, vx, vy, born, life

/** Pitch → dither pattern: low notes coarse, high notes fine. */
export function pitchPattern(pitch: number): number {
  if (!(pitch > 0)) return PAT.bayer;
  const u = (Math.log2(pitch) - Math.log2(55)) / (Math.log2(1760) - Math.log2(55));
  return Math.max(0, Math.min(PITCH_PATTERNS - 1, Math.floor(u * PITCH_PATTERNS)));
}

/** Stream energies (27) on a one-colour LCD: a dither pattern each, on top of their shapes. */
const ENERGY_PAT = [PAT.rows, PAT.cluster, PAT.fine, PAT.diagonal];

export class SiltLcd {
  /** Stream energies (27): shapes in LCD pixels, in su through px / py (energy-shapes.ts). */
  private ePat: number = PAT.rows;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I) => this.line(this.px(x0), this.py(y0), this.px(x1), this.py(y1), I, I, this.ePat, 0),
    dot: (x, y, r, I) => this.disc(this.px(x), this.py(y), r * this.k, I, this.ePat, 0),
    ring: (x, y, r, I) => this.ring(this.px(x), this.py(y), r * this.k, 1, I, this.ePat, 0, false),
    tone: (e) => {
      this.ePat = ENERGY_PAT[e] ?? PAT.rows;
    },
  };

  w = 0;
  h = 0;
  /** LCD pixels per view su (144 at Home). */
  k: number = SILT_PX;
  x0 = 0;
  yTop = 0;
  /** The camera (26, N1): LCD dots at whole-number sizes on a world-anchored lattice (pixel-camera.ts). */
  readonly lat = new PixelLattice(SILT_PX);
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
  /** Away from Home: the lattice phase of the dither (0..3), so patterns scroll with the world. 0 at Home. */
  private ox = 0;
  private oy = 0;
  /** The panic sweep's centre follows the world (FrameSignals stores it in the view of the frame it started). */
  private panicOX = 0;
  private panicOY = 0;
  private lastPanicAge = Infinity;

  /** Raster (this frame): light, pattern owner, its intensity and roughness, Visitor mask, Void lock. */
  lum = new Float32Array(1);
  pat = new Uint8Array(1);
  patI = new Float32Array(1);
  rough = new Uint8Array(1);
  vis = new Uint8Array(1);
  lock = new Uint8Array(1);
  /** Shade wanted (0..3), the shade each pixel was last written (0..3) and its Visitor flag. */
  shade = new Uint8Array(1);
  latched = new Uint8Array(1);
  latchedVis = new Uint8Array(1);
  /** The crystal: what each pixel shows now, 0..3. */
  disp = new Float32Array(1);
  /** Upload buffer: RG8 per pixel (R = crystal × 85, G = Visitor), top row first. */
  out = new Uint8Array(2);

  /** Refresh: the scan row, rows rewritten on the last tick, dirty rows still waiting after it. */
  scan = 0;
  refreshed = 0;
  waiting = 0;
  ticks = 0;
  private lastTick = -1;
  private lastKickAge = 99;
  private specks = new Float32Array(SPECKS * SPECK_F);
  private speckCursor = 0;
  private partner = new Int32Array(256);
  private interf = [0, 0, 0, 0, 0];
  /** The Swarm's motes churn on their own clock, which stops in Hold (motion 0) and slows for reduced motion. */
  private moteClock = 0;
  private readonly vp = { x: 0, y: 0 };
  private seed = 0x5117;
  /** Particle density (quality: 0 = off). */
  particleScale = 1;
  /** Corruption (and Crush) state for the frame. */
  private tick = 0;
  private glitch = 0;

  resize(worldW: number, worldH: number): void {
    this.k = SILT_PX;
    this.ox = this.oy = 0;
    const w = Math.max(1, Math.ceil(worldW * this.k - 1e-6));
    const h = Math.max(1, Math.ceil(worldH * this.k - 1e-6));
    this.x0 = -w / (2 * this.k);
    this.yTop = h / (2 * this.k);
    this.alloc(w, h);
  }

  /**
   * Lay the LCD for this frame's screen and camera (26, N1). At Home: exactly `resize`. Away from it: dots are 1, 2
   * or 3 times their Home size on a lattice fixed to the world. The dither patterns scroll with the world, and what
   * the controller last wrote and the crystal itself shift with it (the LCD's hardware scroll), so a pan doesn't
   * smear the whole glass; newly uncovered dots arrive through the 23-rows-a-tick refresh like any other change.
   * The row drivers, the refresh scan and the stuck pixels belong to the glass and stay put.
   */
  place(sc: ScreenInfo): void {
    const L = this.lat;
    L.update(sc);
    homeInView(sc, this.homeV);
    followPoints(this.specks, SPECKS, SPECK_F, L.dx, L.dy);
    if (L.home) {
      this.resize(sc.worldW, sc.worldH);
      return;
    }
    this.k = L.k;
    this.x0 = L.x0;
    this.yTop = L.yTop;
    this.ox = L.ix & 3;
    this.oy = L.iy & 3;
    if (!this.alloc(L.w, L.h) && L.kept && (L.shiftX !== 0 || L.shiftY !== 0)) {
      shiftGrid(this.latched, this.w, this.h, L.shiftX, L.shiftY);
      shiftGrid(this.latchedVis, this.w, this.h, L.shiftX, L.shiftY);
      shiftGrid(this.disp, this.w, this.h, L.shiftX, L.shiftY);
    }
  }

  /** (Re)allocate the buffers for w × h; false if they were already that size. */
  private alloc(w: number, h: number): boolean {
    if (w === this.w && h === this.h) return false;
    this.w = w;
    this.h = h;
    const n = w * h;
    this.lum = new Float32Array(n);
    this.pat = new Uint8Array(n);
    this.patI = new Float32Array(n);
    this.rough = new Uint8Array(n);
    this.vis = new Uint8Array(n);
    this.lock = new Uint8Array(n);
    this.shade = new Uint8Array(n);
    this.latched = new Uint8Array(n);
    this.latchedVis = new Uint8Array(n);
    this.disp = new Float32Array(n);
    this.out = new Uint8Array(n * 2);
    this.scan = 0;
    return true;
  }

  px(x: number): number {
    return (x - this.x0) * this.k;
  }
  py(y: number): number {
    return (this.yTop - y) * this.k;
  }

  // ───────────────────────── frame ─────────────────────────

  build(f: VideoFrame, table: SiltTable, sig: FrameSignals): void {
    this.place(f.screen);
    this.shockFollow.apply(sig.shock, this.lat.dx, this.lat.dy);
    if (!(sig.panicAge >= this.lastPanicAge)) this.panicOX = this.panicOY = 0;
    else {
      this.panicOX -= this.lat.dx;
      this.panicOY -= this.lat.dy;
    }
    this.lastPanicAge = sig.panicAge;
    this.lum.fill(0);
    this.patI.fill(0);
    this.vis.fill(0);
    this.lock.fill(0);
    this.tick = sig.tick;
    this.glitch = sig.glitch;
    const motion = (f.reducedMotion ? 0.3 : 1) * sig.holdMotion;
    this.moteClock = (this.moteClock + Math.max(0, f.dt) * motion) % 3600;
    if (sig.started) this.world(f, sig, motion);
    else {
      // Before the first touch: one breathing point, and nothing else.
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      this.disc(this.px(0), this.py(0), 1.2, 0.25 + 0.45 * br, PAT.bayer, 0);
    }
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      this.ring(this.px(f.firstTouch.x), this.py(f.firstTouch.y), (0.02 + age * 0.55) * this.k, 1.2, Math.exp(-age * 1.1) * 1.2, PAT.bayer, 0, false);
    }
    this.quantize(f, table, sig);
    // The refresh runs on the chip's clock, not the display's (rule 3): one pass per tick that passed.
    const ticks = this.lastTick < 0 ? 1 : Math.max(0, Math.min(MAX_TICKS_PER_FRAME, sig.tick - this.lastTick));
    this.lastTick = sig.tick;
    this.ticks = ticks;
    for (let t = 0; t < ticks; t++) this.refreshTick(table, sig.tick - ticks + 1 + t, t === ticks - 1);
    this.stuckPixels();
    this.crystal(f, sig, motion);
  }

  /** The boot screen: the LCD powers up, one rolling band of 23 rows sweeping the screen once. */
  bootPattern(worldW: number, worldH: number, u: number, dt: number): void {
    this.resize(worldW, worldH);
    const H = this.h;
    const front = Math.floor(Math.min(1, u * 1.15) * (H + SILT_ROWS_PER_TICK));
    const W = this.w;
    for (let r = 0; r < H; r++) {
      const on = r <= front && r > front - SILT_ROWS_PER_TICK && u < 0.95;
      for (let c = 0; c < W; c++) {
        const i = r * W + c;
        this.latched[i] = on && ((r + c) & 1) === 0 ? 1 : 0;
        this.latchedVis[i] = 0;
      }
    }
    const kOn = 1 - Math.exp(-dt / 0.035);
    const kOff = 1 - Math.exp(-dt / 0.18);
    this.settle(kOn, kOff);
    this.refreshed = SILT_ROWS_PER_TICK;
    this.waiting = 0;
  }

  // ───────────────────────── raster primitives (pixel space, y down) ─────────────────────────

  private add(ix: number, iy: number, I: number, pat: number, rough: number): void {
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return;
    const i = iy * this.w + ix;
    if (this.lock[i]) return;
    this.lum[i] += I;
    if (I > this.patI[i]) {
      this.patI[i] = I;
      this.pat[i] = pat;
      this.rough[i] = rough;
    }
  }

  private disc(cx: number, cy: number, r: number, I: number, pat: number, rough: number, visitor = false): void {
    if (!(I > 0.005)) return;
    if (r < 0.75) {
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      this.add(ix, iy, I, pat, rough);
      if (visitor && ix >= 0 && iy >= 0 && ix < this.w && iy < this.h) this.vis[iy * this.w + ix] = 1;
      return;
    }
    const y0 = Math.floor(cy - r);
    const y1 = Math.ceil(cy + r);
    for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++) {
      const dy = y + 0.5 - cy;
      const q = r * r - dy * dy;
      if (q < 0) continue;
      const hw = Math.sqrt(q);
      const xa = Math.max(0, Math.ceil(cx - hw - 0.5));
      const xb = Math.min(this.w - 1, Math.floor(cx + hw - 0.5));
      for (let x = xa; x <= xb; x++) {
        this.add(x, y, I, pat, rough);
        if (visitor) this.vis[y * this.w + x] = 1;
      }
    }
  }

  /** An annulus of thickness t. `dotted` skips every other pixel around it (decoration, Beat Rings). */
  private ring(cx: number, cy: number, R: number, t: number, I: number, pat: number, rough: number, dotted: boolean, interf = false): void {
    if (R <= 0 || !(I > 0.005)) return;
    const ro = R + t * 0.5;
    const ri = Math.max(0, R - t * 0.5);
    const y0 = Math.max(0, Math.floor(cy - ro));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ro));
    const A = this.interf;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      const outer = ro * ro - dy * dy;
      if (outer < 0) continue;
      const xo = Math.sqrt(outer);
      const inner = ri * ri - dy * dy;
      const xi = inner > 0 ? Math.sqrt(inner) : -1;
      for (let side = 0; side < 2; side++) {
        const xa = side === 0 ? cx - xo : xi >= 0 ? cx + xi : cx + 1e9;
        const xb = side === 0 ? (xi >= 0 ? cx - xi : cx + xo) : cx + xo;
        for (let x = Math.max(0, Math.floor(xa)); x <= Math.min(this.w - 1, Math.floor(xb)); x++) {
          const dx = x + 0.5 - cx;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (Math.abs(d - R) > t * 0.5 + 0.35) continue;
          // A copy across the seam keeps to its own cell, where it's the nearest copy (26 N1).
          if (this.clipHx > 0 && (Math.abs(dx) > this.clipHx || Math.abs(dy) > this.clipHy)) continue;
          if (dotted && ((Math.floor(Math.atan2(dy, dx) * R * 0.5) & 1) !== 0)) continue;
          let k = I;
          if (interf) {
            const wx = this.x0 + (x + 0.5) / this.k - this.seamOx;
            const wy = this.yTop - (y + 0.5) / this.k - this.seamOy;
            k *= 0.12 + 0.88 * interferenceFactor(wx, wy, A[0], A[1], A[2], A[3], A[4]);
          }
          this.add(x, y, k, pat, rough);
        }
      }
    }
  }

  /**
   * Ring copies across the field's seam (26 N1: wavefronts wrap with the field): list the copies of a ring at view
   * (x, y) su reaching `reach` su that show in the view. One, at (0, 0) and unclipped, while the field is closed.
   */
  private seamBegin(sc: ScreenInfo, x: number, y: number, reach: number): number {
    seamCell(sc, this.seamHalf);
    return seamImages(x, y, reach, sc, this.seam);
  }
  /** Draw copy `i` next: its offset (su; x right, y up), and its cell as the clip in LCD px (none while closed). */
  private seamAt(i: number): void {
    this.seamOx = this.seam[2 * i];
    this.seamOy = this.seam[2 * i + 1];
    this.clipHx = this.seamHalf[0] * this.k;
    this.clipHy = this.seamHalf[1] * this.k;
  }
  private seamEnd(): void {
    this.seamOx = this.seamOy = this.clipHx = this.clipHy = 0;
  }

  private line(ax: number, ay: number, bx: number, by: number, I0: number, I1: number, pat: number, rough: number, thick = 0, visitor = false): void {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len * 1.5));
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const x = Math.floor(ax + (bx - ax) * u);
      const y = Math.floor(ay + (by - ay) * u);
      const I = I0 + (I1 - I0) * u;
      this.add(x, y, I, pat, rough);
      if (thick > 0) {
        this.add(x + 1, y, I * 0.7, pat, rough);
        this.add(x, y + 1, I * 0.7, pat, rough);
      }
      if (visitor && x >= 0 && y >= 0 && x < this.w && y < this.h) this.vis[y * this.w + x] = 1;
    }
  }

  /** True black (a Void's core): clears and locks the pixels for the rest of the frame. */
  private blackout(cx: number, cy: number, r: number): void {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(this.h - 1, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(this.w - 1, Math.ceil(cx + r)); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy > r * r) continue;
        const i = y * this.w + x;
        this.lock[i] = 1;
        this.lum[i] = 0;
        this.vis[i] = 0;
      }
    }
  }

  // ───────────────────────── the world ─────────────────────────

  private world(f: VideoFrame, sig: FrameSignals, motion: number): void {
    const s = f.snap;
    const n = sig.n;
    const spacing = snapSpacing(s);
    // Beat Rings: faint dotted rings around Pulsars (they dither out to a sparse speckle).
    const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
    if (ringA > 0.001) {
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
        const copies = this.seamBegin(f.screen, qx, qy, kmax * spacing + 2 / this.k);
        for (let ci = 0; ci < copies; ci++) {
          this.seamAt(ci);
          for (let k = 1; k <= kmax; k++) {
            const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
            const I = (ringA * (anchor ? 0.2 : 0.13) * (k % bpb === 0 ? 1.5 : 1) * (1 + near * 1.6)) / (1 + k * 0.12);
            this.ring(this.px(qx + this.seamOx), this.py(qy + this.seamOy), k * spacing * this.k, 1, I * 0.55, PAT.bayer, 0, false);
          }
        }
        this.seamEnd();
      }
    }
    interferencePartners(s, n, this.partner);
    for (let i = 0; i < n; i++) if ((s[SNAP_HEADER + i * OBJ_STRIDE + OF.kind] | 0) !== Kind.Void) this.matter(f, sig, i, spacing, motion);
    // Stream energies (27): Acid pools and drops, Lightning arcs.
    drawEnergyFx(s, f.sampleRate, 0.9, f.reducedMotion, this.eSink);
    this.events(f, sig);
    this.drawSpecks(f, motion);
    // The panic sweep and the Bang's shockwave.
    if (sig.panicAge >= 0 && sig.panicAge < 2) {
      this.ring(this.px(sig.panicX + this.panicOX), this.py(sig.panicY + this.panicOY), sig.panicAge * PANIC_SPEED * this.k, 2, 1.1 * (1 - sig.panicAge / 2), PAT.coarse, 0, false);
    }
    // Annihilation: a smeared dither ring. A rough, thick outline with a dotted trail smeared inside it (the slow
    // crystals drag it), by shape, never a fill. Ramped and faded (Safe Light).
    for (let si = 0; si < sig.shock.count; si++) {
      const sk = sig.shock.list[si];
      if (sk.level < 0.02) continue;
      const cx = this.px(sk.x);
      const cy = this.py(sk.y);
      const R = sk.r * this.k;
      this.ring(cx, cy, R, 2.5, 1.2 * sk.level, PAT.coarse, 0.5, false);
      if (R > 4) this.ring(cx, cy, R * 0.78, 1.5, 0.6 * sk.level, PAT.bayer, 0.3, true);
    }
    if (sig.bangAge >= 0 && sig.bangAge < 1.8) {
      const fade = Math.pow(1 - sig.bangAge / 1.8, 2);
      // Centred on the world's centre (Home), where the World throws matter from, at its world size (26 N1, rule 1).
      // Off screen, the part that reaches the view comes in from Home's direction. The bloom stays screen-wide.
      this.ring(this.px(this.homeV.x), this.py(this.homeV.y), sig.bangAge * 1.45 * this.k, 3, (f.safeLight ? 0.9 : 1.3) * fade, PAT.bayer, 0, false);
      // The Bang's bloom: the whole screen is written at once, so it rolls down as a band (17).
      const flood = sig.bangAge < 0.9 ? Math.exp(-sig.bangAge * 4) * (f.safeLight ? 0.3 : 0.5) : 0;
      if (flood > 0.01) for (let i = 0; i < this.lum.length; i++) if (!this.lock[i]) {
        this.lum[i] += flood;
        if (this.patI[i] < flood) {
          this.patI[i] = flood;
          this.pat[i] = PAT.rows;
          this.rough[i] = 0;
        }
      }
    }
    // Voids last: true black over everything.
    for (let i = 0; i < n; i++) if ((s[SNAP_HEADER + i * OBJ_STRIDE + OF.kind] | 0) === Kind.Void) this.matter(f, sig, i, spacing, motion);
  }

  private matter(f: VideoFrame, sig: FrameSignals, i: number, spacing: number, motion: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    const id = s[o + OF.id];
    const cx = this.px(s[o + OF.x]);
    const cy = this.py(s[o + OF.y]);
    const rad = s[o + OF.radius];
    const flags = s[o + OF.flags];
    const temp = Math.max(0, s[o + OF.temperature]);
    const rep = f.report;
    let vo = f.voices.get(id);
    if (vo < 0 && kind === Kind.Pulse) vo = f.voices.get(s[o + OE.pulse.source]);
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, Math.max(0, rep[vo + VF.harsh])) : 0;
    const sharing = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    const dying = (flags & Flag.Dying) !== 0;
    // Loudness → how deep into the shades it drives the crystal (temperature before audio).
    let I = 0.45 + 0.3 * Math.min(1, temp) + amp * 0.75 + sig.flash(id) * 0.9;
    if (dying) I *= 0.45;
    if (muted) I *= 0.32;
    if (sharing && rad < 0.06 && sig.shareN > 1) I *= sharingLit(rankOf(sig.shareIds, sig.shareN, id), sig.shareN, sig.turn) ? 1.15 : 0.35;
    // Pitch → dither pattern; harshness → roughness; timbre steps → the pattern steps finer.
    let pat = pitchPattern(pitch);
    const step = muted ? 0 : harshStep(harsh);
    if (step >= 2) pat = Math.min(PITCH_PATTERNS - 1, pat + step - 1);
    if (sig.crush > 0.5) pat = PAT.coarse;
    const rough = Math.round(harsh * 255);
    const K = this.k;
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
        Ip = Math.min(1.2, Ip) * (0.85 + amp * 0.3);
        let interf = false;
        const si = sig.idIndex.get(s[o + OE.pulse.source]);
        if (si !== undefined && this.partner[si] >= 0) {
          const ps = SNAP_HEADER + si * OBJ_STRIDE;
          const pp = SNAP_HEADER + this.partner[si] * OBJ_STRIDE;
          const A = this.interf;
          A[0] = s[ps + OF.x];
          A[1] = s[ps + OF.y];
          A[2] = s[pp + OF.x];
          A[3] = s[pp + OF.y];
          A[4] = spacing;
          interf = true;
        }
        const R = rad * K;
        // Echo → ghost rings trailing inside.
        const ghosts = echo ? 2 : sig.echoes > 0 && strikes ? 1 : 0;
        // Across the seam too (an echo's origin is a mirror image outside the world: it doesn't wrap).
        const copies = echo ? 1 : this.seamBegin(f.screen, s[o + OF.x], s[o + OF.y], rad + 3 / K);
        for (let ci = 0; ci < copies; ci++) {
          if (!echo) this.seamAt(ci);
          const qx = cx + this.seamOx * K;
          const qy = cy - this.seamOy * K;
          this.ring(qx, qy, R, kick && strikes ? 2.2 : 1.1, Ip, pat, rough, !strikes, interf);
          if (snare && strikes) this.ring(qx, qy, R - 2.2, 1, Ip * 0.8, pat, rough, false, interf);
          for (let k = 1; k <= ghosts; k++) this.ring(qx, qy, R - 2.5 * k - 0.5, 1, Ip * Math.pow(0.4, k), PAT.fine, 0, true, interf);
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
        const Is = I * life * (audible ? 1.2 : 0.7);
        if (Is < 0.03) break;
        if (sp > 0.05) {
          const len = Math.min(0.06, 0.012 + sp * 0.03) * K;
          this.line(cx - (vx / sp) * len, cy + (vy / sp) * len, cx, cy, Is * 0.25, Is * 0.7, pat, rough);
        }
        this.disc(cx, cy, 0.5, Is * 1.2, pat, rough);
        break;
      }
      case Kind.Mass: {
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const R = Math.max(1.2, rad * K);
        const Im = I * (0.75 + glow * 0.6);
        // A round body: a dithered fill and a solid rim, so it reads as a ball, not a ring.
        this.disc(cx, cy, R, Im * 0.5, pat, rough);
        if (R > 2) this.ring(cx, cy, R - 0.5, 1, Im * 0.7, pat, rough, false);
        const spin = s[o + OE.mass.spin];
        for (let u = 0; u < units; u++) {
          const rg = u % 3;
          const orbit = Math.max(R * (1.5 + rg * 0.35), R + 2.5 + rg * 2);
          const speed = (0.9 + rg * 0.35) * (1 + Math.abs(spin) * 0.5) * (rg === 1 ? -1 : 1) * Math.max(0.05, motion);
          const a = f.wall * speed + u * Math.PI * 2 * 0.618 + id;
          this.disc(cx + Math.cos(a) * orbit, cy + Math.sin(a) * orbit * (0.55 + rg * 0.15), 0.5, Im * (Math.sin(a) < 0 ? 0.95 : 0.55), PAT.bayer, 0);
        }
        break;
      }
      case Kind.Stream: {
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        if (count < 2) break;
        const thick = s[o + OE.stream.width] * K > 1.5 ? 1 : 0;
        let ax = this.px(s[SNAP_POINTS_BASE + first * 2]);
        let ay = this.py(s[SNAP_POINTS_BASE + first * 2 + 1]);
        let arc = 0;
        const flow = f.wall * 6 * Math.max(0.05, motion);
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = this.px(s[pb]);
          const by = this.py(s[pb + 1]);
          const seg = Math.hypot(bx - ax, by - ay);
          const head = p / (count - 1);
          // Dashes that move along it: the flow of a long line.
          const dash = Math.sin((arc + seg * 0.5) * 0.55 - flow) > -0.3 ? 1 : 0.35;
          const Ii = I * (0.45 + 0.65 * head * head) * dash;
          this.line(ax, ay, bx, by, Ii, Ii, PAT.rows, rough, thick);
          arc += seg;
          ax = bx;
          ay = by;
        }
        this.disc(ax, ay, 1.2, Math.min(1.3, I * 1.1), pat, rough);
        drawStreamEnergy(s, o, f.time, I, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        const Ic = I * (anchor ? 1.15 : 0.95) * (0.75 + 0.5 * breath);
        const R = (anchor ? 2.4 : 1.9) * (1 + 0.25 * breath);
        // A beacon: a solid core and a cross of arms that breathe on the beat.
        this.disc(cx, cy, R, Ic * 1.2, PAT.bayer, 0);
        const arm = R * (2 + 1.5 * breath);
        this.line(cx - arm, cy, cx - R, cy, Ic * 0.35, Ic * 0.8, PAT.bayer, 0);
        this.line(cx + R, cy, cx + arm, cy, Ic * 0.8, Ic * 0.35, PAT.bayer, 0);
        this.line(cx, cy - arm, cx, cy - R, Ic * 0.35, Ic * 0.8, PAT.bayer, 0);
        this.line(cx, cy + R, cx, cy + arm, Ic * 0.8, Ic * 0.35, PAT.bayer, 0);
        break;
      }
      case Kind.String: {
        const bx = this.px(s[o + OE.string.x2]);
        const by = this.py(s[o + OE.string.y2]);
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const ph = s[o + OE.string.phase];
        const vib = Math.min(0.06, ampV) * Math.cos(ph) * K;
        const Is = I * (0.85 + Math.min(1, ampV * 30) * 0.5);
        const len = Math.hypot(bx - cx, by - cy);
        const nx = len > 1e-6 ? -(by - cy) / len : 0;
        const ny = len > 1e-6 ? (bx - cx) / len : 1;
        const SEG = 10;
        let px0 = cx,
          py0 = cy;
        for (let k = 1; k <= SEG; k++) {
          const u = k / SEG;
          const d = vib * Math.sin(Math.PI * u);
          const px1 = cx + (bx - cx) * u + nx * d;
          const py1 = cy + (by - cy) * u + ny * d;
          this.line(px0, py0, px1, py1, Is, Is, pat, rough);
          px0 = px1;
          py0 = py1;
        }
        this.disc(cx, cy, 1.1, Is * 1.2, PAT.bayer, 0);
        this.disc(bx, by, 1.1, Is * 1.2, PAT.bayer, 0);
        break;
      }
      case Kind.Void: {
        const core = Math.max(2, (s[o + OE.void.core] || rad) * K);
        const fill = Math.max(0, Math.min(1, s[o + OE.void.rim]));
        const Iv = (dying ? 0.5 : 1) * (0.5 + 0.6 * fill);
        // The warped rim: a dotted ring that drifts round (filled rim memory makes it solid).
        const drift = f.wall * 0.4 * Math.max(0.1, motion);
        const R = core + 1.2;
        const steps = Math.max(8, Math.ceil(R * Math.PI * 2));
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2 + drift;
          if (fill < 0.99 && ((Math.floor((k / steps) * steps * 0.5) & 1) === 1) && k / steps > fill) continue;
          this.add(Math.floor(cx + Math.cos(a) * R), Math.floor(cy + Math.sin(a) * R), Iv, PAT.bayer, 0);
        }
        this.blackout(cx, cy, core);
        break;
      }
      case Kind.Visitor: {
        const t = f.wall + id * 1.7;
        const jx = (Math.sin(t * 2.3) * 0.6 + Math.sin(t * 7.9) * 0.3 * (Math.floor(t * 3) % 2)) * 2;
        const jy = (Math.cos(t * 1.7) * 0.6 + Math.sin(t * 11.3) * 0.3) * 2;
        const vx = cx + jx;
        const vy = cy + jy;
        const h = 0.028 * K;
        // A hollow diamond, in mint (Visitors are always mint, 07: the one colour Silt can't take away).
        this.line(vx, vy - h, vx + h, vy, I, I, PAT.bayer, 0, 0, true);
        this.line(vx + h, vy, vx, vy + h, I, I, PAT.bayer, 0, 0, true);
        this.line(vx, vy + h, vx - h, vy, I, I, PAT.bayer, 0, 0, true);
        this.line(vx - h, vy, vx, vy - h, I, I, PAT.bayer, 0, 0, true);
        // The Saucer's beam while it scans (heard as the rising sweep, rule 1).
        if (s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning) {
          const ti = sig.idIndex.get(s[o + OE.visitor.target]);
          if (ti !== undefined) {
            const to = SNAP_HEADER + ti * OBJ_STRIDE;
            const tx = this.px(s[to + OF.x]);
            const ty = this.py(s[to + OF.y]);
            const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
            this.line(vx, vy, tx - 6, ty, I * 0.5, I * 0.3, PAT.fine, 0, 0, true);
            this.line(vx, vy, tx + 6, ty, I * 0.5, I * 0.3, PAT.fine, 0, 0, true);
            const ry = vy + (ty - vy) * (1 - sw);
            const rw = 6 * (1 - sw);
            this.line(vx + (tx - vx) * (1 - sw) - rw, ry, vx + (tx - vx) * (1 - sw) + rw, ry, I * 0.9, I * 0.9, PAT.bayer, 0, 0, true);
          }
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(s, o, I, amp);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, I, amp, spacing, sig);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The Swarm's silent boids (e4 flock size; e5 of them are real Sparks, drawn as Sparks): a single mint pixel per
   * boid, deeper into the shades while its hat cloud plays (rule 1: caused by a sound). They're raster like
   * everything else, so they only reach the glass through the 23-rows-a-tick refresh: a moving flock tears and
   * ghosts with the rest of the screen. They thin with the particle budget.
   */
  private swarmMotes(s: Float64Array, o: number, I: number, amp: number): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.floor(Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0)) * this.particleScale);
    if (silent <= 0) return;
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const t = this.moteClock;
    const p = this.vp;
    const Im = Math.min(1, I * 0.45 + amp * 0.5);
    for (let m = 0; m < silent; m++) {
      swarmMote(m, flock, x, y, t, p);
      this.disc(this.px(p.x), this.py(p.y), 0.5, Im, PAT.bayer, 0, true);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells; ring r step s = bit 16r + s):
   * a 3 × 3 dithered mint block per live cell, driven a shade deeper as the once-a-bar sweep crosses it (when it
   * ticks). No live cells: nothing. No Pulsar: e3 is the
   * Hive's own id (it is its own centre and sits still), so the cells ring the body.
   */
  private hiveCells(s: Float64Array, o: number, I: number, amp: number, spacing: number, sig: FrameSignals): void {
    const ci = sig.idIndex.get(s[o + OE.visitor.target]);
    const cells = s[o + OF.e4];
    if (ci === undefined || !(cells > 0)) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const cur = Math.floor((bars - Math.floor(bars)) * 16) % 16;
    const p = this.vp;
    const W = this.w;
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        hiveCellPos(cx, cy, spacing, ring, st, p);
        const on = st === cur;
        const k = on ? Math.min(1.1, I * 0.8 + amp * 0.4) : I * (0.42 - ring * 0.05);
        const bx = Math.floor(this.px(p.x)) - 1;
        const by = Math.floor(this.py(p.y)) - 1;
        for (let dy = 0; dy < 3; dy++) {
          for (let dx = 0; dx < 3; dx++) {
            const ix = bx + dx;
            const iy = by + dy;
            this.add(ix, iy, k, PAT.coarse, 0);
            if (ix >= 0 && iy >= 0 && ix < W && iy < this.h) this.vis[iy * W + ix] = 1;
          }
        }
      }
    }
  }

  // ───────────────────────── events and specks ─────────────────────────

  private events(f: VideoFrame, sig: FrameSignals): void {
    const ev = f.fired;
    const d = ev.data;
    const s = f.snap;
    for (let e = 0; e < ev.count; e++) {
      const o = e * EVT_SLOT;
      const type = d[o + EF.type];
      if (type !== Evt.flash && type !== Evt.collision && type !== Evt.fuse && type !== Evt.split) continue;
      const st = Math.max(0, Math.min(1.5, d[o + EF.strength]));
      const oi = sig.idIndex.get(d[o + EF.id]);
      const x = type !== Evt.collision && oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x] : d[o + EF.x];
      const y = type !== Evt.collision && oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.y] : d[o + EF.y];
      const nSp = Math.floor((type === Evt.flash ? 2 + 4 * st : 4 + 6 * st) * this.particleScale);
      for (let k = 0; k < nSp; k++) this.speck(x, y, (type === Evt.flash ? 0.18 : 0.32) * (0.4 + this.rand() * 0.8), f.wall, 0.25 + this.rand() * 0.3);
    }
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private speck(x: number, y: number, speed: number, wall: number, life: number): void {
    const o = this.speckCursor * SPECK_F;
    this.speckCursor = (this.speckCursor + 1) % SPECKS;
    const a = this.rand() * Math.PI * 2;
    const p = this.specks;
    p[o] = x;
    p[o + 1] = y;
    p[o + 2] = Math.cos(a) * speed;
    p[o + 3] = Math.sin(a) * speed;
    p[o + 4] = wall;
    p[o + 5] = life;
  }

  private drawSpecks(f: VideoFrame, motion: number): void {
    const p = this.specks;
    for (let i = 0; i < SPECKS; i++) {
      const o = i * SPECK_F;
      const life = p[o + 5];
      if (!(life > 0)) continue;
      const age = f.wall - p[o + 4];
      if (age < 0 || age > life) {
        p[o + 5] = 0;
        continue;
      }
      const k = ((1 - Math.exp(-3 * age)) / 3) * Math.max(0.1, motion);
      this.add(Math.floor(this.px(p[o] + p[o + 2] * k)), Math.floor(this.py(p[o + 1] + p[o + 3] * k)), 0.7 * (1 - age / life), PAT.bayer, 0);
    }
  }

  // ───────────────────────── shade, refresh, crystal ─────────────────────────

  /** Light → 4 shades with ordered dither (pattern per pixel); harshness roughens it every tick. */
  private quantize(f: VideoFrame, table: SiltTable, sig: FrameSignals): void {
    const W = this.w;
    const H = this.h;
    const P = table.patterns;
    const tick = sig.tick;
    for (let y = 0; y < H; y++) {
      const ry = ((y + this.oy) & 3) * 4;
      const ox = this.ox;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const v = this.lum[i] * 3;
        if (v < 0.05 || this.lock[i]) {
          this.shade[i] = 0;
          continue;
        }
        let thr = P[this.pat[i] * 16 + ry + ((x + ox) & 3)];
        const r = this.rough[i];
        if (r > 8) thr += (hash01(x, y, tick) - thr) * (r / 255) * 0.85;
        const sh = Math.floor(v + thr);
        this.shade[i] = sh > 3 ? 3 : sh;
      }
    }
    void f;
  }

  /** Does row r need rewriting (what it shows differs from what's wanted)? */
  private rowDirty(r: number, invert: boolean): boolean {
    const W = this.w;
    const b = r * W;
    const S = this.shade;
    const Lt = this.latched;
    const V = this.vis;
    const LV = this.latchedVis;
    if (invert) {
      for (let x = 0; x < W; x++) {
        const s = S[b + x];
        if ((s > 0 ? 4 - s : 0) !== Lt[b + x] || V[b + x] !== LV[b + x]) return true;
      }
      return false;
    }
    for (let x = 0; x < W; x++) if (S[b + x] !== Lt[b + x] || V[b + x] !== LV[b + x]) return true;
    return false;
  }

  private rowState(table: SiltTable, r: number, tick: number): number {
    let d = table.rows[r & (SILT_ROW_SLOTS - 1)];
    const g = this.glitch;
    if (g > 0.004) {
      // The video glitch knob: rows that miss their refresh, and bands of inverted shades.
      if (hash01(r, tick >> 4, 0x5d) < g * 0.05) d |= ROW_DEAD;
      if (hash01(r >> 3, tick >> 6, 0x5e) < g * 0.07) d |= ROW_INVERT;
    }
    return d;
  }

  /** One chip tick: rewrite at most 23 changed rows, walking on from where the last tick stopped. */
  private refreshTick(table: SiltTable, tick: number, last: boolean): void {
    const H = this.h;
    const W = this.w;
    let count = 0;
    let visited = 0;
    let r = this.scan % H;
    while (visited < H && count < SILT_ROWS_PER_TICK) {
      const st = this.rowState(table, r, tick);
      const invert = (st & ROW_INVERT) !== 0;
      if (!(st & ROW_DEAD) && this.rowDirty(r, invert)) {
        const b = r * W;
        for (let x = 0; x < W; x++) {
          const s = this.shade[b + x];
          this.latched[b + x] = invert && s > 0 ? 4 - s : s;
          this.latchedVis[b + x] = this.vis[b + x];
        }
        count++;
      }
      r = (r + 1) % H;
      visited++;
    }
    this.scan = r;
    this.refreshed = count;
    if (!last) return;
    // Rows still waiting: the over-budget measure (the refresh has fallen behind by this many rows).
    let waiting = 0;
    for (let q = 0; q < H; q++) {
      const st = this.rowState(table, q, tick);
      if (!(st & ROW_DEAD) && this.rowDirty(q, (st & ROW_INVERT) !== 0)) waiting++;
    }
    this.waiting = waiting;
  }

  /** The glitch knob's stuck pixels: always written fully on, wherever they are. */
  private stuckPixels(): void {
    const n = Math.floor(this.glitch * 30);
    const N = this.w * this.h;
    for (let k = 0; k < n; k++) {
      const i = Math.floor(hash01(k, 0x23, 0x51) * N);
      this.latched[i] = 3;
    }
  }

  private crystal(f: VideoFrame, sig: FrameSignals, motion: number): void {
    const dt = Math.max(0, Math.min(0.1, f.dt));
    const el = f.hasWorld ? f.snap[SH.elasticity] : 0.5;
    const c = Math.max(0, Math.min(1, f.crunch));
    // Ghosting tied to audio decay, heavier at high Crunch; in Hold the light hangs.
    const tauOff = (0.1 + 0.45 * el * el + 0.06 * sig.echoes) * (1 + 1.6 * c * c);
    const kOn = 1 - Math.exp(-dt / 0.035);
    const kOff = 1 - Math.exp((-dt * sig.holdDecay) / tauOff);
    // A kick jolts the crystal: the picture smears down a pixel or two (not under reduced motion).
    if (sig.kickAge < this.lastKickAge && sig.kickAge < 0.1 && !f.reducedMotion) {
      const j = Math.round((1 + 1.6 * sig.kickLevel) * motion);
      if (j > 0) this.jolt(j);
    }
    this.lastKickAge = sig.kickAge;
    this.settle(kOn, kOff);
  }

  private jolt(j: number): void {
    const W = this.w;
    const D = this.disp;
    for (let y = this.h - 1; y >= j; y--) {
      const b = y * W;
      const a = (y - j) * W;
      for (let x = 0; x < W; x++) {
        const v = D[a + x] * 0.8;
        if (v > D[b + x]) D[b + x] = v;
      }
    }
  }

  private settle(kOn: number, kOff: number): void {
    const N = this.w * this.h;
    const D = this.disp;
    const Lt = this.latched;
    const O = this.out;
    const LV = this.latchedVis;
    for (let i = 0; i < N; i++) {
      const t = Lt[i];
      let d = D[i];
      d += (t - d) * (d < t ? kOn : kOff);
      if (Math.abs(t - d) < 0.012) d = t;
      D[i] = d;
      O[i * 2] = Math.round(d * 85);
      O[i * 2 + 1] = LV[i] ? 255 : 0;
    }
  }
}
