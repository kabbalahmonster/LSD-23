/**
 * Tin Whisker's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and every one of
 * the 256 values of every byte decodes to something legal. A wrecked byte can only make the wire differently filthy.
 *
 *  +$000  header (32 bytes)            chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)
 *  +$030  width table (8)              the pulse widths a timbre may force, byte / 256
 *  +$038  interval table (8)           what an arpeggio step byte means
 *  +$040  arpeggio table (8 × 4)       step bytes (each an index into the interval table)
 *  +$060  timbre table (16 × 4)        what TIMBRE n selects: width override, noise mode, arp, tone mix
 *  +$0A0  patches (3 kits × 10 roles × 32 bytes)
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const W_HEADER = 0x000;
export const W_ROLEMAP = 0x020;
export const W_WIDTHS = 0x030;
export const W_INTERVALS = 0x038;
export const W_ARPS = 0x040;
export const W_TIMBRE = 0x060;
export const W_PATCHES = 0x0a0;
export const W_PATCH_BYTES = 32;
export const W_KITS = 3;
export const W_ARP_SHAPES = 8;
export const W_ARP_STEPS = 4;
export const W_TIMBRES = 16;
export const W_TIMBRE_BYTES = 4;

/** Header fields (offsets from the half's base). */
export const WHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  tickMode: 3, // < 128 → 60 Hz, ≥ 128 → 50 Hz
  oneShotHold: 4, // ticks before a one-shot holding program is auto-released
  echoLevel: 5, // unit: echo copy level
  echoDelay: 6, // ticks (0..31, b & 31) the echo copy waits holding its slot
  arpRate: 7, // 1 + (b & 7) ticks per arpeggio step
  slotLen: 8, // 1 + (b & 7) samples per time slot
  slotCrunch: 9, // range 0..8: samples added to a slot at Crunch 1
  jitter: 10, // range 0..8: samples of random slot length at Crunch 1
  filth: 11, // range 0..0.02: chance per sample of a flipped bit at Crunch 1
  mix: 12, // enum 2: 0 interleaved, 1 XOR
  drumMode: 13, // enum 2: 0 drums stop the music, 1 drums wait in their slots like everyone else
  cone: 14, // enum 2: 0 speaker cone, 1 bare wire
  coneHz: 15, // exp 800..18000: the cone's low-pass at Crunch 0
  coneCrushHz: 16, // exp 800..18000: the cone's low-pass at Crunch 1
  lend: 17, // unit: share of the idle slots lent to the voices that are sounding
  trim: 18, // range 0.5..1.5: the wire's swing
  dcHz: 19, // exp 5..200: the coupling capacitor on the wire
  lfoRate: 20, // exp 0.5..12 Hz vibrato and pulse-width LFO
  stressLevel: 21, // unit: sustain level of stress voices
  stackSlots: 22, // 0..3 (b & 3): extra slots a fused voice borrows for its merged train
  xorDepth: 23, // unit: depth above which a collision XORs the two bit streams
  blipLevel: 24, // unit: UI blip level
  echoNoise: 25, // unit: how much noise an echo's bit stream picks up
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const WPF = {
  width: 0, // byte / 256: pulse width at low harshness (timbre and apparent volume at once)
  widthHi: 1, // byte / 256: pulse width at full harshness
  pwm: 2, // unit: how far the LFO swings the width
  noise: 3, // enum 3: 0 none, 1 long (hiss), 2 short (metallic, pitched)
  noiseHz: 4, // exp 30..48000: noise shift-register clock at the fixed pitch
  noiseTrack: 5, // unit: how much the requested pitch moves the noise clock
  strikeDecay: 6, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  trim: 7, // range 0..2
  noiseTrim: 8, // range 0..2
  sweep: 9, // signed: extra pitch sweep, n/32 semitones per tick
  vibCents: 10, // range 0..60
  octave: 11, // enum 5 − 2: octave shift
  stackCents: 12, // range 0..40: detune of the merged train (fusion)
  track: 13, // unit: how much the requested pitch is tracked (0 → fixed)
  fixedHz: 14, // exp 20..4000
  sweepTicks: 15, // 0..63 (b & 63): ticks the patch sweep runs after a strike (0 = forever, capped at ±48 st)
  noiseBed: 16, // unit: noise under the tone, whatever the program says
  pause: 17, // 0..15 (b & 15): ticks this role's strike takes the whole wire and stops the music
  xor: 18, // enum 2: 1 = this role's bit stream XORs onto the wire instead of interleaving
} as const;

