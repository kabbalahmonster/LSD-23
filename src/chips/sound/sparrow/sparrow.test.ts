import { describe, it, expect } from 'vitest';
import { installSparrow, RECIPES, KITS_DATA } from './kit';
import { S_HEADER, S_ROLEMAP, SHH, S_PATCHES, S_PATCH_BYTES, SPF, CHEERFUL, dInterval } from './layout';
import { Sparrow, NOISE_ID, SPARROW_DESC } from './sparrow';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, Pressure } from '../../../core/types';
import { RH, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_VOICES_BASE } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { OfflineRenderer, scan } from '../../../audio/offline';
import { installLawDefaults } from '../../../memory/tables';
import { LIMITER_CEILING } from '../../../safety/limiter';

const SR = 48000;

function makeChip(crunch = 0.3) {
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  installSparrow(mem, 0);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Sparrow();
  chip.init({ sampleRate: SR, mem, poked, patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch, bpm: 120, beatsPerBar: 4 };
  /** Render `quanta`, returning per-role peak and the summed mono signal. */
  const run = (quanta: number, keep = false) => {
    const peak = new Array<number>(10).fill(0);
    const mono = keep ? new Float32Array(quanta * QUANTUM) : null;
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      for (let r = 0; r < 10; r++) {
        const L = bufs[r * 2];
        const R = bufs[r * 2 + 1];
        for (let i = 0; i < QUANTUM; i++) {
          const a = Math.abs(L[i]) + Math.abs(R[i]);
          if (a > peak[r]) peak[r] = a;
          if (mono) mono[q * QUANTUM + i] += L[i] + R[i];
        }
      }
    }
    return { peak, mono };
  };
  // Private state, for white-box checks.
  const priv = chip as unknown as Record<string, Float32Array & Uint8Array & Int16Array>;
  return { mem, chip, run, bufs, frame, priv };
}

const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];

describe('Sparrow ROM install', () => {
  it('writes header, tables, 3 kits and the 10 role recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installSparrow(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + S_HEADER + SHH.magic]).toBe(0x53);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + S_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      // The tables fit well inside the half.
      expect(S_PATCHES + 30 * S_PATCH_BYTES).toBeLessThan(0x1000);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installSparrow(rom, 0);
    const tm = new TickMachine(1, rom, new Uint8Array(MEM_SIZE / 8));
    for (let r = 0; r < 10; r++) {
      tm.start(0, programSlotFor(0, r));
      let t = 0;
      for (; t < 400 && tm.state[0] === TState.Running; t++) tm.tick(0);
      if (RECIPES[r].release) {
        expect(tm.state[0], `${ROLE_NAMES[r]} holds`).toBe(TState.Running);
        tm.release(0);
        let u = 0;
        for (; u < 200 && tm.state[0] !== TState.Ended; u++) tm.tick(0);
        expect(tm.state[0], `${ROLE_NAMES[r]} ends after release`).toBe(TState.Ended);
      } else {
        expect(tm.state[0], `${ROLE_NAMES[r]} ends`).toBe(TState.Ended);
        expect(t).toBeLessThan(80);
      }
    }
  });

  it('corrupted arpeggio intervals stay cheerful (octaves, fifths, thirds, fourths and friends)', () => {
    const ok = new Set([0, 2, 3, 4, 5, 7, 9, 12, 14, 16, 19, 24, 31, 36, -12, -5]);
    for (let b = 0; b < 256; b++) expect(ok.has(dInterval(b))).toBe(true);
    expect(CHEERFUL.length).toBe(16);
  });
});

