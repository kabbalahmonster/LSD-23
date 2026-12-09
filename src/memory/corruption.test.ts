/**
 * Corruption Engine (13-corruption.md): stage selection, rates, Leash containment, the eight effects,
 * pins, healing with the Style multiplier, Reseat, Stress, Déjà vu, fault codes, and the SimCore hook
 * (touch and Intents at every stage; a Cartridge saved during damage is clean).
 */
import { describe, it, expect } from 'vitest';
import { WorkingMemory } from './working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import {
  CorruptionEngine,
  selectStage,
  baseStage,
  leashLevel,
  reachRanges,
  NEVER_DAMAGED,
  STAGE_RATES,
  ZONES,
  Z,
  LeashLevel,
  IMPLEMENTED_MAX_STAGE,
  DEJA_VU_BARS,
  ROLE_MAP_OFFSET,
  Effect,
} from './corruption';
import { faultMessage, readFault, FAULT_CODES, FICTIONAL_FAULT_BASE } from './corruption-faults';
import { L, encodeMacros, type MacrosView } from './tables';
import { HDR, REGIONS, STYLE_A, PATCH_A, PROGRAM_BASE, PROGRAM_SLOT_BYTES, programAddr } from './map';
import { STYLE_TABLE_DAMAGE } from './corruption';
import { SR, encHealMul } from '../governor/tables';
import { Evt, Intent, SH, SNAP_SIZE } from '../core/protocol';
import { Kind, Law, Macro } from '../core/types';
import type { FlashWriter } from '../core/sim-contract';
import { SimCore } from '../world/sim-core';
import { Governor } from '../governor/governor';

const RATE = 48000;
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

function mk(macros: Partial<MacrosView> = {}, styleMax = 5): WorkingMemory {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  encodeMacros(macros, (a, b) => wm.writeLegit(a, b));
  wm.writeLegit(STYLE_A + SR.maxCorruption, styleMax);
  return wm;
}

/** Step the engine for `seconds` at 60 Hz; heal when asked. Returns the end time. */
function run(e: CorruptionEngine, seconds: number, t0 = 0, heal = false): number {
  let t = t0;
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    t += STEP;
    if (heal) e.heal(t);
    e.step(t);
  }
  return t;
}

const inRanges = (a: number, rs: readonly (readonly [number, number])[]): boolean => rs.some(([s, e]) => a >= s && a < e);
const FAULT_BYTES: [number, number][] = [[HDR.faultA, HDR.faultB + 1]];

function changed(before: Uint8Array, after: Uint8Array): number[] {
  const out: number[] = [];
  for (let a = 0; a < before.length; a++) if (before[a] !== after[a]) out.push(a);
  return out;
}

function healingEqualsClean(wm: WorkingMemory): number {
  let bad = 0;
  for (const r of REGIONS) if (r.heals) for (let a = r.start; a < r.end; a++) if (wm.mem[a] !== wm.clean![a]) bad++;
  return bad;
}

