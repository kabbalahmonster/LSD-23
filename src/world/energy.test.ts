/**
 * Stream energies in the World (27-stream-energies.md, D60): movement, trails and lifetimes per energy, every
 * interaction in the spec's table, Lightning's arc limits, Acid's pools, the Hold / Crunch / Panic rules, and
 * conservation (whatever an energy destroys dies through the normal death path, so its units go back).
 */
import { describe, it, expect } from 'vitest';
import { Evt, EnergyAct, Intent, OE, SNAP_HEADER, OBJ_STRIDE, OF, SNAP_SIZE, SNAP_FX_BASE, FX } from '../core/protocol';
import { Energy, Flag, Gravity, Kind } from '../core/types';
import { worldHarness, coreHarness, SR, type Harness } from './test-harness';
import { DiedBy } from './world';
import type { Body } from './body';
import { ARCS_PER_STEP, MAX_HOPS, POOL_R } from './energy';
import { FX_POOLS } from '../core/protocol';

const BEAT = SR / 2; // 120 bpm
const BAR = BEAT * 4;
const GRID = BEAT / 4;

function stream(h: Harness, e: number, x: number, y: number): Body {
  const b = h.world.createStream(x, y, h.t, 0, h.t, e);
  if (!b) throw new Error('no stream');
  return b;
}
function release(h: Harness, b: Body): void {
  b.flags &= ~Flag.Drawing;
  b.releaseTime = h.t;
}
const energyEvents = (h: Harness, act: number) => h.events.filter((e) => e.type === Evt.energy && e.a === act);
const died = (h: Harness, id: number) => h.events.find((e) => e.type === Evt.objectDied && e.id === id);

