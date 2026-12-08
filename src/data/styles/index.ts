/**
 * The 23 Styles (14-style-encyclopedia.md "The data"). Values are the encyclopedia's starting values.
 * Epoch type by family per 23 §Epochs. Healing multiplier: Glitch ¼, Ambient 1/10, others 1.
 */
import { Gravity, Edges, SoundChipId as S, VideoChipId as V } from '../../core/types';
import { Epoch, Family, keyIndex, type ScaleName, type TabooName, type VisitorName, VISITOR_NAMES } from '../../governor/vocab';
import type { StyleDef, StyleChips } from './types';

export type { StyleDef, StyleLaws, StyleMacros, StyleChips, DensityLimits } from './types';

type Grav = 'none' | 'wind' | `well ${number}` | `down ${number}`;
type Edge = 'reflect' | 'wrap' | 'absorb';

interface Row {
  slug: string;
  name: string;
  family: Family;
  law: string;
  bpm: number;
  swing: number;
  key: string;
  scale: ScaleName;
  prog: string;
  tide: number;
  pattern: string;
  taboos: TabooName[];
  grav: Grav;
  edges: Edge;
  reflect: number;
  visc: number;
  elast: number;
  heat: number;
  leash: number;
  crunch: number;
  strange: number;
  maxCorr: number;
  visitors: VisitorName[] | 'all';
  chips: StyleChips;
  maxVoices?: number;
}

const one = (soundA: number, video: number): StyleChips => ({ soundA, soundB: -1, video, splitA: 23 });