describe('stage selection (12 §Strangeness, 13 §Five stages)', () => {
  it('rises linearly within each band', () => {
    expect([0, 0.05, 0.2, 0.31, 0.5, 0.56, 0.7, 0.79, 0.81, 0.95, 1].map(baseStage)).toEqual([0, 0, 0, 1, 1, 2, 3, 3, 4, 5, 5]);
  });
  const base = { strangeness: 0.4, styleMax: 5, pressure: 1, heat: 0.5, crunch: 0.3, nearParasite: false };
  it('+1 for Pressure 4, max Heat + Crunch, or a Parasite; raises never stack', () => {
    expect(selectStage(base)).toBe(1);
    expect(selectStage({ ...base, pressure: 4 })).toBe(2);
    expect(selectStage({ ...base, heat: 1, crunch: 1 })).toBe(2);
    expect(selectStage({ ...base, heat: 1, crunch: 0.5 })).toBe(1);
    expect(selectStage({ ...base, nearParasite: true })).toBe(2);
    expect(selectStage({ ...base, pressure: 4, heat: 1, crunch: 1, nearParasite: true })).toBe(2);
  });
  it("capped by the Style's maximum and by this build (stages 4–5 are Phase 4)", () => {
    expect(selectStage({ ...base, strangeness: 0.7, styleMax: 2 })).toBe(2);
    expect(selectStage({ ...base, strangeness: 0.7, styleMax: 2, pressure: 4 })).toBe(2);
    expect(selectStage({ ...base, strangeness: 1, styleMax: 5, pressure: 4 })).toBe(IMPLEMENTED_MAX_STAGE);
    expect(selectStage({ ...base, strangeness: 0.4, styleMax: 0 })).toBe(0);
  });
  it('none at Alone, from any cause', () => {
    expect(selectStage({ strangeness: 0.05, styleMax: 5, pressure: 4, heat: 1, crunch: 1, nearParasite: true })).toBe(0);
    expect(selectStage({ ...base, strangeness: NaN })).toBe(0);
  });
  it('Leash levels snap to the nearest named point', () => {
    expect([0, 0.1, 0.33, 0.5, 0.66, 0.8, 0.9, 1].map(leashLevel)).toEqual([0, 0, 1, 2, 2, 2, 3, 3]);
  });
  it('the engine follows Strangeness from the Clean Image and writes the stage byte + event on change', () => {
    const wm = mk({ strangeness: 0.6, leash: 1 });
    const fx = new Rec();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, flash: fx });
    let t = run(e, 0.1);
    expect(e.stage).toBe(2);
    expect(wm.mem[HDR.corruptionStage]).toBe(2);
    wm.writeLegit(L.strangeness, 0);
    t = run(e, 0.1, t);
    expect(e.stage).toBe(0);
    expect(wm.mem[HDR.corruptionStage]).toBe(0);
    expect(fx.of(Evt.corruptionStage).map((x) => x[3])).toEqual([2, 0]);
    // Damage to the live Strangeness byte does not move the stage (read from the Clean Image).
    wm.writeDamage(L.strangeness, 255);
    run(e, 0.1, t);
    expect(e.stage).toBe(0);
  });
});

