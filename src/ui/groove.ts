/**
 * Pure helpers for the Session 3 groovebox UI: the Ghost list, the Flight Plan editor, the Dice
 * undo offer and the Workbench layout test. No DOM, no Svelte: unit-tested in session3.test.ts.
 */

// ───────────── Ghosts ─────────────

export const GHOST_MAX = 23;

export interface GhostRow {
  /** Ghost id 1..23 (Intent source/owner; bit id − 1 of SH.ghostMask; level target 100 + id). */
  id: number;
  bars: number;
  muted: boolean;
  level: number;
  /** Capture order (oldest first in the list). */
  born: number;
}

/** Rebuild the Ghost list from the snapshot masks, keeping known bars/levels/order from `prev`. */
export function ghostsFromMasks(mask: number, muteMask: number, prev: readonly GhostRow[], meta: ReadonlyMap<number, { bars: number; born: number; level?: number }>): GhostRow[] {
  const m = Number.isFinite(mask) ? mask >>> 0 : 0;
  const mm = Number.isFinite(muteMask) ? muteMask >>> 0 : 0;
  const out: GhostRow[] = [];
  // Ghost ids are 1..23 (Intent source and owner); bit (id − 1) of SH.ghostMask.
  for (let bit = 0; bit < GHOST_MAX; bit++) {
    if (!(m & (1 << bit))) continue;
    const id = bit + 1;
    const old = prev.find((g) => g.id === id);
    const mt = meta.get(id);
    out.push({ id, bars: mt?.bars ?? old?.bars ?? 0, muted: (mm & (1 << bit)) !== 0, level: old?.level ?? mt?.level ?? 1, born: mt?.born ?? old?.born ?? id });
  }
  out.sort((a, b) => a.born - b.born || a.id - b.id);
  return out;
}

/** Ghost hue: the capture magenta, rotated a little per Ghost so neighbours differ. */
export function ghostHue(id: number): number {
  const hues = [0xff3fd2, 0xd26bff, 0xff6fa8, 0xb18cff, 0xff8ad1, 0xe05cff];
  return hues[((id % hues.length) + hues.length) % hues.length];
}

// ───────────── Flight Plan editor ─────────────

export const FLIGHT_STEPS_MAX = 23;
export const FLIGHT_BARS = [1, 2, 4, 8, 16] as const;

export interface PlanStep {
  slot: number;
  bars: number;
}

/** One edit = one `setFlightPlanStep(index, slot, bars)` (slot 0 deletes). */
export type PlanEdit = [index: number, slot: number, bars: number];

const clampSlot = (s: number): number => ((((Math.round(s) - 1) % 23) + 23) % 23) + 1;
const clampBars = (b: number): number => Math.min(256, Math.max(1, Math.round(b)));

export function addStep(plan: readonly PlanStep[], slot: number, bars = 4): { plan: PlanStep[]; edits: PlanEdit[] } {
  if (plan.length >= FLIGHT_STEPS_MAX) return { plan: [...plan], edits: [] };
  const s = { slot: clampSlot(slot), bars: clampBars(bars) };
  return { plan: [...plan, s], edits: [[plan.length, s.slot, s.bars]] };
}

export function editStep(plan: readonly PlanStep[], index: number, patch: Partial<PlanStep>): { plan: PlanStep[]; edits: PlanEdit[] } {
  if (index < 0 || index >= plan.length) return { plan: [...plan], edits: [] };
  const next = plan.map((s) => ({ ...s }));
  if (patch.slot !== undefined) next[index].slot = clampSlot(patch.slot);
  if (patch.bars !== undefined) next[index].bars = clampBars(patch.bars);
  return { plan: next, edits: [[index, next[index].slot, next[index].bars]] };
}

/** Delete a step: the Sim removes it and closes the gap (slot 0 at that index). */
export function removeStep(plan: readonly PlanStep[], index: number): { plan: PlanStep[]; edits: PlanEdit[] } {
  if (index < 0 || index >= plan.length) return { plan: [...plan], edits: [] };
  return { plan: plan.filter((_, i) => i !== index), edits: [[index, 0, 0]] };
}

/** Next value in the bars cycle (1, 2, 4, 8, 16, then back to 1). */
export function nextBars(b: number): number {
  const i = FLIGHT_BARS.indexOf(b as (typeof FLIGHT_BARS)[number]);
  return FLIGHT_BARS[(i + 1) % FLIGHT_BARS.length];
}

export const FlightCtl = { Stop: 0, Once: 1, Loop: 2, Clear: 3 } as const;

// ───────────── Dice undo ─────────────

/** How long Undo is offered after a roll (23 "It can be undone once"). */
export const UNDO_OFFER_MS = 4200;
/** DiceScope.Undo (governor/dice.ts local extension of Intent.roll). */
export const ROLL_UNDO = 5;

export class UndoOffer {
  private until = -Infinity;
  /** A roll happened at `now` (ms). */
  rolled(now: number): void {
    this.until = now + UNDO_OFFER_MS;
  }
  /** Offered now? */
  open(now: number): boolean {
    return now < this.until;
  }
  /** Take the undo; true if it was still on offer (it can only be used once). */
  take(now: number): boolean {
    const ok = this.open(now);
    this.until = -Infinity;
    return ok;
  }
  /** 0..1 remaining, for the shrinking bar. */
  left(now: number): number {
    return Math.max(0, Math.min(1, (this.until - now) / UNDO_OFFER_MS));
  }
}

// ───────────── Workbench ─────────────

export const WORKBENCH_MIN_W = 1400;

/** Workbench layout (11): wide (≥ 1400 px) and landscape, and the setting on. */
export function workbenchActive(w: number, h: number, setting: boolean): boolean {
  return setting && w >= WORKBENCH_MIN_W && w > h;
}

// ───────────── Boot gating ─────────────

/** Boot screens never show on first launch: ignore boot events this soon after the first touch. */
export const BOOT_GRACE_MS = 2500;

export function shouldShowBoot(started: boolean, startedAt: number, now: number): boolean {
  return started && now - startedAt >= BOOT_GRACE_MS;
}

// ───────────── Formatting ─────────────

export const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, '0');

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
}

/** How long Save gives a tapped Dimension: the Sim's usual answer time, or a whole bar at a slow tempo. */
export function landingWaitMs(bpm: number, beatsPerBar: number): number {
  const barMs = bpm > 0 && beatsPerBar > 0 ? (beatsPerBar * 60_000) / bpm : 0;
  return Math.max(3000, barMs + 500);
}

/** Resolves once the Sim has the Dimension the player last tapped (true), or at the timeout (false). */
export function dimensionLanded(loaded: () => number, wanted: () => number, timeoutMs: number, pollMs = 50): Promise<boolean> {
  const here = () => !(wanted() > 0) || loaded() === wanted();
  if (here()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const until = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      const ok = here();
      if (!ok && Date.now() < until) return;
      clearInterval(timer);
      resolve(ok);
    }, pollMs);
  });
}
