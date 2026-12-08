/**
 * Sound chip registry: the socket host constructs chips by id (SoundChipId). Every built chip is in
 * the worklet bundle (they're small) and is built once at host start-up, so a hot-swap never
 * allocates on the audio thread.
 *
 * Hot-swap and Working Memory: a chip reads its tables from its patch half and its recipes from the
 * half's ten program slots. Both are shared by whichever chip sits in that socket, so when the Sim
 * sends Op.installChip it must also write the new chip's tables into the ROM, Clean Image and Working
 * Memory with `installSoundChipTables` — at the swap time (the host applies the swap on its sample),
 * so the outgoing chip never plays the incoming chip's bytes for long.
 */
import type { SoundChipFactory } from '../../audio/socket';
import { SoundChipId } from '../../core/types';
import { PATCH_A, PATCH_B, PATCH_HALF, programAddr, programSlotFor } from '../../memory/map';
import type { WorkingMemory } from '../../memory/working-memory';
import { createHalcyon } from './halcyon';
import { installHalcyon } from './halcyon/kit';
import { createSparrow } from './sparrow/sparrow';
import { installSparrow } from './sparrow/kit';

export const SOUND_CHIPS: Partial<Record<number, SoundChipFactory>> = {
  [SoundChipId.Halcyon]: createHalcyon,
  [SoundChipId.Sparrow]: createSparrow,
};

/** ROM installers per chip id: (rom, half) → writes patches and recipes. */
export const SOUND_CHIP_INSTALLERS: Partial<Record<number, (rom: Uint8Array, half: 0 | 1) => void>> = {
  [SoundChipId.Halcyon]: installHalcyon,
  [SoundChipId.Sparrow]: installSparrow,
};

/** Built sound chips (for chip availability: `setChipAvailable`). */
export const isSoundChipBuilt = (id: number): boolean => !!SOUND_CHIPS[id];

/** The byte ranges [start, end) a sound chip in `half` owns: its patch half and its ten program slots. */
export function soundChipRanges(half: 0 | 1): [number, number][] {
  const p0 = programAddr(programSlotFor(half, 0));
  return [
    [half === 0 ? PATCH_A : PATCH_B, (half === 0 ? PATCH_A : PATCH_B) + PATCH_HALF],
    [p0, p0 + 10 * 256],
  ];
}

/** Sim side, on a swap: write chip `id`'s tables for `half` into ROM, Clean Image and Working Memory. */
export function installSoundChipTables(wm: WorkingMemory, id: number, half: 0 | 1): boolean {
  const inst = SOUND_CHIP_INSTALLERS[id];
  if (!inst) return false;
  for (const [a, b] of soundChipRanges(half)) {
    // Clear the range first, so no byte of the outgoing chip's tables survives the swap.
    wm.install((rom) => {
      rom.fill(0, a, b);
      inst(rom, half);
    }, a, b);
  }
  return true;
}

export { installHalcyon, installSparrow };
