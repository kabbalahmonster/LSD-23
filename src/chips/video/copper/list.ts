/**
 * Copper: per-line programs (17 §Copper). There is no stored picture. Every line is a list of at
 * most 23 colour-register writes, each one "from this x on, the colour is c". The line starts black
 * (the void), so silence is black.
 *
 * Each frame the renderer runs the Copper program (program.ts, in Working Memory) over the world:
 *   - every sounding voice becomes a group of raster bars at its height (height is pitch, 04):
 *       pitch → bar spacing (low notes: wide, slow bars; high notes: tight ones), loudness → bar
 *       brightness, harshness → bar noise, kick → the bars jump, Masses → bulges in the bars;
 *   - bass energy runs a sine plasma through the bars; Pulses ripple them sideways as they pass;
 *   - matter is drawn as spans on the lines it crosses, by shape (07 "Never colour alone");
 *   - all of it is turned into breakpoints, and each line keeps its 23 most important ones.
 * Over budget ("lines fall back to the previous colour"): a write that doesn't fit simply never
 * happens, so the colour before it carries on. Whole spans are kept by importance; when one write is
 * left, the next span gets its start without its restore and its colour bleeds right (at most once a
 * line), the classic Copper failure. Stack objects side by side to watch it happen.
 *
 * Tin Whisker + Copper (Cross-Bus): while Tin Whisker is seated, each line where its one-bit wire was high takes the
 * program's wire mask on its lit writes (wire.ts). The writes themselves, and so the 23, are unchanged.
 *
 * The camera (26, N1): the list is always about 240 lines along the screen's short side, whatever the zoom; the
 * world is drawn into it at `k` = 240 × zoom low-res pixels per su, in ANCHORED world su (chip-camera.ts), so
 * event lights, shock rings and the panic sweep stay where they happened while the camera moves. World-anchored
 * light scrolls and scales with the camera: matter, the raster bars at their voices' heights (their spacing × zoom),
 * the bass wobble and the plasma (phases taken from world height and position). The raster stays the screen's: the
 * line wait table, the Crunch roll, tears, glitches, the touch guide, the Bang's line flash. The Bang's ring is the
 * world's: it centres on Home (world 0, 0), where the World throws matter from, at its world size. Beat Rings and
 * Pulses near the field's seam are drawn again across it, each copy clipped to its own cell; a copy's spans count
 * against a line's 23 writes like any ring's.
 *
 * Pure CPU, allocation-free in steady state. The GPU only reads the finished list (two small textures).
 */