describe('movement and trails, per energy', () => {
  it('Plasma is unchanged: the head is exactly under the finger, and the trail drifts with the Laws', () => {
    const { core } = coreHarness();
    core.intent(Intent.beginStream, -1, [0, 0], 0, 7);
    core.runUntil(SR * 0.05);
    core.intent(Intent.extendStream, -1, [0.2, 0.1], 0, 7);
    core.runUntil(SR * 0.1);
    let s: Body | undefined;
    core.world.forEach((m) => {
      if (m.kind === Kind.Stream) s = m as Body;
    });
    expect(s).toBeDefined();
    expect(s!.energy).toBe(Energy.Plasma);
    expect(s!.x).toBeCloseTo(0.2, 9);
    expect(s!.y).toBeCloseTo(0.1, 9);
  });

  it('beginStream carries the energy (p2), and junk energy values are Plasma', () => {
    const { core } = coreHarness();
    core.intent(Intent.beginStream, -1, [0, 0, Energy.Acid], 0, 1);
    core.intent(Intent.beginStream, -1, [0.1, 0, 99], 0, 2);
    core.intent(Intent.beginStream, -1, [0.2, 0, NaN], 0, 3);
    core.runUntil(SR * 0.05);
    const es: number[] = [];
    core.world.forEach((m) => {
      if (m.kind === Kind.Stream) es.push((m as Body).energy);
    });
    expect(es.sort()).toEqual([0, 0, Energy.Acid]);
  });

  it('Fire: the head chases with inertia, overshoots, and keeps flying after release, slowing over about a second', () => {
    const h = worldHarness({ park: false });
    const b = stream(h, Energy.Fire, -0.3, 0);
    b.tx = 0.1;
    b.ty = 0;
    h.run(SR * 0.03);
    expect(b.x).toBeLessThan(0.05); // it lags the finger
    let peak = -1;
    for (let i = 0; i < 40; i++) {
      h.run(h.t + h.step);
      peak = Math.max(peak, b.x);
    }
    expect(peak).toBeGreaterThan(0.1 + 0.01); // overshoots and swings
    // Thrown: release while moving.
    b.tx = 0.4;
    h.run(h.t + SR * 0.05);
    const v0 = Math.hypot(b.hvx, b.hvy);
    expect(v0).toBeGreaterThan(0.3);
    release(h, b);
    const x0 = b.x;
    h.run(h.t + SR * 0.25);
    expect(b.x).toBeGreaterThan(x0 + 0.02); // keeps flying
    h.run(h.t + SR * 1);
    expect(Math.hypot(b.hvx, b.hvy)).toBeLessThan(v0 * 0.4); // slowing over about a second
  });

  it('Fire: a trail of at most 32 points, rising under Gravity Down (Plasma sinks)', () => {
    const h = worldHarness({ park: false });
    h.laws({ gravity: Gravity.Down, gravityStrength: 1 });
    const f = stream(h, Energy.Fire, -0.4, 0);
    const p = stream(h, Energy.Plasma, -0.4, -0.3);
    for (let i = 0; i < 80; i++) {
      f.tx = -0.4 + i * 0.01;
      h.run(h.t + h.step);
    }
    expect(f.pointCount).toBeLessThanOrEqual(32);
    expect(f.pointCount).toBeGreaterThan(10);
    release(h, f);
    // Plasma's trail (one point, then drift) vs Fire's: Fire's tail rises.
    const tail = (b: Body) => b.points![((b.head - b.pointCount + 1 + 64) % 64) * 2 + 1];
    const y0 = tail(f);
    const py0 = p.y;
    h.run(h.t + SR * 0.5);
    expect(tail(f)).toBeGreaterThan(y0 + 0.01);
    expect(tail(p)).toBeLessThan(py0); // Plasma's points still fall with the Laws
  });

  it('Fire burns out faster than Plasma (1.5 s half-life vs 4 s); Acid lasts longer (× 1.5)', () => {
    const h = worldHarness({ park: false });
    const ids = [Energy.Plasma, Energy.Fire, Energy.Acid].map((e, i) => {
      const b = stream(h, e, -0.3 + i * 0.3, 0.3);
      release(h, b);
      return b;
    });
    h.run(SR * 7);
    const [pl, fi, ac] = ids;
    expect(fi.gone).toBe(true);
    expect(pl.gone).toBe(false);
    expect(ac.temperature).toBeGreaterThan(pl.temperature);
    expect(died(h, fi.id)!.a).toBe(DiedBy.cooled);
  });

  it('Lightning: the head snaps one straight segment per grid step and holds between, with a zigzag trail', () => {
    const h = worldHarness({ park: false });
    h.run(GRID * 0.5); // between grid points
    const b = stream(h, Energy.Lightning, -0.3, 0);
    b.tx = 0;
    b.ty = 0.1;
    const xs: number[] = [];
    const ts: number[] = [];
    while (h.t < GRID * 3.5) {
      h.run(h.t + h.step);
      xs.push(b.x);
      ts.push(h.t);
    }
    // Changes happen only in the steps containing a grid point.
    for (let i = 1; i < xs.length; i++) {
      if (xs[i] !== xs[i - 1]) {
        const t0 = ts[i] - h.step;
        const g = Math.ceil(t0 / GRID) * GRID;
        expect(g).toBeLessThan(ts[i]);
      }
    }
    expect(b.x).toBeCloseTo(0, 9);
    const seg = h.events.filter((e) => e.type === Evt.strike && e.id === b.id && e.b === 5);
    expect(seg.length).toBe(1); // one note per segment, on the grid
    expect(seg[0].time % GRID).toBeCloseTo(0, 3);
    expect(b.pointCount).toBe(3); // start, zigzag jog, end
  });

  it('Lightning: the trail fades within a beat and the Stream lives one bar after release', () => {
    const h = worldHarness({ park: false });
    const b = stream(h, Energy.Lightning, -0.4, 0);
    for (let i = 1; i <= 6; i++) {
      b.tx = -0.4 + i * 0.1;
      h.run(i * GRID + h.step);
    }
    expect(b.pointCount).toBeGreaterThan(4);
    release(h, b);
    const rel = h.t;
    h.run(rel + BEAT * 1.05);
    expect(b.pointCount).toBe(1);
    expect(b.gone).toBe(false);
    h.run(rel + BAR + h.step * 2);
    expect(b.gone).toBe(true);
  });

  it('Acid: the head lags like syrup (~0.15 s), and falls under Gravity once let go', () => {
    const h = worldHarness({ park: false });
    h.laws({ gravity: Gravity.Down, gravityStrength: 1 });
    const b = stream(h, Energy.Acid, 0, 0);
    b.tx = 0.2;
    h.run(SR * 0.15);
    expect(b.x).toBeGreaterThan(0.2 * 0.5);
    expect(b.x).toBeLessThan(0.2 * 0.75); // one time constant: ~63 %
    h.run(SR * 0.8);
    expect(b.x).toBeCloseTo(0.2, 2);
    release(h, b);
    const y0 = b.y;
    h.run(h.t + SR * 0.6);
    expect(b.y).toBeLessThan(y0 - 0.03);
  });

  it('Acid drips every bar into pools that last two bars; never more than 8 alive', () => {
    const h = worldHarness({ park: false, w: 1, h: 1 });
    const streams: Body[] = [];
    for (let i = 0; i < 5; i++) {
      const b = stream(h, Energy.Acid, -0.4 + i * 0.2, 0.3);
      b.tx = b.x + 0.05;
      b.ty = 0.2;
      streams.push(b);
    }
    h.run(SR * 0.4);
    for (const b of streams) b.flags |= Flag.Immortal;
    h.run(BAR * 1.6);
    const pools = energyEvents(h, EnergyAct.pool);
    expect(pools.length).toBeGreaterThanOrEqual(5);
    let maxAlive = 0;
    while (h.t < BAR * 5) {
      h.run(h.t + h.step * 4);
      maxAlive = Math.max(maxAlive, h.world.energy.poolCount());
    }
    expect(maxAlive).toBeLessThanOrEqual(FX_POOLS);
    expect(maxAlive).toBeGreaterThan(5);
    // Kill the streams: their pools are gone within two bars.
    for (const b of streams) h.world.kill(b, h.t, DiedBy.deleted, 0);
    h.run(h.t + BAR * 2.2);
    expect(h.world.energy.poolCount()).toBe(0);
  });
});

