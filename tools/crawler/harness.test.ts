/**
 * Full-stack audits (real SimCore + Governor + socket host in lockstep): the Governor ↔ chip socket
 * rules end to end, Pressure 4 with the Keeper's kick, the Bang, rim memory, and a 23-Style smoke run.
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder, standardScript, crowdedScript, quietTailBars, QUIET_BARS, runCombo, runCorrupted, keeperVerdict, loudnessInSpec, CEILING, type HarnessResult, type KickCheck } from './harness';
import { Evt, Intent, Op, RF } from '../../src/core/protocol';
import { Kind, Role, ROLE_COUNT, ROLE_NAMES, SoundChipId } from '../../src/core/types';
import { DAC_BASE, DAC_PAGE } from '../../src/memory/map';

function expectValid(r: HarnessResult): void {
  expect(r.exceptions).toEqual([]);
  expect(r.nonFinite).toBe(0);
  expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
  expect(r.conservationFailures).toBe(0);
  expect(r.sustainViolations).toBe(0);
  expect(r.lostVoices).toBe(0);
  expect(r.dropped).toBe(0);
  expect(r.late).toBe(0);
}

describe('full stack: standard performance (Nursery, Halcyon)', () => {
  const h = new Harness({});
  // Measure apply lateness at the host: nothing may wait behind a future-timed request.
  const host = h.renderer.host;
  const orig = host.apply.bind(host);
  let lateApplies = 0;
  host.apply = (d: Float64Array, o: number) => {
    const t = d[o + RF.time];
    if (t >= 0 && host.frame - t > 128) lateApplies++;
    orig(d, o);
  };
  const r = h.run(standardScript(23), 23, 2);

  it('runs valid: finite, under the ceiling, conserved, every held voice sustained before its strike, none lost', () => {
    expectValid(r);
    expect(lateApplies).toBe(0);
  });
  it('every role is reachable and sounds', () => {
    const silent = r.rolePeak.map((p, i) => (p > 0.01 ? '' : ROLE_NAMES[i])).filter(Boolean);
    expect(silent).toEqual([]);
    expect(r.rolePeak.length).toBe(ROLE_COUNT);
  });
  it('the anchor kick is heard every time', () => {
    expect(r.kicks).toBeGreaterThan(40);
    expect(r.kicksHeard).toBe(r.kicks);
  });
  it('loudness lands near −16 LUFS', () => {
    expect(Math.abs(r.lufs + 16)).toBeLessThan(3);
    expect(r.loudnessRange).toBeGreaterThan(1); // not a wall
  });
  it('Panic leaks nothing: no units, chip voices or Governor voices left', () => {
    expect(r.unitsAtEnd).toBe(0);
    expect(r.chipVoicesAtEnd).toBe(0);
    expect(r.governorVoicesAtEnd).toBe(0);
  });
  it('Hold freezes and resumes the chip (one holdAll each way, sent by the Governor)', () => {
    const holds = r.log.filter((e) => e[0] === Op.holdAll).map((e) => e[3]);
    expect(holds).toEqual([1, 0]);
  });
  it('the Bang fires every held voice, a kick and a full-spectrum hit at one sample', () => {
    const tb = r.eventTimes.get(Evt.bang)![0];
    const at = r.log.filter((e) => e[0] === Op.strike && Math.abs(e[1] - tb) < 1);
    const roles = new Set(at.map((e) => e[3]));
    expect(roles.has(Role.Kick)).toBe(true);
    expect(roles.has(Role.Clang)).toBe(true);
    expect(roles.has(Role.Hat)).toBe(true);
    expect(roles.has(Role.Bass)).toBe(true); // held Masses fire too
    expect(at.length).toBeGreaterThan(5);
  });
  it('rim memory: the swallow captures its own pages, which then leak back on grid points through the Void', () => {
    // With PARK off (the default) matter moves, so more than one thing may fall in: each leak belongs to a capture.
    const cap = r.log.filter((e) => e[0] === Op.captureVoid);
    expect(cap.length).toBeGreaterThanOrEqual(1);
    for (const c of cap) expect(c[5]).toBe(2);
    const [, , voidId, , page, count] = cap[0];
    const leaks = r.log.filter((e) => e[0] === Op.playDac);
    expect(leaks.length).toBeGreaterThan(0);
    const tr = r.core.transport;
    for (const l of leaks) {
      expect(l[2]).toBe(voidId);
      const own = cap.filter((c) => c[2] === l[2] && l[1] > c[1] && l[1] <= c[1] + 2 * tr.samplesPerBar + 1 && (l[3] === c[4] || l[3] === c[4] + 1));
      expect(own.length).toBeGreaterThan(0);
      expect(Math.abs(tr.nextGrid(l[1] - 1) - l[1])).toBeLessThan(2); // on a grid point
    }
    // The captured pages hold sound (8-bit, centred on 128).
    const mem = r.renderer.wm.mem;
    let dev = 0;
    for (let i = 0; i < count * DAC_PAGE; i++) dev = Math.max(dev, Math.abs(mem[DAC_BASE + page * DAC_PAGE + i] - 128));
    expect(dev).toBeGreaterThan(2);
  });
  it('the Crunch macro reaches the chip (setCrunch)', () => {
    expect(r.log.some((e) => e[0] === Op.setCrunch)).toBe(true);
  });
});

describe('full stack: Pressure', () => {
  for (const leash of [0.33, 0.66]) {
    it(`crowded at Leash ${leash}: stage 4 is reached and the Keeper's kick is still heard under Crush`, () => {
      const r = new Harness({}).run(crowdedScript(leash), 12, 2);
      expectValid(r);
      expect(r.maxPressure).toBe(4);
      expect(r.patternHasKick).toBe(true);
      // At Groove the full Keeper holds through a long Crush. At Drift the half Keeper yields all but a
      // Thin share to the queue, which relieves the Crush itself (so it is brief) — the kick still plays.
      if (leash < 0.5) expect(r.crushKicks).toBeGreaterThan(0);
      expect(r.crushKicksHeard).toBe(r.crushKicks);
      expect(r.kicksHeard).toBe(r.kicks);
      expect(r.unitsAtEnd).toBe(0);
      expect(r.governorVoicesAtEnd).toBe(0);
    }, 120000);
  }
});

describe('full stack: full stop and resume', () => {
  it('a double Hold fades and resets; the next touch resumes and re-claims every held voice', () => {
    const b = new ScriptBuilder();
    b.tap(0, 0, 0).pulsar(0.25, 0, 0).mass(1, 0.3, 0.1, 0.06).string(2, -0.5, 0.2, -0.2, 0.25);
    b.intent(4, 21 /* hold */, []).intent(4.2, 21, []); // double press → full stop
    b.tap(12, 0.2, -0.2); // a touch resumes
    b.strikeNth(16, Kind.Mass, 0);
    const r = new Harness({}).run(b.build(), 6, 0);
    expectValid(r);
    expect(r.log.some((e) => e[0] === Op.fadeAll && e[3] > 0)).toBe(true);
    expect(r.log.some((e) => e[0] === Op.fadeAll && e[3] < 0)).toBe(true);
    // After the resume, the Mass voice exists on the chip again and sounds when struck.
    expect(r.rolePeak[Role.Bass]).toBeGreaterThan(0.01);
  }, 120000);
});

