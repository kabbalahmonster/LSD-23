import { describe, it, expect } from 'vitest';
import { Transport } from '../core/transport';
import { Evt, IF, INTENT_SLOT, Intent, SH, SNAP_SIZE } from '../core/protocol';
import { Kind } from '../core/types';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { installGovernorConstants } from '../governor/tables';
import { Governor } from '../governor/governor';
import { romInstallers } from '../governor/rom';
import { validateCartridge, serializeCartridge, parseCartridge } from '../storage/cartridge';
import { buildGhost, GhostBank, GHOST, GHOST_REC, CaptureState, type CapturedIntent, type GhostHost } from './ghosts';
import { SimCore } from './sim-core';
import { STYLE_A } from '../memory/map';
import { GOV_BASE, GOV_END, STYLE_RECORD_BYTES } from '../governor/tables';

const SR = 48000;

function rec(code: number, handle: number, ...p: number[]): Float64Array {
  const r = new Float64Array(INTENT_SLOT);
  r[IF.type] = code;
  r[IF.handle] = handle;
  p.forEach((v, i) => (r[IF.p0 + i] = v));
  return r;
}
const cap = (beat: number, r: Float64Array, extra: Partial<CapturedIntent> = {}): CapturedIntent => ({ beat, rec: r, created: -1, refKind: -1, refX: 0, refY: 0, ...extra });
const recs = (intents: number[]) => Array.from({ length: intents.length / GHOST_REC }, (_, i) => intents.slice(i * GHOST_REC, (i + 1) * GHOST_REC));

/** A fake host: a transport and a tiny world of plain objects. */
function fakeHost(w = 2, h = 1) {
  const tr = new Transport(SR, 120);
  tr.start(0);
  const objs = new Map<number, { id: number; kind: number; x: number; y: number; owner: number; flags: number; gone?: boolean }>();
  const pushed: Float64Array[] = [];
  const events: { type: number; time: number; x: number; y: number; strength: number; id: number; a: number; b: number }[] = [];
  const host: GhostHost = {
    transport: tr,
    world: { w, h, get: (id) => objs.get(id), forEach: (cb) => objs.forEach((o) => !o.gone && cb(o)) },
    push: (r) => void pushed.push(r.slice()),
    event: (type, time, x, y, strength, id, a, b) => void events.push({ type, time, x, y, strength, id, a, b }),
  };
  const bank = new GhostBank(host);
  /** Run steps of 1/60 s from t0 to t1 (samples). */
  const run = (t0: number, t1: number) => {
    for (let t = t0; t < t1; t += SR / 60) {
      bank.updateCapture(t);
      bank.update(t, t + SR / 60);
    }
  };
  return { tr, objs, pushed, events, bank, run, host };
}

