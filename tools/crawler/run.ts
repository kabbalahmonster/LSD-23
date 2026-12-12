/**
 * Combo Crawler (24 §The Combo Crawler): every Style × every registered sound chip (both rows of the Bay, as built; chips.ts).
 * Per combination: the standard 23-bar performance, the crowded Pressure run, and a Corruption rerun
 * at each implemented stage (the real CorruptionEngine inside SimCore), each followed by a Reseat.
 *
 *   npm run crawl                              # all 23 Styles on every built chip, from scratch, in parallel
 *   npm run crawl -- --quick                   # day-to-day: Corruption stages 3 and 5 only, no contact sheets
 *   npm run crawl -- --resume                  # carry on: skip combinations already done with these settings
 *   npm run crawl -- --chips sparrow --resume  # one chip (key or id)
 *   npm run crawl -- --jobs 1                  # one process (the default picks a number from cores and memory)
 *   npm run crawl -- --slots 19,6,23           # some Styles (by Dimension slot); other rows are kept
 *   npm run crawl -- --bars 8 --stages 3       # shorter; one Corruption stage
 *   npm run crawl -- --stages none --no-png    # skip the Corruption reruns / the contact sheets
 *   npm run crawl -- --park on                 # only the PARK-on standard run (by default both are run)
 *   npm run crawl -- --park off                # only the PARK-off standard run, no crowded/Corruption (out-park-off/)
 *   npm run crawl -- --report                  # no rendering: rebuild the outputs from the rows on disk
 *   npm run crawl -- --daughterboard           # only the Daughterboard samples (24), a table on the console
 *
 * Each combination is written to `tools/crawler/out/rows/` as soon as it's done, and crawl.json, crawl.md and
 * the contact sheets are rebuilt from whatever rows exist, so a stopped crawl loses at most one combination and
 * filtered runs add to the table instead of replacing it. A plain `npm run crawl` starts by clearing the rows.
 *
 * PARK (D59): the reference performance was written for parking, so the standard, crowded and Corruption runs pin
 * PARK on. Each combination also plays the standard performance once with PARK off, the shipped default, and gets
 * the same standard checks on it (tagged `off:`). The crowded and Corruption runs aren't repeated: they'd be
 * identical. (Until Session 7 this was a second crawl, `--park off`, which re-ran the crowded run for nothing.)
 *
 * `--quick` is for after small changes: Corruption stages 3 and 5 instead of 1 to 5 (stage 5 reaches every
 * zone and the Fake Crash; stage 3 is the first with the Tick Programs, the Style tables and the Keeper), and no
 * contact sheets. Everything else is the same. Release checks use the full crawl.
 *
 * `--jobs N` runs N child crawls with `--shard i/N`. Each takes every Nth combination of the same list (so slow
 * chips are spread across them), writes its rows as usual and builds no report; the parent builds the report and
 * the contact sheets once they've all finished. Every combination is independent, so the rows are the same as a
 * single-process crawl's; only the wall-clock time changes. Each child needs a few hundred MB.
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
import { spawn } from 'node:child_process';
import { availableParallelism, freemem } from 'node:os';
import { auditDaughterboard, daughterboardSamples, runCombo, runCorrupted, standardScript, crowdedScript, quietTailBars } from './harness';
import { check, checkParkOff } from './verdict';
import { SOUND_CHIP_KEYS } from '../../src/core/types';
import { crawlChips, pickChips } from './chips';
import { SOUND_CHIPS } from '../../src/chips/sound';
import { IMPLEMENTED_MAX_STAGE } from '../../src/memory/corruption';
import { spectrogram, contactSheet, type Spectrogram, type Tile } from './spectrogram';

const args = process.argv.slice(2);
const arg = (k: string): string | undefined => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const bars = Number(arg('--bars') ?? 23);
const parkArg = arg('--park');
/** The standard run's PARK; with no --park the PARK-off standard run is added to every combination. */
const park = parkArg === 'off' ? 0 : 1;
const foldOff = parkArg !== 'on' && parkArg !== 'off';
const quick = args.includes('--quick');
const corruptBars = Number(arg('--corrupt-bars') ?? 8);
const slots = (arg('--slots') ?? '').split(',').filter(Boolean).map(Number);
const slotList = slots.length ? slots : Array.from({ length: 23 }, (_, i) => i + 1);
const chipArg = (arg('--chips') ?? '').split(',').filter(Boolean);
/**
 * Every sound chip in the registry (src/chips/sound), in id order: the first row and any second-row chip (28) that's
 * registered, whether or not BUILT_CHIPS has opened it to players yet, so a chip is crawled before it ships.
 */
