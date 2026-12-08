/**
 * Halcyon's kits and role recipes, as data (design/23 §"Halcyon starting patches", §"Kit recipes").
 * `installHalcyon` writes them into a ROM image: patches at PATCH_A/PATCH_B, recipes as Tick
 * Program bytes in the chip half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (by ear-reasoning; every number is a starting value for checkpoint H1):
 *  - Every role carries identity above 200 Hz: the kick has a click (op 3/4 transient + noise tick),
 *    a 220 → 55 Hz sweep and drive harmonics; bass uses drive and a slap index burst.
 *  - "The whole in every piece": op 1 is always a carrier; drop order is op 4, 3, 2; each patch's
 *    `thinFb` gives the lone carrier harshness, so Thin voices keep their role's shape.
 *  - Gritty-but-pleasant (D11): modulators decay faster than carriers, so bright attacks relax
 *    into rounder tails; pads have no feedback; hats are short; nothing sustains bright.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import { H_HEADER, H_ROLEMAP, H_TIMBRE, H_PATCHES, PATCH_BYTES, HH, TIMBRE_BYTES, BITS_RANGE, encodePatch, type PatchDesc, type OpDesc } from './layout';

const op = (ratio: number, level: number, a: number, d: number, s: number, r: number, loop = 0): OpDesc => ({ ratio, level, a, d, s, r, loop });

/** Default kit, "Model 23". Index = Role. */
export const KIT_DEFAULT: PatchDesc[] = [
  // Kick — series 1, 0.5, 2, 1; low feedback; sweep plus click. Keeper (3 ops) drops op 4.
  {
    alg: 0, fb: 0.22, thinFb: 0.5, harshSens: 0.85, velBright: 0.45,
    noiseMode: 2, noiseCut: 2600, noiseQ: 0.7, strikeDecay: 0.4, trim: 1.0, drive: 2.4,
    lfoCents: 0, track: 1, fixedHz: 55, noiseTrim: 0.55, pitchSmoothMs: 9,
    ops: [op(1, 1.0, 0, 1.4, 0, 0.2), op(0.5, 0.36, 0, 0.11, 0.1, 0.1), op(2, 0.34, 0, 0.035, 0, 0.05), op(1, 0.4, 0, 0.016, 0, 0.05)],
  },
  // Snare — parallel plus noise; 1, 1.4, 2, 3.5; medium feedback; tone flips into noise.
  {
    alg: 3, fb: 0.4, thinFb: 0.55, harshSens: 0.5, velBright: 0.35,
    noiseMode: 2, noiseCut: 1300, noiseQ: 0.6, strikeDecay: 0.3, trim: 0.72, drive: 1.5,
    lfoCents: 0, track: 1, fixedHz: 190, noiseTrim: 1.0, pitchSmoothMs: 3,
    ops: [op(1, 0.75, 0, 0.38, 0, 0.1), op(1.4, 0.5, 0, 0.26, 0, 0.1), op(2, 0.4, 0, 0.16, 0, 0.1), op(3.5, 0.28, 0, 0.08, 0, 0.05)],
  },
  // Hat — one high-feedback operator at ratio 7, plus noise. Extra ops add a metallic cluster.
  {
    alg: 0, fb: 0.8, thinFb: 0.85, harshSens: 0.4, velBright: 0.3,
    noiseMode: 2, noiseCut: 7200, noiseQ: 0.75, strikeDecay: 0.1, trim: 0.36, drive: 1.0,
    lfoCents: 0, track: 0.2, fixedHz: 520, noiseTrim: 0.9, pitchSmoothMs: 1,
    ops: [op(7, 0.45, 0, 0.07, 0, 0.03), op(10.3, 0.3, 0, 0.05, 0, 0.03), op(13.7, 0.22, 0, 0.04, 0, 0.03), op(4.1, 0.28, 0, 0.04, 0, 0.03)],
  },
  // Tom — a shorter, higher kick.
  {
    alg: 0, fb: 0.2, thinFb: 0.45, harshSens: 0.8, velBright: 0.4,
    noiseMode: 2, noiseCut: 2000, noiseQ: 0.7, strikeDecay: 0.4, trim: 0.75, drive: 1.8,
    lfoCents: 0, track: 1, fixedHz: 130, noiseTrim: 0.4, pitchSmoothMs: 6,
    ops: [op(1, 0.95, 0, 0.9, 0, 0.15), op(0.5, 0.3, 0, 0.12, 0.08, 0.1), op(2, 0.3, 0, 0.04, 0, 0.05), op(1, 0.32, 0, 0.02, 0, 0.05)],
  },
  // Clang — independent ratios 1, 1.41, 2.76, 5.4, paired; high feedback; metallic.
  {
    alg: 2, fb: 0.62, thinFb: 0.6, harshSens: 0.6, velBright: 0.4,
    noiseMode: 1, noiseCut: 4200, noiseQ: 1.6, strikeDecay: 0.4, trim: 0.42, drive: 1.3,
    lfoCents: 0, track: 1, fixedHz: 400, noiseTrim: 0.6, pitchSmoothMs: 2,
    ops: [op(1, 0.72, 0, 0.7, 0, 0.2), op(1.41, 0.5, 0, 0.32, 0, 0.15), op(2.76, 0.5, 0, 0.45, 0, 0.2), op(5.4, 0.42, 0, 0.2, 0, 0.1)],
  },
  // Bass — two-into-one 1, 1, 2, 1; low feedback; slap.
  {
    alg: 1, fb: 0.2, thinFb: 0.55, harshSens: 0.7, velBright: 0.3,
    noiseMode: 3, noiseCut: 1400, noiseQ: 0.7, strikeDecay: 1.2, trim: 0.5, drive: 1.7,
    lfoCents: 0, track: 1, fixedHz: 55, noiseTrim: 0.4, pitchSmoothMs: 4,
    ops: [op(1, 0.9, 0, 3.5, 0.8, 0.15), op(1, 0.46, 0, 0.3, 0.24, 0.15), op(2, 0.28, 0, 0.13, 0.08, 0.1), op(1, 0.28, 0, 0.08, 0.06, 0.1)],
  },
  // Lead — series 1, 2, 3, 1; medium feedback; brass (modulator swells in).
  {
    alg: 0, fb: 0.42, thinFb: 0.55, harshSens: 0.75, velBright: 0.25,
    noiseMode: 1, noiseCut: 2500, noiseQ: 1, strikeDecay: 3, trim: 0.4, drive: 1.2,
    lfoCents: 0, track: 1, fixedHz: 440, noiseTrim: 0.3, pitchSmoothMs: 8,
    ops: [op(1, 0.75, 1, 5, 0.9, 0.2), op(2, 0.36, 5, 1.2, 0.55, 0.2), op(3, 0.22, 3, 0.6, 0.35, 0.2, 2), op(1, 0.22, 2, 1.5, 0.45, 0.2)],
  },
  // Pad — paired 1, 1.01, 2, 2.01; no feedback; detuned warmth.
  {
    alg: 2, fb: 0, thinFb: 0.18, harshSens: 0.4, velBright: 0.1,
    noiseMode: 0, noiseCut: 1200, noiseQ: 0.7, strikeDecay: 6, trim: 0.34, drive: 1.0,
    lfoCents: 7, track: 1, fixedHz: 220, noiseTrim: 0.2, pitchSmoothMs: 15,
    ops: [op(1, 0.6, 20, 9, 0.9, 0.6), op(1.0078, 0.27, 30, 7, 0.8, 0.6), op(2, 0.36, 30, 9, 0.9, 0.6), op(2.0078, 0.2, 40, 7, 0.8, 0.6)],
  },
  // Pluck — paired 1, 2, 1, 4; low feedback; quick bright decay (op 2 shivers on a looping envelope).
  {
    alg: 2, fb: 0.2, thinFb: 0.4, harshSens: 0.55, velBright: 0.45,
    noiseMode: 1, noiseCut: 3000, noiseQ: 1, strikeDecay: 1.6, trim: 0.5, drive: 1.3,
    lfoCents: 0, track: 1, fixedHz: 330, noiseTrim: 0.3, pitchSmoothMs: 2,
    ops: [op(1, 0.78, 0, 1.3, 0, 0.15), op(2, 0.44, 0, 0.2, 0.05, 0.1, 0), op(1.0156, 0.35, 0, 0.9, 0, 0.15), op(4, 0.3, 0, 0.08, 0.15, 0.1, 2)],
  },
  // Bell — paired 1, 3.5, 1, 7; no feedback; glass.
  {
    alg: 2, fb: 0, thinFb: 0.14, harshSens: 0.45, velBright: 0.5,
    noiseMode: 1, noiseCut: 5000, noiseQ: 2, strikeDecay: 0.6, trim: 0.5, drive: 1.0,
    lfoCents: 2, track: 1, fixedHz: 660, noiseTrim: 0.2, pitchSmoothMs: 2,
    ops: [op(1, 0.7, 0, 2.4, 0, 0.4), op(3.5, 0.32, 0, 0.55, 0, 0.2), op(1.0078, 0.4, 0, 1.7, 0, 0.4), op(7, 0.2, 0, 0.25, 0, 0.1)],
  },
];

