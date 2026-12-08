/**
 * Units of space and time (design/20-system-spec.md §1). Pure functions, no state.
 *
 * Space: the screen's short side is always 1.0 su. Origin is the screen centre,
 * x to the right, y UP. World size is width × height su, one of which is 1.
 */

/** A wavefront travels 0.5 su per bar (rule 6: space is time). */
export const SU_PER_BAR = 0.5;

/** Default sim step (fixed, Hz). */
export const SIM_HZ = 60;

/** Default lookahead between audio render position and sim time, in seconds (tuned in experiment D). */
export const LOOKAHEAD_S = 0.03;

/** The rule of 23. */
export const UNITS = 23;

export interface WorldSize {
  /** Width in su. */
  w: number;
  /** Height in su. */
  h: number;
  /** Long side / short side, ≥ 1. */
  aspect: number;
  /** CSS px per su (short side in CSS px). */
  pxPerSu: number;
}

/** World size from a screen size in CSS px. */
export function worldSize(cssW: number, cssH: number): WorldSize {
  const w = Math.max(1, cssW);
  const h = Math.max(1, cssH);
  const short = Math.min(w, h);
  return { w: w / short, h: h / short, aspect: Math.max(w, h) / short, pxPerSu: short };
}

/** CSS px (top-left origin, y down) → su (centre origin, y up). */
export function pxToSu(px: number, py: number, cssW: number, cssH: number, out: { x: number; y: number }): void {
  const short = Math.max(1, Math.min(cssW, cssH));
  out.x = (px - cssW / 2) / short;
  out.y = (cssH / 2 - py) / short;
}

/** su → CSS px. */
export function suToPx(x: number, y: number, cssW: number, cssH: number, out: { x: number; y: number }): void {
  const short = Math.max(1, Math.min(cssW, cssH));
  out.x = x * short + cssW / 2;
  out.y = cssH / 2 - y * short;
}

/** Beat Ring spacing in su: 0.5 × timeMul / beatsPerBar. */
export function ringSpacing(beatsPerBar: number, timeMul = 1): number {
  return (SU_PER_BAR * timeMul) / beatsPerBar;
}

/** Wave speed in su per second at a tempo. */
export function lightSpeed(bpm: number, beatsPerBar: number, timeMul = 1): number {
  const barSeconds = (60 / bpm) * beatsPerBar;
  return (SU_PER_BAR * timeMul) / barSeconds;
}

/** Height → scale degree: round(y / 0.1). */
export function degreeFromY(y: number): number {
  return Math.round(y / 0.1);
}

/** Stereo width from width ÷ height: 0.6 at ≤ 1, linear to 1.0 at 1.8. */
export function stereoWidth(wOverH: number): number {
  if (wOverH <= 1) return 0.6;
  if (wOverH >= 1.8) return 1.0;
  return 0.6 + ((wOverH - 1) / 0.8) * 0.4;
}

/** x → pan in [-1, 1]: (2x / width) × stereoWidth. */
export function panFromX(x: number, w: number, h: number): number {
  const p = ((2 * x) / w) * stereoWidth(w / h);
  return p < -1 ? -1 : p > 1 ? 1 : p;
}

/** Cooling half-life multiplier from Heat: 2^(−2 × (Heat − 0.5)). */
export function heatHalfLifeScale(heat: number): number {
  return Math.pow(2, -2 * (heat - 0.5));
}

/** Clamp helper. */
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** dB → linear gain. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** MIDI-style semitone → Hz, A4 = 440. */
export function midiToHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}
