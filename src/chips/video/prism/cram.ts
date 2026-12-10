/**
 * Prism's colour RAM: 4 palettes of 16 colours, 64 in all, each a 9-bit word (3 bits per channel, 512 possible
 * colours: 17 §Prism). Rebuilt every frame from the Dimension palette (Shared Zone, $6000), so Corruption of the
 * Shared Zone shows at once, and from the sound: loudness sets the palette's brightness and harshness turns the
 * cycle palette.
 *
 *   P0  0      backdrop (black; a faint tint only while the Bang blooms)
 *       1..12  the field ramp (the Dimension's ramp): light lingering on the void
 *       13..15 accent dim, accent, accent lit
 *   P1  16     true black (opaque holes)
 *       17..24 matter base colour, by kind       25..31 matter dim, by kind (Pulse..Void)
 *   P2  32     unused
 *       33..40 matter lit, by kind               41..47 the white-hot ramp
 *   P3  48     unused
 *       49..63 the cycle palette: 15 steps of the Stream colour, rotated by palette cycling
 *
 * Halcyon + Prism (15 Cross-Bus): Prism decodes only seven address lines, so Halcyon's patch table shows through its
 * colour RAM. Every byte where the live patch table differs from Halcyon's factory bytes XORs into the colour word it
 * lands on (address mod 128): one bad byte breaks a timbre and a colour at the same moment.
 */
import { Kind } from '../../../core/types';
import type { Palette } from '../palette';

export const CRAM = { backdrop: 0, field: 1, fieldSteps: 12, accentDim: 13, accent: 14, accentLit: 15, black: 16, base: 17, dim: 25, lit: 33, hot: 41, cycle: 49, cycleSteps: 15 } as const;
export const CRAM_SIZE = 64;
export const CRAM_BYTES = CRAM_SIZE * 2;

/** Hues a sprite or pixel can carry: the eight kinds, then the accent and white. */
export const HUE = { accent: 8, white: 9 } as const;