describe('Fire on what it touches', () => {
  it('a Mass: heats (cooling resets, +1 semitone per 0.5 s up to +5), is pushed, ignites at 1.5 s, bursts a bar later into up to 3 Sparks', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0, 0, 0.05, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.temperature = 0.4;
    const f = stream(h, Energy.Fire, 0.06, 0);
    f.flags |= Flag.Immortal;
    const hold = () => {
      f.tx = m.x + 0.05;
      f.ty = m.y;
    };
    hold();
    h.run(SR * 0.6);
    expect(m.temperature).toBeGreaterThan(0.95);
    expect(m.pitchSemis).toBeGreaterThanOrEqual(1);
    expect(energyEvents(h, EnergyAct.heat).length).toBeGreaterThan(0);
    expect(h.events.some((e) => e.type === Evt.strike && e.id === m.id && e.b === 4 && e.other === f.id)).toBe(true);
    while (h.t < SR * 1.7) {
      hold();
      h.run(h.t + h.step);
    }
    expect(m.pitchSemis).toBeLessThanOrEqual(5);
    expect(energyEvents(h, EnergyAct.ignite).some((e) => e.id === m.id)).toBe(true);
    expect(m.burnUntil).toBeGreaterThan(0);
    const sparksBefore = h.world.count(Kind.Spark);
    h.run(h.t + BAR + h.step);
    expect(m.gone).toBe(true);
    expect(died(h, m.id)!.a).toBe(DiedBy.annihilated);
    expect(energyEvents(h, EnergyAct.burst).length).toBe(1);
    const born = h.world.count(Kind.Spark) - sparksBefore;
    expect(born).toBeGreaterThan(0);
    expect(born).toBeLessThanOrEqual(3);
  });

  it('is pushed along the head’s motion', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0, 0, 0.04, 0, 0, false)!;
    m.flags |= Flag.Free;
    const f = stream(h, Energy.Fire, -0.1, 0);
    f.tx = 0.3;
    h.run(SR * 0.3);
    expect(m.vx).toBeGreaterThan(0.01);
  });

  it('a String: a hard pluck, then it burns through after 0.5 s', () => {
    const h = worldHarness({ park: false });
    const s = h.world.createString(-0.2, 0, 0.2, 0, 0)!;
    const f = stream(h, Energy.Fire, 0, 0.01);
    h.run(SR * 0.2);
    expect(h.events.some((e) => e.type === Evt.strike && e.id === s.id && e.strength === 1)).toBe(true);
    expect(s.gone).toBe(false);
    h.run(SR * 0.7);
    expect(s.gone).toBe(true);
    expect(died(h, s.id)!.a).toBe(DiedBy.burnt);
    void f;
  });

  it('a Spark: ignited once, ×1.5 speed, lives twice as long', () => {
    const h = worldHarness({ park: false });
    h.world.createSparks(0, 0, 0.0, 0.0001, 1, 0);
    const sp = h.world.allBodies().find((b) => b.kind === Kind.Spark)!;
    sp.vx = 0.01;
    sp.vy = 0;
    const hl = sp.halfLife;
    stream(h, Energy.Fire, 0, 0);
    h.run(h.step * 2);
    expect(sp.ignited).toBe(true);
    expect(sp.halfLife).toBeCloseTo(hl * 2, 9);
    expect(Math.abs(sp.vx)).toBeGreaterThan(0.014);
  });

  it('a Pulsar is immune; a Void swallows the head with a hiss', () => {
    const h = worldHarness({ park: false });
    const p = h.world.createPulsar(-0.3, 0, -1, 0)!;
    const fp = stream(h, Energy.Fire, -0.3, 0);
    fp.flags |= Flag.Immortal;
    const v = h.world.createVoid(0.3, 0, 0.06, 0)!;
    h.world.park(v, true);
    const fv = stream(h, Energy.Fire, 0.3, 0.02);
    fv.flags |= Flag.Immortal;
    const fvId = fv.id;
    h.run(SR * 2.5);
    expect(p.gone).toBe(false);
    expect(h.events.some((e) => e.type === Evt.energy && e.id === p.id)).toBe(false);
    expect(energyEvents(h, EnergyAct.hiss).length).toBeGreaterThan(0);
    // (fv's Body may be pooled and reused once it has gone: judge by its events.)
    expect(died(h, fvId)?.a).toBe(DiedBy.swallowed);
    expect(h.events.some((e) => e.type === Evt.swallow && e.id === fvId && e.other === v.id)).toBe(true);
  });

  it('another Stream: Fire + Acid boils both down by half; Fire + Lightning both louder for a beat; Fire + Fire merge', () => {
    const h = worldHarness({ park: false });
    const a = stream(h, Energy.Acid, -0.3, 0.3);
    for (let i = 0; i < 20; i++) {
      a.tx = -0.3 + i * 0.02;
      h.run(h.t + h.step);
    }
    release(h, a);
    const before = a.pointCount;
    const f = stream(h, Energy.Fire, a.x, a.y);
    h.run(h.t + h.step * 2);
    expect(energyEvents(h, EnergyAct.boil).length).toBeGreaterThan(0);
    expect(a.pointCount).toBeLessThanOrEqual(Math.ceil(before / 2) + 2); // halved, then the falling head lays a point a step
    // Fire + Lightning
    const l = stream(h, Energy.Lightning, 0.3, -0.3);
    f.tx = 0.3;
    f.ty = -0.3;
    h.run(h.t + SR * 0.5);
    expect(energyEvents(h, EnergyAct.boost).length).toBeGreaterThan(0);
    expect(l.boostUntil).toBeGreaterThan(0);
    // Fire + Fire: the one not under a finger merges into the drawn one.
    const g = stream(h, Energy.Fire, f.x, f.y);
    release(h, g);
    h.run(h.t + h.step * 2);
    expect(died(h, g.id)?.a).toBe(DiedBy.fused);
    expect(died(h, f.id)).toBeUndefined();
  });

  it('a Visitor is told to flee', () => {
    const h = worldHarness({ park: false });
    const vb = h.world.createVisitor(0, 0, 100, 0, 0);
    stream(h, Energy.Fire, 0.02, 0);
    h.run(h.step * 2);
    const e = energyEvents(h, EnergyAct.flee);
    expect(e.length).toBe(1);
    expect(e[0].id).toBe(vb.id);
  });
});

