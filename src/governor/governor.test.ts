import { describe, it, expect } from 'vitest';
import { Transport } from '../core/transport';
import { dbToGain } from '../core/units';
import { Evt, Intent, IF, Op, INTENT_SLOT } from '../core/protocol';
import { Flag, Kind, PulsarRate, Role, Tier } from '../core/types';
import type { FlashWriter, Matter, RequestWriter, WorldAccess, WorldEvent } from '../core/sim-contract';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults, newLaws, newMacros, readLaws, readMacros, L } from '../memory/tables';
import { encUnit } from '../memory/decode';
import { Governor, SPARK_GROUP_ID, TUNING } from './governor';
import { romInstallers } from './rom';
import { G, readMusic, encSwing } from './tables';
import { Taboo } from './vocab';

const SR = 48000;

// ── Fakes ──
function matter(p: Partial<Matter>): Matter {
  return {
    id: 1, kind: Kind.Mass, x: 0, y: 0, vx: 0, vy: 0, radius: 0.05, mass: 0.0025, temperature: 1, spin: 0, units: 0, flags: 0,
    patchOverride: -1, owner: 0, birthBeat: 0, birthTime: 0, strength: 1, reflectionsLeft: 0, sourceId: -1, ringKind: 0, life: 0,
    anchorId: -1, parkDist: 0, parkAngle: 0, homeX: 0, homeY: 0, orbitParent: -1, orbitPeriod: 0, points: null, pointCount: 0,
    head: 0, width: 0, rate: PulsarRate.Pattern, rateTrim: 0, phase: 0, lastFire: 0, x2: 0, y2: 0, tension: 0.5, amp: 0,
    pullRadius: 0, coreRadius: 0, rimPageStart: 0, rimPageCount: 0, lastSwallow: 0, ghostHandle: -1, ...p,
  };
}

class FakeWorld implements WorldAccess {
  transport = new Transport(SR, 120);
  laws = newLaws();
  macros = newMacros();
  w = 16 / 9;
  h = 1;
  objs = new Map<number, Matter>();
  shoves: { time: number; x: number; y: number; s: number }[] = [];
  constructor(private wm: WorkingMemory) {
    this.sync();
  }
  sync() {
    readLaws(this.wm.mem, this.laws);
    readMacros(this.wm.mem, this.macros);
  }
  add(m: Matter) {
    this.objs.set(m.id, m);
    return m;
  }
  get(id: number) {
    return this.objs.get(id);
  }
  forEach(cb: (m: Matter) => void) {
    this.objs.forEach(cb);
  }
  anchorId() {
    return -1;
  }
  scheduleShove(time: number, x: number, y: number, s: number) {
    this.shoves.push({ time, x, y, s });
  }
  warm() {}
}

interface Rec {
  op: number;
  time: number;
  id: number;
  f: number[];
}
class RecWriter implements RequestWriter {
  log: Rec[] = [];
  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean) {
    this.log.push({ op: Op.claim, time, id, f: [tier, priority, role, keeper ? 1 : 0, visitor ? 1 : 0] });
  }
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul = 1, attackSoft = 0) {
    this.log.push({ op: Op.strike, time, id, f: [role, pitchHz, strength, pan, echo ? 1 : 0, decayMul, attackSoft] });
  }
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide = 0) {
    this.log.push({ op: Op.sustain, time, id, f: [pitchHz, level, harshness, pan, glide] });
  }
  couple(time: number, a: number, b: number, depth: number, d: number) {
    this.log.push({ op: Op.couple, time, id: a, f: [b, depth, d] });
  }
  release(time: number, id: number) {
    this.log.push({ op: Op.release, time, id, f: [] });
  }
  setLevel(time: number, bus: number, level: number, muted: boolean) {
    this.log.push({ op: Op.setLevel, time, id: -1, f: [bus, level, muted ? 1 : 0] });
  }
  system(time: number, op: number, id: number, ...f: number[]) {
    this.log.push({ op, time, id, f });
  }
  of(op: number) {
    return this.log.filter((r) => r.op === op);
  }
  clear() {
    this.log.length = 0;
  }
}
class RecFlash implements FlashWriter {
  flashes: { time: number; id: number; role: number; s: number }[] = [];
  events: { type: number; time: number; a: number }[] = [];
  flash(time: number, id: number, role: Role, s: number) {
    this.flashes.push({ time, id, role, s });
  }
  event(type: number, time: number, _x: number, _y: number, _s: number, _id: number, a: number) {
    this.events.push({ type, time, a });
  }
}

function setup(leash = 0.33, opts: { firstVisit?: boolean; heartbeatId?: number } = {}) {
  const wm = WorkingMemory.create([installLawDefaults, ...romInstallers()], false);
  wm.writeLegit(L.leash, encUnit(leash));
  const world = new FakeWorld(wm);
  const req = new RecWriter();
  const fx = new RecFlash();
  const anchorAsks: number[] = [];
  const gov = new Governor({ world, wm, requests: req, flash: fx, seed: 23, onRequestAnchor: (t) => anchorAsks.push(t) });
  gov.start(0, { firstVisit: opts.firstVisit ?? false, heartbeatId: opts.heartbeatId });
  return { wm, world, req, fx, gov, tr: world.transport, anchorAsks };
}

const ev = (p: Partial<WorldEvent>): WorldEvent => ({ type: 0, time: 0, id: -1, other: -1, x: 0, y: 0, strength: 1, kind: Kind.Mass, a: 0, b: 0, ...p });
const setLeash = (wm: WorkingMemory, v: number) => wm.writeLegit(L.leash, encUnit(v));
function intent(code: number, ...p: number[]) {
  const rec = new Float64Array(INTENT_SLOT);
  rec[IF.type] = code;
  p.forEach((v, i) => (rec[IF.p0 + i] = v));
  return rec;
}
/** Run sim ticks at 60 Hz from t0 to t1 (samples). */
function run(gov: Governor, t0: number, t1: number) {
  for (let t = t0; t <= t1; t += SR / 60) gov.tick(t);
}

