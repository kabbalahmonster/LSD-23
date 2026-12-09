/**
 * Psalm's kits and role recipes, as data (design/16 §Psalm, §Role recipes; 23 §Kit recipes).
 * `installPsalm` writes them into a ROM image: tables and patches in the chip's patch half, recipes as Tick Program
 * bytes in the half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (reasoned and measured, not heard: every number is a starting value for checkpoint H15):
 *  - The beatbox: kick = "b" then a low vowel whose first formant is locked to a falling note, so it's a swept
 *    resonator with a plosive on top, and it survives on a single resonator. Snare = "t" then "sh". Hat = "t" then "s".
 *  - Pitched roles sing: their vowel comes from the height ladder, not from the patch.
 *  - Ticks are 25 ms (40 Hz), so recipes are shorter in ticks than Sparrow's, and every step is audible, on purpose.
 *  - Speech is tiring (16's noted risk): voices only mutter when collisions have raised the room's babble, or
 *    all the time in the Tongues kit, which asks for it by name.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  S_HEADER, S_ROLEMAP, S_LADDER, S_ROWS, S_TIMBRE, S_FRAMES, S_PATCHES, S_PATCH_BYTES, S_FRAME_BYTES, S_TIMBRE_BYTES, S_ROW_STEPS,
  PHH, Ph, FRAMES_DEFAULT, LADDER_DEFAULT, ROWS_DEFAULT, TIMBRE_DEFAULT, encodeFrame, encodePsalmPatch, type PsalmPatch,
} from './layout';

const P = (o: Partial<PsalmPatch> & Pick<PsalmPatch, 'ph0' | 'ph1' | 'ph2'>): PsalmPatch => ({
  sing: 0, mutter: 0, fTrack: 0, fixedHz: 220, track: 1, buzzW: 0.3, breath: 0, strikeDecay: 0.6, trim: 1, noiseTrim: 1, vibCents: 0, octave: 0, choirCents: 12, reso: 1, ...o,
});

/** Default kit, "Beatbox". Index = Role. */
export const KIT_DEFAULT: PsalmPatch[] = [
  // Kick: "b", then a low "oo" whose first formant rides the falling note.
  P({ ph0: Ph.OO, ph1: Ph.B, ph2: Ph.OO, fTrack: 1, track: 0.35, fixedHz: 55, buzzW: 0.42, trim: 0.8, noiseTrim: 0.5, strikeDecay: 4 }),
  // Snare: "t", then "sh", a little throat under the first tick.
  P({ ph0: Ph.UH, ph1: Ph.T, ph2: Ph.SH, track: 0.3, fixedHz: 180, trim: 0.8, noiseTrim: 0.9, strikeDecay: 4 }),
  // Hat: "ts".
  P({ ph0: Ph.S, ph1: Ph.T, ph2: Ph.S, trim: 0.5, noiseTrim: 0.7, strikeDecay: 4 }),
  // Tom: "d", then a low "oh".
  P({ ph0: Ph.OH, ph1: Ph.D, ph2: Ph.OH, fTrack: 1, track: 0.6, fixedHz: 110, buzzW: 0.4, trim: 0.7, strikeDecay: 4 }),
  // Clang: "k", then two sharp vowels fighting.
  P({ ph0: Ph.EE, ph1: Ph.K, ph2: Ph.AE, reso: 0.4, buzzW: 0.08, breath: 0.15, trim: 1.1, noiseTrim: 1, strikeDecay: 4 }),
  // Bass: a low "oo", a "b" on the attack (16's table).
  P({ ph0: Ph.OO, ph1: Ph.B, ph2: Ph.OO, fTrack: 0.85, buzzW: 0.3, trim: 0.65, strikeDecay: 1.2 }),
  // Lead: sung vowels. Height picks the vowel.
  P({ ph0: Ph.AH, ph1: Ph.AH, ph2: Ph.AH, sing: 1, mutter: 1, buzzW: 0.18, trim: 1.1, vibCents: 8, strikeDecay: 3 }),
  // Pad: a slow, breathy choir, sung.
  P({ ph0: Ph.OH, ph1: Ph.MM, ph2: Ph.OH, sing: 0.85, mutter: 1, buzzW: 0.3, breath: 0.1, trim: 0.65, vibCents: 10, choirCents: 16, strikeDecay: 6 }),
  // Pluck: a "d", then a dying vowel from the ladder.
  P({ ph0: Ph.IH, ph1: Ph.D, ph2: Ph.IH, sing: 1, mutter: 1, buzzW: 0.14, trim: 0.9, strikeDecay: 1.6 }),
  // Bell: one sharp formant on the note, ringing.
  P({ ph0: Ph.EE, ph1: Ph.K, ph2: Ph.EE, fTrack: 0.9, reso: 0.3, buzzW: 0.1, trim: 1.2, vibCents: 3, strikeDecay: 0.6, noiseTrim: 0.4 }),
];

type Tweak = (p: PsalmPatch, role: number) => PsalmPatch;

