/**
 * Prism's pattern ROM in Working Memory (17 §Prism: "A shader draws them from a tile atlas in Working Memory";
 * 13 memory map: $7000–$BFFF video tables, reached by Slip, healed from the Clean Image).
 *
 * Layout (video region, owned by Video):
 *   $7800–$87FF  128 patterns × 8 × 8 pixels, 4 bits per pixel (32 bytes a tile; high nibble = left pixel).
 *
 * A pixel value is a SHADE CODE, not a colour: the sprite or tile carries a hue (the kind's colour), and the
 * code says how bright that hue is at that pixel. That is how 4 palettes of 16 can colour eight kinds of matter
 * with one set of shapes ("Prism attribute words": pattern, hue, brightness, mode).
 *
 *   0       transparent
 *   1..5    dim, base, lit, hot, white
 *   6       black (opaque: an outline or a hole)
 *   7..15   palette-cycled colours 0..8 (they flow when the cycle palette turns)
 *
 * The chip reads the patterns EVERY frame, so damaged bytes really do draw wrong tiles ("wrong tiles and swapped
 * palettes: the cartridge-tilt look"), and healing restores them. All 256 byte values decode to valid pixels.
 */

import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 0; 28 video banks): where the atlas sits when Prism is seated alone. */
export const PRISM_ATLAS_BASE = 0x7800;
export const PRISM_TILES = 128;
export const PRISM_TILE_BYTES = 32;
export const PRISM_ATLAS_BYTES = PRISM_TILES * PRISM_TILE_BYTES;

/** Shade codes. */
export const SC = { clear: 0, dim: 1, base: 2, lit: 3, hot: 4, white: 5, black: 6, cycle: 7 } as const;

/** A pattern: its first tile and its size in tiles (row-major inside the block). */
export interface Pattern {
  t0: number;
  w: number;
  h: number;
}

/** Where each pattern lives in the atlas. Balls step 8 → 16 → 32 → 64 px (17: "Masses snap between them as they grow"). */
export const PT = {
  empty: { t0: 0, w: 1, h: 1 },
  dither12: { t0: 1, w: 1, h: 1 },
  dither25: { t0: 2, w: 1, h: 1 },
  dither50: { t0: 3, w: 1, h: 1 },
  dither75: { t0: 4, w: 1, h: 1 },
  mote: { t0: 5, w: 1, h: 1 },
  sparkA: { t0: 6, w: 1, h: 1 },
  sparkB: { t0: 7, w: 1, h: 1 },
  dot: { t0: 8, w: 1, h: 1 },
  pin: { t0: 9, w: 1, h: 1 },
  cursor: { t0: 10, w: 2, h: 2 },
  pulsarA: { t0: 14, w: 2, h: 2 },
  pulsarB: { t0: 18, w: 2, h: 2 },
  visitorA: { t0: 22, w: 2, h: 2 },
  visitorB: { t0: 26, w: 2, h: 2 },
  ball8: { t0: 30, w: 1, h: 1 },
  ball16: { t0: 31, w: 2, h: 2 },
  ball32: { t0: 35, w: 4, h: 4 },
  ball64: { t0: 51, w: 8, h: 8 },
  /** 115..127: a stream bead and spare tiles (the Fake Crash draws garbage from whatever is here). */
  bead: { t0: 115, w: 1, h: 1 },
} as const satisfies Record<string, Pattern>;

/** The stepped ball sizes, smallest first. */
export const BALLS: readonly Pattern[] = [PT.ball8, PT.ball16, PT.ball32, PT.ball64];

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export const bayer4 = (x: number, y: number): number => BAYER4[(y & 3) * 4 + (x & 3)] / 16;
/** The same 4 × 4 ordered-dither thresholds, 0..15/16, row-major. */
export const BAYER = new Float32Array(BAYER4.map((v) => v / 16));

