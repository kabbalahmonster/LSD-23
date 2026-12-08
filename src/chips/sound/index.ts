/**
 * Sound chip registry: the socket host constructs chips by id (SoundChipId). Chips are built
 * once at host start-up, so a hot-swap never allocates on the audio thread.
 */
import type { SoundChipFactory } from '../../audio/socket';
import { SoundChipId } from '../../core/types';
import { createHalcyon } from './halcyon';
import { installHalcyon } from './halcyon/kit';

export const SOUND_CHIPS: Partial<Record<number, SoundChipFactory>> = {
  [SoundChipId.Halcyon]: createHalcyon,
};

/** ROM installers per chip id: (rom, half) → writes patches and recipes. */
export const SOUND_CHIP_INSTALLERS: Partial<Record<number, (rom: Uint8Array, half: 0 | 1) => void>> = {
  [SoundChipId.Halcyon]: installHalcyon,
};

export { installHalcyon };
