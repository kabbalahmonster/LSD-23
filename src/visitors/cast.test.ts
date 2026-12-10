/**
 * Session 5: the rest of the cast (12) and Attract Mode, end to end on the real SimCore and
 * Governor: the Swarm, the Mimic, the Gardener, the Hive, the Oracle, the Parasite and Fnord.
 * Their sound goes through the Governor (strike requests on their own claims), they act through
 * Intents, Corruption only reaches Working Memory and heals, everything is seeded.
 */
import { describe, it, expect } from 'vitest';
import { Intent, Evt, SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE } from '../core/protocol';
import type { FlashWriter, RequestWriter } from '../core/sim-contract';
import { Kind, Flag, Macro, Law, Source, Tier, SoundChipId } from '../core/types';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { Governor } from '../governor/governor';
import { G, readStep } from '../governor/tables';
import { drainedTier, drainGain } from '../governor/visitors';
import { VISITOR_UNIT_CAP } from '../governor/classify';
import { SimCore } from '../world/sim-core';
import type { Body } from '../world/body';
import { Swarm } from './swarm';
import { Mimic, MarkovChain, stateOf, degOf, lenOf } from './mimic';
import { Gardener, GRAMMARS, expand, turtle } from './gardener';
import { Hive, rule110, packCells, unpackCells } from './hive';
import { Oracle, Reading } from './oracle';
import { Parasite } from './parasite';
import { markerAngle } from './surveyor';
import { VState, VT, Visitor, ATTRACT_MASK } from './types';
import { SNAP_ATTRACT, SNAP_ORACLE_UNDO } from './director';
import { hiveLive, hiveCellPos } from '../chips/video/shared';

const SR = 48000;
const BAR = 2 * SR; // 120 bpm, 4/4
const STEP16 = BAR / 16;

class RecFlash implements FlashWriter {
  ev: Array<{ type: number; time: number; id: number; a: number; b: number }> = [];
  flash(): void {}
  event(type: number, time: number, _x: number, _y: number, _s: number, id: number, a: number, b: number): void {
    if (type >= Evt.visitorArrive) this.ev.push({ type, time, id, a, b });
  }
}

/** Records the Governor's strikes and claims (what the chip would play). */
class RecRequests implements RequestWriter {
  strikes: Array<{ time: number; id: number; role: number; hz: number; s: number }> = [];
  claims: Array<{ time: number; id: number; tier: number }> = [];
  claim(time: number, id: number, tier: Tier): void {
    this.claims.push({ time, id, tier });
  }
  strike(time: number, id: number, role: number, hz: number, s: number): void {
    this.strikes.push({ time, id, role, hz, s });
  }
  sustain(): void {}
  couple(): void {}
  release(): void {}
  setLevel(): void {}
  system(): void {}
}

function make(o: { seed?: number; strangeness?: number; masses?: number } = {}) {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false, 23);
  const flash = new RecFlash();
  const req = new RecRequests();
  const core = new SimCore({ sampleRate: SR, wm, firstVisit: false, seed: o.seed ?? 23, governor: (g) => new Governor(g), flash, requests: req, w: 1.6, h: 1 });
  core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  core.intent(Intent.contact, 0, [0, 0, 0, 0]);
  core.runUntil(SR * 0.1);
  core.intent(Intent.setMacro, -1, [Macro.Strangeness, o.strangeness ?? 0.4]);
  const n = o.masses ?? 0;
  for (let i = 0; i < n; i++) {
    const x = -0.6 + (1.2 * i) / Math.max(1, n - 1);
    core.intent(Intent.beginMass, -1, [x, 0.1 * ((i % 3) - 1), 0.06], 0, 10 + i);
    core.intent(Intent.releaseMass, -1, [x, 0.1 * ((i % 3) - 1), 0.06, 0, 0, 1], 0, 10 + i);
  }
  core.runUntil(core.simTime + SR * 0.2);
  return { core, wm, flash, req };
}

function bodies(core: SimCore, kind: number): Body[] {
  const out: Body[] = [];
  core.world.forEach((m) => {
    if (m.kind === kind) out.push(m as Body);
  });
  return out;
}

