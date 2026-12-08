/**
 * The Dice (23 §The Dice). Picks new values from safe ranges; the Governor applies them on the next
 * downbeat and keeps one undo. Scopes: all, scale, kit, laws, chip. Never touches the Leash, safety
 * settings or saved Cartridges. Pure: randomness comes from the passed generator.
 */
import { Edges, Gravity, SOUND_CHIP_KEYS, VIDEO_CHIP_KEYS } from '../core/types';
import type { LawsView, MacrosView } from '../memory/tables';
import { STYLES, type StyleChips } from '../data/styles';
import { resolveChips, type ChipAvailable, chipAvailable as defaultAvail } from '../data/dimensions';
import { styleMusic, type MusicSettings } from './tables';
import { Taboo } from './vocab';

export const DiceScope = { All: 0, Scale: 1, Kit: 2, Laws: 3, Chip: 4, /** Local extension: undo the last roll. */ Undo: 5 } as const;
export type DiceScope = (typeof DiceScope)[keyof typeof DiceScope];

/** Safe ranges (tuned starting values). */
export const DICE = {
  /** Scales the Dice may pick (chromatic excluded: hard to sound good by chance). */
  scales: [0, 1, 2, 3, 4, 5, 6, 7] as readonly number[],
  bpmJitter: 0.05,
  swing: [50, 60] as const,
  gravities: [Gravity.None, Gravity.Down, Gravity.Well, Gravity.Wind] as readonly number[],
  gravityStrength: [0.1, 0.6] as const,
  reflections: [0, 4] as const,
  viscosity: [0, 0.6] as const,
  elasticity: [0.3, 0.9] as const,
  /** Chance of Half or Double time (each). */
  timeChance: 0.1,
  macroJitter: 0.1,
} as const;

export interface DiceRoll {
  scope: DiceScope;
  /** Base Style when rolling all. */
  baseStyleId?: number;
  music?: Partial<MusicSettings>;
  laws?: Partial<LawsView>;
  /** Never contains `leash`. */
  macros?: Partial<Omit<MacrosView, 'leash'>>;
  kit?: number;
  chips?: StyleChips;
}

export interface DiceContext {
  music: MusicSettings;
  kit: number;
  chips: StyleChips;
  avail?: ChipAvailable;
}

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.min(xs.length - 1, Math.floor(rnd() * xs.length))];
const range = (rnd: () => number, [lo, hi]: readonly [number, number]) => lo + (hi - lo) * rnd();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function rollScale(rnd: () => number): Partial<MusicSettings> {
  return { key: Math.floor(rnd() * 12) % 12, scale: pick(rnd, DICE.scales) };
}

function rollLaws(rnd: () => number): Partial<LawsView> {
  const gravity = pick(rnd, DICE.gravities) as Gravity;
  const r = rnd();
  return {
    gravity,
    gravityStrength: gravity === Gravity.None ? 0 : gravity === Gravity.Wind ? 1 : range(rnd, DICE.gravityStrength),
    edges: pick(rnd, [Edges.Reflect, Edges.Wrap, Edges.Absorb]) as Edges,
    reflections: Math.round(range(rnd, DICE.reflections)),
    viscosity: range(rnd, DICE.viscosity),
    elasticity: range(rnd, DICE.elasticity),
    timeMul: r < DICE.timeChance ? 0.5 : r < 2 * DICE.timeChance ? 2 : 1,
  };
}

function rollKit(rnd: () => number, current: number): number {
  return (current + 1 + Math.floor(rnd() * 2)) % 3;
}

function rollChips(rnd: () => number, current: StyleChips, avail: ChipAvailable): StyleChips {
  const sounds = SOUND_CHIP_KEYS.map((_, i) => i).filter((i) => avail('sound', i));
  const videos = VIDEO_CHIP_KEYS.map((_, i) => i).filter((i) => avail('video', i));
  const others = sounds.filter((i) => i !== current.soundA);
  const vOthers = videos.filter((i) => i !== current.video);
  return resolveChips(
    {
      soundA: others.length ? pick(rnd, others) : current.soundA,
      soundB: -1,
      video: vOthers.length ? pick(rnd, vOthers) : current.video,
      splitA: 23,
    },
    avail,
  );
}

export function rollDice(scope: number, rnd: () => number, ctx: DiceContext): DiceRoll {
  const avail = ctx.avail ?? defaultAvail;
  switch (scope) {
    case DiceScope.Scale:
      return { scope: DiceScope.Scale, music: rollScale(rnd) };
    case DiceScope.Kit:
      return { scope: DiceScope.Kit, kit: rollKit(rnd, ctx.kit) };
    case DiceScope.Laws:
      return { scope: DiceScope.Laws, laws: rollLaws(rnd) };
    case DiceScope.Chip:
      return { scope: DiceScope.Chip, chips: rollChips(rnd, ctx.chips, avail) };
    default: {
      // All: a random Dimension's values as the starting point, then jitter inside safe ranges.
      const base = pick(rnd, STYLES);
      const music = styleMusic(base);
      music.bpm = Math.round(music.bpm * (1 + (rnd() * 2 - 1) * DICE.bpmJitter));
      const forbid = (music.taboos >> Taboo.forbidSwing) & 1;
      const require = (music.taboos >> Taboo.requireSwing) & 1;
      if (!forbid && !require) music.swing = Math.round(range(rnd, DICE.swing));
      Object.assign(music, rollScale(rnd));
      const j = () => (rnd() * 2 - 1) * DICE.macroJitter;
      return {
        scope: DiceScope.All,
        baseStyleId: base.id,
        music,
        laws: { ...base.laws, viscosity: clamp01(base.laws.viscosity + j()), elasticity: clamp01(base.laws.elasticity + j()) },
        macros: { crunch: clamp01(base.macros.crunch + j()), heat: clamp01(base.macros.heat + j()), strangeness: base.macros.strangeness },
        kit: Math.floor(rnd() * 3) % 3,
        chips: resolveChips(base.chips, avail),
      };
    }
  }
}
