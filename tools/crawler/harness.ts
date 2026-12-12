/**
 * Full-stack offline harness: the real SimCore (World + Governor) and the real socket host
 * (OfflineRenderer → SocketHost → chip → bus → limiter) in lockstep, exactly as the live threads run:
 *
 *   - The Sim steps until it is `lookahead` ahead of the audio frame (the Sim Worker's 30 ms lead).
 *   - The Governor writes socket requests straight into the host's Note ring, in WRITE order (not
 *     sorted), so ring-order effects are exercised as live. A tee logs every request for the audits.
 *   - The host's Chip Report reaches SimCore through the real `reportSim` triple buffer.
 *   - Both sides share one Working Memory, as they do with SharedArrayBuffer.
 *
 * Scripts are lists of player Intents at musical positions (beats after the first touch).
 * This is the seed of the Combo Crawler (24 §The Combo Crawler): `runCombo(style, chip, script)`
 * returns one row of checks; `tools/crawler/run.ts` loops it over Styles × chips.
 *
 * Not shipped code: allocation here is fine.
 */
import { OfflineRenderer, loudnessLufs, scan } from '../../src/audio/offline';
import { RingRequestWriter } from '../../src/core/writers';
import { Evt, Intent, Op, RH } from '../../src/core/protocol';
import type { FlashWriter, RequestWriter } from '../../src/core/sim-contract';
import { Kind, Law, Macro, Role, ROLE_COUNT, SoundChipId, Tier } from '../../src/core/types';
import { SimCore } from '../../src/world/sim-core';
import { Governor } from '../../src/governor/governor';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { QUANTUM } from '../../src/audio/quantum';
import { isSoundChipBuilt, SOUND_CHIP_INSTALLERS, soundChipRanges } from '../../src/chips/sound';
import type { UnitPool } from '../../src/audio/pool';
import type { SoundChip } from '../../src/audio/socket';
import type { RomInstaller } from '../../src/memory/working-memory';
import { LIMITER_CEILING } from '../../src/safety/limiter';
import { LOUDNESS_TARGET } from '../../src/audio/bus';
import { dimensionBySlot } from '../../src/data/dimensions';
import { BUILT_CHIPS } from '../../src/app/chips';
import { STYLES } from '../../src/data/styles';
import { G, decBpm, patternHasSteps, readStep } from '../../src/governor/tables';
import { LeashLevel } from '../../src/memory/corruption';

// ───────────────────────────── Scripts ─────────────────────────────

export interface ScriptStep {
  /** Beats after the first touch. */
  beat: number;
  code: number;
  payload: number[];
  source?: number;
  handle?: number;
}
export type Script = ScriptStep[];

/** Tiny builder for readable scripts. Coordinates in su, centre origin. */
export class ScriptBuilder {
  readonly steps: Script = [];
  private handle = 1;
  /** Gestures that start at or after this beat are left out whole (see `quietFrom`). */
  private cutoff = Infinity;
  private skipping = false;
  /** Leave out every gesture that starts at or after `beat` (a Panic is always kept). */
  quietFrom(beat: number): this {
    this.cutoff = beat;
    return this;
  }
  /** A gesture starts: all its steps are kept or left out together. */
  private begin(beat: number): void {
    this.skipping = beat >= this.cutoff;
  }
  private at(beat: number, code: number, payload: number[], handle = 0, source = 0): this {
    if (this.skipping) return this;
    this.steps.push({ beat, code, payload, handle, source });
    return this;
  }
  tap(beat: number, x: number, y: number, s = 1, source = 0): this {
    this.begin(beat);
    return this.at(beat, Intent.createPulse, [x, y, s], 0, source);
  }
  pulsar(beat: number, x: number, y: number, rate = -1): this {
    this.begin(beat);
    return this.at(beat, Intent.createPulsar, [x, y, rate]);
  }
  /** Charge a Mass and release it: still (parks), or thrown with (vx, vy). */
  mass(beat: number, x: number, y: number, r: number, vx = 0, vy = 0, holdBeats = 0.5): this {
    this.begin(beat);
    const h = this.handle++;
    this.at(beat, Intent.beginMass, [x, y, r * 0.5], h);
    this.at(beat + holdBeats * 0.5, Intent.growMass, [x, y, r], h);
    return this.at(beat + holdBeats, Intent.releaseMass, [x, y, r, vx, vy, 0], h);
  }
  stream(beat: number, pts: [number, number][], beatsPerPoint = 0.125): this {
    this.begin(beat);
    const h = this.handle++;
    this.at(beat, Intent.beginStream, pts[0], h);
    for (let i = 1; i < pts.length - 1; i++) this.at(beat + i * beatsPerPoint, Intent.extendStream, pts[i], h);
    return this.at(beat + (pts.length - 1) * beatsPerPoint, Intent.endStream, pts[pts.length - 1], h);
  }
  string(beat: number, x1: number, y1: number, x2: number, y2: number): this {
    this.begin(beat);
    return this.at(beat, Intent.createString, [x1, y1, x2, y2]);
  }
  sparks(beat: number, x: number, y: number, vx: number, vy: number, count: number): this {
    this.begin(beat);
    return this.at(beat, Intent.createSparks, [x, y, vx, vy, count]);
  }
  voidAt(beat: number, x: number, y: number, r: number): this {
    this.begin(beat);
    const h = this.handle++;
    this.at(beat, Intent.beginVoid, [x, y, r * 0.5], h);
    return this.at(beat + 0.25, Intent.endVoid, [x, y, r], h);
  }
  /** Strike object by creation order: resolved at run time (n-th object of `kind`). */
  strikeNth(beat: number, kind: number, n: number, s = 1, source = 0): this {
    this.begin(beat);
    return this.at(beat, Intent.strikeObject, [-(1000 + kind * 100 + n), s], 0, source);
  }
  crunch(beat: number, releaseBeat: number): this {
    this.begin(beat);
    this.at(beat, Intent.beginCrunch, []);
    return this.at(releaseBeat, Intent.releaseCrunch, []);
  }
  hold(beat: number, releaseBeat: number): this {
    this.begin(beat);
    this.at(beat, Intent.hold, []);
    return this.at(releaseBeat, Intent.releaseHold, []);
  }
  panic(beat: number): this {
    this.skipping = false;
    return this.at(beat, Intent.panic, []);
  }
  leash(beat: number, v: number): this {
    this.begin(beat);
    return this.at(beat, Intent.setMacro, [Macro.Leash, v]);
  }
  macro(beat: number, id: number, v: number): this {
    this.begin(beat);
    return this.at(beat, Intent.setMacro, [id, v]);
  }
  intent(beat: number, code: number, payload: number[], source = 0): this {
    this.begin(beat);
    return this.at(beat, code, payload, 0, source);
  }
  build(): Script {
    return this.steps.slice().sort((a, b) => a.beat - b.beat);
  }
}