/** Run, calling `each` after every step with that step's World events. */
function run(core: SimCore, until: number, each?: (ev: { type: number; id: number; x: number; y: number; time: number; b: number }[]) => void): void {
  const buf: { type: number; id: number; x: number; y: number; time: number; b: number }[] = [];
  while (core.simTime < until) {
    core.step();
    if (each) {
      buf.length = 0;
      const ev = core.world.events;
      for (let i = 0; i < ev.count; i++) {
        const e = ev.at(i);
        buf.push({ type: e.type, id: e.id, x: e.x, y: e.y, time: e.time, b: e.b });
      }
      each(buf);
    }
  }
}

function finiteSnapshot(core: SimCore): void {
  const f = new Float64Array(SNAP_SIZE);
  core.writeSnapshot(f);
  for (let i = 0; i < SNAP_HEADER + f[SH.objectCount] * OBJ_STRIDE; i++) if (!Number.isFinite(f[i])) throw new Error(`non-finite at ${i}`);
}

// ───────────────────────── Minds, alone ─────────────────────────

describe('the minds, as pure functions', () => {
  it('Rule 110 on a circular ring of 16', () => {
    // A single live cell grows to the left (toward step − 1 here: the cell and its left neighbour live).
    expect(rule110(1 << 8)).toBe((1 << 8) | (1 << 7));
    expect(rule110(0)).toBe(0);
    expect(rule110(0xffff)).toBe(0); // 111 → 0
    for (let c = 0; c < 200; c++) expect(rule110((c * 2654435761) & 0xffff) & ~0xffff).toBe(0);
  });
  it('three rings pack into one exact snapshot number, and the chips read it the same way', () => {
    const c = [0xbeef, 0x1234, 0xffff];
    expect(unpackCells(packCells(c))).toEqual(c);
    for (let r = 0; r < 3; r++) for (let st = 0; st < 16; st++) expect(hiveLive(packCells(c), r, st)).toBe(((c[r] >> st) & 1) === 1);
    const p = { x: 0, y: 0 };
    hiveCellPos(0, 0, 0.125, 0, 0, p);
    expect(p.y).toBeCloseTo(0.125, 9);
    expect(unpackCells(NaN)).toEqual([0, 0, 0]);
  });
  it('the Markov chain follows its weights, and falls back to any state it knows', () => {
    const ch = new MarkovChain();
    expect(ch.next(1, 0.5)).toBe(-1);
    ch.add(1, 2, 3);
    ch.add(1, 3, 1);
    ch.add(2, 1, 1);
    expect(ch.next(1, 0.1)).toBe(2);
    expect(ch.next(1, 0.9)).toBe(3);
    expect([1, 2]).toContain(ch.next(99, 0.5));
    const s = stateOf(-3, 4);
    expect(degOf(s)).toBe(-3);
    expect(lenOf(s)).toBe(4);
  });
  it('the L-system grows parents before children', () => {
    for (const g of GRAMMARS) {
      const str = expand(g, 4);
      expect(str.length).toBeGreaterThan(10);
      let k = 0;
      const segs = turtle(str, 0, 0, Math.PI / 2, 0.1, 0.45, 0.1, () => (k++ % 7) / 7, 12);
      expect(segs.length).toBeGreaterThanOrEqual(8);
      expect(segs[0].parent).toBe(-1);
      segs.forEach((s, i) => {
        expect(s.parent).toBeLessThan(i);
        if (s.parent >= 0) {
          expect(s.x1).toBeCloseTo(segs[s.parent].x2, 9);
          expect(s.y1).toBeCloseTo(segs[s.parent].y2, 9);
        }
      });
    }
  });
  it('a drained host is re-claimed a tier down, never below Thin, and sounds quieter', () => {
    expect(drainedTier(SoundChipId.Halcyon, Tier.Full, 0)).toBe(Tier.Full);
    expect(drainedTier(SoundChipId.Halcyon, Tier.Full, 1)).toBe(Tier.Medium); // 4 → ≤ 3 units
    expect(drainedTier(SoundChipId.Halcyon, Tier.Full, 3)).toBe(Tier.Thin);
    expect(drainedTier(SoundChipId.Halcyon, Tier.Medium, 4)).toBe(Tier.Thin);
    expect(drainedTier(SoundChipId.Halcyon, Tier.Thin, 4)).toBe(Tier.Thin);
    expect(drainGain({ drained: 2 } as never)).toBeCloseTo(0.7, 6);
    expect(drainGain({ drained: 0 } as never)).toBe(1);
  });
});