/** Write a w×h-tile pattern from a pixel function (value 0..15) into the atlas bytes. */
function putPattern(rom: Uint8Array, base: number, p: Pattern, px: (x: number, y: number) => number): void {
  const W = p.w * 8;
  const H = p.h * 8;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x += 2) {
      const t = p.t0 + (y >> 3) * p.w + (x >> 3);
      const a = base + t * PRISM_TILE_BYTES + (y & 7) * 4 + ((x & 7) >> 1);
      rom[a] = ((px(x, y) & 15) << 4) | (px(x + 1, y) & 15);
    }
  }
}

/** A lit sphere, N px across, with dithered bands and a white glint: 16-bit "chrome ball" shading. */
function ballPx(N: number): (x: number, y: number) => number {
  const lx = -0.42;
  const ly = -0.56;
  const lz = Math.sqrt(1 - lx * lx - ly * ly);
  return (x, y) => {
    const u = (x + 0.5 - N / 2) / (N / 2);
    const v = (y + 0.5 - N / 2) / (N / 2);
    const d2 = u * u + v * v;
    if (d2 > 1) return SC.clear;
    const z = Math.sqrt(1 - d2);
    const diff = Math.max(0, u * lx + v * ly + z * lz);
    if (N <= 8) return d2 > 0.6 ? SC.dim : diff > 0.85 ? SC.hot : SC.base;
    // A thin dark rim reads as an edge on any backdrop (shape, not colour: 07).
    if (d2 > 0.86) return SC.dim;
    const spec = Math.pow(diff, 18);
    if (spec > 0.55) return SC.white;
    const lvl = 1 + diff * 2.6 + spec + (bayer4(x, y) - 0.5) * 0.55;
    return lvl >= 3.35 ? SC.hot : lvl >= 2.55 ? SC.lit : lvl >= 1.7 ? SC.base : SC.dim;
  };
}

function ditherPx(density: number): (x: number, y: number) => number {
  return (x, y) => (bayer4(x, y) < density ? SC.dim : SC.clear);
}

/** 1-tile shapes drawn from little bitmaps: '.' clear, digits = shade codes. */
function art(rows: readonly string[]): (x: number, y: number) => number {
  return (x, y) => {
    const r = rows[y];
    if (!r) return 0;
    const c = r[x];
    return c === undefined || c === '.' ? 0 : c.charCodeAt(0) - 48;
  };
}

const MOTE = ['........', '........', '...2....', '..343...', '...2....', '........', '........', '........'];
const SPARK_A = ['...1....', '...2....', '...3....', '1235321.', '...3....', '...2....', '...1....', '........'];
const SPARK_B = ['1.....1.', '.2...2..', '..3.3...', '...5....', '..3.3...', '.2...2..', '1.....1.', '........'];
const DOT = ['........', '........', '........', '...33...', '...33...', '........', '........', '........'];
const PIN = ['........', '.33333..', '.3...3..', '.3.5.3..', '.3...3..', '.33333..', '........', '........'];
const BEAD = ['........', '..789...', '.7898...', '.8989...', '..898...', '........', '........', '........'];
// 16 × 16 shapes.
const CURSOR = [
  '.......3........',
  '.......3........',
  '.......3........',
  '.......2........',
  '................',
  '..33.......33...',
  '..3.........3...',
  '3332...5...2333.',
  '..3.........3...',
  '..33.......33...',
  '................',
  '.......2........',
  '.......3........',
  '.......3........',
  '.......3........',
  '................',
];
// The beacon at rest, then breathing out on the beat (arms reach further, the core goes white).
const PULSAR_A = [
  '................',
  '................',
  '.......2........',
  '.......2........',
  '....1..3..1.....',
  '.....2.3.2......',
  '......343.......',
  '..2233454332....',
  '......343.......',
  '.....2.3.2......',
  '....1..3..1.....',
  '.......2........',
  '.......2........',
  '................',
  '................',
  '................',
];
const PULSAR_B = [
  '.......1........',
  '.......2........',
  '..1....3....1...',
  '...2...3...2....',
  '....2..3..2.....',
  '.....3.4.3......',
  '......454.......',
  '1233445554433...',
  '......454.......',
  '.....3.4.3......',
  '....2..3..2.....',
  '...2...3...2....',
  '..1....3....1...',
  '.......2........',
  '.......1........',
  '................',
];
// The Visitor: a little craft with a dome and a row of running lights (they swap between the two frames).
const VISITOR_A = [
  '................',
  '................',
  '................',
  '.....2333.......',
  '....234432......',
  '....345543......',
  '..1233333321....',
  '.234444444432...',
  '23535353535332..',
  '.234444444432...',
  '..1222222221....',
  '....1.1.1.1.....',
  '................',
  '................',
  '................',
  '................',
];
const VISITOR_B = [
  '................',
  '................',
  '................',
  '.....2333.......',
  '....234432......',
  '....345543......',
  '..1233333321....',
  '.234444444432...',
  '23353535353532..',
  '.234444444432...',
  '..1222222221....',
  '.....1.1.1.1....',
  '................',
  '................',
  '................',
  '................',
];

