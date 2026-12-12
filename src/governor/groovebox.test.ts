/** Session 3 Governor: Dimensions live, pins, Threshold, kits, the Dice and the Flight Plan (through SimCore). */
import { describe, it, expect } from 'vitest';
import { Evt, Intent, Op, SH, SNAP_SIZE } from '../core/protocol';
import { Gravity, Law, Macro, SoundChipId, VideoChipId } from '../core/types';
import type { FlashWriter, RequestWriter } from '../core/sim-contract';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults, L } from '../memory/tables';
import { decUnit } from '../memory/decode';
import { PALETTE_BASE, PALETTE_BYTES } from '../memory/map';
import { installPalettes } from '../chips/video/palette';
import { SimCore, type CartridgeState } from '../world/sim-core';
import { builtChips, dimensionBySlot } from '../data/dimensions';
import { Governor, OP_SET_KIT, PIN } from './governor';
import { romInstallers } from './rom';
import { readMusic } from './tables';
import { DiceScope } from './dice';
import { soundChipRanges } from '../chips/sound';
import { PATCH_A } from '../memory/map';

const SR = 48000;

class Rec implements RequestWriter, FlashWriter {
  sys: { time: number; op: number; f: number[] }[] = [];
  events: { type: number; time: number; a: number; b: number }[] = [];
  levels: { time: number; role: number; level: number }[] = [];
  claim() {}
  strike() {}
  sustain() {}
  couple() {}
  release() {}
  setLevel(time: number, role: number, level: number) {
    this.levels.push({ time, role, level });
  }
  system(time: number, op: number, _id: number, ...f: number[]) {
    this.sys.push({ time, op, f });
  }
  flash() {}
  event(type: number, time: number, _x: number, _y: number, _s: number, _id: number, a: number, b: number) {
    this.events.push({ type, time, a, b });
  }
  of(op: number) {
    return this.sys.filter((s) => s.op === op);
  }
}

/** Every chip that's built: both rows of the Bay as they land (28). A second-row id that isn't built is never rolled. */
const allChips = builtChips;

function setup(avail?: (k: 'sound' | 'video', id: number) => boolean) {
  const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], false);
  const rec = new Rec();
  const core = new SimCore({ sampleRate: SR, wm, requests: rec, flash: rec, governor: (o) => new Governor({ ...o, chipAvailable: avail }), w: 16 / 9, h: 1, firstVisit: false });
  core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  core.runUntil(SR * 0.05);
  const gov = core.governor as Governor;
  const tr = core.transport;
  const snap = () => {
    const f = new Float64Array(SNAP_SIZE);
    core.writeSnapshot(f);
    return f;
  };
  return { wm, rec, core, gov, tr, snap };
}