describe('start', () => {
  it('starts the clock from WM, sends tempo info and the Wake Chord in the key', () => {
    const { req, tr } = setup();
    expect(tr.bpm).toBe(124);
    expect(tr.swing).toBe(56);
    const wake = req.of(Op.wake)[0];
    expect(wake.time).toBe(0);
    expect(wake.f[0]).toBeCloseTo(220, 6); // A3
    expect(wake.f[1]).toBe(1); // i7: minor
    expect(req.of(Op.setTempoInfo)[0].f).toEqual([124, 4]);
  });
});

describe('scripted scenario: the anchor plays its pattern on exact sample times', () => {
  it('claims the Keeper, strikes K/S/X on the exact step times and shoves on each kick', () => {
    const { world, req, gov, tr, fx } = setup(0.33, { firstVisit: true, heartbeatId: 7 });
    const bar1 = tr.nextDownbeat(0);
    const p = world.add(matter({ id: 7, kind: Kind.Pulsar, birthTime: bar1, x: 0.2, y: 0.1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, time: bar1, id: 7, kind: Kind.Pulsar }));
    const keeper = req.of(Op.claim).find((c) => c.id === 7)!;
    expect(keeper.f[0]).toBe(Tier.Keeper);
    expect(keeper.f[3]).toBe(1);
    expect(keeper.f[1]).toBe(1); // full strength at Groove
    expect(gov.anchor).toBe(7);

    // The World fires the anchor on each active step (reading patternStep); 12 bars.
    const expected: { time: number; role: number }[] = [];
    for (let bar = 1; bar <= 12; bar++) {
      for (let step = 0; step < 16; step++) {
        const k = gov.patternStep(step);
        if (!k) continue;
        const time = tr.sampleAtBeat(bar * 4 + step / 4);
        run(gov, time - SR / 60, time - 1);
        gov.onEvent(ev({ type: Evt.pulsarFire, time, id: 7, kind: Kind.Pulsar, a: k, b: step }));
        if (k & 1) expected.push({ time, role: Role.Kick });
        if (k & 2) expected.push({ time, role: Role.Snare });
      }
    }
    const strikes = req.of(Op.strike).filter((s) => s.id === 7);
    expect(strikes.map((s) => ({ time: s.time, role: s.f[0] }))).toEqual(expected);
    // Pattern K...X...K...X... → 4 kicks and 2 snares per bar.
    expect(strikes.filter((s) => s.f[0] === Role.Kick)).toHaveLength(48);
    expect(strikes.filter((s) => s.f[0] === Role.Snare)).toHaveLength(24);
    // Heartbeat: −6 dB for its first 8 bars (from the downbeat after the first touch), then full.
    const early = strikes.find((s) => s.time < tr.sampleAtBeat(4 * 9))!;
    const late = strikes.find((s) => s.time >= tr.sampleAtBeat(4 * 9))!;
    expect(early.f[2]).toBeCloseTo(TUNING.heartbeatGain, 9);
    expect(late.f[2]).toBe(1);
    // Kick shove scheduled from each kick's own sample time.
    expect(world.shoves.map((s) => s.time)).toEqual(expected.filter((e) => e.role === Role.Kick).map((e) => e.time));
    expect(world.shoves[0]).toMatchObject({ x: p.x, y: p.y, s: 0.1 });
    // Deferred Flash at the same times.
    expect(fx.flashes.filter((f) => f.id === 7).map((f) => f.time)).toEqual(expected.map((e) => e.time));
  });

  it('the oldest remaining player Pulsar takes over; Visitor Pulsars never anchor', () => {
    const { world, gov } = setup();
    world.add(matter({ id: 1, kind: Kind.Pulsar, owner: 100, flags: Flag.Temporary, birthTime: 0 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1, kind: Kind.Pulsar }));
    expect(gov.anchor).toBe(-1);
    world.add(matter({ id: 2, kind: Kind.Pulsar, birthTime: 10 }));
    gov.onEvent(ev({ type: Evt.objectBorn, time: 10, id: 2, kind: Kind.Pulsar }));
    world.add(matter({ id: 3, kind: Kind.Pulsar, birthTime: 20 }));
    gov.onEvent(ev({ type: Evt.objectBorn, time: 20, id: 3, kind: Kind.Pulsar }));
    world.add(matter({ id: 4, kind: Kind.Pulsar, birthTime: 30 }));
    gov.onEvent(ev({ type: Evt.objectBorn, time: 30, id: 4, kind: Kind.Pulsar }));
    expect(gov.anchor).toBe(2);
    world.objs.delete(2);
    gov.onEvent(ev({ type: Evt.objectDied, time: 40, id: 2, kind: Kind.Pulsar }));
    expect(gov.anchor).toBe(3);
  });
});

describe('Keeper at each Leash stage', () => {
  const keeperAt = (leash: number) => {
    const { world, req, gov, wm } = setup(0.33);
    world.add(matter({ id: 9, kind: Kind.Pulsar }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 9, kind: Kind.Pulsar }));
    req.clear();
    setLeash(wm, leash);
    gov.tick(100);
    return req.of(Op.claim).filter((c) => c.id === 9);
  };
  it('Locked and Groove: full (no re-claim needed from Groove)', () => {
    expect(keeperAt(0.33)).toHaveLength(0);
    expect(keeperAt(0)).toHaveLength(0);
  });
  it('Drift: half strength (priority 0.5)', () => {
    const c = keeperAt(0.66);
    expect(c).toHaveLength(1);
    expect(c[0].f.slice(0, 4)).toEqual([Tier.Keeper, 0.5, Role.Kick, 1]);
  });
  it('Feral: released (an ordinary Medium voice)', () => {
    const c = keeperAt(1);
    expect(c).toHaveLength(1);
    expect(c[0].f[0]).toBe(Tier.Medium);
    expect(c[0].f[3]).toBe(0);
  });
  it('an empty pattern reserves nothing', () => {
    const { world, req, gov, wm } = setup(0.33);
    for (let i = 0; i < 4; i++) wm.writeLegit(G.pattern + i, 0);
    world.add(matter({ id: 9, kind: Kind.Pulsar }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 9, kind: Kind.Pulsar }));
    expect(req.of(Op.claim).filter((c) => c.f[0] === Tier.Keeper)).toHaveLength(0);
  });
});

