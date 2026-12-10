import { describe, it, expect } from 'vitest';
import { Kind, Flag, Gravity, Edges, PulsarRate, LIMITS } from '../core/types';
import { Evt } from '../core/protocol';
import { ringSpacing, lightSpeed } from '../core/units';
import { worldHarness, SR } from './test-harness';
import { DiedBy, HoldState } from './world';
import type { Body } from './body';

const strikesOn = <E extends { type: number; id: number }>(events: E[], id: number): E[] => events.filter((e) => e.type === Evt.strike && e.id === id);

function parkedMass(h: ReturnType<typeof worldHarness>, x: number, y: number, r = 0.02): Body {
  const m = h.world.createMass(x, y, r, h.t, 0, false)!;
  h.world.park(m, true);
  return m;
}

describe('space and time', () => {
  const shapes: Array<[number, number]> = [
    [1, 1],
    [16 / 9, 1],
    [1, 16 / 9],
    [2.2, 1],
  ];
  for (const [w, h] of shapes) {
    for (const bpm of [90, 120, 174]) {
      for (const bpb of [3, 4]) {
        it(`a ring reaches 0.5 su in one bar and spacing is 0.5/bpb (${w.toFixed(2)}×${h.toFixed(2)}, ${bpm} BPM, ${bpb}/4)`, () => {
          const H = worldHarness({ w, h, bpm, bpb });
          expect(ringSpacing(bpb)).toBeCloseTo(0.5 / bpb, 12);
          expect(H.world.lightSpeed()).toBeCloseTo(lightSpeed(bpm, bpb), 12);
          const t0 = 1234.5;
          const far = parkedMass(H, 0.5, 0, 0.01);
          const near = parkedMass(H, -ringSpacing(bpb), 0, 0.01);
          H.world.createPulse(0, 0, 1, t0);
          H.run(t0 + H.tr.samplesPerBar * 1.2);
          const sf = strikesOn(H.events, far.id);
          const sn = strikesOn(H.events, near.id);
          expect(sf.length).toBe(1);
          expect(sn.length).toBe(1);
          expect(Math.abs(sf[0].time - (t0 + H.tr.samplesPerBar))).toBeLessThan(1);
          expect(Math.abs(sn[0].time - (t0 + H.tr.samplesPerBeat))).toBeLessThan(1);
        });
      }
    }
  }

  it('the Time law multiplies wave speed but not the musical clock', () => {
    const H = worldHarness();
    H.laws({ timeMul: 2 });
    const m = parkedMass(H, 0.25, 0, 0.01);
    H.world.createPulse(0, 0, 1, 0);
    H.run(H.tr.samplesPerBar);
    const s = strikesOn(H.events, m.id);
    expect(s.length).toBe(1);
    expect(Math.abs(s[0].time - H.tr.samplesPerBeat)).toBeLessThan(1); // 0.25 su at double speed = 1 beat
    expect(H.world.spacing()).toBeCloseTo(0.25, 12);
  });
});