describe('Lightning arcs', () => {
  it('strike a Mass within 0.15 su on the next grid step (full impulse, kick away), not one beyond', () => {
    const h = worldHarness({ park: false });
    const near = h.world.createMass(0.12 + 0.03, 0, 0.03, 0, 0, false)!;
    near.flags |= Flag.Free;
    const far = h.world.createMass(-0.2 - 0.03, 0, 0.03, 0, 0, false)!;
    far.flags |= Flag.Free;
    h.run(GRID * 0.3);
    const l = stream(h, Energy.Lightning, 0, 0);
    h.run(GRID * 1.3);
    const st = h.events.filter((e) => e.type === Evt.strike && e.b === 4 && e.other === l.id);
    expect(st.some((e) => e.id === near.id && e.strength === 1)).toBe(true);
    expect(st.some((e) => e.id === far.id)).toBe(false);
    expect(st[0].time % GRID).toBeCloseTo(0, 3); // on the grid (Groove)
    expect(near.vx).toBeGreaterThan(0.5);
    expect(h.world.energy.arcsMade).toBeGreaterThan(0);
  });

  it('chain at most 3 hops; at most 3 strikes per grid step across all Lightning Streams', () => {
    const h = worldHarness({ park: false, w: 1.6, h: 1 });
    // A line of Masses 0.1 apart: a chain could run along it.
    for (let i = 0; i < 8; i++) {
      const m = h.world.createMass(-0.6 + i * 0.12, 0, 0.02, 0, 0, false)!;
      m.flags |= Flag.Free | Flag.Immortal;
    }
    h.run(GRID * 0.3);
    const ls = [stream(h, Energy.Lightning, -0.7, 0), stream(h, Energy.Lightning, 0.4, 0), stream(h, Energy.Lightning, 0, 0.05)];
    for (const l of ls) l.flags |= Flag.Immortal;
    const t0 = h.t;
    h.run(t0 + GRID * 6);
    const arcs = h.events.filter((e) => e.type === Evt.energy && e.a === EnergyAct.arc);
    const perStep = new Map<number, number>();
    const perStream = new Map<string, number>();
    for (const e of arcs) {
      const step = Math.round(e.time / GRID);
      perStep.set(step, (perStep.get(step) ?? 0) + 1);
      const k = `${step}:${e.b}`;
      perStream.set(k, (perStream.get(k) ?? 0) + 1);
    }
    expect(arcs.length).toBeGreaterThan(3);
    for (const n of perStep.values()) expect(n).toBeLessThanOrEqual(ARCS_PER_STEP);
    for (const n of perStream.values()) expect(n).toBeLessThanOrEqual(MAX_HOPS);
  });

  it('are quantized to the grid below Feral and free at Feral', () => {
    for (const leash of [0, 0.66, 1]) {
      const h = worldHarness({ park: false, leash });
      const m = h.world.createMass(0.1, 0, 0.03, 0, 0, false)!;
      m.flags |= Flag.Immortal;
      h.run(GRID * 0.37);
      stream(h, Energy.Lightning, 0, 0).flags |= Flag.Immortal;
      h.run(h.t + h.step);
      h.run(GRID * 3);
      const arcs = energyEvents(h, EnergyAct.arc);
      expect(arcs.length).toBeGreaterThan(0);
      const onGrid = arcs.every((e) => Math.abs(e.time / GRID - Math.round(e.time / GRID)) < 1e-6);
      if (leash < 1) expect(onGrid).toBe(true);
      else expect(arcs[0].time).toBeLessThan(GRID); // Feral: at once, not waiting for the grid
    }
  });

  it('pluck a String at full strength; charge a Pulsar (one extra striking ring on the next beat, once a bar); ground into a Void', () => {
    const h = worldHarness({ park: false, w: 1.6, h: 1 });
    const s = h.world.createString(-0.6, -0.2, -0.6, 0.2, 0)!;
    const p = h.world.createPulsar(0, 0.3, -1, 0)!;
    const v = h.world.createVoid(0.6, 0, 0.04, 0)!;
    h.world.park(v, true);
    h.run(GRID * 0.3);
    for (const [x, y] of [[-0.5, 0], [0, 0.2], [0.5, 0]] as const) stream(h, Energy.Lightning, x, y).flags |= Flag.Immortal;
    h.run(BAR * 1.5);
    expect(h.events.some((e) => e.type === Evt.strike && e.id === s.id && e.b === 4 && e.strength === 1)).toBe(true);
    const charges = energyEvents(h, EnergyAct.charge).filter((e) => e.id === p.id);
    expect(charges.length).toBeGreaterThanOrEqual(1);
    expect(charges.length).toBeLessThanOrEqual(2); // once per bar
    const t = charges[0].time;
    const nextBeat = Math.ceil((t + 1) / BEAT) * BEAT;
    expect(h.events.some((e) => e.type === Evt.pulsarFire && e.id === p.id && Math.abs(e.time - nextBeat) < 1 && e.strength === 1)).toBe(true);
    expect(p.gone).toBe(false);
    const ground = energyEvents(h, EnergyAct.ground);
    expect(ground.some((e) => e.id === v.id)).toBe(true);
    expect(v.rimPageCount).toBeGreaterThan(0);
  });

  it('strike Visitors like Masses', () => {
    const h = worldHarness({ park: false });
    const vb = h.world.createVisitor(0.1, 0, 100, 0, 0);
    h.run(GRID * 0.3);
    stream(h, Energy.Lightning, 0, 0);
    h.run(GRID * 1.5);
    expect(h.events.some((e) => e.type === Evt.strike && e.id === vb.id && e.b === 4)).toBe(true);
  });
});

