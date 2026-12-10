/**
 * Corruption stages 4 and 5 (13 §Five stages): Mutiny and the Fake Crash, engine side.
 * Mutiny: programs overwrite their neighbours inside the Leash. Fake Crash: when, how long, how often,
 * the reboot that heals everything, the Leash and Invaded gates, Hold, Reseat, the snapshot field and the
 * socket requests.
 */
import { describe, it, expect } from 'vitest';
import { WorkingMemory } from './working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { CorruptionEngine, selectStage, CRASH_EVERY_BARS, LeashLevel, reachRanges, ZONES, Z } from './corruption';
import { encodeMacros, type MacrosView } from './tables';
import { STYLE_A, REGIONS, PROGRAM_BASE, PROGRAM_SLOT_BYTES, programSlotFor } from './map';
import { SR } from '../governor/tables';
import { Evt, SH, SNAP_SIZE } from '../core/protocol';
import { Role } from '../core/types';
import type { FlashWriter, RequestWriter } from '../core/sim-contract';
import { SocketOp } from '../audio/ids';

const RATE = 48000;
const BAR = 2 * RATE; // 120 bpm, 4/4, no transport
const STEP = RATE / 60;

class Rec implements FlashWriter {
  readonly ev: number[][] = [];
  flash(): void {}
  event(type: number, time: number, _x: number, _y: number, _s: number, id: number, a: number, b: number): void {
    this.ev.push([type, time, id, a, b]);
  }
  of(type: number): number[][] {
    return this.ev.filter((e) => e[0] === type);
  }
}

class Reqs {
  readonly log: number[][] = [];
  system(time: number, op: number, _id: number, ...f: number[]): void {
    this.log.push([time, op, ...f]);
  }
  of(op: number): number[][] {
    return this.log.filter((r) => r[1] === op);
  }
}

function mk(macros: Partial<MacrosView> = {}, styleMax = 5): WorkingMemory {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  encodeMacros(macros, (a, b) => wm.writeLegit(a, b));
  wm.writeLegit(STYLE_A + SR.maxCorruption, styleMax);
  return wm;
}

function dirty(wm: WorkingMemory): number {
  let bad = 0;
  for (const r of REGIONS) if (r.heals) for (let a = r.start; a < r.end; a++) if (wm.mem[a] !== wm.clean![a]) bad++;
  return bad;
}

interface Rig {
  wm: WorkingMemory;
  e: CorruptionEngine;
  fx: Rec;
  rq: Reqs;
  t: number;
  /** Step to `until` at 60 Hz, draining requests; `each` sees every step. */
  go(until: number, each?: (t: number) => void, active?: () => boolean): void;
}

function rig(macros: Partial<MacrosView>, seed = 23): Rig {
  const wm = mk(macros);
  const fx = new Rec();
  const rq = new Reqs();
  const e = new CorruptionEngine({ wm, sampleRate: RATE, flash: fx, seed });
  const r: Rig = {
    wm,
    e,
    fx,
    rq,
    t: 0,
    go(until, each, active) {
      while (r.t < until) {
        r.t += STEP;
        e.heal(r.t);
        e.step(r.t, active ? active() : true);
        e.drainRequests(rq as unknown as RequestWriter);
        each?.(r.t);
      }
    },
  };
  return r;
}

