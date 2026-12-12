/**
 * Hardware Bay data for the Chip panel, boot screens and fault display (15, 16, 17, 18).
 * Pure tables and text in the voice of the Service Manual: deadpan, part numbers, never explains.
 */
import { SoundChipId, VideoChipId, isSecondRow } from '../core/types';
import { consoleFor } from '../data/consoles';
import { FAULT_CODES, FICTIONAL_FAULT_BASE, faultAside, faultMessage } from '../memory/corruption-faults';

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
  /** Three letters on the package, when its first three won't do. */
  abbr?: string;
}

export const SOUND_CHIPS: readonly ChipInfo[] = [
  { id: SoundChipId.Halcyon, kind: 'sound', name: 'Halcyon', part: 'LSD-FM23', units: 'FM operators', note: 'Metal out of math', boot: 'WARMING OPERATORS' },
  { id: SoundChipId.Sparrow, kind: 'sound', name: 'Sparrow', part: 'LSD-PN23', units: 'tone cells', note: 'Bright, bouncy, plain', boot: 'COUNTING TONE CELLS' },
  { id: SoundChipId.TinWhisker, kind: 'sound', name: 'Tin Whisker', part: 'LSD-1B23', units: 'time slots on one wire', note: 'Filthy, desperate, loud', boot: 'SWEEPING THE WIRE' },
  { id: SoundChipId.Mnemosyne, kind: 'sound', name: 'Mnemosyne', part: 'LSD-WT23', units: 'memory pages', note: 'Crunchy, chopped, human', boot: 'READING PAGES' },
  { id: SoundChipId.Marrow, kind: 'sound', name: 'Marrow', part: 'LSD-SB23', units: 'circuit units', note: 'Warm, unstable, liquid', boot: 'CHARGING THE FILTER' },
  { id: SoundChipId.Psalm, kind: 'sound', name: 'Psalm', part: 'LSD-FR23', units: 'formant resonators', note: 'It almost speaks', boot: 'CLEARING ITS THROAT' },
  { id: SoundChipId.Dust, kind: 'sound', name: 'Dust', part: 'LSD-GR23', units: 'grain generators', note: 'Clouds of small things', boot: 'SETTLING GRAINS', abbr: 'DST' },
  // The second row (28, D61): catalogued, and not seatable until BUILT_CHIPS says so. Notes and boot lines are starting copy for each chip's specialist.
  { id: SoundChipId.Sinew, kind: 'sound', name: 'Sinew', part: 'LSD-WG23', units: 'delay lines', note: 'Strings, skins and pipes', boot: 'TUNING THE STRINGS' },
  { id: SoundChipId.Cantor, kind: 'sound', name: 'Cantor', part: 'LSD-AD23', units: 'partials', note: 'An organ in a box', boot: 'PULLING THE DRAWBARS' },
  { id: SoundChipId.Moth, kind: 'sound', name: 'Moth', part: 'LSD-LG23', units: 'light cells', note: 'Wakes up when it is hit', boot: 'WAITING FOR THE LIGHT' },
  { id: SoundChipId.Velvet, kind: 'sound', name: 'Velvet', part: 'LSD-DD23', units: 'divider stages', note: 'Everyone breathes at once', boot: 'DIVIDING THE OCTAVE' },
  { id: SoundChipId.Spool, kind: 'sound', name: 'Spool', part: 'LSD-TP23', units: 'tape heads', note: 'One bar of tape, going round', boot: 'THREADING THE TAPE' },
  { id: SoundChipId.Sieve, kind: 'sound', name: 'Sieve', part: 'LSD-BK23', units: 'frequency bands', note: 'Holds a sound still', boot: 'SETTING THE BANDS', abbr: 'SVE' },
  { id: SoundChipId.Bramble, kind: 'sound', name: 'Bramble', part: 'LSD-CF23', units: 'feedback nodes', note: 'Wired into itself', boot: 'UNTANGLING THE NODES' },
];