describe('Dimensions live', () => {
  it('loads on the next downbeat: chips timed on it, palette 0 from the slot, kit sent', () => {
    const { core, gov, tr, rec, wm } = setup(allChips);
    const t = tr.sampleAtBeat(1.3);
    core.intent(Intent.loadDimension, t, [1]); // Coin Slot: Sparrow + Silt
    core.runUntil(tr.sampleAtBeat(3.9));
    expect(gov.dimension).toBe(5);
    core.runUntil(tr.sampleAtBeat(4) + 900);
    expect(gov.dimension).toBe(1);
    const bar = tr.sampleAtBeat(4);
    const inst = rec.of(Op.installChip).at(-1)!;
    expect(inst.time).toBeCloseTo(bar, 0);
    expect(inst.f.slice(0, 2)).toEqual([0, SoundChipId.Sparrow]);
    expect(rec.events.find((e) => e.type === Evt.chipSwapped && e.a === 2)!.b).toBe(VideoChipId.Silt);
    expect(rec.events.find((e) => e.type === Evt.chipSwapped && e.a === 0)!.time).toBeCloseTo(bar, 0);
    expect(rec.of(OP_SET_KIT).at(-1)!.time).toBeCloseTo(bar, 0);
    // Palette 0 is palette slot 1, in the Clean Image too.
    const p0 = wm.mem.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES);
    expect(p0).toEqual(wm.clean!.slice(PALETTE_BASE + PALETTE_BYTES, PALETTE_BASE + 2 * PALETTE_BYTES));
    expect(wm.clean!.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES)).toEqual(p0);
  });
  it('unbuilt chips fall back to Halcyon + Nebula', () => {
    const { core, tr, rec } = setup(); // default availability: Halcyon + Nebula
    core.intent(Intent.loadDimension, -1, [1]);
    core.runUntil(tr.sampleAtBeat(4.5));
    expect(rec.of(Op.installChip).length).toBe(0); // Sparrow + Silt → Halcyon + Nebula: no change
  });
  it('a pinned chip stays; the others go to the Dimension defaults', () => {
    const { core, gov, tr, snap } = setup(allChips);
    core.intent(Intent.pinChip, -1, [0, 1]);
    core.intent(Intent.loadDimension, -1, [1]);
    core.runUntil(tr.sampleAtBeat(4.5));
    expect(gov.soundChips.soundA).toBe(SoundChipId.Halcyon);
    expect(gov.soundChips.video).toBe(VideoChipId.Silt);
    expect(snap()[SH.pinned]).toBe(PIN.soundA);
    expect(snap()[SH.video]).toBe(VideoChipId.Silt);
    core.intent(Intent.pinChip, -1, [0, 0]);
    core.intent(Intent.loadDimension, -1, [1]);
    core.runUntil(tr.sampleAtBeat(8.5));
    expect(gov.soundChips.soundA).toBe(SoundChipId.Sparrow);
  });
  it('a hot-swap lands on the next downbeat', () => {
    const { core, gov, tr, rec } = setup(allChips);
    core.intent(Intent.installChip, tr.sampleAtBeat(1), [2, VideoChipId.Glyph]);
    core.runUntil(tr.sampleAtBeat(3.5));
    expect(gov.soundChips.video).toBe(VideoChipId.Nebula);
    core.runUntil(tr.sampleAtBeat(4.5));
    expect(gov.soundChips.video).toBe(VideoChipId.Glyph);
    expect(rec.events.find((e) => e.type === Evt.chipSwapped)!.time).toBeCloseTo(tr.sampleAtBeat(4), 0);
  });
  it('setKit sends the kit to the chip on the next beat', () => {
    const { core, gov, tr, rec, snap } = setup();
    core.intent(Intent.setKit, tr.sampleAtBeat(1.2), [2]);
    core.runUntil(tr.sampleAtBeat(2.1));
    expect(rec.of(OP_SET_KIT).at(-1)).toMatchObject({ f: [0, 2] }); // socket A, kit 2
    expect(rec.of(OP_SET_KIT).at(-1)!.time).toBeCloseTo(tr.sampleAtBeat(2), 0);
    expect(gov.kit).toBe(2);
    expect(snap()[SH.kit]).toBe(2);
  });
});

describe('Threshold', () => {
  it('Taboos are off only between 0.4 and 0.6', () => {
    const { core, wm, tr } = setup();
    core.intent(Intent.setThresholdPair, -1, [5, 14]); // House (keepKick) ↔ Footwork
    const at = (v: number) => {
      core.intent(Intent.setMacro, -1, [Macro.Threshold, v]);
      core.runUntil(core.simTime + 2 * (SR / 60));
      return readMusic(wm.mem).taboos;
    };
    core.runUntil(tr.sampleAtBeat(4.2));
    expect(at(0.3)).not.toBe(0);
    expect(at(0.42)).toBe(0);
    expect(at(0.58)).toBe(0);
    expect(at(0.62)).not.toBe(0);
  });
  it('different chips: the far one is seated on the next bar with no units, and the pips cross as Threshold moves', () => {
    const { core, gov, tr, snap } = setup(allChips);
    core.intent(Intent.setThresholdPair, -1, [5, 1]); // Halcyon ↔ Sparrow
    core.runUntil(tr.sampleAtBeat(4.2));
    expect([snap()[SH.thresholdA], snap()[SH.thresholdB]]).toEqual([5, 1]);
    expect(gov.soundChips).toMatchObject({ soundA: SoundChipId.Halcyon, soundB: SoundChipId.Sparrow, splitA: 23 });
    core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.7]);
    core.runUntil(tr.sampleAtBeat(8.2));
    // No swap at the flip: the same two chips, seven tenths of the pips across.
    expect(gov.soundChips).toMatchObject({ soundA: SoundChipId.Halcyon, soundB: SoundChipId.Sparrow });
    expect(gov.soundChips.splitA).toBe(7);
  });
});