describe('Combo Crawler smoke: all 23 Styles on Halcyon', () => {
  it('every Style runs valid, not silent, with its kick', () => {
    const rows: string[] = ['slot style                 LUFS   peak  maxP kick'];
    const fails: string[] = [];
    for (let slot = 1; slot <= 23; slot++) {
      const r = runCombo(slot, SoundChipId.Halcyon, standardScript(8), 8, { log: true });
      const kick = r.patternHasKick ? (r.kicks > 0 && r.kicksHeard === r.kicks ? 'yes' : 'NO') : 'n/a';
      rows.push(`${String(slot).padStart(4)} ${r.style.padEnd(20)} ${r.lufs.toFixed(1).padStart(6)} ${r.peak.toFixed(3)} ${String(r.maxPressure).padStart(4)} ${kick}`);
      if (r.exceptions.length || r.nonFinite || r.peak > CEILING + 1e-6 || r.lufs < -50 || kick === 'NO' || r.conservationFailures || r.sustainViolations || r.lostVoices)
        fails.push(`${slot} ${r.style}: ${JSON.stringify({ exc: r.exceptions[0]?.slice(0, 200), nf: r.nonFinite, peak: r.peak, lufs: r.lufs, kick, cons: r.conservationFailures, sus: r.sustainViolations, lost: r.lostVoices })}`);
    }
    console.log(rows.join('\n'));
    expect(fails).toEqual([]);
  }, 600000);
});

