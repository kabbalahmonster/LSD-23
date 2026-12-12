/**
 * The 23 Dimensions (14-style-encyclopedia.md "Dimension catalogue" and "Palettes").
 * A Dimension is a Style plus specifics: palette and kit (21 §Dimension). The app opens in slot 05, Nursery.
 *
 * Chips: while most chips are unbuilt, `resolveChips` falls back to Halcyon (sound) and Nebula (video).
 * The lead replaces the availability hook with `setChipAvailable` as chips land.
 */
import { SoundChipId, VideoChipId } from '../../core/types';
import { STYLES, type StyleChips } from '../styles';

export interface Palette {
  /** Void tint, 0xRRGGBB. */
  tint: number;
  /** Accent (matter hues blend 30% toward it), 0xRRGGBB. */
  accent: number;
}

export interface DimensionDef {
  /** 1..23 */
  slot: number;
  name: string;
  styleId: number;
  /** Changed Style values (none in the factory set). */
  overrides: Record<string, never>;
  palette: Palette;
  /** Kit id, if not the chip's default (0). */
  kit: number;
  /** Default chips (the Style's). */
  chips: StyleChips;
  /** Console name, or '' when the pairing has none. */
  console: string;
}

const NAMES = [
  'Coin Slot', 'Arcade Cathedral', 'Row Zero', 'Neon Tomorrow', 'Nursery', 'Accretion', 'Squelch Orbit', 'Event Horizon',
  'Chrome Signal', 'Bounce Cellar', 'Skip Protocol', 'Deep Pressure', 'Slow Collapse', 'Battle Circle', 'Dust Crate',
  'Cartridge Burn', 'No Permission', 'Iron Gallop', 'Bad Sector', 'Echo Chamber', 'Endless Road', 'Slow Phase', 'Deep Field',
] as const;

const CONSOLES: Record<number, string> = { 1: 'Pocket', 2: 'Sixteen, with a Daughterboard', 3: 'Demo Machine', 5: 'Model 23', 7: 'Cabinet', 8: 'Model 23', 18: 'Sixteen', 23: 'Observatory' };

const PALETTES: ReadonlyArray<[number, number]> = [
  [0x06080f, 0x6cf08a], [0x090616, 0x39c8ff], [0x040a12, 0xff9ad5], [0x100618, 0xff5ec4], [0x0c0810, 0xffb36b],
  [0x050608, 0x9fb4c7], [0x0a0b02, 0xe6f23c], [0x04061a, 0x7ad7ff], [0x060a12, 0xd6e2ff], [0x060c06, 0xa5e063],
  [0x0c0614, 0xff8ad1], [0x06040c, 0x8a5cff], [0x0a0612, 0xb08cff], [0x0c0806, 0xffcf5c], [0x0d0a06, 0xd9a066],
  [0x120404, 0xff3b30], [0x0a0a0a, 0xf2f2f2], [0x0a0606, 0xc7c7c7], [0x04060a, 0x5cffd6], [0x040a06, 0x52d273],
  [0x0a0a06, 0xf2c14e], [0x08080a, 0xffffff], [0x03060c, 0x8fb8de],
];

export const DIMENSIONS: readonly DimensionDef[] = NAMES.map((name, i) => ({
  slot: i + 1,
  name,
  styleId: STYLES[i].id,
  overrides: {},
  palette: { tint: PALETTES[i][0], accent: PALETTES[i][1] },
  kit: 0,
  chips: STYLES[i].chips,
  console: CONSOLES[i + 1] ?? '',
}));

export const DIMENSION_COUNT = 23;
/** The app opens here. */
export const START_SLOT = 5;

/** Slot 1..23 (any integer wraps) → Dimension. */
export function dimensionBySlot(slot: number): DimensionDef {
  const i = ((((Math.round(slot) - 1) % 23) + 23) % 23) | 0;
  return DIMENSIONS[i];
}

// ── Chip availability hook ──

export type ChipKind = 'sound' | 'video';
export type ChipAvailable = (kind: ChipKind, id: number) => boolean;

/** Default: only the Session 1 chips exist (Halcyon, Nebula). */
const defaultAvailable: ChipAvailable = (kind, id) => (kind === 'sound' ? id === SoundChipId.Halcyon : id === VideoChipId.Nebula);
let available: ChipAvailable = defaultAvailable;

/** The chips Session 3 builds (Halcyon and Sparrow; Nebula and Glyph). The lead installs it with setChipAvailable when they land. */
export const session3Chips: ChipAvailable = (kind, id) =>
  kind === 'sound' ? id === SoundChipId.Halcyon || id === SoundChipId.Sparrow : id === VideoChipId.Nebula || id === VideoChipId.Glyph;

/** The chips Session 4 adds: all seven sound chips. Video stays Nebula and Glyph until Session 5. */
export const session4Chips: ChipAvailable = (kind, id) => (kind === 'sound' ? id >= SoundChipId.Halcyon && id <= SoundChipId.Dust : session3Chips(kind, id));

/** The chips Session 5 adds: all seven video chips. Every chip in the design is now built. */
export const session5Chips: ChipAvailable = (kind, id) => (kind === 'sound' ? session4Chips(kind, id) : id >= VideoChipId.Nebula && id <= VideoChipId.Silt);

/**
 * Second-row chips (28, D61) that are built and open to players. Empty until the first one clears the flagship bar
 * (D62): its specialist adds its id here, in the same change that registers it (design/SECOND-ROW-CHECKLIST.md).
 * Until then a second-row id is catalogued in the Bay but never selectable, rolled, restored or seatable.
 */
export const SECOND_ROW_BUILT: { readonly sound: readonly number[]; readonly video: readonly number[] } = { sound: [], video: [] };

/** Every built chip: the whole first row, and whatever of the second row is in SECOND_ROW_BUILT. BUILT_CHIPS in the app. */
export const builtChips: ChipAvailable = (kind, id) => session5Chips(kind, id) || (kind === 'sound' ? SECOND_ROW_BUILT.sound : SECOND_ROW_BUILT.video).includes(id);

export function setChipAvailable(fn: ChipAvailable | null): void {
  available = fn ?? defaultAvailable;
}
export function chipAvailable(kind: ChipKind, id: number): boolean {
  return available(kind, id);
}

/** Resolve a chip set against availability: unavailable sound → Halcyon, video → Nebula; an unavailable B is dropped. */
export function resolveChips(c: StyleChips, avail: ChipAvailable = available): StyleChips {
  const soundA = avail('sound', c.soundA) ? c.soundA : SoundChipId.Halcyon;
  let soundB = c.soundB >= 0 && avail('sound', c.soundB) ? c.soundB : -1;
  if (soundB === soundA) soundB = -1;
  const video = avail('video', c.video) ? c.video : VideoChipId.Nebula;
  const splitA = soundB < 0 ? 23 : Math.max(1, Math.min(22, c.splitA));
  return { soundA, soundB, video, splitA };
}