describe('strike timing from a Pulsar (exact, within 1 sample)', () => {
  for (const bpm of [120, 97, 174, 60]) {
    for (const bpb of [4, 3]) {
      it(`0.125 su → beat 2, 0.25 su → beat 3 at ${bpm} BPM ${bpb}/4`, () => {
        const H = worldHarness({ bpm, bpb });
        const sp = ringSpacing(bpb);
        H.world.createPulsar(0, 0, -1, 0);
        const a = parkedMass(H, sp, 0);
        const b = parkedMass(H, 0, 2 * sp);
        const c = parkedMass(H, -sp, 0); // one spacing, other side
        H.run(H.tr.samplesPerBar * 2.5);
        const sa = strikesOn(H.events, a.id);
        const sb = strikesOn(H.events, b.id);
        const sc = strikesOn(H.events, c.id);
        // One striking ring per bar (pattern rate fires striking rings only on step 1).
        expect(sa.length).toBe(3);
        expect(Math.abs(sa[0].time - H.tr.sampleAtBeat(1))).toBeLessThan(1);
        expect(Math.abs(sa[1].time - H.tr.sampleAtBeat(bpb + 1))).toBeLessThan(1);
        expect(Math.abs(sb[0].time - H.tr.sampleAtBeat(2))).toBeLessThan(1);
        expect(Math.abs(sc[0].time - H.tr.sampleAtBeat(1))).toBeLessThan(1);
      });
    }
  }

  it('the anchor fires sound-and-light-only rings on its other pattern steps', () => {
    const H = worldHarness();
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    expect(p.flags & Flag.Anchor).toBeTruthy();
    expect(p.rate).toBe(PulsarRate.Pattern);
    H.run(H.tr.samplesPerBar - 1);
    const fires = H.events.filter((e) => e.type === Evt.pulsarFire);
    // Default stub pattern K...X...K...X... → steps 0, 4, 8, 12.
    expect(fires.map((e) => e.b)).toEqual([0, 4, 8, 12]);
    expect(fires.map((e) => e.strength)).toEqual([1, 0, 0, 0]);
    expect(fires.map((e) => e.a)).toEqual([1, 3, 1, 3]);
  });

  it('faster rates strike more; a second Pulsar defaults to the whole rate', () => {
    const H = worldHarness();
    H.world.createPulsar(-0.6, -0.4, -1, 0); // the anchor, far away
    const q = H.world.createPulsar(0.4, 0.3, -1, 0)!;
    expect(q.rate).toBe(PulsarRate.Whole);
    q.rate = PulsarRate.Quarter;
    const m = parkedMass(H, 0.4 + 0.125, 0.3);
    H.run(H.tr.samplesPerBar * 1.2);
    const own = strikesOn(H.events, m.id);
    expect(own.length).toBe(4);
    own.forEach((e, i) => expect(Math.abs(e.time - H.tr.sampleAtBeat(i + 1))).toBeLessThan(1));
  });

  it('23-step rate realigns with the bar every 23 bars', () => {
    const H = worldHarness({ bpm: 240 });
    H.world.createPulsar(0, 0, -1, 0);
    const q = H.world.createPulsar(0.3, 0, PulsarRate.TwentyThree, 0)!;
    H.run(H.tr.samplesPerBar * 23 + 10);
    const fires = H.events.filter((e) => e.type === Evt.pulsarFire && e.id === q.id).map((e) => H.tr.beatAt(e.time));
    expect(fires.length).toBe(17); // 23 bars × 16 steps / 23 steps + the realigned one
    expect(fires[fires.length - 1]).toBeCloseTo(23 * 4, 6);
    expect(fires.slice(1, -1).every((b) => Math.abs(b / 4 - Math.round(b / 4)) > 1e-6)).toBe(true);
  });

  it('a Pulse strikes each object once and never its source', () => {
    const H = worldHarness();
    const m = parkedMass(H, 0.2, 0);
    const pulse = H.world.createPulse(0, 0, 1, 0)!;
    H.run(H.tr.samplesPerBar * 2);
    expect(strikesOn(H.events, m.id).length).toBe(1);
    expect(H.events.some((e) => e.type === Evt.strike && e.other === pulse.id && e.id === pulse.sourceId)).toBe(false);
  });

  it('Reflect: the image-source echo strikes again with the echo flag at × 0.6', () => {
    const H = worldHarness();
    H.laws({ reflections: 2, edges: Edges.Reflect });
    H.run(H.step); // laws are read at the start of each step
    const m = parkedMass(H, 0.2, 0);
    const t0 = H.t;
    H.world.createPulse(0, 0, 1, t0);
    H.run(t0 + H.tr.samplesPerBar * 3);
    const s = strikesOn(H.events, m.id);
    const direct = s.find((e) => e.a === 0)!;
    const echo = s.find((e) => e.a === 1)!;
    expect(direct).toBeTruthy();
    expect(echo).toBeTruthy();
    // Mirror across the right wall (x = 0.5): origin at 1.0, distance 0.8 → 1.6 bars.
    const c = H.world.lightSpeed();
    const echoes = s.filter((e) => e.a === 1).map((e) => e.time);
    expect(echoes.some((t) => Math.abs(t - t0 - (0.8 / c) * SR) < 1)).toBe(true);
    expect(echo.strength).toBeLessThan(direct.strength);
  });

  it('Absorb: no reflections', () => {
    const H = worldHarness();
    H.laws({ reflections: 4, edges: Edges.Absorb });
    H.run(H.step);
    const m = parkedMass(H, 0.2, 0);
    H.world.createPulse(0, 0, 1, 0);
    H.run(H.tr.samplesPerBar * 3);
    expect(strikesOn(H.events, m.id).length).toBe(1);
  });

  it('Interference: a node between two same-rate Pulsars is silent', () => {
    const H = worldHarness();
    H.laws({ interference: true });
    H.world.createPulsar(-0.2, 0, PulsarRate.Whole, 0);
    H.world.createPulsar(0.2, 0, PulsarRate.Whole, 0);
    const sp = H.world.spacing();
    const anti = parkedMass(H, 0, 0.3); // Δd = 0 → full
    const node = parkedMass(H, sp / 4, 0); // Δd = sp/2 → cos(π/2) = 0
    H.run(H.tr.samplesPerBar * 1.5);
    const sa = strikesOn(H.events, anti.id);
    const sn = strikesOn(H.events, node.id);
    expect(sa.length).toBeGreaterThan(0);
    expect(sa[0].strength).toBeGreaterThan(0.3);
    expect(Math.max(...sn.map((e) => e.strength))).toBeLessThan(0.02);
  });
});