/** "Choir": fewer drums in the mouth, more mouth in everything else: softer plosives, open vowels, wide fused voices. */
const choir: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { ph1: Ph.G, ph0: Ph.OH, ph2: Ph.OH, buzzW: 0.46 });
  if (role === Role.Snare) Object.assign(q, { ph1: Ph.K, ph2: Ph.HH, ph0: Ph.AW });
  if (role === Role.Hat) Object.assign(q, { ph0: Ph.F, ph1: Ph.P, ph2: Ph.F, trim: 0.5 });
  if (role === Role.Tom) Object.assign(q, { ph0: Ph.AW, ph1: Ph.G, ph2: Ph.AW });
  if (role === Role.Bass) Object.assign(q, { ph0: Ph.MM, ph1: Ph.MM, ph2: Ph.MM, fTrack: 0.7 });
  if (role === Role.Lead) Object.assign(q, { breath: 0.08, vibCents: 18, sing: 0.8, buzzW: 0.3 });
  if (role === Role.Pad) Object.assign(q, { ph0: Ph.AW, ph2: Ph.AW, sing: 0.5, breath: 0.18, choirCents: 28, reso: 0.7 });
  if (role === Role.Pluck) Object.assign(q, { ph1: Ph.MM, reso: 0.7 });
  if (role === Role.Bell) Object.assign(q, { ph0: Ph.OO, ph2: Ph.OO, ph1: Ph.NN });
  return q;
};

/** "Tongues": it won't stop talking. Lead, pad and pluck mutter all the time, and the drums are harder and drier. */
const tongues: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { ph0: Ph.UH, ph2: Ph.UH, ph1: Ph.P, buzzW: 0.34, trim: 0.8, noiseTrim: 0.8 });
  if (role === Role.Snare) Object.assign(q, { ph1: Ph.P, ph2: Ph.S, reso: 1.4 });
  if (role === Role.Hat) Object.assign(q, { ph0: Ph.SH, ph2: Ph.SH, ph1: Ph.K, trim: 0.45 });
  if (role === Role.Tom) Object.assign(q, { ph0: Ph.UH, ph2: Ph.UH, ph1: Ph.K });
  if (role === Role.Clang) Object.assign(q, { ph0: Ph.ER, ph2: Ph.IH, ph1: Ph.T, reso: 0.3 });
  if (role === Role.Bass) Object.assign(q, { ph0: Ph.ZZ, ph2: Ph.ZZ, ph1: Ph.D, buzzW: 0.2, fTrack: 1 });
  if (role === Role.Lead) Object.assign(q, { mutter: 2, sing: 0.4, trim: 0.85 });
  if (role === Role.Pad) Object.assign(q, { mutter: 2, sing: 0.3, breath: 0.2, trim: 0.55 });
  if (role === Role.Pluck) Object.assign(q, { mutter: 2, sing: 0.5 });
  if (role === Role.Bell) Object.assign(q, { ph0: Ph.ER, ph2: Ph.ER, reso: 0.5 });
  return q;
};

export const KITS_DATA: PsalmPatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(choir), KIT_DEFAULT.map(tongues)];
export const KIT_NAMES = ['Beatbox', 'Choir', 'Tongues'] as const;