describe('quantize at each Leash stage', () => {
  const soundTime = (leash: number, offsetSteps: number, direct = false) => {
    const { world, req, gov, tr } = setup(leash);
    world.add(matter({ id: 5, kind: Kind.Mass, radius: 0.05 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5, kind: Kind.Mass }));
    const g0 = tr.sampleAtBeat(8); // a downbeat
    const step = tr.samplesPerBeat / 4;
    const t = g0 + offsetSteps * step;
    gov.onEvent(ev({ type: Evt.strike, time: t, id: 5, other: direct ? -1 : 99, b: direct ? 1 : 0, strength: 0.8 }));
    const s = req.of(Op.strike).at(-1)!;
    return { st: s.time, t, next: tr.nextGrid(t) };
  };
  it('soundTime = t + q × (nextGrid − t), q = 1, 0.9, 0.4, 0', () => {
    for (const [l, q] of [[0, 1], [0.33, 0.9], [0.66, 0.4], [1, 0]] as const) {
      const { st, t, next } = soundTime(l, 0.3);
      // q is stored as a byte: within 1/255 of the table value.
      expect(Math.abs(st - (t + q * (next - t)))).toBeLessThanOrEqual((next - t) / 255 + 1e-6);
      expect(st).toBeGreaterThanOrEqual(t);
    }
  });
  it('never uses an earlier grid point', () => {
    const { st, t } = soundTime(0, 0.05);
    expect(st).toBeGreaterThan(t);
  });
  it('finger drums: a direct touch ≤ 30 ms after a grid point plays immediately', () => {
    const step = (60 / 124) / 4; // s per 16th
    const within = soundTime(0, 0.02 / step, true);
    expect(within.st).toBe(within.t);
    const after = soundTime(0, 0.04 / step, true);
    expect(after.st).toBeCloseTo(after.next, 0);
  });
});

describe('density gate', () => {
  const burst = (leash: number, n: number, other = 99, mutate?: (wm: WorkingMemory) => void) => {
    const { world, req, gov, tr, wm } = setup(leash);
    mutate?.(wm);
    for (let i = 0; i < n; i++) {
      world.add(matter({ id: 10 + i, kind: Kind.Mass, radius: 0.05 }));
      gov.onEvent(ev({ type: Evt.objectBorn, id: 10 + i, kind: Kind.Mass }));
    }
    const t = tr.sampleAtBeat(8) - 10; // just before a downbeat: all land on it
    for (let i = 0; i < n; i++) gov.onEvent(ev({ type: Evt.strike, time: t, id: 10 + i, other, b: other < 0 ? 1 : 0, strength: 1 }));
    return req.of(Op.strike).map((s) => s.f[2]);
  };
  it('Locked: bass limit 2 per beat; the rest play as −24 dB flickers, never silent', () => {
    const s = burst(0, 6);
    expect(s).toHaveLength(6);
    expect(s.filter((v) => v === 1)).toHaveLength(2);
    s.filter((v) => v !== 1).forEach((v) => expect(v).toBeCloseTo(TUNING.flickerGain, 9));
  });
  it('Groove 1.5× and Drift 3× the limit, Feral off', () => {
    expect(burst(0.33, 8).filter((v) => v === 1)).toHaveLength(3);
    expect(burst(0.66, 8).filter((v) => v === 1)).toHaveLength(6);
    expect(burst(1, 8).filter((v) => v === 1)).toHaveLength(8);
  });
  it('direct touches are exempt', () => {
    expect(burst(0, 6, -1).filter((v) => v === 1)).toHaveLength(6);
  });
  it('noBusyMix halves the limits', () => {
    const s = burst(0.33, 8, 99, (wm) => wm.writeLegit(G.taboos + 1, 1 << (Taboo.noBusyMix - 8)));
    expect(s.filter((v) => v === 1)).toHaveLength(2); // 2 × 1.5 × ½, rounded
    expect(burst(0, 6, 99, (wm) => wm.writeLegit(G.taboos + 1, 1 << (Taboo.noBusyMix - 8))).filter((v) => v === 1)).toHaveLength(1);
  });
  it('weak off-beat events leave room for strong on-beat ones', () => {
    const { world, req, gov, tr } = setup(0);
    for (let i = 0; i < 3; i++) {
      world.add(matter({ id: 20 + i, kind: Kind.Mass }));
      gov.onEvent(ev({ type: Evt.objectBorn, id: 20 + i, kind: Kind.Mass }));
    }
    const step = tr.samplesPerBeat / 4;
    const b = tr.sampleAtBeat(8);
    gov.onEvent(ev({ type: Evt.strike, time: b + 2.5 * step, id: 20, other: 99, strength: 0.1 })); // weak, off-beat: admitted (count 0 < 1)
    gov.onEvent(ev({ type: Evt.strike, time: b + 2.6 * step, id: 21, other: 99, strength: 0.1 })); // weak: no room (allowed 1)
    gov.onEvent(ev({ type: Evt.strike, time: b - 10, id: 22, other: 99, strength: 1 })); // strong downbeat of the same beat? (different beat: own budget)
    const s = req.of(Op.strike).map((r) => r.f[2]);
    expect(s[0]).toBeCloseTo(0.1, 9);
    expect(s[1]).toBeCloseTo(0.1 * TUNING.flickerGain, 9);
    expect(s[2]).toBe(1);
  });
});