describe('the Dice', () => {
  it('applies on the next downbeat, never touches the Leash, and undoes once (kit resent)', () => {
    const { core, wm, tr, rec } = setup();
    const leash = wm.mem[L.leash];
    const before = wm.mem.slice(0x100, 0x1200);
    core.intent(Intent.roll, -1, [DiceScope.All]);
    core.runUntil(tr.sampleAtBeat(3.9));
    expect(wm.mem.slice(0x100, 0x1200)).toEqual(before);
    core.runUntil(tr.sampleAtBeat(4.2));
    expect(wm.mem.slice(0x100, 0x1200)).not.toEqual(before);
    expect(wm.mem[L.leash]).toBe(leash);
    const kits = rec.of(OP_SET_KIT).length;
    core.intent(Intent.roll, -1, [DiceScope.Undo]);
    core.runUntil(core.simTime + SR / 60);
    expect(wm.mem.slice(0x100, 0x1200)).toEqual(before);
    expect(rec.of(OP_SET_KIT).length).toBe(kits + 1);
    expect((core.governor as Governor).undoRoll(0)).toBe(false); // only once
  });
});

describe('Dice CHIP with a Daughterboard', () => {
  it('a seated, unpinned Sound B gets a new chip on the downbeat, never an empty socket; a pinned one stays', () => {
    const { core, gov, tr } = setup(allChips);
    core.intent(Intent.installChip, -1, [1, SoundChipId.Sparrow, 9]);
    core.runUntil(tr.sampleAtBeat(4.2));
    expect(gov.soundChips).toMatchObject({ soundA: SoundChipId.Halcyon, soundB: SoundChipId.Sparrow, splitA: 9 });
    for (let i = 0; i < 6; i++) {
      const before = { ...gov.soundChips };
      core.intent(Intent.roll, -1, [DiceScope.Chip]);
      core.runUntil(tr.nextDownbeat(core.simTime) + 10);
      const c = gov.soundChips;
      expect(c.soundB).toBeGreaterThanOrEqual(0);
      expect(c.soundB).not.toBe(c.soundA);
      expect(c.soundA).not.toBe(before.soundA);
      expect(c.splitA).toBe(9);
    }
    const b = gov.soundChips.soundB;
    core.intent(Intent.pinChip, -1, [1, 1]);
    core.intent(Intent.roll, -1, [DiceScope.Chip]);
    core.runUntil(tr.nextDownbeat(core.simTime) + 10);
    expect(gov.soundChips.soundB).toBe(b);
    expect(gov.soundChips.soundA).not.toBe(b);
  });
});