describe('buildGhost', () => {
  it('keeps the window, normalises positions, drops gestures begun outside and closes open ones at the end', () => {
    const list = [
      cap(3.5, rec(Intent.createPulse, 1, 0.5, 0.2, 1)), // before the window
      cap(4, rec(Intent.createPulse, 2, 1, -0.4, 1)),
      cap(5, rec(Intent.growMass, 9, 0, 0, 0.05)), // its beginMass was before the window
      cap(6, rec(Intent.beginMass, 3, 0.2, 0.1, 0.04)), // never released inside the window
      cap(7, rec(Intent.growMass, 3, 0.3, 0.1, 0.06)),
      cap(20, rec(Intent.createPulse, 4, 0, 0, 1)), // at the end: outside
    ];
    const g = recs(buildGhost(list, 4, 20, 2, 1).intents);
    expect(g.map((r) => r[1])).toEqual([Intent.createPulse, Intent.beginMass, Intent.growMass, Intent.releaseMass]);
    expect(g[0][0]).toBe(0);
    expect([g[0][3], g[0][4]]).toEqual([0.5, -0.4]); // x / w, y / h
    const close = g[3];
    expect(close[0]).toBeCloseTo(16 - GHOST.closeEps, 9);
    expect([close[3], close[4], close[5]]).toEqual([0.15, 0.1, 0.06]); // last position and radius
    expect(close[2]).toBe(g[1][2]); // same local handle as its begin
  });
  it('references: local handles for objects it made, kind + position groups for others; unknown ones dropped', () => {
    const list = [
      cap(0, rec(Intent.createPulsar, 0, 0.4, 0.2, -1), { created: 50 }),
      cap(1, rec(Intent.strikeObject, 0, 50, 1), { refKind: Kind.Pulsar, refX: 0.4, refY: 0.2 }),
      cap(2, rec(Intent.strikeObject, 0, 77, 1), { refKind: Kind.Mass, refX: -0.5, refY: 0.25 }),
      cap(2.5, rec(Intent.strikeObject, 0, 77, 1), { refKind: Kind.Mass, refX: -0.5, refY: 0.25 }),
      cap(3, rec(Intent.strikeObject, 0, 999, 1)), // nothing known about it
      cap(3.5, rec(Intent.releaseObject, 0, 77, 0, 0, 0, 0, 0), { refKind: Kind.Mass }), // drag began outside
    ];
    const g = recs(buildGhost(list, 0, 16, 2, 1).intents);
    expect(g.length).toBe(4);
    expect(g[1][3]).toBe(g[0][2]); // p0 = the Pulsar's local handle
    expect(g[2][3]).toBeLessThan(0); // ref group
    expect(g[3][3]).toBe(g[2][3]); // the same object → the same group
    expect([g[2][12], g[2][13], g[2][14]]).toEqual([Kind.Mass, -0.25, 0.25]);
  });
  it('closes an open drag with a releaseObject at the loop end; colour is the main kind', () => {
    const list = [
      cap(1, rec(Intent.moveObject, 0, 7, 0.2, 0.3, 0), { refKind: Kind.Mass, refX: 0, refY: 0 }),
      cap(2, rec(Intent.createString, 0, 0, 0, 0.2, 0)),
      cap(3, rec(Intent.createString, 0, 0, 0.1, 0.2, 0.1)),
    ];
    const b = buildGhost(list, 0, 8, 1, 1);
    const g = recs(b.intents);
    expect(g.at(-1)![1]).toBe(Intent.releaseObject);
    expect(g.at(-1)![3]).toBe(g[0][3]);
    expect(b.colour).toBe(Kind.String);
  });
});

