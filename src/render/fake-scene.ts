/**
 * A scripted world for renderer labs, screenshots and tests (no audio, no Sim needed).
 * Everything is a closed-form function of the sample time, so any moment can be rendered exactly
 * (deterministic screenshots), and the same script writes:
 *   - world snapshots (protocol layout) at the Sim's time,
 *   - a Chip Report (voices, kicks, bass energy, clipping),
 *   - the event stream (pulsar fires, strikes, Deferred Flashes, collisions, the Bang).
 *
 * Scene: an anchor Pulsar with Beat Rings, Masses parked on its rings (struck on beats 2 and 3),
 * a heavy Mass with two orbiting moons, a second Pulsar on eighths, a Stream, a vibrating String,
 * a Void, a Visitor, collision Sparks, periodic kicks, and (optionally) a Crunch and Bang every 8 bars.
 */
import { SH, OF, OE, RH, VF, Evt, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, EVT_SLOT, EF, SNAP_FX_BASE, FX, FX_ARCS } from '../core/protocol';
import { Kind, Flag, Role } from '../core/types';
import { lightSpeed, ringSpacing } from '../core/units';
import { FIELD_TILES, HOME_S, ZOOM_MIN, ZOOM_MAX, wrap, writeCamera, type CameraState } from '../core/camera';

/**
 * Scripted cameras (26 N1) for labs and tests: the field is open (3 × 3 home screens) and the scene stays on the home
 * screen in the middle of it.
 *  - 'pan':  fast pans (up to about 3.5 screens a second), round and round the field, across the seams.
 *  - 'zoom': zoom breathing between 1/3× and 3× every 4 s (log-sine), drifting slowly.
 *  - 'home': every 2 s, a 1.5 s flight out (to a corner, zoomed out to 1/3×) and the 0.5 s Home ease back.
 *  - 'tour': all three in turn, 4 s each.
 *  - 'still': the field open, the camera parked at Home (the closed field's picture, but open).
 */
export type FakeCamera = '' | 'still' | 'pan' | 'zoom' | 'home' | 'tour';

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export interface FakeSceneOptions {
  /** Lab: a Saucer scanning a Mass (beam sweep = bar phase) and a Surveyor with E(5,16) markers on a Pulsar. */
  visitorShow?: boolean;
  bpm: number;
  beatsPerBar: number;
  sampleRate: number;
  worldW: number;
  worldH: number;
  crunch: number;
  elasticity: number;
  viscosity: number;
  /** Crunch on bar 7 and a Bang on the downbeat of bar 8, every 8 bars. */
  autoBang: boolean;
  /** Extra drifting Masses (to push past 23 injectors). */
  crowd: number;
  /** Stress: a strobing full-screen flash scene for Safe Light (beats of white Pulses at 8 Hz). */
  strobe: boolean;
  /** Show only matter of this Kind (−1 = all): the colour-independence contact sheet. */
  solo: number;
  /** Bitmask of Kinds whose matter carries Flag.Muted (kind-group mutes). */
  mutedKinds: number;
  /** 0 running, 1 Hold (world frozen from `holdAt`), 2 full stop. */
  hold: number;
  /** Interference law on, with both Pulsars at the Whole rate. */
  interference: boolean;
  /** Report this Pressure stage (1..4). 3 = the crowd time-shares; 4 = Crush (clipping too). */
  pressure: number;
  /** SH.video: the installed video chip. */
  video: number;
  /** A Threshold pair is set (SH.thresholdA/B = 1, 2); the chips come from the Style slots in memory. */
  thresholdPair: boolean;
  /** SH.threshold 0..1. A negative value sweeps 0 → 1 → 0 over 16 bars. */
  threshold: number;
  /** SH.corruptionStage 0..5. */
  corruptionStage: number;
  /** Déjà vu every N bars (on the downbeat; 0 = never). */
  dejaVuEvery: number;
  /**
   * A Lightning storm (27, Safe Light's worst case for Stream energies): this many Lightning Streams snapping a
   * new jagged segment on every 16th, each struck on the grid, with the World's limit of arcs (3 per grid step,
   * chains of up to 3 hops) jumping to the Masses. 0 = none.
   */
  lightning: number;
  /** The scene's own Stream's energy (27: 0 Plasma, 1 Fire, 2 Lightning, 3 Acid), for the energy contact sheets. */
  streamEnergy: number;
  /** An annihilation (a collision with b = 1, its hit and crack) every N beats, off the beat (0 = never). */
  annihilateEvery: number;
  /** A scripted camera over an open field (26 N1; '' = the field closed, today's world). See FakeCamera. */
  camera: FakeCamera;
}

export const FAKE_DEFAULTS: FakeSceneOptions = {
  bpm: 124,
  beatsPerBar: 4,
  sampleRate: 48000,
  worldW: 16 / 9,
  worldH: 1,
  crunch: 0.3,
  elasticity: 0.5,
  viscosity: 0.3,
  autoBang: true,
  crowd: 0,
  strobe: false,
  solo: -1,
  mutedKinds: 0,
  hold: 0,
  interference: false,
  pressure: 0,
  video: 0,
  thresholdPair: false,
  threshold: 0,
  corruptionStage: 0,
  dejaVuEvery: 0,
  lightning: 0,
  streamEnergy: 0,
  annihilateEvery: 0,
  camera: '',
};

type Emit = (type: number, time: number, x: number, y: number, strength: number, id: number, role: number, kind: number, a: number, b: number) => void;

