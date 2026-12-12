/**
 * Cathode's phosphors (17: "Green, amber, white or two-colour overlay") and the tube's response, shared by the GPU
 * output shader and the CPU reference so the two agree.
 *
 * The phosphor buffer holds energy in three channels: phosphor A (the world), phosphor B (hot light: flashes,
 * fingers, the Bang; in duo mode, time: Pulses and Pulsars) and mint (Visitors, always: 07). The screen shows
 * 1 − e^(−k·E) of each phosphor's colour, and very hot cores burn toward white, as a real tube does.
 */
import { HOME_HUES, Kind } from '../../../core/types';
import type { CameraTrack } from '../horizon/chip-camera';

export const P_GREEN = [0.36, 1.0, 0.46] as const;
export const P_AMBER = [1.0, 0.66, 0.16] as const;
export const P_WHITE = [0.82, 0.9, 1.0] as const;
export const P_MINT = [((HOME_HUES[Kind.Visitor] >> 16) & 255) / 255, ((HOME_HUES[Kind.Visitor] >> 8) & 255) / 255, (HOME_HUES[Kind.Visitor] & 255) / 255] as const;

/** Energy below this is gone: both tubes subtract it each frame, so the void returns to true black. */
export const DECAY_EPS = 0.004;

/** Tube response: how fast energy saturates, and where cores start to burn white. */
export const TONE_K = 0.24;
export const WHITE_FROM = 3.2;
export const WHITE_TO = 9;
export const WHITE_MAX = 0.55;

/**
 * The two phosphor colours for a mode (0 auto, 1 green, 2 amber, 3 white, 4 duo) and the Dimension's accent.
 * Auto picks the tube closest to the accent: warm accents get amber, cool greens get green, blues and greys white.
 * Writes A, B, mint into `out` (9 floats).
 */
export function phosphorColours(mode: number, accent: ArrayLike<number>, out: Float32Array): void {
  let A: readonly number[] = P_GREEN;
  let B: readonly number[] = P_WHITE;
  if (mode === 1) A = P_GREEN;
  else if (mode === 2) A = P_AMBER;
  else if (mode === 3) A = P_WHITE;
  else if (mode === 4) {
    A = P_GREEN;
    B = P_AMBER;
  } else {
    const r = accent[0];
    const g = accent[1];
    const b = accent[2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx > 1e-3 ? (mx - mn) / mx : 0;
    let h = 0;
    if (mx - mn > 1e-4) {
      if (mx === r) h = ((g - b) / (mx - mn)) % 6;
      else if (mx === g) h = (b - r) / (mx - mn) + 2;
      else h = (r - g) / (mx - mn) + 4;
      h = (h * 60 + 360) % 360;
    }
    if (sat < 0.25) A = P_WHITE;
    else if (h < 62 || h >= 285) A = P_AMBER;
    else if (h < 185) A = P_GREEN;
    else A = P_WHITE;
    // A white tube's hot light is amber-tinted; a coloured tube's burns white.
    if (A === P_WHITE) B = [1.0, 0.86, 0.62];
  }
  out[0] = A[0];
  out[1] = A[1];
  out[2] = A[2];
  out[3] = B[0];
  out[4] = B[1];
  out[5] = B[2];
  out[6] = P_MINT[0];
  out[7] = P_MINT[1];
  out[8] = P_MINT[2];
}

/** Energy (3 channels) → display colour, 0..1 (the CPU twin of the output shader's tone). */
export function tone(ea: number, eb: number, em: number, ph: Float32Array, out: Float32Array, o: number): void {
  const fa = 1 - Math.exp(-TONE_K * ea);
  const fb = 1 - Math.exp(-TONE_K * eb);
  const fm = 1 - Math.exp(-TONE_K * em);
  let r = ph[0] * fa + ph[3] * fb + ph[6] * fm;
  let g = ph[1] * fa + ph[4] * fb + ph[7] * fm;
  let b = ph[2] * fa + ph[5] * fb + ph[8] * fm;
  const e = ea + eb + em;
  const t = e <= WHITE_FROM ? 0 : e >= WHITE_TO ? 1 : (e - WHITE_FROM) / (WHITE_TO - WHITE_FROM);
  const w = t * t * (3 - 2 * t) * WHITE_MAX;
  r += (Math.min(1, r * 1.4 + 0.25) - r) * w;
  g += (Math.min(1, g * 1.4 + 0.25) - g) * w;
  b += (Math.min(1, b * 1.4 + 0.25) - b) * w;
  out[o] = Math.min(1, r);
  out[o + 1] = Math.min(1, g);
  out[o + 2] = Math.min(1, b);
}

/**
 * Carrying the phosphor with the camera (26, N1). A pixel at p (target px, y up, centre c) this frame shows the piece
 * of the world that was at c + (p − c)·k + (sx, sy) last frame: k = last zoom ÷ this zoom, s = the camera's step at
 * last frame's zoom, in px (short side S px). Chosen over fading fast while the camera moves: the afterglow is
 * Cathode's character, and moving it costs one bilinear read per pixel, only while the camera moves. `cut` (a jump)
 * drops the old light instead.
 */
export interface Reprojection {
  move: boolean;
  cut: boolean;
  k: number;
  sx: number;
  sy: number;
}
export function reprojection(t: CameraTrack, S: number, out: Reprojection): Reprojection {
  out.move = t.moved && !t.cut;
  out.cut = t.cut;
  out.k = t.prevZoom / t.zoom;
  out.sx = t.dx * t.prevZoom * S;
  out.sy = t.dy * t.prevZoom * S;
  return out;
}