describe('Sparrow: the 23 tone cells', () => {
  it('descriptor: tiers 1/3/6, Keeper 6, pressureFree 6, Noise aux', () => {
    expect(SPARROW_DESC.id).toBe(SoundChipId.Sparrow);
    expect(SPARROW_DESC.tiers).toEqual({ thin: 1, medium: 3, full: 6, keeper: 6 });
    expect(SPARROW_DESC.keeperUnits).toBe(6);
    expect(SPARROW_DESC.pressureFree).toBe(6);
    expect(SPARROW_DESC.aux).toEqual(['noise']);
    expect(SPARROW_DESC.kits.length).toBe(3);
  });

  it('three Full voices plus Noise use exactly 23; the first noise claim takes 5 cells, shared from then on', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
    chip.claim(3, Tier.Full, 0, Role.Pad, false, false);
    expect(chip.unitsInUse()).toBe(18);
    expect(chip.noiseClaimed).toBe(false);
    chip.claim(4, Tier.Thin, 0, Role.Hat, false, false);
    // The hat's claim takes the Noise channel's 5 cells; it holds none of its own.
    expect(chip.noiseClaimed).toBe(true);
    expect(chip.unitsInUse()).toBe(23);
    expect(chip.pool.conserved()).toBe(true);
    // A second noise role adds no more Noise cells.
    chip.claim(5, Tier.Thin, 0, Role.Snare, false, false);
    expect(chip.unitsInUse()).toBe(23);
    // The Noise cells show on the report with a chip-internal or owner id.
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    const owners = Array.from(rep.subarray(REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23));
    expect(owners.every((o) => o !== -1)).toBe(true);
    expect(owners.filter((o) => o === NOISE_ID || o === 4 || o === 5).length).toBe(5);
    run(quantaFor(0.5));
    expect(chip.pool.conserved()).toBe(true);
  });

  it('the Noise channel is let go after its last user leaves (and at once on reset)', () => {
    const { chip, run } = makeChip();
    chip.claim(9, Tier.Thin, 0, Role.Hat, false, false);
    chip.strike(9, Role.Hat, 5000, 1, 0, false, 1, 0);
    expect(chip.noiseClaimed).toBe(true);
    run(quantaFor(0.3));
    chip.release(9);
    run(quantaFor(1));
    expect(chip.noiseClaimed).toBe(true); // lingers (2 s by default)
    run(quantaFor(1.5));
    expect(chip.noiseClaimed).toBe(false);
    expect(chip.unitsInUse()).toBe(0);
    chip.claim(10, Tier.Thin, 0, Role.Snare, false, false);
    expect(chip.noiseClaimed).toBe(true);
    chip.reset();
    expect(chip.noiseClaimed).toBe(false);
    expect(chip.unitsInUse()).toBe(0);
  });

  it('a crowded chip shares (stage 3+) and Crushes while conserving every cell', () => {
    const { chip, run } = makeChip();
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 30; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      chip.sustain(i, 220 * (1 + (i % 5) * 0.25), 0.4, 0.3, 0, 0);
    }
    let max = 0;
    for (let k = 0; k < 120; k++) {
      run(4);
      expect(chip.pool.conserved()).toBe(true);
      max = Math.max(max, chip.pool.stage);
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(max).toBeGreaterThanOrEqual(Pressure.Share);
    expect(chip.pool.keeper.some((k, v) => k === 1 && chip.pool.units[v] >= 1)).toBe(true);
  });
});

