import { describe, it, expect } from 'vitest';
import { installHalcyon, RECIPES } from './kit';
import { H_HEADER, H_ROLEMAP, HH } from './layout';
import { Halcyon } from './halcyon';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier } from '../../../core/types';
import { RH, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_VOICES_BASE, VF, UnitFlag, REPORT_UNIT_FLAGS_BASE } from '../../../core/protocol';
import { OfflineRenderer, hashRender, scan } from '../../../audio/offline';
import { QUANTUM } from '../../../audio/quantum';

const SR = 48000;

function makeChip() {
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128; // as WorkingMemory.create does (1× tick rate)
  installHalcyon(mem, 0);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Halcyon();
  chip.init({ sampleRate: SR, mem, poked, patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch: 0.3, bpm: 124, beatsPerBar: 4 };
  const run = (quanta: number) => {
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
    }
  };
  return { mem, chip, run, bufs };
}

describe('Halcyon ROM install', () => {
  it('writes header, tables, kits and the 10 role recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installHalcyon(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + H_HEADER + HH.magic]).toBe(0x48);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + H_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 6).some((b) => b !== 0)).toBe(true);
      }
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installHalcyon(rom, 0);
    const tm = new TickMachine(1, rom, new Uint8Array(MEM_SIZE / 8));
    for (let r = 0; r < 10; r++) {
      tm.start(0, programSlotFor(0, r));
      let t = 0;
      for (; t < 400 && tm.state[0] === TState.Running; t++) tm.tick(0);
      const holds = RECIPES[r].release !== undefined;
      if (holds) {
        expect(tm.state[0], `role ${r} holds`).toBe(TState.Running);
        tm.release(0);
        let u = 0;
        for (; u < 200 && tm.state[0] !== TState.Ended; u++) tm.tick(0);
        expect(tm.state[0], `role ${r} ends after release`).toBe(TState.Ended);
      } else {
        expect(tm.state[0], `role ${r} ends`).toBe(TState.Ended);
        expect(t).toBeLessThan(80);
      }
    }
  });
});

describe('Halcyon voices', () => {
  it('the Keeper kick holds 3 operators (op 4 dropped) and is never shared', () => {
    const { chip, run } = makeChip();
    for (let i = 0; i < 30; i++) chip.claim(100 + i, Tier.Full, 0, Role.Bass, false, false);
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    run(200);
    const rep = new Float64Array(REPORT_SIZE);
    const n = chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    let keeperUnits = 0;
    for (let u = 0; u < 23; u++) {
      if (rep[REPORT_UNITS_BASE + u] === 1) {
        keeperUnits++;
        expect(rep[REPORT_UNIT_FLAGS_BASE + u] & UnitFlag.Keeper).toBeTruthy();
        expect(rep[REPORT_UNIT_FLAGS_BASE + u] & UnitFlag.Sharing).toBeFalsy();
      }
    }
    expect(keeperUnits).toBe(3);
    expect(n).toBeGreaterThan(20);
    expect(rep[RH.pressure]).toBeGreaterThanOrEqual(2);
  });

  it('a one-shot is released when its recipe ENDs; a held voice keeps its units', () => {
    const { chip, run } = makeChip();
    chip.claim(5, Tier.Medium, 0, Role.Bell, false, false);
    chip.strike(5, Role.Bell, 880, 1, 0, false, 1, 0);
    chip.claim(6, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(6, 110, 0.05, 0.2, 0, 0);
    chip.strike(6, Role.Bass, 110, 1, 0, false, 1, 0);
    chip.strike(6, Role.Kick, 55, 1, 0, false, 1, 0); // collision recipe on the held voice
    run(Math.ceil((2 * SR) / QUANTUM));
    expect(chip.has(5)).toBe(false);
    expect(chip.has(6)).toBe(true);
    expect(chip.unitsInUse()).toBe(4);
    chip.release(6);
    run(Math.ceil((1.5 * SR) / QUANTUM));
    expect(chip.has(6)).toBe(false);
    expect(chip.unitsInUse()).toBe(0);
  });

  it('the anchor X: kick on the Keeper plus a snare on a borrowed unit (or Noise alone)', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    chip.strike(1, Role.Snare, 196, 1, 0, false, 1, 0);
    run(2);
    expect(chip.voiceCount()).toBe(2);
    expect(chip.unitsInUse()).toBe(4);
    run(200);
    expect(chip.voiceCount()).toBe(1);
    expect(chip.unitsInUse()).toBe(3);
  });

  it('couple: one voice FM-modulates the other', () => {
    const render = (couple: boolean) => {
      const { chip, run, bufs } = makeChip();
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(1, 110, 0.4, 0.3, 0, 0);
      chip.claim(2, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(2, 147, 0.4, 0.3, 0, 0);
      chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
      chip.strike(2, Role.Bass, 147, 1, 0, false, 1, 0);
      if (couple) chip.couple(1, 2, 1, 0.5);
      let h = 0;
      for (let q = 0; q < 40; q++) {
        run(1);
        for (let i = 0; i < QUANTUM; i++) h = (h * 31 + Math.round(bufs[Role.Bass * 2][i] * 1e4)) | 0;
      }
      return h;
    };
    expect(render(true)).not.toBe(render(false));
  });
});

describe('Halcyon tables are live data', () => {
  const loopHash = (mut?: (mem: Uint8Array) => void) => {
    const r = new OfflineRenderer();
    if (mut) mut(r.wm.mem);
    r.writer.claim(0, 1, Tier.Full, 1, Role.Kick, false, false);
    for (let k = 0; k < 4; k++) r.writer.strike(r.at(k * 0.25), 1, Role.Kick, 55, 1, 0, false);
    const { left, right } = r.render(1);
    expect(scan(left, right).nonFinite).toBe(0);
    return hashRender(left, right);
  };
  it('Address Slip: a kick wearing the hat patch sounds different, and still valid', () => {
    expect(loopHash((m) => (m[PATCH_A + H_ROLEMAP + Role.Kick] = Role.Hat))).not.toBe(loopHash());
  });
  it('the three kits are different', () => {
    const h = [0, 1, 2].map((k) => loopHash((m) => (m[PATCH_A + H_HEADER + HH.kit] = k)));
    expect(new Set(h).size).toBe(3);
  });
  it('the 50 Hz "PAL" switch changes the recipe timing', () => {
    expect(loopHash((m) => (m[PATCH_A + H_HEADER + HH.tickMode] = 200))).not.toBe(loopHash());
  });
});

void VF;