describe('damage rates and reach', () => {
  it('lands at about 1 byte / 2 s, 4 B/s, 23 B/s and 230 B/s', () => {
    for (const st of [1, 2, 3, 4]) {
      const wm = mk({ leash: 1 });
      const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: st });
      e.setStage(st);
      const secs = st === 1 ? 240 : 60;
      run(e, secs);
      const expected = STAGE_RATES[st] * secs;
      expect(e.stats.writes).toBeGreaterThan(expected * 0.6);
      expect(e.stats.writes).toBeLessThan(expected * 1.25);
    }
  });
  it('stage 1 is Bit Flips only; stage 4 at Feral reaches all eight effects', () => {
    const a = new CorruptionEngine({ wm: mk({ leash: 1 }), sampleRate: RATE });
    a.setStage(1);
    run(a, 120);
    expect(a.stats.effects[Effect.BitFlip]).toBeGreaterThan(30);
    expect(Array.from(a.stats.effects).slice(1).every((n) => n === 0)).toBe(true);
    const b = new CorruptionEngine({ wm: mk({ leash: 1 }), sampleRate: RATE });
    b.setStage(4);
    run(b, 30);
    expect(Array.from(b.stats.effects).every((n) => n > 0)).toBe(true);
  });
  for (const leash of [0, 0.33, 0.66, 1]) {
    for (const st of [1, 2, 3, 4]) {
      it(`Leash ${leash}, stage ${st}: damage lands only where reach and the Leash overlap`, () => {
        const wm = mk({ leash });
        const before = wm.mem.slice();
        const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: 7 * st + leash * 100 });
        e.setStage(st);
        run(e, st >= 3 ? 20 : 60);
        const allowed = [...reachRanges(st, leashLevel(leash)), ...FAULT_BYTES];
        const outside = changed(before, wm.mem).filter((a) => !inRanges(a, allowed) && a !== HDR.corruptionStage);
        expect(outside.map((a) => '$' + a.toString(16))).toEqual([]);
        expect(e.stats.writes).toBeGreaterThan(0);
      });
    }
  }
  it('Locked is timbre and colour only: no programs, laws, header clock or Governor tables', () => {
    const r = reachRanges(5, LeashLevel.Locked);
    expect(inRanges(PROGRAM_BASE + 5, r)).toBe(false);
    expect(inRanges(L.gravity, r)).toBe(false);
    expect(inRanges(HDR.tickDivider, r)).toBe(false);
    expect(inRanges(0x1100, r)).toBe(false);
    expect(inRanges(PATCH_A + 0x100, r)).toBe(true);
    expect(inRanges(0x6000, r)).toBe(true);
  });
  it("the Keeper is protected below Drift: its programs and its voice-map entry stay clean", () => {
    const wm = mk({ leash: 0.33 });
    const before = wm.mem.slice();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: 3 });
    e.setStage(4);
    run(e, 40);
    const keeper = ZONES[Z.keeper].ranges;
    expect(changed(before, wm.mem).filter((a) => inRanges(a, keeper))).toEqual([]);
    expect(wm.mem[PATCH_A + ROLE_MAP_OFFSET]).toBe(before[PATCH_A + ROLE_MAP_OFFSET]);
    expect(e.stats.effects[Effect.AddressSlip]).toBeGreaterThan(0);
    expect(e.stats.effects[Effect.ProgramRot]).toBeGreaterThan(0);
  });
  it('never touches the header identity, the stage byte, the Macros, the Time law, bpm or bar length', () => {
    const wm = mk({ leash: 1 });
    const before = wm.mem.slice();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: 11 });
    e.setStage(5);
    run(e, 60);
    for (const [s, en] of NEVER_DAMAGED) for (let a = s; a < en; a++) if (a !== HDR.corruptionStage) expect(wm.mem[a]).toBe(before[a]);
    expect(wm.mem[HDR.corruptionStage]).toBe(5);
    expect(e.stats.writes).toBeGreaterThan(10000);
  });
  it('touches only Working Memory: ROM and Clean Image are never written', () => {
    const wm = mk({ leash: 1 });
    const rom = wm.rom!.slice();
    const clean = wm.clean!.slice();
    const e = new CorruptionEngine({ wm, sampleRate: RATE });
    e.setStage(4);
    run(e, 20);
    expect(changed(rom, wm.rom!)).toEqual([]);
    // Only the stage byte is a legitimate (Clean Image) write.
    expect(changed(clean, wm.clean!)).toEqual([HDR.corruptionStage]);
  });
});

