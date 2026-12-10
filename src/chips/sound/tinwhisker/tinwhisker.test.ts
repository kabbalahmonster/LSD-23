import { describe, it, expect } from 'vitest';
import { installTinWhisker, RECIPES, KITS_DATA, KIT_NAMES } from './kit';
import { W_HEADER, W_ROLEMAP, WHH, W_PATCHES, W_PATCH_BYTES, WPF, decRange } from './layout';
import { TinWhisker, TINWHISKER_DESC } from './tinwhisker';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, VideoChipId, Pressure } from '../../../core/types';
import { CROSS_WIRE_BASE, CROSS_WIRE_BYTES, CROSS_WIRE_DATA, CROSS_WIRE_HZ, CROSS_WIRE_MAGIC } from '../../../data/cross-bus';
import { Op, RH, REPORT_SIZE, REPORT_VOICES_BASE } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { SocketOp } from '../../../audio/ids';
import { OfflineRenderer, scan, loudnessLufs } from '../../../audio/offline';
import { newLoopState, scheduleLoop, pressureStep } from '../../../audio/kit-loop';
import { installLawDefaults } from '../../../memory/tables';
import { LIMITER_CEILING } from '../../../safety/limiter';
import { installSparrow } from '../sparrow/kit';
import { SOUND_CHIP_DESCS, SOUND_CHIPS } from '../index';

const SR = 48000;
const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];

function makeChip(o: { crunch?: number; half?: 0 | 1; units?: number } = {}) {
  const half = o.half ?? 0;
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  installTinWhisker(mem, half);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new TinWhisker();
  chip.init({ sampleRate: SR, mem, poked, patchBase: half === 0 ? PATCH_A : PATCH_B, half, units: o.units ?? 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch: o.crunch ?? 0.3, bpm: 120, beatsPerBar: 4 };
  /** Render `quanta`: per-role peak, and optionally the mono wire and per-role sample trace. */
  const run = (quanta: number, keep = false) => {
    const peak = new Array<number>(10).fill(0);
    const rms = new Array<number>(10).fill(0);
    const mono = keep ? new Float32Array(quanta * QUANTUM) : null;
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      for (let r = 0; r < 10; r++) {
        const L = bufs[r * 2];
        for (let i = 0; i < QUANTUM; i++) {
          const a = Math.abs(L[i]);
          if (a > peak[r]) peak[r] = a;
          rms[r] += L[i] * L[i];
          if (mono) mono[q * QUANTUM + i] += L[i];
        }
      }
    }
    return { peak, mono, rms: rms.map((x) => Math.sqrt(x / (quanta * QUANTUM))) };
  };
  const priv = chip as unknown as Record<string, Float32Array & Uint8Array & Int16Array & Float64Array>;
  return { mem, chip, run, bufs, frame, priv, base: half === 0 ? PATCH_A : PATCH_B };
}

const goertzel = (x: Float32Array, hz: number): number => {
  const k = 2 * Math.cos((2 * Math.PI * hz) / SR);
  let a = 0;
  let b = 0;
  for (let i = 0; i < x.length; i++) {
    const c = x[i] + k * a - b;
    b = a;
    a = c;
  }
  return Math.sqrt(a * a + b * b - k * a * b) / x.length;
};

