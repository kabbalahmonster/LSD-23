/**
 * The ENERGY key (27-stream-energies.md, D60): which energy new Streams get. Tap (or V on desktop) cycles
 * Plasma → Fire → Lightning → Acid. Pure model + pixel icons; the key itself is an ActionKey in the Action Row.
 */
import { ENERGY_COUNT, ENERGY_LABELS, ENERGY_NAMES, HOME_HUES, Kind, toEnergy } from '../core/types';

/** 7×7 pixel icons, one per energy, drawn like the ROM's Action Row icons ('#' lit). Different shapes, not just colours. */
export const ENERGY_ICONS: ReadonlyArray<readonly string[]> = [
  // Plasma: a smooth ribbon
  ['.......', '.##....', '#..#..#', '....##.', '.##....', '#..#..#', '....##.'],
  // Fire: a flame
  ['...#...', '..##...', '..###..', '.##.##.', '.#...#.', '.#...#.', '..###..'],
  // Lightning: a bolt
  ['....##.', '...##..', '..##...', '.#####.', '...##..', '..##...', '.##....'],
  // Acid: a drop, dripping
  ['...#...', '..###..', '.#####.', '.#####.', '..###..', '.......', '...#...'],
];

/** Key hues: the Stream's magenta for Plasma; ember, white-blue and acid green for the others. */
export const ENERGY_HUES: readonly number[] = [HOME_HUES[Kind.Stream], 0xff7a2a, 0xbfe4ff, 0x9dff3a];

export const nextEnergy = (e: number): number => (toEnergy(e) + 1) % ENERGY_COUNT;
export const energyLabel = (e: number): string => ENERGY_LABELS[toEnergy(e)];
export const energyName = (e: number): string => ENERGY_NAMES[toEnergy(e)];
/** Blip pitch position 0..1 for an energy (each choice its own note). */
export const energyBlipPos = (e: number): number => toEnergy(e) / (ENERGY_COUNT - 1);