describe('pins, healing and Reseat', () => {
  it('a Stuck Bit holds for 4 bars against healing, then heals', () => {
    const wm = mk({ leash: 1 });
    const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: 5 });
    e.setStage(2);
    let t = 0;
    while (wm.pins.size === 0 && t < 600 * RATE) t = run(e, 1, t);
    expect(wm.pins.size).toBeGreaterThan(0);
    const [addr, until] = [...wm.pins.entries()][0];
    expect(until - t).toBeGreaterThan(3.5 * 2 * RATE); // 4 bars at 120 bpm, less the last second
    e.setStage(0);
    const stuck = wm.mem[addr];
    t = run(e, 4, t, true);
    expect(wm.mem[addr]).toBe(stuck);
    run(e, 6, t, true);
    expect(wm.mem[addr]).toBe(wm.clean![addr]);
  });
  it("healing restores the Clean Image exactly, including the player's legitimate changes", () => {
    const wm = mk({ leash: 1 });
    wm.writeLegit(L.gravity, 2);
    wm.writeLegit(L.viscosity, 200);
    wm.writeLegit(PATCH_A + 0x0a0, 77); // a patch edit
    const e = new CorruptionEngine({ wm, sampleRate: RATE, seed: 9 });
    e.setStage(4);
    let t = run(e, 20, 0, true);
    expect(healingEqualsClean(wm)).toBeGreaterThan(0);
    e.setStage(0);
    t = run(e, 12, t, true); // pins (4 bars = 8 s) expire, then the walk finishes
    expect(healingEqualsClean(wm)).toBe(0);
    expect([wm.mem[L.gravity], wm.mem[L.viscosity], wm.mem[PATCH_A + 0x0a0]]).toEqual([2, 200, 77]);
  });
  it("healing runs at 23 bytes per tick × the Style's multiplier (Glitch ¼, Ambient 1/10)", () => {
    for (const [mul, want] of [
      [1, 2300],
      [0.25, 575],
      [0.1, 230],
    ] as const) {
      const wm = mk();
      wm.writeLegit(STYLE_A + SR.healDiv, encHealMul(mul));
      const e = new CorruptionEngine({ wm, sampleRate: RATE });
      let sum = 0;
      for (let i = 0; i < 100; i++) sum += e.healBytes(23);
      expect(sum).toBe(want);
    }
  });
  it('Ambient heals ten times slower than normal', () => {
    const left: number[] = [];
    for (const mul of [1, 0.1]) {
      const wm = mk({ leash: 1 });
      wm.writeLegit(STYLE_A + SR.healDiv, encHealMul(mul));
      for (let a = PATCH_A; a < PATCH_A + 400; a++) wm.writeDamage(a, wm.mem[a] ^ 0x55);
      const e = new CorruptionEngine({ wm, sampleRate: RATE });
      run(e, 0.25, 0, true);
      left.push(healingEqualsClean(wm));
    }
    expect(left[0]).toBeLessThan(left[1]);
  });
  it('Reseat leaves the Clean Image exact, clears pins and plays the boot chime', () => {
    const wm = mk({ leash: 1 });
    const fx = new Rec();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, flash: fx });
    e.setStage(5);
    const t = run(e, 20);
    expect(healingEqualsClean(wm)).toBeGreaterThan(500);
    expect(wm.pins.size).toBeGreaterThan(0);
    e.reseat(t);
    expect(healingEqualsClean(wm)).toBe(0);
    expect(wm.pins.size).toBe(0);
    expect(fx.of(Evt.boot).length).toBe(1);
  });
});

