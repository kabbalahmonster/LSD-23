/**
 * Visitors (12): the director, the Saucer and the Surveyor, end to end on the real SimCore and
 * Governor. Deterministic with the seed; the 7-unit cap; the player outranks them; abducted
 * matter comes back (altered, then healed); nothing goes NaN.
 */
import { describe, it, expect } from 'vitest';
import { Intent, Evt, SH, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, OF, OE } from '../core/protocol';
import type { FlashWriter } from '../core/sim-contract';
import { Kind, Flag, Macro, LIMITS, Source } from '../core/types';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { L } from '../memory/tables';
import { Governor } from '../governor/governor';
import { VISITOR_UNIT_CAP } from '../governor/classify';
import { SimCore } from '../world/sim-core';
import type { Body } from '../world/body';
import { Saucer } from './saucer';
import { Surveyor, markerAngle, stepAt } from './surveyor';
import { euclid, rotate, aroundMarkers, popcount } from './euclid';
import { VState, VT, Visitor, bandOf } from './types';
import { SNAP_FIRST_SAUCER_DONE } from './director';

const SR = 48000;
const BAR = 2 * SR; // 120 bpm, 4/4

class RecFlash implements FlashWriter {
  ev: Array<{ type: number; time: number; id: number; a: number; b: number }> = [];
  flash(): void {}
  event(type: number, time: number, _x: number, _y: number, _s: number, id: number, a: number, b: number): void {
    if (type >= Evt.visitorArrive) this.ev.push({ type, time, id, a, b });
  }
}

function make(o: { seed?: number; strangeness?: number; playedS?: number; masses?: number; firstSaucerDone?: boolean } = {}) {
  // PARK on: these scenes place Masses to be abducted and returned, not to fall into each other.
  const wm = WorkingMemory.create([...ROM_INSTALLERS, (rom) => (rom[L.park] = 1)], false, 23);
  const flash = new RecFlash();
  const core = new SimCore({ sampleRate: SR, wm, firstVisit: false, seed: o.seed ?? 23, governor: (g) => new Governor(g), flash, w: 1.6, h: 1, playedS: o.playedS, firstSaucerDone: o.firstSaucerDone });
  core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  core.runUntil(SR * 0.1);
  core.intent(Intent.setMacro, -1, [Macro.Strangeness, o.strangeness ?? 0]);
  const n = o.masses ?? 0;
  for (let i = 0; i < n; i++) {
    const x = -0.6 + (1.2 * i) / Math.max(1, n - 1);
    core.intent(Intent.beginMass, -1, [x, 0.1 * ((i % 3) - 1), 0.06], 0, 10 + i);
    core.intent(Intent.releaseMass, -1, [x, 0.1 * ((i % 3) - 1), 0.06, 0, 0, 1], 0, 10 + i);
  }
  core.runUntil(core.simTime + SR * 0.2);
  return { core, wm, flash, gov: core.governor as unknown as { visitorUnits: number } };
}

function snap(core: SimCore): Float64Array {
  const f = new Float64Array(SNAP_SIZE);
  core.writeSnapshot(f);
  return f;
}

function bodies(core: SimCore, kind: number): Body[] {
  const out: Body[] = [];
  core.world.forEach((m) => {
    if (m.kind === kind) out.push(m as Body);
  });
  return out;
}

/** Run, calling `each` after every step. */
function run(core: SimCore, until: number, each?: () => void): void {
  while (core.simTime < until) {
    core.step();
    each?.();
  }
}

describe('Euclidean rhythms', () => {
  it('E(k, 16) has k onsets, evenly spread, starting on step 0', () => {
    for (let k = 3; k <= 7; k++) {
      const m = euclid(k);
      expect(popcount(m)).toBe(k);
      expect(m & 1).toBe(1);
    }
    expect(euclid(4)).toBe(0b0001000100010001);
    expect(rotate(1, 3)).toBe(8);
    expect(rotate(0x8000, 1)).toBe(1);
  });
  it('works around the markers the player placed', () => {
    const pinned = (1 << 3) | (1 << 9);
    const m = aroundMarkers(5, pinned, 0);
    expect(m & pinned).toBe(pinned);
    expect(popcount(m)).toBe(5);
    expect(aroundMarkers(2, pinned, 0)).toBe(pinned);
  });
  it('marker angles and steps round-trip', () => {
    for (let s = 0; s < 16; s++) {
      const a = markerAngle(s);
      expect(stepAt(0, 0, Math.cos(a), Math.sin(a))).toBe(s);
    }
  });
});

