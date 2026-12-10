/**
 * Session 2 World tests: self-demonstrating Laws, Interference and rim memory end to end, Hold /
 * full stop / Panic / Crunch button, Cartridge state restore, Shared Zone delta, muted matter,
 * rotation reflow and a crowded-scene performance profile.
 */
import { describe, it, expect } from 'vitest';
import { Intent, Evt, SH, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, OF, OE, Op, REPORT_SIZE, REPORT_UNITS_BASE } from '../core/protocol';
import { Kind, Flag, Law, Macro, Gravity, Edges, PulsarRate, LIMITS, Role } from '../core/types';
import { TripleBuffer } from '../core/channels';
import type { RequestWriter, FlashWriter } from '../core/sim-contract';
import { L } from '../memory/tables';
import { HDR, PALETTE_BASE, PALETTE_BYTES, SCRATCH_SHARED_DELTA } from '../memory/map';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { Governor } from '../governor/governor';
import { G, decBpm, decKey, decScale, decSwing } from '../governor/tables';
import { coreHarness, worldHarness, SR } from './test-harness';
import { SimCore, type CartridgeState } from './sim-core';
import { HoldState } from './world';
import type { Body } from './body';

interface SysCall {
  time: number;
  op: number;
  fields: number[];
}
class RecRequests implements RequestWriter {
  sys: SysCall[] = [];
  claim(): void {}
  strike(): void {}
  sustain(): void {}
  couple(): void {}
  release(): void {}
  setLevel(): void {}
  system(time: number, op: number, _id: number, ...fields: number[]): void {
    this.sys.push({ time, op, fields });
  }
}
class RecFlash implements FlashWriter {
  ev: Array<{ type: number; time: number; id: number; a: number; b: number }> = [];
  flash(): void {}
  event(type: number, time: number, _x: number, _y: number, _s: number, id: number, a: number, b: number): void {
    this.ev.push({ type, time, id, a, b });
  }
}

function snapshot(core: SimCore): Float64Array {
  const f = new Float64Array(SNAP_SIZE);
  core.writeSnapshot(f);
  return f;
}
function snapObj(f: Float64Array, id: number): number {
  const n = f[SH.objectCount];
  for (let i = 0; i < n; i++) if (f[SNAP_HEADER + i * OBJ_STRIDE + OF.id] === id) return SNAP_HEADER + i * OBJ_STRIDE;
  return -1;
}
const started = (o: Parameters<typeof coreHarness>[0] = {}) => {
  const h = coreHarness(o);
  h.core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  h.core.runUntil(SR * 0.1);
  return h;
};
const sparks = (core: SimCore): Body[] => core.world.allBodies().filter((b) => !b.gone && b.kind === Kind.Spark) as Body[];

function parkedMass(world: SimCore['world'], x: number, y: number, r = 0.02, t = 0): Body {
  const m = world.createMass(x, y, r, t, 0, false)!;
  world.park(m, true);
  return m;
}

// ───────────────────────────── 1. Self-demonstrating Laws ─────────────────────────────