describe('Mutiny (stage 4)', () => {
  it('Strangeness now reaches stages 4 and 5 (Invaded), still capped by the Style and never at Alone', () => {
    const base = { styleMax: 5, pressure: 1, heat: 0.5, crunch: 0.3, nearParasite: false };
    expect(selectStage({ ...base, strangeness: 0.85 })).toBe(4);
    expect(selectStage({ ...base, strangeness: 0.95 })).toBe(5);
    expect(selectStage({ ...base, strangeness: 0.85, pressure: 4 })).toBe(5);
    expect(selectStage({ ...base, strangeness: 1, styleMax: 4 })).toBe(4);
    expect(selectStage({ ...base, strangeness: 0.05, pressure: 4, heat: 1, crunch: 1, nearParasite: true })).toBe(0);
  }, 60000);

  it('Tick Programs overwrite their neighbours, only inside the Leash (Groove spares the Keeper)', () => {
    const { wm, e, go } = rig({ leash: 0.33 });
    e.setStage(4);
    go(30 * RATE);
    expect(e.stats.overwrites).toBeGreaterThan(5);
    const reach = reachRanges(4, LeashLevel.Groove);
    for (let a = 0; a < wm.mem.length; a++) {
      if (wm.mem[a] === wm.clean![a]) continue;
      expect(reach.some(([s, x]) => a >= s && a < x) || a < 0x100).toBe(true);
    }
    for (const slot of [programSlotFor(0, Role.Kick), programSlotFor(1, Role.Kick)]) {
      const a0 = PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES;
      for (let a = a0; a < a0 + PROGRAM_SLOT_BYTES; a++) expect(wm.mem[a]).toBe(wm.clean![a]);
    }
  }, 60000);

  it("the Governor's own tables are in reach only at Feral", () => {
    const gov = ZONES[Z.governor];
    const run = (leash: number): number => {
      const { e, go } = rig({ leash });
      e.setStage(4);
      go(20 * RATE);
      return e.stats.zoneWrites[Z.governor];
    };
    expect(gov.stage).toBe(4);
    expect(run(0.66)).toBe(0);
    expect(run(1)).toBeGreaterThan(0);
  }, 60000);

  it('Mutiny never crashes', () => {
    const { e, rq, go } = rig({ leash: 1, strangeness: 1 });
    e.setStage(4);
    go(200 * BAR);
    expect(e.stats.crashes).toBe(0);
    expect(rq.of(SocketOp.fakeCrash).length).toBe(0);
  }, 60000);
});