describe('parking', () => {
  for (const leash of [0, 0.33, 0.66]) {
    it(`a parked Mass keeps its beat distance through gravity and kick shoves (Leash ${leash})`, () => {
      const H = worldHarness({ leash });
      H.laws({ gravity: Gravity.Down, gravityStrength: 2 });
      const p = H.world.createPulsar(0, 0, -1, 0)!;
      const m = H.world.createMass(0.36, 0.05, 0.05, 0, 0, true)!;
      H.world.park(m, false);
      H.run(SR * 2);
      const d0 = Math.hypot(m.x - p.x, m.y - p.y);
      for (let b = 0; b < 16; b++) H.world.scheduleShove(H.t + b * H.tr.samplesPerBeat, p.x, p.y, 0.1);
      H.run(H.t + H.tr.samplesPerBar * 4);
      expect(m.flags & Flag.Parked).toBeTruthy();
      expect(Math.hypot(m.x - p.x, m.y - p.y)).toBeCloseTo(d0, 9);
      // Ring capture at Locked/Groove pulls it onto the 3rd ring (0.375).
      if (leash <= 0.33) expect(d0).toBeCloseTo(0.375, 6);
    });
  }

  it('rule 11: Flag.NoSnap (the Inspector SNAP toggle off) parks a Mass exactly where it is, as Shift does', () => {
    const H = worldHarness({ leash: 0 });
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    const m = H.world.createMass(0.36, 0.05, 0.05, 0, 0, true)!;
    m.flags |= Flag.NoSnap;
    H.world.park(m, false);
    H.run(SR);
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    expect(d).toBeCloseTo(Math.hypot(0.36, 0.05), 6);
    expect(Math.abs(d - 0.375)).toBeGreaterThan(0.01);
  });

  it('Feral: nothing parks', () => {
    const H = worldHarness({ leash: 1 });
    H.laws({ gravity: Gravity.Down, gravityStrength: 2 });
    H.world.createPulsar(0, 0, -1, 0);
    const m = parkedMass(H, 0.3, 0.2, 0.05);
    H.run(SR);
    expect(m.flags & Flag.Parked).toBeFalsy();
    expect(m.y).toBeLessThan(0.1);
  });

  it('anchored objects follow their Pulsar rigidly, and re-anchor when it is deleted', () => {
    const H = worldHarness();
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    const q = H.world.createPulsar(-0.4, 0, -1, 0)!;
    const m = parkedMass(H, 0.25, 0);
    expect(m.anchorId).toBe(p.id);
    p.x = 0.1;
    p.y = 0.1;
    H.run(H.step * 2);
    expect(m.x).toBeCloseTo(0.35, 9);
    expect(m.y).toBeCloseTo(0.1, 9);
    H.world.kill(p, H.t, DiedBy.deleted, 0);
    H.run(H.t + H.step);
    expect(m.anchorId).toBe(q.id);
    expect(m.parkDist).toBeCloseTo(Math.hypot(0.75, 0.1), 9);
    // The second Pulsar inherits the anchor.
    expect(H.world.anchorId()).toBe(q.id);
  });

  it('with no Pulsars a parked object holds its position', () => {
    const H = worldHarness();
    H.laws({ gravity: Gravity.Down, gravityStrength: 2 });
    const m = parkedMass(H, 0.2, 0.2);
    H.run(SR);
    expect(m.x).toBe(0.2);
    expect(m.y).toBe(0.2);
  });

  it('is knocked loose at normalised impulse ≥ 0.6', () => {
    const H = worldHarness();
    H.laws({ massG: 0 });
    H.world.createPulsar(-0.4, 0, -1, 0);
    const big = parkedMass(H, 0.2, 0, 0.1);
    const hit = H.world.createMass(-0.1, 0, 0.14, 0, 0, false)!;
    hit.flags |= Flag.Free;
    hit.vx = 2.5;
    H.run(SR * 0.3);
    const col = H.events.find((e) => e.type === Evt.collision)!;
    expect(col.strength).toBeGreaterThanOrEqual(0.6);
    expect(big.flags & Flag.Parked).toBeFalsy();
  });
});

