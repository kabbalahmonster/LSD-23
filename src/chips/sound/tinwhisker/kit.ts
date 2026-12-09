/**
 * Tin Whisker's kits and role recipes, as data (design/16 §Tin Whisker, §Role recipes; 23 §Kit recipes).
 * `installTinWhisker` writes them into a ROM image: tables and patches in the chip's patch half, recipes as Tick
 * Program bytes in the half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (ear-reasoning; every number is a starting value for checkpoint H15):
 *  - Recipes per 16's table: kick = falling pulse with all voices paused, snare = noise burst with voices paused,
 *    hat = very short noise burst, bass = wide slow pulse, lead = thin fast pulse.
 *  - A drum's `pause` is the rhythmic stagger: its ticks of the whole wire are the music's silence. Kick and snare
 *    carry the bar; their recipes do most of their work inside the pause, so they don't depend on slots.
 *  - Recognisable at Thin (1 slot): identity is in pitch contour and length, which a voice keeps at any share.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  W_HEADER, W_ROLEMAP, W_WIDTHS, W_INTERVALS, W_ARPS, W_TIMBRE, W_PATCHES, W_PATCH_BYTES, W_TIMBRE_BYTES, W_ARP_STEPS,
  WHH, WIDTHS_DEFAULT, INTERVALS_DEFAULT, ARPS_DEFAULT, TIMBRE_DEFAULT, encodeWhiskerPatch, type WhiskerPatch,
} from './layout';

const P = (o: Partial<WhiskerPatch> & Pick<WhiskerPatch, 'width' | 'widthHi'>): WhiskerPatch => ({
  pwm: 0, noise: 0, noiseHz: 9000, noiseTrack: 0, strikeDecay: 0.6, trim: 1, noiseTrim: 1, sweep: 0, vibCents: 0,
  octave: 0, stackCents: 0, track: 1, fixedHz: 220, sweepTicks: 0, noiseBed: 0, pause: 0, xor: 0, ...o,
});

/** Default kit, "Bare Wire". Index = Role. */
export const KIT_DEFAULT: WhiskerPatch[] = [
  // Kick: a falling square, a narrow bite on the click, the whole wire for 7 ticks.
  P({ width: 0.5, widthHi: 0.2, pause: 7, fixedHz: 55, strikeDecay: 0.4, trim: 1.2 }),
  // Snare: a blip, then a hiss burst, the whole wire for 6 ticks.
  P({ width: 0.25, widthHi: 0.15, noise: 1, noiseHz: 15000, noiseTrack: 0.1, pause: 6, fixedHz: 190, trim: 1.1 }),
  // Hat: one tick of the wire, very short bright noise.
  P({ width: 0.1, widthHi: 0.1, noise: 1, noiseHz: 30000, noiseTrack: 0.2, noiseTrim: 0.55, pause: 1, fixedHz: 5000, trim: 0.8 }),
  // Tom: a shorter, higher kick, 5 ticks of the wire.
  P({ width: 0.5, widthHi: 0.25, pause: 5, fixedHz: 110, strikeDecay: 0.4, trim: 1.1 }),
  // Clang: tone XOR short noise, on the wire with whatever else is XORing; 2 ticks of it alone.
  P({ width: 0.3, widthHi: 0.5, noise: 2, noiseHz: 6000, noiseTrack: 0.7, pause: 2, fixedHz: 600, xor: 1, trim: 0.9, noiseTrim: 0.6 }),
  // Bass: a wide slow pulse.
  P({ width: 0.5, widthHi: 0.33, strikeDecay: 1.2, stackCents: 8, fixedHz: 55, trim: 1.1 }),
  // Lead: a thin fast pulse, an octave up.
  P({ width: 0.16, widthHi: 0.25, octave: 1, strikeDecay: 3, vibCents: 8, stackCents: 10, trim: 1.1 }),
  // Pad: a medium pulse, the width swinging slowly.
  P({ width: 0.25, widthHi: 0.33, pwm: 0.6, strikeDecay: 6, vibCents: 6, stackCents: 14, trim: 0.9 }),
  // Pluck: a narrow snap.
  P({ width: 0.14, widthHi: 0.3, strikeDecay: 1.6, trim: 1 }),
  // Bell: needles, an octave up, with the recipe's sparkle.
  P({ width: 0.08, widthHi: 0.14, octave: 1, strikeDecay: 0.6, vibCents: 3, stackCents: 6, trim: 1.2 }),
];