describe('Stress, Déjà vu, events and fault codes', () => {
  it("Stress runs stage 3's rate even at Alone, inside the Leash; release stops it", () => {
    const wm = mk({ strangeness: 0, leash: 0 });
    const before = wm.mem.slice();
    const e = new CorruptionEngine({ wm, sampleRate: RATE });
    let t = run(e, 5);
    expect(e.stats.writes).toBe(0);
    e.setStress(true);
    t = run(e, 20, t);
    expect(e.stage).toBe(3);
    expect(e.stats.writes).toBeGreaterThan(300);
    const allowed = [...reachRanges(3, LeashLevel.Locked), ...FAULT_BYTES];
    expect(changed(before, wm.mem).filter((a) => !inRanges(a, allowed) && a !== HDR.corruptionStage)).toEqual([]);
    e.setStress(false);
    const n = e.stats.writes;
    run(e, 10, t);
    expect(e.stage).toBe(0);
    expect(e.stats.writes).toBe(n);
  });
  it('Déjà vu: never below stage 2, at most once every 46 bars, a bar ahead, with the bar length', () => {
    for (const st of [1, 2, 3]) {
      const wm = mk({ leash: 1 });
      const fx = new Rec();
      const e = new CorruptionEngine({ wm, sampleRate: RATE, flash: fx, seed: 40 + st });
      e.setStage(st);
      // 1,500 bars at 120 bpm, 4 steps a second (bars are counted on each step).
      let t = 0;
      for (let i = 0; i < 1500 * 2 * 4; i++) e.step((t += RATE / 4));
      const dv = fx.of(Evt.dejaVu);
      if (st === 1) {
        expect(dv.length).toBe(0);
        continue;
      }
      expect(dv.length).toBeGreaterThan(3);
      expect(dv.length).toBeLessThanOrEqual(Math.ceil(1500 / DEJA_VU_BARS));
      for (let i = 1; i < dv.length; i++) expect(dv[i][1] - dv[i - 1][1]).toBeGreaterThanOrEqual(DEJA_VU_BARS * 2 * RATE - 1);
      for (const d of dv) {
        expect(d[3]).toBe(2 * RATE);
        expect(d[1] % (2 * RATE)).toBe(0); // lands on a downbeat
      }
    }
  });
  it('damage events are sampled (≤ 16 per second) and carry address, byte and effect', () => {
    const fx = new Rec();
    const e = new CorruptionEngine({ wm: mk({ leash: 1 }), sampleRate: RATE, flash: fx });
    e.setStage(4);
    run(e, 10);
    const d = fx.of(Evt.damage);
    expect(d.length).toBeGreaterThan(100);
    expect(d.length).toBeLessThanOrEqual(16 * 10 + 4);
    for (const x of d) {
      expect(x[2]).toBeGreaterThanOrEqual(0);
      expect(x[2]).toBeLessThan(8);
      expect(x[3]).toBeGreaterThanOrEqual(0);
      expect(x[3]).toBeLessThan(0x10000);
    }
  });
  it('faults: header bytes and Evt.fault, fictional codes only, at most every bar', () => {
    const wm = mk({ leash: 1 });
    const fx = new Rec();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, flash: fx });
    e.setStage(3);
    run(e, 60);
    const f = fx.of(Evt.fault);
    expect(f.length).toBeGreaterThan(10);
    expect(f.length).toBeLessThanOrEqual(30);
    for (const x of f) expect(x[3]).toBeGreaterThanOrEqual(FICTIONAL_FAULT_BASE);
    expect(wm.mem[HDR.faultA]).toBeGreaterThanOrEqual(FICTIONAL_FAULT_BASE); // nothing healed it here
    expect(readFault(wm.mem)).toMatch(/[A-Z]/);
    expect(readFault(wm.clean!)).toBeNull();
  });
  it('fault messages read like the service manual', () => {
    expect(faultMessage(0x17)).toBe('FAULT 0x17');
    expect(faultMessage(0x18, 0x0018)).toBe('TABLE FAULT AT $0018');
    expect(faultMessage(0x1c, PROGRAM_BASE + 7 * PROGRAM_SLOT_BYTES + 3)).toBe('PROGRAM ROT IN SLOT 07');
    expect(faultMessage(0x42)).toBe('FAULT 0x42');
    expect(FAULT_CODES.length).toBe(8);
    for (const c of FAULT_CODES) expect(c.code).toBeGreaterThanOrEqual(FICTIONAL_FAULT_BASE);
  });
});

// ───────────────────────────── SimCore hook ─────────────────────────────

function core(o: { healPerStep?: number } = {}): { c: SimCore; gov: Governor; fx: Rec } {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  const fx = new Rec();
  let gov!: Governor;
  const c = new SimCore({ sampleRate: RATE, wm, flash: fx, governor: (g) => (gov = new Governor(g)), w: 16 / 9, h: 1, firstVisit: false, healPerStep: o.healPerStep });
  return { c, gov, fx };
}

/** Flood every reachable byte with garbage (at this stage, Feral). */
function fuzz(wm: WorkingMemory, stage: number, seed: number, frac = 0.3): void {
  let s = seed >>> 0;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (const [a, b] of reachRanges(stage, LeashLevel.Feral)) for (let x = a; x < b; x++) if (r() < frac) wm.writeDamage(x, Math.floor(r() * 256));
}

