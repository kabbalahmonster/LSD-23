/**
 * Determinism (24 §Unit tests): "Run offline in lockstep: same seed, same screen and same Intents produce
 * the same event list on the same machine."
 *
 * src/world/sim-core.test.ts proves it for the World's events with a recording Governor. This extends it
 * through the whole offline stack (tools/crawler/harness.ts: real SimCore, Governor, Corruption Engine,
 * Visitors, socket host, chip, bus and limiter): the request stream the Governor sends, the World's
 * events and the rendered audio are identical run to run, with Corruption damaging memory and the Leash
 * at Feral, on two chips and a Daughterboard. A different seed must change something, so the check
 * isn't vacuous.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, type HarnessOptions } from '../../tools/crawler/harness';
import { hashRender } from '../../src/audio/offline';
import { SoundChipId } from '../../src/core/types';
import '../../src/app/chips';

const BARS = 4;

function run(o: HarnessOptions): { log: string; events: string; audio: string; writes: number } {
  const h = new Harness({ log: true, ...o });
  const r = h.run(standardScript(BARS), BARS, 1);
  expect(r.exceptions).toEqual([]);
  return {
    log: JSON.stringify(r.log),
    events: JSON.stringify([...r.eventTimes.entries()].sort((a, b) => a[0] - b[0])),
    audio: hashRender(r.left, r.right),
    writes: h.core.corruption.stats.writes,
  };
}

describe('determinism, full offline stack (24 §Unit tests)', () => {
  const cases: Array<[string, HarnessOptions]> = [
    ['Halcyon, Nursery, Corruption stage 3, Feral', { chip: SoundChipId.Halcyon, slot: 5, corruptionStage: 3, leash: 1 }],
    ['Dust, Corruption stage 4 (Mutiny), Feral', { chip: SoundChipId.Dust, slot: 5, corruptionStage: 4, leash: 1 }],
    ['Daughterboard Psalm + Marrow, stage 2', { chip: SoundChipId.Psalm, chipB: SoundChipId.Marrow, split: 12, slot: 5, corruptionStage: 2, leash: 0.66 }],
  ];
  for (const [name, o] of cases) {
    it(`${name}: same seed → same requests, events and audio`, () => {
      const a = run({ ...o, seed: 7 });
      const b = run({ ...o, seed: 7 });
      expect(a.log.length).toBeGreaterThan(1000);
      expect(a.writes).toBeGreaterThan(0); // Corruption really ran
      expect(b.log).toBe(a.log);
      expect(b.events).toBe(a.events);
      expect(b.audio).toBe(a.audio);
      const c = run({ ...o, seed: 8 });
      expect(c.log !== a.log || c.audio !== a.audio).toBe(true);
    }, 180_000);
  }
});