// ───────────────────────── The Swarm ─────────────────────────

describe('The Swarm', () => {
  it('flocks 23–64 boids with up to 8 audible Sparks of its own, and its hat cloud plays through the Governor', () => {
    const { core, req } = make();
    const v = core.visitors.spawn(Visitor.Swarm, core.simTime) as Swarm;
    v.body.flags |= Flag.Immortal; // pinned: stays for the whole test
    expect(v.n).toBeGreaterThanOrEqual(VT.flockMin);
    expect(v.n).toBeLessThanOrEqual(VT.flockMax);
    let maxAudible = 0;
    run(core, core.simTime + 6 * BAR, () => {
      maxAudible = Math.max(maxAudible, v.audible);
    });
    expect(maxAudible).toBeGreaterThan(0);
    expect(maxAudible).toBeLessThanOrEqual(VT.audibleMax);
    const sparks = bodies(core, Kind.Spark).filter((s) => s.owner === v.source);
    expect(sparks.length).toBeGreaterThan(0);
    for (const s of sparks) expect(s.flags & Flag.Temporary).toBeTruthy();
    expect(req.strikes.filter((s) => s.id === v.body.id).length).toBeGreaterThan(3);
    expect(v.state).toBe(VState.Flocking);
    finiteSnapshot(core);
  });

  it('follows a finger, and a flock lured across a String plucks it', () => {
    const { core } = make({ strangeness: 0.4 });
    const v = core.visitors.spawn(Visitor.Swarm, core.simTime) as Swarm;
    run(core, core.simTime + 2 * BAR);
    core.intent(Intent.createString, -1, [-0.5, 0, 0.5, 0], 0, 3);
    run(core, core.simTime + SR * 0.1);
    const str = bodies(core, Kind.String).find((s) => s.owner === 0)!;
    expect(str).toBeTruthy();
    // Finger down above, then below the String, a few times.
    let plucks = 0;
    for (let k = 0; k < 6; k++) {
      const y = k % 2 === 0 ? 0.3 : -0.3;
      core.intent(Intent.contact, -1, [0, y, 1, 1]);
      run(core, core.simTime + SR * 1.2, (ev) => {
        for (const e of ev) if (e.type === Evt.strike && e.id === str.id) plucks++;
      });
    }
    const f = core.visitors.finger();
    expect(f.down).toBe(true);
    expect(Math.hypot(v.body.x - f.x, v.body.y - f.y)).toBeLessThan(0.2);
    expect(plucks).toBeGreaterThan(0);
  });

  it('feeding grows the flock (to 64 at most)', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Swarm, core.simTime) as Swarm;
    run(core, core.simTime + BAR);
    const n0 = v.n;
    for (let i = 0; i < 12; i++) v.feed(core.simTime + i * SR);
    expect(v.n).toBeGreaterThan(n0);
    expect(v.n).toBeLessThanOrEqual(VT.flockMax);
  });
});

// ───────────────────────── The Mimic ─────────────────────────

