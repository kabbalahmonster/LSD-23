import { describe, it, expect } from 'vitest';
import { Flag, Edges } from '../core/types';
import { Evt, Intent } from '../core/protocol';
import { worldHarness, coreHarness, SR } from './test-harness';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { installGovernorConstants } from '../governor/tables';
import { Governor } from '../governor/governor';
import { SimCore } from './sim-core';
import { Rng } from './rng';

describe('beat steering and orbit tuning', () => {
  it('Groove: a free Mass about to hit a wall just off the grid is steered onto it (≤ 5 %)', () => {
    const run = (leash: number, lateS: number) => {
      const H = worldHarness({ leash });
      H.laws({ massG: 0, edges: Edges.Reflect });
      H.run(H.step);
      const m = H.world.createMass(0, 0, 0.02, H.t, 0, false)!;
      m.flags |= Flag.Free;
      const hitAt = H.tr.sampleAtBeat(1) + lateS * SR;
      const v = 0.48 / ((hitAt - H.t) / SR); // wall at x = 0.5 − r
      m.vx = v;
      let maxDev = 0;
      while (H.t < hitAt - 0.01 * SR) {
        H.run(H.t + H.step);
        maxDev = Math.max(maxDev, Math.abs(m.vx / v - 1));
      }
      H.run(H.tr.sampleAtBeat(1.5));
      const hit = H.events.find((e) => e.type === Evt.edgeHit && e.id === m.id)!;
      return { off: (hit.time - H.tr.sampleAtBeat(1)) / SR, maxDev };
    };
    // Within reach of 5 %: lands on the grid.
    expect(run(1, 0.004).off).toBeCloseTo(0.004, 3);
    const near = run(0.33, 0.004);
    expect(Math.abs(near.off)).toBeLessThan(0.0005);
    // Out of reach: moved toward the grid, never more than 5 %.
    const far = run(0.33, 0.025);
    expect(far.off).toBeLessThan(0.022);
    expect(far.off).toBeGreaterThan(0);
    expect(far.maxDev).toBeLessThanOrEqual(0.05 + 1e-9);
    // Feral and Drift: no steering.
    expect(run(0.66, 0.025).off).toBeCloseTo(0.025, 3);
  });

  it('Drift: an orbit is pulled toward the nearest whole number of bars', () => {
    const H = worldHarness({ leash: 0.66 });
    const big = H.world.createMass(0, 0, 0.14, 0, 0, false)!;
    H.world.park(big, true);
    const s = H.world.createMass(0.2, 0, 0.02, 0, 0, false)!;
    s.flags |= Flag.Free;
    s.vy = Math.sqrt((H.world.laws.massG * big.mass) / 0.2);
    const bar = H.tr.samplesPerBar / SR; // 2 s at 120 BPM
    H.run(SR * 6);
    const early = s.orbitPeriod;
    H.run(SR * 60);
    expect(s.orbitParent).toBe(big.id);
    expect(early).toBeGreaterThan(0);
    // Pulled toward the nearest of 1, 2, 4 or 8 bars (compared logarithmically), not always toward 1.
    const target = [1, 2, 4, 8].map((n) => n * bar).reduce((a, b) => (Math.abs(Math.log(early / b)) < Math.abs(Math.log(early / a)) ? b : a));
    expect(Math.abs(Math.log(s.orbitPeriod / target))).toBeLessThan(Math.abs(Math.log(early / target)));
  });
});

describe('interruptions', () => {
  it('resume restarts the groove at the next downbeat', () => {
    const { core, gov } = coreHarness();
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.intent(Intent.createPulsar, 0, [0, 0, -1]);
    core.runUntil(SR * 1.3);
    core.suspend();
    const frame = SR * 5.1;
    core.resume(frame);
    expect(core.simTime).toBe(frame);
    const n = gov.events.length;
    core.runUntil(SR * 12);
    const fires = gov.events.slice(n).filter((e) => e.type === Evt.pulsarFire);
    const first = fires[0];
    expect(first.time).toBeCloseTo(core.transport.nextDownbeat(frame, true), 6);
  });
});

describe('with the real Governor', () => {
  it('runs a random session without throwing or NaN snapshots', () => {
    const wm = WorkingMemory.create([installLawDefaults, installGovernorConstants], false);
    const core = new SimCore({ sampleRate: SR, wm, governor: (o) => new Governor(o), w: 16 / 9, h: 1, firstVisit: true });
    const rng = new Rng(3);
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    for (let i = 0; i < 80; i++) {
      const t = i * SR * 0.2;
      const x = rng.range(-0.8, 0.8);
      const y = rng.range(-0.45, 0.45);
      const k = i % 5;
      if (k === 0) core.intent(Intent.createPulse, t, [x, y, 1]);
      else if (k === 1) core.intent(Intent.createSparks, t, [x, y, 1, 1, 3]);
      else if (k === 2) {
        core.intent(Intent.beginMass, t, [x, y, 0.05], 0, i);
        core.intent(Intent.releaseMass, t + 3000, [x, y, 0.06, 0, 0, 0], 0, i);
      } else if (k === 3) core.intent(Intent.createString, t, [x, y, x + 0.2, y]);
      else core.intent(Intent.beginStream, t, [x, y], 0, i), core.intent(Intent.endStream, t + 4000, [x + 0.1, y], 0, i);
    }
    const f = new Float64Array(70000);
    core.runUntil(SR * 20);
    core.writeSnapshot(f);
    expect(core.world.count()).toBeGreaterThan(0);
    expect(f.every((v) => Number.isFinite(v))).toBe(true);
  });
});