type Tweak = (p: PatchDesc, role: number) => PatchDesc;
const clone = (p: PatchDesc): PatchDesc => ({ ...p, ops: p.ops.map((o) => ({ ...o })) as PatchDesc['ops'] });
const modScale = (p: PatchDesc, k: number): PatchDesc => {
  const q = clone(p);
  for (let i = 1; i < 4; i++) q.ops[i].level = Math.min(1, q.ops[i].level * k);
  return q;
};

/** "Glasshouse": brighter and glassier; longer bells, crisper hats, a clickier kick. */
const glass: Tweak = (p, role) => {
  let q = modScale(p, 1.15);
  q.drive = 1 + (q.drive - 1) * 0.7;
  if (role === Role.Bell || role === Role.Pluck) for (const o of q.ops) o.d *= 1.35;
  if (role === Role.Hat) q.noiseCut = 8800;
  if (role === Role.Kick) q.ops[3].level = Math.min(1, q.ops[3].level * 1.25);
  if (role === Role.Pad) q.ops[3].ratio = 3.0156;
  if (role === Role.Bass) q = { ...q, alg: 4 };
  return q;
};

/** "Furnace": darker and heavier; more drive and feedback, longer kick, growling bass. */
const furnace: Tweak = (p, role) => {
  const q = modScale(p, 0.9);
  q.drive = Math.min(6, q.drive * 1.35);
  q.fb = Math.min(1, q.fb * 1.4 + 0.05);
  q.thinFb = Math.min(1, q.thinFb * 1.2);
  if (role === Role.Kick) q.ops[0].d = 2.2;
  if (role === Role.Snare) q.noiseCut = 900;
  if (role === Role.Hat) q.noiseCut = 5600;
  if (role === Role.Bass) q.ops[1].s = 0.45;
  if (role === Role.Lead) q.ops[1].ratio = 1;
  return q;
};