describe('SimCore hook', () => {
  for (const st of [0, 1, 2, 3, 4, 5]) {
    it(`touch and Intents still work at stage ${st} (Feral, fuzzed memory)`, () => {
      const { c, fx } = core();
      c.intent(Intent.setMacro, -1, [Macro.Leash, 1]);
      c.intent(Intent.createPulse, 0, [0, 0, 1]);
      c.runUntil(RATE * 0.5);
      c.corruption.setStage(st);
      fuzz(c.wm, Math.max(1, st), st + 1);
      const t = c.simTime;
      c.intent(Intent.createPulse, t, [0.3, 0.2, 1]);
      c.intent(Intent.createPulsar, t, [-0.4, 0.1, -1]);
      c.intent(Intent.beginMass, t, [0.2, -0.2, 0.03], 0, 9);
      c.intent(Intent.releaseMass, t + RATE * 0.2, [0.2, -0.2, 0.06, 0, 0, 0], 0, 9);
      c.intent(Intent.createSparks, t, [0, 0.3, 0.2, 0.1, 6]);
      c.intent(Intent.setLaw, t, [Law.Viscosity, 0.8]);
      c.intent(Intent.setMacro, t, [Macro.Heat, 0.2]);
      c.intent(Intent.contact, t, [0.1, 0.1, 1, 0]);
      c.runUntil(t + RATE * 4);
      expect(c.world.count(Kind.Pulsar)).toBeGreaterThanOrEqual(1);
      expect(c.world.count(Kind.Mass)).toBeGreaterThanOrEqual(1);
      expect(fx.of(Evt.objectBorn).length).toBeGreaterThanOrEqual(4);
      expect(c.saveState().laws.viscosity).toBeCloseTo(0.8, 2);
      expect(c.saveState().macros.heat).toBeCloseTo(0.2, 2);
      expect(c.corruption.stage).toBe(st);
      const snap = new Float64Array(SNAP_SIZE);
      c.writeSnapshot(snap);
      expect(snap[SH.corruptionStage]).toBe(st);
      for (let i = 0; i < 64; i++) expect(Number.isFinite(snap[i])).toBe(true);
      c.world.forEach((m) => {
        expect(Number.isFinite(m.x) && Number.isFinite(m.y)).toBe(true);
      });
    });
  }

  it('a Cartridge saved during damage is clean', () => {
    const { c } = core();
    c.intent(Intent.setMacro, -1, [Macro.Leash, 1]);
    c.intent(Intent.setLaw, -1, [Law.Gravity, 3]);
    c.intent(Intent.createPulse, 0, [0, 0, 1]);
    c.runUntil(RATE * 0.5);
    const before = JSON.stringify(c.saveState());
    const patches = c.wm.cleanBytes(0x2000, 0x4000);
    c.corruption.setStage(5);
    fuzz(c.wm, 5, 99, 0.5);
    c.runUntil(c.simTime + RATE * 5);
    expect(healingEqualsClean(c.wm)).toBeGreaterThan(100);
    expect(JSON.stringify(c.saveState())).toBe(before);
    expect(Array.from(c.wm.cleanBytes(0x2000, 0x4000))).toEqual(Array.from(patches));
  });

  it('Stress Intent drives the engine and the snapshot', () => {
    const { c } = core();
    c.intent(Intent.createPulse, 0, [0, 0, 1]);
    c.runUntil(RATE * 0.2);
    c.intent(Intent.stress, -1, [1]);
    c.runUntil(c.simTime + RATE);
    const snap = new Float64Array(SNAP_SIZE);
    c.writeSnapshot(snap);
    expect(snap[SH.stress]).toBe(1);
    expect(snap[SH.corruptionStage]).toBe(3);
    expect(c.corruption.stats.writes).toBeGreaterThan(5);
    c.intent(Intent.stress, -1, [0]);
    c.runUntil(c.simTime + RATE * 0.1);
    c.writeSnapshot(snap);
    expect(snap[SH.stress]).toBe(0);
  });

  it('Reseat restores the Clean Image exactly on the next downbeat, with a boot event', () => {
    const { c, fx } = core({ healPerStep: 0 });
    c.intent(Intent.setMacro, -1, [Macro.Leash, 1]);
    c.intent(Intent.createPulse, 0, [0, 0, 1]);
    c.runUntil(RATE * 0.3);
    c.corruption.setStage(5);
    c.runUntil(c.simTime + RATE * 3);
    expect(healingEqualsClean(c.wm)).toBeGreaterThan(300);
    c.corruption.setStage(0);
    c.intent(Intent.reseat, -1, []);
    const db = c.transport.nextDownbeat(c.simTime);
    c.runUntil(db - STEP * 2);
    expect(healingEqualsClean(c.wm)).toBeGreaterThan(300);
    c.runUntil(db + STEP * 2);
    expect(healingEqualsClean(c.wm)).toBe(0);
    expect(c.wm.pins.size).toBe(0);
    expect(fx.of(Evt.boot).length).toBeGreaterThanOrEqual(1);
  });

  it('Style heal multiplier reaches SimCore healing', () => {
    const { c } = core();
    c.wm.writeLegit(STYLE_A + SR.healDiv, encHealMul(0.1));
    for (let a = PATCH_A; a < PATCH_A + 2000; a++) c.wm.writeDamage(a, c.wm.mem[a] ^ 0xff);
    c.runUntil(RATE * 0.25);
    const slow = healingEqualsClean(c.wm);
    const n = core();
    for (let a = PATCH_A; a < PATCH_A + 2000; a++) n.c.wm.writeDamage(a, n.c.wm.mem[a] ^ 0xff);
    n.c.runUntil(RATE * 0.25);
    expect(healingEqualsClean(n.c.wm)).toBeLessThan(slow);
  });
});