/** The quiet bars after the standard performance's Panic (23 bars: the Panic is on beat 80 of 92). */
export const QUIET_BARS = 3;
/** The standard performance's gestures run to here (beats); a Panic 3 bars before the end of a run this long or longer cuts nothing. */
const PERFORMANCE_BEATS = 74;
/**
 * Extra bars a run of the standard script needs for its quiet end (`quietEnd`): 0 when the Panic already comes after
 * the whole performance (23 bars), else QUIET_BARS.
 */
export function quietTailBars(bars: number): number {
  return bars * 4 - QUIET_BARS * 4 >= PERFORMANCE_BEATS ? 0 : QUIET_BARS;
}

/**
 * The standard performance: every kind of matter and every gesture, ending in a Panic 3 bars before the end (23 bars
 * in 4/4). The gestures run to bar 19, so a shorter run cuts the performance off part-way and its Panic lands in the
 * middle of it, with the world still busy when the run stops.
 *
 * `quietEnd` (the Combo Crawler) makes any length end the way the 23-bar run does: the performance for `bars` bars,
 * then the Panic, then QUIET_BARS quiet bars, in which the leak check means something. When the Panic would cut the
 * performance short it goes at the end of the `bars` bars instead, nothing starts after it, and the caller runs
 * `quietTailBars(bars)` more bars. At 23 bars the script is unchanged. (The other callers keep the busy short version
 * their goldens and comparisons were made with.)
 */
export function standardScript(bars = 23, park = 1, quietEnd = false): Script {
  const b = new ScriptBuilder();
  const end = bars * 4;
  const panicAt = quietEnd && quietTailBars(bars) > 0 ? end : Math.max(8, end - 12);
  if (quietEnd) b.quietFrom(panicAt);
  b.tap(0, 0.1, 0.05);
  // The reference performance was written for parking ("space is time"): it pins PARK on, so the crawl
  // baseline and every panel test that compares against it stay meaningful. PARK off (the shipped
  // default) is covered by the world, impact and Bang tests, and by `npm run crawl -- --park off`.
  b.intent(0, Intent.setLaw, [Law.Park, park]);
  b.pulsar(0.5, 0, 0);
  b.tap(1.5, -0.4, 0.2);
  b.tap(2.5, 0.4, -0.1);
  b.mass(2, 0.3, 0.1, 0.05);
  b.mass(4, -0.3, -0.2, 0.12);
  b.string(6, -0.7, 0.3, -0.25, 0.36);
  b.stream(8, [[-0.6, -0.3], [-0.4, -0.2], [-0.2, -0.1], [0, 0], [0.2, 0.05], [0.4, 0.1]]);
  b.sparks(10, 0.5, -0.2, 0.3, 0.4, 12);
  // Free Mass flicked into the right edge: tom.
  b.mass(12, 0.6, 0.0, 0.04, 2.5, 0);
  // Collisions at three impulse bands: heavy (kick), medium (snare), light (clang).
  b.mass(14, -0.75, -0.42, 0.08, 3, 0);
  b.mass(14, -0.05, -0.42, 0.08, -3, 0);
  b.mass(16, -0.75, 0.42, 0.06, 1.2, 0);
  b.mass(16, -0.1, 0.42, 0.06, -1.2, 0);
  b.mass(18, 0.25, -0.35, 0.03, 0.25, 0);
  b.mass(18, 0.45, -0.35, 0.03, -0.25, 0);
  b.strikeNth(20, Kind.Mass, 0);
  b.strikeNth(20.5, Kind.String, 0);
  // A Void, and a Mass thrown into it: rim memory.
  b.voidAt(22, 0.55, 0.3, 0.08);
  b.mass(24, 0.55, -0.1, 0.03, 0, 1.4);
  b.tap(26, 0.2, 0.3);
  b.tap(27, -0.2, -0.3);
  b.hold(28, 30);
  b.strikeNth(32, Kind.Mass, 1);
  b.crunch(36, 38);
  // After the Bang: Drift, Feral and back.
  b.leash(44, 0.66);
  for (let k = 0; k < 8; k++) b.tap(45 + k, -0.6 + k * 0.15, -0.4 + k * 0.1);
  b.leash(54, 1);
  b.sparks(55, -0.2, 0.2, -0.3, 0.2, 10);
  b.leash(60, 0.33);
  b.mass(62, 0.1, 0.2, 0.05);
  b.stream(64, [[0.6, -0.3], [0.5, -0.1], [0.4, 0.1], [0.3, 0.3]]);
  for (let k = 0; k < 8; k++) b.strikeNth(66 + k, Kind.Mass, k % 3);
  b.panic(panicAt);
  return b.build();
}

