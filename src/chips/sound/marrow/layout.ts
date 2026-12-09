/**
 * Marrow's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and
 * every one of the 256 values of every byte decodes to something legal. Cutoff and resonance decode into
 * clamped ranges, and the filter guards its own state, so no byte can make it run away.
 *
 *  +$000  header (32 bytes)            chip-wide settings, including the one filter's
 *  +$020  role → patch map (10)        the "voice-to-patch index table" Address Slip targets
 *  +$030  wave table (8)               what a patch's wave index means: bits 1 saw, 2 triangle, 4 pulse, 8 noise.
 *                                      Several bits are the odd combinations (the waves ANDed as bytes), so a
 *                                      corrupted entry is still a wave, just an unexpected one
 *  +$040  timbre table (16 × 4)        what TIMBRE n selects: wave override, route override, tone mix, spare
 *  +$0A0  patches (3 kits × 10 roles × 32 bytes)
 *
 * The silicon seed is not here: it belongs to the installation, so it never reaches a Cartridge (20, 21).
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const M_HEADER = 0x000;
export const M_ROLEMAP = 0x020;
export const M_WAVES = 0x030;
export const M_TIMBRE = 0x040;
export const M_PATCHES = 0x0a0;
export const M_PATCH_BYTES = 32;
export const M_KITS = 3;
export const M_TIMBRES = 16;
export const M_TIMBRE_BYTES = 4;

/** Header fields (offsets from the half's base). */
export const MHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  oneShotHold: 3, // ticks before a one-shot holding program is auto-released
  echoLevel: 4, // unit: how hard an echo pings the filter
  echoDelay: 5, // ticks (0..31, b & 31) before the filter opens and rings
  cutoff: 6, // range −4..+4 octaves: the panel's offset on every request
  resonance: 7, // range 0..1.5: scale on every request
  sweep: 8, // range 0..2: scale on the shared filter envelope
  drift: 9, // range 0..3 octaves: filter drift depth at Crunch 1
  driftHz: 10, // exp 0.05..4 Hz: how fast it wanders
  trim: 11, // range 0..2 master trim
  bitsClean: 12, // range 4..16 output bits at Crunch 0
  bitsCrushed: 13, // range 4..16 output bits at Crunch 1
  dcHz: 14, // exp 5..200: output coupling-capacitor high-pass
  lfoRate: 15, // exp 0.5..12 Hz: vibrato and pulse-width LFO
  stressLevel: 16, // unit: sustain level of stress voices
  stackUnits: 17, // 0..7 (b & 7): extra units a fused voice borrows for its locked oscillator
  ringMin: 18, // unit: depth above which a collision rings and syncs
  blipLevel: 19, // unit: UI blip level
  slew: 20, // exp 0.5..200 ms: how fast the filter moves to what the voices ask of it
  idleCut: 21, // exp 20..16000 Hz: where the filter rests with no voices through it
  silicon: 22, // range 0..2: how much of the silicon's curve shows (1 = as made)
  selfOsc: 23, // unit: Crunch at which the filter starts to self-oscillate
  choke: 24, // range 0..1: how much input level damps resonance (one loud voice chokes the rest)
  warmth: 25, // range 0..1: soft saturation in the output stage
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const MPF = {
  wave: 0, // enum 8: wave-table index at low harshness
  waveHi: 1, // enum 8: wave-table index past waveAt
  waveAt: 2, // unit: harshness at which waveHi takes over
  pw: 3, // unit: pulse width (clamped 2..98 %)
  pwm: 4, // unit: pulse-width modulation depth (Full only)
  route: 5, // enum 4: 0 off (past the filter), 1 low, 2 band, 3 high: which of the one filter's outputs
  direct: 6, // unit: how much of a routed voice also goes straight out
  cut: 7, // exp 20..16000 Hz: the cutoff this voice asks for (at 220 Hz if it tracks)
  res: 8, // unit: the resonance this voice asks for
  env: 9, // range 0..8 octaves: how far a strike throws the shared filter envelope
  envDecay: 10, // exp 0.01..4 s: how fast it falls back
  keytrack: 11, // unit: how much the voice's pitch moves its request (1 = the filter follows the note)
  harshCut: 12, // range 0..6 octaves: how far harshness opens its request
  grip: 13, // exp 0.05..8: how hard this voice pulls on the filter against the others
  ping: 14, // unit: how hard a strike hits the filter's state: the filter as a drum
  strikeDecay: 15, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  trim: 16, // range 0..2
  octave: 17, // enum 5 − 2: octave shift
  detune: 18, // range 0..40 cents: the Full voice's second counter
  stackCents: 19, // range 0..40 cents: the locked oscillator of a fused voice
  vibCents: 20, // range 0..60
  noiseHz: 21, // exp 30..48000: noise register clock
  noiseTrack: 22, // unit: how much the requested pitch moves the noise clock
  track: 23, // unit: how much the requested pitch is tracked (0 → fixed)
  fixedHz: 24, // exp 20..4000
  sweep: 25, // signed: extra pitch sweep, n/32 semitones per tick
  sweepTicks: 26, // 0..63 (b & 63): ticks the sweep runs after a strike (0 = forever, capped at ±48 st)
} as const;

