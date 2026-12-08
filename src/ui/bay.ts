/**
 * Hardware Bay data for the Chip panel, boot screens and fault display (15, 16, 17, 18).
 * Pure tables and text in the voice of the Service Manual: deadpan, part numbers, never explains.
 */
import { SoundChipId, VideoChipId } from '../core/types';

export type ChipKind = 'sound' | 'video';

export interface ChipInfo {
  id: number;
  kind: ChipKind;
  name: string;
  /** Fake part number stamped on the package. */
  part: string;
  /** What its 23 are (15 "The rule of 23"). */
  units: string;
  /** One line for the bay card. */
  note: string;
  /** Boot screen line while it comes up. */
  boot: string;
}

export const SOUND_CHIPS: readonly ChipInfo[] = [
  { id: SoundChipId.Halcyon, kind: 'sound', name: 'Halcyon', part: 'LSD-FM23', units: 'FM operators', note: 'Metal out of math', boot: 'WARMING OPERATORS' },
  { id: SoundChipId.Sparrow, kind: 'sound', name: 'Sparrow', part: 'LSD-PN23', units: 'tone cells', note: 'Bright, bouncy, plain', boot: 'COUNTING TONE CELLS' },
  { id: SoundChipId.TinWhisker, kind: 'sound', name: 'Tin Whisker', part: 'LSD-1B23', units: 'time slots on one wire', note: 'Filthy, desperate, loud', boot: 'SWEEPING THE WIRE' },
  { id: SoundChipId.Mnemosyne, kind: 'sound', name: 'Mnemosyne', part: 'LSD-WT23', units: 'memory pages', note: 'Crunchy, chopped, human', boot: 'READING PAGES' },
  { id: SoundChipId.Marrow, kind: 'sound', name: 'Marrow', part: 'LSD-SB23', units: 'circuit units', note: 'Warm, unstable, liquid', boot: 'CHARGING THE FILTER' },
  { id: SoundChipId.Psalm, kind: 'sound', name: 'Psalm', part: 'LSD-FR23', units: 'formant resonators', note: 'It almost speaks', boot: 'CLEARING ITS THROAT' },
  { id: SoundChipId.Dust, kind: 'sound', name: 'Dust', part: 'LSD-GR23', units: 'grain generators', note: 'Clouds of small things', boot: 'SETTLING GRAINS' },
];

export const VIDEO_CHIPS: readonly ChipInfo[] = [
  { id: VideoChipId.Nebula, kind: 'video', name: 'Nebula', part: 'LSD-FX23', units: 'fluid injectors', note: 'A fluid that should not exist', boot: 'PRIMING FLUID' },
  { id: VideoChipId.Prism, kind: 'video', name: 'Prism', part: 'LSD-SP23', units: 'sprites per scanline', note: 'Sprites and palettes', boot: 'LOADING SPRITES' },
  { id: VideoChipId.Cathode, kind: 'video', name: 'Cathode', part: 'LSD-VB23', units: 'screen-lengths of beam', note: 'Vector beam, warm phosphor', boot: 'WARMING THE TUBE' },
  { id: VideoChipId.Glyph, kind: 'video', name: 'Glyph', part: 'LSD-CR23', units: 'character cells across', note: 'The world, typed', boot: 'LOADING CHARACTER ROM' },
  { id: VideoChipId.Copper, kind: 'video', name: 'Copper', part: 'LSD-RL23', units: 'register writes per line', note: 'Raster bars', boot: 'WRITING THE COPPER LIST' },
  { id: VideoChipId.Horizon, kind: 'video', name: 'Horizon', part: 'LSD-PG23', units: 'polygons per object', note: 'Flat-shaded depth', boot: 'RAISING THE HORIZON' },
  { id: VideoChipId.Silt, kind: 'video', name: 'Silt', part: 'LSD-LC23', units: 'rows refreshed per tick', note: 'Green, slow, haunted', boot: 'WAKING THE ROWS' },
];

export function chipInfo(kind: ChipKind, id: number): ChipInfo | null {
  const list = kind === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS;
  return list.find((c) => c.id === id) ?? null;
}

