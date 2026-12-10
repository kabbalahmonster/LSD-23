import { describe, it, expect } from 'vitest';
import { Intent, Evt, SH, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, OF, INTENT_SLOT, IF } from '../core/protocol';
import { Kind, Flag, Law, Macro, Gravity } from '../core/types';
import { TripleBuffer } from '../core/channels';
import { L } from '../memory/tables';
import { coreHarness, SR } from './test-harness';
import { Rng } from './rng';
import { SU_PER_BAR } from '../core/units';

describe('startup', () => {
  it('first touch starts bar 1 there, fires a Pulse, and the heartbeat anchor appears at the next downbeat', () => {
    const { core, gov } = coreHarness({ firstVisit: true });
    core.runUntil(SR * 0.5);
    expect(core.started).toBe(false);
    const touch = core.simTime - 0.02 * SR; // contact time is a little behind the sim
    core.intent(Intent.contact, touch, [0.1, -0.2, 1, 0]);
    core.intent(Intent.createPulse, touch + 0.1 * SR, [0.1, -0.2, 1]); // the tap itself: deduplicated
    core.runUntil(core.simTime + SR * 3);
    expect(core.started).toBe(true);
    expect(core.transport.beatAt(touch)).toBeCloseTo(0, 9);
    expect(gov.started).toBe(touch);
    expect(gov.heartbeatId).toBeGreaterThan(0);
    const pulses = gov.events.filter((e) => e.type === Evt.objectBorn && e.kind === Kind.Pulse && e.a === 4);
    expect(pulses.length).toBe(1);
    const hb = gov.events.find((e) => e.type === Evt.objectBorn && e.kind === Kind.Pulsar)!;
    expect(hb.id).toBe(gov.heartbeatId);
    expect(Math.abs(hb.time - core.transport.sampleAtBeat(4))).toBeLessThan(1);
    expect(core.world.anchorId()).toBe(hb.id);
    const fire = gov.events.find((e) => e.type === Evt.pulsarFire)!;
    expect(Math.abs(fire.time - core.transport.sampleAtBeat(4))).toBeLessThan(1);
  });

  it('returning with an autosave restores the world and has no heartbeat', () => {
    const a = coreHarness({ firstVisit: true });
    a.core.intent(Intent.createPulsar, 0, [0, 0, -1]);
    a.core.intent(Intent.beginMass, 0, [0.25, 0, 0.05], 0, 1);
    a.core.intent(Intent.releaseMass, 100, [0.25, 0, 0.05, 0, 0, 1], 0, 1);
    a.core.runUntil(SR);
    const save = a.core.toCartridgeMatter();
    expect(save.matter.map((o) => o.kind)).toEqual([Kind.Pulsar, Kind.Mass]);
    const b = coreHarness({ firstVisit: false, restore: save });
    expect(b.core.world.count(Kind.Pulsar)).toBe(1);
    b.core.intent(Intent.contact, 0, [0.3, 0.3, 1, 0]);
    b.core.runUntil(SR * 3);
    expect(b.gov.heartbeatId).toBe(-1);
    const born = b.gov.events.filter((e) => e.type === Evt.objectBorn).map((e) => e.kind);
    expect(born).toContain(Kind.Mass);
    expect(born).toContain(Kind.Pulsar);
    expect(b.core.world.count(Kind.Pulsar)).toBe(1);
  });
  it('returning to a world with nothing keeping time brings the heartbeat back, so a tap is never just a click', () => {
    const a = coreHarness({ firstVisit: true });
    a.core.intent(Intent.beginMass, 0, [0.25, 0, 0.05], 0, 1);
    a.core.intent(Intent.releaseMass, 100, [0.25, 0, 0.05, 0, 0, 1], 0, 1);
    a.core.runUntil(SR);
    const save = a.core.toCartridgeMatter();
    expect(save.matter.map((o) => o.kind)).toEqual([Kind.Mass]);
    for (const restore of [save, { ...save, matter: [] }]) {
      const b = coreHarness({ firstVisit: false, heartbeatIfEmpty: true, restore });
      b.core.intent(Intent.contact, 0, [0.3, 0.3, 1, 0]);
      b.core.runUntil(SR * 3);
      expect(b.gov.heartbeatId).toBeGreaterThan(0);
      expect(b.core.world.count(Kind.Pulsar)).toBe(1);
      expect(b.core.world.anchorId()).toBe(b.gov.heartbeatId);
      expect(b.gov.events.some((e) => e.type === Evt.pulsarFire)).toBe(true);
    }
  });
});

