/**
 * Corruption safety (24 §Safety, rule 10): fuzzed Working Memory at every stage never produces
 * non-finite audio and never gets past the limiter. Full stack (real SimCore + Governor + Halcyon +
 * bus + limiter, tools/crawler/harness.ts), plus a raw total-garbage render on the offline host.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, CEILING } from '../../tools/crawler/harness';
import { OfflineRenderer, scan } from '../audio/offline';
import { Role, ROLE_COUNT, Tier } from '../core/types';
import { HDR, STYLE_A } from './map';
import { SR, encHealMul } from '../governor/tables';
import { LeashLevel, reachRanges } from './corruption';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

describe('Corruption safety, full stack (Nursery, Halcyon, Feral)', () => {
  for (const st of [0, 1, 2, 3, 4, 5]) {
    it(`stage ${st}: finite, under the limiter ceiling, no exceptions`, () => {
      const h = new Harness({ leash: 1, seed: 23 + st });
      const wm = h.renderer.wm;
      // Slowest healing, so the fuzz stays in memory for the whole run.
      wm.writeLegit(STYLE_A + SR.healDiv, encHealMul(1 / 16));
      const r = lcg(st * 7919 + 1);
      if (st > 0) for (const [a, b] of reachRanges(st, LeashLevel.Feral)) for (let x = a; x < b; x++) if (r() < 0.35) wm.writeDamage(x, Math.floor(r() * 256));
      h.core.corruption.setStage(st);
      const res = h.run(standardScript(4), 4, 1);
      expect(res.exceptions).toEqual([]);
      expect(res.nonFinite).toBe(0);
      expect(res.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      if (st > 0) expect(h.core.corruption.stats.writes).toBeGreaterThan(0);
    }, 60000);
  }

  it('Stress held through a run at Alone: still safe', () => {
    const h = new Harness({ leash: 1, seed: 5 });
    h.core.corruption.setStress(true);
    const res = h.run(standardScript(4), 4, 0);
    expect(res.exceptions).toEqual([]);
    expect(res.nonFinite).toBe(0);
    expect(res.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    expect(h.core.corruption.stats.writes).toBeGreaterThan(100);
  }, 60000);
});

describe('Corruption safety, total garbage on the offline host', () => {
  for (const seed of [1, 2, 3]) {
    it(`every chip-visible byte random (seed ${seed}): finite and under the ceiling`, () => {
      const sr = 48000;
      const o = new OfflineRenderer({ seed, sampleRate: sr });
      const m = o.wm;
      const r = lcg(seed * 104729);
      for (let a = 0x2000; a < 0xd700; a++) m.writeDamage(a, Math.floor(r() * 256));
      m.writeDamage(HDR.tickDivider, Math.floor(r() * 256));
      m.writeDamage(HDR.corruptionStage, 4); // Mutiny: POKE reaches neighbours
      let id = 1;
      for (let k = 0; k < 4; k++) {
        for (let role = 0; role < ROLE_COUNT; role++) {
          const t = Math.round((k * 0.5 + role * 0.04) * sr);
          o.writer.claim(t, id, Tier.Full, 1, role as Role, role === Role.Kick, false);
          o.writer.sustain(t, id, 55 * (1 + role), 1, r(), r() * 2 - 1);
          o.writer.strike(t, id, role as Role, 40 + r() * 4000, 1, r() * 2 - 1, r() < 0.3);
          id++;
        }
      }
      const { left, right } = o.render(2.5);
      const s = scan(left, right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    }, 60000);
  }
});
