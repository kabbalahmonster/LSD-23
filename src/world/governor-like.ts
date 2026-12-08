/**
 * What the World and SimCore need from the Governor (src/governor/governor.ts, built in parallel).
 * Coded against this interface so the World can be tested with a stub, and so SimCore runs before
 * the Governor lands (NullGovernor).
 */
import type { WorldEvent, WorldAccess, RequestWriter, FlashWriter } from '../core/sim-contract';
import type { WorkingMemory } from '../memory/working-memory';

/** The questions the World asks every step (musical policy lives in the Governor, physics in the World). */
export interface WorldHooks {
  /** Anchor pattern step 0..15 → 0 rest, 1 K, 2 S, 3 X. */
  patternStep(step: number): 0 | 1 | 2 | 3;
  /** Ring capture band width in su for the current Leash (Locked 0.06, Groove 0.03, Drift 0.01, Feral 0). */
  captureBand(): number;
  /** Ring visibility 0..1 (snapshot only). */
  ringAlpha(): number;
  /** False at Feral: nothing parks. */
  parkingEnabled(): boolean;
  /** Groove or tighter. */
  beatSteeringEnabled(): boolean;
  /** Drift or tighter. */
  orbitTuningEnabled(): boolean;
}

export interface GovernorLike extends WorldHooks {
  start(time: number, opts: { firstVisit: boolean; heartbeatId?: number }): void;
  onEvent(e: WorldEvent): void;
  tick(time: number): void;
  handleIntent(code: number, rec: Float64Array, off: number, time: number): boolean;
  readonly dimension: number;
  // Optional extras the snapshot header shows if the Governor exposes them.
  readonly key?: number;
  readonly scale?: number;
  readonly tideRoot?: number;
  readonly ghostCount?: number;
  readonly visitorCount?: number;
  readonly corruptionStage?: number;
}

export interface GovernorCtorOptions {
  world: WorldAccess;
  wm: WorkingMemory;
  requests: RequestWriter;
  flash: FlashWriter;
  seed?: number;
  /** The Governor asks the World for an anchor Pulsar (Dimension load with a pattern and no Pulsar). */
  onRequestAnchor?: (time: number, x: number, y: number) => void;
}
export type GovernorFactory = (o: GovernorCtorOptions) => GovernorLike;

/** House-ish four-on-the-floor with a backbeat: K . . . X . . . K . . . X . . . */
const DEFAULT_PATTERN: ReadonlyArray<0 | 1 | 2 | 3> = [1, 0, 0, 0, 3, 0, 0, 0, 1, 0, 0, 0, 3, 0, 0, 0];

/**
 * Silent stand-in: gives Groove-level answers derived from the Leash macro, makes no sound.
 * Used by tests and when SimCore is built without a Governor.
 */
export class NullGovernor implements GovernorLike {
  dimension = 1;
  pattern: Array<0 | 1 | 2 | 3> = DEFAULT_PATTERN.slice();
  /** Leash 0..1 (tests set it directly). */
  leash = 0.33;
  readonly events: WorldEvent[] = [];
  /** Copy every event (tests); off by default to stay allocation-free. */
  record = false;
  started = -1;
  heartbeatId = -1;
  constructor(o?: Partial<GovernorCtorOptions>) {
    void o;
  }
  start(time: number, opts: { firstVisit: boolean; heartbeatId?: number }): void {
    this.started = time;
    this.heartbeatId = opts.heartbeatId ?? -1;
  }
  onEvent(e: WorldEvent): void {
    if (this.record) this.events.push({ ...e });
  }
  tick(_time: number): void {}
  handleIntent(_code: number, _rec: Float64Array, _off: number, _time: number): boolean {
    return false;
  }
  patternStep(step: number): 0 | 1 | 2 | 3 {
    return this.pattern[step & 15] ?? 0;
  }
  captureBand(): number {
    const L = this.leash;
    if (L >= 1) return 0;
    // Locked 0.06 → Groove 0.03 → Drift 0.01 → Feral 0, piecewise linear.
    if (L <= 0.33) return 0.06 + (0.03 - 0.06) * (L / 0.33);
    if (L <= 0.66) return 0.03 + (0.01 - 0.03) * ((L - 0.33) / 0.33);
    return 0.01 * (1 - (L - 0.66) / 0.34);
  }
  ringAlpha(): number {
    const L = this.leash;
    if (L <= 0.33) return 0.4 + (0.15 - 0.4) * (L / 0.33);
    if (L <= 0.66) return 0.15 + (0.05 - 0.15) * ((L - 0.33) / 0.33);
    return Math.max(0, 0.05 * (1 - (L - 0.66) / 0.34));
  }
  parkingEnabled(): boolean {
    return this.leash < 1;
  }
  beatSteeringEnabled(): boolean {
    return this.leash <= 0.33;
  }
  orbitTuningEnabled(): boolean {
    return this.leash <= 0.66;
  }
}