describe('POKE marks and healing (20: healing skips a poked byte "until that voice ends")', () => {
  it('a poked byte heals once the voice that poked it stops, and not before', async () => {
    const { TickMachine } = await import('./tick-machine');
    const wm = WorkingMemory.create([], false);
    const tm = new TickMachine(2, wm.mem, wm.poked, 7);
    const addr = programAddr(3) + 200;
    wm.writeDamage(addr, wm.clean![addr] ^ 0x40);
    wm.markPoked(addr);
    (tm as unknown as { pokedSlots: Uint32Array }).pokedSlots[0] = 1 << 3;
    (tm as unknown as { pokedSlots: Uint32Array }).pokedSlots[1] = 1 << 3;
    for (let i = 0; i < 4000; i++) wm.heal(23, 0);
    expect(wm.mem[addr]).not.toBe(wm.clean![addr]);
    tm.stop(0); // another voice's run still holds the slot
    for (let i = 0; i < 4000; i++) wm.heal(23, 0);
    expect(wm.mem[addr]).not.toBe(wm.clean![addr]);
    tm.stop(1);
    for (let i = 0; i < 4000; i++) wm.heal(23, 0);
    expect(wm.mem[addr]).toBe(wm.clean![addr]);
  });
});

describe('Style table damage (on since every legitimate write reads the Clean Image)', () => {
  it('reaches the Style tables at Drift, stage 3, and leaves the Clean Image alone', () => {
    expect(STYLE_TABLE_DAMAGE).toBe(true);
    expect(reachRanges(3, LeashLevel.Drift).some(([a]) => a === STYLE_A)).toBe(true);
    expect(reachRanges(3, LeashLevel.Groove).some(([a]) => a === STYLE_A)).toBe(false);
  });
});
