/**
 * CPU cost of the two heavy video chips' per-frame work (Copper's list build, Horizon's scene build),
 * in Node, with no GL. Reproducible: the same FakeScene frames every run, so the output hash also
 * proves a change didn't alter the picture.
 *
 *   npx vite-node tools/perf/video-cpu.ts                       # 5 repeats, medians
 *   npx vite-node tools/perf/video-cpu.ts -- --reps 9 --frames 600 --copper
 *   npx vite-node tools/perf/video-cpu.ts -- --ab               # A/B against a baseline, interleaved
 *
 * For --ab, first save the old code beside the new (the *.tmp.ts files are never committed):
 *   git show <ref>:src/chips/video/copper/list.ts   > src/chips/video/copper/list-baseline.tmp.ts
 *   git show <ref>:src/chips/video/horizon/scene.ts > src/chips/video/horizon/scene-baseline.tmp.ts
 * Each repeat runs the baseline then the current code on the same frames, so a busy machine slows both
 * alike, and the output hashes must match (same picture).
 *
 * Numbers are per frame (ms): median and p95 over the frames of each repeat, then the median of the
 * repeats. The GPU side isn't measured here (headless Chromium is SwiftShader, a CPU rasteriser, so
 * its frame times say nothing about a phone GPU). On a shared machine, trust the A/B ratio more than
 * the absolute numbers.
 */
import { readCopperProgram, newCopperProgram } from '../../src/chips/video/copper/program';
import { CopperList } from '../../src/chips/video/copper/list';
import { FrameSignals } from '../../src/chips/video/signals';
import { HorizonScene, VERT_FLOATS } from '../../src/chips/video/horizon/scene';
import { Rig } from '../../src/chips/video/copper/testkit';
import { profileFor } from '../../src/render/quality';

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const REPS = arg('--reps', 5);
const FRAMES = arg('--frames', 360);
const ONLY = process.argv.includes('--copper') ? 'Copper' : process.argv.includes('--horizon') ? 'Horizon' : '';
const WARM = 30;
const AB = process.argv.includes('--ab');

interface ListLike {
  lines: number;
  col: Uint8Array;
  pos: Uint16Array;
  build: CopperList['build'];
}
interface SceneLike {
  solid: { data: Float32Array; n: number };
  glow: { data: Float32Array; n: number };
  sources: { a: Float32Array };
  lights: { a: Float32Array };
  build: HorizonScene['build'];
}
type ListCtor = new () => ListLike;
type SceneCtor = new () => SceneLike;
let BaseList: ListCtor | null = null;
let BaseScene: SceneCtor | null = null;
if (AB) {
  const lp = '../../src/chips/video/copper/list-baseline.tmp.ts';
  const sp = '../../src/chips/video/horizon/scene-baseline.tmp.ts';
  BaseList = (await import(/* @vite-ignore */ new URL(lp, import.meta.url).pathname)).CopperList;
  BaseScene = (await import(/* @vite-ignore */ new URL(sp, import.meta.url).pathname)).HorizonScene;
}

interface Scene {
  name: string;
  opts: Record<string, unknown>;
  t0: number;
  w: number;
  h: number;
}
const scenes: Scene[] = [
  { name: 'default lab scene', opts: {}, t0: 6.2, w: 16 / 9, h: 1 },
  { name: 'crowd 20, phone portrait', opts: { crowd: 20 }, t0: 6.2, w: 1, h: 19.5 / 9 },
  { name: 'crowd 20 + Bang, landscape', opts: { crowd: 20, autoBang: true, pressure: 3 }, t0: 6.2, w: 16 / 9, h: 1 },
  { name: 'strobe stress', opts: { strobe: true, crowd: 8 }, t0: 6.2, w: 16 / 9, h: 1 },
];

function fnv(h: number, a: ArrayLike<number>, n: number): number {
  for (let i = 0; i < n; i++) {
    h ^= Math.round((a[i] as number) * 1024) | 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

const median = (a: number[]) => {
  const b = [...a].sort((x, y) => x - y);
  return b[b.length >> 1];
};
const pct = (a: number[], p: number) => {
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.floor(b.length * p))];
};

