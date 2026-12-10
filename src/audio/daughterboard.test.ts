/**
 * Daughterboard and Threshold migration (15, 23) across the real path: Sim → Governor → Note ring → host → both chips.
 * Rule 7 is checked at every step from what the host publishes (the Chip Report), and from the chips' own pools.
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder, standardScript, crowdedScript } from '../../tools/crawler/harness';
import { OfflineRenderer } from './offline';
import { UnitPool } from './pool';
import { installLawDefaults, L } from '../memory/tables';
import { installHalcyon } from '../chips/sound/halcyon/kit';
import { installSparrow } from '../chips/sound/sparrow/kit';
import { soundChipRanges, SOUND_CHIP_INSTALLERS } from '../chips/sound';
import { Intent, Op, RH, REPORT_UNIT_FLAGS_BASE, REPORT_UNITS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../core/protocol';
import { Kind, Macro, Pressure, Role, SoundChipId, Tier, VideoChipId } from '../core/types';
import { loadavg } from 'node:os';
import { socketForKind } from '../governor/classify';
import { SocketOp } from './ids';
import { crossingSeats } from '../governor/threshold';
import { PIN } from '../governor/governor';
import { chimeForConsole, CHIMES, CONSOLES, consoleFor, MAX_CHIME_NOTES } from '../data/consoles';
import { crossBusFor, CROSS_BUS, CROSS_TEXT_BASE } from '../data/cross-bus';
import type { SoundChip } from './socket';

const H = SoundChipId.Halcyon;
const S = SoundChipId.Sparrow;
const SR = 48000;

type Pooled = SoundChip & { pool: UnitPool; has(id: number): boolean; voiceCount(): number; unitsInUse(): number; mem: Uint8Array };
const pool = (c: SoundChip | null) => (c as Pooled).pool;

function renderer(a = H) {
  return new OfflineRenderer({
    sampleRate: SR,
    seed: 23,
    installers: [installLawDefaults, (r) => (a === H ? installHalcyon : installSparrow)(r, 0), (r) => installSparrow(r, 1)],
    host: { chipId: a },
  });
}

/** Sum of pips the report shows: exactly 23 entries, the split where it says. */
function pipSplit(rep: Float64Array): { a: number; b: number } {
  let b = 0;
  for (let u = 0; u < 23; u++) if ((rep[REPORT_UNIT_FLAGS_BASE + u] | 0) & UnitFlag.ChipB) b++;
  return { a: 23 - b, b };
}

function reportedVoices(rep: Float64Array): number[] {
  const out: number[] = [];
  for (let k = 0; k < rep[RH.voiceCount]; k++) out.push(rep[REPORT_VOICES_BASE + k * REPORT_VOICE_STRIDE + VF.id]);
  return out;
}

describe('UnitPool.setUnits: a share of the 23', () => {
  const cfg = { units: 23, tiers: { thin: 1, medium: 2, full: 4, keeper: 3 }, keeperUnits: 3, pressureFree: 6, permanentUnits: 0, maxVoices: 32, tickHz: 60 };
  it('pressureFree and the Keeper scale, and a claim takes the highest tier that fits', () => {
    const p = new UnitPool(cfg);
    p.setUnits(3);
    expect(p.n).toBe(3);
    expect(p.cfg.pressureFree).toBe(1);
    expect(p.claim(0, Tier.Full, 0.5, false, false)).toBe(2); // Full is 4; three units hold Medium
    expect(p.conserved()).toBe(true);
    p.setUnits(1);
    expect(p.cfg.keeperUnits).toBe(1);
  });
  it('shrinking conserves, never strands a unit above the share, and growing gives them back', () => {
    const p = new UnitPool(cfg);
    p.claim(0, Tier.Keeper, 1, true, false);
    for (let v = 1; v < 12; v++) p.claim(v, Tier.Full, 0.5, false, false);
    expect(p.countFree()).toBe(0);
    for (const k of [20, 13, 7, 3, 1, 0, 1, 5, 23, 2, 23]) {
      p.setUnits(k);
      expect(p.n).toBe(k);
      expect(p.conserved()).toBe(true);
      let held = 0;
      for (let v = 0; v < 32; v++) held += p.units[v];
      expect(held).toBeLessThanOrEqual(k);
      for (let i = 0; i < 40; i++) p.tick();
      expect(p.conserved()).toBe(true);
    }
    expect(p.units[0]).toBe(3);
  });
  it("the Keeper keeps what a small share can hold, ahead of everyone", () => {
    const p = new UnitPool(cfg);
    p.claim(0, Tier.Keeper, 1, true, false);
    p.claim(1, Tier.Full, 0.5, false, false);
    p.setUnits(4);
    expect(p.units[0]).toBe(3);
    expect(p.units[1]).toBeLessThanOrEqual(1);
    p.setUnits(2);
    expect(p.units[0]).toBe(2);
    expect(p.units[1]).toBe(0);
    p.setUnits(23);
    for (let i = 0; i < 40; i++) p.tick();
    expect(p.units[0]).toBe(3);
  });
  it('permanent units stay put through a shrink and come back', () => {
    const p = new UnitPool({ ...cfg, permanentUnits: 2 });
    p.setUnits(1);
    expect(p.conserved()).toBe(true);
    p.setUnits(23);
    expect(p.conserved()).toBe(true);
    expect(p.countFree()).toBe(21);
  });
});

