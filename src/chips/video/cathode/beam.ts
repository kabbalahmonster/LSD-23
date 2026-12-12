/**
 * Cathode's beam (17 §Cathode): the world turned into a display list, one electron beam tracing lines on phosphor,
 * with nothing filled in.
 *
 * Its 23: SCREEN-LENGTHS OF BEAM PER FRAME. Every frame (1/60 s) the beam can travel 23 times the screen's long side.
 * Lines cost their length; moving with the beam off costs a third of the distance. A scene that needs more than the
 * budget can't be drawn in one frame, so the beam carries on next frame where it stopped: the refresh rate falls, each
 * line is struck less often, and between strikes the phosphor fades. Scarcity is the light itself weakening, dimming
 * and flickering. (The finger's cross is always drawn first: rule 2.) A short scene lets the beam linger, so its lines
 * burn brighter; a long one makes it race, so they're dimmer ("faster lines are dimmer").
 *
 * How Cathode shows the sound (17 table):
 *   pitch → a wave drawn on the line   loudness → beam intensity   harshness → the line turns jagged
 *   kick → the whole picture jumps     over budget → refresh falls, the image dims and flickers
 * Plus the return path (04): flashes burn hot, echoes leave ghost rings, clipping misconverges the edges (output
 * shader), Pressure 3 sharers take the beam in turns, Pressure 4 makes every curve chunky, silence lets the phosphor
 * fade to black. Scope mode (a register in the vector ROM) lets the stereo sound steer the beam itself.
 *
 * Output: `emit`, the segments actually struck this frame (screen su, after deflection), for the GPU or the CPU reference.
 *
 * The camera (26, N1): the beam works in ANCHORED world su (chip-camera.ts: the view plus the camera's summed
 * steps), so sparks, shock rings and the panic sweep stay where they happened while the camera moves; the deflection
 * amplifiers turn that into screen su (minus the anchor, times the zoom). Zoom changes how long the strokes are, never
 * the beam's width (that's the tube's). The budget is still screen-lengths: the view's long side. Things that belong
 * to the screen, not the world (the finger's cross, the scope trace, the kick's jump), keep their screen size. The Bang
 * is the world's: it centres on Home (world 0, 0), where the World throws matter from, at its world size. Beat Rings and
 * Pulses near the field's seam are struck again across it (each copy clipped to its own cell); a copy costs beam
 * like any ring.
 * Pure TypeScript (no GL, no DOM). Allocation-free in steady state.
 */
