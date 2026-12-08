/**
 * Haptics (22 "Haptics"): Vibration API when present, only when enabled in settings, at most one
 * pattern in any 50 ms window. Always a bonus: nothing depends on it.
 */

export const HAPTIC = {
  contact: 5,
  kick: 15,
  heavy: 25,
  bang: 60,
  /** Pressure stage 4: on every beat. */
  pressure: 8,
} as const;
export type HapticName = keyof typeof HAPTIC;

export const HAPTIC_MIN_GAP_MS = 50;
/** Normalised impulse at or above which a collision counts as heavy (the top impulse band). */
export const HEAVY_IMPULSE = 0.66;

export interface Haptics {
  enabled: boolean;
  /** True when the device can vibrate at all. */
  readonly available: boolean;
  /** Play a named pattern or a duration in ms. Returns true if it actually vibrated. */
  play(p: HapticName | number, nowMs?: number): boolean;
}

export interface HapticsOptions {
  enabled?: boolean;
  /** Defaults to navigator.vibrate when present. */
  vibrate?: ((ms: number) => boolean) | null;
  now?: () => number;
}

export function createHaptics(opts: HapticsOptions = {}): Haptics {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { vibrate?: (p: number) => boolean }) : undefined;
  const vib = opts.vibrate !== undefined ? opts.vibrate : nav && typeof nav.vibrate === 'function' ? (ms: number) => nav.vibrate!(ms) : null;
  const now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  let last = -Infinity;
  return {
    enabled: opts.enabled ?? true,
    available: !!vib,
    play(p, nowMs) {
      if (!this.enabled || !vib) return false;
      // Browsers refuse vibration before the first user activation (and log an error): skip quietly.
      const ua = nav && (nav as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (opts.vibrate === undefined && ua && !ua.hasBeenActive) return false;
      const t = nowMs ?? now();
      if (t - last < HAPTIC_MIN_GAP_MS) return false;
      const ms = typeof p === 'number' ? p : HAPTIC[p];
      if (!(ms > 0)) return false;
      last = t;
      try {
        return vib(Math.min(200, Math.round(ms))) !== false;
      } catch {
        return false;
      }
    },
  };
}
