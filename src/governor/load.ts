/**
 * Loading a Dimension (22 §Loading a Dimension), as a pure plan the Governor applies on the next downbeat:
 *  - existing matter stays;
 *  - macros and laws go to the Dimension's defaults unless pinned;
 *  - chips go to its defaults unless pinned;
 *  - if its anchor pattern isn't empty and no Pulsar exists, an anchor Pulsar appears at the centre.
 * Flight Plan uses the same rules; the Dice uses them too, except it never changes the Leash.
 */
import { encodeLaws, encodeMacros, type LawsView, type MacrosView } from '../memory/tables';
import { STYLE_A } from '../memory/map';
import { styleById, type StyleChips, type StyleDef } from '../data/styles';
import { dimensionBySlot, resolveChips, type ChipAvailable, type DimensionDef } from '../data/dimensions';
import { encodeMusic, encodeStyle, styleMusic, type MusicSettings } from './tables';

export interface Pins {
  laws: boolean;
  macros: boolean;
  chips: boolean;
}
export const noPins = (): Pins => ({ laws: false, macros: false, chips: false });

export interface LoadPlan {
  slot: number;
  dimension: DimensionDef;
  style: StyleDef;
  music: MusicSettings;
  laws: Partial<LawsView> | null;
  macros: Partial<MacrosView> | null;
  chips: StyleChips | null;
  /** Ask the World for an anchor Pulsar at the centre (0, 0). */
  requestAnchor: boolean;
}

export function planDimensionLoad(slot: number, pins: Pins, pulsarExists: boolean, avail?: ChipAvailable): LoadPlan {
  const dimension = dimensionBySlot(slot);
  const style = styleById(dimension.styleId);
  const music = styleMusic(style);
  const patternEmpty = music.pattern.every((b) => b === 0);
  return {
    slot: dimension.slot,
    dimension,
    style,
    music,
    laws: pins.laws ? null : { ...style.laws },
    macros: pins.macros ? null : { ...style.macros },
    chips: pins.chips ? null : resolveChips(dimension.chips, avail),
    requestAnchor: !patternEmpty && !pulsarExists,
  };
}

/** Write a plan's bytes (Style A rule table, live music table, laws and macros) through `write` (writeLegit). */
export function applyLoadPlan(plan: LoadPlan, write: (addr: number, byte: number) => void): void {
  encodeStyle({ ...plan.style, kit: plan.dimension.kit }, STYLE_A, write);
  encodeMusic(plan.music, write);
  if (plan.laws) encodeLaws(plan.laws, write);
  if (plan.macros) encodeMacros(plan.macros, write);
}
