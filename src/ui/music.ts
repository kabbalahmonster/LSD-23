/**
 * Small music readouts for the UI (hover preview, Tides readout). Display only: the Governor owns
 * the real pitch decisions (23 "Pitch").
 */
import { SCALE_NAMES, SCALE_INTERVALS } from '../governor/vocab';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const SCALE_LABELS = ['MAJOR', 'MINOR', 'DORIAN', 'PHRYGIAN', 'MIXOLYDIAN', 'LYDIAN', 'MAJ PENT', 'MIN PENT', 'CHROMATIC'] as const;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Semitones above the key root for a scale degree counted from the Tide root (23 "Degree from height"). */
export function degreeSemitones(degree: number, scale: number, tideRoot = 0): number {
  const steps = SCALE_INTERVALS[SCALE_NAMES[scale] ?? 'major'] ?? SCALE_INTERVALS.major;
  const n = steps.length;
  const oct = Math.floor(degree / n);
  const d = mod(degree, n);
  let semi = 0;
  for (let i = 0; i < d; i++) semi += steps[i];
  return tideRoot + oct * 12 + semi;
}

/** Note name (no octave) for a degree in a key/scale with the current Tide root. */
export function degreeName(degree: number, key: number, scale: number, tideRoot = 0): string {
  return NOTE_NAMES[mod(key + degreeSemitones(degree, scale, tideRoot), 12)];
}

/** Name of the current Tide root. */
export function tideName(key: number, tideRoot: number): string {
  return NOTE_NAMES[mod(key + Math.round(tideRoot), 12)];
}