type Tweak = (p: WhiskerPatch, role: number) => WhiskerPatch;

/** "Needles": thin pulses and short stops. More of the music survives, and it's quieter under the drums. */
const needles: Tweak = (p, role) => {
  const q = { ...p, width: p.width * 0.55, widthHi: p.widthHi * 0.7 };
  if (role === Role.Kick) Object.assign(q, { width: 0.4, widthHi: 0.14, pause: 4, sweep: -0.5, sweepTicks: 8 });
  if (role === Role.Snare) Object.assign(q, { pause: 3, noiseHz: 24000 });
  if (role === Role.Hat) Object.assign(q, { pause: 0, noiseHz: 40000 });
  if (role === Role.Tom) Object.assign(q, { width: 0.4, pause: 3 });
  if (role === Role.Clang) Object.assign(q, { pause: 0 });
  if (role === Role.Bass) Object.assign(q, { width: 0.33, widthHi: 0.2 });
  return q;
};

/** "Blown Fuse": wide pulses and long stops; the pitched voices XOR, so anything held together grinds. */
const blownFuse: Tweak = (p, role) => {
  const q = { ...p, width: Math.min(0.5, p.width * 1.4), widthHi: Math.min(0.5, p.widthHi * 1.5) };
  if (role === Role.Kick) Object.assign(q, { width: 0.5, widthHi: 0.5, pause: 10, trim: 1.3 });
  if (role === Role.Snare) Object.assign(q, { pause: 9, noiseHz: 9000 });
  if (role === Role.Hat) Object.assign(q, { pause: 2, noiseHz: 18000 });
  if (role === Role.Tom) Object.assign(q, { pause: 8 });
  if (role === Role.Bass) Object.assign(q, { xor: 1, noise: 2, noiseHz: 55 * 127, noiseTrack: 1, noiseBed: 0.12, noiseTrim: 0.5 });
  if (role === Role.Lead || role === Role.Pad) Object.assign(q, { xor: 1 });
  return q;
};

export const KITS_DATA: WhiskerPatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(needles), KIT_DEFAULT.map(blownFuse)];
export const KIT_NAMES = ['Bare Wire', 'Needles', 'Blown Fuse'] as const;