/** Wave-table bits. */
export const W_SAW = 1;
export const W_TRI = 2;
export const W_PULSE = 4;
export const W_NOISE = 8;
export const WAVES_DEFAULT = [1, 2, 4, 8, 3, 5, 6, 7] as const;
export const WAVE_NAMES = ['Saw', 'Triangle', 'Pulse', 'Noise', 'Saw+Tri', 'Saw+Pulse', 'Tri+Pulse', 'All three'] as const;
/** Indices into the wave table. */
export const WI = { saw: 0, tri: 1, pulse: 2, noise: 3, sawTri: 4, sawPulse: 5, triPulse: 6, all: 7 } as const;

/** Timbre table: [wave override (≥ 8 = patch's own), route (0 patch, 1 straight out), tone mix, spare]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [255, 0, 255, 0], // 0 own patch
  [WI.noise, 0, 255, 0], // 1 noise (the snare's flip, the hat)
  [WI.sawPulse, 0, 255, 0], // 2 the odd saw+pulse
  [WI.triPulse, 0, 255, 0], // 3 the odd tri+pulse
  [WI.pulse, 0, 255, 0], // 4 pulse
  [WI.saw, 0, 255, 0], // 5 saw
  [WI.tri, 0, 255, 0], // 6 triangle
  [255, 1, 255, 0], // 7 own wave, past the filter
  [255, 0, 100, 0], // 8 own at 39 %
  [WI.noise, 1, 255, 0], // 9 noise, past the filter
  [WI.all, 0, 255, 0], // 10 all three
  [WI.sawTri, 0, 255, 0], // 11 saw+tri
  [255, 0, 255, 0], // 12
  [255, 0, 255, 0], // 13
  [255, 0, 255, 0], // 14
  [255, 0, 255, 0], // 15
];

// ───────────── decoders ─────────────
export const dWidth = (b: number): number => 0.02 + decUnit(b) * 0.96;
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dSweep = (b: number): number => decSigned(b) / 32;
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface MarrowPatch {
  wave: number;
  waveHi: number;
  waveAt: number;
  pw: number;
  pwm: number;
  route: number;
  direct: number;
  cut: number;
  res: number;
  env: number;
  envDecay: number;
  keytrack: number;
  harshCut: number;
  grip: number;
  ping: number;
  strikeDecay: number;
  trim: number;
  octave: number;
  detune: number;
  stackCents: number;
  vibCents: number;
  noiseHz: number;
  noiseTrack: number;
  track: number;
  fixedHz: number;
  /** Semitones per tick (±4). */
  sweep: number;
  sweepTicks: number;
}

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodeMarrowPatch(rom: Uint8Array, addr: number, p: MarrowPatch): void {
  rom[addr + MPF.wave] = p.wave & 7;
  rom[addr + MPF.waveHi] = p.waveHi & 7;
  rom[addr + MPF.waveAt] = encUnit(p.waveAt);
  rom[addr + MPF.pw] = encUnit((p.pw - 0.02) / 0.96);
  rom[addr + MPF.pwm] = encUnit(p.pwm);
  rom[addr + MPF.route] = p.route & 3;
  rom[addr + MPF.direct] = encUnit(p.direct);
  rom[addr + MPF.cut] = encExp(p.cut, 20, 16000);
  rom[addr + MPF.res] = encUnit(p.res);
  rom[addr + MPF.env] = encRange(p.env, 0, 8);
  rom[addr + MPF.envDecay] = encExp(p.envDecay, 0.01, 4);
  rom[addr + MPF.keytrack] = encUnit(p.keytrack);
  rom[addr + MPF.harshCut] = encRange(p.harshCut, 0, 6);
  rom[addr + MPF.grip] = encExp(p.grip, 0.05, 8);
  rom[addr + MPF.ping] = encUnit(p.ping);
  rom[addr + MPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + MPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + MPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
  rom[addr + MPF.detune] = encRange(p.detune, 0, 40);
  rom[addr + MPF.stackCents] = encRange(p.stackCents, 0, 40);
  rom[addr + MPF.vibCents] = encRange(p.vibCents, 0, 60);
  rom[addr + MPF.noiseHz] = encExp(p.noiseHz, 30, 48000);
  rom[addr + MPF.noiseTrack] = encUnit(p.noiseTrack);
  rom[addr + MPF.track] = encUnit(p.track);
  rom[addr + MPF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + MPF.sweep] = Math.round(Math.max(-128, Math.min(127, p.sweep * 32))) & 255;
  rom[addr + MPF.sweepTicks] = p.sweepTicks & 63;
}