describe('Taboos at each Leash stage', () => {
  const forbid = (wm: WorkingMemory) => {
    wm.writeLegit(G.swing, encSwing(62));
    wm.writeLegit(G.taboos, 0);
    wm.writeLegit(G.taboos + 1, 1 << (Taboo.forbidSwing - 8));
  };
  it('enforced at Locked and Groove, off at Feral', () => {
    for (const [l, swing] of [[0, 50], [0.33, 50], [1, 62]] as const) {
      const { gov, wm, tr } = setup(l);
      forbid(wm);
      gov.tick(10);
      expect(tr.swing).toBe(swing);
    }
  });
  it('at Drift each applies with 50% chance, re-rolled each bar', () => {
    const { gov, wm, tr } = setup(0.66);
    forbid(wm);
    let enforced = 0;
    const bars = 200;
    for (let bar = 1; bar <= bars; bar++) {
      gov.tick(tr.sampleAtBeat(bar * 4) + 5);
      if (tr.swing === 50) enforced++;
    }
    expect(enforced).toBeGreaterThan(bars * 0.35);
    expect(enforced).toBeLessThan(bars * 0.65);
  });
  it('onGridOnly keeps quantize at 1.0 even at Drift', () => {
    const { world, req, gov, wm, tr } = setup(0.66);
    wm.writeLegit(G.taboos + 1, 1 << (Taboo.onGridOnly - 8));
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5, kind: Kind.Mass }));
    // Drift rolls each Taboo; find a bar where it's on by sampling tabooOn.
    let t = tr.sampleAtBeat(4) + 1;
    for (let i = 0; i < 40 && !gov.tabooOn(Taboo.onGridOnly); i++) gov.tick((t = tr.sampleAtBeat(4 * (i + 2)) + 1));
    expect(gov.tabooOn(Taboo.onGridOnly)).toBe(true);
    const ts = t + tr.samplesPerBeat * 0.3;
    gov.onEvent(ev({ type: Evt.strike, time: ts, id: 5, other: 99 }));
    expect(req.of(Op.strike).at(-1)!.time).toBeCloseTo(tr.nextGrid(ts), 0);
  });
  it('noSuddenEvents softens attacks', () => {
    const { world, req, gov, wm } = setup(0.33);
    wm.writeLegit(G.taboos + 1, 1 << (Taboo.noSuddenEvents - 8));
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5, kind: Kind.Mass }));
    gov.onEvent(ev({ type: Evt.strike, time: 1000, id: 5, other: 99 }));
    expect(req.of(Op.strike).at(-1)!.f[6]).toBe(TUNING.softAttack);
  });
});

