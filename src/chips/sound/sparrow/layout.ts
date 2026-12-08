/**
 * Sparrow's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and
 * every one of the 256 values of every byte decodes to something legal.
 *
 *  +$000  header (32 bytes)            chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)        the "voice-to-patch index table" Address Slip targets
 *  +$030  duty table (4)               the four pulse widths, byte / 256 (12.5 / 25 / 50 / 75 %)
 *  +$038  interval table (8)           what an arpeggio step byte means (cheerful intervals only)
 *  +$040  arpeggio table (8 × 4)       step bytes (each an index into the interval table)
 *  +$060  timbre table (16 × 4)        what TIMBRE n selects: duty override, noise mode, arp, tone mix
 *  +$0A0  patches (3 kits × 10 roles × 32 bytes)
 *
 * "Cheerful even when ruined" (16): a corrupted arpeggio step can only pick one of the eight intervals
 * in the interval table, and a corrupted interval byte decodes through CHEERFUL (octaves, fifths, thirds).
 * A corrupted duty byte is still a pulse; a corrupted volume is still four bits.
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const S_HEADER = 0x000;
export const S_ROLEMAP = 0x020;
export const S_DUTY = 0x030;
export const S_INTERVALS = 0x038;
export const S_ARPS = 0x040;
export const S_TIMBRE = 0x060;
export const S_PATCHES = 0x0a0;
export const S_PATCH_BYTES = 32;
export const S_KITS = 3;
export const S_ARP_SHAPES = 8;
export const S_ARP_STEPS = 4;
export const S_TIMBRES = 16;
export const S_TIMBRE_BYTES = 4;

/** Header fields (offsets from the half's base). */
export const SHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  tickMode: 3, // < 128 → 60 Hz, ≥ 128 → 50 Hz
  oneShotHold: 4, // ticks before a one-shot holding program is auto-released
  echoLevel: 5, // unit: echo copy amplitude
  echoDelay: 6, // ticks (0..31, b & 31) the echo copy waits in its spare cell
  arpRate: 7, // 1 + (b & 7) ticks per arpeggio step
  volClean: 8, // range 2..16 volume levels at Crunch 0 (15 = the 4-bit DAC)
  volCrushed: 9, // range 2..16 levels at Crunch 1
  driftCents: 10, // range 0..120: pitch drift depth at Crunch 1
  driftHz: 11, // exp 0.05..4 Hz: drift wander rate
  trim: 12, // range 0..2 master trim
  bitsClean: 13, // range 4..16 output bits at Crunch 0
  bitsCrushed: 14, // range 4..16 output bits at Crunch 1
  dcHz: 15, // exp 5..200: output coupling-capacitor high-pass
  lfoRate: 16, // exp 0.5..12 Hz vibrato LFO
  stressLevel: 17, // unit: sustain level of stress voices
  stackCells: 18, // 0..3 (b & 3): extra cells a fused voice borrows for its stacked pulse
  noiseLinger: 19, // range 0..8 s the Noise channel stays claimed after its last user leaves
  swapDepth: 20, // unit: depth above which a collision swaps duty cycles
  blipLevel: 21, // unit: UI blip level
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const SPF = {
  dutyLo: 0, // enum 4: duty index at low harshness
  dutyHi: 1, // enum 4: duty index at high harshness
  dutyAt: 2, // unit: harshness at which dutyHi takes over
  noise: 3, // enum 3: 0 none, 1 long (hiss), 2 short (metallic, pitched)
  noiseHz: 4, // exp 30..48000: noise shift-register clock at the fixed pitch
  noiseTrack: 5, // unit: how much the requested pitch moves the noise clock (noise pitched for bass)
  strikeDecay: 6, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  trim: 7, // range 0..2
  noiseTrim: 8, // range 0..2
  sweep: 9, // signed: extra pitch sweep, n/32 semitones per tick (up or down)
  vibCents: 10, // range 0..60
  octave: 11, // enum 5 − 2: octave shift
  stackCents: 12, // range 0..40: detune of the stacked pulse (fusion)
  track: 13, // unit: how much the requested pitch is tracked (0 → fixed)
  fixedHz: 14, // exp 20..4000
  sweepTicks: 15, // 0..63 (b & 63): ticks the patch sweep runs after a strike (0 = forever, capped at ±48 st)
  noiseBed: 16, // unit: noise level under the tone, whatever the program says (noise-pitched bass)
} as const;