/** The crowded script: fill the world past the 23 units (24 §Under Pressure). `quietEnd` as for the standard one. */
export function crowdedScript(leash = 0.33, bars = 12, quietEnd = false): Script {
  const b = new ScriptBuilder();
  if (quietEnd) b.quietFrom(bars * 4 - 4);
  b.tap(0, 0, 0);
  b.pulsar(0.25, 0, 0);
  b.leash(0.5, leash);
  // PARK on: a stress scene needs every Mass held in place (with PARK off they'd fall together and fuse).
  b.intent(0.5, Intent.setLaw, [Law.Park, 1]);
  // 23 Full Masses on a grid that never touches (so none fuse), skipping the anchor at the centre.
  let placed = 0;
  for (let row = 0; row < 4 && placed < 23; row++) {
    for (let col = 0; col < 7 && placed < 23; col++) {
      const x = -0.75 + col * 0.25;
      const y = -0.36 + row * 0.24;
      if (Math.abs(x) < 0.15 && Math.abs(y) < 0.15) continue;
      b.mass(1 + placed * 0.25, x, y, 0.095, 0, 0, 0.2);
      placed++;
    }
  }
  for (let i = 0; i < 12; i++) b.string(8 + i * 0.25, -0.85 + i * 0.14, 0.47, -0.8 + i * 0.14, 0.49);
  for (let i = 0; i < 8; i++) {
    const y = -0.45 + i * 0.03;
    b.stream(11 + i * 0.5, [[-0.85, y], [-0.7, y + 0.02], [-0.55, y]], 0.125);
  }
  // Three Voids (held Thin voices) at the edges, clear of the grid.
  b.voidAt(15, -0.86, 0.0, 0.05).voidAt(15.5, 0.86, 0.0, 0.05).voidAt(16, 0.86, -0.45, 0.04);
  for (let k = 0; k < 8; k++) b.sparks(16 + k, 0.7, -0.3, -0.4, 0.4, 16);
  for (let k = 0; k < 16; k++) b.strikeNth(20 + k, Kind.Mass, k % 23);
  b.panic(bars * 4 - 4);
  return b.build();
}

// ───────────────────────────── Chips ─────────────────────────────

/** What the audits need from a built chip (Halcyon, Sparrow): its pool and a few diagnostics. */
export interface AuditableChip extends SoundChip {
  pool: UnitPool;
  unitsInUse(): number;
  voiceCount(): number;
  has(id: number): boolean;
}
export const auditable = (c: SoundChip): c is AuditableChip => 'pool' in c && typeof (c as AuditableChip).has === 'function';

/** ROM installers with `chip`'s tables in socket A's half (cleared first). */
export function installersFor(chip: number): RomInstaller[] {
  const inst = SOUND_CHIP_INSTALLERS[chip];
  if (!inst || chip === SoundChipId.Halcyon) return ROM_INSTALLERS;
  return [
    ...ROM_INSTALLERS,
    (rom) => {
      for (const [a, b] of soundChipRanges(0)) rom.fill(0, a, b);
      inst(rom, 0);
    },
  ];
}

// ───────────────────────────── Request log ─────────────────────────────

/** Tees every request into the host's Note ring and a log for the audits. */
export class TeeWriter implements RequestWriter {
  readonly ring: RingRequestWriter;
  /** op, time, id, f0..f6 */
  readonly log: number[][] = [];
  late = 0;
  /** op, lateness in samples (first 64). */
  readonly lateLog: number[][] = [];
  frameNow = 0;
  /** Drop the Governor's socket-A chip installs (the crawler pins one chip per row). */
  pinChip = false;
  constructor(ring: RingRequestWriter, private readonly keep: boolean) {
    this.ring = ring;
  }
  private note(op: number, time: number, id: number, f: number[]): void {
    if (time >= 0 && time < this.frameNow) {
      this.late++;
      if (this.lateLog.length < 64) this.lateLog.push([op, Math.round(this.frameNow - time), id, Math.round(this.frameNow), ...f.slice(0, 3)]);
    }
    if (this.keep) this.log.push([op, time, id, ...f]);
  }
  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket = 0): void {
    this.note(Op.claim, time, id, [tier, priority, role, keeper ? 1 : 0, visitor ? 1 : 0, 0, socket]);
    this.ring.claim(time, id, tier, priority, role, keeper, visitor, socket);
  }
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul = 1, attackSoft = 0): void {
    this.note(Op.strike, time, id, [role, pitchHz, strength, pan, echo ? 1 : 0, decayMul, attackSoft]);
    this.ring.strike(time, id, role, pitchHz, strength, pan, echo, decayMul, attackSoft);
  }
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide = 0): void {
    this.note(Op.sustain, time, id, [pitchHz, level, harshness, pan, glide]);
    this.ring.sustain(time, id, pitchHz, level, harshness, pan, glide);
  }
  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void {
    this.note(Op.couple, time, idA, [idB, depth, durationS]);
    this.ring.couple(time, idA, idB, depth, durationS);
  }
  release(time: number, id: number): void {
    this.note(Op.release, time, id, []);
    this.ring.release(time, id);
  }
  setLevel(time: number, roleBus: number, level: number, muted: boolean): void {
    this.note(Op.setLevel, time, -1, [roleBus, level, muted ? 1 : 0]);
    this.ring.setLevel(time, roleBus, level, muted);
  }
  system(time: number, op: number, id: number, ...fields: number[]): void {
    if (this.pinChip && op === Op.installChip && (fields[0] | 0) === 0) return;
    this.note(op, time, id, fields);
    this.ring.system(time, op, id, ...fields);
  }
}