describe('Strangeness bands (12)', () => {
  it('matches the table', () => {
    expect(bandOf(0.05)).toMatchObject({ maxVisitors: 0, arrival: 0 });
    expect(bandOf(0.2)).toMatchObject({ maxVisitors: 1, arrival: 0.1 });
    expect(bandOf(0.4)).toMatchObject({ maxVisitors: 3, arrival: 0.5 });
    expect(bandOf(0.7)).toMatchObject({ maxVisitors: 5, arrival: 0.8 });
    expect(bandOf(0.9)).toMatchObject({ maxVisitors: 7, arrival: 1 });
    expect(bandOf(NaN).maxVisitors).toBe(0);
  });
});

describe('Visitor director', () => {
  it('Alone: nobody comes', () => {
    const { core, flash } = make({ strangeness: 0 });
    run(core, core.simTime + 40 * BAR);
    expect(core.visitors.count).toBe(0);
    expect(flash.ev.filter((e) => e.type === Evt.visitorArrive).length).toBe(0);
  });

  it('Invaded: arrivals respect the 7-unit cap and the maximum, and nothing is NaN', () => {
    const { core, gov, flash } = make({ strangeness: 1, masses: 6 });
    let maxUnits = 0;
    let maxCount = 0;
    let maxGov = 0;
    let steps = 0;
    run(core, core.simTime + 48 * BAR, () => {
      maxUnits = Math.max(maxUnits, core.visitors.unitsInUse());
      maxCount = Math.max(maxCount, core.visitors.count);
      maxGov = Math.max(maxGov, gov.visitorUnits);
      if (++steps % 30 === 0) {
        const f = snap(core);
        for (let i = 0; i < SNAP_HEADER + f[SH.objectCount] * OBJ_STRIDE; i++) if (Number.isNaN(f[i])) throw new Error(`NaN at ${i}`);
        for (const v of core.visitors.visitors) {
          expect(Number.isFinite(v.body.x) && Number.isFinite(v.body.y) && Number.isFinite(v.body.mood)).toBe(true);
        }
      }
    });
    const arrivals = flash.ev.filter((e) => e.type === Evt.visitorArrive);
    expect(arrivals.length).toBeGreaterThan(3);
    expect(maxUnits).toBeLessThanOrEqual(VISITOR_UNIT_CAP);
    expect(maxGov).toBeLessThanOrEqual(VISITOR_UNIT_CAP);
    expect(maxCount).toBeLessThanOrEqual(LIMITS.visitors);
    expect(flash.ev.some((e) => e.type === Evt.visitorLeave)).toBe(true);
    // The Saucers got busy, and every abductee is back (or still carried by someone present).
    for (const m of bodies(core, Kind.Mass)) if (!core.visitors.abducted().includes(m.id)) expect(m.abductedBy).toBe(-1);
    expect(bodies(core, Kind.Mass).length).toBe(6);
  }, 120_000);

  it('is deterministic with the seed', () => {
    const trace = (seed: number) => {
      const { core, flash } = make({ seed, strangeness: 1, masses: 4 });
      let h = 0;
      run(core, core.simTime + 24 * BAR, () => {
        for (const v of core.visitors.visitors) h = (Math.imul(h, 31) + Math.round(v.body.x * 1e5) + Math.round(v.body.y * 1e5) + v.body.vstate) | 0;
      });
      return { h, ev: flash.ev.map((e) => `${e.type}:${Math.round(e.time)}:${e.a}`).join(',') };
    };
    const a = trace(23);
    const b = trace(23);
    const c = trace(24);
    expect(a.ev.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
    expect(c.h).not.toBe(a.h);
  }, 120_000);

  it('first visit: one Saucer passes through after 5 minutes of play, whatever the setting, once', () => {
    const { core, flash } = make({ strangeness: 0, playedS: VT.firstVisitS - 1, masses: 3 });
    run(core, core.simTime + 2 * SR);
    expect(core.visitors.firstSaucerDone).toBe(true);
    expect(snap(core)[SNAP_FIRST_SAUCER_DONE]).toBe(1);
    const s = core.visitors.visitors[0] as Saucer;
    expect(s).toBeInstanceOf(Saucer);
    expect(s.passThrough).toBe(true);
    run(core, core.simTime + 24 * BAR);
    expect(flash.ev.filter((e) => e.type === Evt.visitorArrive).length).toBe(1);
    expect(flash.ev.some((e) => e.type === Evt.abduct)).toBe(false);
    expect(core.visitors.count).toBe(0);
  });

  it('per-type enable flags: a disabled type leaves and never comes', () => {
    const { core } = make({ strangeness: 1 });
    core.visitors.spawn(Visitor.Saucer, core.simTime);
    // The whole cast is built now: keep every type out.
    for (let t = 0; t < 9; t++) core.intent(Intent.setVisitorEnabled, -1, [t, 0]);
    run(core, core.simTime + 24 * BAR);
    expect(core.visitors.count).toBe(0);
    expect(snap(core)[SH.visitorEnabledMask] & 0x1ff).toBe(0);
  });

  it('Visitors are snapshot objects of kind Visitor, with their type, mood and state', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Surveyor, core.simTime)!;
    run(core, core.simTime + SR);
    const f = snap(core);
    let found = -1;
    for (let i = 0; i < f[SH.objectCount]; i++) if (f[SNAP_HEADER + i * OBJ_STRIDE + OF.id] === v.body.id) found = SNAP_HEADER + i * OBJ_STRIDE;
    expect(found).toBeGreaterThan(0);
    expect(f[found + OF.kind]).toBe(Kind.Visitor);
    expect(f[found + OF.owner]).toBeGreaterThanOrEqual(Source.VisitorBase);
    expect(f[found + OE.visitor.type]).toBe(Visitor.Surveyor);
    expect(f[found + OE.visitor.mood]).toBeGreaterThan(0);
    expect(f[SH.visitorCount]).toBe(1);
  });
});