describe('The Mimic', { timeout: 30_000 }, () => {
  it('answers after a bar of silence, in the player\'s degrees, through its own lead claim; it gets more wrong each time', () => {
    const { core, req } = make();
    const v = core.visitors.spawn(Visitor.Mimic, core.simTime) as Mimic;
    v.body.flags |= Flag.Immortal; // pinned: stays for the whole test
    run(core, core.simTime + 2 * BAR);
    const degs = [0, 2, 1, 3];
    const playPhrase = (): void => {
      const t0 = Math.ceil(core.simTime / BAR) * BAR + BAR;
      degs.forEach((d, i) => core.intent(Intent.createPulse, t0 + i * 2 * STEP16, [-0.3 + 0.1 * i, d * 0.1, 1]));
      run(core, t0 + 8 * STEP16);
    };
    playPhrase();
    expect(v.notes.length).toBe(4);
    expect(v.notes.map((n) => n.deg)).toEqual(degs);
    const before = req.strikes.filter((s) => s.id === v.body.id).length;
    const heights: number[] = [];
    run(core, core.simTime + 3 * BAR, (ev) => {
      for (const e of ev) if (e.type === Evt.strike && e.id === v.body.id) heights.push(Math.round(e.y / 0.1));
    });
    expect(v.replies).toBe(1);
    expect(heights.length).toBeGreaterThanOrEqual(2);
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(-2);
    for (const h of heights) expect(h).toBeLessThanOrEqual(5);
    expect(req.strikes.filter((s) => s.id === v.body.id).length).toBeGreaterThan(before);
    expect(v.errorRate).toBeCloseTo(VT.errorStart + VT.errorStep, 9);
    for (let r = 0; r < 8; r++) {
      playPhrase();
      run(core, core.simTime + 3 * BAR);
    }
    expect(v.replies).toBeGreaterThan(5);
    expect(v.errorRate).toBeLessThanOrEqual(VT.errorMax);
    expect(v.errorRate).toBeCloseTo(VT.errorMax, 9);
  });

  it('ignored, it forgets over 32 bars', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Mimic, core.simTime) as Mimic;
    v.body.flags |= Flag.Immortal; // pinned, so it waits around long enough to forget
    run(core, core.simTime + BAR);
    core.intent(Intent.createPulse, -1, [0, 0.1, 1]);
    core.intent(Intent.createPulse, core.simTime + STEP16 * 2, [0, 0.2, 1]);
    run(core, core.simTime + BAR);
    expect(v.notes.length).toBe(2);
    run(core, core.simTime + 34 * BAR);
    expect(v.notes.length).toBe(0);
  });

  it('a Visitor\'s own notes and the player\'s ring strikes are not "what you played"', () => {
    const { core } = make({ masses: 3 });
    const v = core.visitors.spawn(Visitor.Mimic, core.simTime) as Mimic;
    run(core, core.simTime + 6 * BAR);
    expect(v.notes.length).toBe(0);
  });
});

// ───────────────────────── The Gardener ─────────────────────────

describe('The Gardener', { timeout: 30_000 }, () => {
  it('grows one temporary String per bar (8 at most) and plays them as an arpeggio on its claim', () => {
    const { core, req } = make();
    const v = core.visitors.spawn(Visitor.Gardener, core.simTime) as Gardener;
    const counts: number[] = [];
    for (let b = 0; b < 12; b++) {
      run(core, core.simTime + BAR);
      counts.push(v.strings.length);
    }
    expect(counts[counts.length - 1]).toBeGreaterThanOrEqual(4);
    expect(Math.max(...counts)).toBeLessThanOrEqual(VT.maxStrings);
    for (let i = 1; i < counts.length; i++) expect(counts[i] - counts[i - 1]).toBeLessThanOrEqual(1);
    const mine = bodies(core, Kind.String).filter((s) => s.owner === v.source);
    expect(mine.length).toBe(v.strings.length);
    for (const s of mine) expect(s.flags & Flag.Temporary).toBeTruthy();
    // Its Strings share its one claim: the plucks are strikes on the Gardener's voice.
    expect(req.strikes.filter((s) => s.id === v.body.id).length).toBeGreaterThan(8);
    finiteSnapshot(core);
  });

  it('prune a branch and what grew from it withers; prune the first and it goes, taking its Strings', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Gardener, core.simTime) as Gardener;
    run(core, core.simTime + 8 * BAR);
    const n = v.strings.length;
    expect(n).toBeGreaterThanOrEqual(4);
    // A branch with children.
    const parentIdx = v.plan.findIndex((s, i) => v.grown[i] >= 0 && v.plan.some((c, j) => c.parent === i && v.grown[j] >= 0) && i > 0);
    if (parentIdx > 0) {
      const id = v.grown[parentIdx];
      core.intent(Intent.deleteObject, -1, [id, 0, 0]);
      run(core, core.simTime + SR * 0.2);
      for (let j = 0; j < v.plan.length; j++) if (v.plan[j].parent === parentIdx) expect(v.grown[j]).toBe(-2);
    }
    core.intent(Intent.deleteObject, -1, [v.grown[0], 0, 0]);
    run(core, core.simTime + 3 * BAR);
    expect(v.leaving || v.done).toBe(true);
    run(core, core.simTime + 2 * BAR);
    expect(bodies(core, Kind.String).filter((s) => s.owner === v.source && !(s.flags & Flag.Dying)).length).toBe(0);
  });

  it('stays 32 bars at most; feeding grows it faster', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Gardener, core.simTime) as Gardener;
    run(core, core.simTime + 2 * BAR);
    const a = v.strings.length;
    v.feed(core.simTime);
    run(core, core.simTime + SR * 0.3);
    expect(v.strings.length).toBe(a + 1);
    run(core, core.simTime + 34 * BAR);
    expect(core.visitors.visitors.includes(v)).toBe(false);
  });
});