class EventCounter implements FlashWriter {
  readonly counts = new Map<number, number>();
  readonly times = new Map<number, number[]>();
  flashes = 0;
  flash(): void {
    this.flashes++;
  }
  event(type: number, time: number): void {
    this.counts.set(type, (this.counts.get(type) ?? 0) + 1);
    if (type === Evt.bang || type === Evt.swallow || type === Evt.holdChanged || type === Evt.panicSweep) {
      const l = this.times.get(type) ?? [];
      l.push(time);
      this.times.set(type, l);
    }
  }
}

// ───────────────────────────── Harness ─────────────────────────────

export interface HarnessOptions {
  /** Dimension slot 1..23 (its Style, laws and macros); default 5 (Nursery). */
  slot?: number;
  /** Sound chip id (default Halcyon). Unbuilt chips resolve to Halcyon until they land. */
  chip?: number;
  sampleRate?: number;
  seed?: number;
  w?: number;
  h?: number;
  /** Sim lead over audio in seconds (Sim Worker: 30 ms). */
  lookahead?: number;
  /** Keep the request log (audits). Default true. */
  log?: boolean;
  /** Keep the stereo output. Default true. */
  keepAudio?: boolean;
  /** Override the Leash after the Dimension loads. */
  leash?: number;
  /** Keep `chip` installed whatever the Dimension asks for (default true). */
  pinChip?: boolean;
  /** Force a Corruption stage for the whole run (CorruptionEngine.setStage). */
  corruptionStage?: number;
  /** Daughterboard (15): this chip in socket B too, and `split` units on socket A. Seated through the Governor, like a Cartridge. */
  chipB?: number;
  split?: number;
}

/** Called once when the run reaches `beat` (beats after the first touch). */
export interface RunHook {
  beat: number;
  fn: (h: Harness) => void;
}

export interface KickCheck {
  t: number;
  s: number;
  crush: boolean;
  heard: boolean;
  keeper: boolean;
  shakable: boolean;
}

/**
 * Bars a kick still counts as shakable after the Leash tightens or Corruption stops: what's already damaged has
 * to heal first (under a second at Glitch's quarter rate; two bars is a margin).
 */
export const SHAKE_LINGER_BARS = 2;
/** At Drift a shaken Keeper may lose kicks, but this share must still be heard… */
export const SHAKEN_MIN_HEARD = 0.75;
/** …and no silent stretch may reach this long: damage always heals (rule 9). */
export const SHAKEN_MAX_SILENT_BARS = 2;

/** The verdict on the Keeper's kick (24 Not silent, 13 §How the Leash contains it). */
export interface KeeperVerdict {
  /** Keeper kicks Corruption couldn't reach, and how many were heard: every one must be. */
  protectedKicks: number;
  protectedHeard: number;
  /** Keeper kicks at Drift or looser with Corruption at stage 2+ ("the Keeper can be shaken"). */
  shakenKicks: number;
  shakenHeard: number;
  /** Longest run of unheard shakable kicks, in bars. */
  longestSilentBars: number;
  ok: boolean;
}

export function keeperVerdict(kicks: readonly KickCheck[], samplesPerBar: number): KeeperVerdict {
  const k = kicks.filter((x) => x.keeper);
  const prot = k.filter((x) => !x.shakable);
  const shaken = k.filter((x) => x.shakable);
  const protectedHeard = prot.filter((x) => x.heard).length;
  const shakenHeard = shaken.filter((x) => x.heard).length;
  // A silent stretch runs from the last kick heard before it to the next one heard.
  let longest = 0;
  let lastHeard = -1;
  let inRun = false;
  for (const x of k) {
    if (x.heard) {
      if (inRun && lastHeard >= 0) longest = Math.max(longest, x.t - lastHeard);
      lastHeard = x.t;
      inRun = false;
    } else inRun = true;
  }
  if (inRun && lastHeard >= 0 && k.length) longest = Math.max(longest, k[k.length - 1].t - lastHeard);
  const longestSilentBars = longest / Math.max(1, samplesPerBar);
  const ok = k.length > 0 && protectedHeard === prot.length && (shaken.length === 0 || (shakenHeard / shaken.length >= SHAKEN_MIN_HEARD && longestSilentBars < SHAKEN_MAX_SILENT_BARS));
  return { protectedKicks: prot.length, protectedHeard, shakenKicks: shaken.length, shakenHeard, longestSilentBars, ok };
}

