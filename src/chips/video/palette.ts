/**
 * Palettes in the Shared Zone (Working Memory $6000, src/memory/map.ts): 32 palettes × 32 RGB colours.
 * Palette 0 is the live palette of the active Dimension.
 *
 * Layout of one palette (PROPOSED by Video; the map leaves it to the region owner — see the report):
 *   colour 0       tint: colours the empty void
 *   colour 1       accent of the Dimension
 *   colours 2..9   matter colours by Kind (Pulse … Visitor): home hues blended 30% toward the accent
 *   colours 10..25 a 16-step cycle ramp (dark → accent → white-hot) used by Crunch palette cycling
 *   colours 26..31 reserved
 * Every byte value is a valid colour, so the decoder is safe for all 256 values by construction.
 * Visitors are always mint (07), whatever the bytes say.
 */
import { PALETTE_BASE, PALETTE_BYTES, PALETTE_COLOURS } from '../../memory/map';
import { HOME_HUES, Kind } from '../../core/types';

export const PAL = { tint: 0, accent: 1, kinds: 2, ramp: 10, rampLength: 16 } as const;

/** Decoded palette, sRGB-encoded floats 0..1. */
export interface Palette {
  tint: Float32Array;
  accent: Float32Array;
  /** 8 kinds × RGB. */
  kinds: Float32Array;
  /** 16 × RGB. */
  ramp: Float32Array;
  /** True if it came from Working Memory (false = built-in default). */
  fromMemory: boolean;
  /** Bumped whenever the values change (lets chips skip uniform uploads). */
  version: number;
}

/** The Nursery / House palette (14): tint #0c0810, accent #ffb36b. */
export const DEFAULT_TINT = 0x0c0810;
export const DEFAULT_ACCENT = 0xffb36b;

/** The 23 Style palettes from 14-style-encyclopedia.md, index = Style number − 1: [tint, accent]. */
export const STYLE_PALETTES: ReadonlyArray<readonly [number, number]> = [
  [0x06080f, 0x6cf08a], [0x090616, 0x39c8ff], [0x040a12, 0xff9ad5], [0x100618, 0xff5ec4], [0x0c0810, 0xffb36b],
  [0x050608, 0x9fb4c7], [0x0a0b02, 0xe6f23c], [0x04061a, 0x7ad7ff], [0x060a12, 0xd6e2ff], [0x060c06, 0xa5e063],
  [0x0c0614, 0xff8ad1], [0x06040c, 0x8a5cff], [0x0a0612, 0xb08cff], [0x0c0806, 0xffcf5c], [0x0d0a06, 0xd9a066],
  [0x120404, 0xff3b30], [0x0a0a0a, 0xf2f2f2], [0x0a0606, 0xc7c7c7], [0x04060a, 0x5cffd6], [0x040a06, 0x52d273],
  [0x0a0a06, 0xf2c14e], [0x08080a, 0xffffff], [0x03060c, 0x8fb8de],
];

const MINT = HOME_HUES[Kind.Visitor];

function hexTo(rgb: number, out: Float32Array | Uint8Array, o: number, bytes: boolean): void {
  const r = (rgb >> 16) & 255;
  const g = (rgb >> 8) & 255;
  const b = rgb & 255;
  if (bytes) {
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
  } else {
    out[o] = r / 255;
    out[o + 1] = g / 255;
    out[o + 2] = b / 255;
  }
}