describe('self-demonstrating Laws (06)', () => {
  it('a player Gravity change drops one audible test Spark that shows the new law', () => {
    const { core, gov } = started();
    const n0 = sparks(core).length;
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Down]);
    core.intent(Intent.setLaw, -1, [Law.GravityStrength, 1]);
    core.runUntil(core.simTime + core.stepSamples);
    const s = sparks(core);
    expect(s.length).toBe(n0 + 1); // strength in the same instant doesn't add a second
    const sp = s[s.length - 1];
    expect(sp.flags & Flag.Audible).toBeTruthy();
    expect(sp.y).toBeGreaterThan(0.4); // near the top
    const born = gov.events.find((e) => e.type === Evt.objectBorn && e.id === sp.id);
    expect(born).toBeTruthy(); // audible: the Governor hears it born (rule 1)
    const y0 = sp.y;
    const vy0 = sp.vy;
    core.runUntil(core.simTime + SR * 0.5);
    expect(sp.vy).toBeLessThan(vy0 - 0.2); // it accelerates downward: the law shows itself
    expect(sp.y).toBeLessThan(y0 - 0.1);
  });

  it('Edges change demonstrates too; same value, Ghost source and rapid slider drags do not spam', () => {
    const { core } = started();
    core.intent(Intent.setLaw, -1, [Law.Edges, Edges.Wrap]);
    core.runUntil(core.simTime + core.stepSamples);
    expect(sparks(core).length).toBe(1);
    core.intent(Intent.setLaw, -1, [Law.Edges, Edges.Wrap]); // no change
    core.runUntil(core.simTime + SR * 0.5);
    expect(sparks(core).length).toBe(1);
    core.intent(Intent.setLaw, -1, [Law.Edges, Edges.Absorb], 1); // a Ghost replay: no demo
    core.runUntil(core.simTime + SR * 0.5);
    expect(sparks(core).length).toBeLessThanOrEqual(1);
    const before = core.world.allBodies().filter((b) => b.kind === Kind.Spark).length;
    for (let i = 0; i < 10; i++) {
      core.intent(Intent.setLaw, -1, [Law.GravityStrength, 0.1 * (i + 1)]);
      core.runUntil(core.simTime + core.stepSamples * 2);
    }
    const after = core.world.allBodies().filter((b) => b.kind === Kind.Spark).length;
    expect(after - before).toBeLessThanOrEqual(1); // 20 steps ≈ 0.33 s < 0.4 s gap
  });

  it('no demo before the first touch or during Hold', () => {
    const { core } = coreHarness();
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Well]);
    core.runUntil(SR * 0.1);
    expect(core.world.count(Kind.Spark)).toBe(0);
    core.intent(Intent.contact, -1, [0, 0, 1, 0]);
    core.runUntil(core.simTime + SR * 0.1);
    core.intent(Intent.hold, -1);
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Down]);
    core.runUntil(core.simTime + SR * 0.1);
    expect(core.world.count(Kind.Spark)).toBe(0);
  });
});

// ───────────────────────────── 2. Interference and rim memory ─────────────────────────────