describe('intent routing', () => {
  it('setLaw / setMacro become legitimate Working Memory writes that healing keeps', () => {
    const { core, wm } = coreHarness();
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Well]);
    core.intent(Intent.setLaw, -1, [Law.Time, 2]);
    core.intent(Intent.setMacro, -1, [Macro.Heat, 0.9]);
    core.runUntil(SR * 0.1);
    expect(core.world.laws.gravity).toBe(Gravity.Well);
    expect(core.world.laws.timeMul).toBe(2);
    expect(core.world.macros.heat).toBeCloseTo(0.9, 2);
    wm.writeDamage(L.gravity, 0);
    for (let i = 0; i < 4000; i++) wm.heal(64);
    expect(wm.mem[L.gravity]).toBe(Gravity.Well);
  });

  it('gestures during a Crunch are ignored; Hold queues touches and fires them on the beat', () => {
    const { core } = coreHarness();
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    core.intent(Intent.beginCrunch, -1);
    core.intent(Intent.createPulsar, -1, [0.2, 0.2, -1]);
    core.runUntil(SR * 0.2);
    expect(core.world.count(Kind.Pulsar)).toBe(0);
    core.intent(Intent.releaseCrunch, -1);
    core.runUntil(SR * 4);
    core.intent(Intent.hold, -1);
    core.runUntil(core.simTime + SR * 0.1);
    core.intent(Intent.createPulsar, -1, [0.2, 0.2, -1]);
    core.runUntil(core.simTime + SR * 0.3);
    expect(core.world.count(Kind.Pulsar)).toBe(0);
    const rel = core.simTime;
    core.intent(Intent.releaseHold, -1);
    core.runUntil(core.simTime + SR);
    const p = [...core.world.allBodies()].find((b) => b.kind === Kind.Pulsar)!;
    expect(p).toBeTruthy();
    expect(Math.abs(p.birthTime - core.transport.nextBeat(rel))).toBeLessThan(core.stepSamples);
  });

  it('keeps 16 bars of player Intents for Always-On Capture', () => {
    const { core } = coreHarness();
    for (let i = 0; i < 200; i++) core.intent(Intent.createPulse, i * SR * 0.25, [0, 0, 1]);
    core.runUntil(SR * 52);
    const bar = core.transport.samplesPerBar;
    expect(core.capture.count).toBeGreaterThan(60);
    const oldest = core.capture.data[core.capture.offsetOf(0) + IF.time];
    expect(core.simTime - oldest).toBeLessThanOrEqual(16 * bar + core.stepSamples);
    const from = core.simTime - 4 * bar;
    let expected = 0;
    for (let i = 0; i < 200; i++) if (i * SR * 0.25 >= from) expected++;
    expect(core.capture.since(from).length).toBe(expected);
  });
});