// ───────────────────────── The Hive ─────────────────────────

describe('The Hive', () => {
  it('lives on the anchor\'s first three Beat Rings, steps by Rule 110 each bar and ticks its live cells', () => {
    const { core, req } = make();
    core.intent(Intent.setMacro, -1, [Macro.Heat, 0.2]);
    const v = core.visitors.spawn(Visitor.Hive, core.simTime) as Hive;
    run(core, (Math.ceil(core.simTime / BAR) + 2.5) * BAR);
    expect(v.state).toBe(VState.Colonising);
    expect(v.centre).toBe(core.world.anchorId());
    expect(v.perBar()).toBe(1);
    const g0 = v.generations;
    const c0 = v.cells.slice();
    run(core, core.simTime + BAR);
    expect(v.generations).toBe(g0 + 1);
    for (let r = 0; r < 3; r++) if (rule110(c0[r])) expect(v.cells[r]).toBe(rule110(c0[r]));
    const strikes = req.strikes.filter((s) => s.id === v.body.id);
    expect(strikes.length).toBeGreaterThan(0);
    expect(unpackCells(v.body.vaux)).toEqual(v.cells);
  });

  it('a tap on a cell adds or kills it; Heat speeds it up', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Hive, core.simTime) as Hive;
    run(core, core.simTime + 2 * BAR);
    const p = { x: 0, y: 0 };
    v.cellPos(2, 5, p);
    const before = (v.cells[2] >> 5) & 1;
    core.intent(Intent.contact, -1, [p.x, p.y, 1, 2]);
    core.intent(Intent.contact, -1, [p.x, p.y, 0, 2]);
    run(core, core.simTime + 2 * (SR / 60));
    expect((v.cells[2] >> 5) & 1).toBe(1 - before);
    expect(markerAngle(0)).toBeCloseTo(Math.PI / 2, 9);
    core.intent(Intent.setMacro, -1, [Macro.Heat, 0.9]);
    run(core, core.simTime + SR * 0.05);
    expect(v.perBar()).toBe(4);
    const g = v.generations;
    run(core, core.simTime + BAR);
    expect(v.generations - g).toBeGreaterThanOrEqual(3);
  });

  it('with no Pulsar it is its own centre: it sits on its spot and the snapshot names its own id', () => {
    const { core } = make();
    for (const p of bodies(core, Kind.Pulsar)) core.world.kill(p, core.simTime, 0, 0);
    run(core, core.simTime + SR * 0.1);
    expect(bodies(core, Kind.Pulsar).filter((p) => !p.gone).length).toBe(0);
    const v = core.visitors.spawn(Visitor.Hive, core.simTime) as Hive;
    run(core, core.simTime + 3 * BAR);
    expect(v.state).toBe(VState.Colonising);
    expect(v.centre).toBe(-1);
    // It no longer hops cell to cell: the body stays within its hover wobble of the centre.
    expect(Math.hypot(v.body.x - v.cx, v.body.y - v.cy)).toBeLessThan(0.01);
    const f = new Float64Array(SNAP_SIZE);
    core.writeSnapshot(f);
    let o = -1;
    for (let i = 0; i < f[SH.objectCount]; i++) if (f[SNAP_HEADER + i * OBJ_STRIDE + OF.id] === v.body.id) o = SNAP_HEADER + i * OBJ_STRIDE;
    expect(o).toBeGreaterThanOrEqual(0);
    expect(f[o + OE.visitor.target]).toBe(v.body.id);
    // Dropped elsewhere, it stays there with its rings round it.
    v.drag(0.3, -0.2);
    v.release(0, 0, core.simTime);
    run(core, core.simTime + BAR / 4); // a beat (a protesting Hive may soon leave after being dragged)
    expect(Math.hypot(v.body.x - 0.3, v.body.y + 0.2)).toBeLessThan(0.01);
    expect(Math.hypot(v.cx - 0.3, v.cy + 0.2)).toBeLessThan(1e-9);
  });
});

// ───────────────────────── The Oracle ─────────────────────────