describe('Interference and rim memory, end to end', () => {
  it('Interference via setLaw shows in the snapshot and silences a node', () => {
    const { core, gov } = started();
    core.intent(Intent.setLaw, -1, [Law.Interference, 1]);
    core.runUntil(core.simTime + core.stepSamples);
    expect(snapshot(core)[SH.interference]).toBe(1);
    const w = core.world;
    w.createPulsar(-0.2, 0, PulsarRate.Whole, core.simTime);
    w.createPulsar(0.2, 0, PulsarRate.Whole, core.simTime);
    const sp = w.spacing();
    const anti = parkedMass(w, 0, 0.3, 0.02, core.simTime);
    const node = parkedMass(w, sp / 4, 0, 0.02, core.simTime);
    core.runUntil(core.simTime + core.transport.samplesPerBar * 2.5);
    const st = (id: number) => gov.events.filter((e) => e.type === Evt.strike && e.id === id && e.other >= 0 && w.get(e.other)?.sourceId! >= 0);
    expect(st(anti.id).length).toBeGreaterThan(0);
    expect(Math.max(...st(anti.id).map((e) => e.strength))).toBeGreaterThan(0.3);
    expect(Math.max(...st(node.id).map((e) => e.strength))).toBeLessThan(0.02);
  });

  it('Void rim fill and DAC pages: ring of 6 per Void, 2 per swallow, separate pages per Void, empties after 2 bars', () => {
    const flash = new RecFlash();
    const { core, gov } = started({ flash });
    const w = core.world;
    const v1 = w.createVoid(-0.3, 0, 0.1, core.simTime)!;
    const v2 = w.createVoid(0.3, 0, 0.1, core.simTime)!;
    let k = 0;
    const feed = (v: Body) => {
      const a = (k++ * 2.1) % (2 * Math.PI);
      const m = w.createMass(v.x + 0.12 * Math.cos(a), v.y + 0.12 * Math.sin(a), 0.015, core.simTime, 0, false)!;
      m.flags |= Flag.Free;
      return m.id;
    };
    const ids = [feed(v1)];
    core.runUntil(core.simTime + SR * 1);
    let f = snapshot(core);
    const o1 = snapObj(f, v1.id);
    expect(f[o1 + OE.void.rim]).toBeGreaterThan(0.25); // 2/6, a little faded
    expect(f[o1 + OE.void.rim]).toBeLessThanOrEqual(2 / 6);
    ids.push(feed(v1), feed(v2));
    core.runUntil(core.simTime + SR * 1);
    ids.push(feed(v1), feed(v1));
    core.runUntil(core.simTime + SR * 1);
    const sw = gov.events.filter((e) => e.type === Evt.swallow);
    const pages1 = sw.filter((e) => e.other === v1.id).map((e) => e.a);
    const pages2 = sw.filter((e) => e.other === v2.id).map((e) => e.a);
    expect(pages1.length).toBe(4);
    const base1 = v1.rimPageStart;
    const base2 = v2.rimPageStart;
    expect(base1).not.toBe(base2);
    expect(pages1).toEqual([base1, base1 + 2, base1 + 4, base1]); // overwrites the oldest
    expect(pages2).toEqual([base2]);
    for (const p of [...pages1, ...pages2]) expect(p + 2).toBeLessThanOrEqual(23); // inside 23 DAC pages
    expect(Math.abs(base1 - base2)).toBeGreaterThanOrEqual(6); // ranges don't overlap
    expect(v1.rimPageCount).toBe(6);
    // The flash ring carries the swallow with a = Void id, b = first page written.
    const fsw = flash.ev.filter((e) => e.type === Evt.swallow && e.a === v1.id).map((e) => e.b);
    expect(fsw).toEqual(pages1);
    // 2 bars after the last swallow the rim is spent.
    core.runUntil(core.simTime + core.transport.samplesPerBar * 2.1);
    f = snapshot(core);
    expect(f[snapObj(f, v1.id) + OE.void.rim]).toBe(0);
    expect(v1.rimPageCount).toBe(0);
    // Void ducking is on the World object the Governor holds (duckAt): up to −12 dB at a core.
    expect(w.duckAt(v1.x, v1.y)).toBeCloseTo(-12, 6);
  });
});

// ───────────────────────────── 3. Hold, full stop, Panic, Crunch button ─────────────────────────────