// ───────────── Role recipes (Tick Programs, at 60 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // Click: one narrow tick three octaves up, then +24 falling 4 st/tick to the note on a wide pulse, fading.
  code: [
    ['PITCH', 36], ['LEVEL', 255], ['HARSH', 255], ['WAIT', 0],
    ['PITCH', 24], ['SLIDE', -16], ['HARSH', 40], ['WAIT', 5],
    ['SLIDE', 0], ['PITCH', 0], ['FADE', -30], ['WAIT', 8], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // Tone blip for 2 ticks a fifth up, then the hiss alone, fading.
  code: [
    ['PITCH', 7], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 1],
    ['TIMBRE', 1], ['PITCH', 0], ['NOISE', 255], ['FADE', -30], ['WAIT', 3],
    ['FADE', -14], ['WAIT', 8], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // Noise only, one tick at full, gone in two more.
  code: [['TIMBRE', 1], ['LEVEL', 255], ['NOISE', 255], ['HARSH', 200], ['WAIT', 0], ['FADE', -120], ['WAIT', 1], ['END', 0]],
};
RECIPES[Role.Tom] = {
  code: [
    ['PITCH', 12], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 0],
    ['SLIDE', -6], ['HARSH', 60], ['WAIT', 6],
    ['SLIDE', 0], ['FADE', -22], ['WAIT', 11], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  // Tone XOR short noise, the width kicking every other tick, fading over 16.
  code: [
    ['TIMBRE', 2], ['LEVEL', 255], ['HARSH', 255], ['NOISE', 150], ['FADE', -16], ['WAIT', 3],
    ['HARSH', 0], ['WAIT', 3], ['HARSH', 255], ['WAIT', 3], ['HARSH', 0], ['WAIT', 3], ['END', 0],
  ],
};
RECIPES[Role.Bass] = {
  // A narrower bite for 2 ticks, then wide. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['HARSH', 40], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // Octave flick for 4 ticks, then steady with a delayed stepped vibrato.
  code: [
    ['LEVEL', 255], ['HARSH', 150], ['TIMBRE', 4], ['WAIT', 3],
    ['TIMBRE', 0], ['HARSH', 70], ['WAIT', 25],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['JUMP', -9],
  ],
  hold: 4,
  release: [['SLIDE', 0], ['FADE', -20], ['WAIT', 14], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow rise, low harshness, held until Release.
  code: [
    ['LEVEL', 60], ['HARSH', 30], ['FADE', 5], ['WAIT', 38], ['FADE', 0], ['LEVEL', 255],
    ['WAIT', 255], ['JUMP', -2],
  ],
  hold: 5,
  release: [['FADE', -5], ['WAIT', 55], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['LEVEL', 255], ['HARSH', 220], ['WAIT', 0], ['HARSH', 40], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // Sparkle for 8 ticks, then the plain needle ringing out.
  code: [['TIMBRE', 5], ['LEVEL', 255], ['HARSH', 60], ['FADE', -10], ['WAIT', 7], ['TIMBRE', 0], ['WAIT', 1], ['FADE', -4], ['WAIT', 36], ['END', 0]],
};

/** Write Tin Whisker's header, tables, kits and recipes into a ROM image. */
export function installTinWhisker(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + W_HEADER;
  rom[h + WHH.magic] = 0x54; // 'T'
  rom[h + WHH.version] = 1;
  rom[h + WHH.kit] = 0;
  rom[h + WHH.tickMode] = 0;
  rom[h + WHH.oneShotHold] = 40;
  rom[h + WHH.echoLevel] = encUnit(0.5);
  rom[h + WHH.echoDelay] = 6;
  rom[h + WHH.arpRate] = 0;
  rom[h + WHH.slotLen] = 0; // 1 sample: the fastest scan
  rom[h + WHH.slotCrunch] = encRange(3, 0, 8);
  rom[h + WHH.jitter] = encRange(3, 0, 8);
  rom[h + WHH.filth] = encRange(0.004, 0, 0.02);
  rom[h + WHH.mix] = 0;
  rom[h + WHH.drumMode] = 0;
  rom[h + WHH.cone] = 0;
  rom[h + WHH.coneHz] = encExp(5500, 800, 18000);
  rom[h + WHH.coneCrushHz] = encExp(11000, 800, 18000);
  rom[h + WHH.lend] = encUnit(0.7);
  rom[h + WHH.trim] = encRange(0.6, 0.5, 1.5); // the wire alone starts about 5 dB over the −16 target at full swing; this meets the trim near where it wants to be
  rom[h + WHH.dcHz] = encExp(18, 5, 200);
  rom[h + WHH.lfoRate] = encExp(3.5, 0.5, 12);
  rom[h + WHH.stressLevel] = encUnit(0.3);
  rom[h + WHH.stackSlots] = 2;
  rom[h + WHH.xorDepth] = encUnit(0.15);
  rom[h + WHH.blipLevel] = encUnit(0.6);
  rom[h + WHH.echoNoise] = encUnit(0.25);
  for (let r = 0; r < 10; r++) rom[base + W_ROLEMAP + r] = r;
  for (let i = 0; i < 8; i++) rom[base + W_WIDTHS + i] = WIDTHS_DEFAULT[i];
  for (let i = 0; i < 8; i++) rom[base + W_INTERVALS + i] = INTERVALS_DEFAULT[i];
  for (let a = 0; a < ARPS_DEFAULT.length; a++) for (let s = 0; s < W_ARP_STEPS; s++) rom[base + W_ARPS + a * W_ARP_STEPS + s] = ARPS_DEFAULT[a][s];
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < W_TIMBRE_BYTES; k++) rom[base + W_TIMBRE + t * W_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodeWhiskerPatch(rom, base + W_PATCHES + (kit * 10 + r) * W_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
