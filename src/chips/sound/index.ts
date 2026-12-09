/**
 * Sound chip registry: the socket host constructs chips by id (SoundChipId). Every built chip is in
 * the worklet bundle (they're small) and is built once at host start-up, so a hot-swap never
 * allocates on the audio thread.
 *
 * Hot-swap and Working Memory: a chip reads its tables from its patch half and its recipes from the
 * half's ten program slots. Both are shared by whichever chip sits in that socket, so when the Sim
 * sends Op.installChip it writes the new chip's tables into the ROM and Clean Image with
 * `installSoundChipClean`. The socket host writes the same bytes into live Working Memory on the swap's own
 * sample (from images it built at start-up), and the outgoing chip plays out its tail on a private snapshot, so
 * neither chip ever reads the other's tables. Before the world starts `installSoundChipTables` writes all three.
 */
import type { SoundChipDescriptor, SoundChipFactory } from '../../audio/socket';
import { SoundChipId } from '../../core/types';
import { PATCH_A, PATCH_B, PATCH_HALF, programAddr, programSlotFor } from '../../memory/map';
import type { WorkingMemory } from '../../memory/working-memory';
import { createHalcyon, HALCYON_DESC } from './halcyon';
import { installHalcyon } from './halcyon/kit';
import { createSparrow, SPARROW_DESC } from './sparrow/sparrow';
import { installSparrow } from './sparrow/kit';
import { createMnemosyne, MNEMOSYNE_DESC } from './mnemosyne/mnemosyne';
import { installMnemosyne } from './mnemosyne/kit';
import { createTinWhisker, TINWHISKER_DESC } from './tinwhisker/tinwhisker';
import { installTinWhisker } from './tinwhisker/kit';
import { createPsalm, PSALM_DESC } from './psalm/psalm';
import { installPsalm } from './psalm/kit';
import { createMarrow, MARROW_DESC } from './marrow/marrow';
import { installMarrow } from './marrow/kit';

import { createDust, DUST_DESC } from './dust/dust';
import { installDust } from './dust/kit';

export const SOUND_CHIPS: Partial<Record<number, SoundChipFactory>> = {
  [SoundChipId.Dust]: createDust,
  [SoundChipId.Marrow]: createMarrow,
  [SoundChipId.Halcyon]: createHalcyon,
  [SoundChipId.Sparrow]: createSparrow,
  [SoundChipId.Mnemosyne]: createMnemosyne,
  [SoundChipId.TinWhisker]: createTinWhisker,
  [SoundChipId.Psalm]: createPsalm,
};

/** Descriptors per chip id: what the Chip panel builds a chip's controls from. */
export const SOUND_CHIP_DESCS: Partial<Record<number, SoundChipDescriptor>> = {
  [SoundChipId.Dust]: DUST_DESC,
  [SoundChipId.Marrow]: MARROW_DESC,
  [SoundChipId.Halcyon]: HALCYON_DESC,
  [SoundChipId.Sparrow]: SPARROW_DESC,
  [SoundChipId.Mnemosyne]: MNEMOSYNE_DESC,
  [SoundChipId.TinWhisker]: TINWHISKER_DESC,
  [SoundChipId.Psalm]: PSALM_DESC,
};

/** ROM installers per chip id: (rom, half) → writes patches and recipes. */
export const SOUND_CHIP_INSTALLERS: Partial<Record<number, (rom: Uint8Array, half: 0 | 1) => void>> = {
  [SoundChipId.Dust]: installDust,
  [SoundChipId.Marrow]: installMarrow,
  [SoundChipId.Halcyon]: installHalcyon,
  [SoundChipId.Sparrow]: installSparrow,
  [SoundChipId.Mnemosyne]: installMnemosyne,
  [SoundChipId.TinWhisker]: installTinWhisker,
  [SoundChipId.Psalm]: installPsalm,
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

/**
 * Sim side, during play: ROM and Clean Image only. Live Working Memory is left to the host's swap (healing may
 * land a few of the new bytes a moment early; they are the bytes the host is about to write anyway).
 */
export function installSoundChipClean(wm: WorkingMemory, id: number, half: 0 | 1): boolean {
  const inst = SOUND_CHIP_INSTALLERS[id];
  if (!inst || !wm.rom || !wm.clean) return false;
  const scratch = new Uint8Array(wm.rom.length);
  inst(scratch, half);
  for (const [a, b] of soundChipRanges(half)) {
    wm.rom.set(scratch.subarray(a, b), a);
    wm.clean.set(scratch.subarray(a, b), a);
  }
  return true;
}

export { installMnemosyne };
export { installTinWhisker };
export { installHalcyon, installSparrow };
