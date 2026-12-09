/**
 * The Keeper over the real path (Sim → Governor → Note ring → host → chips): a patch on its Pulsar, or a seat change, must
 * leave its reservation, its socket and its ringing kick alone.
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder } from '../../tools/crawler/harness';
import { Intent, Op } from '../core/protocol';
import { Kind, SoundChipId, VideoChipId } from '../core/types';
import type { UnitPool } from './pool';
import type { SoundChip } from './socket';

const H = SoundChipId.Halcyon;
const S = SoundChipId.Sparrow;
type Pooled = SoundChip & { pool: UnitPool; has(id: number): boolean };
const keepers = (c: SoundChip | null) => {
  const k = (c as Pooled).pool.keeper;
  let n = 0;
  for (let i = 0; i < k.length; i++) n += k[i];
  return n;
};

function scene() {
  const h = new Harness({ slot: 5, pinChip: false, log: true });
  h.gov.restoreChips([{ id: H, pinned: false }, { id: S, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 16, 0);
  const b = new ScriptBuilder();
  b.tap(0, 0.1, 0.05);
  b.pulsar(0.25, 0, 0);
  return { h, b };
}

/** Every Claim of this id after a time: [time, keeper flag, route]. */
const claimsOf = (h: Harness, id: number, after: number) => h.tee.log.filter((r) => r[0] === Op.claim && r[2] === id && r[1] >= after).map((r) => [r[1], r[6], r[9]]);

describe('the Keeper', () => {
  it('a patch on its Pulsar keeps its reservation and its socket', () => {
    const { h, b } = scene();
    let anchor = -1;
    let before = 0;
    let at = 0;
    let keptA = -1;
    let hasA = false;
    h.run(b.build(), 5, 0, [
      {
        beat: 6,
        fn: (x) => {
          anchor = x.gov.anchor;
          before = keepers(x.renderer.host.chip);
          at = x.renderer.host.frame;
          x.core.intent(Intent.setObjectValue, -1, [anchor, 6, 3]);
        },
      },
      {
        beat: 14,
        fn: (x) => {
          keptA = keepers(x.renderer.host.chip);
          hasA = (x.renderer.host.chip as Pooled).has(anchor);
        },
      },
    ]);
    expect(h.core.world.get(anchor)?.kind).toBe(Kind.Pulsar);
    expect(anchor).toBeGreaterThanOrEqual(0);
    expect(before).toBe(1);
    expect(keptA).toBe(1);
    expect(hasA).toBe(true);
    expect((h.renderer.host.chipB as Pooled).has(anchor)).toBe(false);
    expect(claimsOf(h, anchor, at).filter((c) => c[1] !== 1)).toEqual([]);
  }, 60_000);

  it('a seat change on socket B never demotes it or moves it, so a ringing kick is not cut', () => {
    const { h, b } = scene();
    const released: number[] = [];
    let anchor = -1;
    let at = 0;
    h.run(b.build(), 6, 0, [
      {
        beat: 6,
        fn: (x) => {
          anchor = x.gov.anchor;
          at = x.renderer.host.frame;
          const a = x.renderer.host.chip;
          const rel = a.release.bind(a);
          a.release = (id: number) => {
            if (id === anchor) released.push(x.renderer.host.frame);
            rel(id);
          };
          x.core.intent(Intent.installChip, -1, [1, SoundChipId.Marrow]);
        },
      },
    ]);
    expect(h.gov.soundChips.soundB).toBe(SoundChipId.Marrow);
    expect(claimsOf(h, anchor, at).filter((c) => c[1] !== 1)).toEqual([]);
    expect(released).toEqual([]);
    expect((h.renderer.host.chip as Pooled).has(anchor)).toBe(true);
  }, 60_000);
});