describe('The Oracle', { timeout: 30_000 }, () => {
  function oracleUntilReading(kind: number) {
    const ctx = make();
    const { core } = ctx;
    const v = core.visitors.spawn(Visitor.Oracle, core.simTime) as Oracle;
    v.force = kind;
    const bells: number[] = [];
    // Up to the next multiple of 23 bars, plus one.
    const tr = core.transport;
    const bar = Math.floor(tr.beatAt(core.simTime) / tr.beatsPerBar);
    const to = Math.ceil((bar + 3) / 23) * 23;
    run(core, tr.sampleAtBeat((to + 1) * tr.beatsPerBar) + 0.2 * SR, () => {});
    for (const s of ctx.req.strikes) if (s.id === v.body.id) bells.push(s.time);
    return { ...ctx, v, bells, readingBar: to };
  }

  it('rings one deep bell a bar before, then changes a Law on the downbeat; UNDO puts it back', () => {
    const { core, v, bells, readingBar } = oracleUntilReading(Reading.Law);
    expect(v.readings).toBe(1);
    // Its bell on the downbeat a bar before (rings striking it as it sits are the only other hits).
    const tr = core.transport;
    expect(bells.some((t) => Math.abs(t - tr.sampleAtBeat((readingBar - 1) * tr.beatsPerBar)) < 0.02 * BAR)).toBe(true);
    const c = v.last!;
    expect(c.what).toBe(0);
    expect(c.set).not.toBe(c.prev);
    const snap = new Float64Array(SNAP_SIZE);
    core.writeSnapshot(snap);
    expect(snap[SNAP_ORACLE_UNDO]).toBe(1);
    core.intent(Intent.undoOracle, -1, []);
    run(core, core.simTime + SR * 0.05);
    const l = core.world.laws;
    const now = c.id === Law.Gravity ? l.gravity : c.id === Law.Edges ? l.edges : c.id === Law.Reflections ? l.reflections : c.id === Law.Viscosity ? l.viscosity : c.id === Law.Elasticity ? l.elasticity : c.id === Law.Time ? l.timeMul : l.interference ? 1 : 0;
    expect(now).toBeCloseTo(c.prev, 1);
    expect(core.visitors.oracleLog.length).toBe(0);
  });

  it('changes one step of the anchor pattern (never step 1), legitimately, and UNDO restores it even after it has gone', () => {
    const { core, v, wm } = oracleUntilReading(Reading.Step);
    const c = v.last!;
    expect(c.what).toBe(1);
    expect(c.id).toBeGreaterThanOrEqual(G.pattern);
    expect(c.id).toBeLessThan(G.pattern + 4);
    expect(wm.mem[c.id]).toBe(c.set);
    expect(wm.clean![c.id]).toBe(wm.mem[c.id]); // legitimate: healing keeps it
    expect(readStep(wm.mem, G.pattern, 0)).toBe(readStep(Uint8Array.from(wm.mem.map((b, i) => (i === c.id ? c.prev : b))), G.pattern, 0));
    v.leave();
    run(core, core.simTime + 2 * BAR);
    core.intent(Intent.undoOracle, -1, []);
    run(core, core.simTime + SR * 0.05);
    expect(wm.mem[c.id]).toBe(c.prev);
  });

  it('changes the Tide: one chord becomes another', () => {
    const { v, wm } = oracleUntilReading(Reading.Tide);
    const c = v.last!;
    expect(c.id).toBeGreaterThanOrEqual(G.prog);
    expect(c.id).toBeLessThan(G.prog + 8);
    expect(c.set).not.toBe(c.prev);
    expect(wm.mem[c.id]).toBe(c.set);
  });

  it('stays for whole readings, and leaves after its last', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Oracle, core.simTime) as Oracle;
    run(core, core.simTime + 75 * BAR);
    expect(v.readings).toBeGreaterThanOrEqual(1);
    expect(v.readings).toBeLessThanOrEqual(3);
    expect(core.visitors.visitors.includes(v)).toBe(false);
  });
});

// ───────────────────────── The Parasite ─────────────────────────

