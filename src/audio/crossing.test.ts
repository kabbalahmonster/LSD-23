/**
 * Crossing Threshold over the real path (Sim → Governor → Note ring → host → chips), where other things happen during
 * the crossing: a swap, a Bay change, a pin. Rule 7 is checked from what the host itself holds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Harness, ScriptBuilder } from '../../tools/crawler/harness';
import { Intent, RH } from '../core/protocol';
import { Macro, SoundChipId, VideoChipId } from '../core/types';
import { DIMENSIONS, resolveChips, session4Chips, setChipAvailable } from '../data/dimensions';
import type { UnitPool } from './pool';
import type { SoundChip } from './socket';

const S = SoundChipId.Sparrow;
type Pooled = SoundChip & { pool: UnitPool };
const pool = (c: SoundChip | null) => (c as Pooled).pool;

/** Halcyon (Dimension 5) with a pair to Sparrow (Dimension 1). */
function scene() {
  const h = new Harness({ slot: 5, pinChip: false, log: false });
  const b = new ScriptBuilder();
  b.tap(0, 0.1, 0.05);
  b.pulsar(0.25, 0, 0);
  b.mass(1, -0.3, 0.2, 0.06);
  b.intent(2, Intent.setThresholdPair, [5, 1]);
  return { h, b };
}
const threshold = (x: Harness, v: number): void => void x.core.intent(Intent.setMacro, -1, [Macro.Threshold, v]);
const swapVideo = (x: Harness, id: number) => x.core.intent(Intent.installChip, -1, [2, id]);
const otherVideo = (h: Harness) => (h.gov.soundChips.video === VideoChipId.Glyph ? VideoChipId.Nebula : VideoChipId.Glyph);

beforeAll(() => setChipAvailable(session4Chips));
afterAll(() => setChipAvailable(null));