const ROWS: Row[] = [
  { slug: 'chiptune', name: 'Chiptune', family: Family.Machine, law: 'Too few voices, so every note has to do two jobs.', bpm: 150, swing: 50, key: 'C', scale: 'major', prog: 'I V vi IV', tide: 4, pattern: 'K...S...K...S...', taboos: ['noReverbTails', 'maxVoices'], maxVoices: 4, grav: 'none', edges: 'reflect', reflect: 0, visc: 0.05, elast: 0.9, heat: 0.5, leash: 0.25, crunch: 0.6, strange: 0.1, maxCorr: 3, visitors: ['Surveyor', 'Hive'], chips: one(S.Sparrow, V.Silt) },
  { slug: '16-bit-fm', name: '16-Bit FM', family: Family.Machine, law: 'Metal out of math. Make a tiny chip sound like an entire arcade.', bpm: 132, swing: 54, key: 'E', scale: 'naturalMinor', prog: 'i VI III VII', tide: 4, pattern: 'K..KS...K.K.S...', taboos: [], grav: 'well 0.2', edges: 'reflect', reflect: 2, visc: 0.15, elast: 0.7, heat: 0.55, leash: 0.3, crunch: 0.45, strange: 0.15, maxCorr: 5, visitors: ['Saucer', 'Surveyor', 'Mimic'], chips: { soundA: S.Halcyon, soundB: S.Sparrow, video: V.Prism, splitA: 16 } },
  { slug: 'tracker', name: 'Tracker', family: Family.Machine, law: 'The pattern is the program. Music is data, scrolling downward.', bpm: 125, swing: 50, key: 'A', scale: 'minorPent', prog: 'i i iv i', tide: 8, pattern: 'K.K.S..KK.K.S...', taboos: ['onGridOnly'], grav: 'down 0.3', edges: 'wrap', reflect: 0, visc: 0.05, elast: 0.6, heat: 0.5, leash: 0.15, crunch: 0.7, strange: 0.15, maxCorr: 4, visitors: ['Hive', 'Surveyor'], chips: one(S.Mnemosyne, V.Copper) },
  { slug: 'synthwave', name: 'Synthwave', family: Family.Machine, law: 'Nostalgia for a future that never arrived.', bpm: 100, swing: 50, key: 'A', scale: 'naturalMinor', prog: 'i VI III VII', tide: 8, pattern: 'K...S...K...S...', taboos: ['forbidSwing'], grav: 'well 0.1', edges: 'reflect', reflect: 2, visc: 0.5, elast: 0.4, heat: 0.35, leash: 0.3, crunch: 0.25, strange: 0.1, maxCorr: 2, visitors: ['Saucer'], chips: one(S.Marrow, V.Horizon) },
  { slug: 'house', name: 'House', family: Family.Club, law: 'The kick never stops, and everyone is welcome inside it.', bpm: 124, swing: 56, key: 'A', scale: 'dorian', prog: 'i7 IV7', tide: 8, pattern: 'K...X...K...X...', taboos: ['keepKick'], grav: 'well 0.2', edges: 'reflect', reflect: 1, visc: 0.35, elast: 0.5, heat: 0.5, leash: 0.33, crunch: 0.3, strange: 0.05, maxCorr: 2, visitors: ['Mimic'], chips: one(S.Halcyon, V.Nebula) },
  { slug: 'techno', name: 'Techno', family: Family.Club, law: 'Repetition is the journey. Change one thing, very slowly.', bpm: 132, swing: 50, key: 'F', scale: 'minorPent', prog: 'i', tide: 16, pattern: 'K...K...K...K...', taboos: ['noMelody'], grav: 'well 0.5', edges: 'reflect', reflect: 1, visc: 0.2, elast: 0.5, heat: 0.45, leash: 0.3, crunch: 0.35, strange: 0.1, maxCorr: 3, visitors: ['Hive', 'Surveyor'], chips: one(S.Halcyon, V.Cathode) },
  { slug: 'acid', name: 'Acid', family: Family.Club, law: 'One line and one knob. All of the drama is in the filter.', bpm: 128, swing: 54, key: 'A', scale: 'minorPent', prog: 'i', tide: 0, pattern: 'K...K...K...K...', taboos: ['singleLead', 'noChords'], grav: 'well 0.4', edges: 'reflect', reflect: 0, visc: 0.3, elast: 0.6, heat: 0.6, leash: 0.4, crunch: 0.4, strange: 0.2, maxCorr: 4, visitors: ['Oracle', 'Parasite'], chips: one(S.Marrow, V.Cathode) },
  { slug: 'trance', name: 'Trance', family: Family.Club, law: 'Tension and release. Everything serves the moment after the breakdown.', bpm: 138, swing: 50, key: 'F', scale: 'naturalMinor', prog: 'i VI III VII', tide: 8, pattern: 'K...K...K...K...', taboos: ['forbidSwing'], grav: 'well 0.1', edges: 'reflect', reflect: 3, visc: 0.3, elast: 0.5, heat: 0.6, leash: 0.2, crunch: 0.2, strange: 0.1, maxCorr: 3, visitors: ['Swarm'], chips: one(S.Halcyon, V.Nebula) },
  { slug: 'electro', name: 'Electro', family: Family.Club, law: 'The robot has funk. Machine stiffness and syncopation in one body.', bpm: 120, swing: 52, key: 'D', scale: 'phrygian', prog: 'i bII', tide: 8, pattern: 'K..KS.K...K.S...', taboos: ['noFourOnFloor'], grav: 'none', edges: 'reflect', reflect: 1, visc: 0.1, elast: 0.8, heat: 0.5, leash: 0.3, crunch: 0.4, strange: 0.15, maxCorr: 3, visitors: ['Saucer', 'Surveyor'], chips: one(S.Psalm, V.Cathode) },
  { slug: 'jungle', name: 'Jungle', family: Family.Broken, law: 'The break is the instrument. Chop it, reorder it, ride the bass underneath.', bpm: 170, swing: 50, key: 'G', scale: 'naturalMinor', prog: 'i iv', tide: 8, pattern: 'K.K.S.....K.S...', taboos: ['noFourOnFloor'], grav: 'down 0.6', edges: 'reflect', reflect: 1, visc: 0.1, elast: 0.85, heat: 0.7, leash: 0.4, crunch: 0.6, strange: 0.2, maxCorr: 4, visitors: ['Oracle', 'Swarm'], chips: one(S.Mnemosyne, V.Prism) },
  { slug: 'uk-garage', name: 'UK Garage', family: Family.Broken, law: 'The missing kick. The groove is defined by what has been left out.', bpm: 134, swing: 62, key: 'C', scale: 'dorian', prog: 'i7 v7', tide: 8, pattern: 'K...S.....K.S...', taboos: ['noFourOnFloor', 'requireSwing'], grav: 'down 0.2', edges: 'reflect', reflect: 1, visc: 0.25, elast: 0.6, heat: 0.5, leash: 0.35, crunch: 0.35, strange: 0.1, maxCorr: 2, visitors: ['Mimic'], chips: one(S.Psalm, V.Nebula) },
  { slug: 'dubstep', name: 'Dubstep', family: Family.Broken, law: 'Weight and space. What matters is the sub and the silence around it.', bpm: 140, swing: 50, key: 'F', scale: 'phrygian', prog: 'i', tide: 8, pattern: 'K.......S.......', taboos: ['noBusyMix'], grav: 'well 0.6', edges: 'reflect', reflect: 2, visc: 0.6, elast: 0.3, heat: 0.45, leash: 0.3, crunch: 0.45, strange: 0.15, maxCorr: 4, visitors: ['Parasite', 'Saucer'], chips: one(S.Marrow, V.Nebula) },
  { slug: 'trap', name: 'Trap', family: Family.Broken, law: 'Slow bass, fast hats. Two speeds, played against each other.', bpm: 140, swing: 50, key: 'F', scale: 'phrygian', prog: 'i VI', tide: 8, pattern: 'K..K....S..K....', taboos: ['noBusyMix'], grav: 'down 0.2', edges: 'reflect', reflect: 0, visc: 0.4, elast: 0.5, heat: 0.4, leash: 0.25, crunch: 0.35, strange: 0.1, maxCorr: 3, visitors: ['Surveyor', 'Hive'], chips: one(S.Mnemosyne, V.Horizon) },
  { slug: 'footwork', name: 'Footwork', family: Family.Broken, law: 'Rhythm for feet. Every hit gives a dancer something to answer.', bpm: 160, swing: 50, key: 'D', scale: 'minorPent', prog: 'i', tide: 4, pattern: 'K..K..K.S.K..K..', taboos: ['noFourOnFloor', 'noReverbTails'], grav: 'none', edges: 'absorb', reflect: 0, visc: 0.05, elast: 0.7, heat: 0.65, leash: 0.4, crunch: 0.55, strange: 0.15, maxCorr: 3, visitors: ['Mimic'], chips: one(S.Mnemosyne, V.Glyph) },
  { slug: 'boom-bap', name: 'Boom Bap', family: Family.Broken, law: 'Swing lives in the error. It feels human because it is wrong.', bpm: 80, swing: 60, key: 'D', scale: 'dorian', prog: 'i7 IV7', tide: 4, pattern: 'K...S..KK...S...', taboos: ['requireSwing'], grav: 'down 0.3', edges: 'reflect', reflect: 1, visc: 0.4, elast: 0.35, heat: 0.35, leash: 0.45, crunch: 0.65, strange: 0.1, maxCorr: 2, visitors: ['Mimic'], chips: one(S.Mnemosyne, V.Silt) },
  { slug: 'gabber', name: 'Gabber', family: Family.Extreme, law: 'The kick is everything: drum, bass, melody and threat.', bpm: 180, swing: 50, key: 'A', scale: 'minorPent', prog: 'i', tide: 8, pattern: 'K...K...K...K...', taboos: ['keepKick'], grav: 'well 0.7', edges: 'reflect', reflect: 0, visc: 0.05, elast: 0.8, heat: 0.95, leash: 0.35, crunch: 0.9, strange: 0.5, maxCorr: 5, visitors: ['Parasite'], chips: one(S.TinWhisker, V.Copper) },
  { slug: 'punk', name: 'Punk', family: Family.Extreme, law: 'Three chords, no permission. If it falls apart, keep going.', bpm: 170, swing: 50, key: 'E', scale: 'mixolydian', prog: 'I IV V', tide: 4, pattern: 'K.K.S.K.K.K.S.K.', taboos: ['noReverbTails'], grav: 'down 0.5', edges: 'reflect', reflect: 0, visc: 0.05, elast: 0.8, heat: 0.9, leash: 0.55, crunch: 0.8, strange: 0.35, maxCorr: 5, visitors: ['Parasite'], chips: one(S.TinWhisker, V.Silt) },
  { slug: 'thrash', name: 'Thrash', family: Family.Extreme, law: 'Precision at speed. The chaos is entirely under control.', bpm: 190, swing: 50, key: 'E', scale: 'phrygian', prog: 'i bII', tide: 4, pattern: 'KK.KS.KKKK.KS.KK', taboos: ['onGridOnly'], grav: 'well 0.6', edges: 'reflect', reflect: 0, visc: 0.05, elast: 0.9, heat: 0.8, leash: 0.1, crunch: 0.6, strange: 0.15, maxCorr: 3, visitors: ['Surveyor'], chips: one(S.Halcyon, V.Prism) },
  { slug: 'glitch-idm', name: 'Glitch / IDM', family: Family.Extreme, law: 'Failure is the material. The error is the composition.', bpm: 110, swing: 50, key: 'C', scale: 'chromatic', prog: 'i', tide: 8, pattern: 'K..S.K..S..K.K..', taboos: [], grav: 'none', edges: 'wrap', reflect: 1, visc: 0.2, elast: 0.6, heat: 0.5, leash: 0.75, crunch: 0.7, strange: 0.7, maxCorr: 5, visitors: 'all', chips: one(S.Dust, V.Glyph) },
  { slug: 'dub', name: 'Dub', family: Family.Space, law: 'The mixing desk is the instrument. Taking things away is the performance.', bpm: 85, swing: 58, key: 'G', scale: 'minorPent', prog: 'i iv', tide: 8, pattern: '........X.......', taboos: ['noBusyMix'], grav: 'well 0.2', edges: 'reflect', reflect: 6, visc: 0.45, elast: 0.5, heat: 0.35, leash: 0.45, crunch: 0.3, strange: 0.1, maxCorr: 3, visitors: ['Saucer'], chips: one(S.Marrow, V.Nebula) },
  { slug: 'krautrock', name: 'Krautrock', family: Family.Space, law: 'Forward forever. A steady beat is a road that goes on.', bpm: 125, swing: 50, key: 'E', scale: 'mixolydian', prog: 'I bVII', tide: 16, pattern: 'K...S.K.K...S.K.', taboos: ['noInterruptions'], grav: 'wind', edges: 'wrap', reflect: 0, visc: 0.2, elast: 0.5, heat: 0.55, leash: 0.4, crunch: 0.3, strange: 0.1, maxCorr: 2, visitors: ['Gardener', 'Swarm'], chips: one(S.Marrow, V.Horizon) },
  { slug: 'minimalism', name: 'Minimalism', family: Family.Space, law: 'The process is the piece. Set it going, and listen to it unfold.', bpm: 120, swing: 50, key: 'C', scale: 'majorPent', prog: 'I', tide: 16, pattern: 'K.......K.......', taboos: ['noInterruptions'], grav: 'none', edges: 'absorb', reflect: 0, visc: 0.1, elast: 0.5, heat: 0.4, leash: 0.2, crunch: 0.1, strange: 0.05, maxCorr: 1, visitors: ['Surveyor', 'Hive'], chips: one(S.Halcyon, V.Cathode) },
  { slug: 'ambient', name: 'Ambient', family: Family.Space, law: 'As ignorable as it is interesting. It does not ask for your attention.', bpm: 40, swing: 50, key: 'C', scale: 'majorPent', prog: 'I IV', tide: 16, pattern: '................', taboos: ['noSuddenEvents'], grav: 'none', edges: 'wrap', reflect: 0, visc: 0.9, elast: 0.3, heat: 0.2, leash: 0.95, crunch: 0.15, strange: 0.15, maxCorr: 2, visitors: ['Gardener', 'Oracle'], chips: one(S.Dust, V.Nebula) },
];

