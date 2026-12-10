/**
 * Video chip registry: id → factory. Add Copper, Horizon, Silt… here; the host never changes.
 * Unknown ids fall back to Nebula (the default chip) so a bad Cartridge never leaves a black screen.
 */
import { VideoChipId } from '../../core/types';
import type { VideoChip, VideoChipFactory } from './types';
import { createNebula } from './nebula';
import { createGlyph } from './glyph';
import { createPrism } from './prism';
import { createCathode } from './cathode';

const FACTORIES = new Map<number, VideoChipFactory>([
  [VideoChipId.Nebula, createNebula],
  [VideoChipId.Glyph, createGlyph],
  [VideoChipId.Prism, createPrism],
  [VideoChipId.Cathode, createCathode],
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