describe('Acid on what it touches', () => {
  it('a Mass corrodes (0.01 su per beat) and dissolves under the minimum radius: annihilation, units back', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0, 0, 0.035, 0, 0, false)!;
    const a = stream(h, Energy.Acid, 0.03, 0);
    a.flags |= Flag.Immortal;
    a.tx = 0.03;
    h.run(BEAT * 1);
    expect(m.radius).toBeLessThan(0.035 - 0.007);
    expect(m.radius).toBeGreaterThan(0.035 - 0.013);
    expect(energyEvents(h, EnergyAct.corrode).length).toBeGreaterThan(0);
    h.run(BEAT * 3);
    expect(m.gone).toBe(true);
    expect(died(h, m.id)!.a).toBe(DiedBy.annihilated);
    expect(energyEvents(h, EnergyAct.dissolve).some((e) => e.id === m.id)).toBe(true);
  });

  it('destroys slower at Locked (× 0.5)', () => {
    const r = (leash: number) => {
      const h = worldHarness({ park: false, leash });
      const m = h.world.createMass(0, 0, 0.05, 0, 0, false)!;
      stream(h, Energy.Acid, 0.03, 0).flags |= Flag.Immortal;
      h.run(BEAT);
      return 0.05 - m.radius;
    };
    expect(r(0)).toBeCloseTo(r(0.33) / 2, 3);
  });

  it('a String detunes (−0.05 tension per beat) and snaps at 0; a Spark dissolves; a Void grows; a Pulsar is immune', () => {
    const h = worldHarness({ park: false, w: 1.6, h: 1 });
    const s = h.world.createString(-0.6, -0.1, -0.6, 0.1, 0)!;
    s.tension = 0.12;
    const v = h.world.createVoid(0.6, 0, 0.04, 0)!;
    h.world.park(v, true);
    const p = h.world.createPulsar(0, 0.3, -1, 0)!;
    h.world.createSparks(0, -0.3, 0, 0.0001, 1, 0);
    const sp = h.world.allBodies().find((b) => b.kind === Kind.Spark)!;
    sp.vx = sp.vy = 0;
    for (const [x, y] of [[-0.6, 0], [0.6 + 0.05, 0], [0, 0.3], [0, -0.3]] as const) stream(h, Energy.Acid, x, y).flags |= Flag.Immortal;
    const r0 = v.radius;
    h.run(BEAT * 0.5);
    expect(s.tension).toBeLessThan(0.12);
    expect(sp.gone).toBe(true);
    expect(died(h, sp.id)!.a).toBe(DiedBy.dissolved);
    h.run(BEAT * 3);
    expect(s.gone).toBe(true);
    expect(v.radius).toBeGreaterThan(r0 + 0.005);
    expect(p.gone).toBe(false);
  });

  it('pools slow matter crossing them (× 0.5 on the way in) and corrode it; Visitors keep out', () => {
    const h = worldHarness({ park: false });
    const ef = h.world.energy;
    ef.poolAlive[0] = 1;
    ef.poolX[0] = 0;
    ef.poolY[0] = 0;
    ef.poolBorn[0] = 0;
    ef.poolOwner[0] = -1;
    const m = h.world.createMass(-0.2, 0, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.vx = 1;
    const vb = h.world.createVisitor(0.01, 0.0, 100, 0, 0);
    let v0 = 0;
    let slowed = false;
    while (h.t < SR * 0.4) {
      v0 = m.vx;
      h.run(h.t + h.step);
      if (m.inPools & 1 && !slowed) {
        slowed = true;
        expect(m.vx).toBeCloseTo(v0 * 0.5, 2);
      }
    }
    expect(slowed).toBe(true);
    expect(m.radius).toBeLessThan(0.03);
    expect(Math.hypot(vb.x, vb.y)).toBeGreaterThanOrEqual(POOL_R + vb.radius - 1e-9);
  });
});

