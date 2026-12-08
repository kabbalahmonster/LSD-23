/** Euclidean rhythms as 16-bit step masks (bit s = step s of the bar). */

export const STEPS = 16;
const FULL = (1 << STEPS) - 1;

/** E(k, 16): k onsets spread as evenly as possible (Bresenham form, onset on step 0 when k > 0). */
export function euclid(k: number, n = STEPS): number {
  k = Math.max(0, Math.min(n, Math.round(k)));
  let m = 0;
  for (let s = 0; s < n; s++) if ((s * k) % n < k) m |= 1 << s;
  return m;
}

/** Rotate a 16-step mask later by r steps. */
export function rotate(mask: number, r: number): number {
  r = ((Math.round(r) % STEPS) + STEPS) % STEPS;
  return ((mask << r) | (mask >>> (STEPS - r))) & FULL;
}

export function popcount(m: number): number {
  m = m - ((m >>> 1) & 0x55555555);
  m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
  return (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Lowest set step, or −1. */
export function firstStep(m: number): number {
  return m ? 31 - Math.clz32(m & -m) : -1;
}

/**
 * The Surveyor works around the player's markers: they stay as onsets, and the rest of its k
 * onsets are E(k − p, 16) at the rotation that collides least with them (ties: lowest rotation
 * at or after `prefer`).
 */
export function aroundMarkers(k: number, pinned: number, prefer: number): number {
  pinned &= FULL;
  const p = popcount(pinned);
  const rest = Math.max(0, k - p);
  if (rest === 0) return pinned || euclid(k);
  const base = euclid(rest);
  let best = -1;
  let bestHit = Infinity;
  for (let i = 0; i < STEPS; i++) {
    const r = (prefer + i) % STEPS;
    const hit = popcount(rotate(base, r) & pinned);
    if (hit < bestHit) {
      bestHit = hit;
      best = r;
    }
  }
  return (pinned | rotate(base, best)) & FULL;
}