describe('full stack on Sparrow', () => {
  it('standard performance: valid, every role sounds, the Keeper kick every time, no leak after Panic', () => {
    const r = new Harness({ chip: SoundChipId.Sparrow }).run(standardScript(23), 23, 2);
    expectValid(r);
    expect(r.chip).toBe(SoundChipId.Sparrow);
    expect(r.rolePeak.map((p, i) => (p > 0.01 ? '' : ROLE_NAMES[i])).filter(Boolean)).toEqual([]);
    // Below Feral the Keeper's kick is always heard; at Feral (beats 54–60) a kick may lose its cells.
    expect(r.keeperKicks).toBeGreaterThan(40);
    expect(r.keeperKicksHeard).toBe(r.keeperKicks);
    expect(r.kicksHeard).toBeGreaterThan(r.kicks - 4);
    expect(Math.abs(r.lufs + 16)).toBeLessThan(3);
    expect(r.loudnessRange).toBeGreaterThan(1);
    expect(r.unitsAtEnd).toBe(0);
    expect(r.governorVoicesAtEnd).toBe(0);
  }, 300000);
  it('crowded: Crush reached, the Keeper kick heard under it', () => {
    const r = new Harness({ chip: SoundChipId.Sparrow }).run(crowdedScript(0.33), 12, 2);
    expectValid(r);
    expect(r.maxPressure).toBe(4);
    expect(r.crushKicksHeard).toBe(r.crushKicks);
  }, 300000);
});

