/**
 * Silt's tables in Working Memory (17 §Silt; 13 memory map: $7000–$BFFF video tables, damage reaches
 * it from Slip; rule 8). The LCD's own data, read every frame, so Corruption shows only through these
 * bytes (rule 9) and healing restores them:
 *
 *   +$000  2    magic 'S' 'T'
 *   +$002  1    version (1)
 *   +$010  27   the three tints (olive, grey, sickly backlight blue) × shades 1..3 × RGB.
 *               Shade 0 is always black: the crystal at rest passes no light, so silence is black.
 *   +$040  128  8 ordered-dither patterns × 16 thresholds (4 × 4, row-major, 0..255)
 *   +$100  256  row drivers, one per row slot (row & 255): bit 7 = dead row (never refreshes),
 *               bit 6 = inverted row (lit shades swap 1 ↔ 3). All zero when clean.
 * Damage to a tint byte puts a wrong colour in one shade; to a pattern byte, a speck in a dither; to
 * a driver byte, a dead or inverted row (17 Corruption: "dead rows, stuck pixels, and bands of
 * inverted shades"). Every byte value decodes to something valid.
 */

import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 1; 28 video banks): where the tables sit when Silt is seated alone. */
export const SILT_BASE = 0xb800;
export const SILT_BYTES = 0x200;
export const ST = { magic: 0x000, version: 0x002, tints: 0x010, patterns: 0x040, rows: 0x100 } as const;
export const SILT_TINTS = 3;
export const SILT_PATTERNS = 8;
export const SILT_ROW_SLOTS = 256;
export const ROW_DEAD = 0x80;
export const ROW_INVERT = 0x40;

/** Pattern indices. 0..4 run from coarse (low notes) to fine (high notes): pitch → dither pattern. */
export const PAT = { cluster: 0, coarse: 1, diagonal: 2, bayer: 3, fine: 4, rows: 5, cols: 6, noise: 7 } as const;
export const PITCH_PATTERNS = 5;

/** Tints, shades 1..3 (0xRRGGBB): olive, grey, sickly backlight blue. Negative-mode LCD: lit = light. */
const TINTS = [
  [0x2c4a14, 0x6f8f24, 0xb9cf6a],
  [0x2e3236, 0x7a8086, 0xc8ccc8],
  [0x123a4a, 0x3d86a0, 0x9fe0ee],
];

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const PATTERNS: number[][] = [
  // cluster dot: big blobs (the lowest notes)
  [12, 5, 6, 13, 4, 0, 1, 7, 11, 3, 2, 8, 15, 10, 9, 14],
  // coarse checker: 2 × 2 blocks
  [0, 0, 8, 8, 0, 0, 8, 8, 8, 8, 0, 0, 8, 8, 0, 0].map((v, i) => v + (BAYER4[i] >> 2)),
  // diagonal lines
  [0, 4, 8, 12, 4, 8, 12, 0, 8, 12, 0, 4, 12, 0, 4, 8].map((v, i) => v + (BAYER4[i] & 3)),
  // Bayer 4 × 4
  BAYER4,
  // fine checker: pixel-level (the highest notes)
  [0, 8, 0, 8, 8, 0, 8, 0, 0, 8, 0, 8, 8, 0, 8, 0].map((v, i) => v + (BAYER4[i] >> 1)),
  // rows (Streams' flow)
  [0, 1, 2, 3, 8, 9, 10, 11, 4, 5, 6, 7, 12, 13, 14, 15],
  // columns
  [0, 8, 4, 12, 1, 9, 5, 13, 2, 10, 6, 14, 3, 11, 7, 15],
  // a fixed noise
  [7, 13, 2, 10, 15, 0, 9, 5, 3, 11, 6, 14, 8, 1, 12, 4],
];

export function cleanSiltTable(): Uint8Array {
  const b = new Uint8Array(SILT_BYTES);
  b[ST.magic] = 0x53; // 'S'
  b[ST.magic + 1] = 0x54; // 'T'
  b[ST.version] = 1;
  for (let t = 0; t < SILT_TINTS; t++)
    for (let s = 0; s < 3; s++) {
      const c = TINTS[t][s];
      const o = ST.tints + (t * 3 + s) * 3;
      b[o] = (c >> 16) & 255;
      b[o + 1] = (c >> 8) & 255;
      b[o + 2] = c & 255;
    }
  for (let p = 0; p < SILT_PATTERNS; p++) for (let i = 0; i < 16; i++) b[ST.patterns + p * 16 + i] = Math.min(255, Math.round(((PATTERNS[p][i] % 16) + 0.5) * 16));
  return b;
}

const CLEAN = cleanSiltTable();

/** Table installer (src/chips/video/tables.ts): copies the clean table to `at` (its home, $B800) and claims that bank. */
export function installSiltTable(rom: Uint8Array, at: number = SILT_BASE): void {
  rom.set(CLEAN, at);
  claimVideoBank(rom, VideoChipId.Silt, at);
}

export interface SiltTable {
  /** 3 tints × shades 1..3 × RGB, 0..1. */
  tints: Float32Array;
  /** 8 × 16 thresholds 0..1. */
  patterns: Float32Array;
  /** 256 row driver bytes. */
  rows: Uint8Array;
  fromMemory: boolean;
  damage: number;
}

export function newSiltTable(): SiltTable {
  const t: SiltTable = { tints: new Float32Array(27), patterns: new Float32Array(128), rows: new Uint8Array(256), fromMemory: false, damage: 0 };
  decode(CLEAN, 0, t);
  return t;
}

function installed(mem: Uint8Array, at: number): boolean {
  for (let i = at; i < at + 0x100; i += 3) if (mem[i] !== 0) return true;
  return false;
}

/** Decode the live table (the clean one before memory exists). Safe for any bytes; allocation-free. */
export function readSiltTable(mem: Uint8Array | null, t: SiltTable): void {
  const at = videoTableAt(mem, VideoChipId.Silt, SILT_BASE);
  if (mem && at >= 0 && mem.length >= at + SILT_BYTES && installed(mem, at)) {
    decode(mem, at, t);
    t.fromMemory = true;
    let d = 0;
    for (let i = 0; i < SILT_BYTES; i++) if (mem[at + i] !== CLEAN[i]) d++;
    t.damage = d;
  } else {
    decode(CLEAN, 0, t);
    t.fromMemory = false;
    t.damage = 0;
  }
}

function decode(m: Uint8Array, o: number, t: SiltTable): void {
  for (let i = 0; i < 27; i++) t.tints[i] = m[o + ST.tints + i] / 255;
  for (let i = 0; i < 128; i++) t.patterns[i] = m[o + ST.patterns + i] / 256;
  for (let i = 0; i < SILT_ROW_SLOTS; i++) t.rows[i] = m[o + ST.rows + i];
}

/**
 * Which tint the Dimension's palette suggests (17: olive, grey, or a sickly backlight blue): a grey
 * accent gets grey, a blue one gets the backlight, everything else the olive.
 */
export function tintFor(accent: Float32Array): number {
  const r = accent[0],
    g = accent[1],
    b = accent[2];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  if (sat < 0.22) return 1;
  let h = 0;
  const d = mx - mn;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h >= 170 && h <= 265 ? 2 : 0;
}