const built = crawlChips(SOUND_CHIPS);
const chips = chipArg.length ? pickChips(chipArg, built) : built;
const stagesArg = arg('--stages');
const stages =
  stagesArg === 'none' || parkArg === 'off'
    ? []
    : stagesArg
      ? stagesArg.split(',').map(Number)
      : quick
        ? [3, 5].filter((s) => s <= IMPLEMENTED_MAX_STAGE)
        : Array.from({ length: IMPLEMENTED_MAX_STAGE }, (_, i) => i + 1);
const png = !args.includes('--no-png') && !quick;
const resume = args.includes('--resume');
const reportOnly = args.includes('--report');
/**
 * Jobs when --jobs isn't given: one per logical core but one (left for the system), and no more than memory allows
 * (each job holds about 600 MB at its peak; 1 GB is kept free). Never more than there are combinations.
 */
function autoJobs(combos: number): number {
  let availMB = freemem() / 2 ** 20;
  try {
    const m = /MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'));
    if (m) availMB = Number(m[1]) / 1024;
  } catch {
    // Not Linux: freemem() it is.
  }
  return Math.max(1, Math.min(availableParallelism() - 1, Math.floor((availMB - 1024) / 700), combos));
}
const jobsArg = arg('--jobs');
const jobs = jobsArg ? Math.max(1, Math.floor(Number(jobsArg)) || 1) : autoJobs(chips.length * slotList.length);
/** `i/N`: this process is child i of a `--jobs N` crawl. */
const shardArg = arg('--shard');
const shard = shardArg ? { i: Number(shardArg.split('/')[0]), n: Number(shardArg.split('/')[1]) } : null;
if (shard && !(shard.n >= 1 && shard.i >= 0 && shard.i < shard.n)) throw new Error(`bad --shard ${shardArg}`);
const OUT = park ? 'tools/crawler/out' : 'tools/crawler/out-park-off';
const ROWS = `${OUT}/rows`;
const settings = `bars ${bars}, PARK ${foldOff ? 'on + off' : park ? 'on' : 'off'}, Corruption stages ${stages.join(' ') || 'none'} (${corruptBars} bars)`;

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
  /** The standard performance with PARK off (D59), when folded in. */
  off?: { lufs: number; range: number; kick: string };
  fails: string[];
}
const rowName = (chip: number, slot: number) => `${String(chip)}-${String(slot).padStart(2, '0')}`;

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
    `| Slot | Style | Chip | LUFS | Peak | LRA | Max P | Crowded P | Kick | Crush kick | Corruption | PARK off: LUFS, kick | rt× | Result |`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`,
    ...rows.map(
      (r) =>
        `| ${r.slot} | ${r.style} | ${r.chip} | ${r.lufs.toFixed(1)} | ${r.peak.toFixed(3)} | ${r.range.toFixed(1)} | ${r.maxPressure} | ${r.crowdedPressure} | ${r.kick} | ${r.crushKick} | ${r.corruption} | ${r.off ? `${r.off.lufs.toFixed(1)}, ${r.off.kick}` : '-'} | ${r.rt.toFixed(1)} | ${r.fails.length ? 'FAIL ' + r.fails.join(', ') : 'ok'} |`,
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
if (!resume && !reportOnly && !shard && !chipArg.length && !slots.length) rmSync(ROWS, { recursive: true, force: true });
mkdirSync(ROWS, { recursive: true });

if (reportOnly) {
  const rows = writeOutputs(png);
  console.log(`${rows.filter((r) => !r.fails.length).length}/${rows.length} combinations pass.`);
  process.exit(0);
}

if (jobs > 1 && !shard) {
  // Parent: the same arguments minus --jobs, plus a shard each. Children never clear rows (they have --shard).
  const rest = args.filter((a, i) => a !== '--jobs' && args[i - 1] !== '--jobs');
  console.log(`${jobs} jobs. slot style                chip       LUFS   peak  LRA  maxP crowdP        kick crushKick  corrupt     PARK off    rt×  result`);
  const t0 = Date.now();
  const codes = await Promise.all(
    Array.from({ length: jobs }, (_, i) =>
      new Promise<number>((done) => {
        const child = spawn('npx', ['vite-node', 'tools/crawler/run.ts', ...rest, '--shard', `${i}/${jobs}`], { stdio: 'inherit' });
        child.on('exit', (code, signal) => done(signal ? 128 : (code ?? 1)));
        child.on('error', () => done(1));
      }),
    ),
  );
  const rows = writeOutputs(png);
  const failed = rows.filter((r) => r.fails.length).length;
  console.log(`\n${jobs} jobs (${((Date.now() - t0) / 1000).toFixed(0)} s). On disk: ${rows.length - failed}/${rows.length} pass of ${23 * built.length}.`);
  // A job that crashed leaves combinations undone (a failing row still counts as done): say so, and fail.
  const asked = chips.length * slotList.length;
  const crawled = rows.filter((r) => r.settings === settings && chips.includes(r.chipId) && slotList.includes(r.slot)).length;
  if (crawled < asked) console.log(`${asked - crawled} of ${asked} combinations weren't crawled (a job stopped early: exit ${codes.join(', ')}). Finish with the same command plus --resume.`);
  process.exit(failed || crawled < asked || codes.some((c) => c !== 0) ? 1 : 0);
}