export interface HarnessResult {
  slot: number;
  style: string;
  chip: number;
  seconds: number;
  /** Wall time / audio time. */
  realtimeFactor: number;
  left: Float32Array;
  right: Float32Array;
  lufs: number;
  peak: number;
  nonFinite: number;
  /** Short-term loudness range (3 s windows), LU. */
  loudnessRange: number;
  maxPressure: number;
  /** Quanta at each Pressure stage 1..4. */
  pressureQuanta: number[];
  /** Max |sample| per role bus (chip output, before bus gain). */
  rolePeak: number[];
  /** Anchor kicks requested during Crush, and how many were heard on the kick bus. */
  crushKicks: number;
  crushKicksHeard: number;
  /** Anchor kicks overall, and heard. */
  kicks: number;
  kicksHeard: number;
  /** Each anchor kick: time, strength, heard, under Crush; `shakable` = Corruption could reach the Keeper (see isShakable). */
  kickList: KickCheck[];
  /** Anchor kicks struck while the anchor was a Keeper (Leash below Feral), and how many were heard. */
  keeperKicks: number;
  keeperKicksHeard: number;
  keeper: KeeperVerdict;
  patternHasKick: boolean;
  conservationFailures: number;
  /** Held voices whose first Strike was not preceded by a Sustain. */
  sustainViolations: number;
  /** Governor voices the chip no longer has (lost to an early auto-release etc.). */
  lostVoices: number;
  lostList: number[][];
  /** Units still held and voices still on at the end. */
  unitsAtEnd: number;
  chipVoicesAtEnd: number;
  governorVoicesAtEnd: number;
  /** Governor voices at the end whose object is still alive (e.g. a Visitor that arrived after the Panic's quiet window): not a leak. */
  ownedVoicesAtEnd: number;
  dropped: number;
  late: number;
  events: Map<number, number>;
  eventTimes: Map<number, number[]>;
  log: number[][];
  exceptions: string[];
  core: SimCore;
  gov: Governor;
  renderer: OfflineRenderer;
}

const DEFAULT_LOOKAHEAD = 0.03;

export class Harness {
  readonly renderer: OfflineRenderer;
  readonly core: SimCore;
  readonly gov: Governor;
  readonly tee: TeeWriter;
  readonly fx = new EventCounter();
  readonly sr: number;
  private readonly opts: HarnessOptions;

  constructor(o: HarnessOptions = {}) {
    this.opts = o;
    this.sr = o.sampleRate ?? 48000;
    const chip = o.chip ?? SoundChipId.Halcyon;
    this.renderer = new OfflineRenderer({ sampleRate: this.sr, seed: o.seed ?? 23, installers: installersFor(chip), host: { chipId: chip } });
    this.tee = new TeeWriter(new RingRequestWriter(this.renderer.channels.notes), o.log ?? true);
    this.tee.pinChip = o.pinChip ?? true;
    let gov!: Governor;
    this.core = new SimCore({
      sampleRate: this.sr,
      wm: this.renderer.wm,
      requests: this.tee,
      flash: this.fx,
      report: this.renderer.channels.reportSim,
      governor: (g) => (gov = new Governor({ ...g, chipAvailable: (kind, id) => (kind === 'sound' ? isSoundChipBuilt(id) : BUILT_CHIPS(kind, id)) })),
      seed: o.seed ?? 23,
      w: o.w ?? 16 / 9,
      h: o.h ?? 1,
      firstVisit: false,
    });
    this.gov = gov;
    // A pinned row keeps its chip's tables too: a Dimension load must not install another chip's over them.
    if (o.pinChip ?? true) this.gov.pins.chips = true;
    const slot = o.slot ?? 5;
    if (slot !== 5) this.gov.loadDimensionNow(slot, 0);
    if (o.chipB !== undefined) {
      this.gov.restoreChips([{ id: chip, pinned: true }, { id: o.chipB, pinned: true }], { id: this.gov.soundChips.video, pinned: true }, o.split ?? 16, 0);
      this.gov.pins.chips = true;
    }
    if (o.leash !== undefined) this.core.intent(Intent.setMacro, -1, [Macro.Leash, o.leash]);
    if (o.corruptionStage !== undefined) this.core.corruption.setStage(o.corruptionStage);
  }

  /** Reseat (13): Corruption off, every healing byte restored, the chip reset. Returns damaged bytes left. */
  reseat(): number {
    const t = this.renderer.host.frame;
    this.core.corruption.setStage(0);
    this.core.corruption.reseat(t);
    this.renderer.host.applyNow(Op.reset, -1);
    return this.renderer.wm.countDamage();
  }