export const DUTY_DEFAULT = [32, 64, 128, 192] as const;
/** Cheerful intervals (semitones) a corrupted interval byte can decode to. */
export const CHEERFUL = [0, 12, 7, 4, 19, 24, -12, 5, 3, 16, 9, -5, 31, 14, 2, 36] as const;
/** Interval table default: indices into CHEERFUL. */
export const INTERVALS_DEFAULT = [0, 1, 2, 3, 4, 5, 6, 7] as const; // 0 12 7 4 19 24 −12 5

/** Arpeggio shapes: step bytes are indices into the interval table (b & 7). */
export const ARPS_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 0], // 0 none
  [0, 1, 0, 1], // 1 octave flutter (0 12)
  [0, 1, 5, 1], // 2 sparkle (0 12 24 12)
  [0, 2, 1, 2], // 3 power (0 7 12 7)
  [0, 3, 2, 1], // 4 major-ish climb (0 4 7 12) — used only on unpitched/percussive roles
  [5, 1, 0, 6], // 5 drop (24 12 0 −12): the boot chime
  [1, 0, 1, 0], // 6 flicker down (12 0)
  [0, 0, 1, 1], // 7 slow octave
];

/** Timbre table: [duty override (≥ 4 = patch's own), noise mode (0 patch, 1 long, 2 short, 3 none), arp shape, tone mix]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [255, 0, 0, 255], // 0 own patch
  [255, 0, 0, 0], // 1 noise only (the snare's flip)
  [255, 2, 0, 255], // 2 metallic: the patch's duty warble with short noise
  [255, 0, 0, 100], // 3 tone at 39 %
  [255, 0, 1, 255], // 4 octave flutter
  [255, 0, 2, 255], // 5 sparkle
  [255, 0, 3, 255], // 6 power
  [2, 0, 0, 255], // 7 square
  [1, 0, 0, 255], // 8 quarter
  [0, 0, 0, 255], // 9 eighth
  [3, 0, 0, 255], // 10 three-quarter
  [255, 2, 0, 0], // 11 short noise only
  [255, 1, 0, 0], // 12 long noise only
  [255, 0, 6, 255], // 13 flicker down
  [255, 0, 7, 255], // 14 slow octave
  [255, 0, 5, 255], // 15 drop (boot chime)
];

// ───────────── decoders ─────────────
export const dDuty = (b: number): number => {
  // 1/256 … 255/256; a corrupted 0 is still a (very thin) pulse.
  const d = (b & 255) / 256;
  return d < 1 / 256 ? 1 / 256 : d;
};
export const dInterval = (b: number): number => CHEERFUL[b & 15];
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dSweep = (b: number): number => decSigned(b) / 32;
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface SparrowPatch {
  dutyLo: number;
  dutyHi: number;
  dutyAt: number;
  noise: number;
  noiseHz: number;
  noiseTrack: number;
  strikeDecay: number;
  trim: number;
  noiseTrim: number;
  /** Semitones per tick (±4). */
  sweep: number;
  vibCents: number;
  octave: number;
  stackCents: number;
  track: number;
  fixedHz: number;
  sweepTicks: number;
  noiseBed?: number;
}

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodeSparrowPatch(rom: Uint8Array, addr: number, p: SparrowPatch): void {
  rom[addr + SPF.dutyLo] = p.dutyLo & 3;
  rom[addr + SPF.dutyHi] = p.dutyHi & 3;
  rom[addr + SPF.dutyAt] = encUnit(p.dutyAt);
  rom[addr + SPF.noise] = Math.max(0, Math.min(2, p.noise));
  rom[addr + SPF.noiseHz] = encExp(p.noiseHz, 30, 48000);
  rom[addr + SPF.noiseTrack] = encUnit(p.noiseTrack);
  rom[addr + SPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + SPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + SPF.noiseTrim] = encRange(p.noiseTrim, 0, 2);
  rom[addr + SPF.sweep] = Math.round(Math.max(-128, Math.min(127, p.sweep * 32))) & 255;
  rom[addr + SPF.vibCents] = encRange(p.vibCents, 0, 60);
  rom[addr + SPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
  rom[addr + SPF.stackCents] = encRange(p.stackCents, 0, 40);
  rom[addr + SPF.track] = encUnit(p.track);
  rom[addr + SPF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + SPF.sweepTicks] = p.sweepTicks & 63;
  rom[addr + SPF.noiseBed] = encUnit(p.noiseBed ?? 0);
}
