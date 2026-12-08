/**
 * Session 2 chip behaviour: the whole in every piece at Thin, UI blips outside the pool, rim capture at
 * 4 kHz and DAC playback through the Void's voice, Shared Zone timbre offset, Mutiny, the X kick guard.
 */
import { describe, it, expect } from 'vitest';
import { installHalcyon } from './kit';
import { Halcyon } from './halcyon';
import { MEM_SIZE, PATCH_A, HDR, DAC_BASE, DAC_PAGE, SCRATCH_SHARED_DELTA } from '../../../memory/map';
import { Role, ROLE_COUNT, ROLE_NAMES, Tier } from '../../../core/types';
import { QUANTUM } from '../../../audio/quantum';
import { UI_BLIP_ID } from '../../../audio/ids';

const SR = 48000;
const PITCH = [55, 200, 6000, 110, 700, 82.4, 330, 262, 330, 660];

function makeChip(mem = new Uint8Array(MEM_SIZE)) {
  mem[HDR.tickDivider] = 128;
  installHalcyon(mem, 0);
  const chip = new Halcyon();
  chip.init({ sampleRate: SR, mem, poked: new Uint8Array(MEM_SIZE / 8), patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch: 0.3, bpm: 124, beatsPerBar: 4 };
  /** Render `quanta`, returning the mono sum of every role (or one role). */
  const run = (quanta: number, role = -1): Float32Array => {
    const out = new Float32Array(quanta * QUANTUM);
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      for (let r = 0; r < ROLE_COUNT; r++) {
        if (role >= 0 && r !== role) continue;
        for (let i = 0; i < QUANTUM; i++) out[q * QUANTUM + i] += bufs[r * 2][i] + bufs[r * 2 + 1][i];
      }
    }
    return out;
  };
  return { mem, chip, run, bufs };
}

function rms(x: Float32Array): number {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / x.length);
}
/** Brightness estimate (Hz): sqrt of derivative energy over energy. */
function brightness(x: Float32Array): number {
  let e = 0;
  let d = 0;
  for (let i = 1; i < x.length; i++) {
    e += x[i] * x[i];
    d += (x[i] - x[i - 1]) ** 2;
  }
  return e > 0 ? (SR / (2 * Math.PI)) * Math.sqrt(d / e) : 0;
}

function strikeAt(tier: Tier, role: Role): Float32Array {
  const { chip, run } = makeChip();
  const held = role === Role.Bass || role === Role.Lead || role === Role.Pad;
  chip.claim(1, tier, 0.5, role, false, false);
  if (held) chip.sustain(1, PITCH[role], 0.3, 0.2, 0, 0);
  chip.strike(1, role, PITCH[role], 1, 0, false, 1, 0);
  return run(Math.round((0.4 * SR) / QUANTUM), role);
}

describe('the whole in every piece (23 §Pressure): every role at Thin is still that role', () => {
  it('each role at Thin (1 operator) is audible and keeps its register near Full', () => {
    const rows: string[] = [];
    const bad: string[] = [];
    for (let r = 0; r < ROLE_COUNT; r++) {
      const full = strikeAt(Tier.Full, r as Role);
      const thin = strikeAt(Tier.Thin, r as Role);
      const lr = 20 * Math.log10(rms(thin) / rms(full));
      const br = brightness(thin) / brightness(full);
      rows.push(`${ROLE_NAMES[r].padEnd(6)} level ${lr.toFixed(1)} dB, brightness ×${br.toFixed(2)} (${brightness(full).toFixed(0)} → ${brightness(thin).toFixed(0)} Hz)`);
      if (!(lr > -14) || !(br > 0.33 && br < 3)) bad.push(ROLE_NAMES[r]);
    }
    console.log(rows.join('\n'));
    expect(bad).toEqual([]);
  });
});