describe('Sparrow: every role sounds, and is recognisable at Thin', () => {
  for (const tier of [Tier.Thin, Tier.Medium, Tier.Full]) {
    it(`all 10 roles sound on their own bus at tier ${tier}`, () => {
      const silent: string[] = [];
      for (let r = 0; r < 10; r++) {
        const { chip, run } = makeChip();
        chip.claim(1, tier, 0, r as Role, false, false);
        if (RECIPES[r].release) chip.sustain(1, PITCH[r], 0.6, 0.3, 0, 0);
        chip.strike(1, r as Role, PITCH[r], 0.9, 0, false, 1, 0);
        const { peak } = run(quantaFor(0.4));
        if (!(peak[r] > 0.05)) silent.push(`${ROLE_NAMES[r]} ${peak[r].toFixed(3)}`);
        for (let o = 0; o < 10; o++) if (o !== r) expect(peak[o]).toBe(0);
      }
      expect(silent).toEqual([]);
    });
  }

  it('Thin kick: a falling pitch (zero-crossing rate falls) and it ends; Thin hat: bright noise', () => {
    const zc = (x: Float32Array, a: number, b: number) => {
      let n = 0;
      for (let i = a + 1; i < b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
      return n / ((b - a) / SR);
    };
    {
      const { chip, run } = makeChip();
      chip.claim(1, Tier.Thin, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      const early = zc(mono!, Math.round(0.02 * SR), Math.round(0.05 * SR));
      const late = zc(mono!, Math.round(0.09 * SR), Math.round(0.13 * SR));
      expect(early).toBeGreaterThan(late * 2);
      expect(chip.voiceCount()).toBe(0);
    }
    {
      const { chip, run } = makeChip();
      chip.claim(2, Tier.Thin, 0, Role.Hat, false, false);
      chip.strike(2, Role.Hat, 5000, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.1), true);
      expect(zc(mono!, 0, Math.round(0.03 * SR))).toBeGreaterThan(2000);
    }
  });
});

describe('Sparrow: the universal laws and Crunch', () => {
  it('collision swaps duty cycles for the coupling', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false); // 25 %
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false); // 50 %
    chip.sustain(1, 110, 0.5, 0.2, 0, 0);
    chip.sustain(2, 440, 0.5, 0.2, 0, 0);
    run(quantaFor(0.3));
    const before = [priv.vW[0], priv.vW[1]];
    expect(before[0]).not.toBe(before[1]);
    chip.couple(1, 2, 0.8, 0.3);
    run(quantaFor(0.05));
    expect(priv.vW[0]).toBeCloseTo(before[1], 5);
    expect(priv.vW[1]).toBeCloseTo(before[0], 5);
    run(quantaFor(0.6));
    expect(priv.vW[0]).toBeCloseTo(before[0], 5);
  });

  it('fusion stacks a detuned pulse on the other side (spare cells only), and gives the cells back under Pressure', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, -1, 0);
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false); // fused: re-claimed at Full
    run(quantaFor(0.6));
    expect(chip.pool.units[0]).toBe(8);
    expect(priv.vG2T[0]).toBeGreaterThan(0);
    expect(priv.vPL[0]).toBe(1);
    expect(priv.vPR2[0]).toBe(1); // the stack sits on the other side: wider
    for (let i = 10; i < 16; i++) {
      chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(i, 330, 0.4, 0.2, 0, 0);
    }
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('echo: a quieter copy in one spare cell; with no spare cell there is no echo', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    chip.strike(1, Role.Pluck, 330, 1, 0, false, 1, 0);
    const a = run(quantaFor(0.05)).peak[Role.Pluck];
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(2);
    expect(chip.unitsInUse()).toBe(7);
    run(quantaFor(0.8));
    expect(chip.voiceCount()).toBe(0);
    // The echo alone (its voice has gone): quieter.
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.unitsInUse()).toBe(1);
    const e = run(quantaFor(0.05)).peak[Role.Pluck];
    expect(e).toBeGreaterThan(0.02);
    expect(e).toBeLessThan(a * 0.7);
    run(quantaFor(0.8));
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    // Fill every cell, then echo: nothing new.
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    const n = chip.voiceCount();
    expect(chip.pool.countFree()).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(n);
  });

  it('Crunch high: volume steps collapse and pitch drifts', () => {
    const levels = (crunch: number) => {
      const { chip, run, priv } = makeChip(crunch);
      chip.claim(1, Tier.Full, 0, Role.Bell, false, false);
      chip.strike(1, Role.Bell, 880, 1, 0, false, 1, 0);
      const seen = new Set<number>();
      const hz = new Set<number>();
      for (let k = 0; k < 40; k++) {
        run(6);
        if (priv.vGT[0] > 0) seen.add(Math.round(priv.vGT[0] * 1e5));
        hz.add(Math.round(priv.vHz[0] * 100));
      }
      return { steps: seen.size, pitches: hz.size };
    };
    const clean = levels(0);
    const crushed = levels(1);
    expect(clean.steps).toBeGreaterThan(6);
    expect(crushed.steps).toBeLessThanOrEqual(2);
    expect(crushed.pitches).toBeGreaterThan(clean.pitches);
  });

  it('hard stereo: each voice plays left, right or both', () => {
    for (const [pan, l, r] of [[-1, true, false], [1, false, true], [0, true, true]] as const) {
      const { chip, bufs, frame } = makeChip();
      chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
      chip.strike(1, Role.Pluck, 330, 1, pan, false, 1, 0);
      let pl = 0;
      let pr = 0;
      for (let q = 0; q < 20; q++) {
        for (const b of bufs) b.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
        for (let i = 0; i < QUANTUM; i++) {
          pl = Math.max(pl, Math.abs(bufs[Role.Pluck * 2][i]));
          pr = Math.max(pr, Math.abs(bufs[Role.Pluck * 2 + 1][i]));
        }
      }
      expect(pl > 0.01).toBe(l);
      expect(pr > 0.01).toBe(r);
    }
  });

  it('kits: setKit selects a variant ("Rumble" plays bass through the Noise channel)', () => {
    const { chip, run } = makeChip();
    chip.setKit(2);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    expect(chip.noiseClaimed).toBe(true);
    chip.sustain(1, 55, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Bass, 55, 1, 0, false, 1, 0);
    expect(run(quantaFor(0.3)).peak[Role.Bass]).toBeGreaterThan(0.05);
  });
});