describe('never during Hold or the Big Crunch; Panic clears', () => {
  it('a Hold freezes energies: no contact, no arcs', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0.1, 0, 0.04, 0, 0, false)!;
    h.run(GRID * 0.3);
    h.world.hold(h.t);
    stream(h, Energy.Lightning, 0, 0);
    stream(h, Energy.Acid, 0.1, 0.02);
    const r0 = m.radius;
    h.run(BAR);
    expect(h.events.filter((e) => e.type === Evt.energy).length).toBe(0);
    expect(m.radius).toBe(r0);
  });

  it('the Crunch owns the world: no interactions while it runs', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0.1, 0, 0.04, 0, 0, false)!;
    m.flags |= Flag.Immortal;
    const a = stream(h, Energy.Acid, 0.1, 0.02);
    a.flags |= Flag.Immortal;
    h.world.beginCrunch(h.t);
    const n0 = h.events.length;
    h.run(SR * 1);
    expect(h.events.slice(n0).filter((e) => e.type === Evt.energy).length).toBe(0);
  });

  it('a Panic clears pools, drops and arcs', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0.1, 0, 0.04, 0, 0, false)!;
    m.flags |= Flag.Immortal;
    h.run(GRID * 0.3);
    stream(h, Energy.Lightning, 0, 0).flags |= Flag.Immortal;
    const ef = h.world.energy;
    ef.poolAlive[3] = 1;
    ef.dropAlive[2] = 1;
    h.run(GRID * 1.5);
    expect(ef.arcT.some((t) => t > 0)).toBe(true);
    h.world.panic(h.t);
    expect(ef.poolCount()).toBe(0);
    expect(ef.dropAlive.every((x) => x === 0)).toBe(true);
    expect(ef.arcT.every((t) => t < 0)).toBe(true);
  });
});