const ID = { P1: 1, P2: 2, M0: 10, M1: 11, M2: 12, M3: 13, M4: 14, STREAM: 20, STRING: 30, VOID: 40, VISITOR: 50, BOLT: 60 };
/** Lightning storm (27): segments a Stream keeps (its trail fades in a beat: 4 grid steps), arcs per grid step, arc life (s). */
const BOLT_SEGS = 4;
const BOLT_ARCS = 3;
const BOLT_ARC_S = 0.15;
const bh = (a: number, b: number): number => {
  let x = (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 15;
  return (Math.imul(x, 0x2c1b3c6d) >>> 0) / 4294967296;
};

export class FakeScene {
  o: FakeSceneOptions;
  private seq = 0;
  /** Manually scheduled Bangs (sample times of their downbeats). */
  readonly bangs: number[] = [];
  /** Taps: Pulses fired from a touch (sample time, x, y). */
  readonly taps: Array<{ t: number; x: number; y: number; id: number }> = [];
  private tapId = 0;
  /** Sample time the world froze at (Hold). */
  holdAt = 0;
  /** Panic sweeps (sample times). */
  readonly panics: number[] = [];
  /** Fake Crashes (13, stage 5): [start, end) in sample times. The snapshot carries SH.stagedUntil while one holds. */
  readonly crashes: Array<{ start: number; end: number }> = [];
  constructor(opts: Partial<FakeSceneOptions> = {}) {
    this.o = { ...FAKE_DEFAULTS, ...opts };
  }

  get spb(): number {
    return (this.o.sampleRate * 60) / this.o.bpm;
  }
  get spBar(): number {
    return this.spb * this.o.beatsPerBar;
  }
  private get speed(): number {
    return lightSpeed(this.o.bpm, this.o.beatsPerBar);
  }

  /** Landscape layout coordinates → world (portrait swaps the axes). */
  private P(u: number, v: number, out: number[]): number[] {
    if (this.o.worldH > this.o.worldW) {
      out[0] = -v;
      out[1] = u;
    } else {
      out[0] = u;
      out[1] = v;
    }
    return out;
  }

  /** Schedule a Crunch now and a Bang on the next-but-one downbeat (manual, lab button). */
  bangSoon(now: number): number {
    const tb = (Math.floor(now / this.spBar) + 2) * this.spBar;
    this.bangs.push(tb);
    if (this.bangs.length > 8) this.bangs.shift();
    return tb;
  }

  /** Hold (1) or full stop (2) from time t; 0 resumes. */
  setHold(state: number, t: number): void {
    if (state > 0 && this.o.hold === 0) this.holdAt = t;
    this.o.hold = state;
  }

  /** A Panic sweep at time t: matter fades as the wipe passes, and (in the lab) returns 4 s later. */
  panic(t: number): void {
    this.panics.push(t);
    if (this.panics.length > 4) this.panics.shift();
  }

  /**
   * Stage a Fake Crash as the Corruption engine does: from the next downbeat after `now`, for 1 or 2 bars. Returns
   * its start. Only the picture's cue (SH.stagedUntil): the fake world keeps moving under it.
   */
  crashSoon(now: number, bars = 2): number {
    const start = (Math.floor(now / this.spBar) + 1) * this.spBar;
    this.crashes.push({ start, end: start + Math.max(1, Math.min(2, Math.round(bars))) * this.spBar });
    if (this.crashes.length > 4) this.crashes.shift();
    return start;
  }

  /** End of the Fake Crash holding at t (0 = none). */
  stagedUntilAt(t: number): number {
    for (const c of this.crashes) if (t >= c.start && t < c.end) return c.end;
    return 0;
  }

  /** A tap: a striking Pulse from (x, y) at time t. */
  tap(t: number, x: number, y: number): void {
    this.taps.push({ t, x, y, id: 7000 + (this.tapId++ % 1000) });
    if (this.taps.length > 24) this.taps.shift();
  }

  private allBangs(t: number, out: number[]): number[] {
    out.length = 0;
    if (this.o.autoBang) {
      const per = 8 * this.spBar;
      const k = Math.floor(t / per);
      for (let j = Math.max(1, k - 1); j <= k + 1; j++) out.push(j * per);
    }
    for (const b of this.bangs) out.push(b);
    return out;
  }
  private tmpB: number[] = [];

  private crunchPull(t: number): number {
    for (const tb of this.allBangs(t, this.tmpB)) {
      if (t >= tb - this.spBar && t < tb) {
        const u = (t - (tb - this.spBar)) / this.spBar;
        return u * u * 0.85;
      }
    }
    return 0;
  }

  thresholdAt(t: number): number {
    if (this.o.threshold >= 0) return this.o.threshold;
    const u = (t / (16 * this.spBar)) % 1;
    return u < 0.5 ? u * 2 : 2 - u * 2;
  }

  /** Start of the latest Déjà vu ≤ t (0 = none). */
  dejaVuAt(t: number): number {
    const n = this.o.dejaVuEvery;
    if (!(n > 0)) return 0;
    const k = Math.floor(t / (n * this.spBar));
    return k >= 1 ? k * n * this.spBar : 0;
  }

  /** Time of the latest Bang ≤ t, or −1. */
  bangTimeAt(t: number): number {
    let best = -1;
    for (const tb of this.allBangs(t, this.tmpB)) if (tb <= t && tb > best) best = tb;
    return best;
  }

  private anchorPos(out: number[]): number[] {
    return this.P(-0.36, 0.03, out);
  }

  /** Anchor pattern: kick on beats 1 and 3, snare on 2 and 4 (step kind 1 K, 2 S). Striking ring on step 1. */
  private anchorSteps(t0: number, t1: number, cb: (time: number, step: number, kind: number, striking: boolean, n: number) => void): void {
    const spb = this.spb;
    const first = Math.max(0, Math.ceil(t0 / spb));
    for (let n = first; n * spb <= t1; n++) {
      const step = n % this.o.beatsPerBar;
      cb(n * spb, step, step % 2 === 0 ? 1 : 2, step === 0, n);
    }
  }

  private p2Steps(t0: number, t1: number, cb: (time: number, n: number) => void): void {
    const sp = this.spb / 2;
    const first = Math.max(0, Math.ceil(t0 / sp));
    for (let n = first; n * sp <= t1; n++) if (n % 4 !== 0) cb(n * sp + 0, n);
  }

  /** Masses parked on the anchor's Beat Rings: [ring index, angle, radius, pitch Hz, role]. */
  private parked(): Array<[number, number, number, number, number]> {
    return [
      [1, 2.1, 0.022, 330, Role.Pluck],
      [2, -0.7, 0.03, 220, Role.Tom],
    ];
  }

  private moon(t: number, k: 0 | 1, out: number[]): number[] {
    const base = this.P(0.3, -0.1, [0, 0]);
    const period = (k === 0 ? 1 : 2) * this.spBar;
    const a = (t / period) * Math.PI * 2 + (k === 0 ? 0 : 2);
    const R = k === 0 ? 0.13 : 0.2;
    out[0] = base[0] + Math.cos(a) * R;
    out[1] = base[1] + Math.sin(a) * R * (k === 0 ? 0.8 : 0.55);
    return out;
  }

  private streamHead(t: number, out: number[]): number[] {
    const s = t / this.o.sampleRate;
    return this.P(-0.05 + 0.34 * Math.sin(s * 0.9), 0.28 + 0.09 * Math.sin(s * 2.1) + 0.03 * Math.sin(s * 5.3), out);
  }

  private stringEnds(a: number[], b: number[]): void {
    this.P(-0.62, -0.3, a);
    this.P(-0.12, -0.38, b);
  }

  /** Latest time ≤ t that the anchor's striking ring crossed distance d (−1 if none). */
  private lastStrike(t: number, d: number): number {
    const travel = (d / this.speed) * this.o.sampleRate;
    const bar = Math.floor((t - travel) / this.spBar);
    if (bar < 0) return -1;
    return bar * this.spBar + travel;
  }

  // ───────────────────────── snapshot ─────────────────────────

  /**
   * The scripted camera at audible sample time `t` (closed-form, like everything here). The field is closed (Home)
   * without a `camera` option.
   */
  cameraAt(t: number, out: CameraState): CameraState {
    const o = this.o;
    const tiles = o.camera ? FIELD_TILES : 1;
    const sw = o.worldW;
    const sh = o.worldH;
    const fw = sw * tiles;
    const fh = sh * tiles;
    let x = 0;
    let y = 0;
    let z = 1;
    const ts = Math.max(0, t / o.sampleRate);
    let mode = o.camera;
    let u = ts;
    if (mode === 'tour') {
      const k = Math.floor(ts / 4) % 3;
      mode = k === 0 ? 'pan' : k === 1 ? 'zoom' : 'home';
      u = ts % 4;
    }
    if (mode === 'pan') {
      x = 1.6 * sw * Math.sin((2 * Math.PI * u) / 4) + u * sw;
      y = 0.6 * sh * Math.sin((2 * Math.PI * u) / 3) + 0.4 * u * sh;
    } else if (mode === 'zoom') {
      z = Math.exp(Math.log(3) * Math.sin((2 * Math.PI * u) / 4));
      x = 0.3 * sw * Math.sin(u * 0.7);
      y = 0.2 * sh * Math.cos(u * 0.5);
    } else if (mode === 'home') {
      const c = u % 2;
      const fx = 0.4 * fw;
      const fy = 0.3 * fh;
      if (c < 1.5) {
        const k = easeInOut(c / 1.5);
        x = fx * k;
        y = fy * k;
        z = Math.exp(Math.log(ZOOM_MIN) * k);
      } else {
        // The Home ease (camera.ts): position eased, zoom eased in log space, over HOME_S.
        const k = easeInOut(Math.min(1, (c - 1.5) / HOME_S));
        x = fx * (1 - k);
        y = fy * (1 - k);
        z = Math.exp(Math.log(ZOOM_MIN) * (1 - k));
      }
    }
    z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    out.x = tiles > 1 ? wrap(x, fw) : 0;
    out.y = tiles > 1 ? wrap(y, fh) : 0;
    out.zoom = tiles > 1 ? z : 1;
    out.rotation = 0;
    out.tiles = tiles;
    out.screenW = sw;
    out.screenH = sh;
    out.fieldW = fw;
    out.fieldH = fh;
    out.visW = sw / out.zoom;
    out.visH = sh / out.zoom;
    out.fall = 2;
    return out;
  }

  writeSnapshot(tAudible: number, s: Float64Array): void {
    const o = this.o;
    // Hold: the world is frozen (objects stop) while the audible clock runs on.
    const t = o.hold > 0 ? Math.min(tAudible, this.holdAt) : tAudible;
    s.fill(0, 0, SNAP_HEADER);
    if (s.length >= SNAP_FX_BASE + FX.arcs) s.fill(0, SNAP_FX_BASE, SNAP_FX_BASE + FX.pools); // no pools, drops or arcs unless a storm writes them
    s[SH.seq] = ++this.seq;
    s[SH.time] = tAudible;
    s[SH.beat] = t / this.spb;
    s[SH.hold] = o.hold;
    s[SH.interference] = o.interference ? 1 : 0;
    s[SH.bpm] = o.bpm;
    s[SH.beatsPerBar] = o.beatsPerBar;
    // With a camera the World is the whole open field (the scene sits on the home screen in its middle).
    s[SH.worldW] = o.camera ? o.worldW * FIELD_TILES : o.worldW;
    s[SH.worldH] = o.camera ? o.worldH * FIELD_TILES : o.worldH;
    s[SH.timeMul] = 1;
    s[SH.leash] = 0.33;
    s[SH.crunch] = o.crunch;
    s[SH.heat] = 0.5;
    s[SH.anchorId] = ID.P1;
    s[SH.originTime] = 0;
    s[SH.started] = 1;
    s[SH.ringAlpha] = 0.85;
    s[SH.captureBand] = 0.03;
    s[SH.sampleRate] = o.sampleRate;
    s[SH.elasticity] = o.elasticity;
    s[SH.viscosity] = o.viscosity;
    s[SH.video] = o.video;
    s[SH.corruptionStage] = o.corruptionStage;
    s[SH.stagedUntil] = this.stagedUntilAt(tAudible);
    if (o.thresholdPair) {
      s[SH.thresholdA] = 1;
      s[SH.thresholdB] = 2;
      s[SH.threshold] = this.thresholdAt(tAudible);
    }
    s[SH.dejaVuTime] = this.dejaVuAt(tAudible);
    s[SH.soundA] = 0;
    s[SH.soundB] = -1;
    const pull = this.crunchPull(t);
    s[SH.crunchPhase] = pull > 0 ? 1 : 0;
    const bt = this.bangTimeAt(t);
    s[SH.bangTime] = bt;
    if (bt > 0 && t - bt < 0.5 * o.sampleRate) s[SH.crunchPhase] = 3;
    s[SH.lastKickTime] = this.lastKick(t);

    let n = 0;
    let pts = 0;
    const put = (id: number, kind: number, x: number, y: number, vx: number, vy: number, r: number, temp: number, flags: number): number => {
      if (n >= 256) return -1;
      const b = SNAP_HEADER + n * OBJ_STRIDE;
      s.fill(0, b, b + OBJ_STRIDE);
      const k = 1 - pull;
      s[b + OF.id] = id;
      s[b + OF.kind] = kind;
      s[b + OF.x] = x * k;
      s[b + OF.y] = y * k;
      s[b + OF.vx] = vx;
      s[b + OF.vy] = vy;
      s[b + OF.radius] = r;
      s[b + OF.temperature] = temp;
      s[b + OF.flags] = flags;
      n++;
      return b;
    };
    const A = this.anchorPos([0, 0]);
    const sr = o.sampleRate;
    const maxR = Math.hypot(o.worldW, o.worldH);

    // Pulses from the anchor (last 4 bars).
    this.anchorSteps(Math.max(0, t - 4 * this.spBar), t, (time, step, kind, striking, num) => {
      const R = ((t - time) / sr) * this.speed;
      if (R > maxR) return;
      const strength = Math.max(0.05, 1 - (0.8 * R) / maxR);
      const b = put(1000 + num, Kind.Pulse, A[0], A[1], 0, 0, R, strength, striking ? Flag.Strikes : 0);
      if (b < 0) return;
      s[b + OE.pulse.strength] = strength * (o.strobe ? 1.6 : 1);
      s[b + OE.pulse.source] = ID.P1;
      s[b + OE.pulse.ringKind] = kind;
      s[b + OE.pulse.birth] = time;
      s[b + OE.pulse.reflectionsLeft] = 2;
      void step;
    });
    // Echo of the striking ring off the left edge (mirror source), fainter.
    {
      const bar = Math.floor(t / this.spBar);
      const time = bar * this.spBar;
      const R = ((t - time) / sr) * this.speed;
      const mirror = this.P(-o.worldW / 2 - (o.worldW / 2 + A[0]), A[1], [0, 0]);
      const edgeDist = Math.abs(A[0] + o.worldW / 2);
      if (o.worldW >= o.worldH && R > edgeDist && R < maxR) {
        const b = put(3000 + bar, Kind.Pulse, -o.worldW - A[0], A[1], 0, 0, R, 0.5, Flag.Strikes | Flag.Echo);
        if (b >= 0) {
          s[b + OE.pulse.strength] = 0.6 * Math.max(0.05, 1 - R / maxR);
          s[b + OE.pulse.ringKind] = 1;
        }
      }
      void mirror;
    }
    // Second Pulsar's plain rings.
    const P2 = this.P(0.62, 0.3, [0, 0]);
    if (o.interference) {
      for (let bar = Math.max(0, Math.floor(t / this.spBar) - 3); bar * this.spBar <= t; bar++) {
        const R = ((t - bar * this.spBar) / sr) * this.speed;
        if (R > maxR) continue;
        const strength = Math.max(0.05, 1 - (0.8 * R) / maxR);
        const bb = put(2500 + bar, Kind.Pulse, P2[0], P2[1], 0, 0, R, strength, Flag.Strikes);
        s[bb + OE.pulse.strength] = strength;
        s[bb + OE.pulse.source] = ID.P2;
        s[bb + OE.pulse.ringKind] = 0;
      }
    } else this.p2Steps(Math.max(0, t - 1 * this.spBar), t, (time, num) => {
      const R = ((t - time) / sr) * this.speed;
      if (R > 0.45) return;
      const b = put(2000 + num, Kind.Pulse, P2[0], P2[1], 0, 0, R, 0, 0);
      if (b >= 0) s[b + OE.pulse.strength] = 0.55 * (1 - R / 0.45);
    });
    // Strobe stress: many full-screen bright rings.
    if (o.strobe) {
      const per = sr / 8;
      for (let k = 0; k < 4; k++) {
        const time = Math.floor(t / per - k) * per;
        const R = ((t - time) / sr) * 6;
        const b = put(9000 + k, Kind.Pulse, 0, 0, 0, 0, R, 1, Flag.Strikes);
        if (b >= 0) s[b + OE.pulse.strength] = 1.5;
      }
    }

    // Taps.
    for (const tp of this.taps) {
      const R = ((t - tp.t) / sr) * this.speed;
      if (R < 0 || R > maxR) continue;
      const strength = Math.max(0.05, 1 - (0.8 * R) / maxR);
      const bb = put(tp.id, Kind.Pulse, tp.x, tp.y, 0, 0, R, strength, Flag.Strikes);
      if (bb >= 0) {
        s[bb + OE.pulse.strength] = strength;
        s[bb + OE.pulse.ringKind] = 4;
      }
    }

    // Pulsars.
    let b = put(ID.P1, Kind.Pulsar, A[0], A[1], 0, 0, 0.025, 1, Flag.Anchor | Flag.Parked | Flag.Immortal);
    s[b + OE.pulsar.rate] = 0;
    s[b + OE.pulsar.phase] = (t / this.spBar) % 1;
    b = put(ID.P2, Kind.Pulsar, P2[0], P2[1], 0, 0, 0.025, 0.7, Flag.Parked);
    s[b + OE.pulsar.rate] = o.interference ? 1 : 4;

    // Parked Masses on Beat Rings.
    const spacing = ringSpacing(o.beatsPerBar);
    this.parked().forEach(([ring, ang, r], i) => {
      const d = ring * spacing;
      const ls = this.lastStrike(t, d);
      const age = ls < 0 ? 9 : (t - ls) / sr;
      const glow = Math.exp(-age * 3);
      const bb = put(ID.M1 + i, Kind.Mass, A[0] + Math.cos(ang) * d, A[1] + Math.sin(ang) * d, 0, 0, r, 0.4 + glow * 0.6, Flag.Parked);
      s[bb + OE.mass.anchor] = ID.P1;
      s[bb + OE.mass.parkDist] = d;
      s[bb + OE.mass.units] = 2 + i;
      s[bb + OE.mass.glow] = glow;
      s[bb + OE.mass.spin] = 0.4;
    });
    // Heavy Mass with moons.
    const M0 = this.P(0.3, -0.1, [0, 0]);
    b = put(ID.M0, Kind.Mass, M0[0], M0[1], 0, 0, 0.058, 0.9, 0);
    s[b + OE.mass.units] = 6;
    s[b + OE.mass.spin] = 0.2;
    s[b + OE.mass.glow] = 0.3 * Math.exp(-((t % this.spb) / sr) * 4);
    const m = [0, 0];
    const m2 = [0, 0];
    for (const k of [0, 1] as const) {
      this.moon(t, k, m);
      this.moon(t - sr * 0.01, k, m2);
      const vx = (m[0] - m2[0]) / 0.01;
      const vy = (m[1] - m2[1]) / 0.01;
      b = put(ID.M3 + k, Kind.Mass, m[0], m[1], vx, vy, k === 0 ? 0.022 : 0.016, 0.7, Flag.Free);
      s[b + OE.mass.units] = k === 0 ? 3 : 1;
      s[b + OE.mass.orbitParent] = ID.M0;
      s[b + OE.mass.spin] = 1;
    }
    // Crowd (over budget).
    for (let k = 0; k < o.crowd; k++) {
      const a = k * 2.399 + (t / sr) * 0.15 * (1 + (k % 3) * 0.3);
      const R = 0.12 + ((k * 37) % 30) / 100;
      const bb = put(100 + k, Kind.Mass, Math.cos(a) * R * o.worldW * 0.45, Math.sin(a) * R * 0.8, -Math.sin(a) * 0.05, Math.cos(a) * 0.05, 0.011 + (k % 4) * 0.003, 0.5, Flag.Free);
      if (bb >= 0) s[bb + OE.mass.units] = 1;
    }

    // Stream: points are the head's recent path.
    const head = [0, 0];
    const count = 48;
    const sb = put(ID.STREAM, Kind.Stream, 0, 0, 0, 0, 0.01, 0.8, 0);
    s[sb + OE.stream.first] = pts;
    s[sb + OE.stream.count] = count;
    s[sb + OE.stream.width] = 0.009;
    s[sb + OE.stream.units] = 2;
    s[sb + OE.stream.energy] = o.streamEnergy;
    for (let p = count - 1; p >= 0; p--) {
      this.streamHead(t - p * 0.035 * sr, head);
      const k = 1 - pull;
      s[SNAP_POINTS_BASE + pts * 2] = head[0] * k;
      s[SNAP_POINTS_BASE + pts * 2 + 1] = head[1] * k;
      pts++;
    }
    s[sb + OF.x] = head[0];
    s[sb + OF.y] = head[1];

    // Lightning storm (27): Streams of energy 2 snapping per 16th, and arcs in the effects section.
    if (o.lightning > 0) pts = this.writeStorm(t, s, put, pts);

    // String: plucked when the striking ring crosses its midpoint.
    const ea = [0, 0];
    const eb = [0, 0];
    this.stringEnds(ea, eb);
    const mid = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
    const ls = this.lastStrike(t, Math.hypot(mid[0] - A[0], mid[1] - A[1]));
    const sAge = ls < 0 ? 9 : (t - ls) / sr;
    b = put(ID.STRING, Kind.String, ea[0], ea[1], 0, 0, 0, 0.6, Flag.Parked);
    s[b + OE.string.x2] = eb[0] * (1 - pull);
    s[b + OE.string.y2] = eb[1] * (1 - pull);
    s[b + OE.string.tension] = 0.5;
    s[b + OE.string.amp] = 0.022 * Math.exp(-sAge / (0.25 + o.elasticity * 0.8));
    s[b + OE.string.phase] = sAge * Math.PI * 2 * 7;
    s[b + OE.string.units] = 1;

    // Void.
    const V = this.P(0.66, -0.3, [0, 0]);
    b = put(ID.VOID, Kind.Void, V[0], V[1], 0, 0, 0.045, 0, Flag.Parked);
    s[b + OE.void.core] = 0.045;
    s[b + OE.void.pull] = 0.15;
    s[b + OE.void.rim] = 0.3 + 0.3 * Math.sin((t / sr) * 0.7);

    // Visitor: always mint, moves strangely.
    const ts = t / sr;
    const vis = this.P(0.1 + 0.42 * Math.sin(ts * 0.31), -0.05 + 0.3 * Math.sin(ts * 0.47 + 1), [0, 0]);
    b = put(ID.VISITOR, Kind.Visitor, vis[0], vis[1], 0, 0, 0.018, 0.8, 0);
    s[b + OE.visitor.type] = 1;
    if (this.o.visitorShow) {
      const at = (id: number): [number, number] => {
        for (let i = 0; i < n; i++) {
          const q = SNAP_HEADER + i * OBJ_STRIDE;
          if (s[q + OF.id] === id) return [s[q + OF.x], s[q + OF.y]];
        }
        return [0, 0];
      };
      const [mx, my] = at(ID.M0);
      b = put(ID.VISITOR + 1, Kind.Visitor, mx, my + 0.07, 0, 0, 0.018, 0.8, 0);
      s[b + OE.visitor.type] = 0;
      s[b + OE.visitor.state] = 3; // VState.Scanning
      s[b + OE.visitor.target] = ID.M0;
      s[b + OF.e4] = (t % this.spBar) / this.spBar;
      const [px, py] = at(ID.P1);
      b = put(ID.VISITOR + 2, Kind.Visitor, px + 0.14, py + 0.1, 0, 0, 0.018, 0.8, 0);
      s[b + OE.visitor.type] = 1;
      s[b + OE.visitor.target] = ID.P1;
      s[b + OF.e4] = 0b0010_0100_1001_0010 | 1;
      s[b + OF.e5] = 1 << 4;
    }

    // Sparks from collisions (each bar on beat 2.5 at the inner moon).
    const cAt = (barN: number) => barN * this.spBar + 2.5 * this.spb;
    const barNow = Math.floor(t / this.spBar);
    for (let bb2 = barNow - 1; bb2 <= barNow; bb2++) {
      if (bb2 < 0) continue;
      const tc = cAt(bb2);
      const age = (t - tc) / sr;
      if (age < 0 || age > 0.8) continue;
      this.moon(tc, 0, m);
      for (let k = 0; k < 7; k++) {
        const a = k * 0.9 + bb2;
        const sp = 0.35 + (k % 3) * 0.12;
        const drag = Math.exp(-age * 1.5);
        const sx = m[0] + Math.cos(a) * sp * age * (0.6 + 0.4 * drag);
        const sy = m[1] + Math.sin(a) * sp * age * (0.6 + 0.4 * drag);
        const bs = put(5000 + bb2 * 10 + k, Kind.Spark, sx, sy, Math.cos(a) * sp * drag, Math.sin(a) * sp * drag, 0.004, 1 - age, k % 2 ? Flag.Audible : 0);
        if (bs >= 0) s[bs + OE.spark.life] = 0.8 - age;
      }
    }

    // Lab filters: solo one kind, mute kind groups, the Panic sweep.
    let w = 0;
    for (let i = 0; i < n; i++) {
      const src = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = s[src + OF.kind];
      if (o.solo >= 0 && kind !== o.solo) continue;
      if (o.mutedKinds & (1 << kind)) s[src + OF.flags] = s[src + OF.flags] | Flag.Muted;
      let gone = false;
      for (const tp of this.panics) {
        const reach = tp + (Math.hypot(s[src + OF.x], s[src + OF.y]) / 1.5) * sr;
        if (tAudible >= reach && tAudible < reach + 0.3 * sr) s[src + OF.flags] = s[src + OF.flags] | Flag.Dying;
        else if (tAudible >= reach + 0.3 * sr && tAudible < tp + 4 * sr) gone = true;
      }
      if (gone) continue;
      if (w !== i) s.copyWithin(SNAP_HEADER + w * OBJ_STRIDE, src, src + OBJ_STRIDE);
      w++;
    }
    s[SH.objectCount] = w;
    s[SH.pointCount] = pts;
  }

  /** A Lightning Stream's head at grid step `n`: a jagged walk across the scene. */
  private boltHead(k: number, n: number, out: number[]): number[] {
    const o = this.o;
    const hw = o.worldW * 0.42;
    const hh = o.worldH * 0.4;
    const u = (((n * 0.045 + k * 0.37) % 2) + 2) % 2;
    const tri = u < 1 ? u : 2 - u; // back and forth across the screen
    out[0] = (tri * 2 - 1) * hw * 0.9 + (bh(k, n) - 0.5) * 0.08;
    out[1] = ((k + 0.5) / Math.max(1, o.lightning) - 0.5) * 2 * hh + (bh(n, k + 9) - 0.5) * 0.12;
    return out;
  }

  private writeStorm(t: number, s: Float64Array, put: (id: number, kind: number, x: number, y: number, vx: number, vy: number, r: number, temp: number, flags: number) => number, pts: number): number {
    const o = this.o;
    const step = this.spb / 4;
    const n = Math.floor(t / step);
    const h = [0, 0];
    const heads: number[] = [];
    for (let k = 0; k < o.lightning; k++) {
      const b = put(ID.BOLT + k, Kind.Stream, 0, 0, 0, 0, 0.012, 0.9, 0);
      if (b < 0) break;
      s[b + OE.stream.first] = pts;
      s[b + OE.stream.width] = 0.012;
      s[b + OE.stream.units] = 2;
      s[b + OE.stream.energy] = 2;
      s[b + OE.stream.energyTime] = n * step;
      let c = 0;
      let px = 0;
      let py = 0;
      for (let q = BOLT_SEGS; q >= 0; q--) {
        this.boltHead(k, n - q, h);
        if (q < BOLT_SEGS) {
          // The zigzag jog at the middle of each segment, as the World lays it.
          const dx = h[0] - px;
          const dy = h[1] - py;
          const len = Math.hypot(dx, dy) || 1;
          const jog = Math.min(0.3 * len, 0.04) * ((n - q) & 1 ? 1 : -1);
          if (pts < 8 * 64) {
            s[SNAP_POINTS_BASE + pts * 2] = px + dx * 0.5 - (dy / len) * jog;
            s[SNAP_POINTS_BASE + pts * 2 + 1] = py + dy * 0.5 + (dx / len) * jog;
            pts++;
            c++;
          }
        }
        if (pts < 8 * 64) {
          s[SNAP_POINTS_BASE + pts * 2] = h[0];
          s[SNAP_POINTS_BASE + pts * 2 + 1] = h[1];
          pts++;
          c++;
        }
        px = h[0];
        py = h[1];
      }
      s[b + OE.stream.count] = c;
      s[b + OF.x] = h[0];
      s[b + OF.y] = h[1];
      heads.push(h[0], h[1]);
    }
    // Arcs: the latest grid steps' strikes (3 per step), each drawn for BOLT_ARC_S.
    const fx = SNAP_FX_BASE;
    let na = 0;
    const keep = Math.ceil((BOLT_ARC_S * o.sampleRate) / step) + 1;
    const targets = this.parked();
    const A = this.anchorPos([0, 0]);
    const spacing = ringSpacing(o.beatsPerBar);
    for (let q = 0; q < keep && na < FX_ARCS; q++) {
      const tn = (n - q) * step;
      if (t - tn >= BOLT_ARC_S * o.sampleRate || tn < 0) continue;
      for (let j = 0; j < BOLT_ARCS && na < FX_ARCS; j++) {
        const k = Math.floor(bh(n - q, j) * Math.max(1, o.lightning));
        const hx = heads[k * 2] ?? 0;
        const hy = heads[k * 2 + 1] ?? 0;
        const [ring, ang] = targets[(n - q + j) % targets.length];
        const d = ring * spacing;
        const p = fx + FX.arcs + na * 6;
        s[p] = hx;
        s[p + 1] = hy;
        s[p + 2] = A[0] + Math.cos(ang) * d;
        s[p + 3] = A[1] + Math.sin(ang) * d;
        s[p + 4] = tn;
        s[p + 5] = 1;
        na++;
      }
    }
    s[fx + FX.poolCount] = 0;
    s[fx + FX.dropCount] = 0;
    s[fx + FX.arcCount] = na;
    return pts;
  }

  lastKick(t: number): number {
    const k = Math.floor(t / (this.spb * 2));
    return k >= 0 ? k * this.spb * 2 : -1;
  }

  // ───────────────────────── report ─────────────────────────

  writeReport(tAudible: number, r: Float64Array): void {
    const o = this.o;
    const t = o.hold > 0 ? Math.min(tAudible, this.holdAt) : tAudible;
    const sr = o.sampleRate;
    r.fill(0);
    r[RH.seq] = ++this.seq;
    r[RH.time] = t;
    r[RH.pressure] = o.pressure > 0 ? o.pressure : o.crowd > 10 ? 3 : 1;
    r[RH.pool] = 23;
    r[RH.sampleRate] = sr;
    r[RH.tickRate] = 60;
    r[RH.shared] = 1;
    const lk = this.lastKick(t);
    r[RH.lastKickTime] = lk;
    r[RH.kickLevel] = 0.9;
    const kAge = (t - lk) / sr;
    const beatAge = (t % this.spb) / sr;
    r[RH.bassEnergy] = 0.25 + 0.5 * Math.exp(-kAge * 5);
    const bt = this.bangTimeAt(t);
    const bAge = bt > 0 ? (t - bt) / sr : 9;
    r[RH.clipping] = bAge < 0.4 || o.pressure >= 4 ? 1 : 0;
    r[RH.gainReduction] = Math.max(bAge < 0.6 ? 6 * (1 - bAge / 0.6) : 0, o.pressure >= 4 ? 5 + 3 * Math.exp(-kAge * 6) : 0);
    r[RH.echoCount] = 1;
    r[RH.peak] = 0.5 + 0.4 * Math.exp(-kAge * 6);
    let v = 0;
    const voice = (id: number, amp: number, pitch: number, harsh: number, units: number, role: number, sharing = 0) => {
      if (v >= 48) return;
      const ofs = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
      r[ofs + VF.id] = id;
      r[ofs + VF.amp] = amp;
      r[ofs + VF.pitch] = pitch;
      r[ofs + VF.harsh] = harsh;
      r[ofs + VF.units] = units;
      r[ofs + VF.sharing] = sharing;
      r[ofs + VF.role] = role;
      v++;
    };
    voice(ID.P1, 0.9 * Math.exp(-beatAge * 9), 50, 0.1, 2, Role.Kick);
    voice(ID.M0, 0.35 + 0.35 * Math.exp(-kAge * 3), 55, 0.15, 6, Role.Bass);
    const spacing = ringSpacing(o.beatsPerBar);
    this.parked().forEach(([ring, , , pitch, role], i) => {
      const ls = this.lastStrike(t, ring * spacing);
      const age = ls < 0 ? 9 : (t - ls) / sr;
      voice(ID.M1 + i, 0.8 * Math.exp(-age * 2.5), pitch, 0.3 * Math.exp(-age * 6), 2 + i, role);
    });
    voice(ID.M3, 0.25, 660, 0.4, 3, Role.Bell);
    voice(ID.M4, 0.18, 990, 0.2, 1, Role.Bell);
    const head = this.streamHead(t, [0, 0]);
    voice(ID.STREAM, 0.45, 440 * Math.pow(2, head[1] * 2), 0.55, 2, Role.Lead);
    const A = this.anchorPos([0, 0]);
    const ea = [0, 0];
    const eb = [0, 0];
    this.stringEnds(ea, eb);
    const ls = this.lastStrike(t, Math.hypot((ea[0] + eb[0]) / 2 - A[0], (ea[1] + eb[1]) / 2 - A[1]));
    voice(ID.STRING, 0.7 * Math.exp(-(ls < 0 ? 9 : (t - ls) / sr) * 2), 196, 0.25, 1, Role.Pluck);
    voice(ID.VOID, 0.08, 40, 0.05, 1, Role.Pad);
    voice(ID.VISITOR, 0.2, 1200, 0.6, 1, Role.Bell);
    for (let k = 0; k < Math.min(o.crowd, 20); k++) voice(100 + k, 0.2, 300 + k * 40, 0.2, 1, Role.Pluck, o.crowd > 10 || o.pressure === 3 ? 1 : 0);
    r[RH.voiceCount] = v;
    r[RH.free] = Math.max(0, 23 - v);
  }

  // ───────────────────────── events ─────────────────────────

  /** Emit every event with time in (t0, t1]. */
  events(t0: number, t1: number, emitAll: Emit): void {
    const o = this.o;
    // Solo: only events of the shown kind (a kindless event, like the Bang, shows with Pulses).
    const emit: Emit =
      o.solo < 0
        ? emitAll
        : (type, time, x, y, strength, id, role, kind, a, b) => {
            if (kind === o.solo || (kind < 0 && o.solo === Kind.Pulse)) emitAll(type, time, x, y, strength, id, role, kind, a, b);
          };
    for (const tp of this.panics) if (tp > t0 && tp <= t1) emit(Evt.panicSweep, tp, 0, 0, 1, -1, -1, -1, 0, 0);
    const dv = this.dejaVuAt(t1);
    if (dv > t0 && dv <= t1) emit(Evt.dejaVu, dv, 0, 0, 1, -1, -1, -1, this.spBar, 0);
    if (o.hold > 0) return;
    const A = this.anchorPos([0, 0]);
    // Anchor fires: flash on the Pulsar (kick / snare voice lands then).
    this.anchorSteps(t0 + 1e-9, t1, (time, step, kind) => {
      emit(Evt.pulsarFire, time, A[0], A[1], 1, ID.P1, kind === 1 ? Role.Kick : Role.Snare, Kind.Pulsar, step, kind);
      emit(Evt.flash, time, A[0], A[1], kind === 1 ? 1 : 0.7, ID.P1, kind === 1 ? Role.Kick : Role.Snare, Kind.Pulsar, 0, 0);
    });
    const P2 = this.P(0.62, 0.3, [0, 0]);
    this.p2Steps(t0 + 1e-9, t1, (time) => emit(Evt.pulsarFire, time, P2[0], P2[1], 0.4, ID.P2, Role.Hat, Kind.Pulsar, 0, 0));
    // Strikes + Deferred Flashes on parked Masses and the String.
    const spacing = ringSpacing(o.beatsPerBar);
    const strikeAt = (d: number, id: number, x: number, y: number, role: number, kind: number) => {
      const ls = this.lastStrike(t1, d);
      if (ls > t0 && ls <= t1) {
        emit(Evt.strike, ls, x, y, 0.85, id, role, kind, 1000, 0);
        emit(Evt.flash, ls, x, y, 0.85, id, role, kind, 0, 0);
      }
    };
    this.parked().forEach(([ring, ang, , , role], i) => {
      const d = ring * spacing;
      strikeAt(d, ID.M1 + i, A[0] + Math.cos(ang) * d, A[1] + Math.sin(ang) * d, role, Kind.Mass);
    });
    const ea = [0, 0];
    const eb = [0, 0];
    this.stringEnds(ea, eb);
    const mx = (ea[0] + eb[0]) / 2;
    const my = (ea[1] + eb[1]) / 2;
    strikeAt(Math.hypot(mx - A[0], my - A[1]), ID.STRING, mx, my, Role.Pluck, Kind.String);
    // Collisions.
    const barA = Math.floor(t0 / this.spBar);
    for (let bar = barA; bar <= Math.floor(t1 / this.spBar); bar++) {
      const tc = bar * this.spBar + 2.5 * this.spb;
      if (tc > t0 && tc <= t1) {
        const m = this.moon(tc, 0, [0, 0]);
        emit(Evt.collision, tc, m[0], m[1], 0.8, ID.M3, Role.Clang, Kind.Mass, ID.M4, 0);
        emit(Evt.flash, tc, m[0], m[1], 0.7, ID.M3, Role.Clang, Kind.Mass, 0, 0);
      }
    }
    // Annihilations: Mass–Mass impacts at four places in turn, half a beat after the beat.
    if (o.annihilateEvery > 0) {
      const step = o.annihilateEvery * this.spb;
      for (let k = Math.floor(t0 / step); k <= Math.floor(t1 / step); k++) {
        const ta = k * step + 0.5 * this.spb;
        if (!(ta > t0 && ta <= t1)) continue;
        const q = ((k % 4) + 4) % 4;
        const p = this.P(q & 1 ? 0.45 : -0.45, q & 2 ? 0.22 : -0.22, [0, 0]);
        emit(Evt.collision, ta, p[0], p[1], 1, ID.M3, Role.Kick, Kind.Mass, ID.M4, 1);
        emit(Evt.flash, ta, p[0], p[1], 1, ID.M3, Role.Kick, Kind.Mass, 0, 0);
      }
    }
    // Taps.
    for (const tp of this.taps) if (tp.t > t0 && tp.t <= t1) emit(Evt.flash, tp.t, tp.x, tp.y, 0.8, tp.id, Role.Bell, Kind.Pulse, 0, 0);
    // Lightning storm (27): each Stream's staccato note on every 16th, and the arc strikes' flashes on the Masses.
    if (o.lightning > 0) {
      const step = this.spb / 4;
      const h = [0, 0];
      for (let n = Math.floor(t0 / step) + 1; n * step <= t1; n++) {
        const tn = n * step;
        for (let k = 0; k < o.lightning; k++) {
          this.boltHead(k, n, h);
          emit(Evt.flash, tn, h[0], h[1], 0.9, ID.BOLT + k, Role.Lead, Kind.Stream, 0, 0);
        }
        const targets = this.parked();
        for (let j = 0; j < BOLT_ARCS; j++) {
          const [ring, ang] = targets[(n + j) % targets.length];
          const d = ring * spacing;
          const x = A[0] + Math.cos(ang) * d;
          const y = A[1] + Math.sin(ang) * d;
          emit(Evt.strike, tn, x, y, 1, ID.M1 + ((n + j) % targets.length), Role.Bass, Kind.Mass, 1000, 0);
          emit(Evt.flash, tn, x, y, 1, ID.M1 + ((n + j) % targets.length), Role.Bass, Kind.Mass, 0, 0);
        }
      }
    }
    // Crunch / Bang.
    const seen = new Set<number>();
    for (const tb of [...this.allBangs(t0, []), ...this.allBangs(t1, [])]) {
      if (seen.has(tb)) continue;
      seen.add(tb);
      const tcs = tb - this.spBar;
      if (tcs > t0 && tcs <= t1) emit(Evt.crunchStart, tcs, 0, 0, 1, -1, -1, -1, 0, 0);
      if (tb > t0 && tb <= t1) {
        emit(Evt.bang, tb, 0, 0, 1, -1, Role.Kick, -1, 0, 0);
        emit(Evt.flash, tb, 0, 0, 1.5, -1, Role.Kick, -1, 0, 0);
      }
    }
  }

  /** Convenience: write events into an Evt ring-like sink. */
  static toRecords(scene: FakeScene, t0: number, t1: number, out: Float64Array[]): void {
    scene.events(t0, t1, (type, time, x, y, strength, id, role, kind, a, b) => {
      const r = new Float64Array(EVT_SLOT);
      r[EF.type] = type;
      r[EF.time] = time;
      r[EF.x] = x;
      r[EF.y] = y;
      r[EF.strength] = strength;
      r[EF.id] = id;
      r[EF.role] = role;
      r[EF.kind] = kind;
      r[EF.a] = a;
      r[EF.b] = b;
      out.push(r);
    });
  }
}

/**
 * Drives a FakeScene into real channels the way the Sim, the audio thread and Main would:
 * a fake audible clock (CKF sync), snapshots at 60 Hz ahead of the audible time (lookahead), a report
 * per frame, and events written into `eventsRender` before they're due.
 */
export interface FakeDriverChannels {
  snapRender: { writeFrame(): Float64Array; publish(): Float64Array };
  reportRender: { writeFrame(): Float64Array; publish(): Float64Array };
  eventsRender: { beginWrite(): number; commitWrite(): void; data: Float64Array };
  clock: { store(i: number, v: number): void; writeF64(seq: number, v: ArrayLike<number>): void };
  /** Main → Render camera (26 N1): written every pump when the scene has a `camera`. */
  camRender?: { writeFrame(): Float64Array; publish(): Float64Array };
}

export class FakeDriver {
  readonly scene: FakeScene;
  private startPerf = 0;
  private lastSnap = -1;
  private lastEvt = 0;
  /** Sample offset (seek). */
  offset = 0;
  /** Lookahead (s) the Sim runs ahead of the audible time. */
  lookahead = 0.03 + 0.02;
  paused = false;
  private pausedAt = 0;
  private readonly cam: CameraState = { x: 0, y: 0, zoom: 1, rotation: 0, tiles: 1, screenW: 1, screenH: 1, fieldW: 1, fieldH: 1, visW: 1, visH: 1, fall: 2 };

  constructor(
    private ch: FakeDriverChannels,
    opts: Partial<FakeSceneOptions> = {},
  ) {
    this.scene = new FakeScene(opts);
    this.startPerf = performance.timeOrigin + performance.now();
  }

  /** Audible sample now. */
  audible(nowAbs = performance.timeOrigin + performance.now()): number {
    if (this.paused) return this.pausedAt;
    return this.offset + ((nowAbs - this.startPerf) / 1000) * this.scene.o.sampleRate;
  }

  seek(sample: number): void {
    const now = performance.timeOrigin + performance.now();
    this.offset = sample;
    this.startPerf = now;
    this.lastEvt = sample;
    this.lastSnap = -1;
    if (this.paused) this.pausedAt = sample;
  }

  setPaused(p: boolean): void {
    if (p === this.paused) return;
    if (p) {
      this.pausedAt = this.audible();
      this.paused = true;
    } else {
      this.paused = false;
      this.seek(this.pausedAt);
    }
  }

  /** Call every frame (or on a timer) from the producing thread. */
  pump(): void {
    const now = performance.timeOrigin + performance.now();
    const sr = this.scene.o.sampleRate;
    const audible = this.audible(now);
    // Clock sync (Main's job in the app).
    this.ch.clock.store(2, this.paused ? 0 : 1);
    this.ch.clock.writeF64(1, [now, audible, sr * 0.04, sr]);
    // Sim: snapshot ahead of the audible time.
    const simT = audible + this.lookahead * sr;
    if (simT - this.lastSnap >= sr / 60 || this.lastSnap < 0) {
      const f = this.ch.snapRender.writeFrame();
      this.scene.writeSnapshot(simT, f);
      this.ch.snapRender.publish();
      this.lastSnap = simT;
    }
    // Events, written before they're due.
    if (simT > this.lastEvt) {
      const ring = this.ch.eventsRender;
      this.scene.events(this.lastEvt, simT, (type, time, x, y, strength, id, role, kind, a, b) => {
        const o = ring.beginWrite();
        if (o < 0) return;
        const d = ring.data;
        d[o + EF.type] = type;
        d[o + EF.time] = time;
        d[o + EF.x] = x;
        d[o + EF.y] = y;
        d[o + EF.strength] = strength;
        d[o + EF.id] = id;
        d[o + EF.role] = role;
        d[o + EF.kind] = kind;
        d[o + EF.a] = a;
        d[o + EF.b] = b;
        ring.commitWrite();
      });
      this.lastEvt = simT;
    }
    // Main: the camera at the audible time (the camera is what's on screen now).
    if (this.scene.o.camera && this.ch.camRender) {
      const c = this.ch.camRender.writeFrame();
      writeCamera(this.scene.cameraAt(audible, this.cam), c, 0);
      this.ch.camRender.publish();
    }
    // Audio: the report at the audible time.
    const r = this.ch.reportRender.writeFrame();
    this.scene.writeReport(audible, r);
    this.ch.reportRender.publish();
  }
}