describe('The Parasite', { timeout: 30_000 }, () => {
  function attached() {
    const ctx = make({ masses: 1 });
    const { core } = ctx;
    const host = bodies(core, Kind.Mass)[0];
    host.temperature = 1;
    const v = core.visitors.spawn(Visitor.Parasite, core.simTime) as Parasite;
    let t = 0;
    while (!v.attached && t++ < 40) run(core, core.simTime + BAR);
    return { ...ctx, v, host };
  }

  it('creeps to a hot Mass and attaches: the host is infected in Working Memory only, drained a unit per 4 bars, and Corruption rises nearby', () => {
    const { core, v, host, wm, req } = attached();
    expect(v.attached).toBe(true);
    expect(v.hostId).toBe(host.id);
    expect(host.flags & Flag.Corrupted).toBeTruthy();
    expect([3, 5, 7]).toContain(host.patchOverride);
    let damaged = 0;
    for (let a = 0; a < wm.mem.length; a++) if (wm.mem[a] !== wm.clean![a] && wm.pins.has(a)) damaged++;
    expect(damaged).toBeGreaterThan(0);
    expect(core.corruption.nearParasite).toBe(true);
    const tierBefore = req.claims.filter((c) => c.id === host.id).at(-1)!.tier;
    run(core, core.simTime + 9 * BAR);
    expect(host.drained).toBeGreaterThanOrEqual(2);
    expect(v.body.vaux).toBe(host.drained);
    const tierAfter = req.claims.filter((c) => c.id === host.id).at(-1)!.tier;
    expect(tierAfter).toBeLessThan(tierBefore);
    expect(core.visitors.unitsInUse()).toBeLessThanOrEqual(VISITOR_UNIT_CAP);
    finiteSnapshot(core);
  });

  it('shaken off at speed, it leaves; the host gets its units back and the damage heals', () => {
    const { core, v, host, wm, req } = attached();
    run(core, core.simTime + 5 * BAR);
    expect(host.drained).toBeGreaterThan(0);
    // Drag the host fast, then let go.
    let x = host.x;
    for (let i = 0; i < 6; i++) {
      x = x > 0 ? x - 0.05 : x + 0.05;
      core.intent(Intent.moveObject, -1, [host.id, x, host.y, 0]);
      run(core, core.simTime + SR / 60);
    }
    core.intent(Intent.releaseObject, -1, [host.id, x, host.y, 3, 0, 1]);
    run(core, core.simTime + SR * 0.3);
    expect(v.attached).toBe(false);
    expect(host.drained).toBe(0);
    run(core, core.simTime + 3 * BAR);
    expect(core.visitors.visitors.includes(v)).toBe(false);
    expect(req.claims.filter((c) => c.id === host.id).at(-1)!.tier).toBeGreaterThanOrEqual(Tier.Medium);
    run(core, core.simTime + (VT.drainBars + 2) * BAR);
    expect(host.flags & Flag.Corrupted).toBe(0);
    for (let a = 0; a < wm.mem.length; a++) if (wm.pins.has(a)) expect(wm.pins.get(a)!).toBeLessThan(core.simTime);
  });

  it('dragged off its host, it lets go; the Cartridge never saves the damage', () => {
    const { core, v, host } = attached();
    core.intent(Intent.moveObject, -1, [v.body.id, 0.5, 0.3, 0]);
    run(core, core.simTime + SR * 0.1);
    expect(v.attached).toBe(false);
    expect(host.drained).toBe(0);
    const saved = core.world.toCartridgeMatter().matter as unknown as Array<{ kind: number; patch: number }>;
    for (const m of saved) if (m.kind === Kind.Mass) expect([3, 5, 7]).not.toContain(m.patch);
  });
});

// ───────────────────────── Fnord ─────────────────────────

describe('Fnord', () => {
  it('moves one object a little and leaves no trace: no body, no arrival, nothing to list', () => {
    const { core, flash } = make({ masses: 3, strangeness: 0.7 });
    const before = bodies(core, Kind.Mass).map((m) => [m.id, m.x, m.y] as const);
    const id = core.visitors.nudge(core.simTime);
    expect(id).toBeGreaterThanOrEqual(0);
    run(core, core.simTime + SR * 0.1);
    const b = before.find((m) => m[0] === id)!;
    const m = core.world.get(id)!;
    const d = Math.hypot(m.x - b[1], m.y - b[2]);
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(0.05);
    expect(bodies(core, Kind.Visitor).some((v) => v.visitorType === Visitor.Fnord)).toBe(false);
    expect(flash.ev.some((e) => e.type === Evt.visitorArrive && e.a === Visitor.Fnord)).toBe(false);
    expect(core.visitors.spawn(Visitor.Fnord, core.simTime)).toBeNull();
  });

  it('never below Contact, and only rarely at it', () => {
    const { core } = make({ masses: 2, strangeness: 0.5 });
    run(core, core.simTime + 40 * BAR);
    expect(core.visitors.fnords).toBe(0);
    expect(VT.fnordChance).toBeCloseTo(1 / 230, 9);
  });
});

