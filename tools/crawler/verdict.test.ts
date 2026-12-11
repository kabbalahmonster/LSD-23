/**
 * The Combo Crawler's checks (24 §The Combo Crawler), each at its threshold: a passing combination passes,
 * and each failure in the table fails it with its own tag. Synthetic results, so it runs in milliseconds;
 * tools/crawler/harness.test.ts covers the measurements behind them.
 */
import { describe, it, expect } from 'vitest';
import { check, checkParkOff, SILENT_LUFS, WALL_LU } from './verdict';
import { CEILING, type HarnessResult, type CorruptionRow } from './harness';

function ok(): HarnessResult {
  return {
    exceptions: [],
    nonFinite: 0,
    peak: 0.8,
    conservationFailures: 0,
    sustainViolations: 0,
    lostVoices: 0,
    unitsAtEnd: 0,
    governorVoicesAtEnd: 0,
    lufs: -16,
    patternHasKick: true,
    keeper: { ok: true },
    loudnessRange: 4,
    maxPressure: 4,
    keeperKicksHeard: 10,
    crushKicks: 4,
    crushKicksHeard: 4,
  } as unknown as HarnessResult;
}
const corr = (stage: number, o: Partial<CorruptionRow> = {}): CorruptionRow => ({ stage, result: ok(), damageAfterReseat: 0, damageAtEnd: 0, tailLufs: -18, ...o }) as CorruptionRow;
const run = (r: Partial<HarnessResult> = {}, crowd: Partial<HarnessResult> = {}, c: CorruptionRow[] = [1, 2, 3, 4, 5].map((s) => corr(s))) =>
  check({ ...ok(), ...r } as HarnessResult, { ...ok(), ...crowd } as HarnessResult, c);

describe('Combo Crawler verdict (24)', () => {
  it('a good combination passes', () => {
    expect(run()).toEqual([]);
  });

  it('Runs: any exception fails, in the standard, crowded or a Corruption rerun', () => {
    expect(run({ exceptions: ['boom'] })).toContain('exception');
    expect(run({}, { exceptions: ['boom'] })).toContain('exception');
    expect(run({}, {}, [corr(3, { result: { ...ok(), exceptions: ['x'] } as HarnessResult })])).toContain('c3:exception');
  });

  it('Audio valid: non-finite values, or the ceiling breached', () => {
    expect(run({ nonFinite: 1 })).toContain('non-finite');
    expect(run({ peak: CEILING + 1e-3 })).toContain('ceiling');
    expect(run({ peak: CEILING })).toEqual([]);
  });

  it(`Not silent: under ${SILENT_LUFS} LUFS fails; the kick role silent with K in the anchor fails`, () => {
    expect(run({ lufs: SILENT_LUFS - 0.1 })).toContain('silent');
    expect(run({ lufs: SILENT_LUFS + 0.1 })).not.toContain('silent');
    expect(run({ keeper: { ok: false } as HarnessResult['keeper'] })).toContain('kick-missing');
    expect(run({ keeper: { ok: false } as HarnessResult['keeper'], patternHasKick: false })).not.toContain('kick-missing');
  });

  it(`Not a wall: short-term loudness flat within ${WALL_LU} LU fails`, () => {
    expect(run({ loudnessRange: WALL_LU - 0.01 })).toContain('wall');
    expect(run({ loudnessRange: WALL_LU })).not.toContain('wall');
  });

  it('Conservation: any audit failure fails', () => {
    expect(run({ conservationFailures: 1 })).toContain('conservation');
    expect(run({}, { conservationFailures: 1 })).toContain('conservation');
  });

  it("Under Pressure: crowded must reach stage 4 and keep the Keeper's kick under Crush", () => {
    expect(run({}, { maxPressure: 3 })).toContain('no-crush');
    expect(run({}, { keeperKicksHeard: 0 })).toContain('keeper-lost');
    expect(run({}, { crushKicksHeard: 3 })).toContain('keeper-lost');
    expect(run({}, { crushKicks: 0 })).toContain('keeper-lost');
    expect(run({}, { crushKicksHeard: 3, patternHasKick: false })).not.toContain('keeper-lost');
  });

  it('Under Corruption: valid at each stage, clean again after a Reseat, and sounding after it', () => {
    expect(run({}, {}, [corr(2, { result: { ...ok(), nonFinite: 3 } as HarnessResult })])).toContain('c2:non-finite');
    expect(run({}, {}, [corr(4, { damageAfterReseat: 1 })])).toContain('c4:not-clean');
    expect(run({}, {}, [corr(5, { damageAtEnd: 2 })])).toContain('c5:dirty-after');
    expect(run({}, {}, [corr(1, { tailLufs: SILENT_LUFS - 1 })])).toContain('c1:silent-after');
  });

  it('leaks and lost voices are failures too', () => {
    expect(run({ unitsAtEnd: 1 })).toContain('leak');
    expect(run({ lostVoices: 1 })).toContain('lost-voice');
    expect(run({ sustainViolations: 1 })).toContain('sustain-order');
  });

  it('a voice whose object is gone is a leak; a living Visitor\'s voice is not', () => {
    expect(run({ unitsAtEnd: 1, governorVoicesAtEnd: 1, ownedVoicesAtEnd: 0 })).toContain('leak');
    expect(run({ unitsAtEnd: 1, governorVoicesAtEnd: 1, ownedVoicesAtEnd: 1 })).not.toContain('leak');
  });
  it('PARK off (the shipped default): the standard checks, tagged off:, and nothing from the crowded or Corruption runs', () => {
    expect(checkParkOff(ok())).toEqual([]);
    expect(checkParkOff({ ...ok(), lufs: -60 })).toEqual(expect.arrayContaining(['off:silent']));
    expect(checkParkOff({ ...ok(), loudnessRange: 0.5 })).toEqual(['off:wall']);
    expect(checkParkOff({ ...ok(), keeper: { ok: false } } as unknown as HarnessResult)).toEqual(['off:kick-missing']);
    expect(checkParkOff({ ...ok(), exceptions: ['boom'] })).toEqual(['off:exception']);
    expect(checkParkOff({ ...ok(), governorVoicesAtEnd: 2, ownedVoicesAtEnd: 0 } as unknown as HarnessResult)).toEqual(['off:leak']);
    expect(checkParkOff({ ...ok(), maxPressure: 1 })).toEqual([]); // crowding isn't its job
  });
});