describe('Tin Whisker ROM install', () => {
  it('writes header, tables, 3 kits and the 10 role recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installTinWhisker(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + W_HEADER + WHH.magic]).toBe(0x54);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + W_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      expect(W_PATCHES + 30 * W_PATCH_BYTES).toBeLessThan(0x1000);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installTinWhisker(rom, 0);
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

  it('is registered: descriptor, tiers 1/2/4, Keeper 3, pressureFree 7, single wire, eight short patch names', () => {
    expect(SOUND_CHIPS[SoundChipId.TinWhisker]).toBeDefined();
    expect(SOUND_CHIP_DESCS[SoundChipId.TinWhisker]).toBe(TINWHISKER_DESC);
    expect(TINWHISKER_DESC.tiers).toEqual({ thin: 1, medium: 2, full: 4, keeper: 3 });
    expect(TINWHISKER_DESC.keeperUnits).toBe(3);
    expect(TINWHISKER_DESC.pressureFree).toBe(7);
    expect(TINWHISKER_DESC.singleWire).toBe(true);
    expect(KIT_NAMES.length).toBe(3);
    expect(TINWHISKER_DESC.patchNames!.length).toBe(8);
    for (const n of TINWHISKER_DESC.patchNames!) expect(n.length).toBeLessThanOrEqual(6);
  });
});

describe('Tin Whisker: the 23 time slots', () => {
  it('conserved at every tier: claims cost 1/2/4/3 and return when released', () => {
    const { chip, run } = makeChip();
    const cost: [Tier, number][] = [[Tier.Thin, 1], [Tier.Medium, 2], [Tier.Full, 4]];
    let id = 1;
    for (const [tier, c] of cost) {
      const before = chip.unitsInUse();
      chip.claim(id, tier, 0, Role.Lead, false, false);
      expect(chip.unitsInUse() - before).toBe(c);
      id++;
    }
    const before = chip.unitsInUse();
    chip.claim(id, Tier.Keeper, 1, Role.Kick, true, false);
    expect(chip.unitsInUse() - before).toBe(3);
    expect(chip.pool.conserved()).toBe(true);
    run(10);
    for (let k = 1; k <= id; k++) chip.release(k);
    run(quantaFor(1.2));
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a crowded chip rotates at stage 3, Crushes, and conserves every slot at every step', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    let maxStage = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      chip.sustain(i, 220 * (1 + (i % 5) * 0.25), 0.4, 0.3, 0, 0);
    }
    for (let k = 0; k < 150; k++) {
      run(4);
      expect(chip.pool.conserved()).toBe(true);
      expect(chip.unitsInUse()).toBeLessThanOrEqual(23);
      maxStage = Math.max(maxStage, chip.pool.stage);
      if (chip.pool.stage >= Pressure.Share) seen.add(Array.from(priv.sched as unknown as Int16Array).join());
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(maxStage).toBeGreaterThanOrEqual(Pressure.Share);
    expect(seen.size, 'the scan changes tick to tick at stage 3').toBeGreaterThan(5);
    expect(chip.pool.keeper.some((k, v) => k === 1 && chip.pool.units[v] === 3)).toBe(true);
  });

  it('a voice is as loud as its share of the wire: losing slots makes it quieter, and no other effect', () => {
    const one = (tier: Tier) => {
      const c = makeChip();
      c.mem[c.base + W_HEADER + WHH.lend] = 0; // no idle slots lent, so shares are the bare slot counts
      const pb = c.base + W_PATCHES + Role.Pad * W_PATCH_BYTES;
      c.mem[pb + WPF.pwm] = 0;
      c.mem[pb + WPF.vibCents] = 0;
      c.chip.claim(1, tier, 0, Role.Pad, false, false);
      c.chip.sustain(1, 440, 0.8, 0, 0, 0);
      c.chip.strike(1, Role.Pad, 440, 0.8, 0, false, 1, 0);
      c.run(quantaFor(0.9));
      return c.run(quantaFor(0.5), true).mono!;
    };
    const f = goertzel(one(Tier.Full), 440);
    const m = goertzel(one(Tier.Medium), 440);
    const t = goertzel(one(Tier.Thin), 440);
    expect(f).toBeGreaterThan(m * 1.5);
    expect(m).toBeGreaterThan(t * 1.5);
    expect(f / t).toBeGreaterThan(3); // 4 slots against 1
    expect(f / t).toBeLessThan(5.5);
  });

  it('idle slots are lent: a lone Thin voice is not a whisper unless told to be', () => {
    const lev = (lend: number) => {
      const c = makeChip();
      c.mem[c.base + W_HEADER + WHH.lend] = Math.round(lend * 255);
      c.chip.claim(1, Tier.Thin, 0, Role.Lead, false, false);
      c.chip.sustain(1, 440, 0.8, 0, 0, 0);
      c.chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
      c.run(quantaFor(0.4));
      return goertzel(c.run(quantaFor(0.3), true).mono!, 880);
    };
    expect(lev(0.7)).toBeGreaterThan(lev(0) * 5);
  });
});

describe('Tin Whisker: one bit', () => {
  it('at any instant the wire is at one of two levels, however many voices and drums are on it', () => {
    const { chip, run, mem, base } = makeChip({ crunch: 0.9 });
    for (let i = 0; i < 12; i++) {
      chip.claim(i, Tier.Medium, 0, [Role.Bass, Role.Lead, Role.Pad, Role.Pluck, Role.Bell][i % 5], false, false);
      chip.sustain(i, 110 * (1 + i * 0.3), 0.6, 0.4, 0, 0);
      chip.strike(i, [Role.Bass, Role.Lead, Role.Pad, Role.Pluck, Role.Bell][i % 5], 110 * (1 + i * 0.3), 0.8, 0, false, 1, 0);
    }
    chip.couple(1, 2, 1, 1);
    chip.claim(50, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(50, Role.Kick, 55, 1, 0, false, 1, 0);
    const { mono } = run(quantaFor(1), true);
    const swing = decRange(mem[base + W_HEADER + WHH.trim], 0.5, 1.5);
    // Consecutive samples differ by the wire's whole swing or only by the capacitor's slow drift.
    let edges = 0;
    for (let i = 1; i < mono!.length; i++) {
      const d = Math.abs(mono![i] - mono![i - 1]);
      const isEdge = Math.abs(d - swing) < 0.02;
      const isDrift = d < 0.02;
      expect(isEdge || isDrift, `step ${d} at ${i}`).toBe(true);
      if (isEdge) edges++;
    }
    expect(edges).toBeGreaterThan(1000);
  });

  it('output stage: the speaker cone rounds the wire and Bare wire leaves it alone', () => {
    const { chip, mem, base } = makeChip();
    const l = Float32Array.from({ length: QUANTUM }, (_, i) => (i % 2 ? 0.5 : -0.5));
    const r = l.slice();
    chip.outputStage(l, r, 0, QUANTUM, 0);
    expect(Math.max(...Array.from(l.subarray(40)).map(Math.abs))).toBeLessThan(0.15);
    mem[base + W_HEADER + WHH.cone] = 1;
    const l2 = Float32Array.from({ length: QUANTUM }, (_, i) => (i % 2 ? 0.5 : -0.5));
    chip.outputStage(l2, l2.slice(), 0, QUANTUM, 0);
    expect(Math.max(...Array.from(l2).map(Math.abs))).toBe(0.5);
  });
});

describe('Tin Whisker: drum mode, the music cuts out', () => {
  const scene = () => {
    const c = makeChip();
    c.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    c.chip.sustain(1, 110, 0.7, 0.2, 0, 0);
    c.chip.strike(1, Role.Bass, 110, 0.8, 0, false, 1, 0);
    c.chip.claim(9, Tier.Keeper, 1, Role.Kick, true, false);
    c.run(quantaFor(0.3));
    return c;
  };

  it('a kick takes the whole wire: the other voices are silent and frozen, then come back', () => {
    const { chip, run, priv } = scene();
    expect(run(8).peak[Role.Bass]).toBeGreaterThan(0.1);
    chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(chip.wireHolder).toBe(9);
    const phase = priv.vPh[0];
    const ticks = priv.vTicks[0];
    const during = run(quantaFor(0.07));
    expect(during.peak[Role.Kick]).toBeGreaterThan(0.2);
    expect(during.peak[Role.Bass]).toBe(0);
    expect(priv.vPh[0]).toBe(phase);
    expect(priv.vTicks[0]).toBe(ticks);
    run(quantaFor(0.1));
    expect(chip.wireHolder).toBe(-1);
    expect(run(8).peak[Role.Bass]).toBeGreaterThan(0.1);
  });

  it('with Drum mode set to take turns, the music keeps playing under the kick', () => {
    const { chip, run, mem, base } = scene();
    mem[base + W_HEADER + WHH.drumMode] = 1;
    chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(chip.wireHolder).toBe(-1);
    const during = run(quantaFor(0.07));
    expect(during.peak[Role.Kick]).toBeGreaterThan(0.05);
    expect(during.peak[Role.Bass]).toBeGreaterThan(0.05);
  });

  it('kick and snare at the same moment split the wire, and the kick is there first', () => {
    const { chip, run } = scene();
    chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    chip.strike(9, Role.Snare, 190, 0.9, 0, false, 1, 0); // the anchor's X
    const during = run(quantaFor(0.05));
    expect(during.peak[Role.Kick]).toBeGreaterThan(0.2);
    expect(during.peak[Role.Snare]).toBeGreaterThan(0.1);
    expect(during.rms[Role.Kick]).toBeGreaterThan(during.rms[Role.Snare]);
  });

  it('a drum with no slot to its name stops nothing; a soft hit plays in its slots', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(1, 110, 0.7, 0.2, 0, 0);
    chip.strike(1, Role.Bass, 110, 0.8, 0, false, 1, 0);
    run(4);
    chip.claim(2, Tier.Thin, 0, Role.Hat, false, false);
    chip.strike(2, Role.Hat, 5000, 0.1, 0, false, 1, 0);
    expect(chip.wireHolder).toBe(-1);
    for (let i = 3; i < 30; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    chip.strike(29, Role.Snare, 190, 1, 0, false, 1, 0);
    expect(chip.pool.units[chip['find'](29)]).toBe(0);
    expect(chip.wireHolder).toBe(-1);
  });
});

describe('Tin Whisker: every role sounds, at every tier', () => {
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

  it('Thin kick falls in pitch and ends; Thin hat is bright and short', () => {
    const zc = (x: Float32Array, a: number, b: number) => {
      let n = 0;
      for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 !== x[i] < 0) n++;
      return n / ((b - a) / SR);
    };
    {
      const { chip, run, priv } = makeChip();
      chip.claim(1, Tier.Thin, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      run(quantaFor(0.03));
      const early = priv.vHz[0];
      run(quantaFor(0.09));
      expect(early).toBeGreaterThan(priv.vHz[0] * 1.5);
      run(quantaFor(0.4));
      expect(chip.voiceCount()).toBe(0);
    }
    {
      const { chip, run } = makeChip();
      chip.claim(2, Tier.Thin, 0, Role.Hat, false, false);
      chip.strike(2, Role.Hat, 5000, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.1), true);
      expect(zc(mono!, 0, Math.round(0.015 * SR))).toBeGreaterThan(2000);
      expect(chip.voiceCount()).toBe(0);
    }
  });
});

describe('Tin Whisker: the universal laws and Crunch', () => {
  it('collision: the two bit streams XOR, which makes sum and difference tones (ring mod)', () => {
    const spectrum = (coupled: boolean) => {
      const c = makeChip({ crunch: 0 });
      // Plain squares on the same slots, so the XOR is unmistakable.
      for (const r of [Role.Bass, Role.Pad]) {
        const pb = c.base + W_PATCHES + r * W_PATCH_BYTES;
        c.mem[pb + WPF.width] = c.mem[pb + WPF.widthHi] = 128;
        c.mem[pb + WPF.pwm] = 0;
        c.mem[pb + WPF.vibCents] = 0;
        c.mem[pb + WPF.trim] = 255;
      }
      c.mem[c.base + W_HEADER + WHH.lend] = 255;
      c.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      c.chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
      c.chip.sustain(1, 200, 1, 0, 0, 0);
      c.chip.sustain(2, 310, 1, 0, 0, 0);
      c.run(quantaFor(0.8));
      if (coupled) c.chip.couple(1, 2, 1, 4);
      const { mono } = c.run(quantaFor(0.5), true);
      return { sum: goertzel(mono!, 510), diff: goertzel(mono!, 110), a: goertzel(mono!, 200) };
    };
    const plain = spectrum(false);
    const xor = spectrum(true);
    expect(xor.diff).toBeGreaterThan(plain.diff * 3);
    expect(xor.sum).toBeGreaterThan(plain.sum * 3);
    expect(xor.a).toBeLessThan(plain.a);
  });

  it('a shallow collision does nothing; the XOR lets go when the coupling ends', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 110, 0.5, 0.2, 0, 0);
    chip.sustain(2, 440, 0.5, 0.2, 0, 0);
    run(8);
    chip.couple(1, 2, 0.05, 1);
    expect(priv.vCpl[0]).toBe(-1);
    chip.couple(1, 2, 0.8, 0.1);
    expect(priv.vCpl[0]).toBe(1);
    run(quantaFor(0.5));
    expect(priv.vCpl[0]).toBe(-1);
  });

  it('fusion merges a second pulse train and borrows spare slots; Pressure takes them back', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    run(quantaFor(0.6));
    expect(priv.vInc2[0]).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    run(quantaFor(0.4));
    expect(priv.vInc2[0]).toBeGreaterThan(priv.vInc[0]);
    expect(chip.pool.borrowed[0]).toBe(2);
    expect(chip.pool.units[0]).toBe(6);
    for (let i = 10; i < 18; i++) {
      chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(i, 330, 0.4, 0.2, 0, 0);
    }
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('echo costs a slot and comes back thinner and noisier; with no spare slot, no echo', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    chip.strike(1, Role.Pluck, 330, 1, 0, false, 1, 0);
    expect(priv.vND[0]).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(2);
    expect(chip.unitsInUse()).toBe(5);
    run(quantaFor(0.12));
    expect(priv.vND[1]).toBeGreaterThan(0);
    run(quantaFor(0.8));
    expect(chip.voiceCount()).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    const n = chip.voiceCount();
    expect(chip.pool.countFree()).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(n);
  });

  it('Crunch: slots lengthen and jitter, and bits flip', () => {
    const wire = (crunch: number) => {
      const { chip, run } = makeChip({ crunch });
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 440, 0.8, 0.1, 0, 0);
      chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
      chip.claim(2, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(2, 110, 0.8, 0.1, 0, 0);
      run(quantaFor(0.4));
      return run(quantaFor(0.5), true).mono!;
    };
    let same = 0;
    const a = wire(1);
    const b = wire(0);
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) < 0.01) same++;
    expect(same / a.length).toBeLessThan(0.9);
    // Same seed and Crunch: bit for bit the same (jitter comes from the chip's own seeded generator).
    expect(Array.from(wire(0.8).subarray(0, 2000))).toEqual(Array.from(wire(0.8).subarray(0, 2000)));
  });

  it('role level and mute at source: width thins, a muted drum stops nothing', () => {
    const { chip, run } = makeChip();
    chip.claim(9, Tier.Keeper, 1, Role.Kick, true, false);
    chip.setRoleLevel(Role.Kick, 1, true);
    chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(chip.wireHolder).toBe(-1);
    expect(run(quantaFor(0.1)).peak[Role.Kick]).toBeLessThan(0.001);
    chip.setRoleLevel(Role.Kick, 1, false);
    chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(chip.wireHolder).toBe(9);
    expect(run(quantaFor(0.1)).peak[Role.Kick]).toBeGreaterThan(0.2);
  });

  it('a bass without the sub goes up the octaves instead of being filtered', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(1, 55, 0.7, 0.2, 0, 0);
    run(4);
    expect(priv.vHz[0]).toBeLessThan(60);
    chip.allowSub(1, false);
    run(quantaFor(0.1));
    expect(priv.vHz[0]).toBeGreaterThan(120);
  });
});