describe('claims lifecycle', () => {
  it('Mass: Medium under 0.09 su else Full, held birth to death, sustain 0.063 × temperature', () => {
    const { world, req, gov } = setup();
    world.add(matter({ id: 1, kind: Kind.Mass, radius: 0.05, temperature: 0.5 }));
    world.add(matter({ id: 2, kind: Kind.Mass, radius: 0.12 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1, kind: Kind.Mass }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 2, kind: Kind.Mass }));
    const claims = req.of(Op.claim);
    expect(claims.find((c) => c.id === 1)!.f.slice(0, 1).concat(claims.find((c) => c.id === 1)!.f[2])).toEqual([Tier.Medium, Role.Bass]);
    expect(claims.find((c) => c.id === 2)!.f[0]).toBe(Tier.Full);
    gov.tick(100);
    const sus = req.of(Op.sustain).find((s) => s.id === 1)!;
    expect(sus.f[1]).toBeCloseTo(0.063 * 0.5, 9);
    expect(sus.f[0]).toBeCloseTo(110, 6); // A2 at radius 0.05 (register 0), y = 0
    world.objs.delete(1);
    gov.onEvent(ev({ type: Evt.objectDied, time: 200, id: 1, kind: Kind.Mass }));
    expect(req.of(Op.release).map((r) => r.id)).toContain(1);
  });
  it('Sparks share one Medium hat group while any audible Spark exists', () => {
    const { world, req, gov } = setup();
    for (const id of [1, 2]) {
      world.add(matter({ id, kind: Kind.Spark, flags: Flag.Audible }));
      gov.onEvent(ev({ type: Evt.objectBorn, id, kind: Kind.Spark }));
    }
    const groupClaims = req.of(Op.claim).filter((c) => c.id === SPARK_GROUP_ID);
    expect(groupClaims).toHaveLength(1);
    expect(groupClaims[0].f[0]).toBe(Tier.Medium);
    expect(req.of(Op.strike).every((s) => s.id === SPARK_GROUP_ID && s.f[0] === Role.Hat)).toBe(true);
    gov.onEvent(ev({ type: Evt.objectDied, id: 1, kind: Kind.Spark }));
    expect(req.of(Op.release)).toHaveLength(0);
    gov.onEvent(ev({ type: Evt.objectDied, id: 2, kind: Kind.Spark }));
    expect(req.of(Op.release).map((r) => r.id)).toEqual([SPARK_GROUP_ID]);
  });
  it('tap Pulse: Medium bell (pad when viscous); Pulsar-born Pulses are silent', () => {
    const { world, req, gov, wm } = setup();
    world.add(matter({ id: 1, kind: Kind.Pulse, ringKind: 4, sourceId: -1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1, kind: Kind.Pulse }));
    world.add(matter({ id: 2, kind: Kind.Pulse, ringKind: 1, sourceId: 7 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 2, kind: Kind.Pulse }));
    expect(req.of(Op.claim).map((c) => [c.id, c.f[0], c.f[2]])).toEqual([[1, Tier.Medium, Role.Bell]]);
    wm.writeLegit(L.viscosity, encUnit(0.8));
    world.add(matter({ id: 3, kind: Kind.Pulse, ringKind: 4, sourceId: -1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 3, kind: Kind.Pulse }));
    expect(req.of(Op.claim).at(-1)!.f[2]).toBe(Role.Pad);
  });
  it('collisions: ≥ 0.6 kick and 0.2–0.6 snare on the larger Mass; < 0.2 clang on both, plus Couple', () => {
    const { world, req, gov } = setup(1);
    world.add(matter({ id: 1, radius: 0.04 }));
    world.add(matter({ id: 2, radius: 0.1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 2 }));
    for (const s of [0.8, 0.4, 0.1]) gov.onEvent(ev({ type: Evt.collision, time: 1000, id: 1, other: 2, strength: s }));
    const st = req.of(Op.strike).map((r) => [r.id, r.f[0]]);
    expect(st).toEqual([[2, Role.Kick], [2, Role.Snare], [1, Role.Clang], [2, Role.Clang]]);
    expect(req.of(Op.couple).map((c) => c.f[1])).toEqual([0.8, 0.4, 0.1]);
  });
  it('edge hit → tom; swallow → release and rim capture', () => {
    const { world, req, gov } = setup(1);
    world.add(matter({ id: 1 }));
    world.add(matter({ id: 5, kind: Kind.Void, rimPageStart: 6, rimPageCount: 6 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5, kind: Kind.Void }));
    expect(req.of(Op.claim).find((c) => c.id === 5)!.f[0]).toBe(Tier.Thin);
    gov.onEvent(ev({ type: Evt.edgeHit, time: 100, id: 1, strength: 0.5 }));
    expect(req.of(Op.strike).at(-1)!.f[0]).toBe(Role.Tom);
    gov.onEvent(ev({ type: Evt.swallow, time: 200, id: 1, other: 5, a: 8, b: 2 }));
    // Released once the capture (2 pages at 4 kHz = 128 ms) has run, so the rim hears it.
    const rel = req.of(Op.release);
    expect(rel.map((r) => r.id)).toEqual([1]);
    expect(rel[0].time).toBeCloseTo(200 + 0.128 * SR, 3);
    // The event's own pages (a = first page, b = count), not the Void's base.
    expect(req.of(Op.captureVoid)[0]).toMatchObject({ id: 5, f: [Role.Bass, 8, 2] });
  });
  it('Visitors share at most 7 units: later arrivals are thinned', () => {
    const { world, req, gov } = setup();
    for (let i = 0; i < 5; i++) {
      world.add(matter({ id: 50 + i, kind: Kind.Visitor, owner: 100 + i }));
      gov.onEvent(ev({ type: Evt.objectBorn, id: 50 + i, kind: Kind.Visitor }));
    }
    const tiers = req.of(Op.claim).map((c) => c.f[0]);
    expect(tiers.slice(0, 3)).toEqual([Tier.Medium, Tier.Medium, Tier.Medium]); // 6 units on Halcyon
    expect(tiers.slice(3)).toEqual([Tier.Thin, Tier.Thin]);
    expect(req.of(Op.claim).every((c) => c.f[4] === 1)).toBe(true);
  });
});

