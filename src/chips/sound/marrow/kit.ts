/**
 * Marrow's kits and role recipes, as data (design/16 §Marrow, §Role recipes; 23 §Kit recipes).
 * `installMarrow` writes them into a ROM image: tables and patches in the chip's patch half, recipes
 * as Tick Program bytes in the half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (reasoning, not listening; every number is a starting value for the owner's checkpoints):
 *  - Recipes per 16's table: kick = filter ping with falling pitch, snare = noise into an open band-pass,
 *    hat = high-passed noise, bass = saw into a resonant low-pass, lead = detuned pulse.
 *  - All of them pull on one filter. `grip` sets how hard: the kick pulls hardest, so every kick lurches
 *    what's sounding under it; a hat barely pulls at all, and just takes the high output of wherever the
 *    filter happens to be.
 *  - The kick also goes straight out (`direct`): its body must survive any fight, and any Corruption.
 *  - Recognisable at Thin (1 unit: a plain square past the filter): pitch contour and length carry each role.
 *    Noise roles jump pitch every tick there, the cheerful fake.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  M_HEADER, M_ROLEMAP, M_WAVES, M_TIMBRE, M_PATCHES, M_PATCH_BYTES, M_TIMBRE_BYTES,
  MHH, WAVES_DEFAULT, TIMBRE_DEFAULT, WI, encodeMarrowPatch, type MarrowPatch,
} from './layout';

const LOW = 1;
const BAND = 2;
const HIGH = 3;

const P = (o: Partial<MarrowPatch> & Pick<MarrowPatch, 'wave' | 'route' | 'cut'>): MarrowPatch => ({
  waveHi: o.wave, waveAt: 0.7, pw: 0.5, pwm: 0, direct: 0, res: 0.2, env: 0, envDecay: 0.2, keytrack: 0, harshCut: 0, grip: 1, ping: 0,
  strikeDecay: 0.6, trim: 0.8, octave: 0, detune: 0, stackCents: 12, vibCents: 0, noiseHz: 30000, noiseTrack: 0, track: 1, fixedHz: 220, sweep: 0, sweepTicks: 0, ...o,
});

/** Default kit, "Liquid". Index = Role. */
export const KIT_DEFAULT: MarrowPatch[] = [
  // Kick: a triangle body straight out, and the filter pinged at the note, following it down.
  P({ wave: WI.tri, route: LOW, direct: 0.65, cut: 220, keytrack: 1, res: 0.8, grip: 3, ping: 0.85, strikeDecay: 0.4, trim: 1.05, fixedHz: 55 }),
  // Snare: a pulse blip, then noise into an open band-pass.
  P({ wave: WI.pulse, route: BAND, direct: 0.25, cut: 1900, res: 0.3, grip: 0.8, env: 0.8, envDecay: 0.1, noiseHz: 26000, trim: 0.95, fixedHz: 190 }),
  // Hat: noise through the high output, wherever the filter is.
  P({ wave: WI.noise, route: HIGH, direct: 0.15, cut: 7500, grip: 0.08, noiseHz: 44000, trim: 0.55, fixedHz: 5000 }),
  // Tom: a shorter, higher kick.
  P({ wave: WI.tri, route: LOW, direct: 0.55, cut: 220, keytrack: 1, res: 0.72, grip: 1.6, ping: 0.6, strikeDecay: 0.4, trim: 0.95, fixedHz: 110 }),
  // Clang: an odd wave combination, ringing in the band.
  P({ wave: WI.sawPulse, waveHi: WI.triPulse, waveAt: 0.5, route: BAND, direct: 0.1, cut: 1400, keytrack: 0.4, res: 0.68, grip: 0.5, pw: 0.3, trim: 0.75, fixedHz: 600 }),
  // Bass: a saw into a resonant low-pass, thrown open by each strike.
  P({ wave: WI.saw, waveHi: WI.saw, route: LOW, cut: 260, keytrack: 0.6, res: 0.7, env: 2.6, envDecay: 0.18, harshCut: 2.2, grip: 1.5, strikeDecay: 1.2, trim: 1.05, stackCents: 8, fixedHz: 55 }),
  // Lead: a detuned pulse.
  P({ wave: WI.pulse, waveHi: WI.sawPulse, waveAt: 0.85, route: LOW, cut: 2400, keytrack: 0.5, res: 0.35, harshCut: 1.8, grip: 0.9, pw: 0.38, pwm: 0.1, detune: 9, strikeDecay: 3, trim: 0.62, vibCents: 6, stackCents: 14 }),
  // Pad: a slow saw, low in the filter, following whoever is pulling.
  P({ wave: WI.saw, waveHi: WI.saw, route: LOW, cut: 1000, keytrack: 0.3, res: 0.22, harshCut: 1.4, grip: 0.45, detune: 6, strikeDecay: 6, trim: 0.5, vibCents: 8, stackCents: 18 }),
  // Pluck: a pulse thrown open, falling fast.
  P({ wave: WI.pulse, route: LOW, cut: 500, keytrack: 0.5, res: 0.45, env: 3.2, envDecay: 0.12, grip: 0.6, pw: 0.3, strikeDecay: 1.6, trim: 0.75 }),
  // Bell: a clean triangle, mostly past the filter, with a little ring in the band.
  P({ wave: WI.tri, route: BAND, direct: 0.75, cut: 220, keytrack: 1, res: 0.55, grip: 0.12, ping: 0.15, strikeDecay: 0.6, trim: 0.7, vibCents: 3, stackCents: 6 }),
];