describe('The Saucer', () => {
  function abductionScene() {
    const ctx = make({ strangeness: 0, masses: 1 });
    const mass = bodies(ctx.core, Kind.Mass)[0];
    const s = ctx.core.visitors.spawn(Visitor.Saucer, ctx.core.simTime) as Saucer;
    s.stayBars = 64;
    s.preferTarget = mass.id;
    const until = ctx.core.simTime + 40 * BAR;
    while (ctx.core.simTime < until && s.abductee < 0) {
      ctx.core.step();
      if (s.abductee < 0 && s.preferTarget < 0 && s.state !== VState.Scanning) s.preferTarget = mass.id;
    }
    return { ...ctx, mass, s };
  }

  it('scans for a bar, abducts, holds 1–4 bars, returns it elsewhere altered, and the patch heals', () => {
    const { core, flash, mass, s } = abductionScene();
    expect(s.abductee).toBe(mass.id);
    const taken = flash.ev.find((e) => e.type === Evt.abduct)!;
    expect(taken.a).toBe(mass.id);
    expect(mass.flags & Flag.Held).toBeTruthy();
    const from = { x: mass.x, y: mass.y, r: mass.radius, prev: mass.patchOverride };
    // The beam scanned for one bar first.
    expect(s.body.vtarget).toBe(mass.id);
    // Up to its first return: the Saucer is free to take the same Mass again after that.
    const giveUp = core.simTime + 8 * BAR;
    while (core.simTime < giveUp && !flash.ev.some((e) => e.type === Evt.returned)) {
      if (s.abductee >= 0) expect(Math.abs(mass.x - s.body.x)).toBeLessThan(1e-9); // carried
      core.step();
    }
    const back = flash.ev.find((e) => e.type === Evt.returned)!;
    expect(back).toBeTruthy();
    expect(back.time - taken.time).toBeGreaterThanOrEqual(BAR * 0.99);
    expect(back.time - taken.time).toBeLessThanOrEqual(6 * BAR);
    // Restored: same matter, free of the Saucer, put down somewhere else.
    expect(core.world.get(mass.id)).toBe(mass);
    expect(mass.gone).toBe(false);
    expect(mass.radius).toBe(from.r);
    expect(mass.flags & Flag.Held).toBe(0);
    expect(mass.abductedBy).toBe(-1);
    expect(back.b).toBe(0);
    run(core, core.simTime + SR * 0.1);
    expect(mass.patchOverride).not.toBe(from.prev);
    expect(mass.patchOverride).toBeGreaterThanOrEqual(0);
    s.leave(); // (so it can't take the same Mass again) — the heal still happens after it has gone
    run(core, core.simTime + (VT.healBars + 1) * BAR);
    expect(core.visitors.count).toBe(0);
    expect(mass.patchOverride).toBe(from.prev);
  }, 60_000);

  it('the player can grab the abductee back (unaltered), and a fling sends the Saucer away', () => {
    const { core, flash, mass, s } = abductionScene();
    expect(s.abductee).toBe(mass.id);
    core.intent(Intent.moveObject, -1, [mass.id, 0.2, -0.2, 0], Source.Player, 77);
    core.step();
    expect(s.abductee).toBe(-1);
    expect(core.visitors.abducted()).toEqual([]);
    core.intent(Intent.releaseObject, -1, [mass.id, 0.2, -0.2, 0, 0, 1], Source.Player, 77);
    run(core, core.simTime + SR * 0.2);
    expect(mass.flags & Flag.Held).toBe(0);
    expect(mass.patchOverride).toBe(-1);
    expect(flash.ev.some((e) => e.type === Evt.returned && e.b === 1)).toBe(true);
    // Fling it off-screen.
    core.intent(Intent.deleteObject, -1, [s.body.id, 3, 0], Source.Player, 78);
    run(core, core.simTime + 2 * SR);
    expect(core.visitors.count).toBe(0);
    expect(flash.ev.some((e) => e.type === Evt.visitorLeave)).toBe(true);
    expect(core.world.get(mass.id)).toBe(mass);
  }, 60_000);

  it('flung while carrying: the abductee is put down, nothing lost', () => {
    const { core, mass, s } = abductionScene();
    core.intent(Intent.deleteObject, -1, [s.body.id, 0, 3], Source.Player, 79);
    run(core, core.simTime + 2 * SR);
    expect(core.visitors.count).toBe(0);
    expect(core.world.get(mass.id)).toBe(mass);
    expect(mass.abductedBy).toBe(-1);
    expect(mass.flags & Flag.Held).toBe(0);
    expect(Math.abs(mass.x) <= 0.8 && Math.abs(mass.y) <= 0.5).toBe(true);
  });

  it('touch startles it; drag moves it against its protests; trapped in a Void it is swallowed', () => {
    const { core } = make();
    const s = core.visitors.spawn(Visitor.Saucer, core.simTime) as Saucer;
    s.stayBars = 64;
    run(core, core.simTime + 2 * BAR);
    core.intent(Intent.contact, -1, [s.body.x + 0.01, s.body.y, 1, 3]);
    core.step();
    expect(s.state).toBe(VState.Startled);
    run(core, core.simTime + SR);
    const mood = s.mood;
    core.intent(Intent.beginVoid, -1, [0.5, 0.2, 0.1], 0, 90);
    core.intent(Intent.endVoid, -1, [0.5, 0.2, 0.1], 0, 90);
    run(core, core.simTime + SR * 0.1);
    for (let i = 0; i <= 10 && core.visitors.count; i++) {
      const x = s.body.x + (0.5 - s.body.x) * (i / 10);
      const y = s.body.y + (0.2 - s.body.y) * (i / 10);
      core.intent(Intent.moveObject, -1, [s.body.id, x, y, 0], 0, 91);
      core.step();
      if (core.visitors.count) {
        expect(s.state).toBe(VState.Dragged);
        expect(Math.hypot(s.body.x - x, s.body.y - y)).toBeLessThan(0.02);
      }
    }
    expect(mood).toBeGreaterThan(s.mood - 1e-9);
    run(core, core.simTime + SR * 0.2);
    expect(core.visitors.count).toBe(0);
    expect(core.world.get(s.body.id)).toBeUndefined();
  });

  it('thrown matter feeds it', () => {
    const { core } = make();
    const s = core.visitors.spawn(Visitor.Saucer, core.simTime) as Saucer;
    s.stayBars = 64;
    run(core, core.simTime + 2 * BAR);
    const m0 = s.mood;
    const stay0 = s.stayBars;
    const x = s.body.x;
    const y = s.body.y;
    core.intent(Intent.beginMass, -1, [x, y, 0.03], 0, 95);
    core.intent(Intent.releaseMass, -1, [x, y, 0.03, 1.5, 0, 1], 0, 95);
    run(core, core.simTime + SR * 0.1);
    expect(s.stayBars).toBe(stay0 + VT.feedStayBars);
    expect(s.mood).toBeGreaterThanOrEqual(Math.min(1, m0));
  });
});