describe('Tides, levels and Dimensions', () => {
  it('the Tide root moves every Tide-length bars on a downbeat (Nursery i7 IV7, 8 bars)', () => {
    const { gov, tr } = setup();
    expect(gov.tideRoot).toBe(0);
    gov.tick(tr.sampleAtBeat(4 * 7) + 1);
    expect(gov.tideRoot).toBe(0);
    gov.tick(tr.sampleAtBeat(4 * 8) + 1);
    expect(gov.tideRoot).toBe(5);
    gov.tick(tr.sampleAtBeat(4 * 16) + 1);
    expect(gov.tideRoot).toBe(0);
  });
  it('mutes and levels take effect on the next grid point', () => {
    const { gov, req, tr } = setup();
    const t = tr.sampleAtBeat(2.1);
    expect(gov.handleIntent(Intent.setMute, intent(Intent.setMute, Role.Hat, 1), 0, t)).toBe(true);
    const l = req.of(Op.setLevel).at(-1)!;
    expect(l.time).toBeCloseTo(tr.nextGrid(t), 6);
    expect(l.f).toEqual([Role.Hat, 1, 1]);
  });
  it('loading a Dimension applies on the next downbeat and asks for an anchor when none exists', () => {
    const { gov, wm, tr, anchorAsks, fx } = setup();
    gov.handleIntent(Intent.loadDimension, intent(Intent.loadDimension, 12), 0, 100);
    expect(readMusic(wm.mem).bpm).toBe(124);
    const bar = tr.nextDownbeat(100);
    gov.tick(bar + 1);
    expect(gov.dimension).toBe(12);
    expect(readMusic(wm.mem).bpm).toBe(140);
    expect(tr.bpm).toBe(140);
    expect(anchorAsks).toEqual([bar]);
    expect(fx.events.find((e) => e.type === Evt.dimensionLoaded)!.a).toBe(12);
    // laws and macros went to Dubstep's defaults, in the Clean Image too (writeLegit)
    expect(wm.clean![L.viscosity]).toBe(encUnit(0.6));
  });
  it('pinned laws stay when loading', () => {
    const { gov, wm, tr } = setup();
    gov.pins.laws = true;
    const v = wm.mem[L.viscosity];
    gov.handleIntent(Intent.loadDimension, intent(Intent.loadDimension, 23), 0, 100);
    gov.tick(tr.nextDownbeat(100) + 1);
    expect(wm.mem[L.viscosity]).toBe(v);
    expect(wm.mem[L.leash]).toBe(encUnit(0.95));
  });
  it('the Dice applies on the next downbeat, never touches the Leash, and undoes once', () => {
    const { gov, wm, tr } = setup();
    const before = wm.mem.slice(0x1000, 0x1200);
    gov.handleIntent(Intent.roll, intent(Intent.roll, 0), 0, 100);
    gov.tick(tr.nextDownbeat(100) + 1);
    const after = wm.mem.slice(0x1000, 0x1200);
    expect(after).not.toEqual(before);
    expect(wm.mem[L.leash]).toBe(before[L.leash - 0x1000]);
    gov.handleIntent(Intent.roll, intent(Intent.roll, 5), 0, tr.nextDownbeat(100) + 2);
    expect(wm.mem.slice(0x1000, 0x1200)).toEqual(before);
    expect(gov.undoRoll(0)).toBe(false);
  });
  it('Threshold numbers interpolate; choices flip at 0.5 on the next bar', () => {
    const { gov, wm, tr } = setup();
    gov.handleIntent(Intent.setThresholdPair, intent(Intent.setThresholdPair, 14, 15), 0, 10);
    wm.writeLegit(L.threshold, encUnit(0.25));
    gov.tick(20);
    expect(readMusic(wm.mem).bpm).toBe(140); // 160 → 80
    const bar1 = tr.nextDownbeat(20);
    gov.tick(bar1 + 1);
    expect(tr.bpm).toBe(140); // tempo on the bar line
    expect(readMusic(wm.mem).key).toBe(2); // D (both D)
    expect(readMusic(wm.mem).scale).toBe(7); // Footwork minorPent
    wm.writeLegit(L.threshold, encUnit(0.5));
    const bar2 = tr.nextDownbeat(bar1 + 1);
    gov.tick(bar2 - 100);
    expect(readMusic(wm.mem).taboos).toBe(0); // liminal band
    expect(readMusic(wm.mem).scale).toBe(7); // choice waits for the bar
    gov.tick(bar2 + 1);
    expect(readMusic(wm.mem).scale).toBe(2); // Boom Bap dorian
  });
  it('Flight Plan loads each step on a bar line', () => {
    const { gov, tr } = setup();
    gov.setFlightPlan({ steps: [{ slot: 6, bars: 2 }, { slot: 20, bars: 1 }], loop: false });
    const seen: number[] = [];
    for (let bar = 1; bar <= 6; bar++) {
      gov.tick(tr.sampleAtBeat(tr.beatsPerBar * bar) + 1);
      seen.push(gov.dimension);
    }
    expect(seen).toEqual([6, 6, 20, 20, 20, 20]);
  });
  it('reseat: chip reset on the next downbeat, then every voice is claimed again', () => {
    const { world, gov, req, tr } = setup();
    world.add(matter({ id: 1 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 1 }));
    req.clear();
    gov.handleIntent(Intent.reseat, intent(Intent.reseat), 0, 10);
    gov.tick(tr.nextDownbeat(10) + 1);
    const ops = req.log.map((r) => r.op);
    expect(ops.indexOf(Op.reset)).toBeGreaterThanOrEqual(0);
    expect(ops.indexOf(Op.claim)).toBeGreaterThan(ops.indexOf(Op.reset));
  });
});

describe('Leash-driven world switches', () => {
  it('capture band, ring alpha, parking, Beat Steering and orbit tuning', () => {
    const { gov, wm } = setup(0);
    expect(gov.captureBand()).toBeCloseTo(0.06, 3);
    expect(gov.ringAlpha()).toBeCloseTo(0.4, 2);
    setLeash(wm, 0.33);
    expect(gov.captureBand()).toBeCloseTo(0.03, 2);
    expect(gov.beatSteeringEnabled()).toBe(true);
    setLeash(wm, 0.66);
    expect(gov.beatSteeringEnabled()).toBe(false);
    expect(gov.orbitTuningEnabled()).toBe(true);
    expect(gov.ringAlpha()).toBeCloseTo(0.05, 2);
    setLeash(wm, 1);
    expect(gov.parkingEnabled()).toBe(false);
    expect(gov.orbitTuningEnabled()).toBe(false);
    expect(gov.captureBand()).toBe(0);
  });
});

describe('Corruption reaches the music but nothing breaks', () => {
  it('random damage to $0100 and $1100 every bar: every request field stays finite', () => {
    const { world, gov, req, wm, tr } = setup(0.33);
    world.add(matter({ id: 7, kind: Kind.Pulsar }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 7, kind: Kind.Pulsar }));
    for (let i = 0; i < 6; i++) {
      world.add(matter({ id: 20 + i, kind: [Kind.Mass, Kind.Stream, Kind.String, Kind.Void][i % 4], y: i * 0.1 - 0.2, x2: 0.3 }));
      gov.onEvent(ev({ type: Evt.objectBorn, id: 20 + i, kind: world.get(20 + i)!.kind }));
    }
    let seed = 5;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let bar = 1; bar < 40; bar++) {
      for (let k = 0; k < 40; k++) wm.writeDamage((rnd() < 0.5 ? 0x0100 : 0x1100) + Math.floor(rnd() * 0xd0), Math.floor(rnd() * 256));
      const t = tr.sampleAtBeat(bar * tr.beatsPerBar) + 3;
      gov.tick(t);
      for (let s = 0; s < 16; s++) {
        const k = gov.patternStep(s);
        if (k) gov.onEvent(ev({ type: Evt.pulsarFire, time: t + s * 1000, id: 7, a: k, b: s }));
      }
      gov.onEvent(ev({ type: Evt.strike, time: t + 500, id: 20 + (bar % 6), other: 99, strength: rnd() }));
      gov.onEvent(ev({ type: Evt.collision, time: t + 700, id: 20, other: 24, strength: rnd() }));
    }
    for (const r of req.log) {
      expect(Number.isFinite(r.time)).toBe(true);
      for (const f of r.f) expect(Number.isFinite(f)).toBe(true);
    }
    expect(req.of(Op.strike).length).toBeGreaterThan(40);
  });
});