describe('collisions', () => {
  it('ordinary collisions reach all three impulse bands', () => {
    const bands = new Set<number>();
    for (const v of [0.15, 0.4, 0.7]) {
      const H = worldHarness();
      H.laws({ massG: 0 });
      const a = H.world.createMass(-0.2, 0, 0.14, 0, 0, false)!;
      const b = H.world.createMass(0.2, 0, 0.14, 0, 0, false)!;
      a.flags |= Flag.Free;
      b.flags |= Flag.Free;
      a.vx = v;
      b.vx = -v;
      H.run(SR * 1);
      const c = H.events.find((e) => e.type === Evt.collision)!;
      expect(c).toBeTruthy();
      bands.add(c.strength < 0.2 ? 0 : c.strength < 0.6 ? 1 : 2);
    }
    expect([...bands].sort()).toEqual([0, 1, 2]);
  });

  it('slow Masses fuse (√(r1² + r2²)); hard hits split a big one 70/30', () => {
    const H = worldHarness();
    H.laws({ massG: 0 });
    const a = H.world.createMass(-0.1, 0, 0.06, 0, 0, false)!;
    const b = H.world.createMass(0.1, 0, 0.08, 0, 0, false)!;
    a.flags |= Flag.Free;
    b.flags |= Flag.Free;
    a.vx = 0.04;
    b.vx = -0.04;
    H.run(SR * 3);
    expect(H.events.some((e) => e.type === Evt.fuse && e.id === b.id && e.other === a.id)).toBe(true);
    expect(b.radius).toBeCloseTo(0.1, 9);

    const S = worldHarness();
    S.laws({ massG: 0 });
    const c = S.world.createMass(-0.3, 0, 0.1, 0, 0, false)!;
    const d = S.world.createMass(0.3, 0, 0.1, 0, 0, false)!;
    c.flags |= Flag.Free;
    d.flags |= Flag.Free;
    c.vx = 1;
    d.vx = -1;
    S.run(SR * 0.5);
    const sp = S.events.find((e) => e.type === Evt.split)!;
    expect(sp).toBeTruthy();
    const orig = S.world.get(sp.id)!;
    const frag = S.world.get(sp.other)!;
    expect(orig.mass + frag.mass).toBeCloseTo(0.01, 9);
    expect(frag.mass / 0.01).toBeCloseTo(0.3, 6);
  });

  it('a Mass crossing a String plucks it and passes through', () => {
    const H = worldHarness();
    const s = H.world.createString(0, -0.2, 0, 0.2, 0)!;
    const m = H.world.createMass(-0.2, 0, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.vx = 1;
    H.run(SR * 0.5);
    expect(H.events.some((e) => e.type === Evt.strike && e.id === s.id && e.other === m.id)).toBe(true);
    expect(m.x).toBeGreaterThan(0.1);
  });

  it('a Void pulls and swallows free matter and books rim pages', () => {
    const H = worldHarness();
    const v = H.world.createVoid(0, 0, 0.1, 0)!;
    const m = H.world.createMass(0.2, 0, 0.02, 0, 0, false)!;
    m.flags |= Flag.Free;
    H.run(SR * 2);
    const sw = H.events.find((e) => e.type === Evt.swallow)!;
    expect(sw.id).toBe(m.id);
    expect(sw.other).toBe(v.id);
    expect(sw.b).toBe(2);
    expect(v.rimPageCount).toBe(2);
    expect(H.world.duckAt(0, 0)).toBeCloseTo(-12, 6);
    expect(H.world.duckAt(1, 1)).toBe(0);
  });
});

describe('population limits', () => {
  it('evicts temporary matter first, then the coldest; refuses Pulsars and Voids', () => {
    const H = worldHarness();
    const temp = H.world.createMass(0, 0, 0.02, 0, 100, false)!; // Visitor-planted
    expect(temp.flags & Flag.Temporary).toBeTruthy();
    const masses: Body[] = [];
    for (let i = 0; i < LIMITS.mass - 1; i++) masses.push(H.world.createMass(0, 0, 0.02, i + 1, 0, false)!);
    expect(H.world.count(Kind.Mass)).toBe(LIMITS.mass);
    masses[5].temperature = 0.1;
    H.world.createMass(0, 0, 0.02, 100, 0, false);
    expect(temp.gone).toBe(true);
    H.world.createMass(0, 0, 0.02, 101, 0, false);
    expect(masses[5].gone).toBe(true);
    expect(H.world.count(Kind.Mass)).toBe(LIMITS.mass);

    for (let i = 0; i < LIMITS.pulsar; i++) expect(H.world.createPulsar(0, 0, -1, i)).toBeTruthy();
    expect(H.world.createPulsar(0, 0, -1, 99)).toBeNull();
    for (let i = 0; i < LIMITS.void; i++) expect(H.world.createVoid(0, 0, 0.05, i)).toBeTruthy();
    expect(H.world.createVoid(0, 0, 0.05, 99)).toBeNull();
    const refused = [];
    for (let i = 0; i < H.world.events.count; i++) if (H.world.events.at(i).type === Evt.refused) refused.push(H.world.events.at(i));
    expect(refused.map((e) => e.kind)).toEqual([Kind.Pulsar, Kind.Void]);
  });

  it('at most 3 audible Sparks per flick; Pulses evict the weakest', () => {
    const H = worldHarness();
    expect(H.world.createSparks(0, 0, 1, 0, 40, 0)).toBe(3);
    for (let i = 0; i < LIMITS.pulse; i++) H.world.createPulse(0, 0, 0.5, 0);
    expect(H.world.createPulse(0, 0, 0.2, 0)).toBeNull();
    expect(H.world.createPulse(0, 0, 1, 0)).toBeTruthy();
    expect(H.world.count(Kind.Pulse)).toBe(LIMITS.pulse);
  });
});

describe('cooling and Heat', () => {
  for (const [heat, hl] of [
    [0.5, 30],
    [1, 15],
    [0, 60],
  ] as const) {
    it(`a Mass halves its temperature in ${hl} s at Heat ${heat}`, () => {
      const H = worldHarness();
      H.macros({ heat });
      const m = parkedMass(H, 0.3, 0.3);
      H.run(SR * hl);
      expect(m.temperature).toBeCloseTo(0.5, 2);
    });
  }

  it('strikes warm by 0.2; below 0.05 matter dies and reports it', () => {
    const H = worldHarness();
    const m = parkedMass(H, 0.2, 0);
    m.temperature = 0.3;
    H.world.createPulse(0, 0, 1, 0);
    H.run(SR * 1);
    expect(strikesOn(H.events, m.id).length).toBe(1);
    expect(m.temperature).toBeGreaterThan(0.49);
    const sp = H.world.createSparks(0, 0, 0, 0, 1, H.t);
    expect(sp).toBe(1);
    H.run(H.t + SR * 3);
    expect(H.events.some((e) => e.type === Evt.objectDied && e.kind === Kind.Spark && e.a === DiedBy.cooled)).toBe(true);
  });

  it('Pulsars never cool', () => {
    const H = worldHarness();
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    H.run(SR * 60);
    expect(p.temperature).toBe(1);
  });
});

describe('Hold, Panic, screen', () => {
  it('Hold freezes physics and Pulsars; release resumes on the next beat', () => {
    const H = worldHarness();
    H.laws({ gravity: Gravity.Down, gravityStrength: 1 });
    H.world.createPulsar(0, 0, -1, 0);
    const m = H.world.createMass(0.3, 0.3, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    H.run(H.tr.samplesPerBeat * 0.5);
    H.world.hold(H.t);
    expect(H.world.holdState).toBe(HoldState.Hold);
    const y = m.y;
    const n = H.events.length;
    H.run(H.t + H.tr.samplesPerBar * 2);
    expect(m.y).toBe(y);
    expect(H.events.slice(n).some((e) => e.type === Evt.pulsarFire)).toBe(false);
    const rel = H.t + 100;
    H.world.releaseHold(rel);
    H.run(H.t + H.tr.samplesPerBar);
    const resumed = H.events.find((e) => e.type === Evt.holdChanged && e.a === 0)!;
    expect(Math.abs(resumed.time - H.tr.nextBeat(rel))).toBeLessThan(1);
    expect(m.y).toBeLessThan(y);
  });

  it('a ring that crossed an object during a Hold never strikes it late; the next ring does', () => {
    const H = worldHarness();
    H.world.createPulsar(0, 0, -1, 0);
    const bar = H.tr.samplesPerBar;
    H.run(bar + H.tr.samplesPerBeat * 0.25); // bar 2's striking ring is on its way
    const m = H.world.createMass(0.25, 0, 0.03, 0, 0, true)!; // it arrives half a bar after its downbeat
    H.world.hold(H.t);
    const n = H.events.length;
    H.run(H.t + bar);
    H.world.releaseHold(H.t);
    const heldUntil = H.t;
    H.run(H.t + 2 * bar);
    const resumed = H.events.find((e, i) => i >= n && e.type === Evt.holdChanged && e.a === 0)!;
    expect(resumed.time).toBeGreaterThanOrEqual(heldUntil);
    const strikes = H.events.slice(n).filter((e) => e.type === Evt.strike && e.id === m.id);
    expect(strikes.length).toBeGreaterThan(0); // later rings still strike it
    for (const e of strikes) expect(e.time).toBeGreaterThanOrEqual(resumed.time);
  });

  it('double-press of Hold is a full stop', () => {
    const H = worldHarness();
    H.world.hold(1000);
    H.world.hold(1000 + 0.2 * SR);
    expect(H.world.holdState).toBe(HoldState.Stopped);
  });

  it('Panic sweeps everything but Pulsars, then Pulsars a bar later', () => {
    const H = worldHarness();
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    const near = parkedMass(H, 0.1, 0).id;
    const far = parkedMass(H, 0.45, 0.45).id;
    const pid = p.id;
    H.run(H.step);
    const t = H.t;
    H.world.panic(t);
    H.run(t + H.tr.samplesPerBar * 0.5);
    const died = (id: number) => H.events.find((e) => e.type === Evt.objectDied && e.id === id);
    const dn = died(near)!;
    const df = died(far)!;
    expect(dn && df).toBeTruthy();
    expect(dn.a).toBe(DiedBy.panic);
    expect(dn.time).toBeLessThan(df.time);
    expect(died(pid)).toBeUndefined();
    expect(H.events.some((e) => e.type === Evt.panicSweep)).toBe(false); // emitted by panic() itself, before the run
    H.run(t + H.tr.samplesPerBar * 1.1);
    expect(Math.abs(died(pid)!.time - (t + H.tr.samplesPerBar))).toBeLessThan(H.step);
  });

  it('resize: walls push free matter in, parked keep beat distance, nothing destroyed', () => {
    const H = worldHarness({ w: 16 / 9, h: 1 });
    const p = H.world.createPulsar(0, 0, -1, 0)!;
    const m = parkedMass(H, 0.75, 0);
    const f = H.world.createMass(-0.8, 0, 0.03, 0, 0, false)!;
    f.flags |= Flag.Free;
    H.world.setScreen(1, 16 / 9, 0);
    expect(Math.hypot(m.x - p.x, m.y - p.y)).toBeCloseTo(0.75, 9);
    expect(Math.abs(m.x)).toBeLessThanOrEqual(0.5);
    expect(f.x).toBeGreaterThanOrEqual(-0.5);
    expect(H.world.count()).toBe(3);
  });
});