describe('Big Crunch', () => {
  for (const releaseBeat of [0.5, 2.25, 3.9, 6.1]) {
    it(`the Bang lands on a downbeat (release at beat ${releaseBeat})`, () => {
      const { core, gov } = coreHarness();
      core.intent(Intent.contact, 0, [0, 0, 1, 0]);
      core.intent(Intent.createPulsar, 0, [0, 0, -1]);
      core.intent(Intent.beginMass, 0, [0.3, 0.1, 0.05], 0, 1);
      core.intent(Intent.releaseMass, 10, [0.3, 0.1, 0.05, 0, 0, 0], 0, 1);
      core.intent(Intent.createSparks, 0, [-0.3, 0, 0.5, 0.2, 3]);
      const start = core.transport.sampleAtBeat(0.25);
      core.runUntil(start);
      core.intent(Intent.beginCrunch, start);
      const rel = core.transport.sampleAtBeat(releaseBeat);
      core.runUntil(rel);
      core.intent(Intent.releaseCrunch, rel);
      core.runUntil(rel + core.transport.samplesPerBar * 3);
      const cs = gov.events.find((e) => e.type === Evt.crunchStart)!;
      const bang = gov.events.find((e) => e.type === Evt.bang)!;
      expect(cs && bang).toBeTruthy();
      const beat = core.transport.beatAt(bang.time);
      expect(Math.abs(beat / 4 - Math.round(beat / 4))).toBeLessThan(1e-9);
      expect(bang.time).toBeGreaterThanOrEqual(rel);
      expect(bang.time - cs.time).toBeGreaterThanOrEqual(core.transport.samplesPerBeat - 1e-6);
      expect(bang.time - rel).toBeLessThanOrEqual(core.transport.samplesPerBar + core.transport.samplesPerBeat);
      // Parked matter returned home a bar later.
      const m = [...core.world.allBodies()].find((b) => b.kind === Kind.Mass)!;
      expect(m.flags & Flag.Parked).toBeTruthy();
      expect(Math.hypot(m.x, m.y)).toBeCloseTo(Math.hypot(m.homeX, m.homeY), 6);
    });
  }
});

describe('determinism', () => {
  function script(seed: number) {
    const { core, gov } = coreHarness({ seed: 23, w: 16 / 9, h: 1 });
    const rng = new Rng(seed);
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.intent(Intent.createPulsar, 0, [0, 0, -1]);
    core.intent(Intent.setLaw, 0, [Law.Gravity, Gravity.Down]);
    core.intent(Intent.setLaw, 0, [Law.GravityStrength, 1]);
    core.intent(Intent.setLaw, 0, [Law.Reflections, 2]);
    for (let i = 0; i < 120; i++) {
      const t = i * SR * 0.11;
      const x = rng.range(-0.8, 0.8);
      const y = rng.range(-0.45, 0.45);
      const k = Math.floor(rng.next() * 5);
      if (k === 0) core.intent(Intent.createPulse, t, [x, y, 1]);
      else if (k === 1) core.intent(Intent.createSparks, t, [x, y, rng.range(-2, 2), rng.range(-2, 2), 3]);
      else if (k === 2) {
        core.intent(Intent.beginMass, t, [x, y, 0.04], 0, i);
        core.intent(Intent.releaseMass, t + 2000, [x, y, rng.range(0.02, 0.1), rng.range(-2, 2), rng.range(-2, 2), 0], 0, i);
      } else if (k === 3) core.intent(Intent.createString, t, [x, y, x + 0.2, y + 0.1]);
      else core.intent(Intent.createPulsar, t, [x, y, Math.floor(rng.next() * 8)]);
    }
    core.runUntil(SR * 14);
    return JSON.stringify(gov.events.map((e) => [e.type, e.time, e.id, e.other, e.x, e.y, e.strength, e.a, e.b]));
  }
  it('same seed, screen and Intents → identical event lists', { timeout: 30000 }, () => {
    const a = script(5);
    const b = script(5);
    expect(a.length).toBeGreaterThan(1000);
    expect(a).toBe(b);
    expect(script(6)).not.toBe(a);
  });
});

