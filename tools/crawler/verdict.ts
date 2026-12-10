/**
 * The Combo Crawler's verdict on one combination (24 §The Combo Crawler), kept apart from run.ts so it can
 * be unit-tested (tools/crawler/verdict.test.ts): runs · audio valid · not silent · loudness · the Keeper's
 * kick · not a wall · conservation · under Pressure · under Corruption.
 */
import { loudnessInSpec, CEILING, type HarnessResult, type CorruptionRow } from './harness';

/** Under this integrated loudness a render is silent (24: "Under −50 LUFS overall"). */
export const SILENT_LUFS = -50;
/** A short-term loudness range under this is a wall (24: "flat within 1 LU across the whole render"). */
export const WALL_LU = 1;

export function valid(x: HarnessResult, f: string[], tag = ''): void {
  if (x.exceptions.length) f.push(tag + 'exception');
  if (x.nonFinite) f.push(tag + 'non-finite');
  if (x.peak > CEILING + 1e-6) f.push(tag + 'ceiling');
  if (x.conservationFailures) f.push(tag + 'conservation');
}

export function check(r: HarnessResult, crowd: HarnessResult, corr: CorruptionRow[]): string[] {
  const f: string[] = [];
  for (const x of [r, crowd]) {
    valid(x, f);
    if (x.sustainViolations) f.push('sustain-order');
    if (x.lostVoices) f.push('lost-voice');
    // A leak is sound left behind by something gone. Voices of living matter (a Visitor arriving after the
    // Panic's quiet window) are fair; units with no voice at all are not.
    const orphans = x.governorVoicesAtEnd - (x.ownedVoicesAtEnd ?? 0);
    if (orphans > 0 || (x.unitsAtEnd > 0 && x.governorVoicesAtEnd === 0)) f.push('leak');
  }
  if (r.lufs < SILENT_LUFS) f.push('silent');
  if (!loudnessInSpec(r.lufs)) f.push('loudness');
  if (r.patternHasKick && !r.keeper.ok) f.push('kick-missing');
  if (r.loudnessRange < WALL_LU) f.push('wall');
  if (crowd.maxPressure < 4) f.push('no-crush');
  // 24: below Feral the Keeper's kick is still present when crowded, and every one under Crush is heard.
  if (crowd.patternHasKick && (crowd.keeperKicksHeard === 0 || crowd.crushKicks === 0 || crowd.crushKicksHeard < crowd.crushKicks)) f.push('keeper-lost');
  for (const c of corr) {
    const tag = `c${c.stage}:`;
    valid(c.result, f, tag);
    if (c.damageAfterReseat !== 0) f.push(tag + 'not-clean');
    if (c.damageAtEnd !== 0) f.push(tag + 'dirty-after');
    if (c.tailLufs < SILENT_LUFS) f.push(tag + 'silent-after');
  }
  return [...new Set(f)];
}
