/**
 * Master bus (design/23 §"The master bus"), stages 1–6. Stage 7 (limiter, src/safety) and stage 8
 * (master volume) are applied by the socket host after this, so nothing here can bypass them.
 *
 *  1 Role buses      level + mute per role (smoothed 10 ms)
 *  2 Ducking         Op.duck targets per role, plus a −3 dB kick pump on bass and pads
 *  3 Auto-Engineer   one sub at a time (host calls chip.allowSub), mono < 120 Hz, 1/√(voice count)
 *                    auto gain, slotting (hats high-passed, pad mid dip while a lead plays, light
 *                    high-passes on mid/high roles)
 *                    Slow Epoch filter drift (Op.busTone): a gentle low-pass on the whole mix, open by default
 *  4 Speaker voicing phone mode: soft saturation of the < 150 Hz band (harmonics a small speaker
 *                    can play), stereo width × 0.6
 *  5 Chip output stage  chip.outputStage(…, Crunch); with two chips, each in turn, its Crunch and its wet signal weighted by its share of the 23
 *  6 Loudness trim   K-weighted short-term loudness → −16 LUFS, 3 s time constant, gated in silence
 *
 * Single-wire chips (desc.singleWire): role levels and mutes can't be split at the bus, so stage 1–2
 * per-role processing is skipped, and Auto-Engineer stages apply to the whole output.
 * Allocation-free after construction.
 */
import { Role, ROLE_COUNT } from '../core/types';
import { QUANTUM } from './quantum';
import type { SoundChip } from './socket';

export const LOUDNESS_TARGET = -16;
const TRIM_TC_S = 3;
const MEASURE_TC_S = 1.5;
/**
 * The rider hears at most a full-scale signal: K-weighted mean square per quantum, both channels summed (a full-scale
 * square on both = 2, about +2.3 LUFS). Anything louder is the limiter's job. Without the cap one damaged quantum at
 * +26 LUFS (Corruption on Glitch, crawl 0-19) held the measured loudness up for ~6 bars, and the trim sat at −14 dB
 * long after the burst had gone (rule 12). Normal music sits near 0.03; nothing musical gets close.
 */
const RIDER_MAX_MS = 2;
const TRIM_MIN_DB = -14;
const TRIM_MAX_DB = 10;
const GATE_LUFS = -45;
const PUMP_DB = -3;