describe('the host with two chips', () => {
  it('both chips’ tables sit in their halves, on their swap’s sample, and each chip reads its own half', () => {
    const r = renderer();
    const img = new Uint8Array(0x10000);
    SOUND_CHIP_INSTALLERS[H]!(img, 1);
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    const b = r.host.chipB as Pooled;
    expect(b.mem).toBe(r.wm.mem);
    const spar = new Uint8Array(0x10000);
    installSparrow(spar, 1);
    for (const [x, y] of soundChipRanges(1)) expect(r.wm.mem.subarray(x, y)).toEqual(spar.subarray(x, y));
    // Swap B to Halcyon: half 1 is now Halcyon's, half 0 untouched, and the old Sparrow tail reads its own copy.
    const half0 = r.wm.mem.slice(soundChipRanges(0)[0][0], soundChipRanges(0)[0][1]);
    r.host.applyNow(Op.installChip, -1, 1, H, 16);
    for (const [x, y] of soundChipRanges(1)) expect(r.wm.mem.subarray(x, y)).toEqual(img.subarray(x, y));
    expect(r.wm.mem.subarray(soundChipRanges(0)[0][0], soundChipRanges(0)[0][1])).toEqual(half0);
    expect(b.mem).not.toBe(r.wm.mem);
    expect((r.host.chipB as Pooled).mem).toBe(r.wm.mem);
    // Same chip in both sockets: two separate instances.
    expect(r.host.chipB).not.toBe(r.host.chip);
    expect(pool(r.host.chip).n + pool(r.host.chipB).n).toBe(23);
  });

  it('routes each voice by its Claim, and the Chip Report shows the split with nothing playing', () => {
    const r = renderer();
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    r.render(0.1);
    expect(r.host.report[RH.chipA]).toBe(H);
    expect(r.host.report[RH.chipB]).toBe(S);
    expect(r.host.report[RH.splitA]).toBe(16);
    expect(pipSplit(r.host.report)).toEqual({ a: 16, b: 7 });
    const w = r.writer;
    const t = r.host.frame + 256;
    w.claim(t, 1, Tier.Keeper, 1, Role.Kick, true, false, 0);
    w.claim(t, 2, Tier.Medium, 0.5, Role.Bell, false, false, 1);
    w.strike(t + 1, 1, Role.Kick, 55, 1, 0, false);
    w.strike(t + 1, 2, Role.Bell, 880, 0.8, 0, false);
    r.render(0.1);
    const a = r.host.chip as Pooled;
    const b = r.host.chipB as Pooled;
    expect(a.has(1)).toBe(true);
    expect(a.has(2)).toBe(false);
    expect(b.has(2)).toBe(true);
    expect(b.has(1)).toBe(false);
    expect(reportedVoices(r.host.report)).toEqual(expect.arrayContaining([1, 2]));
    // Pips: Sparrow's are after Halcyon's, and carry its voice.
    let onB = 0;
    for (let u = 0; u < 23; u++) {
      const id = r.host.report[REPORT_UNITS_BASE + u];
      if (id === 2) {
        expect(u).toBeGreaterThanOrEqual(16);
        onB++;
      }
      if (id === 1) expect(u).toBeLessThan(16);
    }
    expect(onB).toBeGreaterThan(0);
  });

  it('a split-only change resets nothing, cuts nothing, and makes no clunk', () => {
    const r = renderer();
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    const w = r.writer;
    w.claim(r.host.frame, 1, Tier.Medium, 0.5, Role.Pad, false, false, 0);
    w.sustain(r.host.frame, 1, 220, 0.5, 0.1, 0);
    w.strike(r.host.frame + 1, 1, Role.Pad, 220, 0.5, 0, false);
    r.render(0.3);
    const a = r.host.chip;
    const swaps = r.host.swaps;
    r.host.applyNow(Op.installChip, -1, 1, S, 9); // what the Bay's split control sends
    expect(r.host.chip).toBe(a);
    expect(r.host.swaps).toBe(swaps);
    expect((a as Pooled).has(1)).toBe(true);
    expect(pool(a).n).toBe(9);
    expect(pool(r.host.chipB).n).toBe(14);
    r.render(0.1);
    expect(r.host.report[RH.splitA]).toBe(9);
    expect(pipSplit(r.host.report)).toEqual({ a: 9, b: 14 });
  });

  it('Hold, stress, kit and reset reach both; taking B out gives A all 23 and moves its voices home', () => {
    const r = renderer();
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    const a = r.host.chip as unknown as { hold: boolean };
    const b = r.host.chipB as unknown as { hold: boolean };
    r.host.applyNow(Op.holdAll, -1, 1);
    expect([a.hold, b.hold]).toEqual([true, true]);
    r.host.applyNow(Op.holdAll, -1, 0);
    r.host.applyNow(SocketOp.setKit, -1, 1, 2);
    expect(r.host.kitB).toBe(2);
    expect(r.host.kit).toBe(0);
    r.writer.claim(r.host.frame, 7, Tier.Medium, 0.5, Role.Pad, false, false, 1);
    r.writer.sustain(r.host.frame, 7, 220, 0.5, 0.1, 0);
    r.render(0.1);
    expect((r.host.chipB as Pooled).has(7)).toBe(true);
    r.host.applyNow(Op.installChip, -1, 1, -1, 23);
    expect(r.host.chipB).toBe(null);
    expect((r.host.chip as Pooled).has(7)).toBe(true);
    expect(pool(r.host.chip).n).toBe(23);
    r.render(0.8); // the tail ends
    expect(r.host.report[RH.chipB]).toBe(-1);
    expect(r.host.report[RH.splitA]).toBe(23);
    expect(pipSplit(r.host.report)).toEqual({ a: 23, b: 0 });
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    r.host.applyNow(Op.reset, -1);
    expect((r.host.chip as Pooled).unitsInUse()).toBe(0);
    expect((r.host.chipB as Pooled).unitsInUse()).toBe(0);
    expect(r.host.claimCount).toBe(0);
    expect(pool(r.host.chip).n + pool(r.host.chipB).n).toBe(23);
  });

  it('a hot-swap of either socket brings the right voices across; the other socket is left alone', () => {
    const r = renderer();
    r.host.applyNow(Op.installChip, -1, 1, S, 16);
    const w = r.writer;
    w.claim(r.host.frame, 1, Tier.Medium, 0.5, Role.Pad, false, false, 0);
    w.sustain(r.host.frame, 1, 220, 0.5, 0.1, 0);
    w.claim(r.host.frame, 2, Tier.Medium, 0.5, Role.Lead, false, false, 1);
    w.sustain(r.host.frame, 2, 440, 0.5, 0.1, 0);
    r.render(0.1);
    const a0 = r.host.chip as Pooled;
    r.host.applyNow(Op.installChip, -1, 1, H, 16);
    expect((r.host.chipB as Pooled).has(2)).toBe(true);
    expect(a0.has(1)).toBe(true);
    expect(r.host.chip).toBe(a0);
    r.host.applyNow(Op.installChip, -1, 0, S, 16);
    expect((r.host.chip as Pooled).has(1)).toBe(true);
    expect((r.host.chipB as Pooled).has(2)).toBe(true);
    expect(pool(r.host.chip).n).toBe(16);
    expect(pool(r.host.chipB).n).toBe(7);
    r.render(0.8);
    expect(r.host.report[RH.chipA]).toBe(S);
    expect(r.host.report[RH.chipB]).toBe(H);
  });
});

