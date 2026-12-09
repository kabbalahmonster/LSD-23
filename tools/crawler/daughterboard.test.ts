/**
 * Daughterboard samples (24 §The Combo Crawler), short: every built chip must run on a share, in half 1, beside another.
 * The full-length table is `npm run crawl -- --daughterboard`.
 */
import { describe, it, expect } from 'vitest';
import { auditDaughterboard, daughterboardSamples, Harness, ScriptBuilder } from './harness';
import { Intent } from '../../src/core/protocol';
import { Macro } from '../../src/core/types';
import { SOUND_CHIPS } from '../../src/chips/sound';
import { SOUND_CHIP_KEYS } from '../../src/core/types';

const built = Object.keys(SOUND_CHIPS).map(Number);

describe('Daughterboard samples', () => {
  for (const s of daughterboardSamples(built)) {
    it(`slot ${s.slot}: ${SOUND_CHIP_KEYS[s.a]} ${s.split} + ${SOUND_CHIP_KEYS[s.b]} ${23 - s.split}`, () => {
      expect(auditDaughterboard(s, 8).fails).toEqual([]);
    }, 120_000);
  }
});

describe('Threshold migration, every built chip against Halcyon', () => {
  // A chip's own Dimension slot isn't needed: the pair is set through the Governor with a chip available by id.
  const PAIR_SLOT: Partial<Record<number, number>> = { 1: 1, 2: 16, 3: 3, 4: 7, 5: 9, 6: 19 };
  for (const x of built.filter((id) => PAIR_SLOT[id])) {
    it(`Halcyon (slot 5) to ${SOUND_CHIP_KEYS[x]} (slot ${PAIR_SLOT[x]}) and back: 23 always, nothing stuck`, () => {
      const h = new Harness({ slot: 5, pinChip: false, log: true });
      const b = new ScriptBuilder();
      b.tap(0, 0.1, 0.05);
      b.pulsar(0.25, 0, 0);
      b.mass(1, -0.3, 0.2, 0.06);
      b.sparks(1.5, 0.3, 0, 0.2, 0.1, 4);
      b.intent(2, Intent.setThresholdPair, [5, PAIR_SLOT[x]!]);
      b.macro(8, Macro.Threshold, 0.5);
      b.macro(16, Macro.Threshold, 1);
      b.macro(24, Macro.Threshold, 0);
      const r = h.run(b.build(), 9);
      const host = h.renderer.host;
      expect(r.exceptions).toEqual([]);
      expect(r.nonFinite).toBe(0);
      expect(r.conservationFailures).toBe(0);
      expect(r.lostVoices).toBe(0);
      expect(host.chipIdB).toBe(x);
      expect(host.shareA).toBe(23);
      // Home: the far chip has no units and, once its releases have rung out, nothing left on it.
      const far = host.chipB as unknown as { pool: { n: number }; voiceCount(): number };
      expect(far.pool.n).toBe(0);
      expect(far.voiceCount()).toBe(0);
    }, 120_000);
  }
});