// ─────────────────────────── Session 2 ───────────────────────────

const setTaboo = (wm: WorkingMemory, bit: number) => {
  if (bit < 8) wm.writeLegit(G.taboos, wm.mem[G.taboos] | (1 << bit));
  else wm.writeLegit(G.taboos + 1, wm.mem[G.taboos + 1] | (1 << (bit - 8)));
};

describe('Session 2: socket rules', () => {
  it('a held voice gets its Sustain with its claim, ahead of any Strike', () => {
    const { world, req, gov } = setup();
    world.add(matter({ id: 5, temperature: 0.8 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5, time: 100 }));
    gov.onEvent(ev({ type: Evt.strike, id: 5, time: 100, other: -1, b: 1 }));
    const ops = req.log.filter((r) => r.id === 5).map((r) => r.op);
    expect(ops.slice(0, 3)).toEqual([Op.claim, Op.sustain, Op.strike]);
    expect(req.of(Op.sustain)[0].f[1]).toBeCloseTo(TUNING.massSustain * 0.8, 6);
  });
  it("a Ghost's strikeObject (b = 3) is not a direct touch: no finger-drum exemption", () => {
    for (const [b, immediate] of [[1, true], [3, false]] as const) {
      const { world, req, gov, tr } = setup(0.33);
      world.add(matter({ id: 5 }));
      gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
      const t = tr.sampleAtBeat(2) + 0.01 * SR; // 10 ms after a grid point
      gov.onEvent(ev({ type: Evt.strike, time: t, id: 5, other: -1, b }));
      expect(req.of(Op.strike).at(-1)!.time === t).toBe(immediate);
    }
  });
  it('the Crunch macro is sent to the chip when it changes', () => {
    const { req, gov, wm } = setup();
    gov.tick(10);
    const n = req.of(Op.setCrunch).length;
    expect(n).toBe(1);
    gov.tick(20);
    expect(req.of(Op.setCrunch).length).toBe(1);
    wm.writeLegit(L.crunch, 200);
    gov.tick(30);
    expect(req.of(Op.setCrunch).at(-1)!.f[0]).toBeCloseTo(200 / 255, 3);
  });
});

describe('Session 2: Hold and full stop', () => {
  it('Hold freezes, a full stop fades over one bar, resuming re-claims every held voice', () => {
    const { world, req, gov, tr } = setup();
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    expect(gov.handlesHoldAudio).toBe(true);
    gov.onEvent(ev({ type: Evt.holdChanged, time: 100, a: 1 }));
    expect(req.of(Op.holdAll).at(-1)!.f[0]).toBe(1);
    gov.onEvent(ev({ type: Evt.holdChanged, time: 200, a: 2 }));
    expect(req.of(Op.fadeAll).at(-1)!.f[0]).toBeCloseTo(tr.samplesPerBar / SR, 6);
    req.clear();
    gov.onEvent(ev({ type: Evt.holdChanged, time: 300, a: 0 }));
    const ops = req.log.map((r) => r.op);
    expect(ops).toContain(Op.reset);
    expect(req.of(Op.fadeAll)[0].f[0]).toBeLessThan(0);
    expect(req.of(Op.claim).some((c) => c.id === 5)).toBe(true);
    expect(ops.indexOf(Op.reset)).toBeLessThan(ops.indexOf(Op.claim));
    expect(req.of(Op.sustain).some((c) => c.id === 5)).toBe(true);
  });
});

describe('Session 2: the Bang', () => {
  it('every held voice fires, plus a kick and a full-spectrum hit, at the Bang sample', () => {
    const { world, req, gov } = setup();
    world.add(matter({ id: 5 }));
    world.add(matter({ id: 6, kind: Kind.String }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 6, kind: Kind.String }));
    req.clear();
    gov.onEvent(ev({ type: Evt.bang, time: 5000 }));
    const s = req.of(Op.strike);
    expect(s.every((r) => r.time === 5000)).toBe(true);
    expect(s.map((r) => r.id)).toEqual(expect.arrayContaining([5, 6]));
    const roles = s.map((r) => r.f[0]);
    expect(roles).toEqual(expect.arrayContaining([Role.Kick, Role.Clang, Role.Hat, Role.Bass, Role.Pluck]));
  });
  it('noSuddenEvents reduces it to a swell: soft attacks, quieter, no voice re-strikes', () => {
    const { world, req, gov, wm } = setup();
    setTaboo(wm, Taboo.noSuddenEvents);
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    req.clear();
    gov.onEvent(ev({ type: Evt.bang, time: 5000 }));
    const s = req.of(Op.strike);
    expect(s.some((r) => r.id === 5)).toBe(false);
    expect(s.every((r) => r.f[6] === 1 && r.f[2] <= TUNING.bangSwellStrength)).toBe(true);
  });
});

describe('Session 2: noReverbTails', () => {
  it('forces the Reflections law to 0 while in force and gives it back when it lifts', () => {
    const { gov, wm } = setup(0.33);
    wm.writeLegit(L.reflections, 3);
    setTaboo(wm, Taboo.noReverbTails);
    gov.tick(10);
    expect(wm.mem[L.reflections]).toBe(0);
    expect(readLaws(wm.mem, newLaws()).reflections).toBe(0);
    setLeash(wm, 1); // Feral: Taboos off
    gov.tick(20);
    expect(wm.mem[L.reflections]).toBe(3);
  });
});

