/**
 * Flight Plan (21 §Flight Plan, 23 §Flight Plan): an ordered list of (Dimension slot, bars) steps,
 * loaded on bar lines, played once or looped. Pure stepping logic.
 */
export interface FlightStep {
  slot: number;
  bars: number;
}
export interface FlightPlan {
  steps: FlightStep[];
  loop: boolean;
}

export const FLIGHT_MAX_STEPS = 23;
export const FLIGHT_MAX_BARS = 256;

/** Clamp an untrusted plan to legal values (slots 1..23, bars 1..256, ≤ 23 steps). */
export function validateFlightPlan(p: FlightPlan): FlightPlan {
  const steps = (Array.isArray(p?.steps) ? p.steps : []).slice(0, FLIGHT_MAX_STEPS).map((s) => ({
    slot: Math.min(23, Math.max(1, Math.round(Number(s?.slot) || 1))),
    bars: Math.min(FLIGHT_MAX_BARS, Math.max(1, Math.round(Number(s?.bars) || 1))),
  }));
  return { steps, loop: !!p?.loop };
}

export function flightPlanLength(p: FlightPlan): number {
  return p.steps.reduce((n, s) => n + s.bars, 0);
}

/** Position `bar` bars after the plan started: step index, slot, bar within the step, and whether it has finished. */
export function flightPlanAt(p: FlightPlan, bar: number): { index: number; slot: number; barInStep: number; done: boolean } {
  const total = flightPlanLength(p);
  if (p.steps.length === 0 || total === 0) return { index: -1, slot: -1, barInStep: 0, done: true };
  let b = Math.max(0, Math.floor(bar));
  if (b >= total) {
    if (!p.loop) {
      const last = p.steps.length - 1;
      return { index: last, slot: p.steps[last].slot, barInStep: p.steps[last].bars, done: true };
    }
    b %= total;
  }
  for (let i = 0; i < p.steps.length; i++) {
    if (b < p.steps[i].bars) return { index: i, slot: p.steps[i].slot, barInStep: b, done: false };
    b -= p.steps[i].bars;
  }
  return { index: -1, slot: -1, barInStep: 0, done: true };
}

/** Steps through a plan one bar line at a time. */
export class FlightPlanPlayer {
  plan: FlightPlan;
  private bar = -1;
  private lastIndex = -1;
  done = false;

  constructor(plan: FlightPlan) {
    this.plan = validateFlightPlan(plan);
    this.done = this.plan.steps.length === 0;
  }

  /** Call on each bar line (the first call starts the plan). Returns the slot to load at this bar line, or −1. */
  onBar(): number {
    if (this.done) return -1;
    this.bar++;
    const pos = flightPlanAt(this.plan, this.bar);
    if (pos.done) {
      this.done = true;
      return -1;
    }
    if (pos.index !== this.lastIndex) {
      this.lastIndex = pos.index;
      return pos.slot;
    }
    return -1;
  }

  get index(): number {
    return this.lastIndex;
  }

  /** Edit while playing: keeps the bar count, so the plan carries on from where it is. */
  setPlan(plan: FlightPlan): void {
    this.plan = validateFlightPlan(plan);
    if (this.plan.steps.length === 0) this.done = true;
    else if (this.lastIndex >= this.plan.steps.length) this.lastIndex = -1;
  }
}
