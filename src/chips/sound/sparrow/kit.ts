/**
 * Sparrow's kits and role recipes, as data (design/16 §Sparrow, §Role recipes; 23 §Kit recipes).
 * `installSparrow` writes them into a ROM image: tables and patches in the chip's patch half, recipes
 * as Tick Program bytes in the half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (ear-reasoning; every number is a starting value for checkpoints H1/H8):
 *  - Recipes per 16's table: kick = falling pulse sweep (with a one-tick click three octaves up),
 *    snare = short noise after a tone blip, hat = short noise mode, bass = 25 % pulse (long/short
 *    noise in "Rumble"), lead = 50 % pulse with an octave arpeggio flick.
 *  - Recognisable at Thin (1 cell: a fixed square, semitone pitch steps, on/off): every recipe's
 *    identity is in its pitch contour and its length, not in its duty or volume steps, so it survives
 *    losing them. Noise roles keep the shared Noise channel whatever their own tier.
 *  - Cheerful: duty warbles and octave arpeggios, nothing out of key (arpeggios move by octaves only
 *    on pitched roles), volume-step tremolo on pads.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  S_HEADER, S_ROLEMAP, S_DUTY, S_INTERVALS, S_ARPS, S_TIMBRE, S_PATCHES, S_PATCH_BYTES, S_TIMBRE_BYTES, S_ARP_STEPS,
  SHH, DUTY_DEFAULT, INTERVALS_DEFAULT, ARPS_DEFAULT, TIMBRE_DEFAULT, encodeSparrowPatch, type SparrowPatch,
} from './layout';

const P = (o: Partial<SparrowPatch> & Pick<SparrowPatch, 'dutyLo' | 'dutyHi'>): SparrowPatch => ({
  dutyAt: 0.6, noise: 0, noiseHz: 9000, noiseTrack: 0, strikeDecay: 0.6, trim: 0.8, noiseTrim: 1, sweep: 0,
  vibCents: 0, octave: 0, stackCents: 0, track: 1, fixedHz: 220, sweepTicks: 0, noiseBed: 0, ...o,
});

/** Default kit, "Playground". Index = Role. Duty indices: 0 = 12.5 %, 1 = 25 %, 2 = 50 %, 3 = 75 %. */
export const KIT_DEFAULT: SparrowPatch[] = [
  // Kick: 25 % bite on the click, then a round 50 % square sweeping down.
  P({ dutyLo: 2, dutyHi: 1, dutyAt: 0.6, strikeDecay: 0.4, trim: 1.05, fixedHz: 55 }),
  // Snare: a 25 % tone blip, then long-mode hiss.
  P({ dutyLo: 1, dutyHi: 0, dutyAt: 0.7, noise: 1, noiseHz: 11000, noiseTrack: 0.15, fixedHz: 190, trim: 0.75, noiseTrim: 0.95 }),
  // Hat: short (metallic) noise, clocked high, following height a little.
  P({ dutyLo: 0, dutyHi: 0, noise: 2, noiseHz: 26000, noiseTrack: 0.25, fixedHz: 5000, trim: 0.5, noiseTrim: 0.5 }),
  // Tom: a shorter, higher kick.
  P({ dutyLo: 2, dutyHi: 1, dutyAt: 0.6, strikeDecay: 0.4, trim: 0.85, fixedHz: 110 }),
  // Clang: 12.5 % ↔ 75 % warble over short noise.
  P({ dutyLo: 0, dutyHi: 3, dutyAt: 0.5, noise: 2, noiseHz: 7000, noiseTrack: 0.7, fixedHz: 600, trim: 0.45, noiseTrim: 0.45 }),
  // Bass: 25 % pulse, a 12.5 % bite on the attack.
  P({ dutyLo: 1, dutyHi: 0, dutyAt: 0.7, strikeDecay: 1.2, trim: 0.62, stackCents: 8, fixedHz: 55 }),
  // Lead: 50 % pulse, 25 % when pushed; octave flick from the recipe.
  P({ dutyLo: 2, dutyHi: 1, dutyAt: 0.75, strikeDecay: 3, trim: 0.42, vibCents: 6, stackCents: 10 }),
  // Pad: 50 % ↔ 75 %, slow LFO, stacked wide when fused.
  P({ dutyLo: 2, dutyHi: 3, dutyAt: 0.55, strikeDecay: 6, trim: 0.34, vibCents: 9, stackCents: 14 }),
  // Pluck: 12.5 % snap relaxing to 25 %.
  P({ dutyLo: 1, dutyHi: 0, dutyAt: 0.5, strikeDecay: 1.6, trim: 0.5 }),
  // Bell: thin 12.5 % with the recipe's sparkle arpeggio.
  P({ dutyLo: 0, dutyHi: 0, strikeDecay: 0.6, trim: 0.48, vibCents: 3, stackCents: 6 }),
];