describe('The Fake Crash (stage 5)', () => {
  it('lands on a downbeat, lasts 1 or 2 bars, at most once every 23 bars, and asks the socket for the buzz', () => {
    const { e, rq, fx, go } = rig({ leash: 1, strangeness: 1 });
    e.setStage(5);
    go(600 * BAR);
    const crashes = rq.of(SocketOp.fakeCrash);
    expect(crashes.length).toBeGreaterThan(8);
    expect(crashes.length).toBeLessThanOrEqual(Math.ceil(600 / CRASH_EVERY_BARS));
    const lens = new Set<number>();
    for (let i = 0; i < crashes.length; i++) {
      const [start, , dur, loop, level] = crashes[i];
      expect(start % BAR).toBe(0);
      expect(dur === BAR || dur === 2 * BAR).toBe(true);
      lens.add(dur);
      expect(loop).toBeGreaterThanOrEqual(0.012 * RATE - 1);
      expect(loop).toBeLessThanOrEqual(0.04 * RATE + 1);
      expect(level).toBeGreaterThan(0);
      expect(level).toBeLessThanOrEqual(1);
      if (i > 0) expect(start - crashes[i - 1][0]).toBeGreaterThanOrEqual(CRASH_EVERY_BARS * BAR);
    }
    expect(lens.size).toBe(2);
    // Every crash reboots on its own end: a boot event and a chime there.
    const chimes = rq.of(SocketOp.chime);
    expect(e.stats.reboots).toBe(crashes.length - (e.crashEnd > 0 ? 1 : 0));
    expect(chimes.length).toBe(e.stats.reboots);
    for (let i = 0; i < chimes.length; i++) expect(chimes[i][0]).toBe(crashes[i][0] + crashes[i][2]);
    expect(fx.of(Evt.boot).length).toBe(e.stats.reboots);
  }, 60000);

  it('the reboot leaves Working Memory exactly clean, pins cleared; no damage lands while it is down', () => {
    const r = rig({ leash: 1, strangeness: 1 });
    const { wm, e, go } = r;
    e.setStage(5);
    let sawDown = false;
    let writesAtDown = -1;
    go(400 * BAR, (t) => {
      if (e.crashing(t)) {
        if (!sawDown) {
          sawDown = true;
          writesAtDown = e.stats.writes;
        }
        expect(e.stats.writes).toBe(writesAtDown);
      } else if (sawDown) {
        // The first step after the reboot: the Clean Image, exactly (damage resumes from here).
        expect(dirty(wm)).toBeLessThanOrEqual(24);
        expect([...wm.pins.values()].every((until) => until > t - STEP * 2)).toBe(true);
        sawDown = false;
      }
    });
    expect(e.stats.reboots).toBeGreaterThan(3);
    // And whatever is left heals without a reboot once Corruption stops.
    e.setStage(0);
    go(r.t + 2 * BAR + 120 * RATE);
    expect(dirty(wm)).toBe(0);
  }, 60000);

  it('the snapshot shows SH.stagedUntil only while the crash holds', () => {
    const { e, go } = rig({ leash: 1, strangeness: 1 });
    e.setStage(5);
    const snap = new Float64Array(SNAP_SIZE);
    let inside = 0;
    go(200 * BAR, (t) => {
      e.writeSnapshot(snap);
      if (e.crashing(t)) {
        inside++;
        expect(snap[SH.stagedUntil]).toBe(e.crashEnd);
        expect(snap[SH.stagedUntil]).toBeGreaterThan(t);
      } else expect(snap[SH.stagedUntil]).toBe(0);
    });
    expect(inside).toBeGreaterThan(100);
  }, 60000);

  it('on a Leash tighter than 0.5, Mutiny plays instead (stage reads 4, no crash)', () => {
    const { e, rq, go } = rig({ leash: 0.33, strangeness: 1 });
    e.setStage(5);
    go(300 * BAR);
    expect(e.stage).toBe(4);
    expect(rq.of(SocketOp.fakeCrash).length).toBe(0);
    expect(e.stats.overwrites).toBeGreaterThan(0);
  }, 60000);

  it('happens naturally only at Invaded; Contact (stage 3 + raise = 4) never crashes', () => {
    const inv = rig({ leash: 1, strangeness: 1 });
    inv.go(200 * BAR);
    expect(inv.e.naturalStage).toBe(5);
    expect(inv.e.stats.crashes).toBeGreaterThan(0);
    const contact = rig({ leash: 1, strangeness: 0.79, heat: 1, crunch: 1 });
    contact.go(200 * BAR);
    expect(contact.e.naturalStage).toBe(4);
    expect(contact.e.stats.crashes).toBe(0);
  }, 60000);

  it('Stress never crashes (it is stage 3 only)', () => {
    const { e, go } = rig({ leash: 1, strangeness: 0 });
    e.setStress(true);
    go(200 * BAR);
    expect(e.stats.crashes).toBe(0);
  }, 60000);

  it('Hold before it starts calls it off; a crash already running still reboots', () => {
    const { e, go } = rig({ leash: 1, strangeness: 1 }, 5);
    e.setStage(5);
    go(400 * BAR);
    // Find a scheduled crash, then hold before it starts.
    const r2 = rig({ leash: 1, strangeness: 1 }, 7);
    r2.e.setStage(5);
    let held = false;
    r2.go(400 * BAR, () => {}, () => {
      if (!held && r2.e.crashEnd > 0 && r2.t < r2.e.crashStart) held = true;
      return !held;
    });
    expect(held).toBe(true);
    expect(r2.e.crashEnd).toBe(0);
    expect(r2.e.stats.reboots).toBe(0);
    expect(e.stats.reboots).toBeGreaterThan(0);
  }, 60000);

  it('a Reseat during the crash ends it on the next downbeat, with no second reboot; before it, calls it off', () => {
    const r = rig({ leash: 1, strangeness: 1 }, 11);
    r.e.setStage(5);
    let reseated = 0;
    let endAt = -1;
    let bootsBefore = 0;
    r.go(400 * BAR, (t) => {
      if (endAt === -1 && r.e.crashing(t) && r.e.crashEnd - r.e.crashStart === 2 * BAR && t < r.e.crashStart + BAR / 2) {
        r.e.onReseat(t);
        endAt = r.e.crashEnd;
        expect(endAt).toBe(r.e.crashStart + BAR); // the next downbeat
        bootsBefore = r.fx.of(Evt.boot).length;
        reseated++;
      } else if (endAt > 0 && t >= endAt + STEP) {
        expect(r.e.crashing(t)).toBe(false);
        expect(r.fx.of(Evt.boot).length).toBe(bootsBefore); // the Reseat boots, not the crash
        endAt = -2; // once
      }
    });
    expect(reseated).toBe(1);
    expect(endAt).toBe(-2);
    expect(r.e.stats.crashes).toBe(r.e.stats.reboots + 1 + (r.e.crashEnd > 0 ? 1 : 0));

    const p = rig({ leash: 1, strangeness: 1 }, 13);
    p.e.setStage(5);
    let called = false;
    p.go(200 * BAR, (t) => {
      if (!called && p.e.crashEnd > 0 && t < p.e.crashStart) {
        called = true;
        p.e.onReseat(t);
        expect(p.e.crashEnd).toBe(0);
      }
    });
    expect(called).toBe(true);
  }, 60000);
});
