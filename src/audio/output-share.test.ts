/**
 * A chip's output stage follows its share of the 23 (15: pips shift across one at a time), over ring → host → bus:
 * a stand-in stage shows how much of the mix went through it.
 */
import { describe, it, expect } from 'vitest';
import { OfflineRenderer } from './offline';
import { Op } from '../core/protocol';
import { Role, SoundChipId, Tier } from '../core/types';
import { installLawDefaults } from '../memory/tables';
import { installHalcyon } from '../chips/sound/halcyon/kit';
import { installSparrow } from '../chips/sound/sparrow/kit';

type Stage = (l: Float32Array, r: Float32Array, s: number, e: number) => void;

/** Halcyon and Sparrow at this split, one voice sounding; `stage` replaces the output stage of the chip in `socket`. */
function play(split: number, socket: 0 | 1, stage: Stage) {
  const r = new OfflineRenderer({
    sampleRate: 48000,
    seed: 23,
    installers: [installLawDefaults, (m) => installHalcyon(m, 0), (m) => installSparrow(m, 1)],
    host: { chipId: SoundChipId.Halcyon },
  });
  r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Sparrow, split);
  r.render(0.3); // past the clunk
  let calls = 0;
  const c = (socket === 0 ? r.host.chip : r.host.chipB)!;
  c.outputStage = (l, rr, s, e) => {
    calls++;
    stage(l, rr, s, e);
  };
  const t = r.host.frame + 128;
  r.writer.claim(t, 1, Tier.Full, 0.5, Role.Pad, false, false, split === 0 ? 1 : 0);
  r.writer.sustain(t, 1, 220, 0.6, 0.2, 0, 0);
  r.writer.strike(t, 1, Role.Pad, 220, 0.8, 0, false);
  const { left } = r.render(0.25);
  let e = 0;
  for (let i = 4800; i < left.length; i++) e += left[i] * left[i];
  return { rms: Math.sqrt(e / (left.length - 4800)), calls };
}
const silence: Stage = (l, r, s, e) => {
  l.fill(0, s, e);
  r.fill(0, s, e);
};
const pass: Stage = () => {};

describe('a voice moved by a re-claim', () => {
  it('keeps its patch on the new chip, held or not', () => {
    for (const held of [false, true]) {
      const r = new OfflineRenderer({
        sampleRate: 48000,
        seed: 23,
        installers: [installLawDefaults, (m) => installHalcyon(m, 0), (m) => installSparrow(m, 1)],
        host: { chipId: SoundChipId.Halcyon },
      });
      r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Sparrow, 12);
      r.render(0.05);
      const a = r.host.chip;
      const got: number[] = [];
      const real = a.setPatch!.bind(a);
      a.setPatch = (id, slot) => {
        got.push(slot);
        real(id, slot);
      };
      // Patch slot 3 on socket B (route 1), then the same voice re-claimed as a Keeper: it belongs on the first chip.
      const t = r.host.frame + 64;
      r.writer.system(t, Op.claim, 9, Tier.Medium, 0.5, Role.Bell, 0, 0, 4, 1);
      if (held) r.writer.sustain(t, 9, 220, 0.5, 0.2, 0, 0);
      r.writer.system(t + 128, Op.claim, 9, Tier.Keeper, 1, Role.Kick, 1, 0, 0, 0);
      r.render(0.05);
      expect(got).toEqual([3]);
    }
  }, 30_000);
});

describe('a chip’s output stage follows its share', () => {
  it('one pip on Sparrow: its stage takes one twenty-third of the mix, not all of it', () => {
    const open = play(22, 1, pass).rms;
    const shut = play(22, 1, silence).rms;
    expect(open).toBeGreaterThan(0.001);
    expect(shut / open).toBeGreaterThan(0.85);
    expect(shut / open).toBeLessThan(1);
  }, 30_000);

  it('half way, about half', () => {
    const open = play(12, 1, pass).rms;
    const shut = play(12, 1, silence).rms;
    expect(shut / open).toBeGreaterThan(0.35);
    expect(shut / open).toBeLessThan(0.65);
  }, 30_000);

  it('at the ends, exactly one chip: the far stage never runs and the near one has the whole mix', () => {
    expect(play(23, 1, pass).calls).toBe(0);
    expect(play(23, 0, silence).rms).toBe(0);
    expect(play(0, 0, pass).calls).toBe(0);
    expect(play(0, 1, silence).rms).toBe(0);
  }, 30_000);
});