export const KITS_DATA: PatchDesc[][] = [KIT_DEFAULT, KIT_DEFAULT.map(glass), KIT_DEFAULT.map(furnace)];
export const KIT_NAMES = ['Model 23', 'Glasshouse', 'Furnace'] as const;

// ───────────── Role recipes (Tick Programs, at 60 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  /** Instruction index where a held voice re-enters after a borrowed recipe (−1 = none). */
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // PITCH +24, SLIDE −16 for 6 ticks (−4 st/tick), HARSH high 1 tick then low, LEVEL full, FADE over ~10 ticks.
  code: [
    ['PITCH', 24], ['SLIDE', -16], ['LEVEL', 255], ['HARSH', 235], ['NOISE', 80], ['WAIT', 0],
    ['HARSH', 40], ['NOISE', 0], ['WAIT', 4],
    ['SLIDE', 0], ['WAIT', 0],
    ['FADE', -24], ['WAIT', 11], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // Timbre flip: tone for 2 ticks, NOISE full, then FADE down over ~12 ticks.
  code: [
    ['PITCH', 4], ['SLIDE', -4], ['LEVEL', 255], ['HARSH', 170], ['NOISE', 140], ['WAIT', 1],
    ['TIMBRE', 3], ['SLIDE', 0], ['NOISE', 255], ['FADE', -28], ['WAIT', 3],
    ['FADE', -12], ['WAIT', 12], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // NOISE high-pitched, full for 1 tick, FADE down over 3 ticks.
  code: [['LEVEL', 255], ['NOISE', 255], ['HARSH', 200], ['WAIT', 0], ['FADE', -85], ['WAIT', 3], ['END', 0]],
};
RECIPES[Role.Tom] = {
  // The kick with PITCH +12 and a slower SLIDE.
  code: [
    ['PITCH', 12], ['SLIDE', -6], ['LEVEL', 255], ['HARSH', 200], ['NOISE', 40], ['WAIT', 0],
    ['HARSH', 60], ['NOISE', 0], ['WAIT', 7],
    ['SLIDE', 0], ['FADE', -16], ['WAIT', 16], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  // Inharmonic timbre, HARSH high, FADE over 16 ticks.
  code: [['TIMBRE', 2], ['LEVEL', 255], ['HARSH', 255], ['NOISE', 90], ['WAIT', 0], ['NOISE', 0], ['HARSH', 150], ['FADE', -16], ['WAIT', 16], ['END', 0]],
};
RECIPES[Role.Bass] = {
  // Slap: HARSH high for 2 ticks, then medium. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['HARSH', 110], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // LEVEL holds until Release. Delayed vibrato (±¼ semitone, ~6 Hz) using SLIDE and JUMP.
  code: [
    ['LEVEL', 255], ['HARSH', 140], ['WAIT', 29],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['JUMP', -9],
  ],
  release: [['SLIDE', 0], ['FADE', -20], ['WAIT', 14], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow LEVEL rise, low HARSH, holds until Release.
  code: [['LEVEL', 50], ['HARSH', 30], ['FADE', 6], ['WAIT', 40], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 4,
  release: [['FADE', -5], ['WAIT', 60], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  // Fast attack, FADE over ~20 ticks.
  code: [['LEVEL', 255], ['HARSH', 170], ['WAIT', 0], ['HARSH', 70], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // Clean timbre, FADE over ~40 ticks (elasticity lengthens via decayMul).
  code: [['LEVEL', 255], ['HARSH', 90], ['FADE', -12], ['WAIT', 9], ['FADE', -4], ['WAIT', 36], ['END', 0]],
};

/** Timbre table: [tone mix, patch select (0 = own, k = role k−1), inharmonic warp, reserved]. */
export const TIMBRE_TABLE: [number, number, number, number][] = [
  [255, 0, 0, 0], // 0 own patch
  [0, 0, 0, 0], // 1 noise only (timbre flip)
  [255, 0, 170, 0], // 2 metallic: independent operator tuning
  [100, 0, 0, 0], // 3 tone at 39% (a softer flip: keeps the snare's body)
  [255, 1, 0, 0], // 4..13 another role's patch
  [255, 2, 0, 0],
  [255, 3, 0, 0],
  [255, 4, 0, 0],
  [255, 5, 0, 0],
  [255, 6, 0, 0],
  [255, 7, 0, 0],
  [255, 8, 0, 0],
  [255, 9, 0, 0],
  [255, 10, 0, 0],
  [255, 10, 120, 0], // 14 warped bell
  [128, 3, 60, 0], // 15 half hat
];

/** Write Halcyon's header, tables, kits and recipes into a ROM image. */
export function installHalcyon(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + H_HEADER;
  rom[h + HH.magic] = 0x48; // 'H'
  rom[h + HH.version] = 1;
  rom[h + HH.kit] = 0;
  rom[h + HH.tickMode] = 0;
  rom[h + HH.oneShotHold] = 40;
  rom[h + HH.echoLevel] = encUnit(0.25);
  rom[h + HH.lfoRate] = encExp(5.2, 0.5, 12);
  rom[h + HH.ladder] = encRange(0.5, 0, 1.5);
  rom[h + HH.bitsClean] = encRange(12, BITS_RANGE[0], BITS_RANGE[1]);
  rom[h + HH.bitsMid] = encRange(9, BITS_RANGE[0], BITS_RANGE[1]);
  rom[h + HH.bitsCrushed] = encRange(4.5, BITS_RANGE[0], BITS_RANGE[1]);
  rom[h + HH.lofiClean] = encExp(15000, 2000, 20000);
  rom[h + HH.lofiCrushed] = encExp(3200, 1000, 20000);
  rom[h + HH.srReduce] = encRange(6, 1, 12);
  rom[h + HH.hardPanAt] = encUnit(0.62);
  rom[h + HH.trim] = encRange(1, 0, 2);
  rom[h + HH.coupleWarp] = encUnit(0.6);
  rom[h + HH.stressLevel] = encUnit(0.18);
  for (let r = 0; r < 10; r++) rom[base + H_ROLEMAP + r] = r;
  for (let t = 0; t < TIMBRE_TABLE.length; t++) for (let k = 0; k < TIMBRE_BYTES; k++) rom[base + H_TIMBRE + t * TIMBRE_BYTES + k] = TIMBRE_TABLE[t][k];
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodePatch(rom, base + H_PATCHES + (kit * 10 + r) * PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