if (!shard) console.log(`slot style                chip       LUFS   peak  LRA  maxP crowdP        kick crushKick  corrupt     PARK off    rt×  result`);
const t0 = Date.now();
let failedHere = 0;
let doneHere = 0;
let comboIndex = -1;
for (const chip of chips) {
  const key = SOUND_CHIP_KEYS[chip] ?? String(chip);
  for (const slot of slotList) {
    comboIndex++;
    if (shard && comboIndex % shard.n !== shard.i) continue;
    if (resume) {
      try {
        const old = JSON.parse(readFileSync(`${ROWS}/${rowName(chip, slot)}.json`, 'utf8')) as Row;
        if (old.settings === settings) continue;
      } catch {
        // Not done yet.
      }
    }
    // quietEnd: a short crawl (--bars 8) plays its 8 bars, then the Panic and 3 quiet bars, as the 23-bar one ends,
    // so its leak check judges a quiet world. At 23 bars nothing changes.
    const tail = 2 + quietTailBars(bars);
    const r = runCombo(slot, chip, standardScript(bars, park, true), bars, { log: true }, tail);
    const c = runCombo(slot, chip, crowdedScript(0.33, Math.min(12, bars), true), Math.min(12, bars), { log: true });
    const corr = stages.map((st) => runCorrupted(slot, chip, st, corruptBars, 3, { log: false }));
    const lostF = r.kicks - r.keeperKicks - (r.kicksHeard - r.keeperKicksHeard);
    const lostS = r.keeper.shakenKicks - r.keeper.shakenHeard;
    const notes = [lostS > 0 ? `${lostS}S` : '', lostF > 0 ? `${lostF}F` : ''].filter(Boolean).join(' ');
    const kick = r.patternHasKick ? `${r.kicksHeard}/${r.kicks}${notes ? ` (${notes})` : ''}` : 'n/a';
    const ck = c.patternHasKick ? `${c.crushKicksHeard}/${c.crushKicks}` : 'n/a';
    // PARK off, the shipped default (D59): the standard performance again, with its standard checks.
    const o = foldOff ? runCombo(slot, chip, standardScript(bars, 0, true), bars, { log: true }, tail) : null;
    const offKick = o ? (o.patternHasKick ? `${o.kicksHeard}/${o.kicks}` : 'n/a') : '';
    const fails = [...check(r, c, corr), ...(o ? checkParkOff(o) : [])];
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
      ...(o ? { off: { lufs: o.lufs, range: o.loudnessRange, kick: offKick } } : {}),
      fails,
    };
    if (png) saveTile(chip, slot, spectrogram(r.left, r.right, 48000));
    atomicWrite(`${ROWS}/${rowName(chip, slot)}.json`, JSON.stringify(row));
    doneHere++;
    if (fails.length) failedHere++;
    if (!shard) writeOutputs(false);
    console.log(
      `${String(slot).padStart(4)} ${row.style.padEnd(20)} ${row.chip.padEnd(9)} ${row.lufs.toFixed(1).padStart(6)} ${row.peak.toFixed(3)} ${row.range.toFixed(1).padStart(4)} ${String(row.maxPressure).padStart(5)} ${String(row.crowdedPressure).padStart(6)} ${kick.padStart(11)} ${ck.padStart(9)} ${cs.padStart(8)} ${o ? `${o.lufs.toFixed(1)} ${offKick}`.padStart(14) : ''.padStart(14)} ${row.rt.toFixed(1).padStart(6)}  ${fails.length ? 'FAIL ' + fails.join(',') : 'ok'}`,
    );
  }
}
if (shard) {
  console.log(`shard ${shard.i + 1} of ${shard.n}: ${doneHere - failedHere}/${doneHere} pass (${((Date.now() - t0) / 1000).toFixed(0)} s).`);
  process.exit(failedHere ? 1 : 0);
}
const rows = writeOutputs(png);
console.log(`\nThis run: ${doneHere - failedHere}/${doneHere} pass (${((Date.now() - t0) / 1000).toFixed(0)} s). On disk: ${rows.filter((r) => !r.fails.length).length}/${rows.length} pass of ${23 * built.length}.`);
process.exitCode = failedHere ? 1 : 0;