describe('Hold, full stop, Panic and the Crunch button (22)', () => {
  it('Hold: touches queue and fire on release at the next beat; audio frozen then resumed', () => {
    const requests = new RecRequests();
    const { core } = started({ requests });
    core.runUntil(SR * 0.6);
    core.intent(Intent.hold, -1);
    core.runUntil(core.simTime + core.stepSamples);
    expect(core.world.holdState).toBe(HoldState.Hold);
    expect(requests.sys.some((s) => s.op === Op.holdAll && s.fields[0] === 1)).toBe(true);
    core.intent(Intent.beginMass, -1, [0.2, 0.2, 0.04], 0, 5);
    core.intent(Intent.releaseMass, -1, [0.2, 0.2, 0.04, 0, 0, 1], 0, 5);
    core.runUntil(core.simTime + SR * 0.3);
    expect(core.world.count(Kind.Mass)).toBe(0);
    const rel = core.simTime;
    core.intent(Intent.releaseHold, -1);
    core.runUntil(core.simTime + SR * 0.6);
    expect(core.world.holdState).toBe(HoldState.Running);
    const m = core.world.allBodies().find((b) => b.kind === Kind.Mass)!;
    expect(m).toBeTruthy();
    expect(m.flags & Flag.Parked).toBeTruthy();
    expect(Math.abs(m.birthTime - core.transport.nextBeat(rel))).toBeLessThan(core.stepSamples);
    const resume = requests.sys.find((s) => s.op === Op.holdAll && s.fields[0] === 0)!;
    expect(Math.abs(resume.time - core.transport.nextBeat(rel))).toBeLessThan(core.stepSamples);
  });

  it('double Hold: full stop fades all over one bar; a touch resumes on the next beat', () => {
    const requests = new RecRequests();
    const { core } = started({ requests });
    core.intent(Intent.hold, core.simTime);
    core.intent(Intent.hold, core.simTime + 0.2 * SR);
    core.runUntil(core.simTime + SR * 0.4);
    expect(core.world.holdState).toBe(HoldState.Stopped);
    const fade = requests.sys.find((s) => s.op === Op.fadeAll)!;
    expect(fade.fields[0]).toBeCloseTo(core.transport.samplesPerBar / SR, 9);
    core.runUntil(core.simTime + SR * 3); // stays stopped without a touch
    expect(core.world.holdState).toBe(HoldState.Stopped);
    const touch = core.simTime;
    core.intent(Intent.createPulse, -1, [0.1, 0.1, 1]);
    core.runUntil(core.simTime + SR * 0.8);
    expect(core.world.holdState).toBe(HoldState.Running);
    const p = core.world.allBodies().find((b) => b.kind === Kind.Pulse && b.birthTime > touch)!;
    expect(p).toBeTruthy();
    expect(Math.abs(p.birthTime - core.transport.nextBeat(touch))).toBeLessThan(core.stepSamples);
  });

  it('Panic during Hold sweeps, clears queued touches and releases the Hold', () => {
    const { core } = started();
    const w = core.world;
    w.createPulsar(0, 0, -1, core.simTime);
    parkedMass(w, 0.2, 0, 0.02, core.simTime);
    core.intent(Intent.hold, -1);
    core.intent(Intent.createPulsar, -1, [0.3, 0.3, -1]);
    core.runUntil(core.simTime + SR * 0.2);
    core.intent(Intent.panic, -1);
    core.runUntil(core.simTime + core.transport.samplesPerBar * 1.2);
    expect(w.holdState).toBe(HoldState.Running);
    expect(w.count() - w.count(Kind.Pulse)).toBe(0); // rings already travelling may finish
    expect(w.count(Kind.Pulsar)).toBe(0);
  });

  it('the Action Row Crunch button and three fingers give identical results', () => {
    const run = (handle: number) => {
      const { core } = started();
      core.world.createPulsar(0, 0, -1, core.simTime);
      parkedMass(core.world, 0.3, 0.1, 0.03, core.simTime);
      core.intent(Intent.beginCrunch, SR * 0.5, [], 0, handle);
      core.intent(Intent.releaseCrunch, SR * 1.5, [], 0, handle);
      core.runUntil(SR * 6);
      return { bang: core.world.bangTime, snap: snapshot(core) };
    };
    const fingers = run(7); // recogniser: its gesture handle
    const button = run(0); // Action Row button
    expect(button.bang).toBe(fingers.bang);
    expect(button.bang).toBeGreaterThan(0);
    expect(Array.from(button.snap)).toEqual(Array.from(fingers.snap));
  });
});

// ───────────────────────────── 4. Cartridge state restore ─────────────────────────────

function realCore(o: { requests?: RequestWriter } = {}) {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false, 23);
  const core = new SimCore({ sampleRate: SR, wm, firstVisit: false, seed: 23, governor: (g) => new Governor(g), requests: o.requests });
  return { core, wm, gov: core.governor as unknown as Governor };
}
const STATE: CartridgeState = {
  dimension: { slot: 9 },
  macros: { leash: 0.66, crunch: 0.7, heat: 0.2, threshold: 0, strangeness: 0.4 },
  laws: { gravity: Gravity.Well, gravityStrength: 1.5, edges: Edges.Wrap, reflections: 3, viscosity: 0.25, elasticity: 0.9, time: 2, interference: 1, park: 1 }, // PARK on: not the default, so the round trip carries it
  levels: [1, 0.5, 1, 1, 1, 0.25, 1, 1, 1, 1],
  mutes: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
  key: { root: 4, scale: 3 },
  tempo: { bpm: 97, swing: 58 },
};