/** Named pairings (15 "Consoles"). Key: `${sound}:${video}`. */
const CONSOLES: Record<string, string> = {
  [`${SoundChipId.Halcyon}:${VideoChipId.Nebula}`]: 'Model 23',
  [`${SoundChipId.Halcyon}:${VideoChipId.Prism}`]: 'Sixteen',
  [`${SoundChipId.Sparrow}:${VideoChipId.Silt}`]: 'Pocket',
  [`${SoundChipId.TinWhisker}:${VideoChipId.Glyph}`]: 'Terminal',
  [`${SoundChipId.Marrow}:${VideoChipId.Cathode}`]: 'Cabinet',
  [`${SoundChipId.Mnemosyne}:${VideoChipId.Copper}`]: 'Demo Machine',
  [`${SoundChipId.Psalm}:${VideoChipId.Horizon}`]: 'Deluxe',
  [`${SoundChipId.Dust}:${VideoChipId.Nebula}`]: 'Observatory',
};

/** Console name for a pairing, or '' (a second sound chip makes it a Daughterboard build). */
export function consoleName(soundA: number, soundB: number, video: number): string {
  const base = CONSOLES[`${soundA}:${video}`] ?? '';
  if (!base) return '';
  return soundB >= 0 ? `${base}, with a Daughterboard` : base;
}

/** Hack Library (03 "old tricks, built in"): read-only, per chip family. */
export interface Hack {
  name: string;
  note: string;
}
const FM_HACKS: Hack[] = [
  { name: 'Timbre-flip drums', note: 'One voice, patch switched per tick: noise burst, then a falling tone.' },
  { name: 'Fake chords', note: 'Arpeggio at frame rate. Pressure 3 does it for free.' },
  { name: 'Echo channel', note: 'A bounced wave borrows operators. Reverb has a cost.' },
  { name: 'Periodic noise bass', note: 'Short-loop noise, pitched. Hot Masses use it.' },
  { name: 'Independent tuning', note: 'Inharmonic operators on collision. Impacts ring metal.' },
  { name: 'Feedback overdrive', note: 'Feedback rises with speed and Heat until tone is noise.' },
  { name: 'Looping envelopes', note: 'Repeating buzz and swell. Streams and shivering Strings.' },
  { name: 'DAC sacrifice', note: 'A Void sample locks a few operators while it plays.' },
  { name: 'Hard panning', note: 'Left, centre or right only, at high Crunch.' },
  { name: 'Ladder distortion', note: 'Low-level output grit. Not a fault. Mostly.' },
];
const PULSE_HACKS: Hack[] = [
  { name: 'Fast arpeggio', note: 'One cell, three notes, sixty times a second.' },
  { name: 'Duty warble', note: 'Pulse width stepped per tick: 12.5, 25, 50, 75.' },
  { name: 'Noise bass', note: 'Short-mode noise, pitched low. Metallic, cheerful.' },
  { name: 'Volume tremolo', note: 'Sixteen steps, walked up and down at tick rate.' },
  { name: 'Timbre-flip drums', note: 'Tone blip, then noise. A drum from one cell.' },
  { name: 'Echo cell', note: 'A quieter, later copy in a spare cell.' },
  { name: 'Pitch sweep', note: 'Up or down per tick. Kicks are falling sweeps.' },
  { name: 'Hard panning', note: 'Each cell left, right or both. Nothing between.' },
];
export function hackLibrary(chipA: number): readonly Hack[] {
  return chipA === SoundChipId.Sparrow ? PULSE_HACKS : FM_HACKS;
}

/** Kit names per sound chip (3 kits: default + 2 variants, 21 `kits`). */
const KITS: Record<number, readonly string[]> = {
  [SoundChipId.Halcyon]: ['Model 23', 'Glasshouse', 'Furnace'],
  [SoundChipId.Sparrow]: ['Pocket', 'Playground', 'Flat Battery'],
};
export function kitNames(chipA: number): readonly string[] {
  return KITS[chipA] ?? ['Kit 1', 'Kit 2', 'Kit 3'];
}