  /** Run a script for `bars` bars (+ `tailBars`) and audit it. */
  run(script: Script, bars: number, tailBars = 0, hooks: RunHook[] = []): HarnessResult {
    const { renderer, core, gov, tee } = this;
    const host = renderer.host;
    const sr = this.sr;
    const look = Math.round((this.opts.lookahead ?? DEFAULT_LOOKAHEAD) * sr);
    const exceptions: string[] = [];
    const keepAudio = this.opts.keepAudio ?? true;
    // Duration from the Style's tempo (the script is in beats).
    // The Style's tempo from Working Memory (the transport only takes it at the first touch).
    const bpm = decBpm(renderer.wm.mem[G.bpm]);
    const totalBeats = (bars + tailBars) * 4;
    const frames = Math.ceil(((totalBeats * 60) / bpm) * sr) + QUANTUM;
    const left = new Float32Array(keepAudio ? frames : QUANTUM);
    const right = new Float32Array(keepAudio ? frames : QUANTUM);
    const ql = new Float32Array(QUANTUM);
    const qr = new Float32Array(QUANTUM);
    const rolePeak = new Array<number>(ROLE_COUNT).fill(0);
    const pressureQuanta = [0, 0, 0, 0, 0];
    let maxPressure = 0;
    let conservationFailures = 0;
    let lostVoices = 0;
    const lostList: number[][] = [];
    const created = new Map<number, number[]>(); // kind → ids in birth order
    const seenIds = new Set<number>();
    let next = 0;
    const t0 = performance.now();
    // Kick audit: anchor kick strikes (from the log) checked against the kick bus.
    const kickChecks: KickCheck[] = [];
    let lastShakable = -Infinity;
    const keeperOf = new Map<number, boolean>();
    let logScan = 0;
    const kickBusWin: { start: number; end: number; idx: number }[] = [];
    let lastLostCheck = 0;

    const resolve = (step: ScriptStep): number[] => {
      if (step.code !== Intent.strikeObject || step.payload[0] > -1000) return step.payload;
      const k = Math.floor((-step.payload[0] - 1000) / 100);
      const n = (-step.payload[0] - 1000) % 100;
      const ids = created.get(k) ?? [];
      const alive = ids.filter((id) => !!core.world.get(id));
      const id = alive.length ? alive[n % alive.length] : -1;
      return [id, ...step.payload.slice(1)];
    };
    const beatToSample = (beat: number): number => (core.started ? core.originTime + beat * core.transport.samplesPerBeat : 0);

    const pendingHooks = hooks.slice().sort((a, b) => a.beat - b.beat);
    for (let f = 0; f < frames; f += QUANTUM) {
      while (pendingHooks.length && core.started && beatToSample(pendingHooks[0].beat) <= host.frame) pendingHooks.shift()!.fn(this);
      // Intents due within the Sim's window.
      while (next < script.length) {
        const s = script[next];
        if (!core.started && next > 0) break;
        const at = next === 0 && !core.started ? Math.max(0, f) : beatToSample(s.beat);
        if (at > core.simTime + look + core.stepSamples * 2) break;
        core.intent(s.code, at, resolve(s), s.source ?? 0, s.handle ?? 0);
        next++;
        if (!core.started) {
          // The first touch starts the world inside the next step.
          break;
        }
      }
      tee.frameNow = host.frame;
      try {
        core.runUntil(host.frame + QUANTUM + look);
      } catch (e) {
        exceptions.push(String((e as Error)?.stack ?? e));
        break;
      }
      // Track creation order (for strikeNth).
      core.world.forEach((m) => {
        if (seenIds.has(m.id)) return;
        seenIds.add(m.id);
        const l = created.get(m.kind) ?? [];
        l.push(m.id);
        created.set(m.kind, l);
      });
      try {
        host.processQuantum(ql, qr, QUANTUM);
      } catch (e) {
        exceptions.push(String((e as Error)?.stack ?? e));
        break;
      }
      if (keepAudio) {
        const n = Math.min(QUANTUM, frames - f);
        left.set(ql.subarray(0, n), f);
        right.set(qr.subarray(0, n), f);
      }
      // Role buses (raw chip output for this quantum).
      const bufs = host.bus.roleBufs;
      for (let r = 0; r < ROLE_COUNT; r++) {
        const L = bufs[r * 2];
        const R = bufs[r * 2 + 1];
        let p = rolePeak[r];
        for (let i = 0; i < QUANTUM; i++) {
          const a = Math.abs(L[i]) + Math.abs(R[i]);
          if (a > p) p = a;
        }
        rolePeak[r] = p;
      }
      const stage = host.report[RH.pressure] | 0;
      if (stage >= 1 && stage <= 4) pressureQuanta[stage]++;
      if (stage > maxPressure) maxPressure = stage;
      const chip = host.chip;
      const chipB = host.chipB;
      if (auditable(chip) && !chip.pool.conserved()) conservationFailures++;
      if (chipB && auditable(chipB) && !chipB.pool.conserved()) conservationFailures++;
      // Rule 7: exactly 23, across both sockets.
      if (auditable(chip) && chip.pool.n + (chipB && auditable(chipB) ? chipB.pool.n : 0) !== 23) conservationFailures++;

      // Kick audit: new anchor kicks in the log.
      if (core.corruption.stage >= 2 && core.corruption.leash >= LeashLevel.Drift) lastShakable = host.frame + QUANTUM;
      const log = tee.log;
      for (; logScan < log.length; logScan++) {
        const e = log[logScan];
        if (e[0] === Op.claim) keeperOf.set(e[2], e[6] === 1);
        if (e[0] === Op.strike && e[3] === Role.Kick && e[2] === gov.anchor && e[5] > 0.05) {
          kickChecks.push({ t: e[1], s: e[5], crush: false, heard: false, keeper: keeperOf.get(e[2]) ?? false, shakable: e[1] - lastShakable < SHAKE_LINGER_BARS * core.transport.samplesPerBar });
          kickBusWin.push({ start: e[1], end: e[1] + 0.06 * sr, idx: kickChecks.length - 1 });
        }
      }
      const fq0 = host.frame - QUANTUM;
      const fq1 = host.frame;
      const kb = bufs[Role.Kick * 2];
      for (let k = kickBusWin.length - 1; k >= 0; k--) {
        const w = kickBusWin[k];
        if (w.end < fq0) {
          kickBusWin.splice(k, 1);
          continue;
        }
        if (w.start >= fq1) continue;
        const c = kickChecks[w.idx];
        if (stage === 4) c.crush = true;
        const i0 = Math.max(0, Math.floor(w.start - fq0));
        const i1 = Math.min(QUANTUM, Math.ceil(w.end - fq0));
        for (let i = i0; i < i1; i++) if (Math.abs(kb[i]) > 0.01) c.heard = true;
      }
      // Lost voices: once per beat, every held Governor voice should exist on the chip.
      if (auditable(chip) && core.started && !gov.stopped && host.frame > gov.resumedAt + look + QUANTUM && host.frame - lastLostCheck > core.transport.samplesPerBeat) {
        lastLostCheck = host.frame;
        gov.forEachVoice((id, _role, sustained, since) => {
          if (sustained && since < host.frame - look - QUANTUM && !chip.has(id) && !(chipB && auditable(chipB) && chipB.has(id))) {
            lostVoices++;
            if (lostList.length < 16) lostList.push([id, host.frame]);
          }
        });
      }
    }
    const wall = (performance.now() - t0) / 1000;
    const seconds = frames / sr;

    // Sustain before Strike, per held voice (write order = ring order).
    const heldKinds = new Set<number>([Kind.Mass, Kind.Stream, Kind.String, Kind.Void]);
    const sustained = new Set<number>();
    const claimedHeld = new Set<number>();
    let sustainViolations = 0;
    const kindOf = new Map<number, number>();
    for (const [k, ids] of created) for (const id of ids) kindOf.set(id, k);
    for (const e of tee.log) {
      const op = e[0];
      const id = e[2];
      if (op === Op.claim && heldKinds.has(kindOf.get(id) ?? -1)) {
        // A re-claim (retier) of a live voice keeps its Sustain; a fresh claim needs a new one.
        if (!claimedHeld.has(id)) sustained.delete(id);
        claimedHeld.add(id);
      } else if (op === Op.release || op === Op.reset) {
        if (op === Op.reset) {
          claimedHeld.clear();
          sustained.clear();
        } else {
          claimedHeld.delete(id);
          sustained.delete(id);
        }
      } else if (op === Op.sustain) sustained.add(id);
      else if (op === Op.strike && claimedHeld.has(id) && !sustained.has(id)) {
        sustainViolations++;
        sustained.add(id); // count each voice once
      }
    }

    const { peak, nonFinite } = keepAudio ? scan(left, right) : { peak: host.limiter.peak, nonFinite: 0 };
    const skip = Math.min(frames - 1, Math.round(2 * sr));
    const lufs = keepAudio ? loudnessLufs(left, right, sr, skip, frames) : NaN;
    let lo = Infinity;
    let hi = -Infinity;
    if (keepAudio) {
      const win = 3 * sr;
      for (let s = skip; s + win <= frames; s += sr) {
        const l = loudnessLufs(left, right, sr, s, s + win);
        if (l < -60) continue;
        lo = Math.min(lo, l);
        hi = Math.max(hi, l);
      }
    }
    const chip = host.chip;
    let gv = 0;
    let ownedVoices = 0;
    gov.forEachVoice((id) => {
      gv++;
      const b = this.core.world.get(id);
      if (b && !b.gone) ownedVoices++;
    });
    const dim = dimensionBySlot(gov.dimension);
    const mem = renderer.wm.mem;
    let patternHasKick = false;
    if (patternHasSteps(mem, G.pattern)) for (let s = 0; s < 16; s++) if (readStep(mem, G.pattern, s) & 1) patternHasKick = true;
    return {
      slot: dim.slot,
      style: STYLES[dim.styleId].name,
      chip: host.chipId,
      seconds,
      realtimeFactor: seconds / Math.max(1e-6, wall),
      left,
      right,
      lufs,
      peak,
      nonFinite,
      loudnessRange: hi >= lo ? hi - lo : 0,
      maxPressure,
      pressureQuanta,
      rolePeak,
      crushKicks: kickChecks.filter((k) => k.crush).length,
      crushKicksHeard: kickChecks.filter((k) => k.crush && k.heard).length,
      kicks: kickChecks.length,
      kicksHeard: kickChecks.filter((k) => k.heard).length,
      kickList: kickChecks,
      keeperKicks: kickChecks.filter((k) => k.keeper).length,
      keeperKicksHeard: kickChecks.filter((k) => k.keeper && k.heard).length,
      keeper: keeperVerdict(kickChecks, core.transport.samplesPerBar),
      patternHasKick,
      conservationFailures,
      sustainViolations,
      lostVoices,
      lostList,
      unitsAtEnd: auditable(chip) ? chip.unitsInUse() + (host.chipB && auditable(host.chipB) ? host.chipB.unitsInUse() : 0) : -1,
      chipVoicesAtEnd: auditable(chip) ? chip.voiceCount() + (host.chipB && auditable(host.chipB) ? host.chipB.voiceCount() : 0) : -1,
      governorVoicesAtEnd: gv,
      ownedVoicesAtEnd: ownedVoices,
      dropped: tee.ring.dropped,
      late: tee.late,
      events: this.fx.counts,
      eventTimes: this.fx.times,
      log: tee.log,
      exceptions,
      core,
      gov,
      renderer,
    };
  }
}