describe('Tin Whisker: Corruption-proof', () => {
  const populate = (chip: TinWhisker) => {
    for (let r = 0; r < 10; r++) {
      chip.claim(r, r % 3 === 0 ? Tier.Thin : Tier.Full, 0, r as Role, r === 0, false);
      chip.sustain(r, 100 + r * 50, 0.5, 0.5, 0, 0.1);
      chip.strike(r, r as Role, 100 + r * 70, 0.7, 0, r === 7, 1, 0);
    }
    chip.couple(1, 2, 1, 1);
  };

  it('every value of every header, patch, table and program byte is safe (fuzz)', () => {
    const { chip, mem, run, base } = makeChip({ crunch: 0.8 });
    mem[HDR.tickDivider] = 255; // a voice tick in every quantum, so every value below really is decoded
    populate(chip);
    const ranges: [number, number][] = [
      [base, base + W_PATCHES + W_PATCH_BYTES], // header, tables, first patch
      [base + W_PATCHES + Role.Lead * W_PATCH_BYTES, base + W_PATCHES + (Role.Lead + 1) * W_PATCH_BYTES],
      [programAddr(Role.Kick), programAddr(Role.Kick) + 32],
    ];
    let worst = 0;
    for (const [a, b] of ranges) {
      for (let addr = a; addr < b; addr++) {
        const keep = mem[addr];
        for (let v = 0; v < 256; v++) {
          mem[addr] = v;
          const { peak } = run(1);
          for (const p of peak) {
            expect(Number.isFinite(p)).toBe(true);
            if (p > worst) worst = p;
          }
        }
        mem[addr] = keep;
        if (addr % 16 === 0) populate(chip);
      }
    }
    expect(worst).toBeLessThanOrEqual(1.5 + 1e-3); // never past the wire's own swing
    expect(chip.pool.conserved()).toBe(true);
  }, 300000);

  it('random bytes across the whole half and its programs: valid, conserved, and healed bytes sound clean again', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 6; trial++) {
      const { chip, mem, run, base } = makeChip({ crunch: trial / 5 });
      const clean = mem.slice();
      const scene = (): Float32Array => {
        chip.reset();
        chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
        chip.sustain(1, 440, 0.8, 0.1, 0, 0);
        chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
        return run(40, true).mono!;
      };
      for (let a = base; a < base + 0x1000; a++) if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      for (let a = programAddr(0); a < programAddr(10); a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      mem[HDR.tickDivider] = (rnd() * 256) | 0;
      populate(chip);
      const { peak } = run(quantaFor(1));
      for (const p of peak) {
        expect(Number.isFinite(p)).toBe(true);
        expect(p).toBeLessThanOrEqual(1.5 + 1e-3);
      }
      expect(chip.pool.conserved()).toBe(true);
      // Healed: every byte back, and the chip plays what a fresh one plays (no damage lives in the chip).
      mem.set(clean);
      const a = scene();
      const fresh = makeChip({ crunch: trial / 5 });
      fresh.chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      fresh.chip.sustain(1, 440, 0.8, 0.1, 0, 0);
      fresh.chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
      const b = fresh.run(40, true).mono!;
      let ea = 0;
      let eb = 0;
      for (let i = 0; i < a.length; i++) {
        ea += a[i] * a[i];
        eb += b[i] * b[i];
      }
      expect(Math.abs(10 * Math.log10((ea + 1e-9) / (eb + 1e-9)))).toBeLessThan(2);
      expect(chip.pool.conserved()).toBe(true);
    }
  });
});

