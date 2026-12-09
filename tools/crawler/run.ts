/**
 * Combo Crawler (24 §The Combo Crawler): every Style × every built sound chip (Halcyon, Sparrow).
 * Per combination: the standard 23-bar performance, the crowded Pressure run, and a Corruption rerun
 * at each implemented stage (the real CorruptionEngine inside SimCore), each followed by a Reseat.
 *
 *   npm run crawl                              # all 23 Styles on every built chip, from scratch
 *   npm run crawl -- --resume                  # carry on: skip combinations already done with these settings
 *   npm run crawl -- --chips sparrow --resume  # one chip (key or id); run one per chip to use two cores
 *   npm run crawl -- --slots 19,6,23           # some Styles (by Dimension slot); other rows are kept
 *   npm run crawl -- --bars 8 --stages 3       # shorter; one Corruption stage
 *   npm run crawl -- --stages none --no-png    # skip the Corruption reruns / the contact sheets
 *   npm run crawl -- --report                  # no rendering: rebuild the outputs from the rows on disk
 *   npm run crawl -- --daughterboard           # only the Daughterboard samples (24), a table on the console
 *
 * Each combination is written to `tools/crawler/out/rows/` as soon as it's done, and crawl.json, crawl.md and
 * the contact sheets are rebuilt from whatever rows exist, so a stopped crawl loses at most one combination and
 * filtered runs add to the table instead of replacing it. A plain `npm run crawl` starts by clearing the rows.
 *
 * Checks (24): runs (no exception) · audio valid (finite, under the limiter ceiling) · not silent
 * (≥ −50 LUFS) · loudness (the standard run within 3 LU of the −16 target) · the Keeper's kick (below) · not a wall (short-term loudness range ≥ 1 LU) · conservation
 * (units never exceed 23: the pool's own audit every quantum) · under Pressure (crowded: stage 4 reached, the
 * Keeper's kick present and heard under Crush) · under Corruption (valid at each stage, clean again after a
 * Reseat, and sounding after it).
 *
 * The Keeper's kick: where Corruption can't reach it, every kick must be heard. At Drift or looser with Corruption
 * running (13: "the Keeper can be shaken") it may lose kicks, but ≥ 75 % must be heard with no silence of 2 bars or
 * more. At Feral there's no Keeper, and a lost kick is only counted (the F in the Kick column; S = shaken).
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { auditDaughterboard, daughterboardSamples, runCombo, runCorrupted, standardScript, crowdedScript, loudnessInSpec, CEILING, type HarnessResult, type CorruptionRow } from './harness';
import { SOUND_CHIP_KEYS } from '../../src/core/types';
import { SOUND_CHIPS } from '../../src/chips/sound';
import { IMPLEMENTED_MAX_STAGE } from '../../src/memory/corruption';
import { spectrogram, contactSheet, type Spectrogram, type Tile } from './spectrogram';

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
const resume = args.includes('--resume');
const reportOnly = args.includes('--report');
const OUT = 'tools/crawler/out';
const ROWS = `${OUT}/rows`;
const settings = `bars ${bars}, Corruption stages ${stages.join(' ') || 'none'} (${corruptBars} bars)`;

interface Row {
  slot: number;
  style: string;
  chip: string;
  chipId: number;
  settings: string;
  lufs: number;
  peak: number;
  range: number;
  maxPressure: number;
  crowdedPressure: number;
  kick: string;
  keeper: { protectedKicks: number; protectedHeard: number; shakenKicks: number; shakenHeard: number; longestSilentBars: number };
  crushKick: string;
  corruption: string;
  rt: number;
  fails: string[];
}
const rowName = (chip: number, slot: number) => `${String(chip)}-${String(slot).padStart(2, '0')}`;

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
  if (!loudnessInSpec(r.lufs)) f.push('loudness');
  if (r.patternHasKick && !r.keeper.ok) f.push('kick-missing');
  if (r.loudnessRange < 1) f.push('wall');
  if (crowd.maxPressure < 4) f.push('no-crush');
  // 24: below Feral the Keeper's kick is still present when crowded, and every one under Crush is heard.
  if (crowd.patternHasKick && (crowd.keeperKicksHeard === 0 || crowd.crushKicks === 0 || crowd.crushKicksHeard < crowd.crushKicks)) f.push('keeper-lost');
  for (const c of corr) {
    const tag = `c${c.stage}:`;
    valid(c.result, f, tag);
    if (c.damageAfterReseat !== 0) f.push(tag + 'not-clean');
    if (c.damageAtEnd !== 0) f.push(tag + 'dirty-after');
    if (c.tailLufs < -50) f.push(tag + 'silent-after');
  }
  return [...new Set(f)];
}

function atomicWrite(path: string, data: string | Uint8Array): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

function loadRows(): Row[] {
  const out: Row[] = [];
  for (const f of readdirSync(ROWS)) {
    if (!f.endsWith('.json')) continue;
    try {
      out.push(JSON.parse(readFileSync(`${ROWS}/${f}`, 'utf8')) as Row);
    } catch {
      // Being written by another crawl process: the next report picks it up.
    }
  }
  return out.sort((a, b) => a.chipId - b.chipId || a.slot - b.slot);
}

function loadTile(r: Row): Tile | null {
  try {
    const b = readFileSync(`${ROWS}/${rowName(r.chipId, r.slot)}.tile`);
    const w = b.readUInt32LE(0);
    const h = b.readUInt32LE(4);
    const v = new Float32Array(w * h);
    for (let i = 0; i < v.length; i++) v[i] = b[8 + i] / 255;
    return { label: `${r.slot} ${r.style.slice(0, 20)}`, spec: { w, h, v }, failed: r.fails.length > 0 };
  } catch {
    return null;
  }
}

function saveTile(chip: number, slot: number, s: Spectrogram): void {
  const b = Buffer.alloc(8 + s.v.length);
  b.writeUInt32LE(s.w, 0);
  b.writeUInt32LE(s.h, 4);
  for (let i = 0; i < s.v.length; i++) b[8 + i] = Math.round(Math.max(0, Math.min(1, s.v[i])) * 255);
  atomicWrite(`${ROWS}/${rowName(chip, slot)}.tile`, b);
}

/** crawl.json, crawl.md and the contact sheets, from every row on disk. */
function writeOutputs(sheets: boolean): Row[] {
  const rows = loadRows();
  atomicWrite(`${OUT}/crawl.json`, JSON.stringify(rows, null, 1));
  const pass = (l: Row[]) => l.filter((r) => !r.fails.length).length;
  const ids = [...new Set(rows.map((r) => r.chipId))];
  const all = [...new Set(rows.map((r) => r.settings))];
  const expected = 23 * built.length;
  const md = [
    `# Combo Crawler`,
    ``,
    `${pass(rows)}/${rows.length} combinations pass${rows.length < expected ? ` (${rows.length} of ${expected} crawled so far)` : ''}: ${ids.map((id) => {
      const l = rows.filter((r) => r.chipId === id);
      return `${l[0].chip} ${pass(l)}/${l.length}`;
    }).join(', ')}.`,
    ``,
    `Settings: ${all.join('; ') || settings}, each with a Reseat and 3 clean bars. Kick: heard/requested; S = lost to Corruption shaking the Keeper at Drift, F = lost at Feral (no Keeper).`,
    ``,
    `| Slot | Style | Chip | LUFS | Peak | LRA | Max P | Crowded P | Kick | Crush kick | Corruption | rt× | Result |`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|---|`,
    ...rows.map(
      (r) =>
        `| ${r.slot} | ${r.style} | ${r.chip} | ${r.lufs.toFixed(1)} | ${r.peak.toFixed(3)} | ${r.range.toFixed(1)} | ${r.maxPressure} | ${r.crowdedPressure} | ${r.kick} | ${r.crushKick} | ${r.corruption} | ${r.rt.toFixed(1)} | ${r.fails.length ? 'FAIL ' + r.fails.join(', ') : 'ok'} |`,
    ),
    ``,
  ].join('\n');
  atomicWrite(`${OUT}/crawl.md`, md);
  if (sheets) {
    for (const id of ids) {
      const l = rows.filter((r) => r.chipId === id);
      const tiles = l.map(loadTile).filter((t): t is Tile => !!t);
      if (tiles.length) atomicWrite(`${OUT}/spectrograms-${l[0].chip}.png`, contactSheet(`${l[0].chip} - standard run, ${tiles.length} Styles`, tiles, 4));
    }
  }
  return rows;
}

if (args.includes('--daughterboard')) {
  let failed = 0;
  console.log(`slot A+B@split                 LUFS   peak maxP crowdP  rt×  result`);
  for (const d of daughterboardSamples(built)) {
    const { fails, standard: r, crowded: c } = auditDaughterboard(d, bars);
    if (fails.length) failed++;
    console.log(`${String(d.slot).padStart(4)} ${`${SOUND_CHIP_KEYS[d.a]}+${SOUND_CHIP_KEYS[d.b]}@${d.split}`.padEnd(24)} ${r.lufs.toFixed(1).padStart(6)} ${r.peak.toFixed(3)} ${String(r.maxPressure).padStart(4)} ${String(c.maxPressure).padStart(6)} ${r.realtimeFactor.toFixed(1).padStart(4)}  ${fails.length ? 'FAIL ' + fails.join(',') : 'ok'}`);
  }
  process.exit(failed ? 1 : 0);
}

// A plain full crawl starts clean; a filtered or resumed one adds to what's there.
if (!resume && !reportOnly && !chipArg.length && !slots.length) rmSync(ROWS, { recursive: true, force: true });
mkdirSync(ROWS, { recursive: true });

if (reportOnly) {
  const rows = writeOutputs(png);
  console.log(`${rows.filter((r) => !r.fails.length).length}/${rows.length} combinations pass.`);
  process.exit(0);
}

console.log(`slot style                chip       LUFS   peak  LRA  maxP crowdP        kick crushKick  corrupt    rt×  result`);
const t0 = Date.now();
let failedHere = 0;
let doneHere = 0;
for (const chip of chips) {
  const key = SOUND_CHIP_KEYS[chip] ?? String(chip);
  for (const slot of slotList) {
    if (resume) {
      try {
        const old = JSON.parse(readFileSync(`${ROWS}/${rowName(chip, slot)}.json`, 'utf8')) as Row;
        if (old.settings === settings) continue;
      } catch {
        // Not done yet.
      }
    }
    const r = runCombo(slot, chip, standardScript(bars), bars, { log: true });
    const c = runCombo(slot, chip, crowdedScript(0.33, Math.min(12, bars)), Math.min(12, bars), { log: true });
    const corr = stages.map((st) => runCorrupted(slot, chip, st, corruptBars, 3, { log: false }));
    const lostF = r.kicks - r.keeperKicks - (r.kicksHeard - r.keeperKicksHeard);
    const lostS = r.keeper.shakenKicks - r.keeper.shakenHeard;
    const notes = [lostS > 0 ? `${lostS}S` : '', lostF > 0 ? `${lostF}F` : ''].filter(Boolean).join(' ');
    const kick = r.patternHasKick ? `${r.kicksHeard}/${r.kicks}${notes ? ` (${notes})` : ''}` : 'n/a';
    const ck = c.patternHasKick ? `${c.crushKicksHeard}/${c.crushKicks}` : 'n/a';
    const fails = check(r, c, corr);
    const cs = corr.map((x) => `${x.stage}${fails.some((f) => f.startsWith(`c${x.stage}:`)) ? '✗' : '✓'}`).join('') || '-';
    const { protectedKicks, protectedHeard, shakenKicks, shakenHeard, longestSilentBars } = r.keeper;
    const row: Row = {
      slot,
      style: r.style,
      chip: key,
      chipId: chip,
      settings,
      lufs: r.lufs,
      peak: r.peak,
      range: r.loudnessRange,
      maxPressure: r.maxPressure,
      crowdedPressure: c.maxPressure,
      kick,
      keeper: { protectedKicks, protectedHeard, shakenKicks, shakenHeard, longestSilentBars: Number(longestSilentBars.toFixed(2)) },
      crushKick: ck,
      corruption: cs,
      rt: r.realtimeFactor,
      fails,
    };
    if (png) saveTile(chip, slot, spectrogram(r.left, r.right, 48000));
    atomicWrite(`${ROWS}/${rowName(chip, slot)}.json`, JSON.stringify(row));
    doneHere++;
    if (fails.length) failedHere++;
    writeOutputs(false);
    console.log(
      `${String(slot).padStart(4)} ${row.style.padEnd(20)} ${row.chip.padEnd(9)} ${row.lufs.toFixed(1).padStart(6)} ${row.peak.toFixed(3)} ${row.range.toFixed(1).padStart(4)} ${String(row.maxPressure).padStart(5)} ${String(row.crowdedPressure).padStart(6)} ${kick.padStart(11)} ${ck.padStart(9)} ${cs.padStart(8)} ${row.rt.toFixed(1).padStart(6)}  ${fails.length ? 'FAIL ' + fails.join(',') : 'ok'}`,
    );
  }
}
const rows = writeOutputs(png);
console.log(`\nThis run: ${doneHere - failedHere}/${doneHere} pass (${((Date.now() - t0) / 1000).toFixed(0)} s). On disk: ${rows.filter((r) => !r.fails.length).length}/${rows.length} pass of ${23 * built.length}.`);
process.exitCode = failedHere ? 1 : 0;