describe('Flight Plan', () => {
  it('steps on bar lines, fills SH.flightStep, emits Evt.flightStep and crossfades numbers over one bar', () => {
    const { core, gov, tr, rec, wm, snap } = setup();
    core.intent(Intent.setFlightPlanStep, -1, [0, 12, 2]); // Dubstep, 2 bars
    core.intent(Intent.setFlightPlanStep, -1, [1, 23, 1]); // Deep Field, 1 bar
    core.intent(Intent.flightPlanControl, -1, [1]); // play once
    core.runUntil(tr.sampleAtBeat(3.9));
    expect(snap()[SH.flightStep]).toBe(-1);
    core.runUntil(tr.sampleAtBeat(4) + 10);
    expect(gov.dimension).toBe(12);
    expect(snap()[SH.flightStep]).toBe(0);
    expect(rec.events.find((e) => e.type === Evt.flightStep)).toMatchObject({ a: 0, b: 12 });
    // Nursery viscosity 0.35 → Dubstep 0.6 glides over the bar.
    const visc0 = decUnit(wm.mem[L.viscosity]);
    expect(visc0).toBeLessThan(0.4);
    const bar2 = tr.nextDownbeat(core.simTime);
    core.runUntil((core.simTime + bar2) / 2);
    const mid = decUnit(wm.mem[L.viscosity]);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.55);
    core.runUntil(bar2 + 10);
    expect(decUnit(wm.mem[L.viscosity])).toBeCloseTo(0.6, 2);
    expect(gov.dimension).toBe(12);
    core.runUntil(tr.nextDownbeat(core.simTime) + 10); // bar 3 → step 2
    expect(gov.dimension).toBe(23);
    expect(rec.events.filter((e) => e.type === Evt.flightStep).map((e) => e.b)).toEqual([12, 23]);
    core.runUntil(tr.nextDownbeat(core.simTime) + 10); // played once: done
    expect(snap()[SH.flightStep]).toBe(-1);
    expect(gov.dimension).toBe(23);
    expect(core.saveState().flightPlan).toEqual({ steps: [[12, 2], [23, 1]], loop: false });
  });
  it('edits: slot 0 deletes; clear empties; restore keeps the plan without playing it', () => {
    const { core, gov } = setup();
    core.intent(Intent.setFlightPlanStep, -1, [0, 3, 4]);
    core.intent(Intent.setFlightPlanStep, -1, [5, 7, 2]); // past the end → appended
    core.intent(Intent.setFlightPlanStep, -1, [0, 0, 0]);
    core.runUntil(core.simTime + SR / 60);
    expect(gov.flightPlanState).toEqual({ steps: [[7, 2]], loop: false });
    core.intent(Intent.flightPlanControl, -1, [3]);
    core.runUntil(core.simTime + SR / 60);
    expect(gov.flightPlanState).toBeNull();
    const b = setup();
    b.core.restoreState({ ...core.saveState(), flightPlan: { steps: [[9, 4]], loop: true } });
    expect(b.gov.flightPlanState).toEqual({ steps: [[9, 4]], loop: true });
    expect(b.gov.flightStep).toBe(-1);
  });
});

describe('Cartridge chips', () => {
  it('saveState carries chips with pins; restoreState before the first touch reinstalls them', () => {
    const a = setup(allChips);
    a.core.intent(Intent.pinChip, -1, [2, 1]);
    a.core.intent(Intent.installChip, -1, [2, VideoChipId.Glyph]);
    a.core.runUntil(a.tr.sampleAtBeat(4.5));
    const st = a.core.saveState();
    expect(st.chips).toEqual({ sound: [{ id: 0, revision: 1, pinned: false }], video: { id: VideoChipId.Glyph, revision: 1, pinned: true }, split: 16 });
    const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], false);
    const core = new SimCore({ sampleRate: SR, wm, governor: (o) => new Governor({ ...o, chipAvailable: allChips }), firstVisit: false });
    core.restoreState(st);
    const gov = core.governor as Governor;
    expect(gov.soundChips.video).toBe(VideoChipId.Glyph);
    expect(gov.pinned).toBe(PIN.video);
    expect(dimensionBySlot(gov.dimension).slot).toBe(5);
  });
});