type Tweak = (p: MarrowPatch, role: number) => MarrowPatch;

/** "Squelch": the filter works harder: higher resonance, longer throws, a bass that drags everything with it. */
const squelch: Tweak = (p, role) => {
  const q = { ...p, res: Math.min(0.92, p.res + 0.08) };
  if (role === Role.Kick) Object.assign(q, { res: 0.86, ping: 1, grip: 2.4 });
  if (role === Role.Bass) Object.assign(q, { cut: 170, res: 0.86, env: 4.6, envDecay: 0.15, harshCut: 3.6, grip: 3, trim: 0.95 });
  if (role === Role.Lead) Object.assign(q, { wave: WI.saw, waveHi: WI.sawPulse, res: 0.6, cut: 1300, env: 1.5, envDecay: 0.2, trim: 0.55 });
  if (role === Role.Pad) Object.assign(q, { res: 0.45, cut: 650, harshCut: 2.4 });
  if (role === Role.Pluck) Object.assign(q, { wave: WI.saw, res: 0.7, env: 4.2, envDecay: 0.09, trim: 0.65 });
  if (role === Role.Clang) Object.assign(q, { res: 0.82 });
  return q;
};

/** "Cellar": darker and rounder, more weight straight out, a slow filter underneath. */
const cellar: Tweak = (p, role) => {
  const q = { ...p, cut: p.cut * 0.62 };
  if (role === Role.Kick) Object.assign(q, { cut: 220, direct: 0.8, res: 0.7, ping: 0.6, strikeDecay: 0.7, trim: 1.1 });
  if (role === Role.Snare) Object.assign(q, { noiseHz: 9000, cut: 1100, res: 0.42, trim: 1 });
  if (role === Role.Hat) Object.assign(q, { noiseHz: 18000, cut: 4800, trim: 0.5 });
  if (role === Role.Tom) Object.assign(q, { cut: 220, fixedHz: 85 });
  if (role === Role.Bass) Object.assign(q, { wave: WI.tri, waveHi: WI.saw, waveAt: 0.55, res: 0.5, env: 1.2, envDecay: 0.3, harshCut: 1.6, trim: 1.15 });
  if (role === Role.Lead) Object.assign(q, { wave: WI.tri, waveHi: WI.pulse, waveAt: 0.65, res: 0.25, pwm: 0, detune: 5 });
  if (role === Role.Pad) Object.assign(q, { wave: WI.tri, waveHi: WI.saw, waveAt: 0.8, octave: -1, trim: 0.6 });
  if (role === Role.Bell) Object.assign(q, { res: 0.72, direct: 0.55, ping: 0.3 });
  return q;
};

export const KITS_DATA: MarrowPatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(squelch), KIT_DEFAULT.map(cellar)];
export const KIT_NAMES = ['Liquid', 'Squelch', 'Cellar'] as const;