describe('routing by kind (15), through the real Governor', () => {
  it('the table says what 15 says', () => {
    for (const k of [Kind.Mass, Kind.Stream, Kind.String]) expect(socketForKind(k)).toBe(0);
    for (const k of [Kind.Pulse, Kind.Spark, Kind.Pulsar, Kind.Visitor]) expect(socketForKind(k)).toBe(1);
  });

  for (const [a, b] of [[H, S], [S, H]] as const) {
    for (const split of [1, 7, 16, 22]) {
      it(`chip ${a}+${b} at ${split}: conservation at every report, the Keeper’s kick on the first chip`, () => {
        const h = new Harness({ slot: 2, chip: a, chipB: b, split, log: true, keepAudio: true });
        let worst = 0;
        const beats = 16;
        const hooks = Array.from({ length: beats * 2 }, (_, i) => ({
          beat: i / 2,
          fn: (x: Harness) => {
            const host = x.renderer.host;
            const p = pipSplit(host.report);
            if (host.report[RH.seq] > 0 && (p.a !== split || p.b !== 23 - split)) worst++;
          },
        }));
        const r = h.run(standardScript(4), 4, 0, hooks);
        expect(r.exceptions).toEqual([]);
        expect(r.nonFinite).toBe(0);
        expect(r.conservationFailures).toBe(0);
        expect(worst).toBe(0);
        expect(r.lostVoices).toBe(0);
        const host = h.renderer.host;
        expect(host.report[RH.chipA]).toBe(a);
        expect(host.report[RH.chipB]).toBe(b);
        // The anchor's Keeper is on the first chip whatever its kind.
        if (h.gov.anchor >= 0) expect((host.chip as Pooled).has(h.gov.anchor)).toBe(true);
        expect(r.kicksHeard).toBeGreaterThan(0);
      }, 60_000);
    }
  }

  it("a Keeper's kick on a small share of the first chip is still heard, crowded", () => {
    const h = new Harness({ slot: 5, chip: H, chipB: S, split: 3, log: true });
    const r = h.run(crowdedScript(0.33, 6), 6);
    expect(r.conservationFailures).toBe(0);
    expect(r.keeperKicks).toBeGreaterThan(0);
    expect(r.keeperKicksHeard).toBe(r.keeperKicks);
    expect(r.maxPressure).toBeGreaterThanOrEqual(Pressure.Thin);
  }, 90_000);

  it('Dimension 02 Arcade Cathedral plays both, each on its own voices', () => {
    const h = new Harness({ slot: 2, pinChip: false, log: true });
    expect(h.gov.soundChips.soundA).toBe(H);
    expect(h.gov.soundChips.soundB).toBe(S);
    expect(h.gov.soundChips.splitA).toBe(16);
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.1, 0.08);
    b.sparks(2, 0.3, 0.1, 0.2, 0.1, 5);
    b.tap(3, 0.2, -0.1);
    let onA = 0;
    let onB = 0;
    const r = h.run(b.build(), 4, 0, Array.from({ length: 30 }, (_, i) => ({
      beat: 1 + i / 2,
      fn: (x: Harness) => {
        const rep = x.renderer.host.report;
        for (let u = 0; u < 23; u++) {
          if (rep[REPORT_UNITS_BASE + u] === -1) continue;
          if ((rep[REPORT_UNIT_FLAGS_BASE + u] | 0) & UnitFlag.ChipB) onB++;
          else onA++;
        }
      },
    })));
    expect(r.conservationFailures).toBe(0);
    expect(onA).toBeGreaterThan(0);
    expect(onB).toBeGreaterThan(0);
    expect(r.lufs).toBeGreaterThan(-50);
    expect(h.renderer.host.report[RH.chipB]).toBe(S);
  }, 60_000);
});