describe('Slow Epoch drift', () => {
  it('closes the bus filter gently across the arc and opens it again; role levels are left alone', () => {
    const { core, tr, rec } = setup();
    core.intent(Intent.loadDimension, -1, [6]); // Techno: Slow
    core.runUntil(tr.sampleAtBeat(4.2));
    const bpb = tr.beatsPerBar;
    core.runUntil(tr.sampleAtBeat(bpb * (23 + 12)));
    const hz = rec.of(Op.busTone).map((e) => e.f[0]);
    expect(hz.length).toBeGreaterThan(5);
    expect(Math.min(...hz)).toBeLessThan(3000); // mid-arc
    expect(Math.min(...hz)).toBeGreaterThanOrEqual(2500);
    for (let i = 1; i < hz.length; i++) expect(Math.abs(Math.log2(hz[i] / hz[i - 1]))).toBeLessThan(1); // gradual
    expect(rec.levels.filter((l) => l.role === 2).every((l) => l.level === 1)).toBe(true);
    core.runUntil(tr.sampleAtBeat(bpb * (23 * 2 + 1)));
    expect(rec.of(Op.busTone).at(-1)!.f[0]).toBeGreaterThan(15000); // open again at the arc's end
  }, 60_000);
});

describe('Dice Undo before the downbeat', () => {
  it('cancels the pending roll: it never lands, and the undo of the roll before it stays available', () => {
    const { core, gov, tr, wm } = setup();
    const govBytes = () => wm.clean!.slice(0x1000, 0x1fff).join();
    const before = govBytes();
    core.intent(Intent.roll, tr.sampleAtBeat(0.5), [DiceScope.Scale]);
    core.runUntil(tr.sampleAtBeat(4.2)); // landed: an undo is stored
    const stored = (gov as unknown as { undo: unknown }).undo;
    expect(stored).not.toBeNull();
    const afterFirst = govBytes();
    core.intent(Intent.roll, tr.sampleAtBeat(4.5), [DiceScope.Scale]);
    core.intent(Intent.roll, tr.sampleAtBeat(4.6), [DiceScope.Undo]);
    core.runUntil(tr.sampleAtBeat(8.2));
    expect(govBytes()).toBe(afterFirst); // the second roll never landed
    expect((gov as unknown as { undo: unknown }).undo).toBe(stored); // the first roll's undo wasn't spent
    core.intent(Intent.roll, tr.sampleAtBeat(8.5), [DiceScope.Undo]);
    core.runUntil(tr.sampleAtBeat(8.6));
    expect(govBytes()).toBe(before);
  }, 60_000);
});

describe('Threshold moves the palette', () => {
  it('palette 0 blends the pair from the Clean Image, undamaged by Working Memory', () => {
    const { core, tr, wm } = setup();
    core.runUntil(tr.sampleAtBeat(1));
    const pa = wm.clean!.slice(PALETTE_BASE + 5 * PALETTE_BYTES, PALETTE_BASE + 6 * PALETTE_BYTES);
    const pb = wm.clean!.slice(PALETTE_BASE + 19 * PALETTE_BYTES, PALETTE_BASE + 20 * PALETTE_BYTES);
    core.intent(Intent.setThresholdPair, tr.sampleAtBeat(1), [5, 19]);
    core.intent(Intent.setMacro, tr.sampleAtBeat(1), [Macro.Threshold, 0.5]);
    // Damage the source palettes in Working Memory only: the blend must not see it.
    wm.mem.fill(255, PALETTE_BASE + 5 * PALETTE_BYTES, PALETTE_BASE + 6 * PALETTE_BYTES);
    core.runUntil(tr.sampleAtBeat(1.5));
    const t = decUnit(wm.clean![L.threshold]);
    for (let i = 0; i < PALETTE_BYTES; i++) expect(wm.clean![PALETTE_BASE + i]).toBe(Math.round(pa[i] + (pb[i] - pa[i]) * t));
    expect(wm.mem[PALETTE_BASE]).toBe(wm.clean![PALETTE_BASE]);
  }, 60_000);
});

