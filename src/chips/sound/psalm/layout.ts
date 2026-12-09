/**
 * Psalm's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and every one of
 * the 256 values of every byte decodes to something legal. The phoneme ROM lives here, so Corruption scrambles it.
 *
 *  +$000  header (32 bytes)                  chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)              the voice-to-patch table Address Slip targets
 *  +$030  vowel ladder (10)                  height → vowel: phoneme indices, darkest at the bottom
 *  +$040  mutter rows (8 × 16)               what a muttering voice walks: phoneme bytes, ≥ 23 (b & 31) ends the row
 *  +$0C0  timbre table (16 × 4)              what TIMBRE n selects: which of the patch's phonemes, or a fixed one
 *  +$100  phoneme ROM (23 × 16)              the 23 frames: formants, bandwidths, buzz, noise, gain, length, class, burst
 *  +$280  patches (3 kits × 10 roles × 32)
 *
 * Every frame lists its formants most important first, not lowest first: a one-resonator voice keeps slot 0, so a
 * Thin hiss is still high and a Thin kick is still low.
 */
import { decEnum, decExp, decRange, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const S_HEADER = 0x000;
export const S_ROLEMAP = 0x020;
export const S_LADDER = 0x030;
export const S_ROWS = 0x040;
export const S_TIMBRE = 0x0c0;
export const S_FRAMES = 0x100;
export const S_PATCHES = 0x280;
export const S_PATCH_BYTES = 32;
export const S_FRAME_BYTES = 16;
export const S_TIMBRE_BYTES = 4;
export const S_TIMBRES = 16;
export const S_ROW_STEPS = 16;
export const S_ROW_COUNT = 8;
export const LADDER_LEN = 10;
export const FORMANTS = 5;
/** The phoneme ROM's size: 23, like everything else here. */
export const PHONEMES = 23;

/** Header fields (offsets from the half's base). */
export const PHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  frameMode: 3, // enum 3: frame rate 40, 32 or 25 Hz
  oneShotHold: 4, // ticks before a one-shot holding program is auto-released
  echoLevel: 5, // unit: level of the repeated syllable
  echoDelay: 6, // ticks (b & 31) before the repeat
  rateClean: 7, // range 2000..12000 Hz: internal rate at Crunch 0
  rateCrushed: 8, // range 2000..12000 Hz: internal rate at Crunch 1
  mouth: 9, // range 0.6..1.6: every formant is multiplied by this
  mumble: 10, // unit: how far vowels collapse towards the mumble frame at Crunch 1
  mumbleFrame: 11, // enum 23: the phoneme everything mumbles towards
  trim: 12, // range 0..2 master trim
  bitsClean: 13, // range 3..16 output bits at Crunch 0
  bitsCrushed: 14, // range 3..16 output bits at Crunch 1
  dcHz: 15, // exp 5..200: output coupling-capacitor high-pass
  lfoRate: 16, // exp 0.5..12 Hz vibrato LFO
  stressLevel: 17, // unit: sustain level of stress voices
  choirCells: 18, // 0..3 (b & 3): extra resonators a fused voice borrows for its second singer
  singLo: 19, // exp 40..800 Hz: the pitch at the bottom of the vowel ladder
  singOctaves: 20, // range 0.5..8: octaves the ladder spans
  swapDepth: 21, // unit: depth below which a collision trades nothing
  blipLevel: 22, // unit: UI blip level
  babble: 23, // unit: how much one collision adds to the room's babble
  babbleHold: 24, // range 0.3..8 s: how long the babble takes to die away
  speak: 25, // range 0.5..3: mutter speed; a multiplier on each phoneme's length in frames
  rows: 26, // how many mutter rows are in rotation: see dRows
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const PPF = {
  ph0: 0, // enum 23: main phoneme (TIMBRE 0)
  ph1: 1, // enum 23: onset (TIMBRE 1)
  ph2: 2, // enum 23: tail (TIMBRE 2)
  sing: 3, // unit: how far a vowel follows the ladder (height changes the vowel)
  mutter: 4, // enum 3: 0 never, 1 when the room's babble is up, 2 always
  fTrack: 5, // unit: how far formant slot 0 follows the note (a swept resonator: kicks and basses)
  fixedHz: 6, // exp 20..4000: pitch at track 0
  track: 7, // unit: how much the requested pitch is tracked (0 → fixed)
  buzzW: 8, // range 0.02..0.5: width of the glottal pulse at no harshness (narrower is brighter)
  breath: 9, // unit: noise under the buzz, whatever the frame says
  strikeDecay: 10, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  trim: 11, // range 0..2
  noiseTrim: 12, // range 0..2
  vibCents: 13, // range 0..60
  octave: 14, // enum 5 − 2
  choirCents: 15, // range 0..40: detune of the second singer (fusion)
  reso: 16, // exp 0.25..4: multiplies every bandwidth (low is sharper)
} as const;

/** Frame fields (offsets inside a 16-byte phoneme frame). */
export const PFF = {
  f: 0, // 5 bytes: formant frequency, exp 60..3900 Hz, most important first
  b: 5, // 5 bytes: bandwidth, exp 20..1400 Hz
  buzz: 10, // unit
  noise: 11, // unit
  gain: 12, // range 0..2
  frames: 13, // 1 + (b & 15): how long a muttering voice stays on it
  cls: 14, // enum 3: 0 vowel (follows the ladder, can be traded, can mutter), 1 hiss, 2 plosive (a click on its first sample)
  burst: 15, // exp 0.5..80 ms: how fast the noise falls after the phoneme starts
} as const;

export const CLS_VOWEL = 0;
export const CLS_HISS = 1;
export const CLS_PLOSIVE = 2;

/** Phoneme indices. The ROM has no liquids and no glides, so a lot of English simply can't be made from it. */
export const Ph = {
  OO: 0, OH: 1, AW: 2, AH: 3, UH: 4, ER: 5, AE: 6, EH: 7, IH: 8, EE: 9,
  MM: 10, NN: 11,
  F: 12, SH: 13, S: 14, HH: 15, ZZ: 16,
  B: 17, D: 18, G: 19, P: 20, T: 21, K: 22,
} as const;

// ───────────── decoders ─────────────
export const FRAME_RATES = [40, 32, 25] as const;
export const dFrameRate = (b: number): number => FRAME_RATES[decEnum(b, 3)];
export const dPhoneme = (b: number): number => decEnum(b, PHONEMES);
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dFreq = (b: number): number => decExp(b, 60, 3900);
export const dBand = (b: number): number => decExp(b, 20, 1400);
export const dClass = (b: number): number => decEnum(b, 3);
export const dFrames = (b: number): number => 1 + (b & 15);
/** A row byte: a phoneme, or −1 for the end of the row. */
export const dRowStep = (b: number): number => {
  const p = b & 31;
  return p < PHONEMES ? p : -1;
};
/** Rows in rotation. The last row stays shut unless this byte lands on one value out of 256: only damage gets it there. */
export const ROWS_OPEN_BYTE = 23;
export const dRows = (b: number): number => ((b & 255) === ROWS_OPEN_BYTE ? S_ROW_COUNT : S_ROW_COUNT - 1);
export { decEnum, decExp, decRange, decUnit };

// ───────────── the data ─────────────

export interface Frame {
  /** Hz, most important first. */
  f: [number, number, number, number, number];
  b: [number, number, number, number, number];
  buzz: number;
  noise: number;
  gain: number;
  frames: number;
  cls: number;
  burstMs: number;
}

const V = (f: Frame['f'], b: Frame['b'], gain = 1, frames = 6): Frame => ({ f, b, buzz: 1, noise: 0, gain, frames, cls: CLS_VOWEL, burstMs: 80 });
const H = (f: Frame['f'], b: Frame['b'], noise: number, buzz: number, gain: number, frames: number, burstMs: number): Frame => ({ f, b, buzz, noise, gain, frames, cls: CLS_HISS, burstMs });
const X = (f: Frame['f'], b: Frame['b'], noise: number, buzz: number, gain: number, burstMs: number): Frame => ({ f, b, buzz, noise, gain, frames: 1, cls: CLS_PLOSIVE, burstMs });

/** The 23 frames, in the order of `Ph`. Formant values are textbook-shaped and squeezed under a 4 kHz ceiling. */
export const FRAMES_DEFAULT: Frame[] = [
  V([300, 870, 2240, 3000, 3500], [50, 70, 110, 160, 220]), // OO
  V([450, 850, 2450, 3050, 3500], [60, 80, 120, 160, 220]), // OH
  V([570, 840, 2410, 3000, 3500], [70, 80, 120, 160, 220]), // AW
  V([730, 1090, 2440, 3100, 3500], [80, 90, 120, 160, 220]), // AH
  V([640, 1190, 2390, 3100, 3500], [70, 90, 120, 160, 220]), // UH
  V([490, 1350, 1690, 3000, 3500], [60, 90, 110, 160, 220]), // ER
  V([660, 1720, 2410, 3100, 3500], [70, 100, 130, 170, 220]), // AE
  V([530, 1840, 2480, 3100, 3500], [60, 100, 130, 170, 220]), // EH
  V([390, 1990, 2550, 3100, 3500], [50, 100, 130, 170, 220]), // IH
  V([270, 2290, 3010, 3300, 3550], [45, 100, 130, 170, 220]), // EE
  V([250, 1000, 2200, 3000, 3500], [40, 200, 300, 400, 500], 0.8, 4), // MM
  V([260, 1700, 2500, 3100, 3500], [40, 200, 300, 400, 500], 0.8, 4), // NN
  H([3000, 1600, 2400, 3500, 800], [1100, 1000, 1000, 800, 800], 1, 0, 0.8, 2, 40), // F
  H([2400, 1800, 3100, 1200, 3500], [600, 500, 700, 800, 800], 1, 0, 1, 3, 60), // SH
  H([3400, 2600, 3000, 1800, 2200], [600, 500, 700, 800, 800], 1, 0, 1, 2, 30), // S
  H([1200, 500, 1800, 2500, 3200], [500, 500, 600, 700, 800], 0.8, 0, 0.8, 2, 40), // HH
  H([220, 3300, 2400, 1500, 3000], [80, 500, 500, 500, 600], 0.6, 0.7, 1, 3, 80), // ZZ
  X([150, 800, 2200, 3000, 3500], [60, 150, 250, 300, 400], 0.15, 1, 1.2, 18), // B
  X([400, 1800, 2700, 3200, 3500], [100, 200, 300, 300, 400], 0.4, 0.8, 1, 8), // D
  X([300, 1400, 2300, 3000, 3500], [100, 200, 300, 300, 400], 0.4, 0.8, 1, 12), // G
  X([800, 300, 2200, 3000, 3500], [300, 200, 300, 300, 400], 0.7, 0.1, 1, 6), // P
  X([3200, 1800, 2700, 3500, 1200], [700, 500, 600, 600, 700], 1, 0, 1.1, 10), // T
  X([1800, 3000, 2400, 1000, 3400], [400, 500, 500, 500, 600], 1, 0, 1.1, 14), // K
];

/** Height → vowel, dark to bright. */
export const LADDER_DEFAULT = [Ph.OO, Ph.OH, Ph.AW, Ph.AH, Ph.UH, Ph.ER, Ph.AE, Ph.EH, Ph.IH, Ph.EE] as const;

const { B, D, G, P, T, K, F, SH, S, UH, AE, EH, IH, NN, AW, ER } = Ph;

/**
 * The mutter rows. It must never speak by accident, so the rows are built on two rules of English it can't get round:
 *  1. Syllables are open: a consonant, then a vowel, and nothing closes them. Most English words need a closing
 *     consonant, or a glide or liquid the ROM doesn't have.
 *  2. Their vowels are UH AE EH IH only: "lax" vowels, which no stressed English word ends on.
 * Pitch stays on the note and the frames step, so there's no intonation to hear words in either. Row 7 isn't muttered:
 * see `dRows`.
 */
export const ROWS_DEFAULT: ReadonlyArray<readonly number[]> = [
  [B, IH, K, UH, T, AE, S, IH],
  [G, EH, T, IH, P, UH, SH, AE],
  [D, IH, K, AE, G, UH, P, EH],
  [K, IH, D, AE, S, UH, T, EH],
  [T, EH, B, UH, SH, IH, G, AE],
  [P, IH, D, EH, K, UH, F, AE],
  [S, AE, G, IH, T, UH, K, EH],
  [F, NN, AW, ER, D],
];

/** Timbre table: [source (0..2 the patch's ph0..ph2, 3 the fixed phoneme), fixed phoneme, level, unused]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 255, 0],
  [1, 0, 255, 0],
  [2, 0, 255, 0],
  [3, Ph.MM, 255, 0],
  [3, Ph.NN, 255, 0],
  [3, Ph.UH, 255, 0],
  [3, Ph.ZZ, 255, 0],
  [3, Ph.S, 255, 0],
  [3, Ph.SH, 255, 0],
  [3, Ph.F, 255, 0],
  [3, Ph.HH, 255, 0],
  [3, Ph.B, 255, 0],
  [3, Ph.D, 255, 0],
  [3, Ph.G, 255, 0],
  [3, Ph.T, 255, 0],
  [3, Ph.K, 255, 0],
];

export function encodeFrame(rom: Uint8Array, addr: number, fr: Frame): void {
  for (let k = 0; k < FORMANTS; k++) {
    rom[addr + PFF.f + k] = encExp(fr.f[k], 60, 3900);
    rom[addr + PFF.b + k] = encExp(fr.b[k], 20, 1400);
  }
  rom[addr + PFF.buzz] = encUnit(fr.buzz);
  rom[addr + PFF.noise] = encUnit(fr.noise);
  rom[addr + PFF.gain] = encRange(fr.gain, 0, 2);
  rom[addr + PFF.frames] = (fr.frames - 1) & 15;
  rom[addr + PFF.cls] = fr.cls & 3;
  rom[addr + PFF.burst] = encExp(fr.burstMs, 0.5, 80);
}

// ───────────── patches (ROM building) ─────────────
export interface PsalmPatch {
  ph0: number;
  ph1: number;
  ph2: number;
  sing: number;
  mutter: number;
  fTrack: number;
  fixedHz: number;
  track: number;
  buzzW: number;
  breath: number;
  strikeDecay: number;
  trim: number;
  noiseTrim: number;
  vibCents: number;
  octave: number;
  choirCents: number;
  reso: number;
}

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodePsalmPatch(rom: Uint8Array, addr: number, p: PsalmPatch): void {
  rom[addr + PPF.ph0] = p.ph0;
  rom[addr + PPF.ph1] = p.ph1;
  rom[addr + PPF.ph2] = p.ph2;
  rom[addr + PPF.sing] = encUnit(p.sing);
  rom[addr + PPF.mutter] = p.mutter & 3;
  rom[addr + PPF.fTrack] = encUnit(p.fTrack);
  rom[addr + PPF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + PPF.track] = encUnit(p.track);
  rom[addr + PPF.buzzW] = encRange(p.buzzW, 0.02, 0.5);
  rom[addr + PPF.breath] = encUnit(p.breath);
  rom[addr + PPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + PPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + PPF.noiseTrim] = encRange(p.noiseTrim, 0, 2);
  rom[addr + PPF.vibCents] = encRange(p.vibCents, 0, 60);
  rom[addr + PPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
  rom[addr + PPF.choirCents] = encRange(p.choirCents, 0, 40);
  rom[addr + PPF.reso] = encExp(p.reso, 0.25, 4);
}
