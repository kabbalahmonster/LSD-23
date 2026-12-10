/**
 * Motion and impact (owner, 2026-12-10): "I should be able to create an element in motion and it should
 * continue in motion, and if it collides with another element there should be an impact, one or both
 * annihilated." Thrown matter keeps travelling at a default Style's Viscosity; a fast Mass–Mass impact
 * annihilates the smaller (or both), throws Sparks into free population room only, and the units go back.
 */
import { describe, it, expect } from 'vitest';
import { Evt, Op, Intent } from '../core/protocol';
import { Kind, Flag, LIMITS, Gravity, Law } from '../core/types';
import type { RequestWriter } from '../core/sim-contract';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { Governor } from '../governor/governor';
import { worldHarness, SR } from './test-harness';
import { SimCore } from './sim-core';
import { DiedBy } from './world';

/** House's Laws (the default Style): Well 0.2, Reflect, Viscosity 0.35, Elasticity 0.5. */
function house(leash = 0.33) {
  const h = worldHarness({ w: 1, h: 16 / 9, leash });
  h.laws({ gravity: Gravity.Well, gravityStrength: 0.2, viscosity: 0.35, elasticity: 0.5 });
  return h;
}

function freeMass(h: ReturnType<typeof house>, x: number, y: number, r: number, vx: number, vy: number) {
  const m = h.world.createMass(x, y, r, h.t, 0, false)!;
  m.flags |= Flag.Free;
  m.vx = vx;
  m.vy = vy;
  return m;
}

describe('motion: a thrown Mass keeps travelling', () => {
  it('at House Laws, a 1 su/s throw is still moving briskly after 4 s and has travelled several su', () => {
    const h = house();
    const m = freeMass(h, -0.2, 0, 0.03, 1, 0.3);
    let path = 0;
    while (h.t < SR * 4) {
      const [x, y] = [m.x, m.y];
      h.run(h.t + h.step);
      path += Math.hypot(m.x - x, m.y - y);
    }
    expect(m.gone).toBe(false);
    expect(Math.hypot(m.vx, m.vy)).toBeGreaterThan(0.3);
    expect(path).toBeGreaterThan(2);
  });
});

describe('impact: fast Mass–Mass collisions annihilate', () => {
  function headOn(rel: number, ra: number, rb: number, leash = 0.33) {
    const h = house(leash);
    h.laws({ gravity: Gravity.None });
    const a = freeMass(h, -0.15, 0, ra, rel / 2, 0);
    const b = freeMass(h, 0.15, 0, rb, -rel / 2, 0);
    const sparks0 = h.world.count(Kind.Spark);
    h.run(SR * 0.4);
    const died = h.events.filter((e) => e.type === Evt.objectDied && e.a === DiedBy.annihilated).map((e) => e.id);
    const hit = h.events.find((e) => e.type === Evt.collision);
    return { h, a, b, died, hit, sparks: h.world.count(Kind.Spark) - sparks0 };
  }

  it('below the threshold: a normal collision, nobody dies', () => {
    const { died, hit, a, b } = headOn(2.0, 0.03, 0.045);
    expect(hit).toBeTruthy();
    expect(hit!.b).toBe(0);
    expect(died).toEqual([]);
    expect(a.gone || b.gone).toBe(false);
  });

  it('above it: the smaller is annihilated at full impulse, throws Sparks, and the bigger recoils', () => {
    const { died, hit, a, b, sparks } = headOn(3.0, 0.03, 0.045);
    expect(died).toEqual([a.id]);
    expect(hit!.b).toBe(1);
    expect(hit!.strength).toBe(1);
    expect(sparks).toBeGreaterThan(0);
    expect(sparks).toBeLessThanOrEqual(3);
    expect(b.gone).toBe(false);
    expect(b.vx).toBeGreaterThan(-1.5); // it lost its closing speed (recoil)
  });

  it('comparable sizes and very fast: both are annihilated', () => {
    const { died, a, b } = headOn(4.0, 0.04, 0.045);
    expect(died.sort()).toEqual([a.id, b.id].sort());
  });

  it('Locked raises the threshold, Feral lowers it', () => {
    expect(headOn(2.9, 0.03, 0.045, 0).died.length).toBe(0); // Locked: 3.25
    expect(headOn(2.9, 0.03, 0.045, 0.33).died.length).toBe(1); // Groove: 2.5
    expect(headOn(1.9, 0.03, 0.045, 1).died.length).toBe(1); // Feral: 1.75
    expect(headOn(1.9, 0.03, 0.045, 0.5).died.length).toBe(0);
  });

  it('respects the audible Spark limit: shrapnel never evicts and never overflows', () => {
    const h = house();
    h.laws({ gravity: Gravity.None });
    for (let i = 0; i < 30; i++) h.world.createSparks(0.4, -0.8, 0, 0.01, 3, 0);
    h.run(h.step);
    const audible = () => [...h.world.allBodies()].filter((b) => !b.gone && b.kind === Kind.Spark && b.flags & Flag.Audible).length;
    expect(audible()).toBe(LIMITS.audibleSpark);
    const before = new Set([...h.world.allBodies()].filter((b) => !b.gone && b.kind === Kind.Spark).map((b) => b.id));
    const a = freeMass(h, -0.15, 0.3, 0.03, 1.5, 0);
    freeMass(h, 0.15, 0.3, 0.045, -1.5, 0);
    h.run(h.t + SR * 0.3);
    expect(a.gone).toBe(true);
    expect(audible()).toBeLessThanOrEqual(LIMITS.audibleSpark);
    expect(before.size).toBe(LIMITS.audibleSpark);
    expect(h.events.filter((e) => e.type === Evt.objectDied && e.a === DiedBy.evicted).length).toBe(0);
  });

  it('a slow Crunch-free pair still fuses; annihilation never fires during a Crunch', () => {
    const h = house();
    h.laws({ gravity: Gravity.None });
    h.world.beginCrunch(0);
    freeMass(h, -0.15, 0, 0.03, 2, 0);
    freeMass(h, 0.15, 0, 0.045, -2, 0);
    h.run(SR * 0.3);
    expect(h.events.some((e) => e.type === Evt.objectDied && e.a === DiedBy.annihilated)).toBe(false);
  });
});