// ───────────── Role recipes (Tick Programs, at 50 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // +24 falling 4 st/tick to the note; the filter's request follows the pitch, so the ping falls with it.
  code: [
    ['PITCH', 24], ['LEVEL', 255], ['HARSH', 255], ['SLIDE', -16], ['WAIT', 5],
    ['SLIDE', 0], ['PITCH', 0], ['HARSH', 60], ['FADE', -24], ['WAIT', 10], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // Tone blip for 2 ticks a fifth up, then noise into the band, fading.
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
    ['PITCH', 12], ['LEVEL', 255], ['HARSH', 200], ['SLIDE', -6], ['WAIT', 7],
    ['SLIDE', 0], ['HARSH', 60], ['FADE', -16], ['WAIT', 16], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  code: [['LEVEL', 255], ['HARSH', 255], ['FADE', -16], ['WAIT', 3], ['HARSH', 90], ['WAIT', 12], ['END', 0]],
};
RECIPES[Role.Bass] = {
  // A hard bite for 2 ticks, then settling. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['HARSH', 60], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 18], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // Holds until Release, with a delayed vibrato from SLIDE and JUMP.
  code: [
    ['LEVEL', 255], ['HARSH', 100], ['WAIT', 22],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['JUMP', -9],
  ],
  hold: 3,
  release: [['SLIDE', 0], ['FADE', -20], ['WAIT', 13], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow rise, low harshness, held until Release.
  code: [['LEVEL', 60], ['HARSH', 30], ['FADE', 6], ['WAIT', 32], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 4,
  release: [['FADE', -6], ['WAIT', 44], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['HARSH', 60], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  code: [['LEVEL', 255], ['HARSH', 40], ['FADE', -6], ['WAIT', 42], ['END', 0]],
};

/** Write Marrow's header, tables, kits and recipes into a ROM image. */
export function installMarrow(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + M_HEADER;
  rom[h + MHH.magic] = 0x4d; // 'M'
  rom[h + MHH.version] = 1;
  rom[h + MHH.kit] = 0;
  rom[h + MHH.oneShotHold] = 32;
  rom[h + MHH.echoLevel] = encUnit(0.45);
  rom[h + MHH.echoDelay] = 6;
  rom[h + MHH.cutoff] = encRange(0, -4, 4);
  rom[h + MHH.resonance] = encRange(1, 0, 1.5);
  rom[h + MHH.sweep] = encRange(1, 0, 2);
  rom[h + MHH.drift] = encRange(1.6, 0, 3);
  rom[h + MHH.driftHz] = encExp(0.5, 0.05, 4);
  rom[h + MHH.trim] = encRange(1, 0, 2);
  rom[h + MHH.bitsClean] = encRange(14, 4, 16);
  rom[h + MHH.bitsCrushed] = encRange(9, 4, 16);
  rom[h + MHH.dcHz] = encExp(14, 5, 200);
  rom[h + MHH.lfoRate] = encExp(4.5, 0.5, 12);
  rom[h + MHH.stressLevel] = encUnit(0.25);
  rom[h + MHH.stackUnits] = 3;
  rom[h + MHH.ringMin] = encUnit(0.15);
  rom[h + MHH.blipLevel] = encUnit(0.6);
  rom[h + MHH.slew] = encExp(7, 0.5, 200);
  rom[h + MHH.idleCut] = encExp(1200, 20, 16000);
  rom[h + MHH.silicon] = encRange(1, 0, 2);
  rom[h + MHH.selfOsc] = encUnit(0.6);
  rom[h + MHH.choke] = encRange(0.2, 0, 1);
  rom[h + MHH.warmth] = encRange(0.25, 0, 1);
  for (let r = 0; r < 10; r++) rom[base + M_ROLEMAP + r] = r;
  for (let i = 0; i < WAVES_DEFAULT.length; i++) rom[base + M_WAVES + i] = WAVES_DEFAULT[i];
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < M_TIMBRE_BYTES; k++) rom[base + M_TIMBRE + t * M_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodeMarrowPatch(rom, base + M_PATCHES + (kit * 10 + r) * M_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
