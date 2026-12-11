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

/** Checks every run gets: valid, Sustain before Strike, no lost voices, no leak. */
function voices(x: HarnessResult, f: string[], tag = ''): void {
  valid(x, f, tag);
  if (x.sustainViolations) f.push(tag + 'sustain-order');
  if (x.lostVoices) f.push(tag + 'lost-voice');
  // A leak is sound left behind by something gone. Voices of living matter (a Visitor arriving after the
  // Panic's quiet window) are fair; units with no voice at all are not.
  const orphans = x.governorVoicesAtEnd - (x.ownedVoicesAtEnd ?? 0);
  if (orphans > 0 || (x.unitsAtEnd > 0 && x.governorVoicesAtEnd === 0)) f.push(tag + 'leak');
}

/** The standard performance's own checks: not silent, loudness, the Keeper's kick, not a wall. */
function standard(r: HarnessResult, f: string[], tag = ''): void {
  if (r.lufs < SILENT_LUFS) f.push(tag + 'silent');
  if (!loudnessInSpec(r.lufs)) f.push(tag + 'loudness');
  if (r.patternHasKick && !r.keeper.ok) f.push(tag + 'kick-missing');
  if (r.loudnessRange < WALL_LU) f.push(tag + 'wall');
}

/**
 * The standard performance with PARK off (D59, the shipped default), folded into the same crawl: every check the
 * PARK-on standard run gets, tagged `off:`. (The crowded and Corruption runs pin PARK on, so they aren't repeated.)
 */
export function checkParkOff(r: HarnessResult): string[] {
  const f: string[] = [];
  voices(r, f, 'off:');
  standard(r, f, 'off:');
  return [...new Set(f)];
}

export function check(r: HarnessResult, crowd: HarnessResult, corr: CorruptionRow[]): string[] {
  const f: string[] = [];
  for (const x of [r, crowd]) voices(x, f);
  standard(r, f);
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