describe('Sparrow: Corruption-proof', () => {
  it('random bytes in its whole patch half, its programs and the header never make a non-finite or runaway sample', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 6; trial++) {
      const { chip, mem, run } = makeChip(trial / 5);
      for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      for (let a = programAddr(0); a < programAddr(10); a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      mem[HDR.tickDivider] = (rnd() * 256) | 0;
      for (let r = 0; r < 10; r++) {
        chip.claim(r, r % 3 === 0 ? Tier.Thin : Tier.Full, 0, r as Role, r === 0, false);
        chip.sustain(r, 100 + r * 50, 0.5, rnd(), rnd() * 2 - 1, rnd());
        chip.strike(r, r as Role, 100 + r * 70, rnd(), rnd() * 2 - 1, rnd() < 0.3, 0.5 + rnd(), 0);
      }
      chip.couple(1, 2, 1, 1);
      const { peak } = run(quantaFor(1));
      for (const p of peak) {
        expect(Number.isFinite(p)).toBe(true);
        expect(p).toBeLessThan(40);
      }
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('every patch byte value decodes safely (sweep, octave, duty, noise mode)', () => {
    const { chip, mem, run } = makeChip();
    const pb = PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.5, 0.5, 0, 0);
    for (let b = 0; b < 256; b += 17) {
      for (const f of [SPF.dutyLo, SPF.sweep, SPF.octave, SPF.noise, SPF.noiseHz, SPF.fixedHz, SPF.sweepTicks]) mem[pb + f] = b;
      const { peak } = run(4);
      expect(Number.isFinite(peak[Role.Lead])).toBe(true);
    }
  });
});

describe('Sparrow through the socket host', () => {
  it('renders a kit loop valid: finite, under the ceiling, every role audible', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installSparrow(rom, 0)], host: { chipId: SoundChipId.Sparrow } });
    const w = r.writer;
    const spb = SR / 2;
    w.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
    for (let b = 0; b < 16; b++) {
      const t = b * spb;
      w.strike(t, 1, Role.Kick, 55, 1, 0, false);
      w.claim(t, 100 + b, Tier.Thin, 0, Role.Hat, false, false);
      w.strike(t + spb / 2, 100 + b, Role.Hat, 6000, 0.6, 0.5, false);
      w.release(t + spb, 100 + b);
      if (b % 2 === 1) {
        w.claim(t, 200 + b, Tier.Medium, 0, Role.Snare, false, false);
        w.strike(t, 200 + b, Role.Snare, 190, 0.9, -0.5, false);
        w.release(t + spb, 200 + b);
      }
      const role = [Role.Tom, Role.Clang, Role.Pluck, Role.Bell][b % 4];
      w.claim(t, 300 + b, Tier.Thin, 0, role, false, false);
      w.strike(t + spb * 0.75, 300 + b, role, PITCH[role], 0.7, 0, false);
      w.release(t + spb * 1.5, 300 + b);
    }
    w.claim(0, 2, Tier.Full, 0, Role.Bass, false, false);
    w.sustain(0, 2, 55, 0.5, 0.3, 0);
    w.strike(0, 2, Role.Bass, 55, 0.9, 0, false);
    w.claim(0, 3, Tier.Full, 0, Role.Lead, false, false);
    w.sustain(0, 3, 440, 0.4, 0.3, -1);
    w.strike(0, 3, Role.Lead, 440, 0.8, -1, false);
    w.claim(0, 4, Tier.Medium, 0, Role.Pad, false, false);
    w.sustain(0, 4, 330, 0.4, 0.1, 1);
    w.strike(0, 4, Role.Pad, 330, 0.6, 1, false);
    const peaks = new Array<number>(10).fill(0);
    r.onQuantum = (o) => {
      for (let k = 0; k < 10; k++) {
        const L = o.host.bus.roleBufs[k * 2];
        for (let i = 0; i < QUANTUM; i++) peaks[k] = Math.max(peaks[k], Math.abs(L[i]) + Math.abs(o.host.bus.roleBufs[k * 2 + 1][i]));
      }
    };
    const { left, right } = r.render(8);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(peaks.map((p, i) => (p > 0.02 ? '' : ROLE_NAMES[i])).filter(Boolean)).toEqual([]);
    expect(r.host.report[RH.chipA]).toBe(SoundChipId.Sparrow);
  }, 60000);

  it('stress: 23 cells active (3 Full voices and Noise) renders well over 2× real time', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installSparrow(rom, 0)], host: { chipId: SoundChipId.Sparrow } });
    r.host.applyNow(34, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as Sparrow;
    expect(chip.unitsInUse()).toBe(23);
    expect(chip.noiseClaimed).toBe(true);
    const secs = 10;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Sparrow stress factor: ${factor.toFixed(1)}× real time (23 cells active)`);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);
});
