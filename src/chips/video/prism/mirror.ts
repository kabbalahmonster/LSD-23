/**
 * Halcyon + Prism on the Cross-Bus (15: "Halcyon's patch table directly overlaps Prism's palettes: one bad byte hits
 * both"). The pairing itself is a row of data in src/data/cross-bus.ts (PALETTE_MIRRORS); this module only reads it.
 *
 * Prism's colour RAM decodes seven address lines, so a patch table seated beside it mirrors through all 64 colour
 * words (128 bytes). Clean patch bytes mirror as nothing; each byte that differs from the sound chip's factory table
 * XORs into the colour word at (offset mod 128) / 2. Healing restores the patch bytes, and the colours with them.
 * Allocation-free after the first use of each mirror (the factory bytes are built once, from the chip's own installer).
 */
import { SH } from '../../../core/protocol';
import { SoundChipId, VideoChipId } from '../../../core/types';
import { MEM_SIZE, PATCH_A, PATCH_B } from '../../../memory/map';
import { PALETTE_MIRRORS } from '../../../data/cross-bus';
import { installHalcyon } from '../../sound/halcyon/kit';
import { CRAM_SIZE } from './cram';

/** Factory installers for the sound chips that have a mirror row (only what's needed is bundled). */
const FACTORY: Partial<Record<number, (rom: Uint8Array, half: 0 | 1) => void>> = {
  [SoundChipId.Halcyon]: installHalcyon,
};

const factories = new Map<number, Uint8Array>();
function factoryOf(sound: number): Uint8Array | null {
  let f = factories.get(sound);
  if (f) return f;
  const install = FACTORY[sound];
  if (!install) return null;
  f = new Uint8Array(MEM_SIZE);
  install(f, 0);
  factories.set(sound, f);
  return f;
}

/**
 * Fill `xor` (64 words) with the mirrored damage for the sound chips seated now. Returns the number of differing
 * bytes seen (0 = clean: `xor` is all zero).
 */
export function mirrorXor(mem: Uint8Array | null, snap: Float64Array, hasWorld: boolean, xor: Uint16Array): number {
  xor.fill(0);
  if (!mem || !hasWorld || mem.length < MEM_SIZE) return 0;
  let diffs = 0;
  for (const row of PALETTE_MIRRORS) {
    if (row.video !== VideoChipId.Prism) continue;
    for (let half = 0; half < 2; half++) {
      const seated = half === 0 ? snap[SH.soundA] : snap[SH.soundB];
      if ((seated | 0) !== row.sound || !(seated >= 0)) continue;
      const fac = factoryOf(row.sound);
      if (!fac) continue;
      if (mem[(half === 0 ? PATCH_A : PATCH_B) + row.magic[0]] !== row.magic[1]) continue;
      const live0 = (half === 0 ? PATCH_A : PATCH_B) + row.offset;
      const fac0 = PATCH_A + row.offset;
      for (let i = 0; i < row.bytes; i++) {
        const d = mem[live0 + i] ^ fac[fac0 + i];
        if (!d) continue;
        diffs++;
        const a = i % (CRAM_SIZE * 2);
        const w = a >> 1;
        xor[w] ^= a & 1 ? d : (d & 1) << 8;
      }
    }
  }
  // The first word of each palette is black or transparent: the void stays true black whatever lands there.
  for (let i = 0; i < CRAM_SIZE; i++) xor[i] = i & 15 ? xor[i] & 0x1ff : 0;
  return diffs;
}