import { SH, RH, OF, OE, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { VState, Visitor } from '../../../visitors/types';
import type { Palette } from '../palette';
import type { VideoFrame } from '../types';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { harshStep, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';
import { FrameSignals, hash01, SIGNAL_HITS } from '../signals';
import { CP_LINE_SLOTS, CP_PROFILE, progSine, type CopperProgram } from './program';
import { CopperWire } from './wire';
import { AnchoredFrame, CameraTrack } from '../chip-camera';
import { homeInView, seamCell, seamImages } from '../view-anchor';

/** Lines along the short side (17: about 240). */
export const COPPER_LINES = 240;
/** Its 23: register writes per line. A hard limit in code, never read from memory (rule 7). */
export const COPPER_WRITES = 23;
/** Texels per line in the list textures: 23 writes + 1 meta texel (count). */
export const LIST_STRIDE = 24;

const SPAN_CAP = 48;
const SPAN_F = 8; // x0, x1, r, g, b, prio, flags, tag
const BG_CAP = 40;
const GROUP_CAP = 32;
const MASS_CAP = 23;
/** Span flag: a Void's true black (overrides everything under it). */
const BLACK = 1;
/** Span flag: decoration (Beat Rings). It only takes whole spans of the writes left over, so it never
 * crowds out sound and never bleeds. */
const DECOR = 2;
/** Span flag: decoration that didn't fit this frame (not drawn). */
const SKIP = 4;
/** Priorities outside the program's per-kind range (0.3..1). */
const PRIO_FIRST = 9;
const PRIO_VOID = 1.6;
const PRIO_TOUCH = 1.4;
const PRIO_EVENT = 1.1;
const PRIO_BG_BAR = 0.2;
const PRIO_BG_BULGE = 0.24;
const PRIO_BG_TEAR = 0.15;
const PRIO_BG_PLASMA = 0.1;
const PRIO_DECOR = 0.12;

const tone = (v: number) => (v <= 0.85 ? v : 0.85 + 0.15 * (1 - Math.exp(-(v - 0.85) / 0.15)));

/** Stream energies (27) in the Dimension's kind colours: Plasma the Stream's, Fire the Mass's ember, Lightning the Pulse's, Acid the String's. */
const ENERGY_KIND = [Kind.Stream, Kind.Mass, Kind.Pulse, Kind.String];

export class CopperList {
  /** Stream energies (27): shapes as spans, in su through px / ln (energy-shapes.ts). */
  private eKind: number = Kind.Stream;
  private ePrio = 0;
  private eTag = -4;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I, w) => {
      if (!(I > 0.02)) return;
      const c = this.kindC;
      const k = this.eKind * 3;
      this.seg(this.px(x0), this.ln(y0), this.px(x1), this.ln(y1), Math.max(0.6, w * this.k * 0.5), c[k] * I, c[k + 1] * I, c[k + 2] * I, this.ePrio, this.eTag);
    },
    dot: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const c = this.kindC;
      const k = this.eKind * 3;
      this.disc(this.px(x), this.ln(y), Math.max(0.7, r * this.k), c[k] * I, c[k + 1] * I, c[k + 2] * I, 0, this.ePrio, this.eTag);
    },
    ring: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const c = this.kindC;
      const k = this.eKind * 3;
      this.ring(this.px(x), this.ln(y), r * this.k, 1, c[k] * I, c[k + 1] * I, c[k + 2] * I, this.ePrio, this.eTag, false, -1);
    },
    tone: (e) => {
      this.eKind = ENERGY_KIND[e] ?? Kind.Stream;
    },
  };

  /** Lines and line width (low-res pixels). */
  lines = 0;
  width = 0;
  /** Low-res pixels per (world) su: COPPER_LINES × zoom. */
  k = COPPER_LINES;
  /** The camera from frame to frame (the trail reads its steps), and the frame moved by its anchor. */
  readonly track = new CameraTrack();
  private readonly anchored = new AnchoredFrame();
  private viewed: VideoFrame | null = null;
  /** The anchor (the view's centre, anchored su) and the zoom of the last build. */
  ax = 0;
  ay = 0;
  zoom = 1;
  /** The world's centre (Home) in this frame's view: where the Bang lands (26 N1, rule 1). */
  private readonly homeV = { x: 0, y: 0 };
  /** Ring copies across the field's seam (view-anchor.ts): offsets (su), the copy being drawn, its cell's half-size (px). */
  private readonly seam = new Float64Array(18);
  private readonly seamHalf: [number, number] = [0, 0];
  private seamOx = 0;
  private seamOy = 0;
  private clipHx = 0;
  private clipHy = 0;
  /** World x of pixel 0, world y of line 0's top edge. */
  x0 = 0;
  yTop = 0;

  /** The finished list: per line LIST_STRIDE texels. Colour RGBA8, and x (pixel) with the count in texel 23. */
  col = new Uint8Array(4);
  pos = new Uint16Array(1);
  /** Writes used per line (≤ 23) and writes wanted before the budget. */
  used = new Uint8Array(1);
  wanted = new Uint16Array(1);

  /** Stats for the last frame. */
  maxUsed = 0;
  overLines = 0;
  dropped = 0;
  /** Bar groups (sounding voices) drawn. */
  groupCount = 0;

  // Spans, background breakpoints and line offsets, per line.
  private spans = new Float32Array(1);
  private spanN = new Uint8Array(1);
  /** Spans that aren't decoration, per line (what the background has to leave room for). */
  private spanM = new Uint8Array(1);
  private bgX = new Float32Array(1);
  private bgC = new Float32Array(1);
  private bgP = new Float32Array(1);
  private bgN = new Uint8Array(1);
  private offset = new Float32Array(1);

  // Bar groups.
  private gL = new Float32Array(GROUP_CAP);
  private gX = new Float32Array(GROUP_CAP);
  private gS = new Float32Array(GROUP_CAP);
  private gTh = new Float32Array(GROUP_CAP);
  private gN = new Int32Array(GROUP_CAP);
  private gC = new Float32Array(GROUP_CAP * 3);
  private gH = new Float32Array(GROUP_CAP);
  private gId = new Int32Array(GROUP_CAP);
  private gLo = new Float32Array(GROUP_CAP);
  private gHi = new Float32Array(GROUP_CAP);
  // Masses (bulges).
  private mX = new Float32Array(MASS_CAP);
  private mL = new Float32Array(MASS_CAP);
  private mR = new Float32Array(MASS_CAP);
  private mN = 0;
  private near = new Int32Array(MASS_CAP);
  private vg = new Float32Array(GROUP_CAP);
  private act = new Int32Array(GROUP_CAP);
  private vg2 = new Float32Array(GROUP_CAP);
  private lc = new Float32Array(GROUP_CAP * 3);
  private lc2 = new Float32Array(GROUP_CAP * 3);
  private gI = new Float32Array(GROUP_CAP);
  private hot = new Float32Array(3);
  private vc = new Float32Array(3);
  private gBar = new Float32Array(GROUP_CAP * 9 * 3);
  private nz = new Float32Array(GROUP_CAP);
  private nzLine = new Int32Array(GROUP_CAP).fill(-1);
  private nzTick = new Int32Array(GROUP_CAP).fill(-1);
  private act2 = new Int32Array(GROUP_CAP);
  /** The groups that can reach the current line, even pushed by a bulge (ascending, so the sums run in the same order). */
  private cand = new Int32Array(GROUP_CAP);
  private candN = 0;
  /** Bars hang in Hold: per voice id, the bar level last shown (parallel arrays, no allocation). */
  private memId = new Float64Array(64);
  private memLv = new Float32Array(64);
  private memN = 0;

  // Candidate scratch (one line at a time).
  private kX = new Float32Array(COPPER_WRITES + 2);
  private order = new Int32Array(SPAN_CAP);
  private eX = new Float32Array(SPAN_CAP * 2);
  private eI = new Int32Array(SPAN_CAP * 2);
  private tmp = new Float32Array(BG_CAP);
  private tmpP = new Float32Array(BG_CAP);
  private selX = new Float32Array(BG_CAP);
  private selP = new Float32Array(BG_CAP);

  // Colours for this frame (sRGB floats).
  private kindC = new Float32Array(24);
  private accent = new Float32Array(3);
  private ramp = new Float32Array(48);
  private pal32 = new Float32Array(96);
  private partner = new Int32Array(256);
  private rgb = new Float32Array(3);

  /** Crunch roll (lines) and its last tick. */
  private roll = 0;
  private rollTick = -1;
  private crunch = 0;
  private collapse = 0;
  private interfA = [0, 0, 0, 0, 0];
  /** The Swarm's motes churn on their own clock, which stops in Hold (motion 0) and slows for reduced motion. */
  private moteClock = 0;
  private readonly vp = { x: 0, y: 0 };
  /** Tin Whisker's wire, read from the Cross-Bus ring each frame (wire.ts). */
  readonly wire = new CopperWire();

  resize(worldW: number, worldH: number): void {
    const w = Math.max(1, Math.ceil(worldW * this.k - 1e-6));
    const l = Math.max(1, Math.ceil(worldH * this.k - 1e-6));
    this.x0 = -w / (2 * this.k);
    this.yTop = l / (2 * this.k);
    if (w === this.width && l === this.lines) return;
    this.width = w;
    this.lines = l;
    this.col = new Uint8Array(l * LIST_STRIDE * 4);
    this.pos = new Uint16Array(l * LIST_STRIDE);
    this.used = new Uint8Array(l);
    this.wanted = new Uint16Array(l);
    this.spans = new Float32Array(l * SPAN_CAP * SPAN_F);
    this.spanN = new Uint8Array(l);
    this.spanM = new Uint8Array(l);
    this.bgX = new Float32Array(l * BG_CAP);
    this.bgC = new Float32Array(l * BG_CAP * 3);
    this.bgP = new Float32Array(l * BG_CAP);
    this.bgN = new Uint8Array(l);
    this.offset = new Float32Array(l);
  }

  /** Pixel x of an (anchored) world x; line (float, top = 0) of an (anchored) world y. */
  px(x: number): number {
    return (x - this.ax - this.x0) * this.k;
  }
  ln(y: number): number {
    return (this.yTop - (y - this.ay)) * this.k;
  }

  /**
   * The camera: take this frame's step and return the frame moved by the anchor (or `f` itself at Home). Call it once
   * per build, before FrameSignals.update, and hand both the frame it returns (build calls it itself if you don't).
   */
  view(f: VideoFrame): VideoFrame {
    const t = this.track.update(f.screen);
    this.ax = t.ax;
    this.ay = t.ay;
    this.zoom = t.zoom;
    this.k = COPPER_LINES * t.zoom;
    homeInView(f.screen, this.homeV);
    const out = this.anchored.of(f, t);
    this.viewed = out;
    return out;
  }

  // ───────────────────────── frame ─────────────────────────

  build(f: VideoFrame, prog: CopperProgram, sig: FrameSignals): void {
    if (f !== this.viewed) f = this.view(f);
    this.viewed = null;
    this.resize(f.screen.worldW, f.screen.worldH);
    this.spanN.fill(0);
    this.spanM.fill(0);
    this.bgN.fill(0);
    this.offset.fill(0);
    this.groupCount = 0;
    this.mN = 0;
    this.colours(f.palette);
    const s = f.snap;
    const n = sig.n;
    const motion = (f.reducedMotion ? 0.3 : 1) * sig.holdMotion;
    this.moteClock = (this.moteClock + Math.max(0, f.dt) * motion) % 3600;
    this.crunch = Math.max(0, Math.min(1, f.crunch));
    this.collapse = sig.crush;

    if (sig.started) {
      this.bars(f, prog, sig, motion);
      // Masses: bulges in the bars.
      for (let i = 0; i < n && this.mN < MASS_CAP; i++) {
        const o = SNAP_HEADER + i * OBJ_STRIDE;
        if (s[o + OF.kind] !== Kind.Mass) continue;
        this.mX[this.mN] = this.px(s[o + OF.x]);
        this.mL[this.mN] = this.ln(s[o + OF.y]);
        this.mR[this.mN] = Math.max(2, s[o + OF.radius] * this.k);
        this.mN++;
      }
      this.offsets(f, prog, sig, motion);
      interferencePartners(s, n, this.partner);
      const spacing = snapSpacing(s);
      this.beatRings(f, spacing);
      for (let i = 0; i < n; i++) this.matter(f, prog, sig, i, spacing, motion);
      // Stream energies (27): Acid pools and drops, Lightning arcs.
      this.ePrio = prog.prio[Kind.Stream];
      this.eTag = -4;
      drawEnergyFx(s, f.sampleRate, 0.9, f.reducedMotion, this.eSink);
      this.eventsLight(f, sig);
    } else {
      // Before the first touch: one breathing point, and nothing else (silence looks like nothing).
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      const a = this.accent;
      const I = 0.25 + 0.5 * br;
      this.disc(this.px(this.ax), this.ln(this.ay), 1.6, a[0] * I, a[1] * I, a[2] * I, 0, PRIO_EVENT, -2);
    }
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      const I = Math.exp(-age * 1.1) * 1.3;
      const c = this.kindC;
      this.ring(this.px(f.firstTouch.x), this.ln(f.firstTouch.y), (0.02 + age * 0.55) * this.k, 2, c[0] * I, c[1] * I, c[2] * I, PRIO_EVENT, -3, false, -1);
    }
    this.touches(f);
    this.background(f, prog, sig);
    this.wire.read(f, this.lines);
    this.compose(prog, sig);
  }

  // ───────────────────────── palette ─────────────────────────

  private colours(P: Palette): void {
    this.kindC.set(P.kinds);
    this.accent.set(P.accent);
    this.ramp.set(P.ramp);
    const q = this.pal32;
    q.set(P.tint, 0);
    q.set(P.accent, 3);
    q.set(P.kinds, 6);
    q.set(P.ramp, 30);
    for (let i = 26; i < 32; i++) q.set(P.accent, i * 3);
    this.hot[0] = P.ramp[14 * 3];
    this.hot[1] = P.ramp[14 * 3 + 1];
    this.hot[2] = P.ramp[14 * 3 + 2];
  }

  // ───────────────────────── bars ─────────────────────────

  /** Every sounding voice: a group of raster bars at its height. */
  private bars(f: VideoFrame, prog: CopperProgram, sig: FrameSignals, motion: number): void {
    const rep = f.report;
    const s = f.snap;
    const keep = Math.exp((-Math.max(0, f.dt) * sig.holdDecay) / 0.06);
    // Decay what was shown (it hangs in Hold), then raise it to what sounds now.
    let w = 0;
    for (let k = 0; k < this.memN; k++) {
      const nv = this.memLv[k] * keep;
      if (nv < 0.004) continue;
      this.memId[w] = this.memId[k];
      this.memLv[w++] = nv;
    }
    this.memN = w;
    if (rep) {
      const vc = Math.min(REPORT_MAX_VOICES, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) {
        const b = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
        const amp = Math.min(1, Math.max(0, rep[b + VF.amp]));
        if (amp < 0.015) continue;
        const id = rep[b + VF.id];
        let k = 0;
        while (k < this.memN && this.memId[k] !== id) k++;
        if (k === this.memN) {
          if (this.memN >= this.memId.length) continue;
          this.memId[k] = id;
          this.memLv[k] = 0;
          this.memN++;
        }
        if (this.memLv[k] < amp) this.memLv[k] = amp;
      }
    }
    const jump = -sig.kickEnv * prog.kickJump * motion;
    let g = 0;
    for (let k = 0; k < this.memN && g < GROUP_CAP; k++) {
      const id = this.memId[k];
      const level = this.memLv[k];
      const oi = sig.idIndex.get(id);
      if (oi === undefined) continue;
      const o = SNAP_HEADER + oi * OBJ_STRIDE;
      const kind = s[o + OF.kind] | 0;
      if (kind === Kind.Void) continue;
      const vo = f.voices.get(id);
      const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
      const harsh = vo >= 0 && rep ? Math.min(1, Math.max(0, rep[vo + VF.harsh])) : 0;
      const muted = (s[o + OF.flags] & Flag.Muted) !== 0;
      // Pitch → spacing: a bar per wavelength, so low notes make long, slow bars (04's ripple rule).
      const sp = pitch > 0 ? 9 * Math.sqrt(220 / Math.max(30, pitch)) : 9;
      // The bars belong to the voice's place in the world: zoom spaces them out (or in), never under a line apart.
      const z = this.zoom;
      const sp0 = Math.max(3, Math.min(30, sp * prog.spacing));
      const spacing = z === 1 ? sp0 : Math.max(1.5, sp0 * z);
      const th = z === 1 ? Math.max(2, Math.min(10, sp0 * 0.62)) : Math.max(1, Math.min(10, sp0 * 0.62) * z);
      let I = Math.sqrt(level) * prog.brightness * (1 + 0.6 * sig.flash(id) + 0.5 * sig.kickEnv) * (muted ? 0.32 : 1);
      if (sig.shareN > 1 && vo >= 0 && rep && rep[vo + VF.sharing] > 0) I *= sharingLit(rankOf(sig.shareIds, sig.shareN, id), sig.shareN, sig.turn) ? 1.1 : 0.4;
      // Timbre steps → colour steps (04): the bar's colour register steps with the recipe.
      const step = muted ? 0 : harshStep(harsh);
      const ci = step === 3 ? -1 : step === 2 ? 1 : prog.barColour[Math.min(7, kind)];
      if (ci < 0) {
        this.gC[g * 3] = I;
        this.gC[g * 3 + 1] = I * 0.96;
        this.gC[g * 3 + 2] = I * 0.9;
      } else {
        this.gC[g * 3] = this.pal32[ci * 3] * I;
        this.gC[g * 3 + 1] = this.pal32[ci * 3 + 1] * I;
        this.gC[g * 3 + 2] = this.pal32[ci * 3 + 2] * I;
      }
      // Copper's colour is large: bars are pushed away from grey, so they read as colour, not light.
      {
        const r0 = this.gC[g * 3], g0 = this.gC[g * 3 + 1], b0 = this.gC[g * 3 + 2];
        const grey = (r0 + g0 + b0) / 3;
        this.gC[g * 3] = Math.max(0, grey + (r0 - grey) * 1.5);
        this.gC[g * 3 + 1] = Math.max(0, grey + (g0 - grey) * 1.5);
        this.gC[g * 3 + 2] = Math.max(0, grey + (b0 - grey) * 1.5);
      }
      this.gI[g] = I;
      const nb = prog.perGroup + (level > 0.6 ? 1 : 0);
      // The rainbow: the centre bar wears the voice's role colour, and each bar out from it turns
      // a step further round the colour wheel (a hue rotation about the grey axis).
      for (let i = -4; i <= 4; i++) {
        const a = i * 0.42;
        const ca = Math.cos(a);
        const kk = (1 - ca) / 3;
        const s3 = Math.sqrt(1 / 3) * Math.sin(a);
        const r0 = this.gC[g * 3], g0 = this.gC[g * 3 + 1], b0 = this.gC[g * 3 + 2];
        const o = (g * 9 + i + 4) * 3;
        this.gBar[o] = Math.max(0, r0 * (ca + kk) + g0 * (kk - s3) + b0 * (kk + s3));
        this.gBar[o + 1] = Math.max(0, r0 * (kk + s3) + g0 * (ca + kk) + b0 * (kk - s3));
        this.gBar[o + 2] = Math.max(0, r0 * (kk - s3) + g0 * (kk + s3) + b0 * (ca + kk));
      }
      this.gL[g] = this.ln(s[o + OF.y]) + jump;
      this.gX[g] = this.px(s[o + OF.x]);
      this.gS[g] = spacing;
      this.gTh[g] = th;
      this.gN[g] = nb;
      this.gH[g] = harsh;
      this.gId[g] = id | 0;
      this.gLo[g] = this.gL[g] - nb * spacing - th - 12;
      this.gHi[g] = this.gL[g] + nb * spacing + th + 12;
      g++;
    }
    this.groupCount = g;
  }

  /** One group's vertical bar value at line coordinate `ls` (0 outside it). */
  private vert(g: number, ls: number, prog: CopperProgram): number {
    if (ls < this.gLo[g] || ls > this.gHi[g]) return 0;
    const th = this.gTh[g];
    const sp = this.gS[g];
    const nb = this.gN[g];
    const rel = ls - this.gL[g] + th * 0.5;
    // Only the bars this line can be inside.
    const i0 = Math.max(-nb, Math.ceil((rel - th) / sp));
    const i1 = Math.min(nb, Math.floor(rel / sp));
    let v = 0;
    let r = 0,
      gg = 0,
      b = 0;
    const I = this.gI[g];
    const prof = prog.profile;
    for (let i = i0; i <= i1; i++) {
      // progProfile, inlined (this is the innermost loop of the build).
      const t = (rel - i * sp) / th;
      if (!(t >= 0 && t < 1)) continue;
      const pv = prof[Math.min(CP_PROFILE - 1, Math.floor(t * CP_PROFILE))];
      if (pv <= 0) continue;
      const w = pv / (1 + Math.abs(i) * 0.8);
      v += w;
      // A Copper bar is a gradient, not a stripe: its core runs hot (towards the white-hot end of
      // the Dimension's ramp), its edges in the bar's own colour.
      const hm = pv * pv * 0.55;
      const o = (g * 9 + Math.max(-4, Math.min(4, i)) + 4) * 3;
      r += w * (this.gBar[o] * (1 - hm) + this.hot[0] * I * hm);
      gg += w * (this.gBar[o + 1] * (1 - hm) + this.hot[1] * I * hm);
      b += w * (this.gBar[o + 2] * (1 - hm) + this.hot[2] * I * hm);
    }
    this.vc[0] = r;
    this.vc[1] = gg;
    this.vc[2] = b;
    return v;
  }

  /** Per line: each group's vertical value × its noise for this line and tick. Returns the active count. */
  private lineBars(ls: number, line: number, prog: CopperProgram, tick: number, vg: Float32Array, act: Int32Array, lc: Float32Array): number {
    let n = 0;
    // Only the groups that can reach this line (the candidates `background` picked for it, in order).
    const cand = this.cand;
    const cn = this.candN;
    for (let c = 0; c < cn; c++) {
      const g = cand[c];
      if (ls < this.gLo[g] || ls > this.gHi[g]) continue;
      let v = this.vert(g, ls, prog);
      if (v <= 0) continue;
      // Harshness → bar noise: each line of the bar flickers in brightness at the tick rate.
      const h = this.gH[g];
      if (h > 0.02) {
        if (this.nzLine[g] !== line || this.nzTick[g] !== tick) {
          this.nzLine[g] = line;
          this.nzTick[g] = tick;
          // Noise grows with the square of harshness: a clean sound's bars hold still.
          this.nz[g] = Math.max(0, 1 + h * h * prog.noise * (hash01(line, tick, this.gId[g]) - 0.5) * 2.2);
        }
        v *= this.nz[g];
      }
      vg[g] = v;
      const nzf = h > 0.02 ? this.nz[g] : 1;
      lc[g * 3] = this.vc[0] * nzf;
      lc[g * 3 + 1] = this.vc[1] * nzf;
      lc[g * 3 + 2] = this.vc[2] * nzf;
      act[n++] = g;
    }
    return n;
  }

  /** Bars' light at pixel x from the active groups' vertical values. */
  private barsAt(x: number, n: number, lc: Float32Array, act: Int32Array, out: Float32Array): void {
    let r = 0,
      gg = 0,
      b = 0;
    const iw = 1 / (0.42 * this.k);
    for (let a = 0; a < n; a++) {
      const g = act[a];
      const dx = (x - this.gX[g]) * iw;
      const v = 0.4 + 0.6 / (1 + dx * dx * 1.4);
      r += lc[g * 3] * v;
      gg += lc[g * 3 + 1] * v;
      b += lc[g * 3 + 2] * v;
    }
    out[0] = r;
    out[1] = gg;
    out[2] = b;
  }

  /** Line offsets: bass wobble, Pulses rippling through, Voids warping their surroundings. */
  private offsets(f: VideoFrame, prog: CopperProgram, sig: FrameSignals, motion: number): void {
    const s = f.snap;
    const L = this.lines;
    const beat = f.hasWorld ? s[SH.beat] : 0;
    const wob = prog.wobble * motion;
    if (sig.bass > 0.02) {
      // The wobble's phase follows world height, so it scrolls with the camera.
      for (let l = 0; l < L; l++) this.offset[l] += wob * sig.bass * progSine(prog, (l / this.k - this.ay) * 3 + beat * 0.5);
    }
    for (let i = 0; i < sig.n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = s[o + OF.kind];
      if (kind === Kind.Pulse) {
        const st = Math.max(0, s[o + OE.pulse.strength]);
        const R = s[o + OF.radius] * this.k;
        if (st < 0.15 || R <= 0) continue;
        const cy = this.ln(s[o + OF.y]);
        const A = wob * 1.2 * Math.min(1, st);
        const l0 = Math.max(0, Math.floor(cy - R - 14));
        const l1 = Math.min(L - 1, Math.ceil(cy + R + 14));
        for (let l = l0; l <= l1; l++) {
          const e = Math.abs(l + 0.5 - cy) - R;
          if (e < -14 || e > 14) continue;
          // The front passing a line nudges its bars sideways: the ripple travels with the ring.
          this.offset[l] += A * Math.sin(e * 0.55) * Math.exp(-(e * e) / 40);
        }
      } else if (kind === Kind.Void) {
        const rv = Math.max(3, (s[o + OE.void.core] || s[o + OF.radius]) * this.k);
        const cy = this.ln(s[o + OF.y]);
        const l0 = Math.max(0, Math.floor(cy - rv * 3));
        const l1 = Math.min(L - 1, Math.ceil(cy + rv * 3));
        for (let l = l0; l <= l1; l++) {
          const dy = (l + 0.5 - cy) / (rv * 1.6);
          this.offset[l] += rv * 0.6 * Math.exp(-dy * dy) * Math.sign(l + 0.5 - cy || 1);
        }
      }
    }
  }

  // ───────────────────────── background per line ─────────────────────────

  private background(f: VideoFrame, prog: CopperProgram, sig: FrameSignals): void {
    const L = this.lines;
    const W = this.width;
    const s = f.snap;
    const beat = f.hasWorld ? s[SH.beat] : 0;
    // Crunch: the bars lose sync and roll (vertical hold slipping), stepped at the chip's tick rate.
    if (sig.tick !== this.rollTick) {
      const ticks = this.rollTick < 0 ? 1 : Math.max(0, Math.min(8, sig.tick - this.rollTick));
      this.rollTick = sig.tick;
      const over = (this.crunch - 0.62) / 0.38;
      if (over > 0) this.roll += (prog.roll * over * ticks) / sig.tickRate;
      else this.roll *= Math.pow(0.85, ticks); // re-locks
      if (Math.abs(this.roll) < 0.25 && over <= 0) this.roll = 0;
      this.roll %= L;
    }
    const roll = Math.round(this.roll);
    const plasmaOn = sig.bass > 0.03 && sig.started;
    const bang = sig.bangAge >= 0 && sig.bangAge < 0.9 ? Math.exp(-sig.bangAge * 4) * (f.safeLight ? 0.3 : 0.55) : 0;
    const segs = prog.plasmaSegs;
    const glitch = sig.glitch;
    const out = this.rgb;
    const wh = 0.42 * this.k;
    for (let l = 0; l < L; l++) {
      // Which line's program runs here: the line wait table (damage slips it), roll, and the glitch knob.
      let src = l + prog.wait[l & (CP_LINE_SLOTS - 1)] + roll;
      if (glitch > 0.004) {
        const hz = hash01(l, sig.tick >> 2, 0x23);
        if (hz < glitch * 0.12) src += Math.round((hash01(l, sig.tick >> 2, 0x24) - 0.5) * 18);
      }
      src = ((src % L) + L) % L;
      const ls = src + 0.5;
      // Breakpoints (unshifted x).
      let n = 0;
      const tx = this.tmp;
      const tp = this.tmpP;
      for (let g = 0; g < this.groupCount && n < BG_CAP - 6; g++) {
        if (ls < this.gLo[g] || ls > this.gHi[g]) continue;
        // The bar's brightness falls away from its voice in steps: four writes, five steps.
        const cx = this.gX[g];
        tx[n] = cx - wh * 1.4; tp[n++] = PRIO_BG_BAR;
        tx[n] = cx - wh * 0.5; tp[n++] = PRIO_BG_BAR + 0.02;
        tx[n] = cx + wh * 0.5; tp[n++] = PRIO_BG_BAR + 0.02;
        tx[n] = cx + wh * 1.4; tp[n++] = PRIO_BG_BAR;
        if (this.gH[g] > 0.5 && n < BG_CAP) {
          tx[n] = hash01(src, sig.tick, this.gId[g] + 7) * W;
          tp[n++] = PRIO_BG_TEAR;
        }
      }
      if (this.groupCount > 0) {
        for (let m = 0; m < this.mN && n < BG_CAP - 6; m++) {
          const r = this.mR[m];
          if (Math.abs(ls - this.mL[m]) > r * 2.6) continue;
          const cx = this.mX[m];
          tx[n] = cx - r * 2.3; tp[n++] = PRIO_BG_BULGE;
          tx[n] = cx - r * 1.5; tp[n++] = PRIO_BG_BULGE;
          tx[n] = cx - r * 0.9; tp[n++] = PRIO_BG_BULGE;
          tx[n] = cx + r * 0.9; tp[n++] = PRIO_BG_BULGE;
          tx[n] = cx + r * 1.5; tp[n++] = PRIO_BG_BULGE;
          tx[n] = cx + r * 2.3; tp[n++] = PRIO_BG_BULGE;
        }
      }
      if (plasmaOn) {
        // World height in home-screen lines (the plasma's slant scrolls and scales with the camera).
        const ph = progSine(prog, ((ls - this.ay * this.k) / this.zoom) * 0.013 + beat * 0.125) * 0.5;
        for (let k = 1; k < segs && n < BG_CAP; k++) {
          tx[n] = ((k + ph) / segs) * W;
          tp[n++] = PRIO_BG_PLASMA;
        }
      }
      // The background gets the writes the matter on this line leaves free (matter outranks it, so
      // anything more would be dropped anyway). Keep the most important breakpoints.
      const room = Math.max(2, COPPER_WRITES - 1 - 2 * this.spanM[l]);
      if (n > room) {
        let w = 0;
        for (let pass = 0; pass < 4 && w < room; pass++) {
          const want = pass === 0 ? PRIO_BG_BULGE : pass === 1 ? PRIO_BG_BAR : pass === 2 ? PRIO_BG_TEAR : PRIO_BG_PLASMA;
          for (let k = 0; k < n && w < room; k++) {
            const pk = tp[k];
            if (pk < want - 1e-6 || (pass > 0 && pk >= (pass === 1 ? PRIO_BG_BULGE : pass === 2 ? PRIO_BG_BAR : PRIO_BG_TEAR) - 1e-6)) continue;
            this.selX[w] = tx[k];
            this.selP[w++] = pk;
          }
        }
        for (let k = 0; k < w; k++) {
          tx[k] = this.selX[k];
          tp[k] = this.selP[k];
        }
        n = w;
      }
      // Sort (insertion; small n) and evaluate each segment at its centre.
      for (let a = 1; a < n; a++) {
        const kx = tx[a];
        const kp = tp[a];
        let b = a - 1;
        while (b >= 0 && tx[b] > kx) {
          tx[b + 1] = tx[b];
          tp[b + 1] = tp[b];
          b--;
        }
        tx[b + 1] = kx;
        tp[b + 1] = kp;
      }
      const off = this.offset[src] ?? 0;
      const base = l * BG_CAP;
      let nm = 0;
      // A bulge moves the sampled line by at most bulge × 1.6 × r per near Mass, so only groups within
      // that reach of this line can be lit anywhere along it: the rest are skipped for every segment.
      let reach = 0.001;
      for (let q = 0; q < this.mN && this.groupCount > 0; q++)
        if (Math.abs(ls - this.mL[q]) < this.mR[q] * 3) {
          this.near[nm++] = q;
          reach += prog.bulge * 1.6 * this.mR[q];
        }
      let cn = 0;
      for (let g = 0; g < this.groupCount; g++) if (ls + reach >= this.gLo[g] && ls - reach <= this.gHi[g]) this.cand[cn++] = g;
      this.candN = cn;
      const na = this.groupCount > 0 ? this.lineBars(ls, src, prog, sig.tick, this.vg, this.act, this.lc) : 0;
      let m = 0;
      let prev = 0;
      for (let k = 0; k <= n && m < BG_CAP; k++) {
        const x1 = k < n ? Math.max(prev, Math.min(W, tx[k])) : W;
        if (k < n && x1 <= prev) continue;
        const mid = (prev + x1) * 0.5;
        if (nm === 0) this.barsAt(mid, na, this.lc, this.act, out);
        else {
          // Bulge: bars near a Mass sample a line pushed away from its centre.
          let lsb = ls;
          for (let q = 0; q < nm; q++) {
            const mi = this.near[q];
            const r = this.mR[mi];
            const dx = mid - this.mX[mi];
            if (dx > r * 5 || dx < -r * 5) continue;
            const dy = ls - this.mL[mi];
            lsb -= prog.bulge * 1.6 * r * ((r * r) / (dx * dx + dy * dy + r * r)) * Math.sign(dy || 1);
          }
          if (Math.abs(lsb - ls) < 0.05) this.barsAt(mid, na, this.lc, this.act, out);
          else this.barsAt(mid, this.lineBars(lsb, src, prog, sig.tick, this.vg2, this.act2, this.lc2), this.lc2, this.act2, out);
        }
        let r = out[0], g = out[1], b = out[2];
        if (plasmaOn) {
          // Bass runs a sine plasma through the bars: their colour cycles along the line. It lives
          // inside the bars' light only, so the void between them stays black.
          const pres = Math.min(1, (r + g + b) * 1.6);
          if (pres > 0.01) {
            const u = 0.5 + 0.25 * progSine(prog, (mid / this.k + this.ax) * prog.plasmaX * 0.25 + beat * prog.plasmaBeat) + 0.25 * progSine(prog, (ls / this.k - this.ay) * prog.plasmaLine * 0.25 - beat * prog.plasmaBeat * 0.7);
            // The bright half of the ramp: plasma is light, never mud.
            const ci = prog.plasmaRamp[Math.max(0, Math.min(15, 6 + Math.floor(u * 9.99)))];
            const I = sig.bass * 0.55 * pres;
            r += this.pal32[ci * 3] * I;
            g += this.pal32[ci * 3 + 1] * I;
            b += this.pal32[ci * 3 + 2] * I;
          }
        }
        if (bang > 0) {
          r += this.accent[0] * bang;
          g += this.accent[1] * bang;
          b += this.accent[2] * bang;
        }
        // Stored shifted by the line offset (the wobble moves the bars, never the matter).
        this.bgX[base + m] = m === 0 ? 0 : Math.max(0, Math.min(W, prev + off));
        this.bgC[(base + m) * 3] = r;
        this.bgC[(base + m) * 3 + 1] = g;
        this.bgC[(base + m) * 3 + 2] = b;
        this.bgP[base + m] = m === 0 ? PRIO_FIRST : tp[k - 1] ?? PRIO_BG_PLASMA;
        m++;
        prev = x1;
      }
      this.bgN[l] = m;
    }
  }

  // ───────────────────────── spans ─────────────────────────

  /** Add a span to a line. Spans of the same object that touch merge (no bright knots at joints). */
  private span(l: number, x0: number, x1: number, r: number, g: number, b: number, prio: number, flags: number, tag: number): void {
    if (l < 0 || l >= this.lines) return;
    if (x0 < 0) x0 = 0;
    if (x1 > this.width) x1 = this.width;
    if (!(x1 > x0)) return;
    if (!(flags & BLACK) && Math.abs(r) + Math.abs(g) + Math.abs(b) < 0.015) return;
    const n = this.spanN[l];
    const base = l * SPAN_CAP * SPAN_F;
    for (let k = n - 1; k >= 0 && k >= n - 3; k--) {
      const o = base + k * SPAN_F;
      const sp = this.spans;
      if (sp[o + 7] !== tag || sp[o + 6] !== flags) continue;
      if (x0 <= sp[o + 1] + 0.5 && x1 >= sp[o] - 0.5) {
        sp[o] = Math.min(sp[o], x0);
        sp[o + 1] = Math.max(sp[o + 1], x1);
        sp[o + 2] = Math.max(sp[o + 2], r);
        sp[o + 3] = Math.max(sp[o + 3], g);
        sp[o + 4] = Math.max(sp[o + 4], b);
        sp[o + 5] = Math.max(sp[o + 5], prio);
        return;
      }
    }
    if (n >= SPAN_CAP) {
      this.dropped++;
      return;
    }
    const o = base + n * SPAN_F;
    const sp = this.spans;
    sp[o] = x0;
    sp[o + 1] = x1;
    sp[o + 2] = r;
    sp[o + 3] = g;
    sp[o + 4] = b;
    // Importance: the kind's priority from the program, plus how bright (how loud) it is.
    sp[o + 5] = prio + 0.15 * Math.min(1, Math.max(Math.abs(r), Math.abs(g), Math.abs(b)));
    sp[o + 6] = flags;
    sp[o + 7] = tag;
    this.spanN[l] = n + 1;
    if (!(flags & DECOR)) this.spanM[l]++;
  }

  /** A filled disc; `core` > 0 adds a brighter core (a shaded ball in four writes a line). */
  private disc(cx: number, cy: number, R: number, r: number, g: number, b: number, core: number, prio: number, tag: number, flags = 0): void {
    const l0 = Math.floor(cy - R);
    const l1 = Math.ceil(cy + R);
    for (let l = l0; l <= l1; l++) {
      const dy = l + 0.5 - cy;
      const q = R * R - dy * dy;
      if (q <= 0 && !(R < 1 && l === Math.floor(cy))) continue;
      const hw = Math.max(0.5, Math.sqrt(Math.max(0, q)));
      this.span(l, cx - hw, cx + hw, r, g, b, prio, flags, tag);
      // The core: lit from the upper left, sharing the body's first write (3 writes a line, not 4).
      if (core > 0 && hw > 2.5) this.span(l, cx - hw, cx + hw * 0.15 - dy * 0.25, r * core, g * core, b * core, prio, 0, tag + 0.5);
    }
  }

  /** An annulus (ring) of thickness t, as spans: two per line through its sides, one over its top and bottom. */
  private ring(cx: number, cy: number, R: number, t: number, r: number, g: number, b: number, prio: number, tag: number, dotted: boolean, interf: number, flags = 0): void {
    if (R <= 0) return;
    const ro = R + t * 0.5;
    const ri = Math.max(0, R - t * 0.5);
    const l0 = Math.max(0, Math.floor(cy - ro));
    const l1 = Math.min(this.lines - 1, Math.ceil(cy + ro));
    for (let l = l0; l <= l1; l++) {
      if (dotted && l % (flags & DECOR ? 3 : 2)) continue;
      const dy = l + 0.5 - cy;
      // A copy across the field's seam keeps to its own cell, where it's the nearest copy (26 N1).
      if (this.clipHx > 0 && Math.abs(dy) > this.clipHy) continue;
      const outer = ro * ro - dy * dy;
      if (outer <= 0) continue;
      const xo = Math.sqrt(outer);
      const inner = ri * ri - dy * dy;
      let mr = r,
        mg = g,
        mb = b;
      if (interf >= 0) {
        // Interference: nodes dark, antinodes bright, sampled where the ring crosses this line.
        const A = this.interfA;
        const wy = this.yTop - (l + 0.5) / this.k + this.ay - this.seamOy;
        const wx = this.x0 + (cx + (inner > 0 ? Math.sqrt(inner) : 0)) / this.k + this.ax - this.seamOx;
        const fct = 0.12 + 0.88 * interferenceFactor(wx, wy, A[0], A[1], A[2], A[3], A[4]);
        mr *= fct;
        mg *= fct;
        mb *= fct;
      }
      if (inner > 0) {
        let xi = Math.sqrt(inner);
        if (xo - xi < 1) xi = xo - 1;
        this.ringSpan(l, cx, cx - xo, cx - xi, mr, mg, mb, prio, flags, tag);
        this.ringSpan(l, cx, cx + xi, cx + xo, mr, mg, mb, prio, flags, tag + 0.25);
      } else this.ringSpan(l, cx, cx - xo, cx + xo, mr, mg, mb, prio, flags, tag);
    }
  }

  /** A ring's span, cut to the cell of the seam copy being drawn (no cut while closed). */
  private ringSpan(l: number, cx: number, x0: number, x1: number, r: number, g: number, b: number, prio: number, flags: number, tag: number): void {
    if (this.clipHx > 0) {
      x0 = Math.max(x0, cx - this.clipHx);
      x1 = Math.min(x1, cx + this.clipHx);
    }
    this.span(l, x0, x1, r, g, b, prio, flags, tag);
  }

  /**
   * Ring copies across the field's seam (26 N1: wavefronts wrap with the field): list the copies of a ring at
   * anchored (x, y) reaching `reach` su that show in the view. One, at (0, 0) and unclipped, while the field is closed.
   */
  private seamBegin(f: VideoFrame, x: number, y: number, reach: number): number {
    seamCell(f.screen, this.seamHalf);
    return seamImages(x - this.ax, y - this.ay, reach, f.screen, this.seam);
  }
  /** Draw copy `i` next: its offset (su; x right, y up), and its cell as the clip in low-res px (none while closed). */
  private seamAt(i: number): void {
    this.seamOx = this.seam[2 * i];
    this.seamOy = this.seam[2 * i + 1];
    this.clipHx = this.seamHalf[0] * this.k;
    this.clipHy = this.seamHalf[1] * this.k;
  }
  private seamEnd(): void {
    this.seamOx = this.seamOy = this.clipHx = this.clipHy = 0;
  }

  /** A thick segment (capsule-ish), as one span per line it crosses. */
  private seg(ax: number, ay: number, bx: number, by: number, ht: number, r: number, g: number, b: number, prio: number, tag: number): void {
    const lo = Math.floor(Math.min(ay, by) - ht);
    const hi = Math.ceil(Math.max(ay, by) + ht);
    const dyab = by - ay;
    for (let l = Math.max(0, lo); l <= Math.min(this.lines - 1, hi); l++) {
      const yc = l + 0.5;
      let xa: number, xb: number;
      if (Math.abs(dyab) < 1e-4) {
        if (Math.abs(yc - ay) > ht + 0.5) continue;
        xa = Math.min(ax, bx);
        xb = Math.max(ax, bx);
      } else {
        let t0 = (yc - ht - 0.5 - ay) / dyab;
        let t1 = (yc + ht + 0.5 - ay) / dyab;
        if (t0 > t1) {
          const t = t0;
          t0 = t1;
          t1 = t;
        }
        t0 = Math.max(0, t0);
        t1 = Math.min(1, t1);
        if (t0 > t1) continue;
        const x0 = ax + (bx - ax) * t0;
        const x1 = ax + (bx - ax) * t1;
        xa = Math.min(x0, x1);
        xb = Math.max(x0, x1);
      }
      this.span(l, xa - ht, xb + ht + 0.6, r, g, b, prio, 0, tag);
    }
  }

  // ───────────────────────── matter ─────────────────────────

  private beatRings(f: VideoFrame, spacing: number): void {
    const s = f.snap;
    const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
    if (!(ringA > 0.001)) return;
    const bpb = s[SH.beatsPerBar] || 4;
    const fb = s[SH.beat] - Math.floor(s[SH.beat] / bpb) * bpb;
    const c = this.kindC;
    const P = Kind.Pulsar * 3;
    for (let i = 0; i < Math.min(256, s[SH.objectCount] | 0); i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (s[o + OF.kind] !== Kind.Pulsar) continue;
      const anchor = (s[o + OF.flags] & Flag.Anchor) !== 0;
      const kmax = anchor ? 9 : 4;
      const qx = s[o + OF.x];
      const qy = s[o + OF.y];
      // Wavefronts wrap with the field: each copy across the seam that reaches the view (one while closed).
      const copies = this.seamBegin(f, qx, qy, kmax * spacing + 2 / this.k);
      for (let ci = 0; ci < copies; ci++) {
        this.seamAt(ci);
        const cx = this.px(qx + this.seamOx);
        const cy = this.ln(qy + this.seamOy);
        for (let k = 1; k <= kmax; k++) {
          const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
          const I = (ringA * (anchor ? 0.16 : 0.1) * (k % bpb === 0 ? 1.5 : 1) * (1 + near * 1.6)) / (1 + k * 0.12);
          // Dotted (every other line), so a Beat Ring never reads as a Pulse.
          this.ring(cx, cy, k * spacing * this.k, 1, c[P] * I, c[P + 1] * I, c[P + 2] * I, PRIO_DECOR, 1e6 + i * 16 + k, true, -1, DECOR);
        }
      }
      this.seamEnd();
    }
  }

  private matter(f: VideoFrame, prog: CopperProgram, sig: FrameSignals, i: number, spacing: number, motion: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    if (kind < 0 || kind > 7) return;
    const id = s[o + OF.id];
    const cx = this.px(s[o + OF.x]);
    const cy = this.ln(s[o + OF.y]);
    const rad = s[o + OF.radius];
    const flags = s[o + OF.flags];
    const temp = Math.max(0, s[o + OF.temperature]);
    const rep = f.report;
    const vo = f.voices.get(id);
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharing = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    const dying = (flags & Flag.Dying) !== 0;
    let I = 0.5 + 0.35 * Math.min(1, temp) + amp * 0.8 + sig.flash(id) * 0.9;
    if (dying) I *= 0.45;
    if (muted) I *= 0.32;
    if (sharing && rad < 0.06 && sig.shareN > 1) I *= sharingLit(rankOf(sig.shareIds, sig.shareN, id), sig.shareN, sig.turn) ? 1.15 : 0.35;
    const step = muted ? 0 : harshStep(harsh);
    let cr = this.kindC[kind * 3],
      cg = this.kindC[kind * 3 + 1],
      cb = this.kindC[kind * 3 + 2];
    if (kind !== Kind.Visitor && kind !== Kind.Void && step >= 2) {
      if (step === 3) {
        cr = 1;
        cg = 0.96;
        cb = 0.9;
      } else {
        cr = this.accent[0];
        cg = this.accent[1];
        cb = this.accent[2];
      }
    }
    const prio = kind === Kind.Void ? PRIO_VOID : prog.prio[kind];
    const tag = i * 4;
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
        Ip = Math.min(1.2, Ip);
        const R = rad * K;
        let interf = -1;
        const si = sig.idIndex.get(s[o + OE.pulse.source]);
        if (si !== undefined && this.partner[si] >= 0) {
          const ps = SNAP_HEADER + si * OBJ_STRIDE;
          const pp = SNAP_HEADER + this.partner[si] * OBJ_STRIDE;
          const A = this.interfA;
          A[0] = s[ps + OF.x];
          A[1] = s[ps + OF.y];
          A[2] = s[pp + OF.x];
          A[3] = s[pp + OF.y];
          A[4] = spacing;
          interf = 1;
        }
        const t = !strikes ? 1 : kick ? 3.2 : 1.7;
        // Echo → ghost rings trailing inside.
        const ghosts = echo ? 2 : sig.echoes > 0 && strikes ? 1 : 0;
        // Across the seam too (an echo's origin is a mirror image outside the world: it doesn't wrap). A copy's spans
        // count against the line's 23 writes like any ring's.
        const copies = echo ? 1 : this.seamBegin(f, s[o + OF.x], s[o + OF.y], rad + 3 / K);
        for (let ci = 0; ci < copies; ci++) {
          if (!echo) this.seamAt(ci);
          const qx = cx + this.seamOx * K;
          const qy = cy - this.seamOy * K;
          this.ring(qx, qy, R, t, cr * Ip, cg * Ip, cb * Ip, prio, tag, !strikes, interf);
          if (snare && strikes) this.ring(qx, qy, R - 3, 1.2, cr * Ip * 0.8, cg * Ip * 0.8, cb * Ip * 0.8, prio - 0.01, tag + 1, false, interf);
          for (let k = 1; k <= ghosts; k++) {
            const gI = Ip * Math.pow(0.42, k);
            this.ring(qx, qy, R - 4 * k - 1, 1, cr * gI, cg * gI, cb * gI, PRIO_DECOR, tag + 2 + k * 0.1, true, interf, DECOR);
          }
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
        if (Is < 0.03) break;
        if (sp > 0.05) {
          const len = Math.min(0.06, 0.012 + sp * 0.03) * K;
          // Streak: screen-space direction (y down in lines).
          const ux = vx / sp;
          const uy = -vy / sp;
          this.seg(cx - ux * len, cy - uy * len, cx, cy, 0.4, cr * Is * 0.45, cg * Is * 0.45, cb * Is * 0.45, prio, tag);
        }
        this.disc(cx, cy, 1.3, cr * Is, cg * Is, cb * Is, 0, prio, tag + 1);
        break;
      }
      case Kind.Mass: {
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const R = Math.max(2.2, rad * K);
        const Im = I * (0.75 + glow * 0.6);
        // A shaded ball: a dim rim span and a hot core span on every line (four writes a line).
        this.disc(cx, cy, R, cr * Im * 0.55, cg * Im * 0.55, cb * Im * 0.55, 0.85, prio, tag);
        // Motes (= units held), orbiting.
        const spin = s[o + OE.mass.spin];
        for (let u = 0; u < units; u++) {
          const rg = u % 3;
          const orbit = Math.max(R * (1.5 + rg * 0.35), R + 4 + rg * 3);
          const speed = (0.9 + rg * 0.35) * (1 + Math.abs(spin) * 0.5) * (rg === 1 ? -1 : 1) * Math.max(0.05, motion);
          const a = f.wall * speed + u * Math.PI * 2 * 0.618 + id;
          const front = Math.sin(a) < 0;
          const mI = Im * (front ? 0.8 : 0.45);
          this.disc(cx + Math.cos(a) * orbit, cy + Math.sin(a) * orbit * (0.55 + rg * 0.15), 0.9, cr * mI, cg * mI, cb * mI, 0, prio - 0.05, tag + 2);
        }
        break;
      }
      case Kind.Stream: {
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        if (count < 2) break;
        const ht = Math.max(0.8, Math.min(4, s[o + OE.stream.width] * K * 0.5));
        let ax = this.px(s[SNAP_POINTS_BASE + first * 2]);
        let ay = this.ln(s[SNAP_POINTS_BASE + first * 2 + 1]);
        let arc = 0;
        const flow = f.wall * 2.2 * Math.max(0.05, motion);
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = this.px(s[pb]);
          const by = this.ln(s[pb + 1]);
          arc += Math.hypot(bx - ax, by - ay);
          const head = p / (count - 1);
          // Silky plasma: the colour shimmers along the flow (it moves because the Stream flows).
          const sh = 0.75 + 0.25 * progSine(prog, arc / 22 - flow);
          const Ii = I * (0.42 + 0.7 * head * head) * sh;
          this.seg(ax, ay, bx, by, ht, cr * Ii, cg * Ii, cb * Ii, prio, tag);
          ax = bx;
          ay = by;
        }
        const hI = Math.min(1.3, I * 1.15);
        this.disc(ax, ay, ht + 1.2, cr * hI, cg * hI, cb * hI, 0, prio, tag + 1);
        this.ePrio = prio;
        this.eTag = tag + 2;
        drawStreamEnergy(s, o, f.time, I, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        const Ic = I * (anchor ? 1.1 : 0.9) * (0.75 + 0.5 * breath);
        const R = (anchor ? 0.024 : 0.019) * K * (1 + 0.25 * breath);
        // A beacon: a white-hot core with arms across and down its lines, breathing on the beat.
        this.disc(cx, cy, R, cr * Ic, cg * Ic, cb * Ic, 0.7, prio, tag);
        const arm = R * (2.2 + 1.6 * breath);
        const aI = Ic * 0.5;
        this.span(Math.floor(cy), cx - arm, cx + arm, cr * aI, cg * aI, cb * aI, prio - 0.02, 0, tag + 2);
        for (let l = Math.floor(cy - arm); l <= Math.ceil(cy + arm); l++) if (Math.abs(l + 0.5 - cy) > R) this.span(l, cx - 0.6, cx + 0.6, cr * aI, cg * aI, cb * aI, prio - 0.02, 0, tag + 3);
        break;
      }
      case Kind.String: {
        const bx = this.px(s[o + OE.string.x2]);
        const by = this.ln(s[o + OE.string.y2]);
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const ph = s[o + OE.string.phase];
        const vib = Math.min(0.06, ampV) * Math.cos(ph) * K;
        const Is = I * (0.8 + Math.min(1, ampV * 30) * 0.5);
        const len = Math.hypot(bx - cx, by - cy);
        const nx = len > 1e-6 ? -(by - cy) / len : 0;
        const ny = len > 1e-6 ? (bx - cx) / len : 1;
        const SEG = 8;
        let px0 = cx,
          py0 = cy;
        for (let k = 1; k <= SEG; k++) {
          const u = k / SEG;
          const d = vib * Math.sin(Math.PI * u);
          const px1 = cx + (bx - cx) * u + nx * d;
          const py1 = cy + (by - cy) * u + ny * d;
          this.seg(px0, py0, px1, py1, 0.5, cr * Is, cg * Is, cb * Is, prio, tag);
          px0 = px1;
          py0 = py1;
        }
        const pI = Is * 1.1;
        this.disc(cx, cy, 1.8, cr * pI, cg * pI, cb * pI, 0, prio, tag + 1);
        this.disc(bx, by, 1.8, cr * pI, cg * pI, cb * pI, 0, prio, tag + 2);
        break;
      }
      case Kind.Void: {
        const core = Math.max(4, (s[o + OE.void.core] || rad) * K);
        const fill = Math.max(0, Math.min(1, s[o + OE.void.rim]));
        const Iv = (dying ? 0.5 : 1) * (0.45 + 0.55 * fill);
        // A true-black disc that cuts through everything, with an ultraviolet rim.
        this.ring(cx, cy, core + 1.2, 2, cr * Iv, cg * Iv, cb * Iv, PRIO_VOID - 0.1, tag + 1, false, -1);
        this.disc(cx, cy, core, 0, 0, 0, 0, PRIO_VOID, tag, BLACK);
        break;
      }
      case Kind.Visitor: {
        const t = f.wall + id * 1.7;
        const jx = (Math.sin(t * 2.3) * 0.6 + Math.sin(t * 7.9) * 0.3 * (Math.floor(t * 3) % 2)) * 3;
        const jy = (Math.cos(t * 1.7) * 0.6 + Math.sin(t * 11.3) * 0.3) * 3;
        const vx = cx + jx;
        const vy = cy + jy;
        const h = 0.026 * K;
        for (let l = Math.floor(vy - h); l <= Math.ceil(vy + h); l++) {
          const hw = h - Math.abs(l + 0.5 - vy);
          if (hw <= 0) continue;
          this.span(l, vx - hw, vx + hw, cr * I, cg * I, cb * I, prio, 0, tag);
          if (hw > 3) this.span(l, vx - hw + 2, vx + hw - 2, -cr * I * 0.6, -cg * I * 0.6, -cb * I * 0.6, prio, 0, tag + 1);
        }
        // The Saucer's beam while it scans (heard as the rising sweep, rule 1): a widening cone of spans.
        if (s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning) {
          const ti = sig.idIndex.get(s[o + OE.visitor.target]);
          if (ti !== undefined) {
            const to = SNAP_HEADER + ti * OBJ_STRIDE;
            const tx = this.px(s[to + OF.x]);
            const ty = this.ln(s[to + OF.y]);
            const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
            const l0 = Math.floor(Math.min(vy, ty));
            const l1 = Math.ceil(Math.max(vy, ty));
            const span = Math.max(1, l1 - l0);
            const rung = l1 - Math.round(sw * span);
            for (let l = l0; l <= l1; l++) {
              const u = (l - l0) / span;
              const down = ty >= vy ? u : 1 - u;
              const xc = vx + (tx - vx) * down;
              const hw = 1 + down * 10;
              const bI = I * (l === rung ? 0.9 : 0.35);
              this.span(l, xc - hw, xc + hw, cr * bI, cg * bI, cb * bI, prio - 0.03, 0, tag + 2);
            }
          }
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(s, o, i, I, amp, cr, cg, cb);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, i, I, amp, cr, cg, cb, spacing, sig);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The Swarm's silent boids (e4 flock size; e5 of them are real Sparks, drawn as Sparks): a one-line tick of mint per
   * boid, brighter while its hat cloud plays (rule 1: caused by a sound). Decoration: each tick is two writes on its
   * line, taken only from what's left once the sound, the bars and the Beat Rings have theirs, so a crowded line
   * simply loses some motes. They never bleed and never crowd out anything audible.
   */
  private swarmMotes(s: Float64Array, o: number, i: number, I: number, amp: number, cr: number, cg: number, cb: number): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0));
    if (silent <= 0) return;
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const t = this.moteClock;
    const p = this.vp;
    const Im = Math.min(1, I * 0.35 + amp * 0.6);
    for (let m = 0; m < silent; m++) {
      swarmMote(m, flock, x, y, t, p);
      const mx = this.px(p.x);
      const k = Im * (0.7 + 0.3 * (((m * 7) % 4) / 3));
      this.span(Math.floor(this.ln(p.y)), mx - 0.6, mx + 0.6, cr * k, cg * k, cb * k, PRIO_DECOR, DECOR, 2e6 + i * 128 + m);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells; ring r step s = bit 16r + s):
   * a short mint span per live cell where it sits on its ring, two lines tall, wider and brighter as the once-a-bar
   * sweep crosses it (when it ticks). Decoration like the Beat Rings they sit on: leftover writes only. No live cells:
   * nothing. No Pulsar: e3 is the Hive's own id (it is its own centre and sits still), so the cells ring the body.
   */
  private hiveCells(s: Float64Array, o: number, i: number, I: number, amp: number, cr: number, cg: number, cb: number, spacing: number, sig: FrameSignals): void {
    const ci = sig.idIndex.get(s[o + OE.visitor.target]);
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
        const on = st === cur;
        const k = on ? Math.min(1.2, I * 0.9 + amp * 0.5) : I * (0.55 - ring * 0.08);
        const hw = on ? 2.2 : 1.4;
        const mx = this.px(p.x);
        const l = Math.floor(this.ln(p.y) - 0.5);
        const tag = 3e6 + i * 64 + ring * 16 + st;
        this.span(l, mx - hw, mx + hw, cr * k, cg * k, cb * k, PRIO_DECOR, DECOR, tag);
        this.span(l + 1, mx - hw, mx + hw, cr * k, cg * k, cb * k, PRIO_DECOR, DECOR, tag);
      }
    }
  }

  /** Events whose sound has landed: collision streaks, the panic sweep and the Bang's shockwave. */
  private eventsLight(f: VideoFrame, sig: FrameSignals): void {
    for (let h = 0; h < SIGNAL_HITS; h++) {
      const age = f.wall - sig.hits[h * 4 + 3];
      if (!(age >= 0 && age < 0.35)) continue;
      const st = sig.hits[h * 4 + 2];
      const I = st * Math.exp(-age / 0.1);
      if (I < 0.03) continue;
      const x = this.px(sig.hits[h * 4]);
      const l = Math.floor(this.ln(sig.hits[h * 4 + 1]));
      // A short horizontal streak that widens along the line: a collision in raster terms.
      const w = 2 + age * 140;
      this.span(l, x - w, x + w, I, I * 0.96, I * 0.9, PRIO_EVENT, 0, -10 - h);
      this.span(l + 1, x - w * 0.6, x + w * 0.6, I * 0.5, I * 0.48, I * 0.45, PRIO_EVENT, 0, -10 - h);
    }
    // Annihilation: a band disturbance. The ring is traced line by line, and the lines at its top and bottom
    // tear sideways across a wider band, so it reads as a shock running through the raster (shape, not colour).
    // Level ramps and fades (Safe Light); a ring is an outline, never a filled area.
    for (let si = 0; si < sig.shock.count; si++) {
      const sk = sig.shock.list[si];
      const L = sk.level;
      if (L < 0.02) continue;
      const cx = this.px(sk.x);
      const cy = this.ln(sk.y);
      const R = sk.r * this.k;
      const tag = -60 - sk.slot * 4;
      this.ring(cx, cy, R, 2.2, L * 1.1, L * 1.05, L, PRIO_EVENT, tag, false, -1);
      const w = R * 1.5 + 4;
      for (let side = 0; side < 2; side++) {
        const dy = side === 0 ? -R : R;
        const l = Math.floor(cy + dy);
        const sh = Math.round((dy < 0 ? 1 : -1) * 6 * L);
        this.span(l, cx - w + sh, cx + w + sh, L * 0.7, L * 0.68, L * 0.62, PRIO_EVENT, 0, tag - 1);
        this.span(l + (dy < 0 ? -2 : 2), cx - w * 0.7 - sh, cx + w * 0.7 - sh, L * 0.35, L * 0.34, L * 0.31, PRIO_EVENT, 0, tag - 2);
      }
    }
    const a = this.accent;
    if (sig.panicAge >= 0 && sig.panicAge < 2) {
      const R = sig.panicAge * PANIC_SPEED * this.k;
      const fade = 1 - sig.panicAge / 2;
      this.ring(this.px(sig.panicX), this.ln(sig.panicY), R, 3, a[0] * fade, a[1] * fade, a[2] * fade, PRIO_EVENT, -40, false, -1);
    }
    if (sig.bangAge >= 0 && sig.bangAge < 1.8) {
      const fade = Math.pow(1 - sig.bangAge / 1.8, 2) * (f.safeLight ? 0.9 : 1.3);
      // Round the world's centre (Home), where the World throws matter from, at its world size (26 N1, rule 1). Off
      // screen, the part that reaches the view comes in from Home's direction. The line flash stays screen-wide.
      this.ring(this.px(this.ax + this.homeV.x), this.ln(this.ay + this.homeV.y), sig.bangAge * 1.45 * this.k, 4, fade, fade * 0.96, fade * 0.9, PRIO_EVENT, -41, false, -1);
    }
  }

  /** Touches: instant (rule 2). The line under the finger lights across the screen: Copper's touch guide. */
  private touches(f: VideoFrame): void {
    const t = f.touches;
    const cnt = Math.min(10, t.count);
    const a = this.accent;
    for (let k = 0; k < cnt; k++) {
      const o = 4 + k * 8;
      const x = this.px(t.data[o + 1]);
      const y = this.ln(t.data[o + 2]);
      const state = t.data[o + 4] | 0;
      // The charge is screen su (the Mass it would make, as the finger sees it).
      const charge = state === 2 ? Math.max(0, t.data[o + 6]) * COPPER_LINES : 0;
      const l = Math.floor(y);
      const tag = -100 - k * 4;
      // The guide: a faint full-width line (where a note would land: height is pitch) and a short tick.
      this.span(l, 0, this.width, a[0] * 0.16, a[1] * 0.16, a[2] * 0.16, PRIO_TOUCH - 0.2, 0, tag);
      for (let d = -10; d <= 10; d++) if (d !== 0) this.span(l + d, x - 0.6, x + 0.6, a[0] * 0.3, a[1] * 0.3, a[2] * 0.3, PRIO_TOUCH - 0.1, 0, tag + 1);
      this.disc(x, y, 2.6, a[0] * 1.1, a[1] * 1.1, a[2] * 1.1, 0, PRIO_TOUCH, tag + 2);
      if (charge > 3) this.ring(x, y, charge, 1.2, a[0] * 0.7, a[1] * 0.7, a[2] * 0.7, PRIO_TOUCH - 0.15, tag + 3, true, -1);
    }
  }

  // ───────────────────────── compose ─────────────────────────

  /** Colour at x before the budget decides anything (every span counts): is the line's start dark? */
  private colourAtLive(l: number, x: number, out: Float32Array): void {
    const n = this.spanN[l];
    const base = l * SPAN_CAP * SPAN_F;
    const sp = this.spans;
    let r = 0,
      g = 0,
      b = 0;
    for (let k = 0; k < n; k++) {
      const o = base + k * SPAN_F;
      if (x < sp[o] || x >= sp[o + 1]) continue;
      if (sp[o + 6] & BLACK) {
        out[0] = out[1] = out[2] = 0;
        return;
      }
      r += sp[o + 2];
      g += sp[o + 3];
      b += sp[o + 4];
    }
    const bb = l * BG_CAP;
    if (this.bgN[l] > 0) {
      r += this.bgC[bb * 3];
      g += this.bgC[bb * 3 + 1];
      b += this.bgC[bb * 3 + 2];
    }
    out[0] = r > 0 ? r : 0;
    out[1] = g > 0 ? g : 0;
    out[2] = b > 0 ? b : 0;
  }

  /** Per-frame settings for composeLine. */
  private cQ = 0;
  private cCollapse = false;
  private cWireMask = 0;
  private cOver = 0;
  private cDropped = 0;

  private compose(prog: CopperProgram, sig: FrameSignals): void {
    const L = this.lines;
    const crunch = this.crunch;
    this.cQ = crunch > 0.88 ? 4 : crunch > 0.7 ? 8 : 0;
    this.cCollapse = this.collapse > 0.5;
    this.cWireMask = this.wire.on ? prog.wireMask : 0;
    this.cOver = 0;
    this.cDropped = 0;
    // One line per call: a single long loop here would be optimised mid-call (OSR) every frame and
    // thrown away at its exit, so the per-line work lives in its own, normally optimised, method.
    let maxUsed = 0;
    for (let l = 0; l < L; l++) {
      const w = this.composeLine(l, prog, sig);
      if (w > maxUsed) maxUsed = w;
    }
    this.maxUsed = maxUsed;
    this.dropped = this.cDropped;
    this.overLines = this.cOver;
  }

  /** One line of the list: the budget, then the writes. Returns the writes used. */
  private composeLine(l: number, prog: CopperProgram, sig: FrameSignals): number {
    const kX = this.kX;
    const rgb = this.rgb;
    const qLevels = this.cQ;
    const collapse = this.cCollapse;
    const glitch = sig.glitch;
    const wireMask = this.cWireMask;
    const wireBits = this.wire.bits;
    const ramp = this.ramp, col = this.col, pos = this.pos, W = this.width, order = this.order;
    const bgC = this.bgC, bgX = this.bgX, bgNs = this.bgN, used = this.used, wantedA = this.wanted, spanN = this.spanN, spans = this.spans;
    const rnd = Math.round;
    {
      // The budget: 23 writes. The line's first write is free when it would be black (that's the
      // default), so a dark line has all 23 for what crosses it.
      const n = spanN[l];
      const sb = l * SPAN_CAP * SPAN_F;
      const sp = spans;
      for (let k = 0; k < n; k++) sp[sb + k * SPAN_F + 6] |= SKIP; // admitted spans get unmarked
      this.colourAtLive(l, 0.5, rgb);
      let budget = COPPER_WRITES - (rgb[0] + rgb[1] + rgb[2] > 0.002 ? 1 : 0);
      let kept = 0;
      kX[kept++] = 0;
      // Matter: whole spans, most important first (kind priority + loudness). A span that doesn't
      // fit never happens: on that line it falls back to the colour before it. When one write is
      // left over, the next span gets its start but not its restore, and its colour bleeds on to
      // the right: the Copper failure, at most once a line.
      let P = 0;
      let decor = 0;
      for (let k = 0; k < n; k++) {
        if (sp[sb + k * SPAN_F + 6] & DECOR) decor++;
        else order[P++] = k;
      }
      let wanted = 2 * P + 2 * decor + Math.max(0, bgNs[l] - 1);
      if (2 * P > budget) {
        this.cOver++;
        const ord = order;
        for (let i = 1; i < P; i++) {
          const v = ord[i];
          const pv = sp[sb + v * SPAN_F + 5];
          const xv = sp[sb + v * SPAN_F];
          let j = i - 1;
          while (j >= 0) {
            const pj = sp[sb + ord[j] * SPAN_F + 5];
            if (pj > pv || (pj === pv && sp[sb + ord[j] * SPAN_F] <= xv)) break;
            ord[j + 1] = ord[j];
            j--;
          }
          ord[j + 1] = v;
        }
      }
      for (let i = 0; i < P && budget > 0; i++) {
        const o = sb + order[i] * SPAN_F;
        if (budget >= 2) {
          sp[o + 6] &= ~SKIP;
          kX[kept++] = sp[o];
          kX[kept++] = sp[o + 1];
          budget -= 2;
        } else {
          // The bleed: its start, no restore.
          sp[o + 6] &= ~SKIP;
          sp[o + 1] = W + 1;
          kX[kept++] = sp[o];
          budget = 0;
        }
      }
      // The background's steps get what's left (they were already cut to the room the matter leaves).
      const bn = bgNs[l];
      const bb = l * BG_CAP;
      for (let k = 1; k < bn && budget > 0; k++) {
        kX[kept++] = bgX[bb + k];
        budget--;
      }
      // Decoration: whole spans from what's left after that.
      for (let k = 0; k < n && decor > 0 && budget >= 2; k++) {
        const o = sb + k * SPAN_F;
        if (!(sp[o + 6] & DECOR)) continue;
        sp[o + 6] &= ~SKIP;
        kX[kept++] = sp[o];
        kX[kept++] = sp[o + 1];
        budget -= 2;
      }
      wantedA[l] = Math.min(65535, wanted + 1);
      this.cDropped += Math.max(0, wanted + 1 - kept);
      // The admitted spans' edges, sorted, for one sweep along the line.
      const eX = this.eX;
      const eI = this.eI;
      let E = 0;
      for (let k = 0; k < n; k++) {
        const o = sb + k * SPAN_F;
        if (sp[o + 6] & SKIP) continue;
        eX[E] = sp[o];
        eI[E++] = k << 1;
        eX[E] = sp[o + 1];
        eI[E++] = (k << 1) | 1;
      }
      for (let a = 1; a < E; a++) {
        const vx = eX[a];
        const vi = eI[a];
        let b = a - 1;
        while (b >= 0 && eX[b] > vx) {
          eX[b + 1] = eX[b];
          eI[b + 1] = eI[b];
          b--;
        }
        eX[b + 1] = vx;
        eI[b + 1] = vi;
      }
      // Sort the kept writes by x.
      for (let a = 1; a < kept; a++) {
        const v = kX[a];
        let b = a - 1;
        while (b >= 0 && kX[b] > v) {
          kX[b + 1] = kX[b];
          b--;
        }
        kX[b + 1] = v;
      }
      // Run them: each write's colour is what the picture wants just after it.
      const mask =
        prog.mask[l & (CP_LINE_SLOTS - 1)] ^
        (glitch > 0.004 && hash01(l, sig.tick >> 3, 0x51) < glitch * 0.05 ? (hash01(l, sig.tick >> 3, 0x52) * 255) | 0 : 0) ^
        (wireMask && l < wireBits.length && wireBits[l] ? wireMask : 0);
      const ob = l * LIST_STRIDE;
      let w = 0;
      let pr = 0,
        pg = 0,
        pb = 0;
      let lastX = -1;
      let seg = 0;
      let ep = 0;
      let sr = 0,
        sg = 0,
        sbl = 0,
        blackN = 0;
      for (let k = 0; k < kept; k++) {
        const x = Math.max(0, Math.min(W, Math.round(kX[k])));
        // Each write's colour is what the picture wants just after it: the spans covering x + 0.5
        // (a running sum along the line) plus the background's step there; black inside a Void.
        const xe = x + 0.5;
        while (ep < E && eX[ep] <= xe) {
          const code = eI[ep++];
          const o = sb + (code >> 1) * SPAN_F;
          const sign = code & 1 ? -1 : 1;
          if (sp[o + 6] & BLACK) blackN += sign;
          else {
            sr += sign * sp[o + 2];
            sg += sign * sp[o + 3];
            sbl += sign * sp[o + 4];
          }
        }
        while (seg + 1 < bn && bgX[bb + seg + 1] <= xe) seg++;
        let cr = 0,
          cg = 0,
          cb = 0;
        if (blackN <= 0) {
          cr = sr + (bn > 0 ? bgC[(bb + seg) * 3] : 0);
          cg = sg + (bn > 0 ? bgC[(bb + seg) * 3 + 1] : 0);
          cb = sbl + (bn > 0 ? bgC[(bb + seg) * 3 + 2] : 0);
        }
        let r = cr > 1e-5 ? rnd(tone(cr) * 255) : 0;
        let g = cg > 1e-5 ? rnd(tone(cg) * 255) : 0;
        let b = cb > 1e-5 ? rnd(tone(cb) * 255) : 0;
        if (collapse && r + g + b > 0) {
          // Pressure 4: every colour falls onto four steps of the ramp by its brightness.
          const Lm = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const ri = (Lm > 150 ? 15 : Lm > 80 ? 10 : Lm > 30 ? 6 : 2) * 3;
          r = rnd(ramp[ri] * 255);
          g = rnd(ramp[ri + 1] * 255);
          b = rnd(ramp[ri + 2] * 255);
        }
        if (qLevels > 0) {
          const q = 255 / (qLevels - 1);
          r = rnd(rnd(r / q) * q);
          g = rnd(rnd(g / q) * q);
          b = rnd(rnd(b / q) * q);
        }
        if (mask && r + g + b > 0) {
          r ^= mask & 0xe0;
          g ^= (mask << 3) & 0xe0;
          b ^= (mask << 6) & 0xc0;
        }
        // A write that changes nothing costs nothing; a black start of line is the default.
        if (r === pr && g === pg && b === pb) continue;
        if (x === lastX && w > 0) w--; // two writes at one x: the later wins
        if (w >= COPPER_WRITES) break; // never more than 23, whatever the arithmetic above
        const t = (ob + w) * 4;
        col[t] = r;
        col[t + 1] = g;
        col[t + 2] = b;
        col[t + 3] = 255;
        pos[ob + w] = x;
        w++;
        lastX = x;
        pr = r;
        pg = g;
        pb = b;
      }
      pos[ob + COPPER_WRITES] = w;
      used[l] = w;
      return w;
    }
  }

  /**
   * The boot screen, in Copper's own terms: the list self-test. Line by line, as the beam counts down
   * the screen, each line runs all 23 writes as 23 stripes of the palette ramp; then it fades.
   * Dim on purpose (Safe Light follows anyway).
   */
  bootPattern(worldW: number, worldH: number, P: Palette, u: number): void {
    // The boot screen is the screen's own (worldW/H: the SCREEN's size): no camera; the next build starts it afresh.
    this.track.reset();
    this.ax = this.ay = 0;
    this.zoom = 1;
    this.k = COPPER_LINES;
    this.resize(worldW, worldH);
    this.colours(P);
    const L = this.lines;
    const W = this.width;
    const front = Math.min(1, u * 1.3) * L;
    const fade = u > 0.72 ? Math.max(0, (1 - u) / 0.28) : 1;
    let maxUsed = 0;
    for (let l = 0; l < L; l++) {
      const ob = l * LIST_STRIDE;
      if (l > front || fade <= 0) {
        this.pos[ob + COPPER_WRITES] = 0;
        this.used[l] = 0;
        continue;
      }
      // A test card of 23 colour bars (one per write), the beam's line brighter as it counts down.
      const near = Math.max(0, 1 - (front - l) / 6);
      const I = (0.32 + 0.4 * near) * fade;
      for (let k = 0; k < COPPER_WRITES; k++) {
        const h = (k / COPPER_WRITES) * 6;
        const x = 1 - Math.abs((h % 2) - 1);
        const sector = Math.floor(h);
        const r = sector === 0 || sector === 5 ? 1 : sector === 1 ? x : sector === 4 ? x : 0;
        const g = sector === 1 || sector === 2 ? 1 : sector === 0 ? x : sector === 3 ? x : 0;
        const b = sector === 3 || sector === 4 ? 1 : sector === 2 ? x : sector === 5 ? x : 0;
        const t = (ob + k) * 4;
        this.col[t] = Math.round(Math.min(1, (r * 0.8 + 0.2 * near) * I) * 255);
        this.col[t + 1] = Math.round(Math.min(1, (g * 0.8 + 0.2 * near) * I) * 255);
        this.col[t + 2] = Math.round(Math.min(1, (b * 0.8 + 0.2 * near) * I) * 255);
        this.col[t + 3] = 255;
        this.pos[ob + k] = Math.round((k * W) / COPPER_WRITES);
      }
      this.pos[ob + COPPER_WRITES] = COPPER_WRITES;
      this.used[l] = COPPER_WRITES;
      maxUsed = COPPER_WRITES;
    }
    this.maxUsed = maxUsed;
    this.overLines = 0;
  }

  /** The finished list as pixels (tests, previews): RGBA8, `width` × `lines`, top line first. */
  paint(out: Uint8Array): void {
    const W = this.width;
    for (let l = 0; l < this.lines; l++) {
      const ob = l * LIST_STRIDE;
      const cnt = this.pos[ob + COPPER_WRITES];
      let k = 0;
      let r = 0,
        g = 0,
        b = 0;
      for (let x = 0; x < W; x++) {
        while (k < cnt && this.pos[ob + k] <= x) {
          const t = (ob + k) * 4;
          r = this.col[t];
          g = this.col[t + 1];
          b = this.col[t + 2];
          k++;
        }
        const o = (l * W + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
  }
}
