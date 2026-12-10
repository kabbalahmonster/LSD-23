/**
 * Where Copper's list build spends its time, phase by phase (wraps CopperList's methods with timers).
 *   npx vite-node tools/perf/copper-phases.ts
 */
import { readCopperProgram, newCopperProgram } from '../../src/chips/video/copper/program';
import { CopperList } from '../../src/chips/video/copper/list';
import { FrameSignals } from '../../src/chips/video/signals';
import { Rig } from '../../src/chips/video/copper/testkit';

const phases = ['bars', 'offsets', 'beatRings', 'matter', 'eventsLight', 'touches', 'background', 'compose'];
const acc: Record<string, number> = {};
const cnt: Record<string, number> = {};
const proto = CopperList.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
for (const p of phases) {
  const orig = proto[p];
  acc[p] = 0;
  proto[p] = function (this: unknown, ...a: unknown[]) {
    const t = performance.now();
    const r = orig.apply(this, a);
    acc[p] += performance.now() - t;
    cnt[p] = (cnt[p] ?? 0) + 1;
    return r;
  };
}
const N = 300;
for (const [name, opts, w, h] of [
  ['default', {}, 16 / 9, 1],
  ['crowd 20, portrait', { crowd: 20 }, 1, 19.5 / 9],
  ['crowd 20 + Bang', { crowd: 20, autoBang: true, pressure: 3 }, 16 / 9, 1],
] as const) {
  const rig = new Rig(opts as never, 6.2, w, h);
  const prog = newCopperProgram();
  const sig = new FrameSignals();
  const list = new CopperList();
  for (let k = 0; k < 30; k++) {
    const f = rig.next();
    readCopperProgram(null, prog);
    sig.update(f);
    list.build(f, prog, sig);
  }
  for (const p of phases) acc[p] = cnt[p] = 0;
  const t0 = performance.now();
  for (let k = 0; k < N; k++) {
    const f = rig.next();
    readCopperProgram(null, prog);
    sig.update(f);
    list.build(f, prog, sig);
  }
  const tot = (performance.now() - t0) / N;
  console.log(`${name}: ${tot.toFixed(2)} ms/frame, ${list.lines} lines, ${list.groupCount} groups`);
  for (const p of phases) console.log(`  ${p.padEnd(12)} ${(acc[p] / N).toFixed(3)} ms  ${((cnt[p] ?? 0) / N).toFixed(0)} calls/frame`);
  for (const p of phases) cnt[p] = 0;
}
