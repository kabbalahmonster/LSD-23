/**
 * Contract between the World (src/world), the Governor (src/governor) and the Sim host,
 * all of which run in the Sim Worker (or in lockstep offline). Same-thread: plain objects,
 * but pooled/reused — avoid per-step allocation in hot paths.
 *
 * Data flow each 60 Hz step (22-input-and-physics-spec.md "Step order"):
 *   SimCore.step(t):
 *     1. world.applyIntents(due)            (Intents from player, Ghosts, Visitors)
 *     2..8 world.step(t, dt)                (forces, integrate, pulses/pulsars/strikes, collisions, edges, cooling)
 *     9. for each WorldEvent → governor.onEvent(ev)   (each with exact sampleTime)
 *        governor.tick(t)                   (sustains, claims housekeeping, Tides, Epochs)
 *    10. world.publish(snapshot)
 *
 * OWNERSHIP: cross-module contract. Add optional fields; don't rename.
 */
import type { Kind, Role, Tier } from './types';
import type { Transport } from './transport';
import type { LawsView, MacrosView } from '../memory/tables';

/** One object in the Audible World (21-data-model.md "Matter"). All kinds share one struct. */
export interface Matter {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** radius² */
  mass: number;
  /** 0..1, drives brightness and volume. */
  temperature: number;
  spin: number;
  /** Units held — mirrored from the Chip Report (the chip owns the truth). */
  units: number;
  /** Flag bitfield (see Flag). */
  flags: number;
  /** −1 none, else one of 8 scratch patch slots (Saucer abductees). */
  patchOverride: number;
  /** 0 player, 1..23 Ghost, 100+ Visitor. */
  owner: number;
  birthBeat: number;
  /** Sample time created. */
  birthTime: number;

  // ── Pulse ──
  /** Origin is (x, y) for Pulses; `radius` is the current ring radius. */
  strength: number;
  reflectionsLeft: number;
  sourceId: number;
  /** 0 plain, 1 kick, 2 snare, 3 both, 4 tap. */
  ringKind: number;

  // ── Spark ──
  life: number;

  // ── Mass ──
  anchorId: number;
  parkDist: number;
  /** Park angle from the anchor (radians). */
  parkAngle: number;
  homeX: number;
  homeY: number;
  orbitParent: number;
  orbitPeriod: number;

  // ── Stream ── (points: x,y pairs, ring of 64; count; head index)
  points: Float32Array | null;
  pointCount: number;
  head: number;
  width: number;

  // ── Pulsar ──
  rate: number; // PulsarRate index
  rateTrim: number; // ±0.01
  phase: number; // 0..1 within its cycle
  lastFire: number;

  // ── String ──
  x2: number;
  y2: number;
  tension: number;
  amp: number;

  // ── Void ──
  pullRadius: number;
  coreRadius: number;
  rimPageStart: number;
  rimPageCount: number;
  lastSwallow: number;

  /** Ghost local handle that created it (−1). */
  ghostHandle: number;

  // ── Stream energies (27, D60; additive, Session 7) ──
  /** Stream: Energy code (0 Plasma). Other kinds: 0. */
  energy?: number;
  /** Fire's warmth on a Mass: pitch offset in semitones (0..5), applied before the Governor snaps it. */
  pitchSemis?: number;
  /** Fire + Lightning meeting: both play louder until this sample time. */
  boostUntil?: number;
}

/** A World Event (21-data-model.md). Reused from a pool: copy fields you need to keep. */
export interface WorldEvent {
  /** Evt code (protocol.ts). */
  type: number;
  /** Exact sample time, interpolated within the step. */
  time: number;
  /** Primary object (struck object, collider A, pulsar...). −1 if none. */
  id: number;
  /** Secondary object (Pulse that struck, collider B, Void that swallowed). −1 if none. */
  other: number;
  x: number;
  y: number;
  /** Strike strength 0..1, or normalised impulse 0..1. */
  strength: number;
  kind: Kind;
  /** strike: echo flag. pulsarFire: 1 K, 2 S, 3 X, 0 plain. edgeHit: edge index. */
  a: number;
  /** pulsarFire: step index 0..15. */
  b: number;
}

/** What the Governor can see and ask of the World (same thread). */
export interface WorldAccess {
  readonly transport: Transport;
  readonly laws: LawsView;
  readonly macros: MacrosView;
  /** Screen size in su (the HOME screen, also once the field is open). */
  readonly w: number;
  readonly h: number;
  /** Field tiles per side (26, N1): 1 closed, FIELD_TILES open. Optional: missing = 1. Additive, Session 8. */
  readonly tiles?: number;
  get(id: number): Matter | undefined;
  forEach(cb: (m: Matter) => void): void;
  /** Id of the anchor Pulsar, or −1. */
  anchorId(): number;
  /** Kick shove: brief outward impulse from (x, y) to free matter at `time` (≤ 0.1 su/s, falling with distance). */
  scheduleShove(time: number, x: number, y: number, strength: number): void;
  /** Add temperature (strikes re-energise matter). */
  warm(id: number, amount: number): void;
  /** Void ducking at a point, in dB (≤ 0; −12 at a core). */
  duckAt?(x: number, y: number): number;
}

/** Typed writer for socket requests (the Governor's only output to the audio thread). */
export interface RequestWriter {
  /** `socket`: which chip this voice belongs on when two are seated (0 first, 1 second; 15 "Routing by kind"). */
  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket?: number): void;
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul?: number, attackSoft?: number): void;
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide?: number): void;
  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void;
  release(time: number, id: number): void;
  setLevel(time: number, roleBus: number, level: number, muted: boolean): void;
  /** Any socket-level op (Op.*) with raw fields a..i. */
  system(time: number, op: number, id: number, ...fields: number[]): void;
}

/** Deferred Flash and other renderer-facing notices from the Governor. */
export interface FlashWriter {
  /** The sound of object `id` (role) lands at `time` with `strength` — flash then. */
  flash(time: number, id: number, role: Role, strength: number, x: number, y: number): void;
  /** Generic event to renderer + main (haptics etc). */
  event(type: number, time: number, x: number, y: number, strength: number, id: number, a: number, b: number): void;
}