describe('the Hardware Bay split control: Intent → downbeat → host', () => {
  it('a split-only change lands on the downbeat with no swap, reset or lost voice', () => {
    const h = new Harness({ slot: 2, pinChip: false, log: true });
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    b.intent(5, Intent.installChip, [1, S, 9]);
    let swapsBefore = -1;
    let splitBefore = -1;
    const r = h.run(b.build(), 3, 0, [{ beat: 5.5, fn: (x) => {
      swapsBefore = x.renderer.host.swaps;
      splitBefore = x.renderer.host.shareA;
    } }]);
    const host = h.renderer.host;
    expect(splitBefore).toBe(16); // waits for the downbeat
    expect(host.swaps).toBe(swapsBefore);
    expect(host.shareA).toBe(9);
    expect(host.report[RH.splitA]).toBe(9);
    expect(pipSplit(host.report)).toEqual({ a: 9, b: 14 });
    expect(r.lostVoices).toBe(0);
    expect(h.tee.log.filter((e) => e[0] === Op.reset).length).toBe(0);
  }, 60_000);
});

describe('crossingSeats: what the sockets hold at each Threshold', () => {
  const X = { soundA: H, soundB: -1, splitA: 23 };
  const Y = { soundA: S, soundB: -1, splitA: 23 };
  it('two chips: all at the ends, half each in the middle, one pip per 1/23', () => {
    expect(crossingSeats(X, Y, 0)).toEqual({ soundA: H, soundB: S, splitA: 23 });
    expect(crossingSeats(X, Y, 1)).toEqual({ soundA: H, soundB: S, splitA: 0 });
    expect(crossingSeats(X, Y, 0.5).splitA).toBeGreaterThanOrEqual(11);
    expect(crossingSeats(X, Y, 0.5).splitA).toBeLessThanOrEqual(12);
  });
  it('same chip on both sides crosses nothing', () => {
    expect(crossingSeats(X, X, 0.5)).toEqual({ soundA: H, soundB: -1, splitA: 23 });
  });
  it('a Daughterboard side: the other chip’s units move', () => {
    const D = { soundA: H, soundB: S, splitA: 16 };
    expect(crossingSeats(D, X, 0).splitA).toBe(16);
    expect(crossingSeats(D, X, 1).splitA).toBe(23);
    expect(crossingSeats(D, Y, 1).splitA).toBe(0);
  });
  it('a chip already seated stays in its socket', () => {
    expect(crossingSeats(X, Y, 0.7, Y)).toEqual({ soundA: S, soundB: H, splitA: 16 });
  });
  it('three chips: each side’s own at its end, the two firsts between', () => {
    const D = { soundA: H, soundB: S, splitA: 16 };
    const Z = { soundA: SoundChipId.Marrow, soundB: -1, splitA: 23 };
    expect(crossingSeats(D, Z, 0)).toEqual(D);
    expect(crossingSeats(D, Z, 1)).toEqual(Z);
    const m = crossingSeats(D, Z, 0.5);
    expect([m.soundA, m.soundB]).toEqual([H, SoundChipId.Marrow]);
  });
});