// ───────────────────────── Attract Mode ─────────────────────────

describe('Attract Mode', { timeout: 60_000 }, () => {
  it('left alone for 2.3 minutes, Visitors take over (even at Alone); one touch gives control back without sending them off', () => {
    const { core, flash } = make({ strangeness: 0 });
    run(core, core.simTime + 130 * SR);
    expect(core.visitors.attract).toBe(false);
    expect(core.visitors.count).toBe(0);
    run(core, core.simTime + 10 * SR);
    expect(core.visitors.attract).toBe(true);
    const snap = new Float64Array(SNAP_SIZE);
    core.writeSnapshot(snap);
    expect(snap[SNAP_ATTRACT]).toBe(1);
    let most = 0;
    run(core, core.simTime + 40 * BAR, () => {
      most = Math.max(most, core.visitors.count);
    });
    expect(most).toBeGreaterThan(0);
    const arrivals = flash.ev.filter((e) => e.type === Evt.visitorArrive);
    for (const e of arrivals) expect(ATTRACT_MASK & (1 << e.a)).toBeTruthy();
    const here = core.visitors.visitors.filter((v) => !v.leaving).length;
    expect(here).toBeGreaterThan(0);
    // A touch.
    core.intent(Intent.contact, -1, [0.6, 0.4, 1, 5]);
    core.intent(Intent.contact, -1, [0.6, 0.4, 0, 5]);
    run(core, core.simTime + 2 * BAR);
    expect(core.visitors.attract).toBe(false);
    expect(core.visitors.visitors.filter((v) => v.guest).length).toBeGreaterThan(0);
    // No new arrivals at Alone; the guests finish their stays and go.
    // (The first-visit Saucer may pass through meanwhile: five minutes of play have gone by.)
    const arrived = () => flash.ev.filter((e) => e.type === Evt.visitorArrive && e.b !== 1).length;
    const n = arrived();
    run(core, core.simTime + 40 * BAR);
    expect(arrived()).toBe(n);
    expect(core.visitors.visitors.filter((v) => v.guest).length).toBe(0);
  });

  it('a panel change counts as using the app; a Ghost or a Visitor does not', () => {
    const { core } = make({ strangeness: 0.4 });
    run(core, core.simTime + 100 * SR);
    core.intent(Intent.setMacro, -1, [Macro.Heat, 0.3]);
    run(core, core.simTime + 0.1 * SR);
    expect(core.visitors.idleS).toBeLessThan(1);
    core.intent(Intent.createPulse, -1, [0, 0, 1], Source.VisitorBase + 5);
    run(core, core.simTime + 0.5 * SR);
    expect(core.visitors.idleS).toBeGreaterThan(0.3);
  });
});

// ───────────────────────── The whole cast ─────────────────────────

describe('the whole cast together', { timeout: 60_000 }, () => {
  it('Invaded with every type: the 7-unit cap holds, nothing NaN, and the run is repeatable', () => {
    const go = () => {
      const { core, flash } = make({ strangeness: 1, masses: 6 });
      core.intent(Intent.createString, -1, [-0.4, -0.2, 0.4, -0.25], 0, 40);
      for (const t of [Visitor.Swarm, Visitor.Mimic, Visitor.Gardener, Visitor.Hive, Visitor.Oracle, Visitor.Parasite]) core.visitors.spawn(t, core.simTime);
      let steps = 0;
      run(core, core.simTime + 30 * BAR, () => {
        if (++steps % 40 === 0) finiteSnapshot(core);
        if (steps % 300 === 0) core.intent(Intent.createPulse, -1, [((steps / 300) % 5) * 0.2 - 0.4, 0.1, 1]);
      });
      return flash.ev.map((e) => `${e.type}:${e.a}:${Math.round(e.time)}`).join(',');
    };
    expect(go()).toBe(go());
  });
});