/** Epoch type by family (23 §Epochs): Extreme None; Space Slow, and Techno; Machine and Club Layered; Broken Drop, and Trance. */
function epochFor(r: Row): Epoch {
  if (r.slug === 'techno') return Epoch.Slow;
  if (r.slug === 'trance') return Epoch.Drop;
  switch (r.family) {
    case Family.Extreme:
      return Epoch.None;
    case Family.Space:
      return Epoch.Slow;
    case Family.Broken:
      return Epoch.Drop;
    default:
      return Epoch.Layered;
  }
}

function gravityOf(g: Grav): { gravity: Gravity; gravityStrength: number } {
  if (g === 'none') return { gravity: Gravity.None, gravityStrength: 0 };
  if (g === 'wind') return { gravity: Gravity.Wind, gravityStrength: 1 };
  const [kind, v] = g.split(' ');
  return { gravity: kind === 'well' ? Gravity.Well : Gravity.Down, gravityStrength: Number(v) };
}

const EDGE_CODES: Record<Edge, number> = { reflect: Edges.Reflect, wrap: Edges.Wrap, absorb: Edges.Absorb };

const HEAL: Record<string, number> = { 'glitch-idm': 0.25, ambient: 0.1 };

export const STYLES: readonly StyleDef[] = ROWS.map((r, i): StyleDef => ({
  id: i,
  slug: r.slug,
  name: r.name,
  family: r.family,
  law: r.law,
  bpm: r.bpm,
  swing: r.swing,
  beatsPerBar: 4,
  gridPerBeat: 4,
  anchorPattern: r.pattern,
  key: keyIndex(r.key),
  scale: r.scale,
  progression: r.prog,
  tideBars: r.tide,
  taboos: r.taboos,
  maxVoices: r.maxVoices ?? 8,
  laws: { ...gravityOf(r.grav), edges: EDGE_CODES[r.edges] as Edges, reflections: r.reflect, viscosity: r.visc, elasticity: r.elast, timeMul: 1 },
  macros: { leash: r.leash, crunch: r.crunch, heat: r.heat, strangeness: r.strange },
  epoch: epochFor(r),
  visitors: r.visitors === 'all' ? VISITOR_NAMES : r.visitors,
  maxCorruption: r.maxCorr,
  healMul: HEAL[r.slug] ?? 1,
  chips: r.chips,
  kit: 0,
}));

export const STYLE_COUNT = 23;

export function styleById(id: number): StyleDef {
  const s = STYLES[((id % STYLE_COUNT) + STYLE_COUNT) % STYLE_COUNT];
  return s;
}

export function styleBySlug(slug: string): StyleDef | undefined {
  return STYLES.find((s) => s.slug === slug);
}