describe('capture windows', () => {
  it('Capture Past ends on the last bar line when it is at most half a bar away', () => {
    const { tr, bank } = fakeHost();
    bank.capture.push(rec(Intent.createPulse, 1, 0, 0, 1), 0, tr.sampleAtBeat(5), 5);
    bank.capture.push(rec(Intent.createPulse, 2, 0, 0, 1), 0, tr.sampleAtBeat(19.5), 19.5);
    bank.capture.push(rec(Intent.createPulse, 3, 0, 0, 1), 0, tr.sampleAtBeat(20.5), 20.5); // after the window
    bank.capturePast(tr.sampleAtBeat(21.9), 0);
    expect(bank.state).toBe(CaptureState.Idle);
    const g = bank.get(1)!;
    expect(g.lengthBars).toBe(4);
    expect(Array.from({ length: g.n }, (_, i) => g.data[i * GHOST_REC])).toEqual([1, 15.5]); // window 4..20
    expect(g.startBeat).toBe(24); // the next downbeat
  });
  it('…or the next bar line when the last one is more than half a bar away (and replay follows on seamlessly)', () => {
    const { tr, bank, run, events } = fakeHost();
    bank.capture.push(rec(Intent.createPulse, 1, 0, 0, 1), 0, tr.sampleAtBeat(22.5), 22.5);
    bank.capturePast(tr.sampleAtBeat(22.2), 2);
    expect(bank.state).toBe(CaptureState.Recording);
    expect(bank.bars).toBe(2);
    run(tr.sampleAtBeat(22.2), tr.sampleAtBeat(24.1));
    const g = bank.get(1)!;
    expect(g.data[0]).toBeCloseTo(22.5 - 16, 9); // window 16..24
    expect(g.startBeat).toBe(24);
    expect(events.find((e) => e.type === Evt.ghostCaptured)).toMatchObject({ a: 1, b: 2 });
  });
  it('says so when there was nothing in the window (0), and when all 23 are taken (−1): the bridge turns these into messages', () => {
    const { tr, bank, run, events } = fakeHost();
    bank.capturePast(tr.sampleAtBeat(22.2), 2);
    run(tr.sampleAtBeat(22.2), tr.sampleAtBeat(24.1));
    expect(events.find((e) => e.type === Evt.ghostCaptured)).toMatchObject({ a: 0, b: 2 });
    expect(bank.state).toBe(CaptureState.Idle);

    events.length = 0;
    for (let i = 0; i < GHOST.max; i++) expect(bank.add(1, [0, Intent.createPulse, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0)).toBe(i + 1);
    bank.capture.push(rec(Intent.createPulse, 1, 0, 0, 1), 0, tr.sampleAtBeat(30.5), 30.5);
    bank.capturePast(tr.sampleAtBeat(30.6), 2);
    for (let t = tr.sampleAtBeat(30.6); t < tr.sampleAtBeat(32.1); t += SR / 60) bank.updateCapture(t);
    expect(events.find((e) => e.type === Evt.ghostCaptured)).toMatchObject({ a: -1, b: 2 });
    expect(bank.state).toBe(CaptureState.Idle);
  });
  it('Capture Next: armed until the next downbeat, then records 1/2/4/8 bars', () => {
    const { tr, bank, run } = fakeHost();
    bank.armNext(tr.sampleAtBeat(21), 2);
    expect(bank.state).toBe(CaptureState.Armed);
    run(tr.sampleAtBeat(21), tr.sampleAtBeat(24.05));
    expect(bank.state).toBe(CaptureState.Recording);
    bank.capture.push(rec(Intent.createPulse, 1, 0, 0, 1), 0, tr.sampleAtBeat(23), 23); // before recording began
    bank.capture.push(rec(Intent.createPulse, 1, 0, 0, 1), 0, tr.sampleAtBeat(26), 26);
    run(tr.sampleAtBeat(24.05), tr.sampleAtBeat(32.05));
    const g = bank.get(1)!;
    expect(g.n).toBe(1);
    expect(g.data[0]).toBe(2);
    expect(g.startBeat).toBe(32);
  });
  it('an empty window makes no Ghost; at most 23 Ghosts', () => {
    const { tr, bank } = fakeHost();
    bank.capturePast(tr.sampleAtBeat(17), 0);
    expect(bank.count).toBe(0);
    for (let i = 0; i < 25; i++) bank.add(1, [0, Intent.createPulse, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0);
    expect(bank.count).toBe(23);
    expect(bank.mask).toBe((1 << 23) - 1);
  });
});

describe('replay', () => {
  it('is deterministic: every cycle queues the same Intents at the same offsets, with the Ghost as source', () => {
    const { tr, bank, run, pushed, events } = fakeHost();
    const id = bank.add(1, [0.5, Intent.createPulse, 1, 0.25, 0.5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2.25, Intent.createSparks, 2, -0.25, 0, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0], Kind.Pulse);
    run(0, tr.sampleAtBeat(20));
    expect(pushed.length).toBe(8); // 4 cycles (the first starts on the next downbeat, beat 4) × 2
    const beats = pushed.map((r) => tr.beatAt(r[IF.time]));
    for (let c = 0; c < 4; c++) {
      expect(beats[2 * c]).toBeCloseTo(4 + 4 * c + 0.5, 6);
      expect(beats[2 * c + 1]).toBeCloseTo(4 + 4 * c + 2.25, 6);
    }
    expect(pushed.every((r) => r[IF.source] === id)).toBe(true);
    expect(pushed[0][IF.p0]).toBe(0.5); // 0.25 × w (2)
    // The 24th pip, palely, marked with the Ghost id.
    const pips = events.filter((e) => e.type === Evt.contact);
    expect(pips.length).toBe(8);
    expect(pips[0]).toMatchObject({ id, strength: GHOST.pipStrength });
  });
  it('reuses a persistent object it made while alive, recreates it when gone', () => {
    const { tr, bank, run, pushed, objs } = fakeHost();
    const id = bank.add(1, [0, Intent.createPulsar, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, Intent.strikeObject, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, Kind.Pulsar, 0, 0], Kind.Pulsar);
    run(0, tr.sampleAtBeat(4.5));
    expect(pushed.map((r) => r[IF.type])).toEqual([Intent.createPulsar]);
    objs.set(40, { id: 40, kind: Kind.Pulsar, x: 0, y: 0, owner: id, flags: 0 });
    bank.onCreated(id, 1, 40);
    run(tr.sampleAtBeat(4.5), tr.sampleAtBeat(8.5));
    expect(pushed.map((r) => r[IF.type])).toEqual([Intent.createPulsar, Intent.strikeObject]); // 2nd cycle: reused
    expect(pushed[1][IF.p0]).toBe(40);
    objs.get(40)!.gone = true;
    run(tr.sampleAtBeat(8.5), tr.sampleAtBeat(9.5));
    expect(pushed.length).toBe(2); // its strike found nothing to hit: dropped
    run(tr.sampleAtBeat(9.5), tr.sampleAtBeat(12.5));
    expect(pushed.at(-1)![IF.type]).toBe(Intent.createPulsar); // gone → recreated on the next cycle
  });
  it('matches other references by kind within 0.05 su, else drops them', () => {
    const { tr, bank, run, pushed, objs } = fakeHost(2, 1);
    bank.add(1, [0.5, Intent.strikeObject, 0, -1, 1, 0, 0, 0, 0, 0, 0, 0, Kind.Mass, 0.25, 0.1], Kind.Mass);
    objs.set(5, { id: 5, kind: Kind.Mass, x: 0.5 + 0.03, y: 0.1, owner: 0, flags: 0 }); // 0.03 su away
    objs.set(6, { id: 6, kind: Kind.String, x: 0.5, y: 0.1, owner: 0, flags: 0 }); // right kind only
    run(0, tr.sampleAtBeat(5));
    expect(pushed.map((r) => r[IF.p0])).toEqual([5]);
    objs.get(5)!.x = 0.5 + 0.06; // now too far
    run(tr.sampleAtBeat(5), tr.sampleAtBeat(9));
    expect(pushed.length).toBe(1);
  });
  it('reflows across screen shapes: the same Ghost lands at the same normalised place', () => {
    const one = (w: number, h: number) => {
      const f = fakeHost(w, h);
      f.bank.add(1, [0, Intent.createString, 1, 0.25, -0.25, -0.5, 0.5, 0, 0, 0, 0, 0, 0, 0, 0], Kind.String);
      f.run(0, f.tr.sampleAtBeat(5));
      return Array.from(f.pushed[0].subarray(IF.p0, IF.p0 + 4));
    };
    expect(one(16 / 9, 1)).toEqual([0.25 * (16 / 9), -0.25, -0.5 * (16 / 9), 0.5]);
    expect(one(1, 2.1)).toEqual([0.25, -0.25 * 2.1, -0.5, 0.5 * 2.1]);
  });
  it('mute, unmute and delete; delete fades what the Ghost made', () => {
    const { bank, objs, pushed, events } = fakeHost();
    const id = bank.add(1, [0, Intent.createPulsar, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0], Kind.Pulsar);
    objs.set(3, { id: 3, kind: Kind.Pulsar, x: 0, y: 0, owner: id, flags: 0 });
    bank.onCreated(id, 1, 3);
    bank.control(id, 0, 0, 10);
    expect(bank.muteMask).toBe(1);
    bank.control(id, 1, 0, 10);
    expect(bank.muteMask).toBe(0);
    bank.control(id, 2, 0, 10);
    expect(bank.count).toBe(0);
    expect(pushed[0][IF.type]).toBe(Intent.deleteObject);
    expect(pushed[0][IF.p0]).toBe(3);
    expect(events.find((e) => e.type === Evt.ghostEnded)!.a).toBe(id);
  });
});

describe('Ghosts in SimCore', () => {
  const newCore = (w = 16 / 9, h = 1) => {
    const wm = WorkingMemory.create([installLawDefaults, installGovernorConstants, ...romInstallers()], false);
    const flash: { type: number; a: number; b: number; id: number }[] = [];
    const core = new SimCore({
      sampleRate: SR,
      wm,
      governor: (o) => new Governor(o),
      w,
      h,
      firstVisit: false,
      flash: { flash() {}, event: (type, _t, _x, _y, _s, id, a, b) => void flash.push({ type, a, b, id }) },
    });
    return { core, wm, flash };
  };
  it('captures player matter, replays it as Ghost-owned matter, fills the snapshot and round-trips a Cartridge', () => {
    const { core, flash } = newCore();
    const tr = core.transport;
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    const spb = () => tr.samplesPerBeat;
    core.intent(Intent.createPulsar, tr.sampleAtBeat(1), [0.3, 0.2, -1]);
    core.intent(Intent.beginMass, tr.sampleAtBeat(2), [-0.3, 0.1, 0.04], 0, 7);
    core.intent(Intent.releaseMass, tr.sampleAtBeat(2.5), [-0.3, 0.1, 0.05, 0, 0, 0], 0, 7);
    core.runUntil(tr.sampleAtBeat(4.2));
    core.intent(Intent.captureBars, -1, [1, 0]); // Capture Past, 1 bar → the window 0..4
    core.runUntil(tr.sampleAtBeat(4.3));
    expect(core.ghosts.count).toBe(1);
    expect(flash.find((e) => e.type === Evt.ghostCaptured)).toMatchObject({ a: 1, b: 1 });
    core.runUntil(tr.sampleAtBeat(8) + 2 * spb());
    let ghostPulsars = 0;
    core.world.forEach((m) => void (m.owner === 1 && m.kind === Kind.Pulsar && ghostPulsars++));
    expect(ghostPulsars).toBe(1);
    // The next cycle reuses it rather than making another.
    core.runUntil(tr.sampleAtBeat(12) + 2 * spb());
    ghostPulsars = 0;
    core.world.forEach((m) => void (m.owner === 1 && m.kind === Kind.Pulsar && ghostPulsars++));
    expect(ghostPulsars).toBe(1);
    const snap = new Float64Array(SNAP_SIZE);
    core.writeSnapshot(snap);
    expect([snap[SH.ghostCount], snap[SH.ghostMask], snap[SH.capture]]).toEqual([1, 1, 0]);
    // Mute through ghostControl → the snapshot and the Governor (setMute 101).
    core.intent(Intent.ghostControl, -1, [1, 0, 0]);
    core.runUntil(core.simTime + 1);
    core.writeSnapshot(snap);
    expect(snap[SH.ghostMuteMask]).toBe(1);

    // Save → Cartridge → a new SimCore on a portrait screen.
    const state = core.saveState();
    expect(state.ghosts!.length).toBe(1);
    const cart = parseCartridge(serializeCartridge(validateCartridge({ format: 1, ...state, matter: [], shape: 16 / 9 })));
    expect(cart.ghosts[0].muted).toBe(true);
    expect(cart.ghosts[0].intents).toEqual(state.ghosts![0].intents);
    const b = newCore(1, 2);
    b.core.restoreState({ ...cart, dimension: { slot: cart.dimension.slot } });
    expect(b.core.ghosts.count).toBe(1);
    expect(b.core.ghosts.get(1)!.muted).toBe(true);
    expect(b.core.saveState().ghosts).toEqual(state.ghosts);
    b.core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    b.core.runUntil(b.core.transport.sampleAtBeat(8));
    const pulsar = [...b.core.world.allBodies()].find((m) => m.owner === 1 && m.kind === Kind.Pulsar)!;
    expect(pulsar.x).toBeCloseTo((0.3 / (16 / 9)) * 1, 2); // normalised x × the new width
  });
  it('Ghost Intents mark their matter (owner = Ghost id) so X-Ray can tell; player matter stays 0', () => {
    const { core } = newCore();
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.ghosts.add(1, [0, Intent.createPulse, 1, 0.1, 0.1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], Kind.Pulse);
    core.runUntil(core.transport.sampleAtBeat(4.1));
    const owners = new Set<number>();
    core.world.forEach((m) => void (m.kind === Kind.Pulse && owners.add(m.owner)));
    expect([...owners].sort()).toEqual([0, 1]);
  });
});

describe('Ghosts in Cartridges', () => {
  const newCore = (): { core: SimCore } => {
    const wm = WorkingMemory.create([installLawDefaults, installGovernorConstants, ...romInstallers()], false);
    return { core: new SimCore({ sampleRate: SR, wm, governor: (o) => new Governor(o), w: 16 / 9, h: 1, firstVisit: false, flash: { flash() {}, event() {} } }) };
  };
  /** Save and reopen on a fresh machine, the way main.ts does: the state, then the matter. */
  function reopen(core: SimCore): SimCore {
    const { matter, shape } = core.toCartridgeMatter();
    const cart = parseCartridge(serializeCartridge(validateCartridge({ format: 1, ...core.saveState(), matter, shape })));
    const b = newCore().core;
    b.restoreState(cart);
    b.fromCartridgeMatter(cart.matter, cart.shape);
    b.intent(Intent.contact, 0, [0, 0, 1, 0]);
    b.runUntil(SR * 0.1);
    return b;
  }
  const masses = (core: SimCore): number => {
    let n = 0;
    core.world.forEach((m) => void (m.kind === Kind.Mass && n++));
    return n;
  };

  it('a Ghost\'s matter does not multiply across reloads, and the Ghost still controls what it remakes', () => {
    let { core } = newCore();
    const tr = core.transport;
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    core.intent(Intent.beginMass, tr.sampleAtBeat(1), [-0.3, 0.1, 0.04], 0, 7);
    core.intent(Intent.releaseMass, tr.sampleAtBeat(1.5), [-0.3, 0.1, 0.05, 0, 0, 1], 0, 7);
    core.runUntil(tr.sampleAtBeat(4.2));
    core.intent(Intent.captureBars, -1, [1, 0]);
    core.runUntil(tr.sampleAtBeat(10));
    expect(masses(core)).toBe(2); // the player's and the Ghost's
    for (let i = 0; i < 3; i++) {
      core = reopen(core);
      core.runUntil(core.simTime + 3 * core.transport.samplesPerBar);
      expect(masses(core)).toBe(2);
      expect([...core.world.allBodies()].filter((m) => m.kind === Kind.Mass && m.owner === 1 && !m.gone).length).toBe(1);
    }
    core.intent(Intent.ghostControl, -1, [1, 2, 0]); // delete: what it made fades
    core.runUntil(core.simTime + 2 * core.transport.samplesPerBar);
    expect(masses(core)).toBe(1);
  }, 60_000);

  it('a Dice result survives a save: the reopened tables are the rolled ones, and an unrolled Dimension saves no overrides', () => {
    const { core } = newCore();
    core.restoreState({ ...core.saveState(), dimension: { slot: 5 } });
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    expect(core.saveState().dimension.overrides).toEqual({});
    core.intent(Intent.roll, -1, [0]);
    core.runUntil(core.simTime + 2 * core.transport.samplesPerBar);
    const clean = (c: SimCore): number[] => Array.from((c as unknown as { wm: WorkingMemory }).wm.cleanBytes(STYLE_A, STYLE_A + STYLE_RECORD_BYTES)).concat(Array.from((c as unknown as { wm: WorkingMemory }).wm.cleanBytes(GOV_BASE, GOV_END)));
    const rolled = core.saveState().dimension.overrides!;
    expect(Object.keys(rolled).length).toBeGreaterThan(0);
    expect(Object.keys(rolled).length).toBeLessThanOrEqual(288);
    const b = reopen(core);
    expect(clean(b)).toEqual(clean(core));
    // Hostile keys go nowhere.
    const before = (b as unknown as { wm: WorkingMemory }).wm.cleanBytes(0, 0x10000);
    b.restoreState({ ...b.saveState(), dimension: { slot: b.governor.dimension, overrides: { b0: 9, b70000: 9, x4352: 9 } } });
    expect((b as unknown as { wm: WorkingMemory }).wm.cleanBytes(0, 16)).toEqual(before.slice(0, 16));
  });

  it('Panic mutes Ghosts without deleting them', () => {
    const { core } = newCore();
    const tr = core.transport;
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    core.intent(Intent.createPulse, tr.sampleAtBeat(1), [0.1, 0.1, 1]);
    core.runUntil(tr.sampleAtBeat(4.2));
    core.intent(Intent.captureBars, -1, [1, 0]);
    core.runUntil(tr.sampleAtBeat(5));
    core.intent(Intent.panic, -1);
    core.runUntil(core.simTime + 1);
    expect(core.ghosts.count).toBe(1);
    expect(core.ghosts.get(1)!.muted).toBe(true);
  });

  it('a busy 8-bar Ghost at the recogniser\'s full rate fits a Cartridge several times over', () => {
    const { core } = newCore();
    const tr = core.transport;
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.1);
    // 8 bars at 120 bpm: two fingers drawing Streams at 120 Hz without a pause, and a tap on every eighth note.
    const start = tr.sampleAtBeat(4);
    const end = tr.sampleAtBeat(36);
    let raw = 0;
    let stroke = 0;
    for (let t = start; t < end; t += SR / 120) {
      core.runUntil(t);
      const u = (t - start) / SR;
      for (const f of [0, 1]) {
        const h = 40 + f + 2 * Math.floor(u / 2);
        const x = Math.sin(u * 1.7 + f) * 0.6;
        const y = Math.cos(u * 2.3 + f) * 0.4;
        const fresh = h !== stroke + f;
        core.intent(fresh ? Intent.beginStream : Intent.extendStream, t, [x, y], 0, h);
        raw++;
      }
      stroke = 40 + 2 * Math.floor(u / 2);
      if (Math.floor(u * 4) !== Math.floor((u - 1 / 120) * 4)) {
        core.intent(Intent.createPulse, t, [Math.sin(u) * 0.5, Math.cos(u) * 0.3, 1]);
        raw++;
      }
    }
    core.runUntil(end + 1);
    core.intent(Intent.captureBars, -1, [8, 0]);
    core.runUntil(core.simTime + tr.samplesPerBar);
    const g = core.saveState().ghosts![0];
    const records = g.intents.length / GHOST_REC;
    const bytes = JSON.stringify(g).length;
    console.log(`busy Ghost: ${raw} Intents captured → ${records} records, ${bytes} B (${(bytes / records).toFixed(1)} B each); ${(raw * (bytes / records)) | 0} B unthinned at this precision`);
    expect(records).toBeLessThanOrEqual(GHOST.maxRecords);
    expect(bytes * 3).toBeLessThan(64 * 1024 - 8 * 1024); // room for the rest of the Cartridge
  }, 60_000);
});