export const WIDTHS_DEFAULT = [6, 13, 26, 51, 77, 102, 128, 166] as const;
/** Intervals (semitones) a corrupted interval byte can decode to. */
export const INTERVALS = [0, 12, 7, 4, 19, 24, -12, 5, 3, 16, 9, -5, 31, 14, 2, 36] as const;
/** Interval table default: indices into INTERVALS. */
export const INTERVALS_DEFAULT = [0, 1, 2, 3, 4, 5, 6, 7] as const; // 0 12 7 4 19 24 −12 5

/** Arpeggio shapes: step bytes are indices into the interval table (b & 7). */
export const ARPS_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 0], // 0 none
  [0, 1, 0, 1], // 1 octave flutter
  [0, 1, 5, 1], // 2 sparkle
  [0, 2, 1, 2], // 3 power
  [0, 3, 2, 1], // 4 climb (unpitched roles only)
  [5, 1, 0, 6], // 5 drop (the boot chime)
  [1, 0, 1, 0], // 6 flicker down
  [0, 0, 1, 1], // 7 slow octave
];

/** Timbre table: [width override (index into the width table, ≥ 8 = the patch's own), noise mode (0 patch, 1 long, 2 short, 3 none), arp shape, tone mix]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [255, 0, 0, 255], // 0 own patch
  [255, 0, 0, 0], // 1 noise only
  [255, 2, 0, 255], // 2 metallic: tone XOR short noise
  [255, 0, 0, 100], // 3 tone at 39 %
  [255, 0, 1, 255], // 4 octave flutter
  [255, 0, 2, 255], // 5 sparkle
  [255, 0, 3, 255], // 6 power
  [6, 0, 0, 255], // 7 square
  [3, 0, 0, 255], // 8 fifth of the wire
  [1, 0, 0, 255], // 9 needle
  [7, 0, 0, 255], // 10 wide
  [255, 2, 0, 0], // 11 short noise only
  [255, 1, 0, 0], // 12 long noise only
  [255, 0, 6, 255], // 13 flicker down
  [255, 0, 7, 255], // 14 slow octave
  [255, 0, 5, 255], // 15 drop (boot chime)
];

// ───────────── decoders ─────────────
export const dWidth = (b: number): number => {
  // 1/256 … 255/256; a corrupted 0 is still a (very thin) pulse.
  const d = (b & 255) / 256;
  return d < 1 / 256 ? 1 / 256 : d;
};
export const dInterval = (b: number): number => INTERVALS[b & 15];
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dSweep = (b: number): number => decSigned(b) / 32;
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface WhiskerPatch {
  /** Pulse widths, 0..1. */
  width: number;
  widthHi: number;
  pwm: number;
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
  noiseBed: number;
  /** Ticks of the whole wire on a strike. */
  pause: number;
  xor: number;
}

const widthByte = (w: number): number => Math.max(1, Math.min(255, Math.round(w * 256)));

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodeWhiskerPatch(rom: Uint8Array, addr: number, p: WhiskerPatch): void {
  rom[addr + WPF.width] = widthByte(p.width);
  rom[addr + WPF.widthHi] = widthByte(p.widthHi);
  rom[addr + WPF.pwm] = encUnit(p.pwm);
  rom[addr + WPF.noise] = Math.max(0, Math.min(2, p.noise));
  rom[addr + WPF.noiseHz] = encExp(p.noiseHz, 30, 48000);
  rom[addr + WPF.noiseTrack] = encUnit(p.noiseTrack);
  rom[addr + WPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + WPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + WPF.noiseTrim] = encRange(p.noiseTrim, 0, 2);
  rom[addr + WPF.sweep] = Math.round(Math.max(-128, Math.min(127, p.sweep * 32))) & 255;
  rom[addr + WPF.vibCents] = encRange(p.vibCents, 0, 60);
  rom[addr + WPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
  rom[addr + WPF.stackCents] = encRange(p.stackCents, 0, 40);
  rom[addr + WPF.track] = encUnit(p.track);
  rom[addr + WPF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + WPF.sweepTicks] = p.sweepTicks & 63;
  rom[addr + WPF.noiseBed] = encUnit(p.noiseBed);
  rom[addr + WPF.pause] = p.pause & 15;
  rom[addr + WPF.xor] = p.xor & 1;
}