export const VIDEO_CHIPS: readonly ChipInfo[] = [
  { id: VideoChipId.Nebula, kind: 'video', name: 'Nebula', part: 'LSD-FX23', units: 'fluid injectors', note: 'A fluid that should not exist', boot: 'PRIMING FLUID' },
  { id: VideoChipId.Prism, kind: 'video', name: 'Prism', part: 'LSD-SP23', units: 'sprites per scanline', note: 'Sprites and palettes', boot: 'LOADING SPRITES' },
  { id: VideoChipId.Cathode, kind: 'video', name: 'Cathode', part: 'LSD-VB23', units: 'screen-lengths of beam', note: 'Vector beam, warm phosphor', boot: 'WARMING THE TUBE' },
  { id: VideoChipId.Glyph, kind: 'video', name: 'Glyph', part: 'LSD-CR23', units: 'character cells across', note: 'The world, typed', boot: 'LOADING CHARACTER ROM' },
  { id: VideoChipId.Copper, kind: 'video', name: 'Copper', part: 'LSD-RL23', units: 'register writes per line', note: 'Raster bars', boot: 'WRITING THE COPPER LIST' },
  { id: VideoChipId.Horizon, kind: 'video', name: 'Horizon', part: 'LSD-PG23', units: 'polygons per object', note: 'Flat-shaded depth', boot: 'RAISING THE HORIZON' },
  { id: VideoChipId.Silt, kind: 'video', name: 'Silt', part: 'LSD-LC23', units: 'rows refreshed per tick', note: 'Green, slow, haunted', boot: 'WAKING THE ROWS' },
  // The second row (28, D61).
  { id: VideoChipId.Tally, kind: 'video', name: 'Tally', part: 'LSD-TH23', units: 'heat banks per line', note: 'A till roll that never ends', boot: 'FEEDING THE ROLL' },
  { id: VideoChipId.Filament, kind: 'video', name: 'Filament', part: 'LSD-VF23', units: 'grid drives per refresh', note: 'Glowing behind a mesh', boot: 'HEATING THE FILAMENT' },
  { id: VideoChipId.Hall, kind: 'video', name: 'Hall', part: 'LSD-FB23', units: 'feedback taps', note: 'A camera at its own monitor', boot: 'POINTING THE CAMERA', abbr: 'HLL' },
  { id: VideoChipId.Ridge, kind: 'video', name: 'Ridge', part: 'LSD-VX23', units: 'height bands', note: 'The world as land', boot: 'RAISING THE LAND' },
  { id: VideoChipId.Strata, kind: 'video', name: 'Strata', part: 'LSD-SS23', units: 'slits', note: 'Time on the screen', boot: 'OPENING THE SLITS' },
  { id: VideoChipId.Press, kind: 'video', name: 'Press', part: 'LSD-HT23', units: 'ink loads per bar', note: 'Spot inks, out of register', boot: 'INKING THE DRUM', abbr: 'PRS' },
  { id: VideoChipId.Marquee, kind: 'video', name: 'Marquee', part: 'LSD-BL23', units: 'amps', note: 'A fairground sign', boot: 'CHECKING THE BULBS', abbr: 'MRQ' },
];

/** One row of the tray (28 "The Bay with two rows"): 1 for ids 0..6, 2 for 7..13. */
export const chipRow = (c: ChipInfo): 1 | 2 => (isSecondRow(c.id) ? 2 : 1);
/** The tray's rows for a socket kind, in order: seven packages each. */
export function trayRows(kind: ChipKind): ChipInfo[][] {
  const list = kind === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS;
  return [list.filter((c) => chipRow(c) === 1), list.filter((c) => chipRow(c) === 2)];
}

/** The three letters on the package. */
export const chipAbbr = (c: ChipInfo): string => c.abbr ?? c.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();

/** A Daughterboard split is units on socket A: each chip always keeps at least one. */
export const clampSplit = (n: number): number => Math.max(1, Math.min(22, Math.round(Number.isFinite(n) ? n : 16)));
/** The split a point on the 23-pip row means: the join goes to the nearest gap between pips. */
export const splitAt = (x: number, width: number): number => clampSplit(width > 0 ? (x / width) * 23 : 16);

export function chipInfo(kind: ChipKind, id: number): ChipInfo | null {
  const list = kind === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS;
  return list.find((c) => c.id === id) ?? null;
}

/** Console name for a pairing, or ''. A second sound chip doesn't change whose machine it is. */
export function consoleBase(soundA: number, video: number): string {
  return consoleFor(soundA, video)?.name ?? '';
}

