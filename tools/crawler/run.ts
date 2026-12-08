/**
 * Combo Crawler (24 §The Combo Crawler): every Style × every built sound chip (Halcyon, Sparrow).
 * Per combination: the standard 23-bar performance, the crowded Pressure run, and a Corruption rerun
 * at each implemented stage (the real CorruptionEngine inside SimCore), each followed by a Reseat.
 *
 *   npm run crawl                              # all 23 Styles on every built chip
 *   npm run crawl -- --slots 1,5,16            # some Dimensions
 *   npm run crawl -- --chips sparrow           # one chip (key or id)
 *   npm run crawl -- --bars 8 --stages 3       # shorter; one Corruption stage
 *   npm run crawl -- --stages none --no-png    # skip the Corruption reruns / the contact sheets
 *
 * Checks (24): runs (no exception) · audio valid (finite, under the limiter ceiling) · not silent
 * (≥ −50 LUFS, and the kick heard every time the pattern has K) · not a wall (short-term loudness range
 * ≥ 1 LU) · conservation (units never exceed 23: the pool's own audit every quantum) · under Pressure
 * (crowded: stage 4 reached, the Keeper's kick still heard under Crush) · under Corruption (valid at each
 * stage, clean again after a Reseat, and sounding after it).
 *
 * Writes the table to stdout, `tools/crawler/out/crawl.json` and `crawl.md`, and one spectrogram
 * contact sheet per chip (`spectrograms-<chip>.png`, the standard run; failed tiles framed red).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { runCombo, runCorrupted, standardScript, crowdedScript, CEILING, type HarnessResult, type CorruptionRow } from './harness';
import { SOUND_CHIP_KEYS } from '../../src/core/types';
import { SOUND_CHIPS } from '../../src/chips/sound';
import { IMPLEMENTED_MAX_STAGE } from '../../src/memory/corruption';
import { spectrogram, contactSheet, type Tile } from './spectrogram';

const args = process.argv.slice(2);
const arg = (k: string): string | undefined => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const bars = Number(arg('--bars') ?? 23);
const corruptBars = Number(arg('--corrupt-bars') ?? 8);
const slots = (arg('--slots') ?? '').split(',').filter(Boolean).map(Number);
const slotList = slots.length ? slots : Array.from({ length: 23 }, (_, i) => i + 1);
const chipArg = (arg('--chips') ?? '').split(',').filter(Boolean);
const built = Object.keys(SOUND_CHIPS).map(Number).filter((id) => !!SOUND_CHIPS[id]);
const chips = chipArg.length ? built.filter((id) => chipArg.includes(String(id)) || chipArg.includes(SOUND_CHIP_KEYS[id])) : built;
const stagesArg = arg('--stages');
const stages =
  stagesArg === 'none' ? [] : stagesArg ? stagesArg.split(',').map(Number) : Array.from({ length: IMPLEMENTED_MAX_STAGE }, (_, i) => i + 1);
const png = !args.includes('--no-png');
const OUT = 'tools/crawler/out';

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
  corruption: string;
  rt: number;
  fails: string[];
}

function valid(x: HarnessResult, f: string[], tag = ''): void {
  if (x.exceptions.length) f.push(tag + 'exception');
  if (x.nonFinite) f.push(tag + 'non-finite');
  if (x.peak > CEILING + 1e-6) f.push(tag + 'ceiling');
  if (x.conservationFailures) f.push(tag + 'conservation');
}

function check(r: HarnessResult, crowd: HarnessResult, corr: CorruptionRow[]): string[] {
  const f: string[] = [];
  for (const x of [r, crowd]) {
    valid(x, f);
    if (x.sustainViolations) f.push('sustain-order');
    if (x.lostVoices) f.push('lost-voice');
    if (x.unitsAtEnd || x.governorVoicesAtEnd) f.push('leak');
  }
  if (r.lufs < -50) f.push('silent');
  // 24: the Keeper's kick must always be heard; at Feral the Keeper is off and a kick may lose its units.
  if (r.patternHasKick && (r.keeperKicks === 0 || r.keeperKicksHeard < r.keeperKicks)) f.push('kick-missing');
  if (r.loudnessRange < 1) f.push('wall');
  if (crowd.maxPressure < 4) f.push('no-crush');
  if (crowd.patternHasKick && crowd.crushKicksHeard < crowd.crushKicks) f.push('keeper-lost');
  for (const c of corr) {
    const tag = `c${c.stage}:`;
    valid(c.result, f, tag);
    if (c.damageAfterReseat !== 0) f.push(tag + 'not-clean');
    if (c.damageAtEnd !== 0) f.push(tag + 'dirty-after');
    if (c.tailLufs < -50) f.push(tag + 'silent-after');
  }
  return [...new Set(f)];
}

const rows: Row[] = [];
const tiles = new Map<number, Tile[]>();
const header = `slot style                chip       LUFS   peak  LRA  maxP crowdP        kick crushKick  corrupt    rt×  result`;
console.log(header);
const t0 = Date.now();
for (const chip of chips) {
  const key = SOUND_CHIP_KEYS[chip] ?? String(chip);
  tiles.set(chip, []);
  for (const slot of slotList) {
    const r = runCombo(slot, chip, standardScript(bars), bars, { log: true });
    const c = runCombo(slot, chip, crowdedScript(0.33, Math.min(12, bars)), Math.min(12, bars), { log: true });
    const corr = stages.map((st) => runCorrupted(slot, chip, st, corruptBars, 3, { log: false }));
    const feral = r.kicks - r.kicksHeard - (r.keeperKicks - r.keeperKicksHeard);
    const kick = r.patternHasKick ? `${r.kicksHeard}/${r.kicks}${feral > 0 ? ` (${feral}F)` : ''}` : 'n/a';
    const ck = c.patternHasKick ? `${c.crushKicksHeard}/${c.crushKicks}` : 'n/a';
    const fails = check(r, c, corr);
    const cs = corr.map((x) => `${x.stage}${fails.some((f) => f.startsWith(`c${x.stage}:`)) ? '✗' : '✓'}`).join('') || '-';
    const row: Row = {
      slot,
      style: r.style,
      chip: key,
      lufs: r.lufs,
      peak: r.peak,
      range: r.loudnessRange,
      maxPressure: r.maxPressure,
      crowdedPressure: c.maxPressure,
      kick,
      crushKick: ck,
      corruption: cs,
      rt: r.realtimeFactor,
      fails,
    };
    rows.push(row);
    if (png) tiles.get(chip)!.push({ label: `${slot} ${r.style.slice(0, 20)}`, spec: spectrogram(r.left, r.right, 48000), failed: fails.length > 0 });
    console.log(
      `${String(slot).padStart(4)} ${row.style.padEnd(20)} ${row.chip.padEnd(9)} ${row.lufs.toFixed(1).padStart(6)} ${row.peak.toFixed(3)} ${row.range.toFixed(1).padStart(4)} ${String(row.maxPressure).padStart(5)} ${String(row.crowdedPressure).padStart(6)} ${kick.padStart(11)} ${ck.padStart(9)} ${cs.padStart(8)} ${row.rt.toFixed(1).padStart(6)}  ${fails.length ? 'FAIL ' + fails.join(',') : 'ok'}`,
    );
  }
}
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/crawl.json`, JSON.stringify(rows, null, 1));
const md = [
  `# Combo Crawler`,
  ``,
  `${rows.length - rows.filter((r) => r.fails.length).length}/${rows.length} combinations pass. Standard run ${bars} bars; Corruption reruns at stages ${stages.join(', ') || 'none'} (${corruptBars} bars, Reseat, 3 clean bars).`,
  ``,
  `| Slot | Style | Chip | LUFS | Peak | LRA | Max P | Crowded P | Kick | Crush kick | Corruption | rt× | Result |`,
  `|---|---|---|---|---|---|---|---|---|---|---|---|---|`,
  ...rows.map(
    (r) =>
      `| ${r.slot} | ${r.style} | ${r.chip} | ${r.lufs.toFixed(1)} | ${r.peak.toFixed(3)} | ${r.range.toFixed(1)} | ${r.maxPressure} | ${r.crowdedPressure} | ${r.kick} | ${r.crushKick} | ${r.corruption} | ${r.rt.toFixed(1)} | ${r.fails.length ? 'FAIL ' + r.fails.join(', ') : 'ok'} |`,
  ),
  ``,
].join('\n');
writeFileSync(`${OUT}/crawl.md`, md);
if (png) {
  for (const [chip, t] of tiles) {
    if (!t.length) continue;
    const key = SOUND_CHIP_KEYS[chip] ?? String(chip);
    writeFileSync(`${OUT}/spectrograms-${key}.png`, contactSheet(`${key} - standard run, ${bars} bars`, t, 4));
  }
}
const failed = rows.filter((r) => r.fails.length);
console.log(`\n${rows.length - failed.length}/${rows.length} combinations pass (${((Date.now() - t0) / 1000).toFixed(0)} s).`);
process.exitCode = failed.length ? 1 : 0;
