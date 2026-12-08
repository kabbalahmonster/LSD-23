/**
 * Corruption reruns for the owner (checkpoint H6, experiment F): "does a scrambled table sound
 * interesting, not static?" Only a person can judge that, so this renders the same performance at
 * each Corruption stage and writes WAVs to tools/crawler/out/corruption/.
 *
 *   npx vite-node tools/crawler/corruption.ts                 # Nursery (House) and Glitch / IDM
 *   npx vite-node tools/crawler/corruption.ts -- --slots 5    # some Dimensions
 *   npx vite-node tools/crawler/corruption.ts -- --bars 8
 *
 * Each run: the standard script, stage forced with `core.corruption.setStage(n)`. Leash as named.
 * Every file is checked (finite, under the ceiling) and summarised in summary.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Harness, standardScript, CEILING } from './harness';
import { encodeWav } from '../../src/audio/wav';
import { dimensionBySlot } from '../../src/data/dimensions';
import { STYLES } from '../../src/data/styles';
import { EFFECT_NAMES } from '../../src/memory/corruption';

const args = process.argv.slice(2);
const arg = (k: string): string | undefined => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const bars = Number(arg('--bars') ?? 12);
const slots = (arg('--slots') ?? '5,19').split(',').filter(Boolean).map(Number);
const OUT = 'tools/crawler/out/corruption';
mkdirSync(OUT, { recursive: true });

interface Run {
  name: string;
  stage: number | null;
  leash?: number;
  stress?: boolean;
}
const RUNS: Run[] = [
  { name: 'stage0-clean', stage: 0 },
  { name: 'stage1-flicker', stage: 1 },
  { name: 'stage2-slip', stage: 2 },
  { name: 'stage3-rot', stage: 3 },
  { name: 'stage3-rot-locked', stage: 3, leash: 0 },
  { name: 'stage3-rot-feral', stage: 3, leash: 1 },
  { name: 'stage4-mutiny-preview-feral', stage: 4, leash: 1 },
  { name: 'stress-held', stage: null, stress: true },
];

const summary: unknown[] = [];
for (const slot of slots) {
  const style = STYLES[dimensionBySlot(slot).styleId];
  for (const run of RUNS) {
    const h = new Harness({ slot, leash: run.leash, seed: 23 });
    h.core.corruption.setStage(run.stage);
    if (run.stress) h.core.corruption.setStress(true);
    const r = h.run(standardScript(bars), bars, 2);
    const file = `${OUT}/${String(slot).padStart(2, '0')}-${style.slug}-${run.name}.wav`;
    writeFileSync(file, encodeWav(r.left, r.right, h.sr));
    const c = h.core.corruption;
    const effects = Object.fromEntries(EFFECT_NAMES.map((n, i) => [n, c.stats.effects[i]]));
    const ok = r.nonFinite === 0 && r.peak <= CEILING + 1e-6 && r.exceptions.length === 0;
    summary.push({ file, style: style.name, run: run.name, ok, lufs: +r.lufs.toFixed(1), peak: +r.peak.toFixed(3), writes: c.stats.writes, faults: c.stats.faults, dejaVus: c.stats.dejaVus, effects });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}  LUFS ${r.lufs.toFixed(1)}  writes ${c.stats.writes}`);
  }
}
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2));
