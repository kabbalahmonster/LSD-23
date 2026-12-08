/**
 * Style record (21-data-model.md §Style). Styles are data: every Style fills every field,
 * and no code path is ever specific to one Style.
 */
import type { Gravity, Edges } from '../../core/types';
import type { Epoch, Family, ScaleName, TabooName, VisitorName } from '../../governor/vocab';

export interface StyleLaws {
  gravity: Gravity;
  gravityStrength: number;
  edges: Edges;
  reflections: number;
  viscosity: number;
  elasticity: number;
  timeMul: number;
}

export interface StyleMacros {
  leash: number;
  crunch: number;
  heat: number;
  strangeness: number;
}

export interface StyleChips {
  /** SoundChipId of socket A. */
  soundA: number;
  /** SoundChipId of socket B, or −1 for none. */
  soundB: number;
  /** VideoChipId. */
  video: number;
  /** Units for socket A when two sound chips are installed (23 when one). */
  splitA: number;
}

/** Density limit per beat for each role, before the Leash multiplier (23 §Density limits). */
export type DensityLimits = readonly [number, number, number, number, number, number, number, number, number, number];

export interface StyleDef {
  // Identity
  /** 0..22, = slot − 1 of the Dimension it seeds. Stored in WM as the identity index. */
  id: number;
  slug: string;
  name: string;
  family: Family;
  law: string;
  // Pulse
  bpm: number;
  /** 50 straight, 66 triplet. */
  swing: number;
  beatsPerBar: number;
  /** Grid divisions per beat (4 = 1/16). */
  gridPerBeat: number;
  /** 16 chars of K, S, X or '.'. */
  anchorPattern: string;
  // Harmony
  /** Pitch class of the key, C = 0. */
  key: number;
  scale: ScaleName;
  /** Roman numerals, space separated (e.g. "i7 IV7"). */
  progression: string;
  /** Bars per Tide step; 0 = no chord changes. */
  tideBars: number;
  // Rules
  taboos: readonly TabooName[];
  /** n for the maxVoices Taboo (ignored unless it's in `taboos`). */
  maxVoices: number;
  /** Optional per-role density overrides; absent = 23's defaults. */
  density?: Partial<Record<'kick' | 'snare' | 'hat' | 'tom' | 'clang' | 'bass' | 'lead' | 'pad' | 'pluck' | 'bell', number>>;
  // World
  laws: StyleLaws;
  macros: StyleMacros;
  // Form
  epoch: Epoch;
  // Visitors (equal weights)
  visitors: readonly VisitorName[];
  // Corruption
  maxCorruption: number;
  /** Healing rate multiplier (1 normal, ¼ Glitch, 1/10 Ambient). */
  healMul: number;
  // Hardware
  chips: StyleChips;
  /** Kit index: 0 = chip default, 1..2 = variants. */
  kit: number;
}