describe('The Surveyor', () => {
  it('plants a temporary Pulsar firing E(k, 16), chooses again every 4 bars, and removes it when it leaves', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    v.stayBars = 12;
    run(core, core.simTime + 2 * BAR);
    const p = core.world.get(v.pulsar)!;
    expect(p.kind).toBe(Kind.Pulsar);
    expect(p.flags & Flag.Temporary).toBeTruthy();
    expect(p.owner).toBe(v.source);
    expect(popcount(p.stepMask)).toBeGreaterThanOrEqual(VT.kMin);
    expect(popcount(p.stepMask)).toBeLessThanOrEqual(VT.kMax);
    expect(core.world.anchorId()).not.toBe(p.id);
    const masks = new Set<number>();
    run(core, core.simTime + 10 * BAR, () => {
      if (!p.gone) masks.add(p.stepMask);
    });
    expect(masks.size).toBeGreaterThanOrEqual(2);
    run(core, core.simTime + 6 * BAR);
    expect(core.visitors.count).toBe(0);
    expect(p.gone).toBe(true);
  });

  it('drop it on its marker ring: that marker stays and the rhythm works around it', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    v.stayBars = 32;
    run(core, core.simTime + 2 * BAR);
    const p = core.world.get(v.pulsar)!;
    // Find a step that's currently a rest and place a marker there.
    let step = 0;
    while ((p.stepMask >> step) & 1) step++;
    const a = markerAngle(step);
    const x = p.x + Math.cos(a) * VT.markerSu;
    const y = p.y + Math.sin(a) * VT.markerSu;
    core.intent(Intent.moveObject, -1, [v.body.id, x, y, 0], 0, 60);
    core.step();
    core.intent(Intent.releaseObject, -1, [v.body.id, x, y, 0, 0, 0], 0, 60);
    run(core, core.simTime + SR * 0.1);
    expect((p.stepMask >> step) & 1).toBe(1);
    expect(v.pinned).toBe(1 << step);
    // It keeps it through its next choices.
    run(core, core.simTime + 9 * BAR);
    expect((p.stepMask >> step) & 1).toBe(1);
  });

  it('the player outranks it: a ninth Pulsar evicts the temporary one, and a full World refuses it', () => {
    const { core } = make();
    for (let i = 0; i < LIMITS.pulsar - 1; i++) core.intent(Intent.createPulsar, -1, [-0.7 + i * 0.2, -0.4, 1]);
    run(core, core.simTime + SR * 0.1);
    const v = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    v.stayBars = 32;
    run(core, core.simTime + 2 * BAR);
    expect(v.pulsar).toBeGreaterThan(0);
    expect(bodies(core, Kind.Pulsar).length).toBe(LIMITS.pulsar);
    core.intent(Intent.createPulsar, -1, [0.7, 0.4, 1]);
    run(core, core.simTime + 2 * SR);
    const ps = bodies(core, Kind.Pulsar);
    expect(ps.length).toBe(LIMITS.pulsar);
    expect(ps.every((b) => !(b.flags & Flag.Temporary))).toBe(true);
    expect(core.visitors.count).toBe(0);
    // A second Surveyor finds no room: its Pulsar is refused (no player Pulsar is touched) and it leaves.
    const w = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    run(core, core.simTime + 3 * SR);
    expect(w.pulsar).toBe(-1);
    expect(core.visitors.count).toBe(0);
    expect(bodies(core, Kind.Pulsar).every((b) => b.owner === Source.Player)).toBe(true);
  });
});

