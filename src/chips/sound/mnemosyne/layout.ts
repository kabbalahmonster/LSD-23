/**
 * Mnemosyne's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and
 * every one of the 256 values of every byte decodes to something legal.
 *
 *  +$000  header (32 bytes)        chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)    the "voice-to-patch index table" Address Slip targets
 *  +$030  interval table (8)       what an arpeggio step byte means (kind intervals only)
 *  +$038  arpeggio table (8 × 4)   step bytes (each an index into the interval table)
 *  +$060  timbre table (16 × 4)    what TIMBRE n selects: chop jump, frame, arpeggio, mix
 *  +$0A0  patches (3 kits × 10 roles × 32 bytes)
 *  +$460  wave recipes (16 × 12)   harmonics a wave page is written from. Not samples: the chip writes them.
 *
 * The sample bytes themselves are DAC memory ($C000–$D6FF), not tables: see `kit.ts` and `mnemosyne.ts`.
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const M_HEADER = 0x000;
export const M_ROLEMAP = 0x020;
export const M_INTERVALS = 0x030;
export const M_ARPS = 0x038;
export const M_TIMBRE = 0x060;
export const M_PATCHES = 0x0a0;
export const M_PATCH_BYTES = 32;
export const M_WAVES = 0x460;
export const M_WAVE_BYTES = 12;
export const M_WAVE_COUNT = 16;
export const M_KITS = 3;
export const M_ARP_STEPS = 4;
export const M_TIMBRES = 16;
export const M_TIMBRE_BYTES = 4;
/** Pages of the shared kit, on a whole chip. */
export const KIT_PAGES = 8;
/** The kit's own single-cycle page (UI blips, Crush cover). */
export const KIT_WAVE_PAGE = 7;

/** Header fields (offsets from the half's base). */
export const MHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  tickMode: 3, // < 128 → 50 Hz, ≥ 128 → 60 Hz
  oneShotHold: 4, // ticks before a one-shot holding program is auto-released
  echoLevel: 5, // unit: echo copy amplitude
  echoDelay: 6, // ticks (0..31, b & 31) an echo waits before it plays the page again
  arpRate: 7, // 1 + (b & 7) ticks per arpeggio step
  bitsClean: 8, // range 4..8 sample bits at Crunch 0
  bitsCrushed: 9, // range 4..8 sample bits at Crunch 1
  rateClean: 10, // exp 2000..48000 Hz: each head's hold rate at Crunch 0
  rateCrushed: 11, // exp 2000..48000 Hz: each head's hold rate at Crunch 1
  trim: 12, // range 0..2 master trim
  outBits: 13, // range 4..16 output bits after the heads are summed
  dcHz: 14, // exp 5..200: output coupling-capacitor high-pass
  lfoRate: 15, // exp 0.5..12 Hz vibrato LFO
  stressLevel: 16, // unit: sustain level of stress voices
  interp: 17, // < 128 nearest neighbour (the default crunch), ≥ 128 linear
  writeRate: 18, // exp 4..256 bytes per tick a page is written at while something is reading it
  tearTicks: 19, // 0..63 (b & 63): ticks a thinned voice keeps reading the page it just lost
  spliceDepth: 20, // unit: depth above which a collision splices two waves
  capHold: 21, // range 0..16 s: captured pages stay claimed this long if no one else needs them
  jumpChance: 22, // unit: chance per tick a head jumps, at the top Corruption stage
  blipLevel: 23, // unit: UI blip level
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const MPF = {
  source: 0, // enum 2: 0 a kit sample (needs no pages of its own), 1 own wave pages
  page: 1, // kit: first page (b & 7)
  pages: 2, // kit: 1 + (b & 7) pages
  loop: 3, // enum 2: 0 one shot, 1 loop
  loopAt: 4, // unit: where the loop starts, as a share of the sample
  rate: 5, // kit: exp 1000..24000 Hz head rate at the root pitch
  rootHz: 6, // exp 20..8000: the pitch the sample or fixed wave sits at
  track: 7, // unit: how much the requested pitch moves the head (0 → fixed)
  waveA: 8, // wave: first frame's recipe (b & 15)
  waveB: 9, // wave: last frame's recipe (b & 15)
  chop: 10, // kit: 1 + (b & 15) slices, for the timbre table's chop jumps
  strikeDecay: 11, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  trim: 12, // range 0..2
  sweep: 13, // signed: extra pitch sweep, n/32 semitones per tick (up or down)
  sweepTicks: 14, // 0..63 (b & 63): ticks the sweep runs after a strike (0 = forever, capped at ±48 st)
  vibCents: 15, // range 0..60
  octave: 16, // enum 5 − 2: octave shift
} as const;