describe('conservation and the snapshot', () => {
  it('everything an energy destroys dies through objectDied (so the Governor releases its units)', () => {
    const h = worldHarness({ park: false, w: 1.6, h: 1 });
    const made: Body[] = [];
    for (let i = 0; i < 6; i++) made.push(h.world.createMass(-0.5 + i * 0.2, 0, 0.025, 0, 0, false)!);
    made.push(h.world.createString(-0.6, -0.2, 0.6, -0.2, 0)!);
    h.world.createSparks(0, 0.2, 0.1, 0, 3, 0);
    for (const e of [Energy.Fire, Energy.Lightning, Energy.Acid]) {
      const s = stream(h, e, -0.6, 0);
      s.flags |= Flag.Immortal;
    }
    for (let t = 0; t < SR * 8; t += h.step) {
      for (const b of h.world.allBodies()) if (b.kind === Kind.Stream && !b.gone) b.tx = Math.sin(t / SR) * 0.6;
      h.run(t + h.step);
    }
    const gone = h.world.allBodies().filter((b) => b.gone);
    for (const b of made) if (b.gone) expect(died(h, b.id)).toBeDefined();
    const bornIds = new Set(h.events.filter((e) => e.type === Evt.objectBorn).map((e) => e.id));
    const diedIds = new Set(h.events.filter((e) => e.type === Evt.objectDied).map((e) => e.id));
    for (const b of gone) if (bornIds.has(b.id)) expect(diedIds.has(b.id)).toBe(true);
    // No body ever left the world without its death event.
    for (const id of bornIds) {
      const b = h.world.get(id);
      if (!b || b.gone) expect(diedIds.has(id) || !b).toBe(true);
    }
    expect(made.some((b) => b.gone)).toBe(true);
  });

  it('the snapshot carries each Stream’s energy, and the effects section its pools and arcs', () => {
    const h = worldHarness({ park: false });
    const m = h.world.createMass(0.1, 0, 0.03, 0, 0, false)!;
    m.flags |= Flag.Immortal;
    h.run(GRID * 0.3);
    const l = stream(h, Energy.Lightning, 0, 0);
    h.world.energy.poolAlive[1] = 1;
    h.world.energy.poolX[1] = 0.2;
    h.world.energy.poolBorn[1] = h.t;
    h.run(GRID * 1.2);
    const f = new Float64Array(SNAP_SIZE);
    const n = h.world.writeObjects(f);
    let found = false;
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (f[o + OF.id] === l.id) {
        expect(f[o + OE.stream.energy]).toBe(Energy.Lightning);
        found = true;
      }
    }
    expect(found).toBe(true);
    expect(f[SNAP_FX_BASE + FX.poolCount]).toBe(1);
    expect(f[SNAP_FX_BASE + FX.pools]).toBeCloseTo(0.2, 9);
    expect(f[SNAP_FX_BASE + FX.arcCount]).toBeGreaterThan(0);
  });

  it('setEnergy changes a live Stream (Inspector ENERGY); other kinds ignore it', () => {
    const { core } = coreHarness();
    core.intent(Intent.beginStream, -1, [0, 0], 0, 5);
    core.intent(Intent.createPulse, -1, [0.3, 0.3, 1]);
    core.runUntil(SR * 0.05);
    let s: Body | undefined;
    core.world.forEach((m) => {
      if (m.kind === Kind.Stream) s = m as Body;
    });
    core.intent(Intent.setEnergy, -1, [s!.id, Energy.Fire]);
    core.runUntil(SR * 0.1);
    expect(s!.energy).toBe(Energy.Fire);
    core.intent(Intent.setEnergy, -1, [s!.id, 77]);
    core.runUntil(SR * 0.15);
    expect(s!.energy).toBe(Energy.Plasma);
  });
});