interface Run {
  med: number;
  p95: number;
  hash: number;
}

function runCopper(sc: Scene, Ctor: ListCtor): Run {
  const rig = new Rig(sc.opts as never, sc.t0, sc.w, sc.h);
  const prog = newCopperProgram();
  const sig = new FrameSignals();
  const list = new Ctor();
  const times: number[] = [];
  let hash = 2166136261;
  for (let k = 0; k < WARM + FRAMES; k++) {
    const f = rig.next({ quality: profileFor(0) });
    const t = performance.now();
    readCopperProgram(f.memory, prog);
    sig.update(f);
    list.build(f, prog, sig);
    const dt = performance.now() - t;
    if (k >= WARM) times.push(dt);
    const n = list.lines * 24;
    hash = fnv(hash, list.pos, n);
    hash = fnv(hash, list.col, n * 4);
  }
  return { med: median(times), p95: pct(times, 0.95), hash };
}

function runHorizon(sc: Scene, Ctor: SceneCtor): Run {
  const rig = new Rig(sc.opts as never, sc.t0, sc.w, sc.h);
  const scene = new Ctor();
  const times: number[] = [];
  let hash = 2166136261;
  for (let k = 0; k < WARM + FRAMES; k++) {
    const f = rig.next({ quality: profileFor(0) });
    const t = performance.now();
    scene.build(f);
    const dt = performance.now() - t;
    if (k >= WARM) times.push(dt);
    hash = fnv(hash, scene.solid.data, scene.solid.n * VERT_FLOATS);
    hash = fnv(hash, scene.glow.data, scene.glow.n * VERT_FLOATS);
    hash = fnv(hash, scene.sources.a, scene.sources.a.length);
    hash = fnv(hash, scene.lights.a, scene.lights.a.length);
  }
  return { med: median(times), p95: pct(times, 0.95), hash };
}

const runs: Array<[string, (sc: Scene, c: never) => Run, unknown, unknown]> = [
  ['Copper', runCopper as never, CopperList, BaseList],
  ['Horizon', runHorizon as never, HorizonScene, BaseScene],
];
const h8 = (x: number) => x.toString(16).padStart(8, '0');
console.log(`video-cpu: ${REPS} repeats x ${FRAMES} frames (after ${WARM} warm-up), Node ${process.version}${AB ? ', A/B' : ''}`);
for (const [chip, fn, cur, base] of runs) {
  if (ONLY && ONLY !== chip) continue;
  for (const sc of scenes) {
    const meds: number[] = [];
    const p95s: number[] = [];
    const bMeds: number[] = [];
    const bP95s: number[] = [];
    let hash = 0;
    let bHash = 0;
    for (let r = 0; r < REPS; r++) {
      if (AB && base) {
        const b = fn(sc, base as never);
        bMeds.push(b.med);
        bP95s.push(b.p95);
        bHash = b.hash;
      }
      const o = fn(sc, cur as never);
      meds.push(o.med);
      p95s.push(o.p95);
      if (r > 0 && o.hash !== hash) console.log(`  !! ${chip} ${sc.name}: output differs between repeats`);
      hash = o.hash;
    }
    console.log(`${chip.padEnd(8)} ${sc.name.padEnd(28)} median ${median(meds).toFixed(3)} ms  p95 ${median(p95s).toFixed(3)} ms  hash ${h8(hash)}`);
    if (AB && base) {
      const cut = 100 * (1 - median(meds) / median(bMeds));
      console.log(
        `${''.padEnd(8)} ${'  baseline'.padEnd(28)} median ${median(bMeds).toFixed(3)} ms  p95 ${median(bP95s).toFixed(3)} ms  hash ${h8(bHash)}  ${bHash === hash ? 'same output' : '!! OUTPUT DIFFERS'}, ${cut.toFixed(0)}% less`,
      );
    }
  }
}