describe('Tin Whisker: kits and panel parameters', () => {
  const scene = (edit: (c: ReturnType<typeof makeChip>) => void, crunch = 0.9) => {
    const c = makeChip({ crunch });
    edit(c);
    const roles = [Role.Bass, Role.Lead, Role.Pad];
    roles.forEach((r, i) => {
      c.chip.claim(i + 1, Tier.Full, 0, r, false, false);
      c.chip.sustain(i + 1, [110, 440, 330][i], 0.7, 0.3, 0, 0);
      c.chip.strike(i + 1, r, [110, 440, 330][i], 0.9, 0, false, 1, 0);
    });
    c.chip.claim(9, Tier.Keeper, 1, Role.Kick, true, false);
    c.chip.claim(10, Tier.Medium, 0, Role.Snare, false, false);
    c.chip.claim(11, Tier.Medium, 0, Role.Clang, false, false);
    c.chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    const l = new Float32Array(quantaFor(0.6) * QUANTUM);
    for (let q = 0; q < quantaFor(0.6); q++) {
      if (q === 40) c.chip.strike(10, Role.Snare, 190, 1, 0, false, 1, 0);
      if (q === 80) c.chip.strike(11, Role.Clang, 600, 1, 0, false, 1, 0);
      for (const b of c.bufs) b.fill(0);
      c.chip.render(c.bufs, 0, QUANTUM, c.frame);
      const L = new Float32Array(QUANTUM);
      const R = new Float32Array(QUANTUM);
      for (let r = 0; r < 10; r++) {
        for (let i = 0; i < QUANTUM; i++) {
          L[i] += c.bufs[r * 2][i];
          R[i] += c.bufs[r * 2 + 1][i];
        }
      }
      c.chip.outputStage(L, R, 0, QUANTUM, c.frame.crunch);
      l.set(L, q * QUANTUM);
    }
    return l;
  };
  const differs = (a: Float32Array, b: Float32Array): number => {
    let d = 0;
    for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
    return Math.sqrt(d / a.length);
  };

  it('setKit changes the rendered audio', () => {
    const base = scene(() => {});
    for (const k of [1, 2]) expect(differs(base, scene((c) => c.chip.setKit(k))), `kit ${k}`).toBeGreaterThan(0.02);
    expect(differs(base, scene(() => {}))).toBe(0);
  });

  it('every panel parameter changes the rendered audio', () => {
    const base = scene(() => {});
    for (const p of TINWHISKER_DESC.parameters) {
      const opts = p.options?.length ?? 0;
      const vals = p.bytes ? [...p.bytes] : opts ? Array.from({ length: opts }, (_, i) => i) : [0, 255];
      const ofs = p.addr;
      let best = 0;
      for (const v of vals) {
        best = Math.max(best, differs(base, scene((c) => (c.mem[ofs] = v))));
      }
      expect(best, p.id).toBeGreaterThan(0.005);
    }
  });

  it('every patch field in the Chip panel changes the rendered audio', () => {
    const t = TINWHISKER_DESC.patchTable!;
    const base = scene(() => {});
    for (const f of t.fields) {
      let best = 0;
      for (const v of f.options ? f.options.map((_, i) => i).filter((i) => i < 4) : [0, 255]) {
        const edit = (c: ReturnType<typeof makeChip>) => {
          for (let r = 0; r < 10; r++) {
            const pb = c.base + t.base + r * t.stride;
            c.mem[pb + f.offset] = v;
            if (f.id === 'sweepTicks') c.mem[pb + WPF.sweep] = 16; // has a sweep to run
            if (f.id === 'noiseHz' || f.id === 'noiseBed') c.mem[pb + WPF.noise] = 1;
          }
        };
        best = Math.max(best, differs(base, scene(edit)));
      }
      expect(best, f.id).toBeGreaterThan(0.005);
    }
  });
});

