/**
 * Video chip registry: id → factory. Add a chip here; the host never changes.
 * Unknown ids fall back to Nebula (the default chip) so a bad Cartridge never leaves a black screen.
 */
import { VideoChipId } from '../../core/types';
import type { VideoChip, VideoChipFactory } from './types';
import { createNebula } from './nebula';
import { createGlyph } from './glyph';
import { createHorizon } from './horizon';
import { createPrism } from './prism';
import { createCathode } from './cathode';
import { createCopper } from './copper';
import { createSilt } from './silt';

const FACTORIES = new Map<number, VideoChipFactory>([
  [VideoChipId.Nebula, createNebula],
  [VideoChipId.Glyph, createGlyph],
  [VideoChipId.Horizon, createHorizon],
  [VideoChipId.Prism, createPrism],
  [VideoChipId.Cathode, createCathode],
  [VideoChipId.Copper, createCopper],
  [VideoChipId.Silt, createSilt],
]);

export function registerVideoChip(id: number, factory: VideoChipFactory): void {
  FACTORIES.set(id, factory);
}

export function createVideoChip(id: number): VideoChip {
  return (FACTORIES.get(id) ?? createNebula)();
}

export function hasVideoChip(id: number): boolean {
  return FACTORIES.has(id);
}