describe('rule 9: damage never reaches the Clean Image', () => {
  it('Threshold blends, Dice undo and Flight Plan crossfades read the Clean Image, not damaged Working Memory', () => {
    const run = (damage: boolean) => {
      const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], false);
      const core = new SimCore({ sampleRate: SR, wm, governor: (o) => new Governor(o), w: 16 / 9, h: 1, firstVisit: false, healPerStep: 0 });
      let seed = 99;
      const hit = () => {
        if (!damage) return;
        for (let a = 0x100; a < 0x1000; a++) {
          seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
          wm.writeDamage(a, seed >>> 24);
        }
      };
      const tr = core.transport;
      const go = (beat: number) => {
        while (core.simTime < tr.sampleAtBeat(beat)) {
          hit();
          core.runUntil(Math.min(tr.sampleAtBeat(beat), core.simTime + SR / 4));
        }
      };
      core.intent(Intent.contact, 0, [0, 0, 1, 0]);
      go(1);
      core.intent(Intent.setThresholdPair, -1, [14, 15]);
      core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.3]);
      go(5);
      core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.7]);
      go(9);
      core.intent(Intent.roll, -1, [DiceScope.All]);
      go(13);
      core.intent(Intent.roll, -1, [DiceScope.Undo]);
      go(14);
      core.intent(Intent.setFlightPlanStep, -1, [0, 12, 1]);
      core.intent(Intent.setFlightPlanStep, -1, [1, 3, 1]);
      core.intent(Intent.flightPlanControl, -1, [2]);
      go(30);
      return { clean: wm.clean!.slice(0, 0xd700), damaged: wm.countDamage() };
    };
    const ok = run(false);
    const hit = run(true);
    expect(hit.damaged).toBeGreaterThan(1000); // the damage was really there
    expect(hit.clean).toEqual(ok.clean); // …and none of it was laundered into the Clean Image
  }, 60_000);
});

describe('A sound chip swap without shared memory', () => {
  it("the Sim's own live memory takes the new tables and the chip's edits: its memorySync is what the host ends up with", () => {
    const { core, wm, tr } = setup(allChips);
    core.intent(Intent.installChip, -1, [0, SoundChipId.Sparrow]);
    core.runUntil(tr.sampleAtBeat(4.5));
    core.intent(Intent.chipEdit, -1, [PATCH_A + 1, 77]);
    core.intent(Intent.installChip, -1, [0, SoundChipId.Halcyon]);
    core.runUntil(tr.sampleAtBeat(8.5));
    core.intent(Intent.installChip, -1, [0, SoundChipId.Sparrow]);
    core.runUntil(tr.sampleAtBeat(12.5));
    expect(wm.mem[PATCH_A + 1]).toBe(77);
    const clean = wm.clean!;
    for (const [a, b] of soundChipRanges(0)) expect(wm.mem.slice(a, b).join()).toBe(clean.slice(a, b).join());
  });
  it('with shared memory the Sim still leaves live memory to the host', () => {
    const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], true);
    const core = new SimCore({ sampleRate: SR, wm, governor: (o) => new Governor({ ...o, chipAvailable: allChips }), w: 16 / 9, h: 1, firstVisit: false });
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.05);
    core.intent(Intent.installChip, -1, [0, SoundChipId.Sparrow]);
    core.runUntil(core.transport.sampleAtBeat(4.01));
    let differ = 0; // healing may land a few of the new bytes early
    for (const [a, b] of soundChipRanges(0)) for (let i = a; i < b; i++) if (wm.mem[i] !== wm.clean![i]) differ++;
    expect(differ).toBeGreaterThan(100);
  });
});