/** Table installer (src/chips/video/tables.ts): writes the 128 patterns at `at` (its home, $7800) and claims that bank. */
export function installPrismRom(rom: Uint8Array, at: number = PRISM_ATLAS_BASE): void {
  writeAtlas(rom, at);
  claimVideoBank(rom, VideoChipId.Prism, at);
}

/** The clean atlas into `out` at `base` (also the built-in fallback before Working Memory exists). */
export function writeAtlas(out: Uint8Array, base: number): void {
  out.fill(0, base, base + PRISM_ATLAS_BYTES);
  putPattern(out, base, PT.dither12, ditherPx(0.13));
  putPattern(out, base, PT.dither25, ditherPx(0.25));
  putPattern(out, base, PT.dither50, ditherPx(0.5));
  putPattern(out, base, PT.dither75, ditherPx(0.75));
  putPattern(out, base, PT.mote, art(MOTE));
  putPattern(out, base, PT.sparkA, art(SPARK_A));
  putPattern(out, base, PT.sparkB, art(SPARK_B));
  putPattern(out, base, PT.dot, art(DOT));
  putPattern(out, base, PT.pin, art(PIN));
  putPattern(out, base, PT.bead, art(BEAD));
  putPattern(out, base, PT.cursor, art(CURSOR));
  putPattern(out, base, PT.pulsarA, art(PULSAR_A));
  putPattern(out, base, PT.pulsarB, art(PULSAR_B));
  putPattern(out, base, PT.visitorA, art(VISITOR_A));
  putPattern(out, base, PT.visitorB, art(VISITOR_B));
  for (const b of BALLS) putPattern(out, base, b, ballPx(b.w * 8));
}

const CLEAN = new Uint8Array(PRISM_ATLAS_BYTES);
writeAtlas(CLEAN, 0);

/**
 * The live atlas, unpacked to one byte a pixel for the compositor (128 × 64 bytes).
 * Before Working Memory exists, or while the region is blank, the built-in ROM is used.
 * Returns true if anything changed. Safe for any bytes. Allocation-free.
 */
export function readAtlas(mem: Uint8Array | null, raw: Uint8Array, px: Uint8Array): boolean {
  let src: Uint8Array = CLEAN;
  let o = 0;
  const at = videoTableAt(mem, VideoChipId.Prism, PRISM_ATLAS_BASE);
  if (mem && at >= 0 && mem.length >= at + PRISM_ATLAS_BYTES) {
    for (let i = at + 32; i < at + PRISM_ATLAS_BYTES; i += 29) {
      if (mem[i] !== 0) {
        src = mem;
        o = at;
        break;
      }
    }
  }
  let changed = false;
  for (let i = 0; i < PRISM_ATLAS_BYTES; i++) {
    const b = src[o + i];
    if (raw[i] === b) continue;
    raw[i] = b;
    changed = true;
    const t = i >> 5;
    const r = (i >> 2) & 7;
    const c = (i & 3) * 2;
    const p = t * 64 + r * 8 + c;
    px[p] = b >> 4;
    px[p + 1] = b & 15;
  }
  return changed;
}

/** How many atlas bytes differ from the clean ROM (diagnostics, the boot screen, tests). */
export function atlasDamage(raw: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < PRISM_ATLAS_BYTES; i++) if (raw[i] !== CLEAN[i]) n++;
  return n;
}
