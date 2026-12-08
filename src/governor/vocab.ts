/**
 * Governor vocabulary: closed lists shared by the Style data and the byte tables.
 * Numeric codes are stored in Working Memory, so never renumber; append only.
 */

/** The closed Taboo list (14-style-encyclopedia.md "What each Taboo does"). Bit index in the Taboo mask. */
export const Taboo = {
  noSustain: 0,
  noReverbTails: 1,
  maxVoices: 2,
  keepKick: 3,
  noDrop: 4,
  noMelody: 5,
  noChords: 6,
  singleLead: 7,
  requireSwing: 8,
  forbidSwing: 9,
  onGridOnly: 10,
  noFourOnFloor: 11,
  noBusyMix: 12,
  noSuddenEvents: 13,
  noInterruptions: 14,
} as const;
export type TabooName = keyof typeof Taboo;
export const TABOO_NAMES = Object.keys(Taboo) as TabooName[];
export const TABOO_COUNT = 15;

export const tabooMask = (names: readonly TabooName[]): number => names.reduce((m, n) => m | (1 << Taboo[n]), 0);

/** The nine scales, in table order (index stored in WM). Intervals in semitones. */
export const SCALE_NAMES = ['major', 'naturalMinor', 'dorian', 'phrygian', 'mixolydian', 'lydian', 'majorPent', 'minorPent', 'chromatic'] as const;
export type ScaleName = (typeof SCALE_NAMES)[number];
export const SCALE_COUNT = 9;
export const SCALE_INTERVALS: Record<ScaleName, readonly number[]> = {
  major: [2, 2, 1, 2, 2, 2, 1],
  naturalMinor: [2, 1, 2, 2, 1, 2, 2],
  dorian: [2, 1, 2, 2, 2, 1, 2],
  phrygian: [1, 2, 2, 2, 1, 2, 2],
  mixolydian: [2, 2, 1, 2, 2, 1, 2],
  lydian: [2, 2, 2, 1, 2, 2, 1],
  majorPent: [2, 2, 3, 2, 3],
  minorPent: [3, 2, 2, 3, 2],
  chromatic: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
};
export const scaleIndex = (s: ScaleName): number => SCALE_NAMES.indexOf(s);

export const Family = { Machine: 0, Club: 1, Broken: 2, Extreme: 3, Space: 4 } as const;
export type Family = (typeof Family)[keyof typeof Family];
export const FAMILY_NAMES = ['machine', 'club', 'broken', 'extreme', 'space'] as const;

/** Epoch types (23 §Epochs). */
export const Epoch = { None: 0, Slow: 1, Layered: 2, Drop: 3 } as const;
export type Epoch = (typeof Epoch)[keyof typeof Epoch];
export const EPOCH_COUNT = 4;

/** Visitors (12-visitors.md), bit index in the likely-Visitors mask. */
export const Visitor = { Saucer: 0, Surveyor: 1, Swarm: 2, Mimic: 3, Gardener: 4, Hive: 5, Oracle: 6, Parasite: 7, Fnord: 8 } as const;
export type VisitorName = keyof typeof Visitor;
export const VISITOR_NAMES = Object.keys(Visitor) as VisitorName[];
export const VISITOR_COUNT = 9;
export const ALL_VISITORS_MASK = (1 << VISITOR_COUNT) - 1;

/** Key names (pitch classes), C = 0. */
export const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
export const keyIndex = (k: string): number => {
  const i = (KEY_NAMES as readonly string[]).indexOf(k);
  if (i < 0) throw new Error(`unknown key ${k}`);
  return i;
};

/** Anchor pattern step values. */
export const Step = { Rest: 0, Kick: 1, Snare: 2, Both: 3 } as const;