describe('Session 3 finish: Surveyor markers, strikes on touch, altered bytes', () => {
  it('a tap on a Visitor is one startle and a direct strike through the Governor', () => {
    const { core } = make();
    const s = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    s.stayBars = 64;
    run(core, core.simTime + 2 * BAR);
    const seen: Array<{ type: number; b: number; id: number }> = [];
    const on = core.governor.onEvent.bind(core.governor);
    core.governor.onEvent = (e) => {
      if (e.type === Evt.strike) seen.push({ type: e.type, b: e.b, id: e.id });
      on(e);
    };
    const mood = s.mood;
    core.intent(Intent.contact, -1, [s.body.x, s.body.y, 1, 3]);
    core.step();
    core.intent(Intent.strikeObject, -1, [s.body.id, 0.85]);
    core.step();
    expect(seen.filter((e) => e.id === s.body.id && e.b === 1).length).toBe(1);
    expect(s.mood).toBeCloseTo(mood + 0.05, 5); // the contact and the strike are one startle
  });

  it("a player's ring strikes a Visitor; its own Pulsar's rings do not", () => {
    const { core } = make();
    const s = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    s.stayBars = 64;
    const owners: number[] = [];
    const on = core.governor.onEvent.bind(core.governor);
    core.governor.onEvent = (e) => {
      if (e.type === Evt.strike && e.id === s.body.id) owners.push(core.world.get(e.other)?.owner ?? -1);
      on(e);
    };
    run(core, core.simTime + 6 * BAR);
    expect(s.pulsar).toBeGreaterThanOrEqual(0);
    expect(owners.length).toBeGreaterThan(0); // the anchor's rings reach it
    expect(owners).not.toContain(s.source);
  });

  function abducted() {
    const ctx = make({ masses: 1 });
    const { core } = ctx;
    const mass = bodies(core, Kind.Mass)[0];
    const s = core.visitors.spawn(Visitor.Saucer, core.simTime) as Saucer;
    s.stayBars = 64;
    s.preferTarget = mass.id;
    const until = core.simTime + 64 * BAR;
    while (core.simTime < until && !mass.flags) core.step();
    while (core.simTime < until && !(mass.flags & Flag.Corrupted)) {
      if (s.preferTarget < 0 && s.abductee < 0 && s.state !== VState.Scanning) s.preferTarget = mass.id;
      core.step();
    }
    expect(mass.flags & Flag.Corrupted).toBeTruthy();
    return { ...ctx, mass, s };
  }

  it('the abductee returns with real altered bytes in Working Memory only, which outlast the healer and then heal', () => {
    const { core, wm, mass, s } = abducted();
    const clean = wm.cleanBytes(0, 0x10000);
    s.leave();
    run(core, core.simTime + 4 * BAR);
    expect(wm.countDamage()).toBeGreaterThan(0); // still altered: the healer alone would be done in under a second
    expect(wm.cleanBytes(0, 0x10000)).toEqual(clean); // rule 9
    expect(mass.patchOverride).toBeGreaterThanOrEqual(0);
    run(core, core.simTime + (VT.healBars - 3) * BAR);
    expect(wm.countDamage()).toBe(0);
    expect(wm.pins.size).toBe(0);
    expect(mass.patchOverride).toBe(-1);
    expect(mass.flags & Flag.Corrupted).toBe(0);
    expect(wm.cleanBytes(0, 0x10000)).toEqual(clean);
  });

  it('Reseat ends the alteration at once, and a Cartridge saved during it is clean', () => {
    const { core, wm, mass } = abducted();
    core.step(); // the slot change is an Intent, applied on the next step
    const saved = core.toCartridgeMatter().matter.find((m) => m.kind === Kind.Mass)!;
    expect(mass.patchOverride).toBeGreaterThanOrEqual(0);
    expect(saved.patch).toBe(-1); // the slot it heals back to, not the altered one
    expect(saved.flags & Flag.Corrupted).toBe(0);
    wm.reseat();
    core.step();
    core.step();
    expect(mass.patchOverride).toBe(-1);
    expect(mass.flags & Flag.Corrupted).toBe(0);
  });

  it('turned down to Alone: Visitors leave and any alteration ends', () => {
    const { core, wm, mass, s } = abducted();
    core.intent(Intent.setMacro, -1, [Macro.Strangeness, 0.4]);
    core.step();
    core.intent(Intent.setMacro, -1, [Macro.Strangeness, 0]);
    run(core, core.simTime + BAR);
    expect(s.leaving).toBe(true);
    expect(wm.countDamage()).toBe(0);
    expect(mass.patchOverride).toBe(-1);
  });

  it('the marker radius the chips draw at is the Surveyor\'s', () => {
    expect(VT.markerSu).toBe(0.085); // duplicated in nebula/scene.ts and glyph/raster.ts (`case Kind.Visitor`)
    expect(markerAngle(0)).toBeCloseTo(Math.PI / 2);
    expect(markerAngle(4)).toBeCloseTo(0);
  });
});

