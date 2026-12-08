/**
 * Combo Crawler (24 §The Combo Crawler), Session 2 seed: every Style × every built sound chip, the
 * standard 23-bar performance plus the crowded Pressure run, checked and tabulated.
 *
 *   npm run crawl                       # all 23 Styles on every built chip
 *   npm run crawl -- --slots 1,5,16     # some Dimensions
 *   npm run crawl -- --bars 8           # shorter
 *
 * Writes the table to stdout and `tools/crawler/out/crawl.json`. Spectrogram contact sheets and the
 * Corruption reruns arrive with the Phase 3 crawler.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { runCombo, standardScript, crowdedScript, CEILING, type HarnessResult } from './harness';
import { SOUND_CHIP_KEYS, SoundChipId } from '../../src/core/types';
import { SOUND_CHIPS } from '../../src/chips/sound';

const args = process.argv.slice(2);
const arg = (k: string): string | undefined => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const bars = Number(arg('--bars') ?? 23);
const slots = (arg('--slots') ?? '').split(',').filter(Boolean).map(Number);
const slotList = slots.length ? slots : Array.from({ length: 23 }, (_, i) => i + 1);
const chips = Object.keys(SOUND_CHIPS).map(Number).filter((id) => !!SOUND_CHIPS[id]);
void SoundChipId;

interface Row {
  slot: number;
  style: string;
  chip: string;
  lufs: number;
  peak: number;
  range: number;
  maxPressure: number;
  crowdedPressure: number;
  kick: string;
  crushKick: string;
  rt: number;
  fails: string[];
}

function check(r: HarnessResult, crowd: HarnessResult): string[] {
  const f: string[] = [];
  for (const x of [r, crowd]) {
    if (x.exceptions.length) f.push('exception');
    if (x.nonFinite) f.push('non-finite');
    if (x.peak > CEILING + 1e-6) f.push('ceiling');
    if (x.conservationFailures) f.push('conservation');
    if (x.sustainViolations) f.push('sustain-order');
    if (x.lostVoices) f.push('lost-voice');
    if (x.unitsAtEnd || x.governorVoicesAtEnd) f.push('leak');
  }
  if (r.lufs < -50) f.push('silent');
  if (r.patternHasKick && r.kicksHeard < r.kicks) f.push('kick-missing');
  if (r.loudnessRange < 1) f.push('wall');
  if (crowd.maxPressure < 4) f.push('no-crush');
  if (crowd.patternHasKick && crowd.crushKicksHeard < crowd.crushKicks) f.push('keeper-lost');
  return [...new Set(f)];
}

const rows: Row[] = [];
console.log(`slot style                chip      LUFS   peak  LRA  maxP crowdP kick crushKick  rt×  result`);
for (const chip of chips) {
  for (const slot of slotList) {
    const r = runCombo(slot, chip, standardScript(bars), bars, { log: true });
    const c = runCombo(slot, chip, crowdedScript(0.33, Math.min(12, bars)), Math.min(12, bars), { log: true });
    const kick = r.patternHasKick ? `${r.kicksHeard}/${r.kicks}` : 'n/a';
    const ck = c.patternHasKick ? `${c.crushKicksHeard}/${c.crushKicks}` : 'n/a';
    const fails = check(r, c);
    const row: Row = {
      slot,
      style: r.style,
      chip: SOUND_CHIP_KEYS[r.chip] ?? String(r.chip),
      lufs: r.lufs,
      peak: r.peak,
      range: r.loudnessRange,
      maxPressure: r.maxPressure,
      crowdedPressure: c.maxPressure,
      kick,
      crushKick: ck,
      rt: r.realtimeFactor,
      fails,
    };
    rows.push(row);
    console.log(
      `${String(slot).padStart(4)} ${row.style.padEnd(20)} ${row.chip.padEnd(8)} ${row.lufs.toFixed(1).padStart(6)} ${row.peak.toFixed(3)} ${row.range.toFixed(1).padStart(4)} ${String(row.maxPressure).padStart(5)} ${String(row.crowdedPressure).padStart(6)} ${kick.padStart(6)} ${ck.padStart(8)} ${row.rt.toFixed(1).padStart(5)}  ${fails.length ? 'FAIL ' + fails.join(',') : 'ok'}`,
    );
  }
}
mkdirSync('tools/crawler/out', { recursive: true });
writeFileSync('tools/crawler/out/crawl.json', JSON.stringify(rows, null, 1));
const failed = rows.filter((r) => r.fails.length);
console.log(`\n${rows.length - failed.length}/${rows.length} combinations pass.`);
process.exitCode = failed.length ? 1 : 0;