/** One crawler row: a Style (by Dimension slot) on a chip, with a script. */
/**
 * One crawl run: `bars` bars and a 2-bar tail. Extra tail bars (a short run's quiet end, `quietTailBars`) are left
 * out of the loudness, which is ungated: measured over the first `bars` + 2 bars, as every run's always was, a short
 * run's silent share stays the 23-bar run's (its last 5 of 25 bars are after the Panic; a quiet 8-bar run's last 2 of
 * 10). Everything else, the leak check above all, sees the whole run.
 */
export function runCombo(slot: number, chip: number, script: Script, bars: number, o: Partial<HarnessOptions> = {}, tailBars = 2): HarnessResult {
  const h = new Harness({ slot, chip, ...o });
  const r = h.run(script, bars, tailBars);
  if (tailBars > 2 && r.left.length > QUANTUM) {
    const sr = h.sr;
    const bpm = decBpm(h.renderer.wm.mem[G.bpm]);
    const end = Math.min(r.left.length, Math.ceil((((bars + 2) * 4 * 60) / bpm) * sr) + QUANTUM);
    r.lufs = loudnessLufs(r.left, r.right, sr, Math.min(end - 1, Math.round(2 * sr)), end);
  }
  return r;
}

export interface CorruptionRow {
  stage: number;
  /** Bytes the engine damaged during the run. */
  writes: number;
  result: HarnessResult;
  /** Bytes still differing from the Clean Image right after the Reseat (must be 0). */
  damageAfterReseat: number;
  /** Bytes differing at the end of the clean tail after the Reseat (must be 0). */
  damageAtEnd: number;
  /** Loudness of the tail after the Reseat (must not be silent). */
  tailLufs: number;
}