describe('A saved Threshold pair on restore', () => {
  /** A session with a pair, then everything a player can change on top of it. */
  function played(threshold = 0.25) {
    const a = setup(allChips);
    a.core.intent(Intent.setThresholdPair, -1, [5, 9]);
    a.core.intent(Intent.setMacro, -1, [Macro.Threshold, threshold]);
    a.core.runUntil(a.tr.sampleAtBeat(4.5)); // the pair's bar line has passed
    a.core.intent(Intent.roll, -1, [DiceScope.All]);
    a.core.runUntil(a.tr.sampleAtBeat(8.5));
    a.core.intent(Intent.installChip, -1, [0, SoundChipId.Sparrow]); // hand-seated, not pinned
    a.core.runUntil(a.tr.sampleAtBeat(12.5));
    a.core.intent(Intent.setTempo, -1, [140]);
    a.core.intent(Intent.setSwing, -1, [61]);
    a.core.intent(Intent.setLaw, -1, [Law.Gravity, Gravity.Well]);
    a.core.intent(Intent.setLaw, -1, [Law.Viscosity, 0.77]);
    a.core.intent(Intent.setKey, -1, [7, 3]);
    a.core.runUntil(a.tr.sampleAtBeat(16.5));
    return a;
  }
  function reopen(st: CartridgeState) {
    const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], false);
    const rec = new Rec();
    const core = new SimCore({ sampleRate: SR, wm, requests: rec, flash: rec, governor: (o) => new Governor({ ...o, chipAvailable: allChips }), w: 16 / 9, h: 1, firstVisit: false });
    core.restoreState(st);
    core.intent(Intent.contact, 0, [0, 0, 1, 0]);
    core.runUntil(SR * 0.05);
    return { wm, rec, core, gov: core.governor as Governor, tr: core.transport };
  }
  const kept = (s: CartridgeState) => ({ ...s, ghosts: undefined, flightPlan: undefined, patchEdits: undefined });

  it.each([0.25, 0.75])('survives several bars untouched at Threshold %f: tempo, law, rolled Style, key, chip, palette', (threshold) => {
    const a = played(threshold);
    const st = a.core.saveState();
    const palette = a.wm.clean!.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES);
    expect(st.tempo!.bpm).toBe(140);
    const b = reopen(st);
    b.core.runUntil(b.tr.sampleAtBeat(b.tr.beatsPerBar * 4 + 0.5));
    expect(kept(b.core.saveState())).toEqual(kept(st));
    expect(b.gov.soundChips.soundA).toBe(SoundChipId.Sparrow);
    expect(b.gov.thresholdA).toBe(5);
    expect(b.gov.thresholdB).toBe(9);
    expect(b.wm.clean!.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES)).toEqual(palette);
  }, 60_000);

  it('moving Threshold afterwards morphs from the restored Styles, exactly as the live session does', () => {
    const a = played();
    const b = reopen(a.core.saveState());
    const clean = (wm: WorkingMemory) => wm.clean!.slice(0x1000, 0x1fff).join();
    for (const core of [a.core, b.core]) {
      core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.4]);
      core.runUntil(core.simTime + SR / 10);
    }
    expect(clean(b.wm)).toBe(clean(a.wm)); // numbers moved, and to the same place
    expect(readMusic(b.wm.clean!).bpm).not.toBe(140);
    expect(b.wm.clean!.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES)).toEqual(a.wm.clean!.slice(PALETTE_BASE, PALETTE_BASE + PALETTE_BYTES));
    // Past the flip: B's choices and chips land on the next bar line, for both.
    for (const s of [a, b]) {
      s.core.intent(Intent.setMacro, -1, [Macro.Threshold, 0.9]);
      s.core.runUntil(s.tr.sampleAtBeat(Math.floor(s.tr.beatAt(s.core.simTime) / s.tr.beatsPerBar + 1) * s.tr.beatsPerBar + 0.5));
    }
    expect(clean(b.wm)).toBe(clean(a.wm));
    expect(b.gov.soundChips).toEqual(a.gov.soundChips);
  }, 60_000);

  it('an old Cartridge with a pair and no overrides still loads and morphs from its own Style A', () => {
    const live = setup(allChips);
    live.core.intent(Intent.setThresholdPair, -1, [3, 9]);
    live.core.runUntil(live.tr.sampleAtBeat(4.5));
    const st = live.core.saveState();
    const b = reopen({ ...st, dimension: { slot: st.dimension.slot } });
    expect(b.gov.thresholdA).toBe(3);
    expect(b.wm.clean!.slice(0x100, 0x100 + 64)).toEqual(live.wm.clean!.slice(0x100, 0x100 + 64));
  }, 60_000);
});