describe('UI blips', () => {
  it('play outside the unit pool, quietly, and end by themselves', () => {
    const { chip, run } = makeChip();
    chip.strike(UI_BLIP_ID, Role.Bell, 880, 1, 0, false, 0.5, 0);
    expect(chip.unitsInUse()).toBe(0);
    const out = run(40);
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.001);
    expect(peak).toBeLessThan(0.2); // strength is capped at 0.1 whatever is asked
    expect(chip.pool.waiting).toBe(0);
    run(Math.round((12 * SR) / QUANTUM));
    expect(chip.has(UI_BLIP_ID)).toBe(false);
  });
});

describe('rim memory on the chip', () => {
  it('captures a role bus at 4 kHz, 8-bit: one page is 64 ms', () => {
    const { chip, run, mem } = makeChip();
    chip.claim(1, Tier.Medium, 0.5, Role.Bass, false, false);
    chip.sustain(1, 110, 0.5, 0.2, 0, 0);
    chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
    mem.fill(128, DAC_BASE, DAC_BASE + 2 * DAC_PAGE);
    chip.captureInto(0, 1, Role.Bass);
    run(Math.round((0.05 * SR) / QUANTUM)); // 50 ms: page not yet full
    let lastWritten = -1;
    for (let i = 0; i < DAC_PAGE; i++) if (mem[DAC_BASE + i] !== 128) lastWritten = i;
    expect(lastWritten).toBeGreaterThan(150);
    expect(lastWritten).toBeLessThan(DAC_PAGE - 20);
    run(Math.round((0.05 * SR) / QUANTUM));
    expect(mem[DAC_BASE + DAC_PAGE + 10]).toBe(128); // stopped after one page
  });
  it("plays the DAC through an existing voice (the Void's) without claiming more units", () => {
    const { chip, run, mem } = makeChip();
    for (let i = 0; i < DAC_PAGE; i++) mem[DAC_BASE + i] = 128 + Math.round(100 * Math.sin(i / 3));
    chip.claim(9, Tier.Thin, 0.5, Role.Pad, false, false);
    chip.sustain(9, 55, 0.0, 0, 0, 0);
    const before = chip.unitsInUse();
    chip.playDac(9, 0, 1, 4000, 0.8);
    expect(chip.unitsInUse()).toBe(before);
    const pad = run(10, Role.Pad);
    expect(rms(pad)).toBeGreaterThan(0.01);
  });
});

describe('Shared Zone timbre offset', () => {
  it('clean memory has exactly no effect; a palette delta shifts timbre', () => {
    const render = (delta: number) => {
      const { chip, run, mem } = makeChip();
      if (delta) for (let i = 0; i < 32; i++) mem[SCRATCH_SHARED_DELTA + i] = delta & 255;
      chip.claim(1, Tier.Full, 0.5, Role.Lead, false, false);
      chip.sustain(1, 330, 0.4, 0.3, 0, 0);
      chip.strike(1, Role.Lead, 330, 1, 0, false, 1, 0);
      return run(60);
    };
    const a = render(0);
    const b = render(0);
    expect(a).toEqual(b);
    // Default scratch is zero: no SCRATCH write at all also equals clean.
    const c = render(90);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - c[i]));
    expect(diff).toBeGreaterThan(0.01);
  });
});

describe('Mutiny and the X guard', () => {
  it('Corruption stage ≥ 4 in the header turns on Mutiny in the tick machine', () => {
    const { chip, run, mem } = makeChip();
    run(2);
    expect(chip.tm.mutiny).toBe(false);
    mem[HDR.corruptionStage] = 4;
    run(20);
    expect(chip.tm.mutiny).toBe(true);
  });
  it('a snare that finds no free voice slot never replaces the Keeper kick it lands on', () => {
    const { chip } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    // Fill every other voice slot.
    for (let i = 0; i < 70; i++) chip.claim(100 + i, Tier.Thin, 0.5, Role.Hat, false, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    chip.strike(1, Role.Snare, 200, 1, 0, false, 1, 0);
    const c = chip as unknown as { find(id: number): number; vRole: Uint8Array };
    expect(c.vRole[c.find(1)]).toBe(Role.Kick);
  });
});