describe('the Hardware Bay SWAP: two Intents → one downbeat → host', () => {
  /** What the Bay's SWAP sends (bay.ts `swapIntents`): socket A gets B's chip, then B gets A's. */
  const swap = (b: ScriptBuilder, beat: number, a: number, bChip: number) => {
    b.intent(beat, Intent.installChip, [0, bChip]);
    b.intent(beat, Intent.installChip, [1, a]);
  };

  it('the chips change sockets on one downbeat, each keeping its own pips, its pin and the 23', () => {
    const h = new Harness({ slot: 2, pinChip: false, log: true }); // Arcade Cathedral: Halcyon 16 + Sparrow 7
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    b.intent(2, Intent.pinChip, [1, 1]); // Sparrow pinned in B
    swap(b, 5, H, S);
    let before: number[] = [];
    let bad = 0;
    const hooks: { beat: number; fn: (x: Harness) => void }[] = [{ beat: 7.5, fn: (x) => void (before = [x.renderer.host.report[RH.chipA], x.renderer.host.report[RH.chipB], x.renderer.host.shareA, x.gov.pinned]) }];
    for (let k = 0; k < 12 * 16; k++)
      hooks.push({
        beat: k / 16,
        fn: (x: Harness) => {
          const host = x.renderer.host;
          if (pool(host.chip).n + (host.chipB ? pool(host.chipB).n : 0) !== 23) bad++;
          const p = pipSplit(host.report);
          if (p.a + p.b !== 23) bad++;
        },
      });
    const r = h.run(b.build(), 3, 0, hooks);
    const host = h.renderer.host;
    expect(before).toEqual([H, S, 16, PIN.soundB]); // nothing moves before the downbeat
    expect(r.exceptions).toEqual([]);
    expect(r.nonFinite).toBe(0);
    expect(r.conservationFailures).toBe(0);
    expect(bad).toBe(0);
    expect(host.report[RH.chipA]).toBe(S);
    expect(host.report[RH.chipB]).toBe(H);
    expect(host.shareA).toBe(7);
    expect(pipSplit(host.report)).toEqual({ a: 7, b: 16 });
    expect(h.gov.soundChips).toMatchObject({ soundA: S, soundB: H, splitA: 7 });
    expect(h.gov.pinned).toBe(PIN.soundA); // the pin went with Sparrow
    // Both seated chips changed: two installs on the same sample, socket A first.
    const inst = h.tee.log.filter((e) => e[0] === Op.installChip);
    expect(inst.length).toBeGreaterThanOrEqual(2);
    expect(r.kicksHeard).toBeGreaterThan(0);
  }, 60_000);

  it('mid-crossing, a SWAP keeps the walk: each chip takes its pips, and the far end still empties the near chip', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: false }); // Halcyon (5) ↔ Sparrow (1)
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    b.intent(2, Intent.setThresholdPair, [5, 1]);
    b.macro(6, Macro.Threshold, 0.25);
    swap(b, 17, H, S);
    b.macro(22, Macro.Threshold, 1);
    let mid: { soundA: number; soundB: number; splitA: number } | null = null;
    let swapped: { soundA: number; soundB: number; splitA: number } | null = null;
    const r = h.run(b.build(), 10, 0, [
      { beat: 16, fn: (x) => (mid = { ...x.gov.soundChips }) },
      { beat: 21, fn: (x) => (swapped = { ...x.gov.soundChips }) },
    ]);
    expect(r.exceptions).toEqual([]);
    expect(r.conservationFailures).toBe(0);
    expect(mid).toMatchObject({ soundA: H, soundB: S });
    const m = mid!.splitA;
    expect(m).toBeGreaterThan(12); // a quarter of the way: Halcyon has most
    expect(swapped).toEqual({ soundA: S, soundB: H, splitA: 23 - m, video: expect.any(Number) });
    // At the Sparrow end, every pip is Sparrow's, which now sits in A.
    const host = h.renderer.host;
    expect(h.gov.soundChips).toMatchObject({ soundA: S, soundB: H });
    expect(host.shareA).toBe(23);
  }, 90_000);
});