// ───────────── Role recipes (Tick Programs, at 40 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // "b" two octaves up for one frame, a fast stepped fall to the note, then the low vowel fades.
  code: [
    ['TIMBRE', 1], ['PITCH', 24], ['LEVEL', 255], ['HARSH', 255], ['WAIT', 0],
    ['TIMBRE', 0], ['PITCH', 14], ['SLIDE', -28], ['HARSH', 90], ['WAIT', 1],
    ['TIMBRE', 2], ['SLIDE', 0], ['PITCH', 0], ['FADE', -26], ['WAIT', 9], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // "t", a frame of open throat for the tone, then "sh", fading.
  code: [
    ['TIMBRE', 1], ['PITCH', 7], ['LEVEL', 255], ['NOISE', 200], ['HARSH', 200], ['WAIT', 0],
    ['TIMBRE', 0], ['PITCH', 0], ['LEVEL', 170], ['WAIT', 0],
    ['TIMBRE', 2], ['LEVEL', 255], ['NOISE', 255], ['FADE', -40], ['WAIT', 5], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // "ts": one frame of "t", two of "s", gone.
  code: [['TIMBRE', 1], ['LEVEL', 255], ['NOISE', 255], ['HARSH', 200], ['WAIT', 0], ['TIMBRE', 0], ['FADE', -110], ['WAIT', 0], ['TIMBRE', 2], ['WAIT', 0], ['END', 0]],
};
RECIPES[Role.Tom] = {
  code: [
    ['TIMBRE', 1], ['PITCH', 12], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 0],
    ['TIMBRE', 0], ['SLIDE', -10], ['HARSH', 90], ['WAIT', 3],
    ['TIMBRE', 2], ['SLIDE', 0], ['FADE', -20], ['WAIT', 11], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  // "k", then two sharp vowels swapping every other frame while it fades: inharmonic, because formants ignore the note.
  code: [
    ['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 255], ['NOISE', 120], ['WAIT', 0], ['NOISE', 0], ['FADE', -22],
    ['TIMBRE', 0], ['WAIT', 1], ['TIMBRE', 2], ['WAIT', 1], ['TIMBRE', 0], ['WAIT', 1], ['TIMBRE', 2], ['WAIT', 1], ['TIMBRE', 0], ['WAIT', 3], ['END', 0],
  ],
};
RECIPES[Role.Bass] = {
  // "b" for 2 frames, then the low "oo". LEVEL holds until Release.
  code: [['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['TIMBRE', 0], ['HARSH', 60], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 4,
  release: [['TIMBRE', 2], ['FADE', -20], ['WAIT', 13], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // A sung vowel: a bright frame or three, then steady, with a delayed stepped vibrato. The ladder does the rest.
  code: [
    ['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 170], ['WAIT', 2],
    ['TIMBRE', 0], ['HARSH', 100], ['WAIT', 16],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 2],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 2],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 2],
    ['JUMP', -9],
  ],
  hold: 4,
  release: [['TIMBRE', 2], ['SLIDE', 0], ['FADE', -28], ['WAIT', 9], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // A slow rise out of a hum, then a slight swell, held until Release.
  code: [
    ['TIMBRE', 1], ['LEVEL', 60], ['HARSH', 30], ['FADE', 8], ['WAIT', 2], ['TIMBRE', 0], ['WAIT', 22], ['FADE', 0], ['LEVEL', 255],
    ['WAIT', 8], ['LEVEL', 225], ['WAIT', 8], ['LEVEL', 255], ['JUMP', -5],
  ],
  hold: 5,
  release: [['TIMBRE', 2], ['FADE', -7], ['WAIT', 36], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['TIMBRE', 0], ['HARSH', 60], ['FADE', -17], ['WAIT', 5], ['TIMBRE', 2], ['WAIT', 8], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // A "k" tap, then a sharp formant ringing out. Elasticity lengthens it.
  code: [['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 90], ['NOISE', 80], ['WAIT', 0], ['TIMBRE', 0], ['NOISE', 0], ['FADE', -7], ['WAIT', 11], ['TIMBRE', 2], ['WAIT', 23], ['END', 0]],
};

/** Write Psalm's header, tables, kits and recipes into a ROM image. */
export function installPsalm(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + S_HEADER;
  rom[h + PHH.magic] = 0x50; // 'P'
  rom[h + PHH.version] = 1;
  rom[h + PHH.kit] = 0;
  rom[h + PHH.frameMode] = 0;
  rom[h + PHH.oneShotHold] = 27;
  rom[h + PHH.echoLevel] = encUnit(0.55);
  rom[h + PHH.echoDelay] = 0;
  rom[h + PHH.rateClean] = encRange(8000, 2000, 12000);
  rom[h + PHH.rateCrushed] = encRange(3000, 2000, 12000);
  rom[h + PHH.mouth] = encRange(1, 0.6, 1.6);
  rom[h + PHH.mumble] = encUnit(0.9);
  rom[h + PHH.mumbleFrame] = Ph.UH;
  rom[h + PHH.trim] = encRange(1, 0, 2);
  rom[h + PHH.bitsClean] = encRange(10, 3, 16);
  rom[h + PHH.bitsCrushed] = encRange(4.5, 3, 16);
  rom[h + PHH.dcHz] = encExp(18, 5, 200);
  rom[h + PHH.lfoRate] = encExp(5, 0.5, 12);
  rom[h + PHH.stressLevel] = encUnit(0.2);
  rom[h + PHH.choirCells] = 3;
  rom[h + PHH.singLo] = encExp(110, 40, 800);
  rom[h + PHH.singOctaves] = encRange(3.5, 0.5, 8);
  rom[h + PHH.swapDepth] = encUnit(0.05);
  rom[h + PHH.blipLevel] = encUnit(0.6);
  rom[h + PHH.babble] = encUnit(0.25);
  rom[h + PHH.babbleHold] = encRange(2.5, 0.3, 8);
  rom[h + PHH.speak] = encRange(1, 0.5, 3);
  rom[h + PHH.rows] = 7;
  for (let r = 0; r < 10; r++) rom[base + S_ROLEMAP + r] = r;
  for (let i = 0; i < LADDER_DEFAULT.length; i++) rom[base + S_LADDER + i] = LADDER_DEFAULT[i];
  // Unused row bytes read as "end of row".
  for (let r = 0; r < ROWS_DEFAULT.length; r++) {
    for (let s = 0; s < S_ROW_STEPS; s++) rom[base + S_ROWS + r * S_ROW_STEPS + s] = ROWS_DEFAULT[r][s] ?? 255;
  }
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < S_TIMBRE_BYTES; k++) rom[base + S_TIMBRE + t * S_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  for (let f = 0; f < FRAMES_DEFAULT.length; f++) encodeFrame(rom, base + S_FRAMES + f * S_FRAME_BYTES, FRAMES_DEFAULT[f]);
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodePsalmPatch(rom, base + S_PATCHES + (kit * 10 + r) * S_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
