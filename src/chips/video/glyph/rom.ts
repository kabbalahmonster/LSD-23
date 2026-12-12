/**
 * Glyph's character ROM in Working Memory (17 §Glyph "Character ROM: 256 symbols, stored in Working
 * Memory"; 13 memory map: $7000–$BFFF video tables, damage reaches it from Slip).
 *
 * Layout (video region, owned by Video):
 *   $7000–$77FF  Glyph character ROM: 256 glyphs × 8 row bytes (bit 7 = leftmost pixel), same layout
 *                as `CHAR_ROM` in src/ui/font/charrom.ts.
 *
 * The chip reads it EVERY frame, so Corruption of these bytes really does decay the symbols, and
 * healing (the Clean Image) restores them. The interface's own font never reads Working Memory
 * (17: panels stay readable on all chips).
 */
import { CHAR_ROM, GLYPH_COUNT } from '../../../ui/font/charrom';
import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 0; 28 video banks): where the ROM sits when Glyph is seated alone. */
export const GLYPH_ROM_BASE = 0x7000;
export const GLYPH_ROM_BYTES = GLYPH_COUNT * 8;

/** Table installer (src/chips/video/tables.ts): copies the character ROM to `at` (its home, $7000) and claims that bank. */
export function installGlyphRom(rom: Uint8Array, at: number = GLYPH_ROM_BASE): void {
  rom.set(CHAR_ROM, at);
  claimVideoBank(rom, VideoChipId.Glyph, at);
}

/**
 * Copy the live character ROM into `out` (2,048 bytes). Before Working Memory exists, or while the ROM
 * region is still blank (nothing installed it), the built-in ROM is used. Returns true if `out` changed.
 * Safe for any bytes. Allocation-free.
 */
export function readGlyphRom(mem: Uint8Array | null, out: Uint8Array): boolean {
  let src: Uint8Array = CHAR_ROM;
  let o = 0;
  const at = videoTableAt(mem, VideoChipId.Glyph, GLYPH_ROM_BASE);
  if (mem && at >= 0 && mem.length >= at + GLYPH_ROM_BYTES) {
    // "Installed" = in a bank, and anything non-zero there. Corruption flips bits; it never blanks 2 KB.
    for (let i = at; i < at + GLYPH_ROM_BYTES; i += 7) {
      if (mem[i] !== 0) {
        src = mem;
        o = at;
        break;
      }
    }
  }
  let changed = false;
  for (let i = 0; i < GLYPH_ROM_BYTES; i++) {
    const b = src[o + i];
    if (out[i] !== b) {
      out[i] = b;
      changed = true;
    }
  }
  return changed;
}

/** Lit pixels per glyph (0..64), for the soft glow and the Crush "chunky" substitution. */
export function glyphCoverage(rom: Uint8Array, out: Uint8Array): void {
  for (let c = 0; c < GLYPH_COUNT; c++) {
    let bits = 0;
    for (let r = 0; r < 8; r++) {
      let b = rom[c * 8 + r];
      while (b) {
        bits += b & 1;
        b >>= 1;
      }
    }
    out[c] = bits;
  }
}

/** How many bytes of the live ROM differ from the clean one (diagnostic, tests). */
export function romDamage(rom: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < GLYPH_ROM_BYTES; i++) if (rom[i] !== CHAR_ROM[i]) n++;
  return n;
}