/** Biquad coefficients [b0, b1, b2, a1, a2]. */
function kWeighting(sr: number): [Float64Array, Float64Array] {
  // ITU-R BS.1770 pre-filter (high shelf) and RLB high-pass, re-derived for this sample rate.
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = Float64Array.from([(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]);
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const hp = Float64Array.from([1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]);
  return [shelf, hp];
}

export class MasterBus {
  readonly sr: number;
  /** Role buffers the chip adds into: [role*2] = L, [role*2+1] = R. */
  readonly roleBufs: Float32Array[];
  readonly mixL = new Float32Array(QUANTUM);
  readonly mixR = new Float32Array(QUANTUM);
  /** The mix before a chip's output stage, to crossfade with its result; and how wet each socket was last quantum. */
  private readonly dryL = new Float32Array(QUANTUM);
  private readonly dryR = new Float32Array(QUANTUM);
  private wetA = 1;
  private wetB = 0;

  // stage 1
  private readonly roleLevel = new Float32Array(ROLE_COUNT).fill(1);
  private readonly roleMute = new Uint8Array(ROLE_COUNT);
  private readonly roleGain = new Float32Array(ROLE_COUNT).fill(1);
  private readonly kLevel: number;
  // stage 2
  private readonly duckT = new Float32Array(ROLE_COUNT).fill(1);
  private readonly duck = new Float32Array(ROLE_COUNT).fill(1);
  private readonly duckK = new Float32Array(ROLE_COUNT).fill(0.01);
  private kickEnv = 0;
  private kickSlow = 0;
  private readonly kAtt: number;
  private readonly kRel: number;
  private readonly kSlow: number;
  private lastKickAt = -1e9;
  // stage 3
  /** Effective voice count, set by the host from the Chip Report each tick. */
  voiceLoad = 1;
  private autoGain = 1;
  /** Quanta left in a Bang hold (holdAutoGain). */
  private agHold = 0;
  private readonly sideHp = new Float32Array(4);
  private readonly hpC120: number;
  private readonly slotHp = new Float32Array(ROLE_COUNT * 4);
  private readonly slotC = new Float32Array(ROLE_COUNT);
  private readonly hatSvf = new Float32Array(4); // ic1L ic2L ic1R ic2R
  private readonly hatCoef = new Float32Array(4);
  private readonly padSvf = new Float32Array(4);
  private readonly padCoef = new Float32Array(4);
  private leadEnv = 0;
  private padDip = 0;
  // Slow Epoch filter drift: one-pole low-pass on the mix; coefficient 1 = open (identity).
  private toneC = 1;
  private toneT = 1;
  private toneK = 0;
  private toneL = 0;
  private toneR = 0;
  // stage 4
  phoneMode = false;
  private readonly lowLp = new Float32Array(2);
  private readonly harmHp = new Float32Array(4);
  private readonly lpC150: number;
  private readonly hpC150: number;
  private bassEnv = 0;
  // stage 6
  private readonly kw: [Float64Array, Float64Array];
  private readonly kwState = new Float64Array(16);
  private ms = 0;
  private readonly msK: number;
  /** Loudness trim (dB). Starts near where a typical Halcyon mix settles. */
  trimDb = -2;
  private readonly trimK: number;
  singleWire = false;

  // meters (read by the host for the Chip Report)
  lastKickTime = -1;
  kickLevel = 0;
  bassEnergy = 0;
  /** Short-term loudness after the trim (LUFS-ish). */
  loudness = -70;
  /** Measured loudness before the trim. */
  loudnessIn = -70;

  constructor(sampleRate: number) {
    this.sr = sampleRate;
    this.roleBufs = [];
    for (let i = 0; i < ROLE_COUNT * 2; i++) this.roleBufs.push(new Float32Array(QUANTUM));
    this.kLevel = 1 - Math.exp(-1 / (0.01 * sampleRate));
    this.kAtt = 1 - Math.exp(-1 / (0.0005 * sampleRate));
    this.kRel = 1 - Math.exp(-1 / (0.09 * sampleRate));
    this.kSlow = 1 - Math.exp(-1 / (0.03 * sampleRate));
    this.hpC120 = Math.exp((-2 * Math.PI * 120) / sampleRate);
    this.lpC150 = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
    this.hpC150 = Math.exp((-2 * Math.PI * 150) / sampleRate);
    // Slotting high-passes (one-pole) per role; 0 = none.
    const slotHz = [0, 70, 0, 50, 80, 0, 90, 60, 90, 110];
    for (let r = 0; r < ROLE_COUNT; r++) this.slotC[r] = slotHz[r] > 0 ? Math.exp((-2 * Math.PI * slotHz[r]) / sampleRate) : 0;
    this.svfCoef(this.hatCoef, 450, 0.7);
    this.svfCoef(this.padCoef, 1100, 0.9);
    this.kw = kWeighting(sampleRate);
    this.msK = 1 - Math.exp(-QUANTUM / (MEASURE_TC_S * sampleRate));
    this.trimK = 1 - Math.exp(-QUANTUM / (TRIM_TC_S * sampleRate));
  }

  private svfCoef(out: Float32Array, fc: number, q: number): void {
    const g = Math.tan((Math.PI * fc) / this.sr);
    const k = 1 / q;
    const a1 = 1 / (1 + g * (g + k));
    out[0] = a1;
    out[1] = g * a1;
    out[2] = g * g * a1;
    out[3] = k;
  }

  /** Stage 1: role level and mute. */
  setRole(role: number, level: number, muted: boolean): void {
    const r = role | 0;
    if (r < 0 || r >= ROLE_COUNT) return;
    this.roleLevel[r] = Number.isFinite(level) ? Math.max(0, Math.min(1.5, level)) : 1;
    this.roleMute[r] = muted ? 1 : 0;
  }

  /** A chip's role levels at source: the real ones when the bus is single-wire and can't apply them; otherwise unity, as the bus does. */
  pushRoles(chip: SoundChip | null): void {
    if (!chip || !chip.setRoleLevel) return;
    for (let r = 0; r < ROLE_COUNT; r++) chip.setRoleLevel(r, this.singleWire ? this.roleLevel[r] : 1, this.singleWire && this.roleMute[r] === 1);
  }

  /** Stage 2: duck a role (−1 = every role except kick) to `db` over `timeS`. */
  setDuck(role: number, db: number, timeS: number): void {
    const d = Number.isFinite(db) ? Math.max(-60, Math.min(0, db)) : 0;
    const g = Math.pow(10, d / 20);
    const t = Number.isFinite(timeS) ? Math.max(0.005, Math.min(10, timeS)) : 0.05;
    const k = 1 - Math.exp(-1 / (t * this.sr));
    for (let r = 0; r < ROLE_COUNT; r++) {
      if (role === -1 ? r === Role.Kick : r !== (role | 0)) continue;
      this.duckT[r] = g;
      this.duckK[r] = k;
    }
  }

  /** Hold the automatic gain from falling for `seconds` (the Bang: Op.bangHold). */
  holdAutoGain(seconds: number): void {
    const s = Number.isFinite(seconds) ? Math.max(0, Math.min(2, seconds)) : 0;
    this.agHold = Math.ceil((s * this.sr) / QUANTUM);
  }

  /** Mix low-pass: cutoff in Hz (≥ 20 kHz = open), gliding over `timeS`. */
  setTone(hz: number, timeS: number): void {
    const f = Number.isFinite(hz) ? hz : 20000;
    this.toneT = f >= 20000 ? 1 : 1 - Math.exp((-2 * Math.PI * Math.max(200, f)) / this.sr);
    const t = Number.isFinite(timeS) ? Math.max(0.01, Math.min(30, timeS)) : 1;
    this.toneK = 1 - Math.exp(-1 / (t * this.sr * 0.25));
  }

  /** Zero the role buffers before the chip renders a quantum. */
  begin(frames: number): void {
    for (let i = 0; i < this.roleBufs.length; i++) this.roleBufs[i].fill(0, 0, frames);
  }

  reset(): void {
    this.begin(QUANTUM);
    this.sideHp.fill(0);
    this.slotHp.fill(0);
    this.hatSvf.fill(0);
    this.padSvf.fill(0);
    this.lowLp.fill(0);
    this.harmHp.fill(0);
    this.kwState.fill(0);
    this.kickEnv = this.kickSlow = this.leadEnv = this.padDip = this.bassEnv = 0;
    this.duck.fill(1);
    this.duckT.fill(1);
    this.ms = 0;
    this.toneC = this.toneT = 1;
    this.toneL = this.toneR = 0;
  }

  /**
   * Stage 5 for one chip: its wet signal crossfaded with the mix by its share, ramped across the quantum from `from`.
   * A whole share is the stage alone, and no share at all doesn't run it, so a crossing's ends are exactly one chip.
   */
  private outputStage(chip: SoundChip, n: number, crunch: number, to: number, from: number): void {
    if (to <= 0 && from <= 0) return;
    const l = this.mixL;
    const r = this.mixR;
    if (to >= 1 && from >= 1) {
      chip.outputStage(l, r, 0, n, crunch);
      return;
    }
    const dl = this.dryL;
    const dr = this.dryR;
    for (let i = 0; i < n; i++) {
      dl[i] = l[i];
      dr[i] = r[i];
    }
    chip.outputStage(l, r, 0, n, crunch);
    const step = (to - from) / n;
    let w = from;
    for (let i = 0; i < n; i++) {
      w += step;
      l[i] = dl[i] + (l[i] - dl[i]) * w;
      r[i] = dr[i] + (r[i] - dr[i]) * w;
    }
  }

  /** Stages 1–6 for one quantum → mixL/mixR. `frame0` is the absolute frame of sample 0. */
  process(frames: number, frame0: number, chip: SoundChip | null, crunch: number, chipB: SoundChip | null = null, crunchB = 0, share = 1, shareB = 0): void {
    const mixL = this.mixL;
    const mixR = this.mixR;
    mixL.fill(0, 0, frames);
    mixR.fill(0, 0, frames);
    const kLev = this.kLevel;

    // ── Stage 1–3a: role buses, ducking, pump, slotting ──
    let leadPeak = 0;
    for (let r = 0; r < ROLE_COUNT; r++) {
      const L = this.roleBufs[r * 2];
      const R = this.roleBufs[r * 2 + 1];
      const target = this.singleWire ? 1 : this.roleMute[r] ? 0 : this.roleLevel[r];
      let g = this.roleGain[r];
      let dk = this.duck[r];
      const dT = this.duckT[r];
      const dK = this.duckK[r];
      const pumped = !this.singleWire && (r === Role.Bass || r === Role.Pad);
      const slotC = this.singleWire ? 0 : this.slotC[r];
      const sh = r * 4;
      let x1l = this.slotHp[sh];
      let y1l = this.slotHp[sh + 1];
      let x1r = this.slotHp[sh + 2];
      let y1r = this.slotHp[sh + 3];
      const isHat = !this.singleWire && r === Role.Hat;
      const isPad = !this.singleWire && r === Role.Pad;
      const isKick = r === Role.Kick;
      const isLead = r === Role.Lead;
      const pumpK = 1 - Math.pow(10, PUMP_DB / 20);
      for (let i = 0; i < frames; i++) {
        let l = L[i];
        let rr = R[i];
        g += (target - g) * kLev;
        dk += (dT - dk) * dK;
        let gg = g * dk;
        if (pumped) gg *= 1 - pumpK * (this.kickEnv > 0.35 ? 1 : this.kickEnv / 0.35);
        l *= gg;
        rr *= gg;
        if (slotC > 0) {
          const yl = slotC * (y1l + l - x1l);
          x1l = l;
          y1l = yl;
          const yr = slotC * (y1r + rr - x1r);
          x1r = rr;
          y1r = yr;
          l = yl;
          rr = yr;
        }
        if (isHat) {
          l = this.svfHp(this.hatSvf, 0, this.hatCoef, l);
          rr = this.svfHp(this.hatSvf, 2, this.hatCoef, rr);
        } else if (isPad && this.padDip > 0.001) {
          l -= this.svfBp(this.padSvf, 0, this.padCoef, l) * this.padDip;
          rr -= this.svfBp(this.padSvf, 2, this.padCoef, rr) * this.padDip;
        }
        if (isKick) {
          const a = (l < 0 ? -l : l) + (rr < 0 ? -rr : rr);
          this.kickEnv += (a - this.kickEnv) * (a > this.kickEnv ? this.kAtt : this.kRel);
          this.kickSlow += (this.kickEnv - this.kickSlow) * this.kSlow;
          const t = frame0 + i;
          if (this.kickEnv > 0.06 && this.kickEnv > this.kickSlow * 1.8 && t - this.lastKickAt > 0.06 * this.sr) {
            this.lastKickAt = t;
            this.lastKickTime = t;
          }
        } else if (isLead) {
          const a = (l < 0 ? -l : l) + (rr < 0 ? -rr : rr);
          if (a > leadPeak) leadPeak = a;
        }
        mixL[i] += l;
        mixR[i] += rr;
      }
      this.roleGain[r] = g;
      this.duck[r] = dk;
      this.slotHp[sh] = x1l;
      this.slotHp[sh + 1] = y1l;
      this.slotHp[sh + 2] = x1r;
      this.slotHp[sh + 3] = y1r;
    }
    this.kickLevel = this.kickEnv > 0.5 ? 1 : this.kickEnv * 2;
    // Pad dip follows the lead (−4 dB around 1.1 kHz at most).
    this.leadEnv += ((leadPeak > 0.02 ? 1 : 0) - this.leadEnv) * 0.05;
    this.padDip = this.singleWire ? 0 : this.leadEnv * 0.37;

    // ── Stage 3b: automatic gain at 1/√(voice count), mono below 120 Hz ──
    const vl = this.voiceLoad > 1 ? this.voiceLoad : 1;
    let agT = 1 / Math.sqrt(vl);
    // The Bang (Op.bangHold): every voice fires at once; don't let the voice count shrink it.
    if (this.agHold > 0) {
      this.agHold--;
      if (agT < this.autoGain) agT = this.autoGain;
    }
    this.autoGain += (agT - this.autoGain) * 0.12;
    const ag = this.autoGain;
    const c = this.hpC120;
    const sp = this.sideHp;
    const phone = this.phoneMode;
    const width = phone ? 0.6 : 1;
    const lpc = this.lpC150;
    const hpc = this.hpC150;
    const lo = this.lowLp;
    const hh = this.harmHp;
    let benv = this.bassEnv;
    for (let i = 0; i < frames; i++) {
      const l = mixL[i] * ag;
      const r = mixR[i] * ag;
      let mid = (l + r) * 0.5;
      let side = (l - r) * 0.5;
      // side high-pass (2 × one-pole) → everything under 120 Hz is mono
      const s1 = c * (sp[1] + side - sp[0]);
      sp[0] = side;
      sp[1] = s1;
      const s2 = c * (sp[3] + s1 - sp[2]);
      sp[2] = s1;
      sp[3] = s2;
      side = s2 * width;
      // low band (< 150 Hz) of the mid, for bass energy and phone-mode harmonics
      lo[0] += (mid - lo[0]) * lpc;
      lo[1] += (lo[0] - lo[1]) * lpc;
      const low = lo[1];
      const al = low < 0 ? -low : low;
      benv += (al - benv) * (al > benv ? 0.002 : 0.0004);
      if (phone) {
        // Stage 4: soft-saturate the low band and keep only the harmonics it generates (> 150 Hz).
        const x = low * 4;
        const sat = x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x);
        const h1 = hpc * (hh[1] + sat - hh[0]);
        hh[0] = sat;
        hh[1] = h1;
        const h2 = hpc * (hh[3] + h1 - hh[2]);
        hh[2] = h1;
        hh[3] = h2;
        mid += h2 * 0.22;
      }
      mixL[i] = mid + side;
      mixR[i] = mid - side;
    }
    this.bassEnv = benv;
    this.bassEnergy = benv * 4 > 1 ? 1 : benv * 4;

    // Slow Epoch filter drift (bypassed when open, so nothing changes outside it).
    if (this.toneT < 1 || this.toneC < 0.99999) {
      let tc = this.toneC;
      const tT = this.toneT;
      const tK = this.toneK;
      let tl = this.toneL;
      let tr = this.toneR;
      for (let i = 0; i < frames; i++) {
        tc += (tT - tc) * tK;
        tl += (mixL[i] - tl) * tc;
        tr += (mixR[i] - tr) * tc;
        mixL[i] = tl;
        mixR[i] = tr;
      }
      this.toneC = tc;
      this.toneL = tl;
      this.toneR = tr;
    } else this.toneC = 1;

    // ── Stage 5: chip output stage ──
    if (chip) this.outputStage(chip, frames, crunch, share, this.wetA);
    this.wetA = chip ? share : 0;
    if (chipB) this.outputStage(chipB, frames, crunchB, shareB, this.wetB);
    this.wetB = chipB ? shareB : 0;

    // ── Stage 6: loudness trim ──
    const [sh, hp] = this.kw;
    const st = this.kwState;
    let acc = 0;
    for (let ch = 0; ch < 2; ch++) {
      const buf = ch === 0 ? mixL : mixR;
      const o = ch * 8;
      // biquad 1 (shelf): x1 x2 y1 y2; biquad 2 (RLB high-pass): u1 u2 z1 z2
      let x1 = st[o];
      let x2 = st[o + 1];
      let y1 = st[o + 2];
      let y2 = st[o + 3];
      let u1 = st[o + 4];
      let u2 = st[o + 5];
      let z1 = st[o + 6];
      let z2 = st[o + 7];
      for (let i = 0; i < frames; i++) {
        const x = buf[i];
        const y = sh[0] * x + sh[1] * x1 + sh[2] * x2 - sh[3] * y1 - sh[4] * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        const z = hp[0] * y + hp[1] * u1 + hp[2] * u2 - hp[3] * z1 - hp[4] * z2;
        u2 = u1;
        u1 = y;
        z2 = z1;
        z1 = z;
        acc += z * z;
      }
      st[o] = x1;
      st[o + 1] = x2;
      st[o + 2] = y1;
      st[o + 3] = y2;
      st[o + 4] = u1;
      st[o + 5] = u2;
      st[o + 6] = z1;
      st[o + 7] = z2;
    }
    if (!(acc - acc === 0)) {
      acc = 0;
      this.kwState.fill(0);
    }
    const blockMs = acc / frames;
    this.ms += ((blockMs < RIDER_MAX_MS ? blockMs : RIDER_MAX_MS) - this.ms) * this.msK;
    const lin = this.ms > 1e-12 ? -0.691 + 10 * Math.log10(this.ms) : -120;
    this.loudnessIn = lin;
    if (lin > GATE_LUFS) {
      let want = LOUDNESS_TARGET - lin;
      want = want < TRIM_MIN_DB ? TRIM_MIN_DB : want > TRIM_MAX_DB ? TRIM_MAX_DB : want;
      this.trimDb += (want - this.trimDb) * this.trimK;
    }
    if (!(this.trimDb - this.trimDb === 0)) this.trimDb = 0;
    const tg = Math.pow(10, this.trimDb / 20);
    for (let i = 0; i < frames; i++) {
      mixL[i] *= tg;
      mixR[i] *= tg;
    }
    this.loudness = lin + this.trimDb;
  }

  private svfHp(state: Float32Array, o: number, cf: Float32Array, x: number): number {
    const ic1 = state[o];
    const ic2 = state[o + 1];
    const v3 = x - ic2;
    const v1 = cf[0] * ic1 + cf[1] * v3;
    const v2 = ic2 + cf[1] * ic1 + cf[2] * v3;
    state[o] = 2 * v1 - ic1;
    state[o + 1] = 2 * v2 - ic2;
    return x - cf[3] * v1 - v2;
  }

  private svfBp(state: Float32Array, o: number, cf: Float32Array, x: number): number {
    const ic1 = state[o];
    const ic2 = state[o + 1];
    const v3 = x - ic2;
    const v1 = cf[0] * ic1 + cf[1] * v3;
    const v2 = ic2 + cf[1] * ic1 + cf[2] * v3;
    state[o] = 2 * v1 - ic1;
    state[o + 1] = 2 * v2 - ic2;
    return v1 * cf[3];
  }
}