// ───────────── Boot screen ─────────────

export interface BootText {
  title: string;
  lines: string[];
}

const dots = (label: string, value: string, width = 31): string => {
  const n = Math.max(2, width - label.length - value.length - 2);
  return `${label} ${'.'.repeat(n)} ${value}`;
};

/**
 * Boot screen text after a chip swap (socket 0/1 sound, 2 video) or a Reseat. Never shown on first
 * launch (the bridge gates it). Chip-specific, with the console name when the pairing has one.
 */
export function bootText(o: { socket: number; chip: number; soundA: number; soundB: number; video: number; reseat?: boolean }): BootText {
  const kind: ChipKind = o.socket === 2 ? 'video' : 'sound';
  const info = chipInfo(kind, o.chip) ?? chipInfo(kind, 0)!;
  const con = consoleName(o.socket === 0 ? o.chip : o.soundA, o.socket === 1 ? o.chip : o.soundB, o.socket === 2 ? o.chip : o.video);
  const title = con ? con.toUpperCase() : 'LIMINAL SONIC DEVICES';
  const socketName = o.socket === 2 ? 'VIDEO' : o.socket === 1 ? 'SOUND B' : 'SOUND A';
  const lines = [
    o.reseat ? dots('CHIP RESEATED', 'CONTACTS CLEAN') : dots(socketName, info.part),
    dots(info.boot, 'OK'),
    dots(`23 ${info.units.toUpperCase()}`, '23'),
    dots('OPERATOR 24', 'NO RESPONSE'),
  ];
  return { title, lines };
}

// ───────────── Fault display ─────────────

/** Fixed messages for small codes (header values). 0x05 is the real no-audio fault (full screen). */
const FAULTS: Record<number, string> = {
  0x01: 'BIT FLIP. PROBABLY.',
  0x02: 'ADDRESS SLIP: PATCH INDEX',
  0x03: 'STUCK BIT. IT WILL UNSTICK.',
  0x04: 'TABLE SCRAMBLE',
  0x05: 'NO AUDIO BUS',
  0x06: 'PROGRAM ROT',
  0x07: 'CLOCK SLIP',
  0x08: 'LAW LEAK',
  0x09: 'GOVERNOR FAULT',
  0x0a: 'PARITY: UNDECIDED',
  0x17: 'CHECK THE WIRING',
  0x18: 'REFER TO APPENDIX Z',
};

/** Memory regions (13 "The memory map"), for codes that are addresses. */
const REGIONS: ReadonlyArray<[number, string]> = [
  [0x0000, 'HEADER'],
  [0x0100, 'STYLE TABLE'],
  [0x1000, 'LAW TABLE'],
  [0x2000, 'PATCH TABLE'],
  [0x4000, 'TICK PROGRAM'],
  [0x6000, 'SHARED ZONE'],
  [0x7000, 'VIDEO TABLE'],
  [0xc000, 'DAC PAGE'],
  [0xd700, 'SCRATCH'],
];

const hex = (n: number, w: number): string => (n >>> 0).toString(16).toUpperCase().padStart(w, '0');

/**
 * One line of fault text for `Evt.fault` code `a`. Codes 0..255 are fault numbers; larger codes are
 * Working Memory addresses (`TABLE FAULT AT $0018` style comes from 0x100 | address-in-header).
 */
export function faultText(code: number): string {
  const c = Math.max(0, Math.floor(Number.isFinite(code) ? code : 0));
  if (c < 0x100) return `FAULT 0x${hex(c, 2)}${FAULTS[c] ? `: ${FAULTS[c]}` : ''}`;
  const addr = c & 0xffff;
  let region = 'TABLE';
  for (const [at, name] of REGIONS) if (addr >= at) region = name;
  return `${region === 'HEADER' ? 'TABLE' : region} FAULT AT $${hex(addr, 4)}`;
}

/** Corruption stage names (13 "Five stages"), for the fault strip header. */
export const CORRUPTION_STAGES = ['', 'FLICKER', 'SLIP', 'ROT', 'MUTINY', 'FAKE CRASH'] as const;
