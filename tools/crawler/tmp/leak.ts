import { Harness, standardScript, type RunHook } from '../harness';
import '../../../src/app/chips';
const slot = 23;
const h = new Harness({ slot, chip: 4, log: false } as never);
const seen = new Map<number, string>();
const hooks: RunHook[] = [];
for (let b = 0; b < 23 * 4; b++) hooks.push({ beat: b, fn: (hh) => {
  const w = (hh as unknown as { core: { world: { allBodies(): Iterable<Record<string, unknown>> } } }).core.world;
  for (const o of w.allBodies()) if (!seen.has(o.id as number)) seen.set(o.id as number, `born~beat ${b} kind ${o.kind} owner ${o.owner}`);
  const v = (hh as unknown as { core: { visitors: { list?: unknown } } }).core;
  void v;
}});
const r = h.run(standardScript(23), 23, 0, hooks);
console.log('units', r.unitsAtEnd, 'gov', r.governorVoicesAtEnd);
const g = h.gov as unknown as { forEachVoice(cb: (id: number) => void): void };
g.forEachVoice((id) => console.log('left voice', id, seen.get(id) ?? 'never seen in world'));