describe('Cartridge state restore', () => {
  it('applies before the first touch: Dimension at once, Cartridge laws and macros win over its defaults', () => {
    const { core, wm } = realCore();
    core.runUntil(SR * 0.05);
    core.restoreState(STATE);
    expect(core.governor.dimension).toBe(9); // immediately, not on a downbeat
    core.runUntil(SR * 0.1);
    const w = core.world;
    expect(w.laws.gravity).toBe(Gravity.Well);
    expect(w.laws.gravityStrength).toBeCloseTo(1.5, 2);
    expect(w.laws.edges).toBe(Edges.Wrap);
    expect(w.laws.reflections).toBe(3);
    expect(w.laws.timeMul).toBe(2);
    expect(w.laws.interference).toBe(true);
    expect(w.macros.leash).toBeCloseTo(0.66, 2);
    expect(w.macros.strangeness).toBeCloseTo(0.4, 2);
    expect(decBpm(wm.mem[G.bpm])).toBe(97);
    expect(decSwing(wm.mem[G.swing])).toBe(58);
    expect(decKey(wm.mem[G.key])).toBe(4);
    expect(decScale(wm.mem[G.scale])).toBe(3);
    // Legitimate: the Clean Image agrees, so healing keeps them.
    expect(wm.clean![L.gravity]).toBe(wm.mem[L.gravity]);
    expect(wm.clean![G.bpm]).toBe(wm.mem[G.bpm]);
    expect(core.started).toBe(false);
    expect(w.count()).toBe(0); // nothing made before the touch
    // First touch: tempo is the Cartridge's, and the Dimension does not reload on the downbeat.
    core.intent(Intent.contact, -1, [0, 0, 1, 0]);
    core.runUntil(core.simTime + core.transport.samplesPerBar * 2.5);
    expect(core.transport.bpm).toBe(97);
    expect(core.governor.dimension).toBe(9);
    expect(core.world.laws.gravity).toBe(Gravity.Well);
  });

  it("the 'save' state round-trips through restoreState", () => {
    const a = realCore();
    a.core.restoreState(STATE);
    a.core.runUntil(SR * 0.05);
    const s = a.core.saveState();
    expect(s.dimension.slot).toBe(9);
    expect(s.laws).toEqual({ ...STATE.laws, gravityStrength: s.laws.gravityStrength, viscosity: s.laws.viscosity, elasticity: s.laws.elasticity });
    expect(s.laws.gravityStrength).toBeCloseTo(1.5, 2);
    expect(s.macros.crunch).toBeCloseTo(0.7, 2);
    expect(s.levels).toEqual(STATE.levels);
    expect(s.mutes).toEqual(STATE.mutes);
    expect(s.key).toEqual(STATE.key);
    expect(s.tempo).toEqual(STATE.tempo);
    // Damage is never saved: corrupt a law byte; the saved state reads the Clean Image.
    a.wm.writeDamage(L.gravity, Gravity.Down);
    expect(a.core.saveState().laws.gravity).toBe(Gravity.Well);
    const b = realCore();
    b.core.restoreState(s);
    expect(b.core.saveState()).toEqual(s);
  });

  it('a patterned Dimension restored with no Pulsar makes its anchor at the first downbeat, not before', () => {
    const { core } = realCore();
    core.restoreState({ ...STATE, dimension: { slot: 5 } });
    core.runUntil(SR * 0.5);
    expect(core.world.count(Kind.Pulsar)).toBe(0);
    core.intent(Intent.contact, -1, [0.1, 0.1, 1, 0]);
    core.runUntil(core.simTime + core.transport.samplesPerBar * 1.5);
    // Slot 5 has a pattern: its anchor comes at a downbeat after the touch.
    const p = core.world.allBodies().find((b) => b.kind === Kind.Pulsar);
    expect(p).toBeTruthy();
    if (p) expect(Math.abs(core.transport.beatAt(p.birthTime) % core.transport.beatsPerBar)).toBeLessThan(0.01);
  });
});