type Tweak = (p: SparrowPatch, role: number) => SparrowPatch;

/** "Arcade": brighter and busier: narrower duties, crisper hats, a kick that keeps falling. */
const arcade: Tweak = (p, role) => {
  const q = { ...p, dutyLo: Math.max(0, p.dutyLo - (p.dutyLo === 2 ? 1 : 0)), trim: p.trim * 0.95 };
  if (role === Role.Kick) Object.assign(q, { dutyLo: 2, sweep: -0.75, sweepTicks: 10 });
  if (role === Role.Hat) Object.assign(q, { noise: 1, noiseHz: 40000, noiseTrim: 0.42 });
  if (role === Role.Snare) Object.assign(q, { noiseHz: 16000 });
  if (role === Role.Lead) Object.assign(q, { vibCents: 12 });
  if (role === Role.Bell) Object.assign(q, { octave: 1, trim: 0.4 });
  if (role === Role.Pluck) Object.assign(q, { dutyLo: 0, dutyHi: 0 });
  return q;
};

/** "Rumble": darker and heavier: noise-pitched bass (16's signature trick), rounder duties, a growl. */
const rumble: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { dutyHi: 2, strikeDecay: 0.7, trim: 1.1 });
  if (role === Role.Snare) Object.assign(q, { noiseHz: 5200, dutyLo: 2 });
  if (role === Role.Hat) Object.assign(q, { noise: 1, noiseHz: 15000, noiseTrim: 0.45 });
  // Short-mode noise (127-step register) clocked at 127 × the note: a pitched, buzzy bass under a quiet 50 % square.
  if (role === Role.Bass) Object.assign(q, { dutyLo: 2, dutyHi: 1, noise: 2, noiseHz: 55 * 127, noiseTrack: 1, noiseBed: 0.75, noiseTrim: 0.55, trim: 0.5 });
  if (role === Role.Lead) Object.assign(q, { dutyLo: 3, dutyHi: 2 });
  if (role === Role.Pad) Object.assign(q, { dutyLo: 2, dutyHi: 2, octave: -1 });
  if (role === Role.Tom) Object.assign(q, { fixedHz: 90 });
  return q;
};

export const KITS_DATA: SparrowPatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(arcade), KIT_DEFAULT.map(rumble)];
export const KIT_NAMES = ['Playground', 'Arcade', 'Rumble'] as const;

// ───────────── Role recipes (Tick Programs, at 60 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