/** Mix two 0xRRGGBB colours. */
export function mixHex(a: number, b: number, t: number): number {
  const m = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

/** The 32 colours of a palette from a tint and an accent (the 30% blend rule from 14). */
export function buildPaletteColours(tint: number, accent: number): number[] {
  const c = new Array<number>(PALETTE_COLOURS).fill(0);
  c[PAL.tint] = tint;
  c[PAL.accent] = accent;
  for (let k = 0; k < 8; k++) c[PAL.kinds + k] = k === Kind.Visitor ? MINT : mixHex(HOME_HUES[k], accent, 0.3);
  for (let i = 0; i < PAL.rampLength; i++) {
    const t = i / (PAL.rampLength - 1);
    c[PAL.ramp + i] = t < 0.6 ? mixHex(tint, accent, t / 0.6) : mixHex(accent, 0xfff4e8, (t - 0.6) / 0.4);
  }
  return c;
}

/** Write palette `slot` (0..31) into a ROM / memory image. */
export function writePalette(bytes: Uint8Array, slot: number, tint: number, accent: number): void {
  const base = PALETTE_BASE + (slot & 31) * PALETTE_BYTES;
  const cols = buildPaletteColours(tint, accent);
  for (let i = 0; i < PALETTE_COLOURS; i++) hexTo(cols[i], bytes, base + i * 3, true);
}

/**
 * ROM installer (register in src/app/rom.ts): palette 0 = default live palette (House / Nursery),
 * palettes 1..23 = the Style palettes from 14. The Dimension loader copies slot n into palette 0.
 */
export function installPalettes(rom: Uint8Array): void {
  writePalette(rom, 0, DEFAULT_TINT, DEFAULT_ACCENT);
  for (let i = 0; i < STYLE_PALETTES.length; i++) writePalette(rom, i + 1, STYLE_PALETTES[i][0], STYLE_PALETTES[i][1]);
}

export function newPalette(): Palette {
  const p: Palette = {
    tint: new Float32Array(3),
    accent: new Float32Array(3),
    kinds: new Float32Array(24),
    ramp: new Float32Array(48),
    fromMemory: false,
    version: 0,
  };
  setDefaultPalette(p);
  return p;
}

/** The built-in default (used before Working Memory exists). */
export function setDefaultPalette(p: Palette): void {
  const cols = buildPaletteColours(DEFAULT_TINT, DEFAULT_ACCENT);
  hexTo(cols[PAL.tint], p.tint, 0, false);
  hexTo(cols[PAL.accent], p.accent, 0, false);
  for (let k = 0; k < 8; k++) hexTo(cols[PAL.kinds + k], p.kinds, k * 3, false);
  for (let i = 0; i < PAL.rampLength; i++) hexTo(cols[PAL.ramp + i], p.ramp, i * 3, false);
  if (p.fromMemory) p.version++;
  p.fromMemory = false;
}

/**
 * Decode palette 0 from Working Memory into `p`. Safe for any bytes. If the palette is all zero
 * (memory exists but nothing installed it yet), the built-in default is used.
 * Returns true if anything changed.
 */
export function readPalette(mem: Uint8Array | null, p: Palette, slot = 0): boolean {
  if (!mem || mem.length < PALETTE_BASE + PALETTE_BYTES * 32) {
    if (p.fromMemory) {
      setDefaultPalette(p);
      return true;
    }
    return false;
  }
  const base = PALETTE_BASE + (slot & 31) * PALETTE_BYTES;
  let any = 0;
  for (let i = 0; i < 30; i++) any |= mem[base + i];
  if (any === 0) {
    if (p.fromMemory) {
      setDefaultPalette(p);
      return true;
    }
    return false;
  }
  let changed = !p.fromMemory;
  const put = (arr: Float32Array, o: number, colour: number) => {
    const a = base + colour * 3;
    for (let c = 0; c < 3; c++) {
      const v = mem[a + c] / 255;
      if (arr[o + c] !== v) {
        arr[o + c] = v;
        changed = true;
      }
    }
  };
  put(p.tint, 0, PAL.tint);
  put(p.accent, 0, PAL.accent);
  for (let k = 0; k < 8; k++) {
    if (k === Kind.Visitor) {
      hexTo(MINT, p.kinds, k * 3, false);
      continue;
    }
    put(p.kinds, k * 3, PAL.kinds + k);
  }
  for (let i = 0; i < PAL.rampLength; i++) put(p.ramp, i * 3, PAL.ramp + i);
  p.fromMemory = true;
  if (changed) p.version++;
  return changed;
}