// ───────────────────────────── 5. Shared Zone delta ─────────────────────────────

describe('Shared Zone delta summary', () => {
  it('is zero when clean and averages (Working − Clean) per palette, every 15 steps', () => {
    const { core, wm } = realCore();
    for (let i = 0; i < 15; i++) core.step();
    for (let p = 0; p < 32; p++) expect(wm.mem[SCRATCH_SHARED_DELTA + p]).toBe(0);
    expect(wm.mem[HDR.corruptionStage]).toBe(0);
    // Damage palette 3: +48 on half its bytes → average +24; palette 7: −96 on a quarter → −24.
    for (let i = 0; i < PALETTE_BYTES; i++) {
      const a3 = PALETTE_BASE + 3 * PALETTE_BYTES + i;
      if (i % 2 === 0) wm.writeDamage(a3, Math.min(255, wm.clean![a3] + 48));
      const a7 = PALETTE_BASE + 7 * PALETTE_BYTES + i;
      if (i % 4 === 0) wm.writeDamage(a7, Math.max(0, wm.clean![a7] - 96));
    }
    const exp = (p: number) => {
      let s = 0;
      for (let i = 0; i < PALETTE_BYTES; i++) s += wm.mem[PALETTE_BASE + p * PALETTE_BYTES + i] - wm.clean![PALETTE_BASE + p * PALETTE_BYTES + i];
      return Math.round(s / PALETTE_BYTES);
    };
    const e3 = exp(3);
    const e7 = exp(7);
    expect(e3).toBeGreaterThan(10);
    expect(e7).toBeLessThan(-10);
    core.writeSharedDelta();
    const signed = (b: number) => (b << 24) >> 24;
    expect(signed(wm.mem[SCRATCH_SHARED_DELTA + 3])).toBe(e3);
    expect(signed(wm.mem[SCRATCH_SHARED_DELTA + 7])).toBe(e7);
    expect(wm.mem[SCRATCH_SHARED_DELTA + 4]).toBe(0);
    wm.reseat();
    for (let i = 0; i < 15; i++) core.step();
    expect(wm.mem[SCRATCH_SHARED_DELTA + 3]).toBe(0);
  });
});

// ───────────────────────────── 6. Muted matter ─────────────────────────────

describe('muted matter', () => {
  it('Flag.Muted objects still exist and hold units; kind-group mutes dim in the snapshot only', () => {
    const report = new TripleBuffer(REPORT_SIZE);
    const { core } = started({ report });
    const w = core.world;
    w.createPulsar(0, 0, -1, core.simTime);
    const m = parkedMass(w, 0.25, 0, 0.03, core.simTime);
    const m2 = parkedMass(w, -0.25, 0, 0.03, core.simTime);
    core.intent(Intent.setObjectValue, -1, [m.id, 4, Flag.Muted]);
    const fr = report.writeFrame();
    fr.fill(-1, REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23);
    fr[REPORT_UNITS_BASE] = m.id;
    fr[REPORT_UNITS_BASE + 1] = m.id;
    report.publish();
    core.runUntil(core.simTime + core.transport.samplesPerBar * 2);
    expect(w.get(m.id)).toBe(m);
    expect(m.gone).toBe(false);
    expect(m.flags & Flag.Muted).toBeTruthy();
    expect(m.units).toBe(2);
    let f = snapshot(core);
    expect(f[snapObj(f, m.id) + OE.mass.units]).toBe(2);
    expect(f[snapObj(f, m2.id) + OF.flags] & Flag.Muted).toBe(0);
    core.intent(Intent.setMute, -1, [200 + Kind.Mass, 1]);
    core.runUntil(core.simTime + core.stepSamples);
    f = snapshot(core);
    expect(f[snapObj(f, m2.id) + OF.flags] & Flag.Muted).toBeTruthy();
    expect(m2.flags & Flag.Muted).toBe(0); // the body (and so the Cartridge) is untouched
    expect(w.toCartridgeMatter().matter.find((o) => o.kind === Kind.Mass && !(o.flags & Flag.Muted))).toBeTruthy();
    core.intent(Intent.setMute, -1, [200 + Kind.Mass, 0]);
    core.runUntil(core.simTime + core.stepSamples);
    f = snapshot(core);
    expect(f[snapObj(f, m2.id) + OF.flags] & Flag.Muted).toBe(0);
    // Role mutes are mirrored for the save state but do not dim matter.
    core.intent(Intent.setMute, -1, [Role.Bass, 1]);
    core.runUntil(core.simTime + core.stepSamples);
    expect(core.roleMutes[Role.Bass]).toBe(1);
  });
});