/** Console name for a pairing, or '' (a second sound chip makes it a Daughterboard build). */
export function consoleName(soundA: number, soundB: number, video: number): string {
  const base = consoleBase(soundA, video);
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
const WIRE_HACKS: Hack[] = [
  { name: 'Everything stops', note: 'The music cuts out for each drum hit. That is the groove.' },
  { name: 'XOR collision', note: 'Two bit streams on one wire. Raw and nasty, on purpose.' },
  { name: 'Slot rotation', note: 'Too many voices take turns. Stage 3 means you can hear it.' },
  { name: 'Speaker cone', note: 'One filter, one bit. It helps less than you would hope.' },
];
const PAGE_HACKS: Hack[] = [
  { name: 'Void capture', note: 'A Void writes what it hears into a page. No library. Never.' },
  { name: 'Wave tearing', note: 'Overwrite a page mid-playback. The tear is audible.' },
  { name: 'Page sweep', note: 'Step through neighbouring pages for a timbre sweep.' },
  { name: 'Breakbeats', note: 'The chip captures its own drums, then chops them.' },
];
const FILTER_HACKS: Hack[] = [
  { name: 'Silicon lottery', note: 'Your filter curve is yours. Nobody else has this one.' },
  { name: 'One filter', note: 'Every voice shares the sweep. They are tied together.' },
  { name: 'Filter ping', note: 'High resonance turns the filter into a drum.' },
];
const FORMANT_HACKS: Hack[] = [
  { name: 'Height sings', note: 'A Stream changes vowel as well as pitch.' },
  { name: 'Beatbox kit', note: 'Kicks, snares and hats are plosives and hisses.' },
  { name: 'Collision babble', note: 'Colliding voices trade vowels. Everything mutters.' },
];
const GRAIN_HACKS: Hack[] = [
  { name: 'Clouds', note: 'A Stream becomes a shimmering cloud of grains.' },
  { name: 'Freezing', note: 'Viscosity at maximum holds a grain source. A sound stops in time.' },
  { name: 'Memory as sound', note: 'Grains read the machine. You are hearing its insides.' },
];
const HACKS: Record<number, readonly Hack[]> = {
  [SoundChipId.Halcyon]: FM_HACKS,
  [SoundChipId.Sparrow]: PULSE_HACKS,
  [SoundChipId.TinWhisker]: WIRE_HACKS,
  [SoundChipId.Mnemosyne]: PAGE_HACKS,
  [SoundChipId.Marrow]: FILTER_HACKS,
  [SoundChipId.Psalm]: FORMANT_HACKS,
  [SoundChipId.Dust]: GRAIN_HACKS,
};
export function hackLibrary(chip: number): readonly Hack[] {
  return HACKS[chip] ?? FM_HACKS;
}

/** Kit names per sound chip (3 kits: default + 2 variants, 21 `kits`). */
const KITS: Record<number, readonly string[]> = {
  [SoundChipId.Halcyon]: ['Model 23', 'Glasshouse', 'Furnace'],
  [SoundChipId.Sparrow]: ['Playground', 'Arcade', 'Rumble'],
};
export function kitNames(chipA: number): readonly string[] {
  return KITS[chipA] ?? ['Kit 1', 'Kit 2', 'Kit 3'];
}

/**
 * Whose kit names the Kit row shows: the selected sound socket's chip. The kit is one choice (the Style's) that every
 * seated chip plays from its own three, so with SOUND B selected the row reads B's names for the same position.
 * VIDEO selected, or an empty B, reads Sound A's.
 */
export function kitChip(sel: number, chipA: number, chipB: number): number {
  return sel === 1 && chipB >= 0 ? chipB : chipA;
}

/**
 * SWAP (the Bay's one move between sockets): the two sound chips change places on the next downbeat. Socket A is
 * given B's chip first, which is how the Governor knows it's a swap, so each chip keeps its own pips and its pin.
 * Nothing to do with one chip seated, or while either socket is still waiting on a change.
 */
export function swapIntents(chipA: number, chipB: number, pending: readonly number[]): Array<[socket: number, chip: number]> {
  if (chipA < 0 || chipB < 0 || chipA === chipB || pending[0] !== -1 || pending[1] !== -1) return [];
  return [
    [0, chipB],
    [1, chipA],
  ];
}

/** The sound socket a drag ends over, from the element under the finger (`data-socket` on the Bay's sockets), or −1. */
export function dropSocket(el: Element | null): number {
  const s = el?.closest('[data-socket]')?.getAttribute('data-socket');
  const n = s == null ? NaN : Number(s);
  return n === 0 || n === 1 ? n : -1;
}

// ───────────── Boot screen ─────────────

export interface BootText {
  title: string;
  /** Small line under the title: when this machine is from. */
  sub?: string;
  /** Title colour (0xRRGGBB); default cyan. */
  hue?: number;
  lines: string[];
}

/**
 * Each Console's own startup screen (15 "Consoles", 18 "The alternate timeline"). Data: a Console is just a row here.
 * `says` are [label, value] pairs, typed between the socket line and the units line. Never explains. Keep each under 31 characters.
 */
interface ConsoleBoot {
  sub: string;
  hue: number;
  says: ReadonlyArray<readonly [string, string]>;
}
const CONSOLE_BOOT: Record<string, ConsoleBoot> = {
  'Model 23': { sub: 'NOW', hue: 0x3ff2ff, says: [['FLUID PROCESSOR', 'PRESENT'], ['INSTALLED BY', 'NOT RECORDED']] },
  Sixteen: { sub: '1983', hue: 0xff3fd2, says: [['UNITS SOLD', 'UNSURE'], ['AS YOU REMEMBER IT', 'NO']] },
  Pocket: { sub: '1984', hue: 0x9dff3a, says: [['BATTERIES', 'FLAT'], ['RUNNING', 'ANYWAY']] },
  Terminal: { sub: '1979', hue: 0xffb22e, says: [['WORD PROCESSOR', 'READY'], ['SPEAKER', 'NOT FOR MUSIC']] },
  Cabinet: { sub: '1981', hue: 0x7dffcf, says: [['OBJECTIVE', 'NONE FOUND'], ['PLAYERS', 'WILL NOT LEAVE']] },
  'Demo Machine': { sub: '1986', hue: 0xff7a2a, says: [['SPECIFICATION', 'EXCEEDED'], ['THIS IS NOT POSSIBLE', 'OK']] },
  Deluxe: { sub: '1991', hue: 0xb18cff, says: [['SEAT BELT', 'NOT REQUIRED'], ['COMPLAINTS', 'IT KNOWS']] },
  Observatory: { sub: 'DATE UNKNOWN', hue: 0xa9c8ff, says: [['PURPOSE', 'NOT RECORDED'], ['SERIAL NUMBERS', 'STILL RISING']] },
};
/** Any pairing without a name on the case. */
const NO_CONSOLE: ConsoleBoot = { sub: '', hue: 0x3ff2ff, says: [['CASE', 'NO NAME ON IT']] };

const dots = (label: string, value: string, width = 31): string => {
  const n = Math.max(2, width - label.length - value.length - 2);
  return `${label} ${'.'.repeat(n)} ${value}`;
};

/**
 * Boot screen text after a chip swap (socket 0/1 sound, 2 video) or a Reseat. Never shown on first
 * launch (the bridge gates it). Chip-specific, with the console name when the pairing has one.
 */
export function bootText(o: { socket: number; chip: number; soundA: number; soundB: number; video: number; reseat?: boolean; crash?: boolean; splitA?: number }): BootText {
  const kind: ChipKind = o.socket === 2 ? 'video' : 'sound';
  const info = chipInfo(kind, o.chip) ?? chipInfo(kind, 0)!;
  const soundB = o.socket === 1 ? o.chip : o.soundB;
  const con = consoleBase(o.socket === 0 ? o.chip : o.soundA, o.socket === 2 ? o.chip : o.video);
  const boot = (con && CONSOLE_BOOT[con]) || NO_CONSOLE;
  const title = con ? con.toUpperCase() : 'LIMINAL SONIC DEVICES';
  const socketName = o.socket === 2 ? 'VIDEO' : o.socket === 1 ? 'SOUND B' : 'SOUND A';
  const lines = [
    // After a Fake Crash (13 stage 5) the machine comes back as if it never went: these two lines are the only trace.
    ...(o.crash ? [dots('WARM START', 'NOTHING HAPPENED'), dots('LAST BAR', 'KEPT')] : []),
    o.reseat ? dots('CHIP RESEATED', 'CONTACTS CLEAN') : dots(socketName, info.part),
    ...boot.says.map(([label, value]) => dots(label, value)),
    dots(info.boot, 'OK'),
    dots(`23 ${info.units.toUpperCase()}`, '23'),
    ...(soundB >= 0 && o.splitA ? [dots('DAUGHTERBOARD', `${o.splitA} + ${23 - o.splitA}`)] : []),
    dots('OPERATOR 24', 'NO RESPONSE'),
  ];
  return { title, sub: boot.sub, hue: boot.hue, lines };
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
export function faultText(code: number, at?: number): string {
  const c = Math.max(0, Math.floor(Number.isFinite(code) ? code : 0));
  if (c < 0x100) {
    // With the address (`Evt.fault` b): Corruption's own lines from its fault table, and their rare asides.
    if (at !== undefined && Number.isFinite(at) && c >= FICTIONAL_FAULT_BASE) {
      const aside = faultAside(c, at | 0);
      if (aside) return aside;
      if (!FAULTS[c] && FAULT_CODES.some((f) => f.code === c)) return faultMessage(c, at | 0);
    }
    return `FAULT 0x${hex(c, 2)}${FAULTS[c] ? `: ${FAULTS[c]}` : ''}`;
  }
  const addr = c & 0xffff;
  let region = 'TABLE';
  for (const [at, name] of REGIONS) if (addr >= at) region = name;
  return `${region === 'HEADER' ? 'TABLE' : region} FAULT AT $${hex(addr, 4)}`;
}

/** Capture couldn't make a Ghost: said on the fault display, once, in the machine's voice. */
export const CAPTURE_EMPTY = 'NOTHING ON THE TAPE. PLAY SOMETHING.';
export const CAPTURE_FULL = 'ALL 23 GHOSTS TAKEN. DELETE ONE FIRST.';

/** Corruption stage names (13 "Five stages"), for the fault strip header. */
export const CORRUPTION_STAGES = ['', 'FLICKER', 'SLIP', 'ROT', 'MUTINY', 'FAKE CRASH'] as const;