/** Wave recipe: bytes 0..7 harmonic amplitudes, then these. */
export const MWF = { pulse: 8, fold: 9 } as const;

/** Intervals (semitones) a corrupted interval byte can decode to: nothing nasty. */
export const KIND_INTERVALS = [0, 12, 7, 4, 19, 24, -12, 5, 3, 16, 9, -5, 31, 14, 2, 36] as const;
export const INTERVALS_DEFAULT = [0, 1, 2, 3, 4, 5, 6, 7] as const; // 0 12 7 4 19 24 −12 5

/** Arpeggio shapes: step bytes are indices into the interval table (b & 7). */
export const ARPS_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 0], // 0 none
  [0, 1, 0, 1], // 1 octave flutter
  [0, 1, 5, 1], // 2 sparkle
  [0, 2, 1, 2], // 3 power
  [0, 3, 2, 1], // 4 climb
  [5, 1, 0, 6], // 5 drop: the boot chime
  [1, 0, 1, 0], // 6 flicker down
  [0, 0, 1, 1], // 7 slow octave
];

/** Timbre table: [chop jump (0 none, n → slice n − 1), frame (255 = from harshness, 254 = last, else index), arp shape, mix]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 255, 0, 255], // 0 own patch
  [1, 255, 0, 255], // 1 chop to slice 0
  [2, 255, 0, 255], // 2 chop to slice 1
  [3, 255, 0, 255], // 3 chop to slice 2
  [4, 255, 0, 255], // 4 chop to slice 3
  [0, 255, 1, 255], // 5 octave flutter
  [0, 255, 2, 255], // 6 sparkle
  [0, 255, 3, 255], // 7 power
  [0, 0, 0, 255], // 8 first frame
  [0, 254, 0, 255], // 9 last frame
  [0, 255, 0, 110], // 10 quieter
  [5, 255, 0, 255], // 11 chop to slice 4
  [6, 255, 0, 255], // 12 chop to slice 5
  [0, 254, 1, 255], // 13 last frame, fluttering
  [0, 255, 7, 255], // 14 slow octave
  [0, 255, 5, 255], // 15 drop (boot chime)
];

// ───────────── decoders ─────────────
export const dInterval = (b: number): number => KIND_INTERVALS[b & 15];
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dSweep = (b: number): number => decSigned(b) / 32;
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface MnemosynePatch {
  source: number;
  page: number;
  pages: number;
  loop: number;
  loopAt: number;
  rate: number;
  rootHz: number;
  track: number;
  waveA: number;
  waveB: number;
  chop: number;
  strikeDecay: number;
  trim: number;
  /** Semitones per tick (±4). */
  sweep: number;
  sweepTicks: number;
  vibCents: number;
  octave: number;
}

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodeMnemosynePatch(rom: Uint8Array, addr: number, p: MnemosynePatch): void {
  rom[addr + MPF.source] = p.source & 1;
  rom[addr + MPF.page] = p.page & 7;
  rom[addr + MPF.pages] = (Math.max(1, p.pages) - 1) & 7;
  rom[addr + MPF.loop] = p.loop & 1;
  rom[addr + MPF.loopAt] = encUnit(p.loopAt);
  rom[addr + MPF.rate] = encExp(p.rate, 1000, 24000);
  rom[addr + MPF.rootHz] = encExp(p.rootHz, 20, 8000);
  rom[addr + MPF.track] = encUnit(p.track);
  rom[addr + MPF.waveA] = p.waveA & 15;
  rom[addr + MPF.waveB] = p.waveB & 15;
  rom[addr + MPF.chop] = (Math.max(1, p.chop) - 1) & 15;
  rom[addr + MPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + MPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + MPF.sweep] = Math.round(Math.max(-128, Math.min(127, p.sweep * 32))) & 255;
  rom[addr + MPF.sweepTicks] = p.sweepTicks & 63;
  rom[addr + MPF.vibCents] = encRange(p.vibCents, 0, 60);
  rom[addr + MPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
}