describe('migration across Threshold: the real Governor → ring → host path', () => {
  /** A pair Halcyon (5) ↔ Sparrow (1); voices of both routes running; Threshold walked by hooks. */
  function crossing(path: number[], beatsEach = 8) {
    const h = new Harness({ slot: 5, pinChip: false, log: true });
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    b.mass(1.5, 0.3, -0.2, 0.07);
    b.intent(2, Intent.setThresholdPair, [5, 1]);
    let split = 23;
    let bad = 0;
    const seen: number[] = [];
    const hooks = [];
    for (let i = 0; i < path.length; i++) hooks.push({ beat: 8 + i * beatsEach, fn: (x: Harness) => x.core.intent(Intent.setMacro, -1, [Macro.Threshold, path[i]]) });
    // Every sixteenth: exactly 23, on both the report and the pools; and a pip at a time.
    const span = 8 + path.length * beatsEach + 8;
    for (let k = 0; k < span * 16; k++) {
      hooks.push({
        beat: k / 16,
        fn: (x: Harness) => {
          const host = x.renderer.host;
          const rep = host.report;
          if (pool(host.chip).n + (host.chipB ? pool(host.chipB).n : 0) !== 23) bad++;
          if (!pool(host.chip).conserved() || (host.chipB && !pool(host.chipB).conserved())) bad++;
          const p = pipSplit(rep);
          if (p.a + p.b !== 23 || (rep[RH.seq] > 0 && host.chipB && Math.abs(p.a - rep[RH.splitA]) > 0)) bad++;
          const now = host.shareA;
          if (now !== split) seen.push(now);
          split = now;
        },
      });
    }
    const r = h.run(b.build(), Math.ceil(span / 4), 0, hooks);
    return { h, r, bad, seen };
  }

  it('there and back: both chips seated, pips walk, 23 always, and no voice stuck at either end', () => {
    const { h, r, bad, seen } = crossing([0.25, 0.5, 0.75, 1, 0.5, 0], 8);
    const host = h.renderer.host;
    expect(r.exceptions).toEqual([]);
    expect(r.nonFinite).toBe(0);
    expect(r.conservationFailures).toBe(0);
    expect(bad).toBe(0);
    expect(r.lostVoices).toBe(0);
    expect(host.report[RH.chipB]).toBe(S);
    // It went all the way, in both directions, and came home.
    expect(seen).toContain(0);
    expect(seen).toContain(12);
    expect(seen.at(-1)).toBe(23);
    expect(host.shareA).toBe(23);
    // Home: every unit on the first chip's side, and nothing left on the far chip but what has rung out.
    const b = host.chipB as Pooled;
    expect(b.unitsInUse()).toBe(0);
    expect(pool(b).n).toBe(0);
    expect(r.kicksHeard).toBeGreaterThan(0);
  }, 120_000);

  it('halfway, both chips are on half a budget, each holding its own kinds', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: true });
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.mass(1, -0.3, 0.2, 0.06);
    b.intent(2, Intent.setThresholdPair, [5, 1]);
    b.macro(8, Macro.Threshold, 0.5);
    let anchor = -1;
    const r = h.run(b.build(), 6, 0, [{ beat: 22, fn: (x) => (anchor = x.gov.anchor) }]);
    expect(r.conservationFailures).toBe(0);
    const host = h.renderer.host;
    expect(Math.abs(host.shareA - 11.5)).toBeLessThanOrEqual(0.5);
    expect(pool(host.chip).cfg.pressureFree).toBeLessThan((host.chip as Pooled).desc.pressureFree);
    expect(anchor).toBeGreaterThanOrEqual(0);
    expect((host.chip as Pooled).has(anchor)).toBe(true);
  }, 60_000);

  it('at the far end every voice is on the far chip, and a Threshold jump still moves one pip at a time', () => {
    const { h, r, seen } = crossing([1], 16);
    const host = h.renderer.host;
    expect(host.shareA).toBe(0);
    expect((host.chip as Pooled).unitsInUse()).toBe(0);
    expect(r.conservationFailures).toBe(0);
    if (h.gov.anchor >= 0) expect((host.chipB as Pooled).has(h.gov.anchor)).toBe(true);
    // The hook samples every sixteenth, so a pip each 40 ms shows as a small step.
    let biggest = 0;
    for (let i = 1; i < seen.length; i++) biggest = Math.max(biggest, Math.abs(seen[i] - seen[i - 1]));
    const beat = h.core.transport.samplesPerBeat / SR;
    expect(biggest).toBeLessThanOrEqual(Math.ceil(beat / 16 / 0.04) + 1);
  }, 90_000);

  it('Corruption of the Threshold byte moves nothing: the split follows the Clean Image (rule 9)', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: false });
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.intent(1, Intent.setThresholdPair, [5, 1]);
    b.macro(6, Macro.Threshold, 0.5);
    let after = -1;
    h.run(b.build(), 5, 0, [
      { beat: 14, fn: (x) => (x.renderer.wm.mem[L.threshold] = 255) }, // damage live memory only
      { beat: 19, fn: (x) => (after = x.gov.soundChips.splitA) },
    ]);
    expect(Math.abs(after - 11.5)).toBeLessThanOrEqual(0.5);
  }, 60_000);

  it('a restored Cartridge with a pair, saved mid-crossing, comes back on the right split', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: false });
    h.core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.5]);
    h.core.runUntil(4800);
    h.gov.restoreChips([{ id: H, pinned: false }, { id: S, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 1, 0);
    h.gov.restoreThresholdPair(5, 1, false);
    const c = h.gov.soundChips;
    expect([c.soundA, c.soundB]).toEqual([H, S]);
    expect(Math.abs(c.splitA - 11.5)).toBeLessThanOrEqual(0.5);
    // And an older Cartridge, one chip and a pair: untouched until Threshold moves.
    const old = new Harness({ slot: 5, pinChip: false, log: false });
    old.gov.restoreChips([{ id: S, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 16, 0);
    old.gov.restoreThresholdPair(5, 1, false);
    expect(old.gov.soundChips.soundA).toBe(S);
    expect(old.gov.soundChips.soundB).toBe(-1);
  });
});