import { VState, Visitor } from '../../../visitors/types';
import { SH, OF, OE, Evt, RH, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { cameraPan } from '../../../core/camera';
import { HDR } from '../../../memory/map';
import type { VideoFrame } from '../types';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { harshStep, sharingIds, sharingTurn, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';
import { WorldRead, hash01, pitchOctaves } from '../world-read';
import { VectorRom, SH_, glyphOf, SCOPE_WORLD_DIM } from './rom';
import { ShockRings } from '../shock';
import { AnchoredFrame, CameraTrack } from '../chip-camera';
import { homeInView, seamCell, seamImages } from '../view-anchor';

/** Cathode's 23: screen-lengths of beam per 1/60 s. */
export const BEAM_SCREENS = 23;
/** Moving with the beam blanked costs this much of the distance. */
export const BLANK_COST = 1 / 3;
/** Phosphor channels. */
export const CH = { a: 0, b: 1, mint: 2 } as const;

const PS = 7; // path: ax, ay, bx, by, I, ch, flags
const ES = 8; // emit: ax, ay, bx, by, I, ch, dwell, _
const F_BLANK = 1;
const F_START = 2;
const MAX_PATH = 24576;
const PARTICLE_CAP = 160;
const PART = 7; // x, y, vx, vy, birth, life, ch

export interface BeamStats {
  /** Beam the whole picture needs, in screen-lengths per 1/60 s. */
  needed: number;
  /** Beam actually travelled this frame (screen-lengths per 1/60 s, ≤ 23). */
  drawn: number;
  /** Fraction of the picture struck this frame (1 = all of it: full refresh). */
  refresh: number;
  /** Brightness factor from how long the beam can linger. */
  dwell: number;
  /** Segments struck. */
  segments: number;
  scopePoints: number;
}

export class CathodeBeam {
  /** Stream energies (27): shapes traced by the beam, in su (energy-shapes.ts). Fire and Lightning on the hot channel. */
  private eCh = 0;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I) => {
      if (!(I > 0.02)) return;
      this.move(x0, y0);
      this.draw(x1, y1, I, this.eCh);
    },
    dot: (x, y, r, I) => {
      if (I > 0.02) this.circle(x, y, Math.max(0.002, r), I, this.eCh);
    },
    ring: (x, y, r, I) => {
      if (I > 0.02) this.circle(x, y, r, I, this.eCh);
    },
    tone: (e) => {
      this.eCh = e === 1 || e === 2 ? CH.b : CH.a;
    },
  };

  readonly world = new WorldRead();
  readonly rom = new VectorRom();
  /** Annihilation shock rings (22 §Collisions): a bright beam circle with a crown of ticks. */
  readonly shock = new ShockRings();
  /** The camera from frame to frame, and the frame moved by its anchor. */
  readonly track = new CameraTrack();
  private readonly anchored = new AnchoredFrame();
  /** The anchor (the view's centre in anchored su) and the zoom this frame. */
  ax = 0;
  ay = 0;
  zoom = 1;
  /** The world's centre (Home) in anchored su this frame: where the Bang lands (26 N1, rule 1). */
  homeX = 0;
  homeY = 0;
  private readonly homeV = { x: 0, y: 0 };
  /** Ring copies across the field's seam (view-anchor.ts): offsets (su), the copy being struck, its cell's half-size. */
  private readonly seam = new Float64Array(18);
  private readonly seamHalf: [number, number] = [0, 0];
  private seamOx = 0;
  private seamOy = 0;
  private clipHx = 0;
  private clipHy = 0;
  private path = new Float32Array(MAX_PATH * PS);
  np = 0;
  private cost = new Float32Array(MAX_PATH);
  private fixedN = 0;
  emit = new Float32Array(MAX_PATH * ES);
  ne = 0;
  private cursor = 0;
  private penX = 0;
  private penY = 0;
  private penSet = false;
  private startNext = true;
  readonly stats: BeamStats = { needed: 0, drawn: 0, refresh: 1, dwell: 1, segments: 0, scopePoints: 0 };
  /** Screen-lengths (su): the world's long side. */
  Lscr = 16 / 9;
  private halfW = 8 / 9;
  private halfH = 0.5;
  /** Deflection this frame: the kick's jump, the supply's wobble (su). */
  jumpX = 0;
  jumpY = 0;
  /** Line width multiplier (Crunch defocus) and glow multiplier. */
  widthMul = 1;
  bloomMul = 1;
  /** Edge misconvergence from clipping, 0..1. */
  split = 0;
  /** Phosphor decay time constant (s), and the hold multiplier on decay. */
  tau = 0.1;
  decayMul = 1;
  particleScale = 1;
  /** Points in the scope trace at this quality. */
  scopePts = 900;
  /** Vertices per full circle at most (quality). */
  maxCircle = 128;
  private pxPerSu = 720;
  private chunky = false;
  private parts = new Float32Array(PARTICLE_CAP * PART);
  private partCursor = 0;
  private wall = 0;
  private time = 0;
  private shareIds = new Float64Array(48);
  private partner = new Int32Array(256);
  private lastTouchIds = new Float64Array(16).fill(-1);
  private lastTouchCount = 0;
  private glitch = 0;
  private stage = 0;
  private staged = false;
  private duo = false;
  private sinkBound = (type: number, x: number, y: number, st: number, _id: number, kind: number) => this.onEvent(type, x, y, st, kind);
  // Scope scratch.
  private vAmp = new Float32Array(16);
  private vFreq = new Float32Array(16);
  private vStep = new Uint8Array(16);
  private vGl = new Float32Array(16);
  private vGr = new Float32Array(16);
  private vPh = new Float32Array(16);
  private scopeT = NaN;
  /** The Swarm's motes churn on their own clock, which stops in Hold (motion 0) and slows for reduced motion. */
  private moteClock = 0;
  private readonly vp = { x: 0, y: 0 };
  private readonly vq = { x: 0, y: 0 };
  /** Tests: when set, what each kind was drawn with ("kind:what"). */
  tags: Set<string> | null = null;
  private curKind = -1;
  private tag(what: string): void {
    if (this.tags) this.tags.add(`${this.curKind}:${what}`);
  }

  // ───────────────────────── the path ─────────────────────────

  /** Move with the beam off. */
  move(x: number, y: number): void {
    if (this.penSet && (x !== this.penX || y !== this.penY)) this.seg(this.penX, this.penY, x, y, 0, 0, F_BLANK);
    this.penX = x;
    this.penY = y;
    this.penSet = true;
    this.startNext = true;
  }

  /** Draw to (x, y) with the beam on. */
  draw(x: number, y: number, I: number, ch: number): void {
    if (!this.penSet) {
      this.move(x, y);
      return;
    }
    this.seg(this.penX, this.penY, x, y, I, ch, this.startNext ? F_START : 0);
    this.startNext = false;
    this.penX = x;
    this.penY = y;
  }

  private seg(ax: number, ay: number, bx: number, by: number, I: number, ch: number, flags: number): void {
    if (this.np >= MAX_PATH) return;
    const o = this.np * PS;
    const p = this.path;
    p[o] = ax;
    p[o + 1] = ay;
    p[o + 2] = bx;
    p[o + 3] = by;
    p[o + 4] = I;
    p[o + 5] = ch;
    p[o + 6] = flags;
    const len = Math.hypot(bx - ax, by - ay);
    this.cost[this.np] = flags & F_BLANK ? len * BLANK_COST : len;
    this.np++;
  }

  /** Vertices for a circle of radius R (su): enough to look round at this resolution, fewer when Pressure 4 makes it chunky. */
  private verts(R: number): number {
    if (this.chunky) return 6;
    return Math.max(10, Math.min(this.maxCircle, Math.ceil((Math.PI * 2 * R * this.pxPerSu) / 7)));
  }

  /**
   * A closed curve: radius R plus `wave` cycles of a waveform round it (pitch → the wave on the line), its shape from
   * the harshness step (sine, rounded square, saw, jagged). style 1 = dashed, 2 = dotted. `mod` scales per vertex.
   */
  circle(cx: number, cy: number, R: number, I: number, ch: number, style = 0, cycles = 0, amp = 0, step = 0, phase = 0, mod?: (x: number, y: number) => number, warp?: (a: number) => number): void {
    if (!(R > 0.0005) || I < 0.02) return;
    if (this.tags) this.tag(style === 2 ? 'dots' : style === 1 ? 'dashed' : warp ? 'warped' : 'circle');
    const hw = this.Lscr;
    const vx = cx - this.ax;
    const vy = cy - this.ay;
    if (vx + R < -hw || vx - R > hw || vy + R < -hw || vy - R > hw) return;
    let N = this.verts(R + amp);
    if (cycles > 0 && !this.chunky) N = Math.min(this.maxCircle * 2, Math.max(N, cycles * (step >= 2 ? 6 : 10)));
    if (style === 2) {
      // Dotted: a short tick at each of N points, the beam blanked between them.
      const n = Math.max(12, Math.min(96, Math.round(R * 110)));
      const d = 0.0018;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const x = cx + Math.cos(a) * R;
        const y = cy + Math.sin(a) * R;
        if (x - this.ax < -this.halfW || x - this.ax > this.halfW || y - this.ay < -this.halfH || y - this.ay > this.halfH) continue;
        if (this.clipHx > 0 && (Math.abs(x - cx) > this.clipHx || Math.abs(y - cy) > this.clipHy)) continue;
        this.move(x - Math.sin(a) * d, y + Math.cos(a) * d);
        this.draw(x + Math.sin(a) * d, y - Math.cos(a) * d, I, ch);
      }
      return;
    }
    // The beam can't leave the tube: arcs off the screen aren't traced, the beam jumps (blanked) to where it comes back.
    const ex = this.halfW + 0.02;
    const ey = this.halfH + 0.02;
    let px = 0;
    let py = 0;
    let pin = false;
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * Math.PI * 2;
      let r = R;
      if (amp > 0 && cycles > 0) r += amp * waveform(a * cycles + phase, step, k);
      if (warp) r += warp(a);
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      // A copy across the field's seam keeps to its own cell, where it's the nearest copy (26 N1): blanked outside it.
      const inside = x - this.ax > -ex && x - this.ax < ex && y - this.ay > -ey && y - this.ay < ey && (this.clipHx === 0 || (Math.abs(x - cx) <= this.clipHx && Math.abs(y - cy) <= this.clipHy));
      if (k === 0 && inside) this.move(x, y);
      if (k > 0 && (inside || pin)) {
        if (!pin) this.move(px, py);
        if (style === 1 && k % 2 === 1) this.move(x, y);
        else this.draw(x, y, mod ? I * mod(x - this.seamOx, y - this.seamOy) : I, ch);
      }
      px = x;
      py = y;
      pin = inside;
    }
  }

  /**
   * Ring copies across the field's seam (26 N1: wavefronts wrap with the field): list the copies of a ring at
   * anchored (x, y) reaching `reach` su that show in the view. One, at (0, 0) and unclipped, while the field is closed.
   */
  private seamBegin(f: VideoFrame, x: number, y: number, reach: number): number {
    seamCell(f.screen, this.seamHalf);
    return seamImages(x - this.ax, y - this.ay, reach, f.screen, this.seam);
  }
  /** Strike copy `i` next: its offset, and its cell as the clip (none while closed). */
  private seamAt(i: number): void {
    this.seamOx = this.seam[2 * i];
    this.seamOy = this.seam[2 * i + 1];
    this.clipHx = this.seamHalf[0];
    this.clipHy = this.seamHalf[1];
  }
  private seamEnd(): void {
    this.seamOx = this.seamOy = this.clipHx = this.clipHy = 0;
  }

  /** A shape from the vector ROM, centred, scaled (su per unit) and rotated. */
  shape(s: number, cx: number, cy: number, scale: number, rot: number, I: number, ch: number): void {
    if (this.tags) this.tag(`shape${s}`);
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    this.rom.shape(s, (x, y, down) => {
      const X = cx + (x * c - y * sn) * scale;
      const Y = cy + (x * sn + y * c) * scale;
      if (down) this.draw(X, Y, I, ch);
      else this.move(X, Y);
    });
  }

  /** Text in the vector ROM's stroke font, from its left edge, cap height h (su). */
  text(str: string, x: number, y: number, h: number, I: number, ch: number, upTo = Infinity): number {
    const sc = h / 1.44;
    const adv = h * 0.86;
    let drawn = 0;
    for (let i = 0; i < str.length && drawn < upTo; i++) {
      const g = glyphOf(str[i]);
      if (g >= 0) this.shape(g, x + i * adv + adv * 0.4, y, sc, 0, I, ch);
      drawn++;
    }
    return drawn;
  }

  // ───────────────────────── particles (short strokes, costing beam) ─────────────────────────

  private burst(x: number, y: number, n: number, speed: number, ch: number, life: number): void {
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
      d[o + 6] = ch;
    }
  }

  private onEvent(type: number, x: number, y: number, st: number, kind: number): void {
    const ch = this.chOf(kind, false);
    switch (type) {
      case Evt.flash:
        this.burst(x, y, 2 + 4 * st, 0.3 + 0.3 * st, ch, 0.35);
        break;
      case Evt.collision:
        this.burst(x, y, 4 + 6 * st, 0.5, CH.b, 0.3);
        break;
      case Evt.fuse:
      case Evt.split:
        this.burst(x, y, 8, 0.4, ch, 0.45);
        break;
      case Evt.edgeHit:
        this.burst(x, y, 3 + 3 * st, 0.35, ch, 0.3);
        break;
      case Evt.bang:
        // From the world's centre (Home), where the World throws matter from (26 N1).
        this.burst(this.homeX, this.homeY, 40, 1.3, CH.b, 0.9);
        break;
      default:
        break;
    }
  }

  /** Which phosphor: duo puts time (Pulses, Pulsars) on the second colour; otherwise only hot light does. Visitors are mint. */
  private chOf(kind: number, hot: boolean): number {
    if (kind === Kind.Visitor) return CH.mint;
    if (this.duo) return kind === Kind.Pulse || kind === Kind.Pulsar ? CH.b : CH.a;
    return hot ? CH.b : CH.a;
  }

  // ───────────────────────── one frame ─────────────────────────

  build(f: VideoFrame): void {
    const tr = this.track.update(f.screen);
    f = this.anchored.of(f, tr);
    this.ax = tr.ax;
    this.ay = tr.ay;
    this.zoom = tr.zoom;
    homeInView(f.screen, this.homeV);
    this.homeX = this.homeV.x + this.ax;
    this.homeY = this.homeV.y + this.ay;
    const Wd = this.world;
    Wd.update(f, this.sinkBound);
    this.shock.update(f.fired, f.wall, f.reducedMotion);
    this.rom.read(f.memory);
    this.duo = this.rom.phosphor === 4;
    this.wall = f.wall;
    this.time = Number.isFinite(f.time) ? f.time : f.wall;
    this.Lscr = Math.max(f.screen.worldW, f.screen.worldH);
    this.halfW = f.screen.worldW / 2;
    this.halfH = f.screen.worldH / 2;
    this.pxPerSu = Math.max(64, f.screen.pxPerSu);
    this.np = 0;
    this.curKind = -1;
    this.penSet = false;
    this.chunky = Wd.collapse > 0.5;
    const s = f.snap;
    const rep = f.report;
    const n = Wd.n;
    const rm = f.reducedMotion;
    const motion = (rm ? 0.25 : 1) * Wd.motionMul;
    this.moteClock = (this.moteClock + Math.max(0, f.dt) * motion) % 3600;
    const mem = f.memory;
    this.glitch = mem ? Math.min(1, (mem[HDR.videoGlitch] ?? 0) / 255) : 0;
    this.stage = Math.max(0, Math.min(5, Math.max(f.hasWorld ? s[SH.corruptionStage] | 0 : 0, mem ? (mem[HDR.corruptionStage] ?? 0) % 6 : 0)));
    this.staged = f.hasWorld && s[SH.stagedUntil] > 0 && (Number.isNaN(f.sample) || s[SH.stagedUntil] > f.sample);
    // The phosphor holds light as long as the sound rings (07 Background).
    this.tau = 0.03 + Wd.tau * 0.5;
    this.decayMul = Wd.decayMul;
    this.split = Wd.clip;
    const c = Math.max(0, Math.min(1, f.crunch));
    // Crunch high: the beam defocuses and blooms.
    this.widthMul = (1 + 1.6 * c * c) * this.rom.focus;
    this.bloomMul = 1 + 1.2 * c * c;

    // Fixed: the fingers first (never late), and the breathing point before anyone has touched.
    this.touches(f);
    const started = Wd.started;
    if (!started) {
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      this.circle(this.ax, this.ay, (0.004 + 0.002 * br) / this.zoom, 0.35 + 0.65 * br, CH.a);
    }
    this.fixedN = this.np;
    const scopeMode = this.rom.scope;

    // The world is always drawn (rule 1, D57); the scope trace only ever overlays it.
    {
      // Beat Rings: dotted, the ring of the beat about to land a little brighter.
      const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
      const spacing = snapSpacing(s);
      if (ringA > 0.001 && started) {
        const bpb = s[SH.beatsPerBar] || 4;
        const fb = s[SH.beat] - Math.floor(s[SH.beat] / bpb) * bpb;
        for (let i = 0; i < n; i++) {
          const o = SNAP_HEADER + i * OBJ_STRIDE;
          if (s[o + OF.kind] !== Kind.Pulsar) continue;
          const anchor = (s[o + OF.flags] & Flag.Anchor) !== 0;
          const kmax = anchor ? 8 : 3;
          // Wavefronts wrap with the field: each copy across the seam that reaches the view (one while closed).
          const qx = s[o + OF.x];
          const qy = s[o + OF.y];
          const copies = this.seamBegin(f, qx, qy, kmax * spacing + 0.01);
          for (let ci = 0; ci < copies; ci++) {
            this.seamAt(ci);
            for (let k = 1; k <= kmax; k++) {
              const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
              const I = (ringA * (anchor ? 0.5 : 0.35) * (k % bpb === 0 ? 1.4 : 1) * (1 + near * 1.4)) / (1 + k * 0.1);
              this.circle(qx + this.seamOx, qy + this.seamOy, k * spacing, I, this.chOf(Kind.Pulsar, false), 2);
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
      this.curKind = -1;
      // Stream energies (27): Acid pools and drops, Lightning arcs.
      drawEnergyFx(s, f.sampleRate, 0.9, f.reducedMotion, this.eSink);

      const pAge = Wd.panicAge;
      if (pAge >= 0 && pAge < 2) {
        const fade = 1 - pAge / 2;
        this.circle(Wd.panicX, Wd.panicY, pAge * PANIC_SPEED, 1.3 * fade, CH.b);
        this.circle(Wd.panicX, Wd.panicY, pAge * PANIC_SPEED * 0.96, 0.7 * fade, CH.a);
      }
      // The Bang: rays out of the centre and a shock ring (a bloom, not a white-out).
      const bAge = Wd.bangAge;
      if (bAge >= 0 && bAge < 1.6) {
        const fade = Math.pow(1 - bAge / 1.6, 2) * (f.safeLight ? 1 : 1.4);
        // Round the world's centre (Home), where the World throws matter from, at its world size (26 N1, rule 1). Off
        // screen, the part that reaches the view comes in from Home's direction.
        const R = bAge * 1.45;
        const bx = this.homeX;
        const by = this.homeY;
        this.circle(bx, by, R, 1.2 * fade, CH.b);
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2 + 0.13;
          this.move(bx + Math.cos(a) * R * 0.35, by + Math.sin(a) * R * 0.35);
          this.draw(bx + Math.cos(a) * R * 0.8, by + Math.sin(a) * R * 0.8, 0.8 * fade, CH.a);
        }
      }
      // Annihilation: the beam strikes a bright circle that races out, crowned with radial ticks (by shape, not
      // colour), and a fainter echo inside it. Ramped and faded (Safe Light), never filled.
      for (let si = 0; si < this.shock.count; si++) {
        const sk = this.shock.list[si];
        const I = 1.5 * sk.level;
        this.circle(sk.x, sk.y, sk.r, I, CH.b);
        if (sk.r > 0.025) this.circle(sk.x, sk.y, sk.r * 0.72, I * 0.45, CH.a);
        const t0 = sk.r * 1.06;
        const t1 = sk.r * 1.06 + 0.012 + 0.03 * (1 - sk.p);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2 + sk.slot * 0.4;
          this.move(sk.x + Math.cos(a) * t0, sk.y + Math.sin(a) * t0);
          this.draw(sk.x + Math.cos(a) * t1, sk.y + Math.sin(a) * t1, I * 0.8, CH.b);
        }
      }
      if (f.firstTouch.active) {
        const age = f.firstTouch.age;
        this.circle(f.firstTouch.x, f.firstTouch.y, 0.02 + age * 0.55, Math.exp(-age * 1.1) * 1.4, CH.a);
      }
      this.particles(motion);
    }
    if (scopeMode === 2) {
      // SCOPE: the sound's trace leads; the world stays faintly drawn behind it, never hidden (rule 1, D57).
      for (let i = this.fixedN; i < this.np; i++) this.path[i * PS + 4] *= SCOPE_WORLD_DIM;
    }
    if (scopeMode > 0) this.scope(f, scopeMode === 1 ? 0.55 : 1);
    this.applyBudget(f, motion);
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
    const Wd = this.world;
    const vo = f.voices.get(id);
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharing = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    const dying = (flags & Flag.Dying) !== 0;
    const flash = Wd.flashLevel(id);
    // Pressure 3: small sharers take the beam in turns (slowed for Safe Light); the others aren't drawn this turn.
    if (sharing && rad < 0.06 && shareN > 1 && !sharingLit(rankOf(this.shareIds, shareN, id), shareN, turn)) return;
    // Loudness → beam intensity.
    let I = 0.5 + 0.35 * Math.min(1, temp) + amp * 0.9 + flash * 0.9;
    if (dying) I *= 0.45;
    if (muted) I *= 0.3;
    const step = muted ? 0 : harshStep(harsh);
    const hot = flash > 0.5 || step === 3;
    const ch = this.chOf(kind, hot);
    // Pitch → the wave drawn on the line: more cycles for higher notes; louder → taller.
    const oct = pitchOctaves(pitch);
    const voiced = amp > 0.03 && pitch > 20;
    const ph = this.time * 2.1 + id;
    this.curKind = kind;

    switch (kind) {
      case Kind.Pulse: {
        const strength = Math.max(0, s[o + OE.pulse.strength]);
        const rk = s[o + OE.pulse.ringKind] | 0;
        const strikes = (flags & Flag.Strikes) !== 0;
        const echo = (flags & Flag.Echo) !== 0;
        const kick = rk === 1 || rk === 3;
        const snare = rk === 2 || rk === 3;
        let Ip = Math.pow(strength, 1.4) * (strikes ? 1.1 : 0.45) * (echo ? 0.6 : 1) * (dying ? 0.4 : 1) * (muted ? 0.3 : 1);
        if (Ip < 0.03 || rad <= 0) break;
        Ip = Math.min(1.3, Ip);
        const src = s[o + OE.pulse.source];
        const si = Wd.idIndex.get(src);
        let mod: ((x: number, y: number) => number) | undefined;
        if (si !== undefined && this.partner[si] >= 0) {
          const ps = SNAP_HEADER + si * OBJ_STRIDE;
          const pp = SNAP_HEADER + this.partner[si] * OBJ_STRIDE;
          const ax = s[ps + OF.x], ay = s[ps + OF.y], bx = s[pp + OF.x], by = s[pp + OF.y];
          mod = (px, py) => 0.1 + 0.9 * interferenceFactor(px, py, ax, ay, bx, by, spacing);
        }
        const pch = this.chOf(Kind.Pulse, false);
        const echoes = rep ? Math.min(2, rep[RH.echoCount]) : 0;
        const ghosts = echo ? 2 : echoes > 0 && strikes ? 1 : 0;
        // Across the seam too (an echo's origin is a mirror image outside the world: it doesn't wrap). Each copy
        // costs beam like any ring.
        const copies = echo ? 1 : this.seamBegin(f, x, y, rad + 0.01);
        for (let ci = 0; ci < copies; ci++) {
          if (!echo) this.seamAt(ci);
          const cx = x + this.seamOx;
          const cy = y + this.seamOy;
          this.circle(cx, cy, rad, Ip, pch, strikes ? 0 : 1, 0, 0, 0, 0, mod);
          // A kick ring is struck twice: brighter, and twice the beam.
          if (kick && strikes) this.circle(cx, cy, rad + 0.0015, Ip * 0.85, pch, 0, 0, 0, 0, 0, mod);
          if (snare && strikes) this.circle(cx, cy, rad - 0.012, Ip * 0.8, pch, 0, 0, 0, 0, 0, mod);
          for (let k = 1; k <= ghosts; k++) this.circle(cx, cy, rad - 0.018 * k, Ip * Math.pow(0.42, k), pch, 1, 0, 0, 0, 0, mod);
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
        const len = Math.min(0.11, 0.025 + sp * 0.1);
        const ux = sp > 1e-4 ? vx / sp : 1;
        const uy = sp > 1e-4 ? vy / sp : 0;
        this.move(x - ux * len, y - uy * len);
        this.draw(x, y, Is, ch);
        this.tag('streak');
        if (audible) {
          const d = 0.006;
          this.move(x - d, y - d);
          this.draw(x + d, y + d, Is, this.chOf(kind, true));
          this.move(x - d, y + d);
          this.draw(x + d, y - d, Is, this.chOf(kind, true));
        }
        break;
      }
      case Kind.Mass: {
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const R = Math.max(rad, 0.008);
        const Im = I * (0.8 + glow * 0.5);
        const cycles = voiced ? Math.round(3 + 3 * oct) : 0;
        const wa = voiced ? R * (0.035 + 0.11 * amp) : 0;
        this.circle(x, y, R, Im, ch, 0, cycles, wa, step, ph);
        // The hot core: a second, smaller ring.
        if (R > 0.02) this.circle(x, y, R * 0.45, Im * 0.55, ch, 0, cycles > 0 ? Math.max(2, cycles >> 1) : 0, wa * 0.4, step, -ph);
        const spin = s[o + OE.mass.spin];
        for (let u = 0; u < units; u++) {
          const ring = u % 3;
          const orbit = Math.max(R * (1.5 + ring * 0.35), R + 0.02 + ring * 0.015);
          const speed = (0.9 + ring * 0.35) * (1 + Math.abs(spin) * 0.5) * (ring === 1 ? -1 : 1) * Math.max(0.05, motion);
          const a = f.wall * speed + u * Math.PI * 2 * 0.618 + id;
          const front = Math.sin(a) < 0;
          this.shape(SH_.diamond, x + Math.cos(a) * orbit, y + Math.sin(a) * orbit * (0.55 + ring * 0.15), 0.0045, 0, Im * (front ? 0.8 : 0.45), ch);
        }
        break;
      }
      case Kind.Stream: {
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        if (count < 2) break;
        const k = 12 + 12 * oct;
        const wa = voiced ? 0.003 + 0.01 * amp : 0.0015;
        let ax = s[SNAP_POINTS_BASE + first * 2];
        let ay = s[SNAP_POINTS_BASE + first * 2 + 1];
        let arc = 0;
        let lastUx = 1;
        let lastUy = 0;
        this.move(ax, ay);
        this.tag('flow');
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = s[pb];
          const by = s[pb + 1];
          const seg = Math.hypot(bx - ax, by - ay);
          const ux = seg > 1e-6 ? (bx - ax) / seg : lastUx;
          const uy = seg > 1e-6 ? (by - ay) / seg : lastUy;
          const sub = Math.max(1, Math.min(8, Math.ceil(seg / 0.012)));
          for (let q = 1; q <= sub; q++) {
            const u = q / sub;
            arc += seg / sub;
            const head = (p - 1 + u) / (count - 1);
            const off = wa * waveform(arc * k * Math.PI * 2 - this.time * 6 * Math.max(0.05, motion), step, p * 8 + q);
            this.draw(ax + (bx - ax) * u - uy * off, ay + (by - ay) * u + ux * off, I * (0.45 + 0.65 * head * head), ch);
          }
          ax = bx;
          ay = by;
          lastUx = ux;
          lastUy = uy;
        }
        this.shape(SH_.chevron, ax, ay, 0.012, Math.atan2(lastUy, lastUx), Math.min(1.3, I * 1.1), ch);
        drawStreamEnergy(s, o, f.time, I, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const bph = beat - Math.floor(beat);
        const breath = Math.exp(-bph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        const Ic = I * (anchor ? 1.1 : 0.9) * (0.75 + 0.5 * breath);
        this.shape(SH_.star, x, y, 0.02 * (1 + 0.4 * breath), 0, Ic, this.chOf(kind, breath > 0.6));
        if (anchor) this.circle(x, y, 0.034 + 0.006 * breath, Ic * 0.5, ch, 1);
        break;
      }
      case Kind.String: {
        const x2 = s[o + OE.string.x2];
        const y2 = s[o + OE.string.y2];
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const sph = s[o + OE.string.phase];
        const vib = Math.min(0.06, ampV) * Math.cos(sph);
        const Is = I * (0.85 + Math.min(1, ampV * 30) * 0.5);
        const len = Math.hypot(x2 - x, y2 - y);
        const nx = len > 1e-6 ? -(y2 - y) / len : 0;
        const ny = len > 1e-6 ? (x2 - x) / len : 1;
        // Its line is its actual wave: the fundamental from the physics, the voice's harmonic on top.
        const hk = 2 + Math.round(4 * oct);
        const ha = voiced ? 0.004 + 0.012 * amp : 0;
        const N = Math.max(12, Math.min(72, Math.ceil(len * 60) + hk * 4));
        this.move(x, y);
        this.tag('wave');
        for (let k = 1; k <= N; k++) {
          const u = k / N;
          const w = vib * Math.sin(Math.PI * u) + ha * Math.sin(Math.PI * u) * waveform(hk * Math.PI * u + this.time * 9, step, k);
          this.draw(x + (x2 - x) * u + nx * w, y + (y2 - y) * u + ny * w, Is, ch);
        }
        this.shape(SH_.pin, x, y, 0.005, 0, Is * 1.1, ch);
        this.shape(SH_.pin, x2, y2, 0.005, 0, Is * 1.1, ch);
        break;
      }
      case Kind.Void: {
        const core = Math.max(0.02, s[o + OE.void.core] || rad);
        const fill = Math.max(0, Math.min(1, s[o + OE.void.rim]));
        const pages = 6;
        const lit = Math.round(fill * pages);
        const Iv = dying ? 0.5 : 1;
        const tw = f.wall * 0.7 * Math.max(0.1, motion);
        // The warped rim (nothing is drawn inside: the black disc is simply where the beam never goes).
        this.circle(x, y, core, 0.7 * Iv, ch, 0, 0, 0, 0, 0, undefined, (a) => core * 0.1 * Math.sin(6 * a + tw));
        // Rim memory: six pages, filled clockwise from the top, struck again (brighter) when full.
        for (let pg = 0; pg < lit; pg++) {
          const a0 = Math.PI / 2 - (pg / pages) * Math.PI * 2;
          const a1 = Math.PI / 2 - ((pg + 0.86) / pages) * Math.PI * 2;
          for (let k = 0; k <= 6; k++) {
            const a = a0 + ((a1 - a0) * k) / 6;
            const r = core * 1.12;
            if (k === 0) this.move(x + Math.cos(a) * r, y + Math.sin(a) * r);
            else this.draw(x + Math.cos(a) * r, y + Math.sin(a) * r, 1.1 * Iv, ch);
          }
        }
        this.tag('pull');
        // The pull: short strokes falling inward round it, turning slowly.
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2 + tw * 0.5;
          this.move(x + Math.cos(a) * core * 2, y + Math.sin(a) * core * 2);
          this.draw(x + Math.cos(a + 0.2) * core * 1.45, y + Math.sin(a + 0.2) * core * 1.45, 0.28 * Iv, ch);
        }
        break;
      }
      case Kind.Visitor: {
        const tv = f.wall + id * 1.7;
        const jx = (Math.sin(tv * 2.3) * 0.6 + Math.sin(tv * 7.9) * 0.3 * (Math.floor(tv * 3) % 2)) * 0.02 * Math.max(0.2, motion);
        const jy = (Math.cos(tv * 1.7) * 0.6 + Math.sin(tv * 11.3) * 0.3) * 0.02 * Math.max(0.2, motion);
        const vx = x + jx;
        const vy = y + jy;
        this.shape(SH_.saucer, vx, vy, 0.032, Math.sin(tv * 1.3) * 0.15, I, CH.mint);
        const mp = s[o + OE.visitor.type] === 1 ? Wd.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (mp !== undefined) {
          const po = SNAP_HEADER + mp * OBJ_STRIDE;
          const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
          const cur = Math.floor((bars - Math.floor(bars)) * 16);
          for (let stp = 0; stp < 16; stp++) {
            if (!((s[o + OF.e4] >> stp) & 1)) continue;
            const ma = Math.PI / 2 - (stp / 16) * Math.PI * 2;
            const mx = s[po + OF.x] + Math.cos(ma) * 0.09;
            const my = s[po + OF.y] + Math.sin(ma) * 0.09;
            const placed = (s[o + OF.e5] >> stp) & 1;
            const L = cur === stp ? 1.2 : 0.55;
            if (placed) this.shape(SH_.cross, mx, my, 0.008, Math.PI / 4, L, CH.mint);
            else this.circle(mx, my, cur === stp ? 0.007 : 0.005, L, CH.mint);
          }
        }
        const bp = s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning ? Wd.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (bp !== undefined) {
          const to = SNAP_HEADER + bp * OBJ_STRIDE;
          const bx = s[to + OF.x];
          const by = s[to + OF.y];
          const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
          const len = Math.hypot(bx - vx, by - vy);
          const nx = len > 1e-6 ? -(by - vy) / len : 0;
          const ny = len > 1e-6 ? (bx - vx) / len : 1;
          const wide = 0.05;
          this.move(bx - nx * wide, by - ny * wide);
          this.draw(vx, vy, 0.7, CH.mint);
          this.draw(bx + nx * wide, by + ny * wide, 0.7, CH.mint);
          const u = 1 - sw;
          const rx = vx + (bx - vx) * u;
          const ry = vy + (by - vy) * u;
          this.move(rx - nx * wide * u, ry - ny * wide * u);
          this.draw(rx + nx * wide * u, ry + ny * wide * u, 1.1, CH.mint);
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(s, o, I, amp);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, I, amp, spacing);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The Swarm's silent boids (e4 flock size; e5 of them are real Sparks, drawn as Sparks): short mint strokes, each
   * one the last moment of its boid's path, brighter while the hat cloud plays (rule 1: caused by a sound). They are
   * on the display list like everything else, so they cost beam (a few hundredths of a screen-length for the whole
   * flock, plus the blank moves between them): a busy screen with a flock refreshes a little slower. They thin with
   * the particle budget.
   */
  private swarmMotes(s: Float64Array, o: number, I: number, amp: number): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.floor(Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0)) * this.particleScale);
    if (silent <= 0) return;
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const t = this.moteClock;
    const p = this.vp;
    const q = this.vq;
    const Im = Math.min(1.2, I * 0.4 + amp * 0.6);
    this.tag('mote');
    for (let i = 0; i < silent; i++) {
      swarmMote(i, flock, x, y, t, p);
      swarmMote(i, flock, x, y, t - 0.035, q);
      let dx = p.x - q.x;
      let dy = p.y - q.y;
      const len = Math.hypot(dx, dy);
      // Never longer than 6 thousandths of a su, never shorter than 2 (a still flock in Hold shows as dots).
      const L = Math.max(0.002, Math.min(0.006, len));
      if (len > 1e-6) {
        dx = (dx / len) * L;
        dy = (dy / len) * L;
      } else {
        dx = L;
        dy = 0;
      }
      this.move(p.x - dx, p.y - dy);
      this.draw(p.x, p.y, Im * (0.75 + 0.25 * ((i * 7) % 4) / 3), CH.mint);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells; ring r step s = bit 16r + s):
   * a short mint stroke across the ring per live cell, longer and brighter as the once-a-bar sweep crosses it (when
   * it ticks). Strokes, not circles, so 48 cells cost little beam. No live cells: nothing. No Pulsar: e3 is the
   * Hive's own id (it is its own centre and sits still), so the cells ring the body.
   */
  private hiveCells(s: Float64Array, o: number, I: number, amp: number, spacing: number): void {
    const ci = this.world.idIndex.get(s[o + OE.visitor.target]);
    const cells = s[o + OF.e4];
    if (ci === undefined || !(cells > 0)) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const cur = Math.floor((bars - Math.floor(bars)) * 16) % 16;
    const p = this.vp;
    this.tag('cell');
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        hiveCellPos(cx, cy, spacing, ring, st, p);
        const on = st === cur;
        // Radial: across the ring, so it reads as a mark on it, not a piece of it.
        const ux = p.x - cx;
        const uy = p.y - cy;
        const r = Math.hypot(ux, uy) || 1;
        const h = on ? 0.009 : 0.005;
        this.move(p.x - (ux / r) * h, p.y - (uy / r) * h);
        this.draw(p.x + (ux / r) * h, p.y + (uy / r) * h, on ? Math.min(1.4, I * 0.9 + amp * 0.5) : I * (0.6 - ring * 0.08), CH.mint);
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
      const m = Math.max(0.1, motion);
      const k = (1 - Math.exp(-2.4 * age)) / 2.4;
      const x = d[o] + d[o + 2] * k * m;
      const y = d[o + 1] + d[o + 3] * k * m;
      const v = Math.exp(-2.4 * age) * 0.03 * m;
      this.move(x - d[o + 2] * v, y - d[o + 3] * v);
      this.draw(x, y, 0.9 * Math.pow(1 - age / life, 1.3), d[o + 6]);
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
      // The finger's cross is finger-sized on the screen; the charge (screen su) is the Mass it would make.
      this.shape(SH_.cross, x, y, 0.03 / this.zoom, 0, 1.2, CH.b);
      if (charge > 0.01) this.circle(x, y, charge / this.zoom, 0.8, CH.b, 1);
      let isNew = true;
      for (let j = 0; j < this.lastTouchCount; j++) if (this.lastTouchIds[j] === id) isNew = false;
      if (isNew) this.burst(x, y, 6, 0.3, CH.b, 0.35);
    }
    for (let k = 0; k < cnt; k++) this.lastTouchIds[k] = t.data[4 + k * 8];
    this.lastTouchCount = cnt;
  }

  /**
   * Scope mode (17, 15 "Any + Cathode"): the stereo sound steers the beam. Left minus right across, left plus right
   * up (a vectorscope: mono stands upright, width spreads it), traced over exactly the audio this frame covers, so the
   * figure moves at the sound's own time. The signal is rebuilt from the Chip Report: each voice's pitch, loudness,
   * harshness (the waveform's shape) and pan (its object's place); unpitched voices scribble noise.
   */
  private scope(f: VideoFrame, gain: number): void {
    this.stats.scopePoints = 0;
    const rep = f.report;
    if (!rep || !Number.isFinite(f.time)) {
      this.scopeT = NaN;
      return;
    }
    const s = f.snap;
    const Wd = this.world;
    const vc = Math.min(REPORT_MAX_VOICES, rep[RH.voiceCount] | 0);
    // The eight loudest voices (more is a scribble).
    let nv = 0;
    for (let v = 0; v < vc; v++) {
      const b = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
      const a = Math.max(0, Math.min(1, rep[b + VF.amp]));
      if (a < 0.01) continue;
      let slot = nv;
      if (nv >= 8) {
        let mi = 0;
        for (let q = 1; q < 8; q++) if (this.vAmp[q] < this.vAmp[mi]) mi = q;
        if (this.vAmp[mi] >= a) continue;
        slot = mi;
      } else nv++;
      const id = rep[b + VF.id];
      const oi = Wd.idIndex.get(id);
      const px = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x] : 0;
      // Where the voice sits in the stereo image, as the audio hears it from the camera (core/camera.ts).
      const pan = cameraPan(px - this.ax, f.screen.worldW, f.screen.worldW * this.zoom, f.screen.worldH * this.zoom, this.zoom);
      const g = ((pan + 1) * Math.PI) / 4;
      this.vAmp[slot] = a;
      this.vFreq[slot] = rep[b + VF.pitch] > 20 ? rep[b + VF.pitch] : 0;
      this.vStep[slot] = harshStep(Math.min(1, rep[b + VF.harsh]));
      this.vGl[slot] = Math.cos(g);
      this.vGr[slot] = Math.sin(g);
      this.vPh[slot] = hash01(id | 0, 3) * Math.PI * 2;
    }
    if (nv === 0) return;
    const t1 = f.time;
    const t0 = Number.isFinite(this.scopeT) && t1 > this.scopeT && t1 - this.scopeT < 0.1 ? this.scopeT : t1 - Math.min(0.05, Math.max(f.dt, 1 / 120));
    this.scopeT = t1;
    const N = this.scopePts;
    const sc = 0.34;
    const I = (0.45 + 0.5 * Wd.energy) * gain;
    for (let j = 0; j < N; j++) {
      const t = t0 + ((t1 - t0) * j) / (N - 1);
      let L = 0;
      let R = 0;
      for (let v = 0; v < nv; v++) {
        const fq = this.vFreq[v];
        const w = fq > 0 ? waveform(Math.PI * 2 * ((fq * t) % 1) + this.vPh[v], this.vStep[v], j) : 0.45 * noise(t * 3100 + this.vPh[v] * 10);
        L += this.vAmp[v] * this.vGl[v] * w;
        R += this.vAmp[v] * this.vGr[v] * w;
      }
      // The trace is the screen's, not the world's: round the screen's centre, screen-sized.
      const X = this.ax + (sc * Math.tanh(1.1 * (L - R) * Math.SQRT1_2)) / this.zoom;
      const Y = this.ay + (sc * Math.tanh(1.1 * (L + R) * Math.SQRT1_2)) / this.zoom;
      if (j === 0) this.move(X, Y);
      else this.draw(X, Y, I, CH.a);
    }
    this.stats.scopePoints = N;
  }

  // ───────────────────────── the budget ─────────────────────────

  /** Spend this frame's beam: everything if it fits, else the next 23 screen-lengths of the picture from where it stopped. */
  private applyBudget(f: VideoFrame, motion: number): void {
    const Wd = this.world;
    const frame = Math.max(0.25, Math.min(2, f.dt * 60));
    const L = this.Lscr;
    let fixed = 0;
    for (let i = 0; i < this.fixedN; i++) fixed += this.cost[i];
    let world = 0;
    for (let i = this.fixedN; i < this.np; i++) world += this.cost[i];
    fixed /= L;
    world /= L;
    const budget = BEAM_SCREENS * frame;
    const bw = Math.max(0, budget - fixed);
    const need = fixed + world;
    const drawn = Math.min(need, budget);
    const st = this.stats;
    st.needed = need / frame;
    st.drawn = drawn / frame;
    st.refresh = world > 1e-9 ? Math.min(1, bw / world) : 1;
    // A short picture lets the beam linger (brighter); a long one makes it race (dimmer).
    st.dwell = Math.max(0.7, Math.min(1.5, Math.pow(10 / Math.max(2, st.drawn), 0.35)));

    // Deflection: the kick jumps the whole picture; at high Crunch the supply sags with the load and the bass.
    const kEnv = Wd.kickEnv(0.07);
    const kAge = Wd.kickAge;
    this.jumpY = kEnv > 0.005 ? 0.016 * kEnv * Math.cos(kAge * 38) * motion : 0;
    this.jumpX = kEnv > 0.005 ? 0.004 * kEnv * Math.sin(kAge * 53) * motion : 0;
    const c = Math.max(0, Math.min(1, f.crunch));
    const sag = c > 0.4 ? Math.pow((c - 0.4) / 0.6, 2) * (0.002 + 0.01 * Wd.bassEnergy + 0.006 * Math.min(1, st.drawn / BEAM_SCREENS)) * Math.max(0.2, motion) : 0;
    const bits = 10 - Math.round(4 * Math.max(0, (c - 0.35) / 0.65));
    const q = c > 0.35 ? (L * this.zoom) / (1 << bits) : 0;
    const glitchP = this.glitch * 0.04 + (this.stage >= 4 ? 0.004 : 0) + (this.stage >= 5 && this.staged ? 0.03 : 0);
    const bucket = Math.floor(f.wall / 0.3);
    const gain = st.dwell * frame;

    this.ne = 0;
    const out = (i: number, u0: number, u1: number) => {
      const p = this.path;
      const o = i * PS;
      if (p[o + 6] & F_BLANK) return;
      const ax = p[o] + (p[o + 2] - p[o]) * u0;
      const ay = p[o + 1] + (p[o + 3] - p[o + 1]) * u0;
      const bx = p[o] + (p[o + 2] - p[o]) * u1;
      const by = p[o + 1] + (p[o + 3] - p[o + 1]) * u1;
      const e = this.ne * ES;
      if (this.ne >= MAX_PATH) return;
      const E = this.emit;
      E[e] = this.deflect(ax, ay, 0, sag, q, glitchP, i * 2, bucket);
      E[e + 1] = this.deflect(ax, ay, 1, sag, q, glitchP, i * 2, bucket);
      E[e + 2] = this.deflect(bx, by, 0, sag, q, glitchP, i * 2 + 1, bucket);
      E[e + 3] = this.deflect(bx, by, 1, sag, q, glitchP, i * 2 + 1, bucket);
      E[e + 4] = p[o + 4] * gain;
      E[e + 5] = p[o + 5];
      E[e + 6] = u0 === 0 && p[o + 6] & F_START ? 1 : 0;
      E[e + 7] = 0;
      this.ne++;
    };
    for (let i = 0; i < this.fixedN; i++) out(i, 0, 1);
    if (world <= bw + 1e-9) {
      for (let i = this.fixedN; i < this.np; i++) out(i, 0, 1);
      this.cursor = 0;
    } else if (bw > 0) {
      // Rolling refresh: pick up where the beam stopped last frame.
      const total = world * L;
      let pos = ((this.cursor % world) + world) % world;
      let acc = 0;
      let idx = this.fixedN;
      while (idx < this.np && acc + this.cost[idx] <= pos * L) acc += this.cost[idx++];
      if (idx >= this.np) idx = this.fixedN;
      let off = Math.max(0, pos * L - acc);
      let remaining = bw * L;
      for (let guard = 0; remaining > 1e-9 && guard < (this.np - this.fixedN) * 2 + 2; guard++) {
        const cst = this.cost[idx];
        const avail = cst - off;
        const take = Math.min(avail, remaining);
        if (cst > 1e-12 && take > 0) out(idx, off / cst, (off + take) / cst);
        remaining -= take;
        off += take;
        if (off >= cst - 1e-12) {
          idx++;
          off = 0;
          if (idx >= this.np) idx = this.fixedN;
        }
      }
      this.cursor = (pos + bw) % world;
      void total;
    }
    st.segments = this.ne;
  }

  /**
   * One coordinate after the deflection amplifiers, in screen su: the camera (anchored su → screen), the jump, the sag,
   * the DAC's steps and (damaged) its high bits. Everything after the camera is the tube's, so it's screen-sized.
   */
  private deflect(x: number, y: number, axis: number, sag: number, q: number, glitchP: number, k: number, bucket: number): number {
    const z = this.zoom;
    const sx = (x - this.ax) * z;
    const sy = (y - this.ay) * z;
    let v = axis === 0 ? sx + this.jumpX + (sag > 0 ? sag * Math.sin(sy * 11 + this.time * 7.3) : 0) : sy + this.jumpY + (sag > 0 ? sag * 0.5 * Math.sin(sx * 9 + this.time * 5.1) : 0);
    if (q > 0) v = Math.round(v / q) * q;
    if (glitchP > 0) {
      const h = hash01(k * 2 + axis, bucket);
      if (h < glitchP) v += (hash01(k, bucket + 9) < 0.5 ? 1 : -1) * this.Lscr * z * (h < glitchP * 0.5 ? 0.5 : 0.25);
    }
    return v;
  }

  /** The boot screen as a display list: a dot, a line, a box, then the self-test in the stroke font. */
  boot(f: VideoFrame, u: number, lines: readonly string[]): void {
    // The boot screen is the screen's own: no camera. The first real frame starts the camera afresh.
    this.track.reset();
    this.ax = this.ay = 0;
    this.zoom = 1;
    this.rom.read(f.memory);
    this.np = 0;
    this.penSet = false;
    this.wall = f.wall;
    this.Lscr = Math.max(f.screen.worldW, f.screen.worldH);
    this.pxPerSu = Math.max(64, f.screen.pxPerSu);
    this.tau = 0.12;
    this.decayMul = 1;
    this.split = 0;
    this.widthMul = this.rom.focus;
    this.bloomMul = 1;
    this.fixedN = 0;
    // The tube warms: the beam comes up dim and gets brighter (that's the heater, not decoration).
    const warm = Math.min(1, u * 1.6);
    const I = 0.25 + 0.85 * warm;
    const a = Math.min(1, u * 4);
    const hw = 0.42 * Math.min(1, a * 1.3);
    const hh = 0.3 * Math.max(0, Math.min(1, (a - 0.5) * 2));
    if (hh <= 0.001) {
      this.move(-hw, 0);
      this.draw(hw, 0, I, CH.a);
    } else {
      this.move(-hw, -hh);
      this.draw(hw, -hh, I * 0.6, CH.a);
      this.draw(hw, hh, I * 0.6, CH.a);
      this.draw(-hw, hh, I * 0.6, CH.a);
      this.draw(-hw, -hh, I * 0.6, CH.a);
    }
    let reveal = Math.floor(Math.max(0, u * 1.6 - 0.25) * 80);
    const h = 0.032;
    for (let li = 0; li < lines.length && reveal > 0; li++) {
      const l = lines[li];
      const shown = this.text(l, -0.36, 0.2 - li * h * 1.6, h, I * (li === lines.length - 1 ? 1.2 : 0.9), li === lines.length - 1 ? CH.b : CH.a, reveal);
      reveal -= Math.max(1, shown);
    }
    this.applyBudget({ ...f, crunch: 0, dt: f.dt }, 1);
  }
}

/**
 * The waveform drawn on a line, by harshness step: 0 a sine, 1 a rounded square, 2 a saw, 3 a jagged saw.
 * `k` seeds the jag (it holds still for a given vertex).
 */
export function waveform(ph: number, step: number, k: number): number {
  const s = Math.sin(ph);
  if (step <= 0) return s;
  if (step === 1) return Math.tanh(2.6 * s) / Math.tanh(2.6);
  const u = ph / (Math.PI * 2);
  const saw = 2 * (u - Math.floor(u)) - 1;
  if (step === 2) return saw;
  return Math.max(-1, Math.min(1, saw * 0.7 + (hash01(k, 7) - 0.5) * 0.9));
}

/** Smooth value noise in −1..1 (unpitched voices in scope mode). */
function noise(t: number): number {
  const i = Math.floor(t);
  const fr = t - i;
  const a = hash01(i, 11) * 2 - 1;
  const b = hash01(i + 1, 11) * 2 - 1;
  return a + (b - a) * fr * fr * (3 - 2 * fr);
}