describe('a pinned socket during a crossing', () => {
  const slotOf = (soundA: number) => DIMENSIONS.find((d) => resolveChips(d.chips, session4Chips).soundA === soundA && d.chips.soundB < 0)!.slot;

  /** Halcyon + Sparrow seated, `pins` on, then across to a Dimension whose first chip is `to`, checking 23 all the way. */
  function pinned(pins: number[], to: number) {
    const h = new Harness({ slot: slotOf(SoundChipId.Halcyon), pinChip: false, log: false });
    h.gov.restoreChips([{ id: SoundChipId.Halcyon, pinned: false }, { id: S, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 16, 0);
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    for (const socket of pins) b.intent(1, Intent.pinChip, [socket, 1]);
    b.intent(2, Intent.setThresholdPair, [h.gov.dimension, slotOf(to)]);
    const a = new Set<number>();
    const bs = new Set<number>();
    const shares = new Set<number>();
    let bad = 0;
    const hooks = [0.25, 0.5, 0.75, 1].map((t, i) => ({ beat: 8 + i * 8, fn: (x: Harness) => threshold(x, t) }));
    for (let k = 4 * 16; k < 44 * 16; k++) {
      hooks.push({
        beat: k / 16,
        fn: (x: Harness) => {
          const host = x.renderer.host;
          a.add(host.chipId);
          bs.add(host.chipIdB);
          shares.add(host.shareA);
          if (pool(host.chip).n + (host.chipB ? pool(host.chipB).n : 0) !== 23) bad++;
          if (!pool(host.chip).conserved() || (host.chipB && !pool(host.chipB).conserved())) bad++;
        },
      });
    }
    const r = h.run(b.build(), 12, 0, hooks);
    expect(r.exceptions).toEqual([]);
    expect(r.conservationFailures).toBe(0);
    expect(bad).toBe(0);
    return { h, a, bs, shares };
  }

  it('socket B pinned: Sparrow stays and holds its pips, and only socket A changes', () => {
    const { h, a, bs, shares } = pinned([1], SoundChipId.Dust);
    expect([...bs]).toEqual([S]);
    expect([...shares]).toEqual([16]);
    expect([...a].sort()).toEqual([SoundChipId.Halcyon, SoundChipId.Dust].sort());
    expect(h.gov.soundChips.soundA).toBe(SoundChipId.Dust);
    expect(h.gov.soundChips.soundB).toBe(S);
  }, 120_000);

  it('socket A pinned: Halcyon stays, and the pips move only as far as the other side asks', () => {
    const { h, a } = pinned([0], SoundChipId.Dust);
    expect([...a]).toEqual([SoundChipId.Halcyon]);
    expect(h.gov.soundChips.soundA).toBe(SoundChipId.Halcyon);
  }, 120_000);

  it('both sockets pinned: nothing moves at all', () => {
    const { a, bs, shares } = pinned([0, 1], SoundChipId.Dust);
    expect([...a]).toEqual([SoundChipId.Halcyon]);
    expect([...bs]).toEqual([S]);
    expect([...shares]).toEqual([16]);
  }, 120_000);
});

describe('a swap during a crossing', () => {
  it('a video swap asked for mid-walk lands on the live split, and the walk carries on', () => {
    const { h, b } = scene();
    const video = otherVideo(h);
    let asked = -1;
    let landedSplit = -1;
    let landedVideo = -1;
    h.run(b.build(), 9, 0, [
      // The walk starts just before a downbeat, which seats it; the swap is asked for just after, with pips still to go.
      { beat: 15.75, fn: (x) => threshold(x, 1) },
      {
        beat: 16.1,
        fn: (x) => {
          asked = x.gov.soundChips.splitA;
          swapVideo(x, video);
        },
      },
      {
        beat: 28,
        fn: (x) => {
          landedSplit = x.gov.soundChips.splitA;
          landedVideo = x.gov.soundChips.video;
          threshold(x, 0);
        },
      },
    ]);
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(23);
    expect(landedVideo).toBe(video);
    expect(landedSplit).toBe(0);
    // Still crossing: it walks home too.
    expect(h.gov.soundChips.splitA).toBe(23);
    expect(h.renderer.host.shareA).toBe(23);
    expect(pool(h.renderer.host.chip).n + pool(h.renderer.host.chipB).n).toBe(23);
  }, 90_000);

  it('at an end, a video swap gives the far chip nothing, and clearing the pair leaves the dominant side alone', () => {
    const { h, b } = scene();
    b.macro(4, Macro.Threshold, 1);
    const video = otherVideo(h);
    let atEnd = -1;
    let swapped = -1;
    h.run(b.build(), 9, 0, [
      {
        beat: 12.25,
        fn: (x) => {
          atEnd = x.gov.soundChips.splitA;
          swapVideo(x, video);
        },
      },
      { beat: 17, fn: (x) => (swapped = x.gov.soundChips.splitA) },
      { beat: 20.25, fn: (x) => x.core.intent(Intent.setThresholdPair, -1, [-1, -1]) },
    ]);
    expect(atEnd).toBe(0);
    expect(swapped).toBe(0);
    const c = h.gov.soundChips;
    expect([c.soundA, c.soundB, c.splitA]).toEqual([S, -1, 23]);
    expect(h.renderer.host.chipB).toBeNull();
    expect(h.renderer.host.report[RH.chipA]).toBe(S);
  }, 90_000);

  it('a Bay split change with no pair still lands as asked', () => {
    const h = new Harness({ slot: 2, pinChip: false, log: false });
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    const first = h.gov.soundChips;
    expect(first.soundB).toBeGreaterThanOrEqual(0);
    h.run(b.build(), 3, 0, [{ beat: 2.25, fn: (x) => x.core.intent(Intent.installChip, -1, [1, first.soundB, 9]) }]);
    expect(h.gov.soundChips.splitA).toBe(9);
    expect(h.renderer.host.shareA).toBe(9);
  }, 60_000);
});