export interface CramInput {
  palette: Palette;
  /** Master loudness 0..1 → palette brightness (in 9-bit steps). */
  loud: number;
  /** Cycle palette rotation 0..14. */
  cycle: number;
  /** Bits per channel: 3 clean; Crunch drops it to 2, then 1 ("the palette shrinks"). */
  bits: number;
  /** Pressure 4: every colour falls onto four steps of the ramp. */
  collapse: boolean;
  /** Bang bloom on the backdrop, 0..1 (already limited for Safe Light by the caller). */
  bangTint: number;
  /** Per-word XOR from the Cross-Bus mirror, or null. */
  xor: Uint16Array | null;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** sRGB floats → 9-bit word. */
export function q9(r: number, g: number, b: number): number {
  return (Math.round(clamp01(r) * 7) << 6) | (Math.round(clamp01(g) * 7) << 3) | Math.round(clamp01(b) * 7);
}

/** Fewer bits per channel, re-expanded to the 0..7 range. */
export function reduceBits(w: number, bits: number): number {
  if (bits >= 3) return w & 0x1ff;
  const ch = (s: number) => {
    const v = (w >> s) & 7;
    if (bits <= 1) return v >= 4 ? 7 : 0;
    return Math.round((Math.round((v / 7) * 3) / 3) * 7);
  };
  return (ch(6) << 6) | (ch(3) << 3) | ch(0);
}

export const w9r = (w: number) => ((w >> 6) & 7) / 7;
export const w9g = (w: number) => ((w >> 3) & 7) / 7;
export const w9b = (w: number) => (w & 7) / 7;

const lum9 = (w: number) => 0.2126 * w9r(w) + 0.7152 * w9g(w) + 0.0722 * w9b(w);

/**
 * Fill `words` (64 × 9-bit) and `rgba` (64 × RGBA8, for the GPU) from the inputs. Allocation-free.
 */
export function buildCram(inp: CramInput, words: Uint16Array, rgba: Uint8Array): void {
  const P = inp.palette;
  const lv = 0.62 + 0.38 * clamp01(inp.loud);
  const k = P.kinds;
  const set = (i: number, r: number, g: number, b: number) => {
    words[i] = q9(r, g, b);
  };
  const mixW = (c: number, t: number) => c + (1 - c) * t;
  // P0: backdrop and field.
  const bt = clamp01(inp.bangTint);
  set(CRAM.backdrop, P.accent[0] * bt, P.accent[1] * bt, P.accent[2] * bt);
  for (let i = 1; i <= CRAM.fieldSteps; i++) {
    // Ramp steps 1..12 carry the void's tint up to the accent; the field is only ever dim light.
    const s = Math.min(15, i + 1);
    set(i, P.ramp[s * 3] * 0.85, P.ramp[s * 3 + 1] * 0.85, P.ramp[s * 3 + 2] * 0.85);
  }
  set(CRAM.accentDim, P.accent[0] * 0.45, P.accent[1] * 0.45, P.accent[2] * 0.45);
  set(CRAM.accent, P.accent[0], P.accent[1], P.accent[2]);
  set(CRAM.accentLit, mixW(P.accent[0], 0.5), mixW(P.accent[1], 0.5), mixW(P.accent[2], 0.5));
  // P1, P2: matter.
  words[CRAM.black] = 0;
  words[32] = 0;
  words[48] = 0;
  for (let h = 0; h < 8; h++) {
    const r = k[h * 3];
    const g = k[h * 3 + 1];
    const b = k[h * 3 + 2];
    const m = h === Kind.Visitor ? 1 : lv;
    set(CRAM.base + h, r * m, g * m, b * m);
    if (h < 7) set(CRAM.dim + h, r * 0.42 * m, g * 0.42 * m, b * 0.42 * m);
    set(CRAM.lit + h, mixW(r, 0.42) * m, mixW(g, 0.42) * m, mixW(b, 0.42) * m);
  }
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    set(CRAM.hot + i, 0.55 + 0.45 * t, 0.42 + 0.58 * t, 0.26 + 0.74 * t);
  }
  // P3: the cycle palette, one bright band in fifteen, rotated (palette cycling: Streams flow without moving a pixel).
  const sr = k[Kind.Stream * 3];
  const sg = k[Kind.Stream * 3 + 1];
  const sb = k[Kind.Stream * 3 + 2];
  const rot = ((Math.floor(inp.cycle) % CRAM.cycleSteps) + CRAM.cycleSteps) % CRAM.cycleSteps;
  for (let i = 0; i < CRAM.cycleSteps; i++) {
    const ph = ((i + rot) % CRAM.cycleSteps) / CRAM.cycleSteps;
    const band = Math.pow(0.5 + 0.5 * Math.cos(ph * Math.PI * 2), 1.6);
    const b = (0.42 + 0.58 * band) * lv;
    const w = Math.max(0, band - 0.75) * 2.2;
    set(CRAM.cycle + i, mixW(sr * b, w), mixW(sg * b, w), mixW(sb * b, w));
  }
  // The Cross-Bus mirror: damaged patch bytes land on colour words.
  if (inp.xor) for (let i = 1; i < CRAM_SIZE; i++) if (inp.xor[i]) words[i] = (words[i] ^ inp.xor[i]) & 0x1ff;
  // Pressure 4: four colours, from the ramp, by brightness. Crunch: fewer bits per channel.
  if (inp.collapse) {
    const steps = [q9(P.ramp[6], P.ramp[7], P.ramp[8]), q9(P.ramp[18], P.ramp[19], P.ramp[20]), q9(P.ramp[30], P.ramp[31], P.ramp[32]), q9(P.ramp[45], P.ramp[46], P.ramp[47])];
    for (let i = 1; i < CRAM_SIZE; i++) {
      const w = words[i];
      if (w === 0) continue;
      const L = lum9(w);
      words[i] = steps[L > 0.6 ? 3 : L > 0.3 ? 2 : L > 0.1 ? 1 : 0];
    }
  }
  if (inp.bits < 3) for (let i = 0; i < CRAM_SIZE; i++) words[i] = reduceBits(words[i], inp.bits);
  for (let i = 0; i < CRAM_SIZE; i++) {
    const w = words[i];
    rgba[i * 4] = Math.round(w9r(w) * 255);
    rgba[i * 4 + 1] = Math.round(w9g(w) * 255);
    rgba[i * 4 + 2] = Math.round(w9b(w) * 255);
    rgba[i * 4 + 3] = 255;
  }
}

/**
 * Shade code (1..5, 6 black) × hue (0..9) × brightness shift → CRAM index. Pattern codes 7..15 are cycle colours and
 * ignore the hue. `out` is a 10 × 4 × 16 table, rebuilt only when the mapping changes (it doesn't, per frame).
 */
export function buildShadeLut(out: Uint8Array): void {
  for (let hue = 0; hue < 10; hue++) {
    for (let shift = 0; shift < 4; shift++) {
      for (let code = 0; code < 16; code++) {
        const o = (hue * 4 + shift) * 16 + code;
        if (code === 0) {
          out[o] = 0;
          continue;
        }
        if (code === 6) {
          out[o] = CRAM.black;
          continue;
        }
        if (code >= 7) {
          out[o] = CRAM.cycle + ((code - 7) * 2 + shift) % CRAM.cycleSteps;
          continue;
        }
        const s = Math.min(5, code + shift);
        out[o] = shadeIndex(hue, s);
      }
    }
  }
}

/** One shade (1 dim .. 5 white) of a hue → CRAM index. */
export function shadeIndex(hue: number, s: number): number {
  if (hue === HUE.accent) return [CRAM.accentDim, CRAM.accentDim, CRAM.accent, CRAM.accentLit, CRAM.hot + 4, CRAM.hot + 6][s];
  if (hue === HUE.white) return [CRAM.hot, CRAM.hot + 1, CRAM.hot + 3, CRAM.hot + 5, CRAM.hot + 6, CRAM.hot + 6][s];
  const h = hue & 7;
  switch (s) {
    case 1:
      return h < 7 ? CRAM.dim + h : CRAM.base + h;
    case 2:
      return CRAM.base + h;
    case 3:
      return CRAM.lit + h;
    case 4:
      return CRAM.hot + 4;
    default:
      return CRAM.hot + 6;
  }
}