/** Duty warble: alternate HARSH high/low each tick, `n` times. */
const warble = (n: number): Asm[] => {
  const out: Asm[] = [];
  for (let i = 0; i < n; i++) out.push(['HARSH', 0], ['WAIT', 0], ['HARSH', 255], ['WAIT', 0]);
  return out;
};

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // Click: one tick three octaves up at 25 %, then +24 falling 4 st/tick to the note at 50 %, FADE.
  code: [
    ['PITCH', 36], ['LEVEL', 255], ['HARSH', 255], ['WAIT', 0],
    ['PITCH', 24], ['SLIDE', -16], ['HARSH', 100], ['WAIT', 5],
    ['SLIDE', 0], ['PITCH', 0], ['FADE', -24], ['WAIT', 10], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // Tone blip for 2 ticks a fifth up, then the hiss alone (TIMBRE 1), fading.
  code: [
    ['PITCH', 7], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 1],
    ['TIMBRE', 1], ['PITCH', 0], ['NOISE', 255], ['FADE', -30], ['WAIT', 2],
    ['FADE', -14], ['WAIT', 12], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // Noise only, full for one tick, gone in three.
  code: [['TIMBRE', 1], ['LEVEL', 255], ['NOISE', 255], ['HARSH', 200], ['WAIT', 0], ['FADE', -85], ['WAIT', 3], ['END', 0]],
};
RECIPES[Role.Tom] = {
  code: [
    ['PITCH', 12], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 0],
    ['SLIDE', -6], ['HARSH', 90], ['WAIT', 7],
    ['SLIDE', 0], ['FADE', -16], ['WAIT', 16], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  // Metallic timbre (short noise), duty warble every tick while it fades.
  code: [['TIMBRE', 2], ['LEVEL', 255], ['HARSH', 255], ['NOISE', 120], ['FADE', -16], ['WAIT', 0], ...warble(7), ['END', 0]],
};
RECIPES[Role.Bass] = {
  // 12.5 % bite for 2 ticks, then 25 %. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['HARSH', 60], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // Octave flick (TIMBRE 4) for 4 ticks, then steady 50 % with a delayed stepped vibrato.
  code: [
    ['LEVEL', 255], ['HARSH', 150], ['TIMBRE', 4], ['WAIT', 3],
    ['TIMBRE', 0], ['HARSH', 100], ['WAIT', 25],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['JUMP', -9],
  ],
  hold: 4,
  release: [['SLIDE', 0], ['FADE', -20], ['WAIT', 14], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow rise, then a volume-step tremolo (16's signature trick), held until Release.
  code: [
    ['LEVEL', 60], ['HARSH', 30], ['FADE', 5], ['WAIT', 38], ['FADE', 0], ['LEVEL', 255],
    ['WAIT', 4], ['LEVEL', 215], ['WAIT', 4], ['LEVEL', 255], ['JUMP', -5],
  ],
  hold: 4,
  release: [['FADE', -5], ['WAIT', 55], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['HARSH', 60], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // Sparkle arpeggio (0 12 24 12) for 8 ticks, then the plain tone ringing out.
  code: [['TIMBRE', 5], ['LEVEL', 255], ['HARSH', 90], ['FADE', -12], ['WAIT', 7], ['TIMBRE', 0], ['WAIT', 1], ['FADE', -4], ['WAIT', 36], ['END', 0]],
};

/** Write Sparrow's header, tables, kits and recipes into a ROM image. */
export function installSparrow(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + S_HEADER;
  rom[h + SHH.magic] = 0x53; // 'S'
  rom[h + SHH.version] = 1;
  rom[h + SHH.kit] = 0;
  rom[h + SHH.tickMode] = 0;
  rom[h + SHH.oneShotHold] = 40;
  rom[h + SHH.echoLevel] = encUnit(0.4);
  rom[h + SHH.echoDelay] = 0;
  rom[h + SHH.arpRate] = 0; // 1 tick per step: the classic 60 Hz arpeggio
  rom[h + SHH.volClean] = encRange(16, 2, 16); // 16 levels: the 4-bit volume register
  rom[h + SHH.volCrushed] = encRange(2, 2, 16);
  rom[h + SHH.driftCents] = encRange(45, 0, 120);
  rom[h + SHH.driftHz] = encExp(0.7, 0.05, 4);
  rom[h + SHH.trim] = encRange(1, 0, 2);
  rom[h + SHH.bitsClean] = encRange(14, 4, 16);
  rom[h + SHH.bitsCrushed] = encRange(6, 4, 16);
  rom[h + SHH.dcHz] = encExp(18, 5, 200);
  rom[h + SHH.lfoRate] = encExp(5.5, 0.5, 12);
  rom[h + SHH.stressLevel] = encUnit(0.2);
  rom[h + SHH.stackCells] = 2;
  rom[h + SHH.noiseLinger] = encRange(2, 0, 8);
  rom[h + SHH.swapDepth] = encUnit(0.15);
  rom[h + SHH.blipLevel] = encUnit(0.6);
  for (let r = 0; r < 10; r++) rom[base + S_ROLEMAP + r] = r;
  for (let i = 0; i < 4; i++) rom[base + S_DUTY + i] = DUTY_DEFAULT[i];
  for (let i = 0; i < 8; i++) rom[base + S_INTERVALS + i] = INTERVALS_DEFAULT[i];
  for (let a = 0; a < ARPS_DEFAULT.length; a++) for (let s = 0; s < S_ARP_STEPS; s++) rom[base + S_ARPS + a * S_ARP_STEPS + s] = ARPS_DEFAULT[a][s];
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < S_TIMBRE_BYTES; k++) rom[base + S_TIMBRE + t * S_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodeSparrowPatch(rom, base + S_PATCHES + (kit * 10 + r) * S_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
