/**
 * Consoles (15 "Consoles: named pairings"): eight sound + video pairings, each with its own boot chime. Pure data, no
 * UI and no audio: the Hardware Bay names a Console from here, startup screens pick theirs from here, the Governor
 * looks up the chime and the socket host plays it in whichever chip has just been seated.
 *
 * A chime is a small score, not code: any chip can play one, in its own voice, because it only asks for a role, a
 * pitch and a strength through the socket agreement (Thin claims, released after they ring). Nothing here is musical
 * logic in a chip, or chip logic in the Governor.
 */
import { Role, SoundChipId, VideoChipId } from '../core/types';

export interface Chime {
  /** Frequency ratios from the chime's root, in order. At most MAX_CHIME_NOTES. */
  notes: readonly number[];
  /** Seconds between note starts. */
  stepS: number;
  /** Seconds each note may ring after the last has started. */
  ringS: number;
  /** Strength of the first note, 0..1, and how much each following note drops. */
  level: number;
  fall: number;
  /** The role the notes are struck on. */
  role: Role;
  /** Decay multiplier passed with each Strike. */
  decay: number;
}

export const MAX_CHIME_NOTES = 6;

/** Row 0 is the default, for a pairing with no Console. Index into this with chimeForConsole. */
export const CHIMES: readonly Chime[] = [
  { notes: [1, 1.5, 2, 3], stepS: 0.075, ringS: 0.45, level: 0.42, fall: 0.12, role: Role.Bell, decay: 0.6 }, // no Console
  { notes: [1, 1.5, 2, 2.5, 3], stepS: 0.06, ringS: 0.5, level: 0.42, fall: 0.08, role: Role.Bell, decay: 0.7 }, // Model 23: a bright rise, the machine that shouldn't exist
  { notes: [1, 2, 1.5, 3], stepS: 0.09, ringS: 0.4, level: 0.44, fall: 0.06, role: Role.Pluck, decay: 0.7 }, // Sixteen: the living room, wrongly remembered
  { notes: [2, 3], stepS: 0.11, ringS: 0.22, level: 0.4, fall: 0.05, role: Role.Lead, decay: 0.4 }, // Pocket: two notes, flat batteries
  { notes: [1, 1, 1], stepS: 0.14, ringS: 0.12, level: 0.36, fall: 0, role: Role.Pluck, decay: 0.25 }, // Terminal: the office computer clears its throat
  { notes: [1.5, 1.25, 1], stepS: 0.12, ringS: 0.6, level: 0.42, fall: 0.04, role: Role.Lead, decay: 0.9 }, // Cabinet: warm, unstable, falling
  { notes: [1, 1.189, 1.5, 1.782, 2, 3], stepS: 0.045, ringS: 0.35, level: 0.38, fall: 0.05, role: Role.Pluck, decay: 0.5 }, // Demo Machine: faster than it should be
  { notes: [1, 1.335, 1.5], stepS: 0.16, ringS: 0.8, level: 0.4, fall: 0.04, role: Role.Pad, decay: 1.1 }, // Deluxe: a cockpit that clears its voice
  { notes: [3, 2, 1.5, 1], stepS: 0.17, ringS: 1, level: 0.3, fall: 0.03, role: Role.Bell, decay: 1.4 }, // Observatory: slow, and for reasons nobody can recall
];

export interface Console {
  name: string;
  sound: number;
  video: number;
  /** Row of CHIMES. */
  chime: number;
}

export const CONSOLES: readonly Console[] = [
  { name: 'Model 23', sound: SoundChipId.Halcyon, video: VideoChipId.Nebula, chime: 1 },
  { name: 'Sixteen', sound: SoundChipId.Halcyon, video: VideoChipId.Prism, chime: 2 },
  { name: 'Pocket', sound: SoundChipId.Sparrow, video: VideoChipId.Silt, chime: 3 },
  { name: 'Terminal', sound: SoundChipId.TinWhisker, video: VideoChipId.Glyph, chime: 4 },
  { name: 'Cabinet', sound: SoundChipId.Marrow, video: VideoChipId.Cathode, chime: 5 },
  { name: 'Demo Machine', sound: SoundChipId.Mnemosyne, video: VideoChipId.Copper, chime: 6 },
  { name: 'Deluxe', sound: SoundChipId.Psalm, video: VideoChipId.Horizon, chime: 7 },
  { name: 'Observatory', sound: SoundChipId.Dust, video: VideoChipId.Nebula, chime: 8 },
];

/** The Console a sound + video pairing is, or null. A second sound chip doesn't change which: it's that Console, with a Daughterboard. */
export function consoleFor(sound: number, video: number): Console | null {
  for (const c of CONSOLES) if (c.sound === sound && c.video === video) return c;
  return null;
}

/** The chime row for a pairing: its Console's, or the default. */
export const chimeForConsole = (sound: number, video: number): number => consoleFor(sound, video)?.chime ?? 0;