describe('Tin Whisker as the second chip, and on a share of the 23', () => {
  it('half 1 reads only its own half and programs', () => {
    const b = makeChip({ half: 1 });
    b.mem.fill(0, PATCH_A, PATCH_A + 0x1000); // socket A's half is not this chip's
    b.chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    b.chip.sustain(1, 440, 0.8, 0.2, 0, 0);
    b.chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
    expect(b.run(quantaFor(0.3)).peak[Role.Lead]).toBeGreaterThan(0.1);
    // Its own byte moves the sound.
    const pb = PATCH_B + W_PATCHES + Role.Lead * W_PATCH_BYTES;
    const before = b.run(10, true).mono!;
    b.mem[pb + WPF.width] = b.mem[pb + WPF.widthHi] = 128;
    b.run(4);
    const after = b.run(10, true).mono!;
    expect(Array.from(before)).not.toEqual(Array.from(after));
  });

  for (const how of ['built with the share', 'moved to it at run time'] as const) {
    it(`on a share of 12 (${how}): tiers fit, pressureFree scales, conserved`, () => {
      const c = makeChip({ units: how === 'built with the share' ? 12 : 23 });
      if (how !== 'built with the share') c.chip.pool.setUnits(12);
      expect(c.chip.pool.cfg.pressureFree).toBe(4);
      expect(c.chip.pool.cfg.keeperUnits).toBe(3);
      c.chip.claim(9, Tier.Keeper, 1, Role.Kick, true, false);
      expect(c.chip.unitsInUse()).toBe(3);
      for (let i = 0; i < 2; i++) c.chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
      expect(c.chip.unitsInUse()).toBe(11);
      // One left: a Full claim gets the highest tier that fits.
      c.chip.claim(5, Tier.Full, 0, Role.Lead, false, false);
      expect(c.chip.unitsInUse()).toBe(12);
      c.run(quantaFor(0.3));
      expect(c.chip.pool.conserved()).toBe(true);
      expect(c.chip['units']).toBe(12);
    });

    it(`Keeper's kick is heard under Crush on a share of 12 (${how})`, () => {
      const c = makeChip({ units: how === 'built with the share' ? 12 : 23 });
      if (how !== 'built with the share') c.chip.pool.setUnits(12);
      c.chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
      for (let i = 0; i < 40; i++) {
        c.chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
        c.chip.sustain(i, 220 + i * 10, 0.5, 0.3, 0, 0);
        c.chip.strike(i, i % 2 ? Role.Lead : Role.Pad, 220 + i * 10, 0.5, 0, false, 1, 0);
      }
      let crushHits = 0;
      for (let k = 0; k < 20; k++) {
        c.run(quantaFor(0.25));
        c.chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
        const p = c.run(quantaFor(0.06));
        if (c.chip.pool.stage === Pressure.Crush) {
          crushHits++;
          expect(p.peak[Role.Kick]).toBeGreaterThan(0.3);
        }
      }
      expect(crushHits).toBeGreaterThan(5);
      expect(c.chip.pool.conserved()).toBe(true);
    });
  }

  it('the share moving: shrink to 0, grow back, stays valid', () => {
    const c = makeChip();
    c.chip.claim(9, Tier.Keeper, 1, Role.Kick, true, false);
    c.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    c.chip.sustain(1, 220, 0.5, 0.3, 0, 0);
    c.chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    for (const k of [12, 3, 1, 0, 1, 23, 7, 0, 23]) {
      c.chip.pool.setUnits(k);
      const { peak } = c.run(8);
      for (const p of peak) expect(Number.isFinite(p)).toBe(true);
      expect(c.chip.pool.conserved()).toBe(true);
    }
    c.chip.strike(9, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(c.run(quantaFor(0.05)).peak[Role.Kick]).toBeGreaterThan(0.2);
  });

  it('setTables: the outgoing chip plays its tail on a private snapshot, whatever happens to live memory', () => {
    const tail = (wipe: boolean) => {
      const c = makeChip();
      c.chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      c.chip.sustain(1, 440, 0.8, 0.2, 0, 0);
      c.chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
      c.run(20);
      const snap = c.mem.slice();
      c.chip.setTables(snap);
      c.chip.release(1);
      if (wipe) {
        c.mem.fill(0, PATCH_A, PATCH_A + 0x1000);
        c.mem.fill(0, programAddr(0), programAddr(10));
      }
      return c.run(quantaFor(0.4), true).mono!;
    };
    expect(Array.from(tail(true))).toEqual(Array.from(tail(false)));
  });
});

// ───────────── through the real host and limiter ─────────────

const renderer = (o: { crunch?: number } = {}) => {
  const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installTinWhisker(rom, 0)], host: { chipId: SoundChipId.TinWhisker } });
  if (o.crunch !== undefined) r.host.applyNow(Op.setCrunch, -1, o.crunch);
  return r;
};