// ───────────────────────────── 7. Reflow on rotation ─────────────────────────────

describe('reflow on rotation', () => {
  it('portrait ↔ landscape: walls push free matter with soft edge hits, parked keep beat distance, nothing destroyed', () => {
    const H = worldHarness({ w: 1, h: 16 / 9 });
    const w = H.world;
    const p = w.createPulsar(0, 0.3, -1, 0)!;
    const near = w.createMass(0, 0.55, 0.02, 0, 0, false)!;
    w.park(near, true); // 0.25 su: fits both ways
    const far = w.createMass(0, -0.5, 0.02, 0, 0, false)!;
    w.park(far, true); // 0.8 su: too far for landscape height
    const free = w.createMass(0.1, 0.8, 0.03, 0, 0, false)!;
    free.flags |= Flag.Free;
    free.vy = 0.5;
    const str = w.createString(-0.3, -0.7, 0.3, -0.7, 0)!;
    const vd = w.createVoid(0.2, -0.75, 0.05, 0)!;
    H.run(H.step);
    const solid = () => w.count() - w.count(Kind.Pulse);
    const count0 = solid();
    const d0n = Math.hypot(near.x - p.x, near.y - p.y);
    const d0f = Math.hypot(far.x - p.x, far.y - p.y);
    const n0 = H.events.length;
    w.setScreen(16 / 9, 1, H.t);
    const hits = H.events.slice(n0).concat(Array.from({ length: w.events.count }, (_, i) => ({ ...w.events.at(i) })));
    const hit = hits.find((e) => e.type === Evt.edgeHit && e.id === free.id)!;
    expect(hit).toBeTruthy();
    expect(hit.strength).toBeLessThanOrEqual(0.15); // soft
    expect(Math.abs(free.y)).toBeLessThanOrEqual(0.5 - free.radius + 1e-9);
    expect(free.vy).toBe(0);
    const bar = 0.5;
    expect(Math.hypot(near.x - p.x, near.y - p.y)).toBeCloseTo(d0n, 9);
    const df = Math.hypot(far.x - p.x, far.y - p.y);
    // Too far: whole-bar reductions keep its phase within the bar.
    expect(((d0f - df) / bar) % 1).toBeCloseTo(0, 6);
    for (const b of [p, near, far, free, vd]) {
      expect(Math.abs(b.x)).toBeLessThanOrEqual(16 / 18 + 1e-9);
      expect(Math.abs(b.y)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
    expect(Math.abs(str.y)).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(Math.abs(str.y2)).toBeLessThanOrEqual(0.5 + 1e-9);
    H.run(H.t + SR);
    w.setScreen(1, 16 / 9, H.t); // and back
    H.run(H.t + SR);
    expect(solid()).toBe(count0);
    expect(Math.hypot(near.x - p.x, near.y - p.y)).toBeCloseTo(d0n, 6);
    for (const b of [near, far]) expect(b.flags & Flag.Parked).toBeTruthy();
  });
});

// ───────────────────────────── 8. Performance ─────────────────────────────

describe('performance', () => {
  it('a crowded scene (every population limit full) steps well under budget', () => {
    const { core } = started();
    const w = core.world;
    const t = () => core.simTime;
    core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Well]);
    core.intent(Intent.setLaw, -1, [Law.GravityStrength, 0.3]);
    core.intent(Intent.setLaw, -1, [Law.Interference, 1]);
    core.intent(Intent.setMacro, -1, [Macro.Heat, 1]);
    core.runUntil(t() + core.stepSamples);
    const rates = [PulsarRate.Pattern, PulsarRate.Quarter, PulsarRate.Eighth, PulsarRate.Half, PulsarRate.Sixteenth, PulsarRate.Quarter, PulsarRate.TripletEighth, PulsarRate.Whole];
    for (let i = 0; i < LIMITS.pulsar; i++) w.createPulsar(0.35 * Math.cos(i * 0.785), 0.35 * Math.sin(i * 0.785), rates[i], t());
    for (let i = 0; i < LIMITS.mass; i++) {
      const m = w.createMass(-0.45 + (i % 6) * 0.18, -0.45 + Math.floor(i / 6) * 0.25, 0.02 + (i % 3) * 0.01, t(), 0, false)!;
      if (i % 2) w.park(m, true);
      else {
        m.flags |= Flag.Free;
        m.vx = 0.2 * Math.cos(i);
        m.vy = 0.2 * Math.sin(i);
      }
    }
    for (let i = 0; i < LIMITS.string; i++) w.createString(-0.4 + i * 0.07, -0.3, -0.35 + i * 0.07, 0.3, t());
    for (let i = 0; i < LIMITS.void; i++) w.createVoid(-0.3 + i * 0.3, 0.42, 0.04, t());
    const fillStreams = () => {
      while (w.count(Kind.Stream) < LIMITS.stream) {
        const k = w.count(Kind.Stream);
        const h = 100 + k;
        core.intent(Intent.beginStream, -1, [-0.4, -0.4 + k * 0.1], 0, h);
        for (let j = 1; j < LIMITS.streamPoints; j++) core.intent(Intent.extendStream, -1, [-0.4 + j * 0.0125, -0.4 + k * 0.1 + 0.02 * Math.sin(j)], 0, h);
        core.intent(Intent.endStream, -1, [0.4, -0.4 + k * 0.1], 0, h);
        core.step();
      }
    };
    const refill = () => {
      while (w.count(Kind.Spark) < LIMITS.audibleSpark) if (w.createSparks(0, 0, 0.5, 0.3, 3, t()) === 0) break;
      while (w.count(Kind.Pulse) < LIMITS.pulse) if (!w.createPulse((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, 1, t())) break;
    };
    fillStreams();
    refill();
    expect(w.count(Kind.Pulsar)).toBe(LIMITS.pulsar);
    expect(w.count(Kind.Mass)).toBe(LIMITS.mass);
    expect(w.count(Kind.String)).toBe(LIMITS.string);
    expect(w.count(Kind.Void)).toBe(LIMITS.void);
    expect(w.count(Kind.Stream)).toBe(LIMITS.stream);
    expect(w.count(Kind.Spark)).toBe(LIMITS.audibleSpark);
    expect(w.count(Kind.Pulse)).toBe(LIMITS.pulse);
    // Warm up, then time steps with the scene kept full.
    for (let i = 0; i < 60; i++) {
      refill();
      core.step();
    }
    const N = 600;
    const times: number[] = [];
    let objs = 0;
    for (let i = 0; i < N; i++) {
      refill();
      if (i % 60 === 0) fillStreams();
      objs += w.count();
      const a = performance.now();
      core.step();
      times.push(performance.now() - a);
    }
    times.sort((x, y) => x - y);
    const mean = times.reduce((s, x) => s + x, 0) / N;
    const p95 = times[Math.floor(N * 0.95)];
    const max = times[N - 1];
    console.log(`[perf] crowded scene: ${(objs / N).toFixed(0)} objects avg, step mean ${mean.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${max.toFixed(3)} ms`);
    expect(mean).toBeLessThan(2);
  });
});