describe('Inspector controls (12: pin, dismiss, change seed)', () => {
  function withVisitor() {
    const m = make({ strangeness: 0.5, playedS: 600, masses: 3, firstSaucerDone: true });
    for (let i = 0; i < 400 && bodies(m.core, Kind.Visitor).length === 0; i++) m.core.runUntil(m.core.simTime + SR * 0.5);
    const v = bodies(m.core, Kind.Visitor)[0];
    expect(v).toBeDefined();
    return { ...m, v };
  }

  it('a pinned Visitor stays past its time and shows it; unpinned, it leaves', () => {
    const { core, v } = withVisitor();
    core.intent(Intent.visitorControl, -1, [v.id, 0]);
    core.runUntil(core.simTime + SR * 0.05);
    expect(v.flags & Flag.Immortal).toBeTruthy();
    const here = () => bodies(core, Kind.Visitor).some((b) => b.id === v.id);
    for (let i = 0; i < 240; i++) core.runUntil(core.simTime + SR * 0.5);
    expect(here()).toBe(true); // 2 minutes is longer than any built Visitor's stay
    core.intent(Intent.visitorControl, -1, [v.id, 0]);
    for (let i = 0; i < 240 && here(); i++) core.runUntil(core.simTime + SR * 0.5);
    expect(here()).toBe(false);
  });

  it('the first-visit Saucer is only passing through: it can\'t be pinned, shows no pin, and goes at Strangeness Alone', () => {
    const { core } = make({ strangeness: 0 });
    const director = (core as unknown as { visitors: { spawn(t: number, at: number, through: boolean): Saucer } }).visitors;
    const s = director.spawn(Visitor.Saucer, core.simTime, true);
    core.intent(Intent.visitorControl, -1, [s.body.id, 0]);
    core.runUntil(core.simTime + SR * 0.05);
    expect(s.stays).toBe(false);
    expect(s.body.flags & Flag.Immortal).toBe(0);
    for (let i = 0; i < 480 && bodies(core, Kind.Visitor).length; i++) core.runUntil(core.simTime + SR * 0.5);
    expect(bodies(core, Kind.Visitor).length).toBe(0);
  });

  it('a new seed changes what comes next, and an unknown id does nothing', () => {
    const { core, v } = withVisitor();
    const director = (core as unknown as { visitors: { visitors: { body: Body; rng: { next(): number } }[] } }).visitors;
    const live = director.visitors.find((x) => x.body.id === v.id)!;
    const copy = Object.assign(Object.create(Object.getPrototypeOf(live.rng)), live.rng) as { next(): number };
    core.intent(Intent.visitorControl, -1, [v.id, 1]);
    core.intent(Intent.visitorControl, -1, [999999, 1]);
    core.runUntil(core.simTime + SR * 0.02);
    expect(live.rng.next()).not.toBe(copy.next());
  });
});