describe('Console chimes are data', () => {
  it('eight Consoles, each with its own chime that fits; no Console gets the default', () => {
    expect(CONSOLES.length).toBe(8);
    expect(new Set(CONSOLES.map((c) => c.chime)).size).toBe(8);
    for (const c of CONSOLES) expect(consoleFor(c.sound, c.video)).toBe(c);
    expect(chimeForConsole(H, VideoChipId.Glyph)).toBe(0);
    for (const c of CHIMES) {
      expect(c.notes.length).toBeLessThanOrEqual(MAX_CHIME_NOTES);
      expect(c.level).toBeLessThan(0.5);
    }
  });

  for (const row of [0, ...CONSOLES.map((c) => c.chime)]) {
    it(`row ${row} sounds on either chip and leaves no voices or units behind`, () => {
      for (const chip of [H, S]) {
        const r = renderer(H);
        r.host.applyNow(Op.installChip, -1, 0, chip === H ? S : H, 23);
        r.render(1); // the first swap's own chime and tail
        r.host.applyNow(Op.installChip, -1, 0, chip, 23, 0, row);
        const { left } = r.render(0.9);
        let peak = 0;
        for (const v of left) peak = Math.max(peak, Math.abs(v));
        expect(peak).toBeGreaterThan(0.005);
        r.render(1.5);
        expect((r.host.chip as Pooled).unitsInUse()).toBe(0);
      }
    });
  }

  it('the Governor sends the Console’s row on a swap', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: true });
    h.gov.loadDimensionNow(1, 0); // Sparrow, but Silt isn't built: Nebula, so the default
    const row = h.tee.log.filter((e) => e[0] === Op.installChip).at(-1)!;
    expect(row[3]).toBe(0); // socket
    expect(row[4]).toBe(S);
    expect(row[7]).toBe(chimeForConsole(S, h.gov.soundChips.video));
  });

});