describe('reflow (Cartridge on a differently shaped screen)', () => {
  it('keeps beat distances except whole-bar reductions, and puts everything on screen', () => {
    const rng = new Rng(99);
    let reductions = 0;
    for (let trial = 0; trial < 40; trial++) {
      const wide = coreHarness({ w: 3, h: 1 });
      const W = wide.core.world;
      const p = W.createPulsar(rng.range(-1.4, 1.4), rng.range(-0.45, 0.45), -1, 0)!;
      const ms = [];
      for (let i = 0; i < 4; i++) {
        const m = W.createMass(rng.range(-1.45, 1.45), rng.range(-0.45, 0.45), 0.03, 0, 0, false)!;
        W.park(m, true);
        ms.push(m);
      }
      expect(ms.every((m) => m.anchorId === p.id)).toBe(true);
      const save = W.toCartridgeMatter();
      for (const [w, h] of [
        [1, 1],
        [1, 16 / 9],
        [16 / 9, 1],
      ]) {
        const tall = coreHarness({ w, h });
        tall.core.fromCartridgeMatter(save.matter, save.shape);
        const bodies = [...tall.core.world.allBodies()];
        const q = bodies.find((b) => b.kind === Kind.Pulsar)!;
        bodies
          .filter((b) => b.kind === Kind.Mass)
          .forEach((m, i) => {
            const before = save.matter[i + 1].dist;
            const after = Math.hypot(m.x - q.x, m.y - q.y);
            const bars = (before - after) / SU_PER_BAR;
            expect(Math.abs(bars - Math.round(bars))).toBeLessThan(1e-6);
            expect(bars).toBeGreaterThan(-1e-6);
            if (Math.round(bars) > 0) reductions++;
            expect(Math.abs(m.x)).toBeLessThanOrEqual(w / 2 + 1e-9);
            expect(Math.abs(m.y)).toBeLessThanOrEqual(h / 2 + 1e-9);
          });
      }
    }
    expect(reductions).toBeGreaterThan(0);
  });
});

describe('fuzz', () => {
  it('random Intents and random law bytes never crash or make NaN', () => {
    const snap = new TripleBuffer(SNAP_SIZE, false);
    const { core, wm } = coreHarness({ snapshots: [snap], w: 1, h: 2 });
    const rng = new Rng(7);
    const rec = new Float64Array(INTENT_SLOT);
    const weird = [NaN, Infinity, -Infinity, 1e300, -1e300, 0, -1, 0.5, 2, 1e-300];
    for (let step = 0; step < 60 * 40; step++) {
      for (let k = 0; k < 3; k++) {
        rec[0] = 1 + Math.floor(rng.next() * 45);
        rec[1] = rng.next() < 0.2 ? -1 : core.simTime + rng.range(-SR, SR);
        rec[2] = rng.next() < 0.8 ? 0 : 100 + Math.floor(rng.next() * 5);
        rec[3] = Math.floor(rng.next() * 8);
        for (let i = 4; i < INTENT_SLOT; i++) rec[i] = rng.next() < 0.1 ? weird[Math.floor(rng.next() * weird.length)] : rng.range(-1.2, 1.2);
        if (rng.next() < 0.3) rec[4] = Math.floor(rng.next() * 60); // plausible object ids
        core.pushIntent(rec);
      }
      if (step % 7 === 0) wm.writeDamage(L.gravity + Math.floor(rng.next() * 0x15), Math.floor(rng.next() * 256));
      if (step % 300 === 0) core.setScreen(rng.range(1, 2.5), 1);
      core.step();
      const f = snap.read();
      const n = f[SH.objectCount];
      for (let i = 0; i < SNAP_HEADER; i++) if (!Number.isFinite(f[i]) && i !== SH.bangTime) throw new Error(`header ${i} = ${f[i]}`);
      for (let o = 0; o < n; o++) {
        const base = SNAP_HEADER + o * OBJ_STRIDE;
        for (let j = 0; j < OBJ_STRIDE; j++) if (!Number.isFinite(f[base + j])) throw new Error(`object ${o} field ${j} kind ${f[base + OF.kind]}`);
      }
    }
    expect(core.world.count()).toBeLessThanOrEqual(256);
  });
});
