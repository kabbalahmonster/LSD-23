/**
 * The per-frame world facts every pixel-or-line chip reads the same way (Prism, Cathode, and the chips after
 * them): when the kick landed, whether a Bang or panic sweep is running, Hold, the master energy that drives
 * "light settles into darkness", clipping, Pressure 4, and which objects just flashed. Glyph and Nebula predate
 * it and keep their own copies of the same rules; the numbers here follow Glyph's, so the chips agree.
 *
 * Pure (no GL, no DOM). Allocation-free in steady state apart from the id map.
 */
import { SH, OF, EF, Evt, EVT_SLOT, RH, VF, SNAP_HEADER, OBJ_STRIDE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../../core/protocol';
import { Kind } from '../../core/types';
import type { VideoFrame } from './types';
import { holdLook } from './shared';
import { ViewAnchor } from './view-anchor';

/** A fired event, already resolved to the object's interpolated position (for chip-specific bursts). */
export type EventSink = (type: number, x: number, y: number, strength: number, id: number, kind: number) => void;

const FLASHES = 64;

export class WorldRead {
  /** Object id → snapshot index, this frame. */
  readonly idIndex = new Map<number, number>();
  n = 0;
  started = false;
  hold = 0;
  /** Hold look: decay multiplier (light hangs) and motion multiplier (frozen). */
  decayMul = 1;
  motionMul = 1;
  /** Smoothed master energy 0..1 (peak and summed voice amplitude; temperature before audio). */
  energy = 0;
  /** Clipping, 0..1 (RGB split / misconvergence at the screen edges). */
  clip = 0;
  pressure = 1;
  /** Pressure 4 "Crush", eased 0..1. */
  collapse = 0;
  /** Amplitude-weighted harshness of everything sounding, 0..1. */
  harsh = 0;
  bassEnergy = 0;
  kickWall = -10;
  kickLevel = 0;
  /** Where the kick came from (the anchor Pulsar, else the centre). */
  kickX = 0;
  kickY = 0;
  bangWall = -10;
  panicWall = -10;
  panicX = 0;
  panicY = 0;
  /** Audio decay → how long light lingers, s (07 Background). */
  tau = 0.1;
  private holdSince = -1;
  private lastKickSample = -1;
  /** The camera (26 N1): remembered positions are kept in world su and handed out in this frame's view. */
  private readonly anchor = new ViewAnchor();
  private kickWX = 0;
  private kickWY = 0;
  private panicWX = 0;
  private panicWY = 0;
  private flashId = new Float64Array(FLASHES).fill(-1);
  private flashAt = new Float64Array(FLASHES);
  private flashS = new Float32Array(FLASHES);
  private flashCursor = 0;
  private wall = 0;

  /**
   * Read one frame. `sink` receives every fired event whose sound has landed (positions resolved to the
   * interpolated object where it still exists).
   */
  update(f: VideoFrame, sink?: EventSink): void {
    const A = this.anchor.update(f.screen);
    const s = f.snap;
    const rep = f.report;
    const dt = f.dt;
    this.wall = f.wall;
    const n = f.hasWorld ? Math.min(256, s[SH.objectCount] | 0) : 0;
    this.n = n;
    this.started = f.touched || (f.hasWorld && s[SH.started] > 0);
    this.idIndex.clear();
    for (let i = 0; i < n; i++) this.idIndex.set(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);

    this.hold = f.hasWorld ? s[SH.hold] | 0 : 0;
    if (this.hold > 0 && this.holdSince < 0) this.holdSince = f.wall;
    if (this.hold === 0) this.holdSince = -1;
    const hl = holdLook(this.hold, this.holdSince < 0 ? 0 : f.wall - this.holdSince);
    this.decayMul = hl.decay;
    this.motionMul = hl.motion;

    const el = f.hasWorld ? s[SH.elasticity] : 0.5;
    const echoes = rep ? Math.min(4, rep[RH.echoCount]) : 0;
    this.tau = 0.05 + 0.18 * el * el + 0.04 * echoes;

    let voiceSum = 0;
    let harshW = 0;
    let harshSum = 0;
    if (rep) {
      const vc = Math.min(REPORT_MAX_VOICES, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) {
        const b = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
        const a = Math.max(0, Math.min(1, rep[b + VF.amp]));
        voiceSum += a;
        harshW += a;
        harshSum += a * Math.max(0, Math.min(1, rep[b + VF.harsh]));
      }
    }
    let heatSum = 0;
    for (let i = 0; i < n; i++) heatSum += s[SNAP_HEADER + i * OBJ_STRIDE + OF.temperature];
    const target = rep ? Math.min(1, Math.max(rep[RH.peak], voiceSum * 0.25)) : Math.min(1, heatSum * 0.15);
    this.energy += (target - this.energy) * Math.min(1, dt * (target > this.energy ? 8 : 0.9));
    const hT = harshW > 0.02 ? harshSum / harshW : 0;
    this.harsh += (hT - this.harsh) * Math.min(1, dt * 6);
    const clip = rep ? Math.min(1, rep[RH.clipping] * 0.6 + Math.max(0, rep[RH.gainReduction]) / 12) : 0;
    this.clip += (clip - this.clip) * Math.min(1, dt * (clip > this.clip ? 20 : 3));
    this.pressure = rep ? rep[RH.pressure] | 0 : 1;
    this.collapse += ((this.pressure >= 4 ? 1 : 0) - this.collapse) * Math.min(1, dt * (this.pressure >= 4 ? 6 : 1.5));
    this.bassEnergy = rep ? Math.max(0, Math.min(1, rep[RH.bassEnergy])) : 0;

    // Kick: the report's transient (or the Governor's schedule), only once its sound is audible.
    const sr = f.sampleRate > 0 ? f.sampleRate : 48000;
    const kickT = Math.max(rep ? rep[RH.lastKickTime] : -1, f.hasWorld ? s[SH.lastKickTime] : -1);
    if (kickT > this.lastKickSample && (Number.isNaN(f.sample) || kickT <= f.sample + sr * 0.004)) {
      this.lastKickSample = kickT;
      const age = Number.isNaN(f.sample) ? 0 : Math.max(0, (f.sample - kickT) / sr);
      if (age < 0.15) {
        this.kickWall = f.wall - age;
        this.kickLevel = rep && rep[RH.kickLevel] > 0 ? Math.min(1, rep[RH.kickLevel]) : 0.8;
        const ai = this.idIndex.get(s[SH.anchorId]);
        this.kickWX = A.toWorldX(ai !== undefined ? s[SNAP_HEADER + ai * OBJ_STRIDE + OF.x] : 0);
        this.kickWY = A.toWorldY(ai !== undefined ? s[SNAP_HEADER + ai * OBJ_STRIDE + OF.y] : 0);
      }
    }

    // Events whose sound has landed.
    const ev = f.fired;
    for (let e = 0; e < ev.count; e++) {
      const o = e * EVT_SLOT;
      const d = ev.data;
      const type = d[o + EF.type];
      const st = Math.max(0, Math.min(1.5, d[o + EF.strength]));
      const id = d[o + EF.id];
      const oi = this.idIndex.get(id);
      const ob = oi !== undefined ? SNAP_HEADER + oi * OBJ_STRIDE : -1;
      const x = ob >= 0 ? s[ob + OF.x] : d[o + EF.x];
      const y = ob >= 0 ? s[ob + OF.y] : d[o + EF.y];
      let kind = ob >= 0 ? s[ob + OF.kind] : d[o + EF.kind];
      if (!(kind >= 0 && kind < 8)) kind = Kind.Pulse;
      if (type === Evt.flash) {
        const k = this.flashCursor;
        this.flashCursor = (k + 1) % FLASHES;
        this.flashId[k] = id;
        this.flashAt[k] = f.wall;
        this.flashS[k] = st;
      } else if (type === Evt.bang) {
        if (f.wall > this.bangWall + 0.5) {
          this.bangWall = f.wall;
          sink?.(type, 0, 0, 1, id, kind | 0);
        }
        continue;
      } else if (type === Evt.panicSweep) {
        this.panicWall = f.wall;
        this.panicWX = A.toWorldX(d[o + EF.x] || 0);
        this.panicWY = A.toWorldY(d[o + EF.y] || 0);
      }
      // Collisions happen where they happened, not where the object has gone since.
      if (type === Evt.collision) sink?.(type, d[o + EF.x], d[o + EF.y], st, id, kind | 0);
      else sink?.(type, x, y, st, id, kind | 0);
    }
    // The Bang from the snapshot too (the event can be missed across a chip swap).
    const bt = f.hasWorld ? s[SH.bangTime] : 0;
    if (bt > 0 && !Number.isNaN(f.sample)) {
      const age = (f.sample - bt) / sr;
      if (age >= 0 && age < 2 && f.wall - age > this.bangWall + 0.5) {
        this.bangWall = f.wall - age;
        sink?.(Evt.bang, 0, 0, 1, -1, Kind.Pulse);
      }
    }
    // Remembered positions, in this frame's view (exactly as captured while the field is closed).
    this.kickX = A.toViewX(this.kickWX);
    this.kickY = A.toViewY(this.kickWY);
    this.panicX = A.toViewX(this.panicWX);
    this.panicY = A.toViewY(this.panicWY);
  }

  /** The kick's envelope now: level × fast decay (0 when no kick is ringing). */
  kickEnv(tauS = 0.07): number {
    const a = this.wall - this.kickWall;
    return a >= 0 && a < 0.5 ? this.kickLevel * Math.exp(-a / tauS) : 0;
  }

  get kickAge(): number {
    return this.wall - this.kickWall;
  }

  get bangAge(): number {
    return this.wall - this.bangWall;
  }

  get panicAge(): number {
    return this.wall - this.panicWall;
  }

  /** How strongly object `id` is flashing now (Deferred Flash: its sound just landed). */
  flashLevel(id: number): number {
    let best = 0;
    for (let k = 0; k < FLASHES; k++) {
      if (this.flashId[k] !== id) continue;
      const age = this.wall - this.flashAt[k];
      if (age < 0 || age > 0.6) continue;
      best = Math.max(best, this.flashS[k] * Math.exp(-age / 0.14));
    }
    return best;
  }
}

/** Small deterministic hash → 0..1 (Corruption choices that must hold still between frames). */
export function hash01(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Pitch (Hz) → octaves above 55 Hz, clamped 0..5 (0 for unpitched or before audio). */
export function pitchOctaves(hz: number): number {
  if (!(hz > 20)) return 0;
  return Math.max(0, Math.min(5, Math.log2(hz / 55)));
}
