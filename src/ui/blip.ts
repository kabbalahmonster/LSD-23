/**
 * Controls that sound (06 "Control style"): moving a slider, flipping a toggle or picking a button
 * sends `Intent.uiBlip` (degree, strength, pan). The Governor turns the degree into an in-key note
 * and the chip plays it as a small menu blip, costing no player units.
 *
 * Pure and testable: every control gets its own limiter state, keyed by any object.
 *  - Quantised: a slider position maps to a signed scale degree; a blip only fires when the degree
 *    changes (so a slow drag plays a scale, a fast fling plays an arpeggio, a still finger is silent).
 *  - Rate-limited: at most one blip per control per BLIP_MIN_GAP_MS.
 */

export const BLIP_MIN_GAP_MS = 60;
/** Default degree span of a full slider: −7..+7 (two octaves of a seven-note scale). */
export const BLIP_STEPS = 14;
export const BLIP_STRENGTH = 0.32;

export interface BlipOptions {
  /** Degree steps across the full 0..1 travel (default 14 → −7..+7). */
  steps?: number;
  /** 0..1 (default 0.32). */
  strength?: number;
  /** Fire even when the degree didn't change (buttons, toggles). Still rate-limited. */
  force?: boolean;
}

export type BlipSend = (degree: number, strength: number, pan: number) => void;

export interface Blipper {
  /**
   * A control moved to `pos` (0..1) at screen pan −1..1. Returns true when a blip was sent.
   * `key` identifies the control (any object or string).
   */
  blip(key: unknown, pos: number, pan: number, opts?: BlipOptions, nowMs?: number): boolean;
  /** Forget a control (it unmounted). */
  forget(key: unknown): void;
}

/** Signed degree for a 0..1 position. */
export function blipDegree(pos: number, steps = BLIP_STEPS): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(pos) ? pos : 0));
  return Math.round(p * steps) - Math.round(steps / 2);
}

/** Pan for an element's horizontal centre on screen. */
export function panAt(clientX: number, viewportW: number): number {
  if (!(viewportW > 0)) return 0;
  return Math.round(Math.min(1, Math.max(-1, (clientX / viewportW) * 2 - 1)) * 100) / 100;
}

export function createBlipper(send: BlipSend, now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())): Blipper {
  const state = new Map<unknown, { t: number; degree: number }>();
  return {
    blip(key, pos, pan, opts = {}, nowMs) {
      const t = nowMs ?? now();
      const degree = blipDegree(pos, opts.steps ?? BLIP_STEPS);
      const s = state.get(key);
      if (s) {
        if (!opts.force && s.degree === degree) return false;
        if (t - s.t < BLIP_MIN_GAP_MS) return false;
      }
      state.set(key, { t, degree });
      send(degree, Math.min(1, Math.max(0, opts.strength ?? BLIP_STRENGTH)), Math.min(1, Math.max(-1, pan || 0)));
      return true;
    },
    forget(key) {
      state.delete(key);
    },
  };
}