describe('Session 2: uiBlip', () => {
  it('a quiet in-key blip on a chip-internal id: no claim, no density gate, played now', () => {
    const { req, gov, wm } = setup();
    req.clear();
    for (const deg of [-7, -3, 0, 2, 7]) gov.handleIntent(Intent.uiBlip, intent(Intent.uiBlip, deg, 0.32, 0.5), 0, 1234);
    expect(req.of(Op.claim).length).toBe(0);
    const s = req.of(Op.strike);
    expect(s.length).toBe(5);
    for (const r of s) {
      expect(r.id).toBeLessThan(0);
      expect(r.time).toBe(1234);
      expect(r.f[0]).toBe(Role.Bell);
      expect(r.f[2]).toBeCloseTo(0.32 * TUNING.uiBlipGain, 6);
      expect(r.f[3]).toBe(0.5);
      // In key: an exact semitone on the equal-tempered grid.
      const midi = 69 + 12 * Math.log2(r.f[1] / 440);
      expect(Math.abs(midi - Math.round(midi))).toBeLessThan(1e-6);
    }
    expect(new Set(s.map((r) => r.f[1])).size).toBe(5);
    void wm;
  });
});

describe('Session 2: Voids', () => {
  it('duck: a strike at the core is ~−12 dB, beyond radius × 4 untouched', () => {
    const { world, req, gov } = setup();
    world.add(matter({ id: 9, kind: Kind.Void, x: 0, y: 0, radius: 0.08, coreRadius: 0.02 }));
    world.add(matter({ id: 5, x: 0.01, y: 0 }));
    world.add(matter({ id: 6, x: 0.6, y: 0 }));
    for (const id of [9, 5, 6]) gov.onEvent(ev({ type: Evt.objectBorn, id }));
    gov.tick(10);
    gov.onEvent(ev({ type: Evt.strike, time: 20, id: 5, other: -1, b: 1, x: 0.01, strength: 1 }));
    gov.onEvent(ev({ type: Evt.strike, time: 20, id: 6, other: -1, b: 1, x: 0.6, strength: 1 }));
    const s = req.of(Op.strike);
    expect(s.find((r) => r.id === 5)!.f[2]).toBeCloseTo(dbToGain(-12), 3);
    expect(s.find((r) => r.id === 6)!.f[2]).toBeCloseTo(1, 6);
  });
  it('the hum never goes silent, and grows with what the Void holds', () => {
    const { world, req, gov } = setup();
    const v = world.add(matter({ id: 9, kind: Kind.Void, temperature: 0, radius: 0.08, coreRadius: 0.02 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 9 }));
    expect(req.of(Op.sustain).at(-1)!.f[1]).toBeGreaterThan(0.01);
    const empty = req.of(Op.sustain).at(-1)!.f[1];
    v.rimPageCount = 6;
    gov.tick(100);
    expect(req.of(Op.sustain).at(-1)!.f[1]).toBeGreaterThan(empty);
  });
  it('rim memory: the swallow captures its own pages; fragments leak on grid points for up to 2 bars', () => {
    const { world, req, gov, tr } = setup();
    world.add(matter({ id: 9, kind: Kind.Void, radius: 0.08, coreRadius: 0.02 }));
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 9 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    const t = tr.sampleAtBeat(4);
    world.objs.delete(5);
    gov.onEvent(ev({ type: Evt.swallow, time: t, id: 5, other: 9, a: 2, b: 2 }));
    expect(req.of(Op.captureVoid)[0].f).toEqual([Role.Bass, 2, 2]);
    run(gov, t, t + 3 * tr.samplesPerBar);
    const leaks = req.of(Op.playDac);
    expect(leaks.length).toBeGreaterThan(2);
    let prev = -Infinity;
    for (const l of leaks) {
      expect(l.id).toBe(9);
      expect([2, 3]).toContain(l.f[0]);
      expect(l.f[1]).toBe(1); // one page at a time
      expect(l.f[2]).toBe(4000);
      expect(l.time).toBeGreaterThan(t + 0.128 * SR - 1); // after the capture has run
      expect(l.time).toBeLessThanOrEqual(t + 2 * tr.samplesPerBar);
      expect(Math.abs(tr.nextGrid(l.time - 1) - l.time)).toBeLessThan(1);
      expect(l.time - prev).toBeGreaterThanOrEqual(0.5 * tr.samplesPerBeat - 1);
      prev = l.time;
    }
  });
});

describe('Session 2: mutes and patches', () => {
  it('a kind mute lands on the next grid point; the voice keeps its units', () => {
    const { world, req, gov, tr } = setup();
    world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    const t = tr.sampleAtBeat(2) + 10;
    gov.handleIntent(Intent.setMute, intent(Intent.setMute, 200 + Kind.Mass, 1), 0, t);
    const g = tr.nextGrid(t);
    req.clear();
    // A strike that sounds before the grid point still plays; one after is muted.
    gov.onEvent(ev({ type: Evt.strike, time: t + 1, id: 5, other: -1, b: 1 }));
    gov.onEvent(ev({ type: Evt.strike, time: g + 10, id: 5, other: -1, b: 1 }));
    const s = req.of(Op.strike);
    expect(s.length).toBe(1);
    expect(s[0].time).toBeLessThan(g);
    expect(req.of(Op.release).length).toBe(0);
  });
  it("Inspector patch slot (field 6) reaches the chip as a re-claim's field 5", () => {
    const { world, req, gov } = setup();
    const m = world.add(matter({ id: 5 }));
    gov.onEvent(ev({ type: Evt.objectBorn, id: 5 }));
    m.patchOverride = 3;
    gov.tick(100);
    const c = req.of(Op.claim).filter((r) => r.id === 5).at(-1)!;
    expect(c.f[5]).toBe(4);
    m.patchOverride = -1;
    gov.tick(200);
    expect(req.of(Op.claim).filter((r) => r.id === 5).at(-1)!.f[5]).toBe(-1);
  });
});
