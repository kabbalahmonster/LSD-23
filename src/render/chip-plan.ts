/**
 * Which video chip(s) to draw this frame (15 §Crossing Threshold: "For video, the two images dissolve
 * into each other in a region that follows the Threshold position. That costs two chips' worth of
 * graphics power, so weak devices can cut on a bar line instead.").
 *
 *  - No Threshold pair, or both Dimensions use the same chip: the installed chip (SH.video).
 *  - A pair with different chips on a capable device: both chips run, and the picture dissolves from
 *    A to B in a band that sweeps across the screen with the Threshold position.
 *  - The same on a weak device (quality level ≥ WEAK_LEVEL): one chip, the dominant side's, and the
 *    cut waits for the next bar line.
 *
 * The pair's chips come from the snapshot (SH.thresholdChipA/B, published from the clean records, so
 * damage to a Style record can't flip the picture to another chip). If the Sim hasn't published them,
 * they're read from the two live Style slots (A at $0100, B at $0880, byte +$41, decoded b % 7).
 * Pure state machine; no GL.
 */
import { SH } from '../core/protocol';
import { STYLE_A, STYLE_B } from '../memory/map';

/** MIRRORS `SR.video` in src/governor/tables.ts (Style record byte: video chip, b % 7). */
export const STYLE_VIDEO_OFFSET = 0x41;
/** Quality levels at or above this cut on a bar line instead of dissolving. */
export const WEAK_LEVEL = 3;
/** Threshold values this close to an end show one chip only. */
const EDGE = 0.01;

export interface ChipPlanOut {
  /** Chip drawn as the base (always valid). */
  primary: number;
  /** Second chip for the dissolve, or −1. */
  secondary: number;
  /** Threshold 0..1 (the dissolve band's position), meaningful when secondary ≥ 0. */
  mix: number;
  /** True when the primary changed because of a Threshold cut (no boot screen for these). */
  thresholdCut: boolean;
}

export function pairChips(snap: Float64Array, mem: Uint8Array | null): [number, number] {
  if (!(snap[SH.thresholdA] > 0 && snap[SH.thresholdB] > 0)) return [-1, -1];
  const ca = snap[SH.thresholdChipA];
  const cb = snap[SH.thresholdChipB];
  if (ca > 0 && cb > 0) return [ca - 1, cb - 1];
  if (!mem || mem.length < STYLE_B + 0x80) return [-1, -1];
  return [mem[STYLE_A + STYLE_VIDEO_OFFSET] % 7, mem[STYLE_B + STYLE_VIDEO_OFFSET] % 7];
}

export class ChipPlan {
  readonly out: ChipPlanOut = { primary: 0, secondary: -1, mix: 0, thresholdCut: false };
  private cutChip = -1;
  private lastBar = NaN;

  constructor(initial: number) {
    this.out.primary = initial;
  }

  /**
   * @param installed SH.video (or the current chip before a world exists)
   * @param weak      cut on bar lines instead of dissolving
   */
  update(snap: Float64Array, hasWorld: boolean, mem: Uint8Array | null, installed: number, weak: boolean, has: (id: number) => boolean): ChipPlanOut {
    const o = this.out;
    o.secondary = -1;
    o.thresholdCut = false;
    const inst = installed >= 0 && has(installed) ? installed : o.primary;
    if (!hasWorld) {
      o.primary = inst;
      return o;
    }
    const [a, b] = pairChips(snap, mem);
    if (a < 0 || b < 0 || a === b || !has(a) || !has(b)) {
      this.cutChip = -1;
      o.primary = inst;
      return o;
    }
    const t = Math.max(0, Math.min(1, snap[SH.threshold] || 0));
    o.mix = t;
    const bpb = snap[SH.beatsPerBar] || 4;
    const bar = Math.floor((snap[SH.beat] || 0) / bpb);
    if (weak) {
      const want = t >= 0.5 ? b : a;
      if (this.cutChip < 0) this.cutChip = want;
      else if (want !== this.cutChip && bar !== this.lastBar) this.cutChip = want;
      this.lastBar = bar;
      if (o.primary !== this.cutChip) o.thresholdCut = true;
      o.primary = this.cutChip;
      return o;
    }
    this.lastBar = bar;
    this.cutChip = -1;
    if (t <= EDGE) {
      o.thresholdCut = o.primary !== a;
      o.primary = a;
    } else if (t >= 1 - EDGE) {
      o.thresholdCut = o.primary !== b;
      o.primary = b;
    } else {
      o.thresholdCut = o.primary !== a;
      o.primary = a;
      o.secondary = b;
    }
    return o;
  }
}
