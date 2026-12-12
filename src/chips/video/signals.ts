/**
 * Frame signals: the world and report readings a CPU-built video chip needs every frame, read once
 * in one place (Copper and Silt; Glyph keeps its own copy inside its rasteriser).
 *
 * Everything here is *caused*: kicks from the Governor's kick schedule and the report, flashes from
 * Deferred Flash events whose sound has landed, the Bang and the panic sweep from their events (and
 * the snapshot, which survives a chip swap), energy from the report. Nothing in here animates by
 * itself. Allocation-free in steady state.
 */
import { SH, RH, VF, EF, Evt, EVT_SLOT, SNAP_HEADER, OBJ_STRIDE, OF, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../../core/protocol';
import { HDR } from '../../memory/map';
import type { VideoFrame } from './types';
import { holdLook, sharingIds, sharingTurn } from './shared';
import { ShockRings } from './shock';
import { ViewAnchor } from './view-anchor';

/** Collisions remembered for their short flash. */
export const SIGNAL_HITS = 16;
const FLASH_SLOTS = 64;

export class FrameSignals {
  /** object id → index in the snapshot. */
  readonly idIndex = new Map<number, number>();
  n = 0;
  /** Someone has touched (or the World says it has started). False = only the breathing point. */
  started = false;
  /** Decay multiplier and motion multiplier from Hold (1, 1 when running). */
  holdDecay = 1;
  holdMotion = 1;
  hold = 0;
  /** Kick envelope 0..1 (decays ~70 ms), its age in s, its level and the line/position it came from. */
  kickEnv = 0;
  kickAge = 99;
  kickLevel = 0;
  kickY = 0;
  /** Bass energy 0..1 (report). */
  bass = 0;
  /** Smoothed overall energy 0..1 (report peak and voice sum; heat before audio). */
  energy = 0;
  /** Clipping 0..1 (smoothed). */
  clip = 0;
  pressure = 1;
  /** Pressure 4 "Crush", smoothed 0..1. */
  crush = 0;
  echoes = 0;
  /** Seconds since the Bang (99 = none recent). */
  bangAge = 99;
  /** Panic sweep age (99 = none) and centre. */
  panicAge = 99;
  panicX = 0;
  panicY = 0;
  /** Chip tick rate, Hz (60 before audio). */
  tickRate = 60;
  /** Ticks of the audio clock (or of the wall clock before audio): a counter that only time moves. */
  tick = 0;
  /** HDR.videoGlitch 0..1 and the Corruption stage 0..5. */
  glitch = 0;
  stage = 0;
  /** Pressure 3 time-sharing: sorted sharing ids, their count and the current turn. */
  readonly shareIds = new Float64Array(48);
  shareN = 0;
  turn = 0;
  /** Recent collisions: x, y, strength, wall time (ring of SIGNAL_HITS). */
  readonly hits = new Float64Array(SIGNAL_HITS * 4).fill(-99);
  wall = 0;
  /** Annihilation shock rings (22 §Collisions): collisions with b = 1 whose sound has landed. */
  readonly shock = new ShockRings();

  private flashId = new Float64Array(FLASH_SLOTS).fill(-1);
  private flashAt = new Float64Array(FLASH_SLOTS);
  private flashS = new Float32Array(FLASH_SLOTS);
  private flashCursor = 0;
  private hitCursor = 0;
  private lastKickSample = -1;
  private kickWall = -10;
  private bangWall = -10;
  private panicWall = -10;
  private holdSince = -1;
  /** The camera (26 N1): remembered positions are kept in world su and handed out in this frame's view. */
  private readonly anchor = new ViewAnchor();
  private readonly hitsW = new Float64Array(SIGNAL_HITS * 2);
  private panicWX = 0;
  private panicWY = 0;
  private kickWY = 0;

  update(f: VideoFrame): void {
    const s = f.snap;
    const rep = f.report;
    const dt = Math.max(0, Math.min(0.1, f.dt));
    this.wall = f.wall;
    const A = this.anchor.update(f.screen);
    const n = f.hasWorld ? Math.max(0, Math.min(256, s[SH.objectCount] | 0)) : 0;
    this.n = n;
    this.started = f.touched || (f.hasWorld && s[SH.started] > 0);
    this.idIndex.clear();
    for (let i = 0; i < n; i++) this.idIndex.set(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);

    const hold = f.hasWorld ? s[SH.hold] | 0 : 0;
    if (hold > 0 && this.holdSince < 0) this.holdSince = f.wall;
    if (hold === 0) this.holdSince = -1;
    const hl = holdLook(hold, this.holdSince < 0 ? 0 : f.wall - this.holdSince);
    this.hold = hold;
    this.holdDecay = hl.decay;
    this.holdMotion = hl.motion;

    // Energy (silence → 0), clipping and pressure.
    let voiceSum = 0;
    if (rep) {
      const vc = Math.min(REPORT_MAX_VOICES, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) voiceSum += Math.max(0, rep[REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE + VF.amp]);
    }
    let heat = 0;
    for (let i = 0; i < n; i++) heat += Math.max(0, s[SNAP_HEADER + i * OBJ_STRIDE + OF.temperature]);
    const target = rep ? Math.min(1, Math.max(rep[RH.peak], voiceSum * 0.25)) : Math.min(1, heat * 0.15);
    this.energy += (target - this.energy) * Math.min(1, dt * (target > this.energy ? 8 : 0.9));
    if (this.energy < 1e-4) this.energy = 0;
    const clip = rep ? Math.min(1, rep[RH.clipping] * 0.6 + Math.max(0, rep[RH.gainReduction]) / 12) : 0;
    this.clip += (clip - this.clip) * Math.min(1, dt * (clip > this.clip ? 20 : 3));
    this.pressure = rep ? Math.max(1, Math.min(4, rep[RH.pressure] | 0)) : 1;
    this.crush += ((this.pressure >= 4 ? 1 : 0) - this.crush) * Math.min(1, dt * (this.pressure >= 4 ? 6 : 1.5));
    this.bass = rep ? Math.max(0, Math.min(1, rep[RH.bassEnergy])) : 0;
    this.echoes = rep ? Math.max(0, Math.min(4, rep[RH.echoCount])) : 0;
    this.tickRate = rep && rep[RH.tickRate] > 0 ? Math.min(240, rep[RH.tickRate]) : 60;
    const t = Number.isFinite(f.time) ? f.time : f.wall;
    this.tick = Math.floor(t * this.tickRate);

    // Corruption, as Working Memory shows it (rule 9: chips only ever see damage through memory).
    const mem = f.memory;
    this.glitch = mem ? Math.min(1, (mem[HDR.videoGlitch] ?? 0) / 255) : 0;
    const snapStage = f.hasWorld ? s[SH.corruptionStage] | 0 : 0;
    this.stage = Math.max(0, Math.min(5, Math.max(snapStage, mem ? (mem[HDR.corruptionStage] ?? 0) % 6 : 0)));

    // Time-sharing turns (Pressure 3), slowed for Safe Light.
    this.shareN = sharingIds(rep, this.shareIds);
    this.turn = sharingTurn(f.time, f.wall, this.tickRate, f.safeLight ? 2.5 : 6, this.shareN);

    this.events(f);
    this.shock.update(f.fired, f.wall, f.reducedMotion, f.screen);

    // Kick: from the Governor's schedule (snapshot) and the chip's own transient (report).
    const sr = f.sampleRate > 0 ? f.sampleRate : 48000;
    const kickT = Math.max(rep ? rep[RH.lastKickTime] : -1, f.hasWorld ? s[SH.lastKickTime] : -1);
    if (kickT > this.lastKickSample && (Number.isNaN(f.sample) || kickT <= f.sample + sr * 0.004)) {
      this.lastKickSample = kickT;
      const age = Number.isNaN(f.sample) ? 0 : Math.max(0, (f.sample - kickT) / sr);
      if (age < 0.15) {
        this.kickWall = f.wall - age;
        this.kickLevel = rep && rep[RH.kickLevel] > 0 ? Math.min(1, rep[RH.kickLevel]) : 0.8;
        const ai = this.idIndex.get(s[SH.anchorId]);
        this.kickWY = A.toWorldY(ai !== undefined ? s[SNAP_HEADER + ai * OBJ_STRIDE + OF.y] : 0);
      }
    }
    // Remembered positions, in this frame's view (exactly as captured while the field is closed).
    this.kickY = A.toViewY(this.kickWY);
    this.panicX = A.toViewX(this.panicWX);
    this.panicY = A.toViewY(this.panicWY);
    for (let h = 0; h < SIGNAL_HITS; h++) {
      if (this.hits[h * 4 + 3] < 0) continue;
      this.hits[h * 4] = A.toViewX(this.hitsW[h * 2]);
      this.hits[h * 4 + 1] = A.toViewY(this.hitsW[h * 2 + 1]);
    }
    this.kickAge = f.wall - this.kickWall;
    this.kickEnv = this.kickAge >= 0 && this.kickAge < 0.45 ? this.kickLevel * Math.exp(-this.kickAge / 0.07) : 0;
    this.bangAge = f.wall - this.bangWall;
    this.panicAge = f.wall - this.panicWall;
  }

  private events(f: VideoFrame): void {
    const ev = f.fired;
    const d = ev.data;
    const s = f.snap;
    for (let e = 0; e < ev.count; e++) {
      const o = e * EVT_SLOT;
      const type = d[o + EF.type];
      const st = Math.max(0, Math.min(1.5, d[o + EF.strength]));
      if (type === Evt.flash) {
        const k = this.flashCursor;
        this.flashCursor = (k + 1) % FLASH_SLOTS;
        this.flashId[k] = d[o + EF.id];
        this.flashAt[k] = f.wall;
        this.flashS[k] = st;
      } else if (type === Evt.collision || type === Evt.edgeHit || type === Evt.fuse || type === Evt.split) {
        const oi = this.idIndex.get(d[o + EF.id]);
        const h = this.hitCursor;
        this.hitCursor = (h + 1) % SIGNAL_HITS;
        this.hits[h * 4] = type === Evt.collision || oi === undefined ? d[o + EF.x] : s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x];
        this.hits[h * 4 + 1] = type === Evt.collision || oi === undefined ? d[o + EF.y] : s[SNAP_HEADER + oi * OBJ_STRIDE + OF.y];
        this.hitsW[h * 2] = this.anchor.toWorldX(this.hits[h * 4]);
        this.hitsW[h * 2 + 1] = this.anchor.toWorldY(this.hits[h * 4 + 1]);
        this.hits[h * 4 + 2] = type === Evt.fuse || type === Evt.split ? 0.8 : st;
        this.hits[h * 4 + 3] = f.wall;
      } else if (type === Evt.bang) {
        if (f.wall > this.bangWall + 0.5) this.bangWall = f.wall;
      } else if (type === Evt.panicSweep) {
        this.panicWall = f.wall;
        this.panicWX = this.anchor.toWorldX(d[o + EF.x] || 0);
        this.panicWY = this.anchor.toWorldY(d[o + EF.y] || 0);
      }
    }
    // The Bang from the snapshot too (the event can be missed across a chip swap).
    const bt = f.hasWorld ? s[SH.bangTime] : 0;
    if (bt > 0 && !Number.isNaN(f.sample)) {
      const age = (f.sample - bt) / (f.sampleRate || 48000);
      if (age >= 0 && age < 2 && f.wall - age > this.bangWall + 0.5) this.bangWall = f.wall - age;
    }
  }

  /** Deferred Flash level of an object 0..1.5 (decays ~140 ms from the moment its sound landed). */
  flash(id: number): number {
    let best = 0;
    for (let k = 0; k < FLASH_SLOTS; k++) {
      if (this.flashId[k] !== id) continue;
      const age = this.wall - this.flashAt[k];
      if (age < 0 || age > 0.6) continue;
      const v = this.flashS[k] * Math.exp(-age / 0.14);
      if (v > best) best = v;
    }
    return best;
  }
}

/** Small deterministic hash → 0..1 (per-line / per-pixel noise that changes only when its inputs do). */
export function hash01(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