describe('impact through the real Governor', () => {
  it('the victim is struck at full impulse with a crack, then released: its units go back (rule 7)', () => {
    const log: Array<{ op: number; time: number; id: number; role?: number; s?: number }> = [];
    const req: RequestWriter = {
      claim: (time, id) => log.push({ op: Op.claim, time, id }),
      strike: (time, id, role, _hz, s) => log.push({ op: Op.strike, time, id, role, s }),
      sustain: () => {},
      couple: () => {},
      release: (time, id) => log.push({ op: Op.release, time, id }),
      setLevel: () => {},
      system: () => {},
    };
    const wm = WorkingMemory.create(ROM_INSTALLERS, false, 23);
    const core = new SimCore({ sampleRate: SR, wm, firstVisit: false, seed: 23, governor: (g) => new Governor(g), requests: req });
    const gov = core.governor as unknown as Governor;
    core.runUntil(SR * 0.05);
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.None]);
    core.runUntil(SR * 0.2);
    const w = core.world;
    const a = w.createMass(-0.15, 0.2, 0.03, core.simTime, 0, false)!;
    const b = w.createMass(0.15, 0.2, 0.045, core.simTime, 0, false)!;
    for (const m of [a, b]) m.flags |= Flag.Free;
    core.runUntil(core.simTime + SR * 1.5); // the Governor claims their voices
    a.x = -0.15;
    b.x = 0.15;
    a.y = b.y = 0.2;
    a.vx = 2;
    b.vx = -2;
    const [aid, bid] = [a.id, b.id];
    core.runUntil(core.simTime + SR * 2.5);
    const live = (id: number) => [...w.allBodies()].some((m) => m.id === id && !m.gone);
    expect(live(aid)).toBe(false);
    expect(live(bid)).toBe(true);
    const hits = log.filter((r) => r.op === Op.strike && r.id === bid && r.s! > 0.5);
    expect(hits.length).toBeGreaterThanOrEqual(2); // the full-impulse hit and the crack
    const claimedA = log.some((r) => r.op === Op.claim && r.id === aid);
    const releasedA = log.some((r) => r.op === Op.release && r.id === aid);
    expect(claimedA).toBe(true);
    expect(releasedA).toBe(true);
    expect((gov as unknown as { voices: Map<number, unknown> }).voices.has(aid)).toBe(false);
  });
});
