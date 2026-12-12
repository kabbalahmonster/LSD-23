/**
 * Shared vocabulary (design/21-data-model.md). Numeric codes are used across threads,
 * so they are plain `as const` objects (safe with isolatedModules), never TS enums.
 *
 * OWNERSHIP: this file is a cross-module contract. Add new codes at the END of a table;
 * never renumber an existing one (Cartridges and channels depend on them).
 */

export const Kind = {
  Pulse: 0,
  Spark: 1,
  Mass: 2,
  Stream: 3,
  Pulsar: 4,
  String: 5,
  Void: 6,
  /** Not matter: Visitors appear in snapshots with this kind. */
  Visitor: 7,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];
export const KIND_NAMES = ['pulse', 'spark', 'mass', 'stream', 'pulsar', 'string', 'void', 'visitor'] as const;

/** The ten musical roles. Order = role-bus index. */
export const Role = {
  Kick: 0,
  Snare: 1,
  Hat: 2,
  Tom: 3,
  Clang: 4,
  Bass: 5,
  Lead: 6,
  Pad: 7,
  Pluck: 8,
  Bell: 9,
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const ROLE_COUNT = 10;
export const ROLE_NAMES = ['kick', 'snare', 'hat', 'tom', 'clang', 'bass', 'lead', 'pad', 'pluck', 'bell'] as const;

/** What a voice asks for. Each chip sets what a tier costs (16-sound-chips.md). */
export const Tier = { None: 0, Thin: 1, Medium: 2, Full: 3, Keeper: 4 } as const;
export type Tier = (typeof Tier)[keyof typeof Tier];

/** Matter flags (bitfield). */
export const Flag = {
  Immortal: 1,
  PitchLocked: 2,
  Muted: 4,
  Parked: 8,
  /** Planted by a Visitor. */
  Temporary: 16,
  Corrupted: 32,
  /** Physically held by a finger/cursor: gravity and collisions don't move it. */
  Held: 64,
  /** Pulse: this ring strikes matter. */
  Strikes: 128,
  /** Pulse: a reflection (its strikes carry the echo flag). */
  Echo: 256,
  /** Pulsar: is the anchor. */
  Anchor: 512,
  /** Created by a Ghost replay. */
  GhostMade: 1024,
  /** Free (thrown / knocked loose) Mass. */
  Free: 2048,
  /** Spark: audible (lives in the Audible World with sound). */
  Audible: 4096,
  /** Stream: still being drawn. */
  Drawing: 8192,
  /** Dying: fading out (Panic sweep, deletion farewell). */
  Dying: 16384,
  /** Shared: voice is time-sharing (mirrored from Chip Report). */
  Sharing: 32768,
  /**
   * Mass or String: ignore Beat Ring capture when parked (the Inspector's SNAP toggle, off). The touch
   * equivalent of holding Shift (rule 11). Session 6. Not saved in Cartridges (only the position is).
   */
  NoSnap: 65536,
} as const;

/** Leash named points (23-music-and-audio-spec.md). */
export const Leash = { Locked: 0, Groove: 0.33, Drift: 0.66, Feral: 1 } as const;

export const Gravity = { None: 0, Down: 1, Well: 2, Wind: 3, Tilt: 4 } as const;
export type Gravity = (typeof Gravity)[keyof typeof Gravity];
export const Edges = { Reflect: 0, Wrap: 1, Absorb: 2 } as const;
export type Edges = (typeof Edges)[keyof typeof Edges];
export const TimeLaw = { Half: 0.5, Normal: 1, Double: 2 } as const;

/** Macro ids for setMacro. */
export const Macro = { Leash: 0, Crunch: 1, Heat: 2, Threshold: 3, Strangeness: 4 } as const;
export type Macro = (typeof Macro)[keyof typeof Macro];

/** Law ids for setLaw. */
export const Law = {
  Gravity: 0,
  /** Gravity strength multiplier / well strength. */
  GravityStrength: 1,
  Edges: 2,
  Reflections: 3,
  Viscosity: 4,
  Elasticity: 5,
  Time: 6,
  Interference: 7,
  /** PARK on/off (owner, 2026-12-10): off = nothing parks, every Mass is free under the Laws. */
  Park: 8,
} as const;
export type Law = (typeof Law)[keyof typeof Law];

/** Pulsar dial list (23-music-and-audio-spec.md). Index stored in the Pulsar. */
export const PulsarRate = {
  Pattern: 0,
  Whole: 1,
  Half: 2,
  Quarter: 3,
  Eighth: 4,
  Sixteenth: 5,
  TripletEighth: 6,
  TwentyThree: 7,
} as const;
export const PULSAR_RATE_COUNT = 8;

/** Sources of Intents. 0 = player. Ghosts are 1..23, Visitors are 100+. */
export const Source = { Player: 0, GhostBase: 1, VisitorBase: 100 } as const;

/** Pressure stages. */
export const Pressure = { Abundant: 1, Thin: 2, Share: 3, Crush: 4 } as const;

/**
 * Sound chip ids (stable codes, also used in reports and Cartridges). 0–6 are the first row of the Hardware Bay,
 * 7–13 the second (28, D61). An id existing here doesn't mean the chip is built: `BUILT_CHIPS` (src/app/chips.ts)
 * says which are, and only those are ever selectable, rolled, crawled, restored or shown as seatable.
 */
export const SoundChipId = {
  Halcyon: 0, Sparrow: 1, TinWhisker: 2, Mnemosyne: 3, Marrow: 4, Psalm: 5, Dust: 6,
  Sinew: 7, Cantor: 8, Moth: 9, Velvet: 10, Spool: 11, Sieve: 12, Bramble: 13,
} as const;
export const SOUND_CHIP_KEYS = ['halcyon', 'sparrow', 'tinwhisker', 'mnemosyne', 'marrow', 'psalm', 'dust', 'sinew', 'cantor', 'moth', 'velvet', 'spool', 'sieve', 'bramble'] as const;
export const VideoChipId = {
  Nebula: 0, Prism: 1, Cathode: 2, Glyph: 3, Copper: 4, Horizon: 5, Silt: 6,
  Tally: 7, Filament: 8, Hall: 9, Ridge: 10, Strata: 11, Press: 12, Marquee: 13,
} as const;
export const VIDEO_CHIP_KEYS = ['nebula', 'prism', 'cathode', 'glyph', 'copper', 'horizon', 'silt', 'tally', 'filament', 'hall', 'ridge', 'strata', 'press', 'marquee'] as const;
/** Chips per row of the Hardware Bay tray. Ids 0..6 are row one, 7..13 row two. */
export const CHIPS_PER_ROW = 7;
/** Chip ids per kind in the design: two rows of seven. Valid ids are 0..CHIP_ID_COUNT − 1. */
export const CHIP_ID_COUNT = 14;
/** Is this id on the second row (28)? */
export const isSecondRow = (id: number): boolean => id >= CHIPS_PER_ROW && id < CHIP_ID_COUNT;
/** A chip id from a key ('sinew') or a number ('7'), or −1. For tools (the crawler's --chips) and test filters. */
export function chipIdFromKey(kind: 'sound' | 'video', s: string): number {
  const keys: readonly string[] = kind === 'sound' ? SOUND_CHIP_KEYS : VIDEO_CHIP_KEYS;
  const k = keys.indexOf(s.trim().toLowerCase());
  if (k >= 0) return k;
  const n = Number(s);
  return s.trim() !== '' && Number.isInteger(n) && n >= 0 && n < CHIP_ID_COUNT ? n : -1;
}

/** Population limits (22-input-and-physics-spec.md). */
export const LIMITS = {
  pulsar: 8,
  mass: 23,
  string: 12,
  audibleSpark: 64,
  stream: 8,
  void: 3,
  pulse: 64,
  streamPoints: 64,
  visitors: 7,
} as const;

/** Home hues per kind (07-visual-language.md), as 0xRRGGBB. Index by Kind. */
export const HOME_HUES = [
  0x3ff2ff, // Pulse: cyan
  0xffe9a8, // Spark: white-gold
  0xff7a2a, // Mass: ember orange
  0xff3fd2, // Stream: magenta
  0xffb22e, // Pulsar: amber
  0x9dff3a, // String: acid green
  0x8a4dff, // Void: ultraviolet rim
  0x7dffcf, // Visitor: mint, always
] as const;

/** Setting ids for Intent.setSetting (device settings the Sim/audio need; never stored in Cartridges). */
export const SettingId = {
  volume: 0,
  safeLight: 1,
  reducedMotion: 2,
  haptics: 3,
  speakerVoicing: 4,
  glyphScale: 5,
  highContrast: 6,
  oneFinger: 7,
  /** Device tilt (src/input/tilt.ts): value = gravity x on screen, third field = y, in g (length ≤ 1). Used by Gravity: Tilt. */
  tilt: 8,
} as const;

/**
 * Stream energies (27-stream-energies.md, D60). The code a Stream carries in its matter record, its
 * snapshot record (OE.stream.energy) and the beginStream Intent (p2). Plasma is today's Stream and the
 * default (rule 12). Additive contract, Session 7: never renumber.
 */
export const Energy = { Plasma: 0, Fire: 1, Lightning: 2, Acid: 3 } as const;
export type Energy = (typeof Energy)[keyof typeof Energy];
export const ENERGY_COUNT = 4;
/** Three-letter labels for the ENERGY key (27 §Choosing an energy). */
export const ENERGY_LABELS = ['PLS', 'FIR', 'BLT', 'ACD'] as const;
export const ENERGY_NAMES = ['Plasma', 'Fire', 'Lightning', 'Acid'] as const;
/** Any number → a legal energy code (non-finite or out of range → Plasma). Safe for untrusted input. */
export function toEnergy(v: unknown): Energy {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
  return (n >= 0 && n < ENERGY_COUNT ? n : 0) as Energy;
}