describe('Session 6: drag the Surveyor\'s markers (12 "Drag its markers; it\'ll work around them")', () => {
  const at = (p: Body, step: number, r: number = VT.markerSu): [number, number] => {
    const a = markerAngle(step);
    return [p.x + Math.cos(a) * r, p.y + Math.sin(a) * r];
  };
  const grab = (core: SimCore, v: Surveyor, step: number): void => void core.intent(Intent.visitorControl, -1, [v.body.id, 2, step], 0, 70);
  const drop = (core: SimCore, v: Surveyor, step: number, x: number, y: number): void => void core.intent(Intent.visitorControl, -1, [v.body.id, 3, step, x, y], 0, 70);
  const setup = () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    v.stayBars = 32;
    run(core, core.simTime + 2 * BAR);
    const p = core.world.get(v.pulsar)!;
    return { core, v, p };
  };
  const visitorRec = (core: SimCore, id: number): number => {
    const f = snap(core);
    for (let i = 0; i < (f[SH.objectCount] | 0); i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (f[o + OF.id] === id) return f[o + OF.e5];
    }
    return NaN;
  };

  it('picking a marker up shows it held in the snapshot (e5 bits 16+), and a cancel puts it back unchanged', () => {
    const { core, v, p } = setup();
    let step = 0;
    while (!((p.stepMask >> step) & 1)) step++;
    const mask0 = p.stepMask;
    grab(core, v, step);
    core.step();
    expect(v.held).toBe(step);
    expect((visitorRec(core, v.body.id) | 0) >> 16).toBe(step + 1);
    expect(visitorRec(core, v.body.id) & 0xffff).toBe(0);
    core.intent(Intent.visitorControl, -1, [v.body.id, 4, step], 0, 70);
    core.step();
    expect(v.held).toBe(-1);
    expect(visitorRec(core, v.body.id)).toBe(0);
    expect(p.stepMask).toBe(mask0);
    // A rest has no marker to grab.
    let rest = 0;
    while ((p.stepMask >> rest) & 1) rest++;
    grab(core, v, rest);
    core.step();
    expect(v.held).toBe(-1);
  });

  it('an onset dragged to another step on the ring moves there, stays placed, and the rhythm works around it', () => {
    const { core, v, p } = setup();
    let from = 0;
    while (!((p.stepMask >> from) & 1)) from++;
    let to = (from + 1) % 16;
    while ((p.stepMask >> to) & 1) to = (to + 1) % 16;
    grab(core, v, from);
    core.step();
    // Dropped a little off the ring's radius and angle still snaps to the nearest step on it.
    const [x, y] = at(p, to + 0.3, VT.markerSu + 0.03);
    drop(core, v, from, x, y);
    run(core, core.simTime + SR * 0.1);
    expect(v.pinned).toBe(1 << to);
    expect((p.stepMask >> to) & 1).toBe(1);
    expect(v.held).toBe(-1);
    run(core, core.simTime + 9 * BAR);
    expect((p.stepMask >> to) & 1).toBe(1);
  });

  it('a placed marker dragged along the ring moves its pin; dragged off the ring it is removed, and that step kept clear', () => {
    const { core, v, p } = setup();
    let rest = 0;
    while ((p.stepMask >> rest) & 1) rest++;
    // A tap (grab and drop in place) on an onset places it.
    let onset = 0;
    while (!((p.stepMask >> onset) & 1)) onset++;
    grab(core, v, onset);
    drop(core, v, onset, ...at(p, onset));
    run(core, core.simTime + SR * 0.05);
    expect(v.pinned).toBe(1 << onset);
    // Move it to the rest.
    grab(core, v, onset);
    drop(core, v, onset, ...at(p, rest));
    run(core, core.simTime + SR * 0.05);
    expect(v.pinned).toBe(1 << rest);
    expect((p.stepMask >> rest) & 1).toBe(1);
    // Off the ring (well outside it): gone.
    grab(core, v, rest);
    drop(core, v, rest, ...at(p, rest, VT.markerSu * 3));
    run(core, core.simTime + SR * 0.05);
    expect(v.pinned).toBe(0);
    expect(v.removed & (1 << rest)).toBeTruthy();
    expect((p.stepMask >> rest) & 1).toBe(0);
    expect(popcount(p.stepMask)).toBeGreaterThanOrEqual(VT.kMin);
    // Into the middle counts as off the ring too.
    let o2 = 0;
    while (!((p.stepMask >> o2) & 1)) o2++;
    grab(core, v, o2);
    drop(core, v, o2, p.x, p.y);
    run(core, core.simTime + SR * 0.05);
    expect((p.stepMask >> o2) & 1).toBe(0);
  });

  it('dropping the Surveyor itself on its ring past kMax markers no longer wipes them all', () => {
    const { core, v, p } = setup();
    v.pinned = 0b0101_0101_0101_0100; // kMax (7) placed markers
    expect(popcount(v.pinned)).toBe(VT.kMax);
    const pinned = v.pinned;
    let rest = 0;
    while ((pinned >> rest) & 1) rest++;
    const [x, y] = at(p, rest);
    core.intent(Intent.moveObject, -1, [v.body.id, x, y, 0], 0, 60);
    core.step();
    core.intent(Intent.releaseObject, -1, [v.body.id, x, y, 0, 0, 0], 0, 60);
    run(core, core.simTime + SR * 0.1);
    expect(v.pinned).toBe(pinned);
  });

  it('only the player moves markers: a Visitor source is ignored', () => {
    const { core, v, p } = setup();
    let onset = 0;
    while (!((p.stepMask >> onset) & 1)) onset++;
    core.intent(Intent.visitorControl, -1, [v.body.id, 2, onset], Source.VisitorBase + 5, 70);
    core.step();
    expect(v.held).toBe(-1);
  });
});

function firstOnset(mask: number): number {
  let s = 0;
  while (s < 16 && !((mask >> s) & 1)) s++;
  return s;
}
