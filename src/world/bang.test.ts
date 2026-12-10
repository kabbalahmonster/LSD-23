/**
 * Big Crunch and the Bang as an explosion (owner, 2026-12-10: "Holding Big Crunch sent them to the
 * center but did not cause any to explode. I want collision and explosion with both visual and audio
 * results"). Matter meets and collides at the centre while crunching; the Bang blasts free matter
 * outward and fixed matter out past home, springing back home over the bar.
 */
import { describe, it, expect } from 'vitest';
import { Evt } from '../core/protocol';
import { Kind, Flag } from '../core/types';
import { worldHarness, SR } from './test-harness';
import { CrunchPhase } from './world';
import type { Body } from './body';

function scene(crunch: number) {
  const h = worldHarness({ w: 1, h: 16 / 9 }); // a phone, portrait: 1 su short side
  h.macros({ crunch });
  const w = h.world;
  const pulsar = w.createPulsar(0.12, -0.3, -1, 0)!;
  const parked: Body[] = [];
  for (const [x, y, r] of [[0.2, 0.25, 0.04], [-0.18, 0.3, 0.05], [-0.2, -0.2, 0.03], [0.22, -0.05, 0.035]] as const) {
    const m = w.createMass(x, y, r, 0, 0, false)!;
    w.park(m, true);
    parked.push(m);
  }
  const free: Body[] = [];
  for (const [x, y] of [[0.1, 0.4], [-0.1, -0.4]] as const) {
    const m = w.createMass(x, y, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    free.push(m);
  }
  w.createSparks(0, 0.1, 0.3, 0, 3, 0);
  h.run(SR * 0.25);
  const start = h.t;
  w.beginCrunch(start);
  h.run(start + SR * 1.6);
  const crunchEnd = h.t;
  w.releaseCrunch(h.t);
  // Run up to the Bang.
  while (w.crunchPhase !== CrunchPhase.Bang) h.run(h.t + h.step);
  const bang = w.bangTime;
  const unitsIn = w.count();
  return { h, w, pulsar, parked, free, start, crunchEnd, bang, unitsIn };
}

describe('the Crunch: matter meets at the centre and collides', () => {
  it('parked Masses fall in with free matter and real collision events fire (sounding through the Governor)', () => {
    const { h, start, bang } = scene(0);
    const hits = h.events.filter((e) => e.type === Evt.collision && e.time >= start && e.time < bang);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    // Several distinct pairs, not one pair buzzing.
    const pairs = new Set(hits.map((e) => `${Math.min(e.id, e.other)}-${Math.max(e.id, e.other)}`));
    expect(pairs.size).toBeGreaterThanOrEqual(2);
    // No Fuse or Split while crunching, and nothing parked was knocked loose or swallowed.
    expect(h.events.some((e) => (e.type === Evt.fuse || e.type === Evt.split) && e.time >= start && e.time < bang)).toBe(false);
  });
});

describe('the Bang is an explosion', () => {
  for (const crunch of [0, 1]) {
    it(`Crunch macro ${crunch}: free matter bursts outward fast, then drag settles it`, () => {
      const { h, w, free, bang } = scene(crunch);
      const v0 = Math.min(...free.map((m) => Math.hypot(m.vx, m.vy)));
      const want = 4 * (0.5 + crunch) * 0.8;
      expect(v0).toBeGreaterThanOrEqual(want * 0.8);
      // Path travelled in the first half second (walls and other matter may turn it).
      const moved = free.map(() => 0);
      while (h.t < bang + SR * 0.5) {
        const p = free.map((m) => [m.x, m.y]);
        h.run(h.t + h.step);
        free.forEach((m, i) => (moved[i] += Math.hypot(m.x - p[i][0], m.y - p[i][1])));
      }
      // At Crunch 0, about a third of a phone's short side in half a second; more with Crunch.
      for (const d of moved) expect(d).toBeGreaterThan(crunch ? 0.8 : 0.3);
      h.run(bang + h.tr.samplesPerBar);
      // Settled: the drag has taken most of the speed by the bar's end.
      for (const m of free) expect(Math.hypot(m.vx, m.vy)).toBeLessThan(v0 * 0.15);
      expect(w.crunchPhase === CrunchPhase.Bang || w.crunchPhase === CrunchPhase.None).toBe(true);
    });
  }

  it('parked matter and Pulsars blast out past home, then are exactly home at the bar end', () => {
    const { h, w, pulsar, parked, bang } = scene(0);
    const fixed = [pulsar, ...parked];
    const home = fixed.map((b) => Math.hypot(b.homeX, b.homeY));
    const atBang = fixed.map((b) => Math.hypot(b.x, b.y));
    for (let i = 0; i < fixed.length; i++) expect(atBang[i]).toBeLessThan(home[i] * 0.6); // the Crunch pulled them in
    const peak = fixed.map(() => 0);
    const end = bang + h.tr.samplesPerBar;
    while (h.t < end - h.step) {
      h.run(h.t + h.step);
      fixed.forEach((b, i) => (peak[i] = Math.max(peak[i], Math.hypot(b.x, b.y))));
    }
    // Overshoot: each goes visibly beyond home (> 15 % of its home distance).
    for (let i = 0; i < fixed.length; i++) expect(peak[i]).toBeGreaterThan(home[i] * 1.15);
    h.run(end + h.step * 2);
    expect(w.crunchPhase).toBe(CrunchPhase.None);
    for (const b of fixed) {
      expect(Math.hypot(b.x - b.homeX, b.y - b.homeY)).toBeLessThan(1e-6);
      if (b.kind === Kind.Mass) expect(b.flags & Flag.Parked).toBeTruthy();
    }
  });

  it('conserves matter: nothing parked is destroyed, Sparks are not created by the Bang', () => {
    const { h, w, parked, unitsIn } = scene(1);
    const bornAfter = () => h.events.filter((e) => e.type === Evt.objectBorn && e.kind !== Kind.Pulse && e.time >= w.bangTime);
    h.run(w.bangTime + h.tr.samplesPerBar * 1.2);
    expect(bornAfter().length).toBe(0);
    for (const m of parked) expect(m.gone).toBe(false);
    expect(w.count(Kind.Mass)).toBe(6);
    expect(unitsIn).toBeGreaterThan(0);
  });
});