/**
 * Corruption rerun (24 §Under Corruption): the standard script at a forced stage for `bars`, a Reseat,
 * then `cleanBars` clean bars. Uses the real CorruptionEngine inside SimCore.
 */
export function runCorrupted(slot: number, chip: number, stage: number, bars = 8, cleanBars = 3, o: Partial<HarnessOptions> = {}): CorruptionRow {
  const h = new Harness({ slot, chip, corruptionStage: stage, ...o });
  let after = -1;
  const total = bars + cleanBars;
  const r = h.run(standardScript(total), bars, cleanBars, [{ beat: bars * 4, fn: (hh) => (after = hh.reseat()) }]);
  const sr = h.sr;
  const bpm = decBpm(h.renderer.wm.mem[G.bpm]);
  const tailStart = Math.min(r.left.length - 1, Math.round(((bars * 4 + 2) * 60 * sr) / bpm));
  const tailLufs = r.left.length > tailStart + sr ? loudnessLufs(r.left, r.right, sr, tailStart, r.left.length) : -120;
  return { stage, writes: h.core.corruption.stats.writes, result: r, damageAfterReseat: after, damageAtEnd: h.renderer.wm.countDamage(), tailLufs };
}

export const CEILING = LIMITER_CEILING;
/** 24: "Loudness: within 3 LU of target across a session". The target is the bus's own (23 §Loudness target). */
export const LOUDNESS_TOLERANCE_LU = 3;
export const loudnessInSpec = (lufs: number): boolean => Math.abs(lufs - LOUDNESS_TARGET) <= LOUDNESS_TOLERANCE_LU;

// ───────────────────────────── Daughterboard samples (24 "plus Daughterboard samples") ─────────────────────────────

export interface DaughterboardSample {
  slot: number;
  a: number;
  b: number;
  split: number;
}

/**
 * Not every pair (49 × 23 won't fit): Halcyon + Sparrow both ways, each chip with itself, and every other built chip in
 * each socket, at a typical split, a starved one and a generous one, over Styles that differ in tempo and pattern.
 */
export function daughterboardSamples(built: readonly number[]): DaughterboardSample[] {
  const H = SoundChipId.Halcyon;
  const S = SoundChipId.Sparrow;
  const out: DaughterboardSample[] = [
    { slot: 2, a: H, b: S, split: 16 },
    { slot: 1, a: S, b: H, split: 7 },
    { slot: 16, a: H, b: S, split: 1 },
    { slot: 23, a: S, b: H, split: 22 },
    { slot: 8, a: H, b: H, split: 12 },
    { slot: 13, a: S, b: S, split: 12 },
  ];
  const slots = [3, 7, 10, 14, 17, 19, 20];
  built.filter((id) => id !== H && id !== S).forEach((x, i) => {
    out.push({ slot: slots[i % slots.length], a: H, b: x, split: 16 });
    out.push({ slot: slots[(i + 2) % slots.length], a: x, b: S, split: 7 });
    out.push({ slot: slots[(i + 4) % slots.length], a: x, b: x, split: 3 });
  });
  return out;
}

/** One sample: the standard and the crowded run, at 24's checks. Returns what failed (empty: pass). */
export function auditDaughterboard(s: DaughterboardSample, bars = 8): { fails: string[]; standard: HarnessResult; crowded: HarnessResult } {
  const opts = { slot: s.slot, chip: s.a, chipB: s.b, split: s.split, log: true };
  const fails: string[] = [];
  const standard = new Harness(opts).run(standardScript(bars), bars, 2);
  const crowded = new Harness(opts).run(crowdedScript(0.33, Math.min(8, bars)), Math.min(8, bars), 2);
  for (const r of [standard, crowded]) {
    if (r.exceptions.length) fails.push('exception');
    if (r.nonFinite) fails.push('non-finite');
    if (r.peak > CEILING + 1e-6) fails.push('ceiling');
    if (r.conservationFailures) fails.push('conservation');
    if (r.sustainViolations) fails.push('sustain-order');
    if (r.lostVoices) fails.push('lost-voice');
  }
  // A stuck voice: still on a chip two bars after the crowded script's panic, with nothing in the Governor behind it. (The
  // standard script is still playing as a short run ends, and its voices are ringing, not stuck.)
  if (crowded.chipVoicesAtEnd > crowded.governorVoicesAtEnd) fails.push('stuck-voice');
  if (standard.lufs < -50) fails.push('silent');
  if (standard.patternHasKick && !standard.keeper.ok) fails.push('kick-missing');
  if (crowded.patternHasKick && crowded.keeperKicksHeard === 0) fails.push('keeper-lost');
  return { fails: [...new Set(fails)], standard, crowded };
}
