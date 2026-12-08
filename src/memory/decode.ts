/**
 * Safe decoders (rule 8, 13-corruption.md): every table field is one byte, and every one of the
 * 256 values maps to a legal value. Nothing in Working Memory is ever used as a raw float or pointer.
 * All functions are total, allocation-free and NaN-free for any input byte (and any integer).
 */

/** Map a byte linearly onto [lo, hi]. */
export function decRange(b: number, lo: number, hi: number): number {
  return lo + ((b & 255) / 255) * (hi - lo);
}

/** Map a byte exponentially onto [lo, hi] (lo > 0): good for times and frequencies. */
export function decExp(b: number, lo: number, hi: number): number {
  return lo * Math.pow(hi / lo, (b & 255) / 255);
}

/** Byte → index in [0, n). */
export function decEnum(b: number, n: number): number {
  return n <= 0 ? 0 : (b & 255) % n;
}

/** Byte → signed −128..127. */
export function decSigned(b: number): number {
  const v = b & 255;
  return v >= 128 ? v - 256 : v;
}

/** Byte → 0..1. */
export function decUnit(b: number): number {
  return (b & 255) / 255;
}

/** Encode helpers (ROM building / legitimate edits). Inverse of the decoders above, clamped. */
export function encRange(v: number, lo: number, hi: number): number {
  if (!(hi > lo)) return 0;
  const t = (v - lo) / (hi - lo);
  return Math.round(Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * 255);
}
export function encExp(v: number, lo: number, hi: number): number {
  if (!(v > 0)) return 0;
  const t = Math.log(v / lo) / Math.log(hi / lo);
  return Math.round(Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * 255);
}
export function encSigned(v: number): number {
  const r = Math.round(Math.min(127, Math.max(-128, Number.isFinite(v) ? v : 0)));
  return r & 255;
}
export function encUnit(v: number): number {
  return encRange(v, 0, 1);
}

/** Header tick divider byte → multiplier on a chip's tick rate. 128 = 1×. Range ¼× .. 8×(audio-rate-ish). */
export function decodeTickDivider(b: number): number {
  return Math.pow(2, ((b & 255) - 128) / 42.5); // 0 → ~0.125×, 128 → 1×, 255 → ~7.9×
}