describe('Corruption rerun (real CorruptionEngine)', () => {
  for (const chip of [SoundChipId.Halcyon, SoundChipId.Sparrow]) {
    it(`stage 3 on chip ${chip}: valid, damage really lands, clean after a Reseat, sounding after it`, () => {
      const c = runCorrupted(5, chip, 3, 6, 3);
      expect(c.result.exceptions).toEqual([]);
      expect(c.result.nonFinite).toBe(0);
      expect(c.result.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      expect(c.result.conservationFailures).toBe(0);
      expect(c.writes).toBeGreaterThan(20);
      expect(c.damageAfterReseat).toBe(0);
      expect(c.damageAtEnd).toBe(0);
      expect(c.tailLufs).toBeGreaterThan(-50);
    }, 300000);
  }
});

describe('the loudness check (24: within 3 LU of target)', () => {
  it('passes at the edges and fails just past them, either way', () => {
    expect(loudnessInSpec(-16)).toBe(true);
    expect(loudnessInSpec(-19)).toBe(true);
    expect(loudnessInSpec(-13)).toBe(true);
    expect(loudnessInSpec(-19.1)).toBe(false);
    expect(loudnessInSpec(-12.9)).toBe(false);
    expect(loudnessInSpec(-120)).toBe(false);
  });
});

describe('the Keeper verdict (24 Not silent; 13: "the Keeper can be shaken" at Drift)', () => {
  const BAR = 96000;
  const kicks = (heard: string, shakable: boolean): KickCheck[] =>
    [...heard].map((c, i) => ({ t: (i * BAR) / 4, s: 1, crush: false, heard: c === 'H', keeper: true, shakable }));
  it('where Corruption cannot reach the Keeper, one lost kick fails', () => {
    expect(keeperVerdict(kicks('HHHH', false), BAR).ok).toBe(true);
    expect(keeperVerdict(kicks('HH-H', false), BAR).ok).toBe(false);
  });
  it('shaken at Drift: a brief loss passes', () => {
    expect(keeperVerdict(kicks('HHHHHH---HHHHHHHHHHH', true), BAR).ok).toBe(true);
  });
  it('the Session 3 failure still fails: nine kicks, then silence to the end', () => {
    const v = keeperVerdict(kicks('H'.repeat(9) + '-'.repeat(67), true), BAR);
    expect(v.ok).toBe(false);
    expect(v.longestSilentBars).toBeGreaterThan(2);
  });
  it('a long silence fails even when most kicks are heard', () => {
    expect(keeperVerdict(kicks('H'.repeat(60) + '-'.repeat(9) + 'H', true), BAR).ok).toBe(false);
  });
});

describe('a short crawl ends quietly (open issue 5: --bars 8 "leak")', () => {
  const PANIC = Intent.panic;
  it('at 23 bars (and 12 for the crowded run) quietEnd changes nothing', () => {
    expect(standardScript(23, 1, true)).toEqual(standardScript(23, 1));
    expect(standardScript(23, 0, true)).toEqual(standardScript(23, 0));
    expect(crowdedScript(0.33, 12, true)).toEqual(crowdedScript(0.33, 12));
    expect(quietTailBars(23)).toBe(0);
    // The Panic 3 bars before the end comes after the whole performance from 22 bars up.
    const last = Math.max(...standardScript(23).filter((s) => s.code !== PANIC).map((s) => s.beat));
    expect(22 * 4 - 12).toBeGreaterThanOrEqual(last);
    expect(quietTailBars(22)).toBe(0);
    expect(21 * 4 - 12).toBeLessThan(last);
    expect(quietTailBars(21)).toBe(QUIET_BARS);
  });
  it('at 8 bars the performance plays its 8 bars, then the Panic, and nothing starts after it', () => {
    const busy = standardScript(8);
    const quiet = standardScript(8, 1, true);
    expect(busy.find((s) => s.code === PANIC)!.beat).toBe(20); // the busy version panics mid-performance and plays on
    expect(busy.some((s) => s.beat > 20 && s.code !== PANIC)).toBe(true);
    expect(quiet.find((s) => s.code === PANIC)!.beat).toBe(32);
    expect(quiet.filter((s) => s.beat >= 32 && s.code !== PANIC)).toEqual([]);
    // Everything the busy version starts before beat 32 is kept, every gesture whole.
    const before = (sc: typeof busy) => sc.filter((s) => s.beat < 32 && s.code !== PANIC);
    expect(before(quiet)).toEqual(before(busy).filter((s) => !busy.some((t) => t.handle && t.handle === s.handle && t.beat >= 32)));
    expect(quietTailBars(8)).toBe(QUIET_BARS);
    const crowd = crowdedScript(0.33, 8, true);
    expect(crowd.filter((s) => s.beat >= 28 && s.code !== PANIC)).toEqual([]);
  });
  it('an 8-bar crawl run (slot 5, the audit F3 case) leaves no units, chip voices or Governor voices', () => {
    const r = runCombo(5, SoundChipId.Halcyon, standardScript(8, 1, true), 8, { log: true }, 2 + quietTailBars(8));
    expectValid(r);
    expect(r.unitsAtEnd).toBe(0);
    expect(r.chipVoicesAtEnd).toBe(0);
    expect(r.governorVoicesAtEnd).toBe(0);
    // The quiet bars added for that are left out of the (ungated) loudness, so it's judged as the 23-bar run's is.
    expect(loudnessInSpec(r.lufs)).toBe(true);
  }, 120000);
});