/** Fraction of the energy above `hz`, by a first difference high-pass of a one-pole split. */
const hfShare = (x: Float32Array, hz: number): number => {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / SR);
  let lp = 0;
  let hi = 0;
  let all = 0;
  for (let i = 0; i < x.length; i++) {
    lp += (x[i] - lp) * k;
    const h = x[i] - lp;
    hi += h * h;
    all += x[i] * x[i];
  }
  return hi / (all + 1e-12);
};

describe('Tin Whisker through the socket host', () => {
  it('kit loop: finite, under the ceiling, every part on its bus; the wire is single (mono)', () => {
    const r = renderer();
    const st = newLoopState(0);
    scheduleLoop(r.writer, st, SR, r.at(12));
    const peaks = new Array<number>(10).fill(0);
    r.onQuantum = (o) => {
      for (let k = 0; k < 10; k++) {
        const L = o.host.bus.roleBufs[k * 2];
        for (let i = 0; i < QUANTUM; i++) peaks[k] = Math.max(peaks[k], Math.abs(L[i]));
      }
    };
    const { left, right } = r.render(12);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    for (const role of [Role.Kick, Role.Snare, Role.Hat, Role.Tom, Role.Bass, Role.Pluck, Role.Bell]) expect(peaks[role], ROLE_NAMES[role]).toBeGreaterThan(0.02);
    for (let i = 0; i < left.length; i += 97) expect(left[i]).toBeCloseTo(right[i], 5);
    expect(r.host.report[RH.chipA]).toBe(SoundChipId.TinWhisker);
  }, 60000);

  /**
   * The noted risk (16): one-bit output is harsh and full of alias noise. The volume check: every kit, at low and
   * high Crunch, settled by the bus's own trim, sits within 3 LU of −16 LUFS, and the limiter isn't being leant on
   * (the share of samples pinned at the ceiling stays small). The figures are logged for H15. This measures level
   * and spectrum, not whether it's tiring: that's the owner's ear.
   */
  it('loudness check: every kit at low and high Crunch is within target after the bus, without leaning on the limiter', () => {
    const rows: string[] = [];
    const sparrow = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installSparrow(rom, 0)], host: { chipId: SoundChipId.Sparrow } });
    scheduleLoop(sparrow.writer, newLoopState(0), SR, sparrow.at(16));
    const sp = sparrow.render(16);
    const spHf = hfShare(sp.left.subarray(6 * SR), 6000);
    rows.push(`sparrow (reference): LUFS ${loudnessLufs(sp.left, sp.right, SR, 6 * SR, 16 * SR).toFixed(1)}, energy > 6 kHz ${(spHf * 100).toFixed(1)} %`);
    for (let kit = 0; kit < 3; kit++) {
      for (const crunch of [0.2, 0.9]) {
        const r = renderer({ crunch });
        r.host.applyNow(SocketOp.setKit, -1, 0, kit);
        scheduleLoop(r.writer, newLoopState(0), SR, r.at(16));
        const { left, right } = r.render(16);
        const lufs = loudnessLufs(left, right, SR, 6 * SR, 16 * SR);
        let pinned = 0;
        for (let i = 6 * SR; i < 16 * SR; i++) if (Math.abs(left[i]) > LIMITER_CEILING * 0.995) pinned++;
        const pin = pinned / (10 * SR);
        const hf = hfShare(left.subarray(6 * SR), 6000);
        rows.push(`${KIT_NAMES[kit]} Crunch ${crunch}: LUFS ${lufs.toFixed(1)}, pinned ${(pin * 100).toFixed(2)} %, energy > 6 kHz ${(hf * 100).toFixed(1)} %`);
        expect(scan(left, right).nonFinite).toBe(0);
        expect(Math.abs(lufs - -16), `${KIT_NAMES[kit]} crunch ${crunch}: ${lufs}`).toBeLessThanOrEqual(3);
        expect(pin, `${KIT_NAMES[kit]} crunch ${crunch} pinned`).toBeLessThan(0.05);
      }
    }
    console.log(rows.join('\n'));
  }, 120000);

  const crushed = (r: OfflineRenderer) => {
    const w = r.writer;
    const anchor = 1000;
    w.claim(0, anchor, Tier.Keeper, 1, Role.Kick, true, false);
    for (let k = 0; k < 8; k++) pressureStep(w, r.at(0.1 + k * 0.05), k, 2000 + k * 100);
    const times: number[] = [];
    for (let b = 0; b < 16; b++) {
      const t = r.at(1 + b * 0.5);
      times.push(t);
      w.strike(t, anchor, Role.Kick, 55, 1, 0, false);
    }
    return times;
  };

  const kickUnderCrush = (r: OfflineRenderer, times: number[]) => {
    let idx = 0;
    let heard = 0;
    let crush = 0;
    let conservedOk = true;
    let cur = 0;
    let open = false;
    let stageAtHit = 0;
    r.onQuantum = (o) => {
      const f1 = o.host.frame;
      const f0 = f1 - QUANTUM;
      const chip = o.host.chip as TinWhisker;
      if (!chip.pool.conserved()) conservedOk = false;
      const kb = o.host.bus.roleBufs[Role.Kick * 2];
      if (open && f0 > times[idx] + 0.06 * SR) {
        if (stageAtHit === Pressure.Crush) {
          crush++;
          if (cur > 0.05) heard++;
        }
        open = false;
        idx++;
      }
      if (!open && idx < times.length && f1 > times[idx]) {
        open = true;
        cur = 0;
        stageAtHit = o.host.report[RH.pressure] | 0;
      }
      if (open) for (let i = 0; i < QUANTUM; i++) cur = Math.max(cur, Math.abs(kb[i]));
    };
    const { left, right } = r.render(10);
    return { heard, crush, conservedOk, s: scan(left, right) };
  };

  it("Keeper's kick is heard under Crush, chip alone", () => {
    const r = renderer();
    const res = kickUnderCrush(r, crushed(r));
    expect(res.crush).toBeGreaterThan(5);
    expect(res.heard).toBe(res.crush);
    expect(res.conservedOk).toBe(true);
    expect(res.s.nonFinite).toBe(0);
    expect(res.s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
  }, 60000);

  it("Keeper's kick is heard under Crush on a share of 12 (socket A, with Sparrow in socket B), and in socket B it's finite", () => {
    const r = renderer();
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Sparrow, 12);
    const res = kickUnderCrush(r, crushed(r));
    expect((r.host.chip as TinWhisker).pool.n).toBe(12);
    expect(res.crush).toBeGreaterThan(5);
    expect(res.heard).toBe(res.crush);
    expect(res.s.nonFinite).toBe(0);
    expect(res.s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);

    const b = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installSparrow(rom, 0)], host: { chipId: SoundChipId.Sparrow } });
    b.host.applyNow(Op.installChip, -1, 1, SoundChipId.TinWhisker, 11);
    b.writer.claim(0, 1000, Tier.Keeper, 1, Role.Kick, true, false);
    for (let k = 0; k < 8; k++) pressureStep(b.writer, b.at(0.1 + k * 0.05), k, 2000 + k * 100);
    scheduleLoop(b.writer, newLoopState(0), SR, b.at(6));
    const out = b.render(6);
    const sb = scan(out.left, out.right);
    expect(sb.nonFinite).toBe(0);
    expect(sb.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(sb.peak).toBeGreaterThan(0.01);
    expect(b.host.report[RH.chipB]).toBe(SoundChipId.TinWhisker);
  }, 90000);

  it('a role mute (Op.setLevel) reaches the wire at source', () => {
    const r = renderer();
    r.writer.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
    r.host.applyNow(Op.setLevel, -1, Role.Kick, 1, 1);
    r.writer.strike(100, 1, Role.Kick, 55, 1, 0, false);
    let peak = 0;
    r.onQuantum = (o) => {
      const L = o.host.bus.roleBufs[Role.Kick * 2];
      for (let i = 0; i < QUANTUM; i++) peak = Math.max(peak, Math.abs(L[i]));
    };
    r.render(0.4);
    expect(peak).toBeLessThan(0.001);
    r.host.applyNow(Op.setLevel, -1, Role.Kick, 1, 0);
    r.writer.strike(r.at(0.5), 1, Role.Kick, 55, 1, 0, false);
    r.render(0.3);
    expect(peak).toBeGreaterThan(0.2);
  });

  it('hot-swap: into and out of Tin Whisker, the tail is valid and voices carry over', () => {
    const r = renderer();
    r.writer.claim(0, 1, Tier.Full, 0, Role.Lead, false, false);
    r.writer.sustain(0, 1, 440, 0.6, 0.2, 0);
    r.writer.strike(0, 1, Role.Lead, 440, 0.8, 0, false);
    const a = r.render(0.5);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    const b = r.render(0.5);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.TinWhisker, 23);
    const c = r.render(0.5);
    for (const x of [a, b, c]) {
      const s = scan(x.left, x.right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    }
    expect((r.host.chip as TinWhisker).has(1)).toBe(true);
    expect(scan(c.left, c.right).peak).toBeGreaterThan(0.01);
    const rep = new Float64Array(REPORT_SIZE);
    expect((r.host.chip as TinWhisker).writeReport(rep, REPORT_VOICES_BASE, 48)).toBeGreaterThanOrEqual(1);
  }, 60000);

  it('stress: all 23 slots active renders over 2× real time', () => {
    const r = renderer();
    r.host.applyNow(34, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as TinWhisker;
    expect(chip.unitsInUse()).toBe(23);
    const secs = 10;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Tin Whisker stress factor: ${factor.toFixed(1)}× real time (23 slots active; machine under load)`);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);
});

describe('Tin Whisker + Copper: the wire tapped into the Cross-Bus ring', () => {
  type Tap = { setCrossBus: (a: number, b: number, n: number) => void; tap: (b: number) => void; wireAt: number; wireLen: number };
  const ringOf = (mem: Uint8Array) => mem.slice(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES);
  const play = (c: ReturnType<typeof makeChip>) => {
    c.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    c.chip.sustain(1, 110, 0.8, 0.2, 0, 0);
    c.chip.strike(1, Role.Bass, 110, 0.8, 0, false, 1, 0);
  };

  it('closed (the default, and any other video chip): nothing is written anywhere', () => {
    const c = makeChip();
    const before = c.mem.slice();
    play(c);
    c.run(quantaFor(0.5));
    expect(Array.from(ringOf(c.mem))).toEqual(Array.from(ringOf(before)));
    expect(c.mem).toEqual(before);
  });

  it('open: the wire goes into the ring, a bit per line, and nothing else in memory changes', () => {
    const c = makeChip();
    const before = c.mem.slice();
    (c.chip as unknown as Tap).setCrossBus(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES, 1);
    play(c);
    c.run(quantaFor(0.5));
    const r = ringOf(c.mem);
    expect(r[0]).toBe(CROSS_WIRE_MAGIC);
    expect(r[1]).toBeGreaterThanOrEqual(CROSS_WIRE_DATA);
    // 0.5 s at 14.4 kHz = 900 bytes: the ring has wrapped, and holds both levels of the wire.
    let ones = 0;
    for (let i = CROSS_WIRE_DATA; i < CROSS_WIRE_BYTES; i++) for (let b = 0; b < 8; b++) ones += (r[i] >> b) & 1;
    const bits = (CROSS_WIRE_BYTES - CROSS_WIRE_DATA) * 8;
    expect(ones).toBeGreaterThan(bits * 0.05);
    expect(ones).toBeLessThan(bits * 0.95);
    for (let i = 0; i < before.length; i++) if (i < CROSS_WIRE_BASE || i >= CROSS_WIRE_BASE + CROSS_WIRE_BYTES) if (c.mem[i] !== before[i]) throw new Error(`wrote $${i.toString(16)}`);
  });

  it('silence: the head keeps moving and every line is low (silence flips nothing)', () => {
    const c = makeChip();
    (c.chip as unknown as Tap).setCrossBus(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES, 1);
    c.run(quantaFor(0.1));
    const h0 = c.mem[CROSS_WIRE_BASE + 1];
    c.run(2);
    expect(c.mem[CROSS_WIRE_BASE + 1]).not.toBe(h0);
    const r = ringOf(c.mem);
    for (let i = CROSS_WIRE_DATA; i < CROSS_WIRE_BYTES; i++) expect(r[i]).toBe(0);
  });

  it('a line is the majority of its samples; bytes pack oldest bit first, at CROSS_WIRE_HZ', () => {
    const c = makeChip();
    const t = c.chip as unknown as Tap;
    t.setCrossBus(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES, 1);
    const step = SR / CROSS_WIRE_HZ;
    // One line high, then seven low, a few times over.
    let ph = 0;
    for (let line = 0; line < 64; line++) {
      const bit = line % 8 === 0 ? 1 : 0;
      ph += step;
      while (ph >= 1) {
        t.tap(bit);
        ph -= 1;
      }
    }
    const r = ringOf(c.mem);
    const written = r[1] - CROSS_WIRE_DATA;
    expect(written).toBeGreaterThanOrEqual(7);
    for (let i = 0; i < written - 1; i++) expect(r[CROSS_WIRE_DATA + i] & 0xfe, `byte ${i}`).toBe(0);
    let lsb = 0;
    for (let i = 0; i < written; i++) lsb += r[CROSS_WIRE_DATA + i] & 1;
    expect(lsb).toBeGreaterThanOrEqual(written - 1);
  });

  it('a wild range closes it; at most 256 bytes are ever written, and closing clears the magic', () => {
    const c = new TinWhisker();
    const mem = new Uint8Array(MEM_SIZE);
    const t = c as unknown as Tap & { mem: Uint8Array };
    t.mem = mem;
    for (const [a, b] of [[-1, 0], [Number.NaN, 5], [10, 10], [10, 14], [0xfff0, Number.NaN]]) {
      t.setCrossBus(a, b, 1);
      expect(t.wireAt).toBe(-1);
    }
    t.setCrossBus(0xf000, 0x10000 + 50, 1);
    expect(t.wireAt).toBe(0xf000);
    expect(t.wireLen).toBe(256);
    for (let i = 0; i < 40000; i++) t.tap(i & 1);
    for (let i = 0; i < MEM_SIZE; i++) if (i < 0xf000 || i >= 0xf100) expect(mem[i]).toBe(0);
    expect(mem[0xf000]).toBe(CROSS_WIRE_MAGIC);
    t.setCrossBus(-1, 0, 0);
    expect(mem[0xf000]).toBe(0);
    expect(t.wireAt).toBe(-1);
  });

  it('rule 5: the sound is sample-identical with the ring open, closed, or full of garbage', () => {
    const render = (mode: 'closed' | 'open' | 'garbage') => {
      const c = makeChip({ crunch: 0.8 });
      if (mode !== 'closed') (c.chip as unknown as Tap).setCrossBus(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES, 1);
      for (let i = 0; i < 6; i++) {
        c.chip.claim(i, Tier.Medium, 0, [Role.Bass, Role.Lead, Role.Pad][i % 3], false, false);
        c.chip.sustain(i, 110 * (1 + i * 0.37), 0.6, 0.5, 0, 0);
        c.chip.strike(i, [Role.Bass, Role.Lead, Role.Pad][i % 3], 110 * (1 + i * 0.37), 0.8, 0, false, 1, 0);
      }
      c.chip.claim(50, Tier.Keeper, 1, Role.Kick, true, false);
      let seed = 3;
      const out = new Float32Array(quantaFor(0.6) * QUANTUM);
      for (let q = 0; q < quantaFor(0.6); q++) {
        if (mode === 'garbage') for (let i = 0; i < CROSS_WIRE_BYTES; i++) c.mem[CROSS_WIRE_BASE + i] = (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
        if (q % 40 === 0) c.chip.strike(50, Role.Kick, 55, 1, 0, false, 1, 0);
        const { mono } = c.run(1, true);
        out.set(mono!, q * QUANTUM);
      }
      return out;
    };
    const closed = render('closed');
    const open = render('open');
    const garbage = render('garbage');
    expect(scan(closed, closed).nonFinite).toBe(0);
    for (let i = 0; i < closed.length; i++) {
      if (open[i] !== closed[i] || garbage[i] !== closed[i]) throw new Error(`sample ${i} differs`);
    }
  });

  it('rule 4: the tap allocates nothing (no new fields or replaced buffers while it runs)', () => {
    const c = makeChip();
    (c.chip as unknown as Tap).setCrossBus(CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES, 1);
    play(c);
    c.run(4);
    const o = c.chip as unknown as Record<string, unknown>;
    const keys = Object.keys(o);
    const objs = keys.filter((k) => typeof o[k] === 'object' && o[k] !== null).map((k) => [k, o[k]] as const);
    c.run(quantaFor(1));
    expect(Object.keys(o)).toEqual(keys);
    for (const [k, v] of objs) expect(o[k], k).toBe(v);
    for (const k of ['wireAt', 'wireLen', 'wireHead', 'wireStep', 'wirePh', 'wireN', 'wireOnes', 'wireByte', 'wireBits']) expect(typeof o[k], k).toBe('number');
  });

  it('through the real path: Copper seated opens the ring; Glyph seated leaves it shut', async () => {
    const { Harness, standardScript } = await import('../../../../tools/crawler/harness');
    const go = (video: number) => {
      const h = new Harness({ slot: 6, chip: SoundChipId.TinWhisker, log: false });
      h.gov.restoreChips([{ id: SoundChipId.TinWhisker, pinned: true }], { id: video, pinned: true }, 23, 0);
      const before = ringOf(h.renderer.wm.mem);
      h.run(standardScript(3), 3, 0);
      return { before, after: ringOf(h.renderer.wm.mem) };
    };
    const cu = go(VideoChipId.Copper);
    expect(cu.after[0]).toBe(CROSS_WIRE_MAGIC);
    expect(cu.after.slice(CROSS_WIRE_DATA).some((b) => b !== 0)).toBe(true);
    const gl = go(VideoChipId.Glyph);
    expect(Array.from(gl.after)).toEqual(Array.from(gl.before));
  }, 120000);
});