describe('budget (24): two chips, everything sounding', () => {
  it('stress mode on Halcyon + Sparrow at a typical and a spread split renders at ≥ 2× real time', () => {
    for (const split of [16, 12]) {
      const r = renderer();
      r.host.applyNow(Op.installChip, -1, 1, S, split);
      r.writer.system(0, Op.stress, -1, 1);
      r.render(0.3);
      const secs = 4;
      const t0 = performance.now();
      r.render(secs);
      const ms = performance.now() - t0;
      const factor = (secs * 1000) / ms;
      console.log(`[bench] Daughterboard stress, Halcyon ${split} + Sparrow ${23 - split}: ${factor.toFixed(1)}× real time (${ms.toFixed(0)} ms for ${secs} s; loadavg ${loadavg()[0].toFixed(2)})`);
      expect(pool(r.host.chip).n + pool(r.host.chipB).n).toBe(23);
      expect(factor).toBeGreaterThan(2);
    }
  }, 60_000);
});

describe('the Cross-Bus: data, over the real path', () => {
  it('names the pairings 15 lists for built chips, and nothing for the rest', () => {
    expect(crossBusFor(SoundChipId.Mnemosyne, VideoChipId.Nebula)).toMatchObject({ kind: 'read' });
    expect(crossBusFor(SoundChipId.Mnemosyne, VideoChipId.Glyph)).toMatchObject({ start: 0x7000, end: 0x7800, kind: 'read' });
    expect(crossBusFor(SoundChipId.Dust, VideoChipId.Glyph)).toMatchObject({ start: 0x7000, kind: 'read' });
    expect(crossBusFor(SoundChipId.Psalm, VideoChipId.Glyph)).toMatchObject({ kind: 'write', start: CROSS_TEXT_BASE });
    expect(crossBusFor(SoundChipId.Psalm, VideoChipId.Nebula)).toBe(null);
    expect(crossBusFor(H, VideoChipId.Glyph)).toBe(null);
  });

  it('every link stays in Working Memory, clear of the sound tables and Clean-Image-only state', () => {
    for (const row of CROSS_BUS) {
      for (const v of [VideoChipId.Nebula, VideoChipId.Glyph, VideoChipId.Prism]) {
        const l = crossBusFor(row.sound, v);
        if (!l) continue;
        expect(l.start).toBeGreaterThanOrEqual(0x6000);
        expect(l.end).toBeLessThanOrEqual(0x10000);
        expect(l.end).toBeGreaterThan(l.start);
      }
    }
  });

  it('a seated chip gets the window from the Governor, on its sample; a chip with no link is closed', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: true });
    const host = h.renderer.host;
    h.gov.restoreChips([{ id: SoundChipId.Dust, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 16, 0);
    const ops = () => h.tee.log.filter((e) => e[0] === SocketOp.crossBus).map((e) => e.slice(3, 6));
    expect(ops().at(-1)).toEqual([0, 0x6000, 0x6c00]);
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.intent(1, Intent.installChip, [1, SoundChipId.Mnemosyne]);
    b.intent(5, Intent.installChip, [1, H]);
    h.run(b.build(), 3);
    expect(host.chipId).toBe(SoundChipId.Dust);
    expect(host.chipIdB).toBe(H);
    const dust = host.chip as unknown as { cbStart: number; cbAmount: number };
    expect(dust.cbStart).toBe(0x6000);
    expect(dust.cbAmount).toBeGreaterThan(0);
    // Socket B's Mnemosyne was given the window; Halcyon, which has no link, closed it.
    const b1 = ops().filter((o) => o[0] === 1);
    expect(b1.some((o) => o[1] === 0x6000)).toBe(true);
    expect(b1.at(-1)![1]).toBe(-1);
  }, 60_000);
});
