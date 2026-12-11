import { describe, it, expect } from 'vitest';
import { installMarrow, RECIPES, KITS_DATA, KIT_NAMES } from './kit';
import { M_HEADER, M_ROLEMAP, MHH, M_PATCHES, M_PATCH_BYTES, MPF, M_WAVES, M_TIMBRE } from './layout';
import { Marrow, MARROW_DESC, FILTER_UNITS, FILTER_MIN_SHARE, createMarrow } from './marrow';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, Pressure } from '../../../core/types';
import { Op, RH, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICES_BASE, UnitFlag } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { OfflineRenderer, scan } from '../../../audio/offline';
import { installLawDefaults } from '../../../memory/tables';
import { LIMITER_CEILING } from '../../../safety/limiter';
import { installHalcyon } from '../halcyon/kit';
import { loadSiliconSeed, SILICON_KEY } from './silicon';

const SR = 48000;
const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];

function makeChip(o: { crunch?: number; half?: 0 | 1; units?: number; silicon?: number; seed?: number } = {}) {
  const half = o.half ?? 0;
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  installMarrow(mem, half);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Marrow();
  chip.init({ sampleRate: SR, mem, poked, patchBase: half === 0 ? PATCH_A : PATCH_B, half, units: 23, unitOffset: 0, seed: o.seed ?? 1, silicon: o.silicon });
  if (o.units !== undefined) chip.setUnits(o.units);
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch: o.crunch ?? 0.2, bpm: 120, beatsPerBar: 4 };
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
  return { mem, chip, run, bufs, frame };
}

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
const diff = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / n);
};
const zc = (x: Float32Array, a: number, b: number) => {
  let n = 0;
  for (let i = a + 1; i < b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return n / ((b - a) / SR);
};
const hostFor = (extra: Record<string, unknown> = {}) =>
  new OfflineRenderer({ installers: [installLawDefaults, (rom) => installMarrow(rom, 0)], host: { chipId: SoundChipId.Marrow, ...extra } });

describe('Marrow ROM install', () => {
  it('writes header, tables, 3 kits and the 10 role recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installMarrow(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + M_HEADER + MHH.magic]).toBe(0x4d);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + M_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      expect(KIT_NAMES.length).toBe(3);
      expect(M_TIMBRE + 16 * 4).toBeLessThanOrEqual(M_PATCHES);
      expect(M_WAVES + 8).toBeLessThanOrEqual(M_TIMBRE);
      expect(M_PATCHES + 30 * M_PATCH_BYTES).toBeLessThan(0x1000);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installMarrow(rom, 0);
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
});

describe('Marrow: the 23 circuit units', () => {
  it('descriptor: tiers 1/3/5, Keeper 5, pressureFree 5, the filter 8 and permanent, eight short patch names', () => {
    expect(MARROW_DESC.id).toBe(SoundChipId.Marrow);
    expect(MARROW_DESC.tiers).toEqual({ thin: 1, medium: 3, full: 5, keeper: 5 });
    expect(MARROW_DESC.keeperUnits).toBe(5);
    expect(MARROW_DESC.pressureFree).toBe(5);
    expect(MARROW_DESC.permanentUnits).toBe(8);
    expect(MARROW_DESC.kits.length).toBe(3);
    expect(MARROW_DESC.tickRate).toBe(50);
    expect(MARROW_DESC.patchNames!.length).toBe(8);
    for (const n of MARROW_DESC.patchNames!) expect(n.length).toBeLessThanOrEqual(6);
  });

  it('three Full oscillators plus the filter is exactly 23', () => {
    const { chip, run } = makeChip();
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.countFree()).toBe(15);
    for (let i = 1; i <= 3; i++) chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
    expect(chip.unitsInUse() + FILTER_UNITS).toBe(23);
    expect(chip.pool.countFree()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
    run(quantaFor(0.3));
    expect(chip.pool.conserved()).toBe(true);
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    let perm = 0;
    for (let u = 0; u < 23; u++) if ((rep[REPORT_UNIT_FLAGS_BASE + u] | 0) & UnitFlag.Permanent) perm++;
    expect(perm).toBe(8);
  });

  it('every tier claims its cost, on top of the permanent 8, and gives it all back', () => {
    for (const [tier, cost] of [[Tier.Thin, 1], [Tier.Medium, 3], [Tier.Full, 5]] as const) {
      const { chip, run } = makeChip();
      chip.claim(1, tier, 0, Role.Pad, false, false);
      expect(chip.unitsInUse()).toBe(cost);
      expect(chip.pool.conserved()).toBe(true);
      chip.strike(1, Role.Pad, 220, 1, 0, false, 1, 0);
      run(quantaFor(0.1));
      chip.release(1);
      run(quantaFor(2));
      expect(chip.voiceCount()).toBe(0);
      expect(chip.unitsInUse()).toBe(0);
      expect(chip.pool.countFree()).toBe(15);
    }
    // The Keeper's reservation too, and reset never frees the filter.
    const { chip } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    expect(chip.unitsInUse()).toBe(5);
    chip.reset();
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.countFree()).toBe(15);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a crowded chip shares (stage 3+) and Crushes while conserving every unit, with the filter still 8', () => {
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
      expect(Array.from(chip.pool.owner).filter((o) => o === -2).length).toBe(8);
      max = Math.max(max, chip.pool.stage);
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(max).toBeGreaterThanOrEqual(Pressure.Share);
  });
});

describe('Marrow: every role sounds, and is recognisable at Thin', () => {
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

  it('Thin is a plain square past the filter; Medium has lost the odd waves; Full keeps them', () => {
    const priv = (c: Marrow) => c as unknown as { vBits: Uint8Array; vRouted: Uint8Array };
    const at = (tier: number) => {
      const { chip, run, mem } = makeChip();
      mem[PATCH_A + M_PATCHES + Role.Lead * M_PATCH_BYTES + MPF.wave] = 5; // saw+pulse
      mem[PATCH_A + M_PATCHES + Role.Lead * M_PATCH_BYTES + MPF.waveAt] = 255;
      chip.claim(1, tier as Tier, 0, Role.Lead, false, false);
      chip.sustain(1, 220, 0.6, 0.1, 0, 0);
      run(4);
      return { bits: priv(chip).vBits[0], routed: priv(chip).vRouted[0] };
    };
    expect(at(Tier.Thin)).toEqual({ bits: 4, routed: 0 });
    expect(at(Tier.Medium)).toEqual({ bits: 1, routed: 1 });
    expect(at(Tier.Full)).toEqual({ bits: 5, routed: 1 });
  });

  it('Thin kick: a falling pitch and it ends; Thin hat: bright', () => {
    {
      const { chip, run } = makeChip();
      chip.claim(1, Tier.Thin, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      expect(zc(mono!, Math.round(0.01 * SR), Math.round(0.05 * SR))).toBeGreaterThan(zc(mono!, Math.round(0.13 * SR), Math.round(0.2 * SR)) * 1.5);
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

describe('Marrow: the one filter', () => {
  it('per-bus state IS one filter: the sum of two roles rendered together equals one filter fed both, sample for sample', () => {
    // Same requests, same coefficients: two voices on different buses vs the same two voices on the same bus.
    const both = (roleB: Role) => {
      const { chip, run, mem } = makeChip();
      // Same patch for both roles, so only the bus differs.
      mem[PATCH_A + M_ROLEMAP + Role.Pad] = Role.Lead;
      mem[PATCH_A + M_ROLEMAP + Role.Pluck] = Role.Lead;
      // And the same program, so that only the bus differs.
      mem.copyWithin(programAddr(programSlotFor(0, Role.Pluck)), programAddr(programSlotFor(0, Role.Pad)), programAddr(programSlotFor(0, Role.Pad)) + 256);
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.claim(2, Tier.Full, 0, roleB, false, false);
      chip.sustain(1, 110, 0.25, 0.2, 0, 0);
      chip.sustain(2, 277, 0.25, 0.2, 0, 0);
      return run(quantaFor(1), true).mono!;
    };
    const apart = both(Role.Pluck);
    const together = both(Role.Pad);
    expect(rms(together)).toBeGreaterThan(0.02);
    expect(diff(apart, together)).toBeLessThan(1e-3);
  });

  it('a voice with grip drags the cutoff for everyone: a bass strike moves the pad\'s filter', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(1, 330, 0.5, 0.1, 0, 0);
    run(quantaFor(0.8));
    const before = chip.filterHz;
    chip.claim(2, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(2, 55, 0.8, 0.1, 0, 0);
    run(quantaFor(0.6));
    const after = chip.filterHz;
    expect(after).toBeLessThan(before * 0.8);
    chip.release(2);
    run(quantaFor(1.5));
    expect(chip.filterHz).toBeGreaterThan(after * 1.2);
  });

  it('the pad\'s own output changes when a bass joins the filter (their fates are tied)', () => {
    const render = (withBass: boolean) => {
      const { chip, bufs, frame } = makeChip();
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(1, 330, 0.5, 0.1, 0, 0);
      if (withBass) {
        chip.claim(2, Tier.Full, 0, Role.Bass, false, false);
        chip.sustain(2, 55, 0.8, 0.1, 0, 0);
      }
      const n = quantaFor(0.8);
      const pad = new Float32Array(n * QUANTUM);
      for (let q = 0; q < n; q++) {
        for (const b of bufs) b.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
        pad.set(bufs[Role.Pad * 2], q * QUANTUM);
      }
      return pad;
    };
    expect(diff(render(true), render(false))).toBeGreaterThan(0.005);
  });

  it('a kick pings the filter: the ping is in its filtered output, and there is no ping at Thin', () => {
    const tail = (ping: number) => {
      const { chip, run, mem } = makeChip();
      const pb = PATCH_A + M_PATCHES + Role.Kick * M_PATCH_BYTES;
      mem[pb + MPF.ping] = ping;
      chip.claim(1, Tier.Full, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      return run(quantaFor(0.25), true).mono!;
    };
    expect(diff(tail(255), tail(0))).toBeGreaterThan(0.01);
  });

  it('routing: a voice past the filter ignores the cutoff; a routed one does not', () => {
    const go = (route: number, cutByte: number) => {
      const { chip, run, mem } = makeChip();
      const pb = PATCH_A + M_PATCHES + Role.Lead * M_PATCH_BYTES;
      mem[pb + MPF.route] = route;
      mem[PATCH_A + MHH.cutoff] = cutByte;
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 220, 0.6, 0.1, 0, 0);
      return run(quantaFor(0.4), true).mono!;
    };
    expect(diff(go(0, 20), go(0, 230))).toBeLessThan(1e-6);
    expect(diff(go(1, 20), go(1, 230))).toBeGreaterThan(0.01);
  });

  it('low, band and high read one state at once: three roles, three outputs, one cutoff', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false); // low
    chip.claim(2, Tier.Full, 0, Role.Snare, false, false); // band
    chip.claim(3, Tier.Full, 0, Role.Hat, false, false); // high
    chip.strike(2, Role.Snare, 190, 1, 0, false, 1, 0);
    chip.strike(3, Role.Hat, 5000, 1, 0, false, 1, 0);
    chip.sustain(1, 55, 0.6, 0.1, 0, 0);
    const { peak } = run(quantaFor(0.1));
    expect(peak[Role.Bass]).toBeGreaterThan(0.02);
    expect(peak[Role.Snare]).toBeGreaterThan(0.02);
    expect(peak[Role.Hat]).toBeGreaterThan(0.02);
  });
});

describe('Marrow: the silicon lottery', () => {
  const lead = (silicon?: number, seed?: number) => {
    const { chip, run } = makeChip({ silicon, seed });
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(1, 110, 0.7, 0.4, 0, 0);
    chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
    return run(quantaFor(0.6), true).mono!;
  };

  it('a fixed seed is deterministic; different seeds sound different; none given is the factory one', () => {
    expect(diff(lead(777), lead(777))).toBe(0);
    expect(diff(lead(), lead())).toBe(0);
    expect(diff(lead(777), lead(123456))).toBeGreaterThan(0.002);
  });

  it('the curve is the installation\'s, not the Cartridge\'s: the Cartridge seed doesn\'t move it, and reset keeps it', () => {
    const a = makeChip({ silicon: 99, seed: 1 }).chip;
    const b = makeChip({ silicon: 99, seed: 5000 }).chip;
    const c = makeChip({ silicon: 100, seed: 1 }).chip;
    let same = 0;
    let other = 0;
    for (let i = 0; i < 160; i++) {
      same += Math.abs(a.siliconAt(i) - b.siliconAt(i));
      other += Math.abs(a.siliconAt(i) - c.siliconAt(i));
    }
    expect(same).toBe(0);
    expect(other).toBeGreaterThan(1);
    const before = a.siliconAt(40);
    a.reset();
    expect(a.siliconAt(40)).toBe(before);
  });

  it('curves stay small: nobody\'s Marrow is far from the kit, over a thousand seeds', () => {
    for (let s = 0; s < 1000; s++) {
      const { chip } = makeChip({ silicon: Math.imul(s, 0x9e3779b1) >>> 0 });
      for (let i = 0; i < 160; i += 8) expect(Math.abs(chip.siliconAt(i))).toBeLessThan(0.6);
    }
  }, 60000);

  it('the seed never reaches Working Memory (so never a Cartridge): tables are byte-identical across seeds', () => {
    const a = makeChip({ silicon: 1 });
    const b = makeChip({ silicon: 2 });
    expect(a.mem.subarray(PATCH_A, PATCH_A + 0x1000)).toEqual(b.mem.subarray(PATCH_A, PATCH_A + 0x1000));
  });

  it('reaches the chip through the socket host', () => {
    const r = hostFor({ silicon: 42 });
    const direct = makeChip({ silicon: 42 }).chip;
    expect((r.host.chip as Marrow).siliconAt(30)).toBe(direct.siliconAt(30));
  });
});

describe('Marrow: where the seed lives', () => {
  const mapStore = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };
  it('set once: generated on first run, the same ever after', () => {
    const st = mapStore();
    const a = loadSiliconSeed(st, () => 0.25);
    const b = loadSiliconSeed(st, () => 0.75);
    expect(a).toBe(b);
    expect(st.m.get(SILICON_KEY)).toBe(String(a));
  });
  it('a damaged stored value is replaced; blocked storage still gives a chip', () => {
    const st = mapStore();
    st.m.set(SILICON_KEY, 'not a number');
    expect(loadSiliconSeed(st, () => 0.5)).toBeGreaterThan(0);
    expect(Number(st.m.get(SILICON_KEY))).toBeGreaterThan(0);
    const blocked = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(loadSiliconSeed(blocked, () => 0.5)).toBeGreaterThan(0);
    expect(loadSiliconSeed(null, () => 0)).toBeGreaterThan(0);
  });
  it('site data blocked: just reading localStorage throws, and the seed still comes back', () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      expect(loadSiliconSeed(undefined, () => 0.5)).toBeGreaterThan(0);
      expect(loadSiliconSeed()).toBeGreaterThan(0);
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe('Marrow: the universal laws and Crunch', () => {
  it('collision rings one voice and syncs the other, for the coupling\'s length, at Full only', () => {
    const go = (cpl: boolean, tier: Tier = Tier.Full) => {
      const { chip, bufs, frame } = makeChip();
      chip.claim(1, tier, 0, Role.Bass, false, false);
      chip.claim(2, tier, 0, Role.Lead, false, false);
      chip.sustain(1, 110, 0.5, 0.2, 0, 0);
      chip.sustain(2, 293, 0.5, 0.2, 0, 0);
      const m = () => {
        for (const b of bufs) b.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
      };
      for (let q = 0; q < quantaFor(0.1); q++) m();
      if (cpl) chip.couple(1, 2, 0.9, 0.3);
      const n = quantaFor(0.25);
      const a = new Float32Array(n * QUANTUM);
      const b = new Float32Array(n * QUANTUM);
      for (let q = 0; q < n; q++) {
        m();
        a.set(bufs[Role.Bass * 2], q * QUANTUM);
        b.set(bufs[Role.Lead * 2], q * QUANTUM);
      }
      return { a, b };
    };
    const off = go(false);
    const on = go(true);
    expect(diff(off.a, on.a)).toBeGreaterThan(0.002); // the ringed voice
    expect(diff(off.b, on.b)).toBeGreaterThan(0.002); // the synced voice
    const mOff = go(false, Tier.Medium);
    const mOn = go(true, Tier.Medium);
    expect(diff(mOff.a, mOn.a)).toBeLessThan(1e-5); // Medium has lost modulation
  });

  it('fusion locks a detuned oscillator on (spare units only), and gives them back under Pressure', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, -1, 0);
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    run(quantaFor(0.6));
    expect(chip.pool.units[0]).toBe(8);
    expect(chip.pool.borrowed[0]).toBe(3);
    for (let i = 10; i < 16; i++) {
      chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(i, 330, 0.4, 0.2, 0, 0);
    }
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('thinning: Pressure takes a voice from Full to Medium to Thin, and it leaves the filter at Thin', () => {
    const { chip, run } = makeChip();
    for (let i = 0; i < 12; i++) {
      chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(i, 220, 0.2 + i * 0.02, 0.2, 0, 0);
    }
    const routed = (chip as unknown as { vRouted: Uint8Array }).vRouted;
    let sawUnrouted = false;
    for (let k = 0; k < 60; k++) {
      run(4);
      for (let i = 0; i < 12; i++) if (chip.pool.units[i] === 1 && !routed[i]) sawUnrouted = true;
    }
    expect(sawUnrouted).toBe(true);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('sharing: at Share and Crush the filter lurches between voices', () => {
    const { chip, run } = makeChip();
    for (let i = 0; i < 30; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Bass : Role.Lead, false, false);
      chip.sustain(i, i % 2 ? 55 : 660, 0.5, i % 2 ? 0 : 1, 0, 0);
    }
    run(quantaFor(1));
    expect(chip.pool.stage).toBeGreaterThanOrEqual(Pressure.Share);
    let lo = Infinity;
    let hi = 0;
    for (let k = 0; k < 40; k++) {
      run(4);
      lo = Math.min(lo, chip.filterHz);
      hi = Math.max(hi, chip.filterHz);
    }
    expect(hi / lo).toBeGreaterThan(1.3);
  });

  it('echo: the filter opens and rings, costing no units; with no filter there is no echo', () => {
    const { chip, run } = makeChip();
    chip.strike(5, Role.Pluck, 880, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(0);
    expect(chip.unitsInUse()).toBe(0);
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    expect(rep[RH.echoCount]).toBe(1);
    const { peak } = run(quantaFor(0.4));
    expect(peak[Role.Pluck]).toBeGreaterThan(0.02);
    expect(chip.unitsInUse()).toBe(0);
    const small = makeChip({ units: 7 });
    small.chip.strike(5, Role.Pluck, 880, 1, 0, true, 1, 0);
    expect(small.run(quantaFor(0.4)).peak[Role.Pluck]).toBe(0);
  });

  it('Crunch high: the filter drifts (cutoff wanders on a held note)', () => {
    const spread = (crunch: number) => {
      const { chip, run } = makeChip({ crunch });
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(1, 220, 0.6, 0.1, 0, 0);
      run(quantaFor(0.8));
      let lo = Infinity;
      let hi = 0;
      for (let k = 0; k < 150; k++) {
        run(4);
        lo = Math.min(lo, chip.filterHz);
        hi = Math.max(hi, chip.filterHz);
      }
      return hi / lo;
    };
    expect(spread(0)).toBeLessThan(1.02);
    expect(spread(1)).toBeGreaterThan(1.3);
  });

  it('Crunch high: the filter self-oscillates while something plays, safely, and stops when nothing does', () => {
    const tailOf = (crunch: number) => {
      const { chip, run, mem } = makeChip({ crunch });
      mem[PATCH_A + MHH.drift] = 0;
      // A very quiet voice holds it open; what we measure is what the filter does by itself.
      chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(2, 110, 0.02, 0, 0, 0);
      run(quantaFor(1.5));
      return { during: chip.filterState() };
    };
    const a = tailOf(0);
    const b = tailOf(1);
    expect(b.during).toBeGreaterThan(a.during * 2);
    expect(b.during).toBeLessThan(5);
    // Nothing through it: it goes quiet by itself (nothing may sing unseen).
    const { chip, run } = makeChip({ crunch: 1 });
    chip.claim(1, Tier.Full, 0, Role.Kick, false, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    run(quantaFor(0.4));
    chip.release(1);
    run(quantaFor(2.5));
    expect(chip.voiceCount()).toBe(0);
    expect(chip.filterState()).toBeLessThan(1e-3);
  });

  it('kits: setKit changes the rendered audio, and all three are playable', () => {
    const go = (kit: number) => {
      const { chip, run } = makeChip();
      chip.setKit(kit);
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(1, 55, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Bass, 55, 1, 0, false, 1, 0);
      return run(quantaFor(0.4), true).mono!;
    };
    const k = [go(0), go(1), go(2)];
    expect(rms(k[0])).toBeGreaterThan(0.02);
    expect(rms(k[1])).toBeGreaterThan(0.02);
    expect(rms(k[2])).toBeGreaterThan(0.02);
    expect(diff(k[0], k[1])).toBeGreaterThan(0.01);
    expect(diff(k[0], k[2])).toBeGreaterThan(0.01);
    expect(diff(k[1], k[2])).toBeGreaterThan(0.01);
  });

  it('every panel parameter and patch field changes the rendered audio', () => {
    const render = (edit: (mem: Uint8Array) => void, crunch = 0.9) => {
      const { chip, run, mem } = makeChip({ crunch });
      edit(mem);
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(1, 110, 0.6, 0.5, 0, 0);
      chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
      chip.strike(9, Role.Bass, 220, 1, 0, true, 1, 0);
      chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(2, 277, 0.3, 0.2, 0, 0);
      return run(quantaFor(1), true).mono!;
    };
    const base = render(() => {});
    const dead: string[] = [];
    for (const p of MARROW_DESC.parameters) {
      const a = render((m) => { m[p.addr] = 0; });
      const b = render((m) => { m[p.addr] = 250; });
      if (diff(a, b) < 1e-3) dead.push(p.id);
    }
    for (const f of MARROW_DESC.patchTable!.fields) {
      const pb = PATCH_A + M_PATCHES + Role.Bass * M_PATCH_BYTES;
      const a = render((m) => {
        m[pb + MPF.wave] = 2;
        m[pb + f.offset] = f.decode === 'enum' ? 0 : 3;
      });
      const b = render((m) => {
        m[pb + MPF.wave] = 2;
        m[pb + f.offset] = f.decode === 'enum' ? (f.options!.length - 1) : 250;
      });
      if (diff(a, b) < 1e-4) dead.push(`patch.${f.id}`);
    }
    expect(rms(base)).toBeGreaterThan(0.01);
    expect(dead).toEqual([]);
  }, 60000);

  it('allocates nothing per render call in the hot path (no new voices, no growth in the send buffers)', () => {
    const { chip, run } = makeChip();
    const before = (chip as unknown as { sendBufs: Float32Array[] }).sendBufs.slice();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(1, 55, 0.6, 0.2, 0, 0);
    run(quantaFor(0.2));
    expect((chip as unknown as { sendBufs: Float32Array[] }).sendBufs).toEqual(before);
  });
});

describe('Marrow: a smaller share', () => {
  it('a share above the filter: the filter stays 8, claims take the highest tier that fits, pressureFree scales', () => {
    const { chip, run } = makeChip({ units: 12 });
    expect(chip.filterFitted).toBe(true);
    expect(chip.pool.n).toBe(12);
    expect(chip.pool.countFree()).toBe(4);
    expect(chip.pool.cfg.pressureFree).toBe(3);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false); // 5 won't fit in 4: Medium
    expect(chip.pool.units[0]).toBe(3);
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false); // 1 left: Thin
    expect(chip.pool.units[1]).toBe(1);
    expect(chip.pool.conserved()).toBe(true);
    chip.sustain(1, 55, 0.5, 0.2, 0, 0);
    chip.sustain(2, 330, 0.5, 0.2, 0, 0);
    run(quantaFor(0.5));
    expect(chip.pool.conserved()).toBe(true);
  });

  it(`below ${FILTER_MIN_SHARE} the filter is pulled: nothing permanent, every unit an oscillator, every voice straight out, and it still plays`, () => {
    for (const u of [10, 8, 7, 3, 1]) {
      const { chip, run } = makeChip({ units: u });
      expect(chip.filterFitted).toBe(false);
      expect(chip.pool.n).toBe(u);
      expect(chip.pool.countFree()).toBe(u);
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(1, 55, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Bass, 55, 1, 0, false, 1, 0);
      const { peak } = run(quantaFor(0.3));
      expect(peak[Role.Bass]).toBeGreaterThan(0.02);
      expect(chip.filterState()).toBe(0);
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('the share moves live, across the filter\'s line, with voices playing: always conserved, always exactly the share', () => {
    const { chip, run } = makeChip();
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 6; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      chip.sustain(i, 220 + i * 40, 0.4, 0.3, 0, 0);
    }
    run(quantaFor(0.2));
    const path = [23, 20, 15, 13, 12, 11, 10, 9, 7, 4, 1, 0, 1, 4, 9, 10, 11, 12, 15, 23];
    for (const k of path) {
      chip.setUnits(k);
      expect(chip.pool.n).toBe(k);
      expect(chip.pool.conserved()).toBe(true);
      const perm = Array.from(chip.pool.owner).slice(0, k).filter((o) => o === -2).length;
      expect(perm).toBe(k >= FILTER_MIN_SHARE ? 8 : 0);
      chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
      const { peak } = run(quantaFor(0.15));
      for (const p of peak) expect(Number.isFinite(p)).toBe(true);
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('Keeper\'s kick is audible under Crush: alone, and at a share of 12', () => {
    for (const units of [23, 12]) {
      const { chip, run } = makeChip({ units });
      chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
      for (let i = 0; i < 30; i++) {
        chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
        chip.sustain(i, 220 * (1 + (i % 5) * 0.25), 0.5, 0.3, 0, 0);
      }
      run(quantaFor(1));
      expect(chip.pool.stage, `share ${units}`).toBe(Pressure.Crush);
      for (let k = 0; k < 6; k++) {
        chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
        const { peak } = run(quantaFor(0.25));
        expect(peak[Role.Kick], `share ${units} kick ${k}`).toBeGreaterThan(0.3);
      }
    }
  });
});

describe('Marrow: Corruption-proof', () => {
  it('random bytes in its whole patch half, its programs and the header never make a non-finite or runaway sample', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 8; trial++) {
      const { chip, mem, run } = makeChip({ crunch: trial / 7 });
      for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      for (let a = programAddr(0); a < programAddr(10); a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      mem[HDR.tickDivider] = (rnd() * 256) | 0;
      mem[HDR.corruptionStage] = trial;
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
      expect(chip.filterState()).toBeLessThan(8);
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('every byte value of every header and patch field decodes safely (resonance, cutoff above all), one at a time', () => {
    const fields: [string, number][] = [];
    for (const [k, off] of Object.entries(MHH)) fields.push([`h.${k}`, PATCH_A + M_HEADER + off]);
    for (const [k, off] of Object.entries(MPF)) fields.push([`p.${k}`, PATCH_A + M_PATCHES + Role.Bass * M_PATCH_BYTES + off]);
    for (const [name, addr] of fields) {
      const { chip, mem, run } = makeChip({ crunch: 0.8 });
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.sustain(1, 110, 0.6, 0.6, 0, 0);
      chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
      for (let b = 0; b < 256; b++) {
        mem[addr] = b;
        const { peak } = run(1);
        expect(Number.isFinite(peak[Role.Bass]), `${name}=${b}`).toBe(true);
        expect(peak[Role.Bass], `${name}=${b}`).toBeLessThan(40);
      }
      expect(chip.filterState(), name).toBeLessThan(8);
    }
  }, 60000);

  it('cutoff and resonance at every extreme, held, stays bounded (the filter can\'t blow up)', () => {
    for (const cut of [0, 1, 128, 254, 255]) {
      for (const res of [0, 170, 255]) {
        const { chip, mem, run } = makeChip({ crunch: 1 });
        mem[PATCH_A + MHH.cutoff] = cut;
        mem[PATCH_A + MHH.resonance] = res;
        mem[HDR.corruptionStage] = 5;
        for (let i = 0; i < 3; i++) {
          chip.claim(i, Tier.Full, 0, Role.Bass, false, false);
          chip.sustain(i, 55 * (i + 1), 1, 1, 0, 0);
          chip.strike(i, Role.Bass, 55 * (i + 1), 1, 0, false, 1, 0);
        }
        const { peak } = run(quantaFor(1));
        expect(Number.isFinite(peak[Role.Bass])).toBe(true);
        expect(chip.filterState()).toBeLessThan(5);
      }
    }
  });

  it('Corruption makes the filter wild, and it heals: once the bytes and the stage are back, so is the sound', () => {
    const render = () => {
      const h = makeChip({ crunch: 0.2, silicon: 5 });
      h.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      h.chip.sustain(1, 220, 0.6, 0.2, 0, 0);
      return h;
    };
    const clean = render();
    clean.run(quantaFor(2));
    const cleanHz = clean.chip.filterHz;
    const wild = render();
    const image = wild.mem.slice(PATCH_A, PATCH_A + 0x1000);
    wild.mem[HDR.corruptionStage] = 4;
    let lo = Infinity;
    let hi = 0;
    for (let k = 0; k < 100; k++) {
      wild.run(4);
      expect(Number.isFinite(wild.chip.filterState())).toBe(true);
      lo = Math.min(lo, wild.chip.filterHz);
      hi = Math.max(hi, wild.chip.filterHz);
    }
    expect(hi / lo).toBeGreaterThan(2); // it went wild
    for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) wild.mem[a] = 37 + (a & 63);
    wild.run(quantaFor(0.5));
    wild.mem.set(image, PATCH_A);
    wild.mem[HDR.corruptionStage] = 0;
    wild.run(quantaFor(2));
    expect(Math.abs(Math.log2(wild.chip.filterHz / cleanHz))).toBeLessThan(0.05);
    expect(wild.chip.filterState()).toBeLessThan(3);
  });

  it('non-finite pitch and strength requests are refused at the door', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.strike(1, Role.Bass, NaN, NaN, NaN, false, NaN, NaN);
    chip.sustain(1, Infinity, NaN, NaN, NaN, NaN);
    const { peak } = run(quantaFor(0.2));
    for (const p of peak) expect(Number.isFinite(p)).toBe(true);
  });
});

describe('Marrow through the socket host', () => {
  it('renders a kit loop valid on every kit: finite, under the ceiling, every role audible', () => {
    for (let kit = 0; kit < 3; kit++) {
      const r = hostFor();
      (r.host.chip as Marrow).setKit(kit);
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
      expect(peaks.map((p, i) => (p > 0.02 ? '' : ROLE_NAMES[i])).filter(Boolean), KIT_NAMES[kit]).toEqual([]);
      expect(r.host.report[RH.chipA]).toBe(SoundChipId.Marrow);
    }
  }, 120000);

  it('finite and under the ceiling with a wrecked filter at Crunch 1, through the real limiter', () => {
    const r = hostFor();
    const mem = r.wm.mem;
    mem[PATCH_A + MHH.resonance] = 255;
    mem[PATCH_A + MHH.cutoff] = 200;
    mem[HDR.corruptionStage] = 5;
    const w = r.writer;
    for (let i = 0; i < 3; i++) {
      w.claim(0, i + 1, Tier.Full, 0, Role.Bass, false, false);
      w.sustain(0, i + 1, 55 * (i + 1), 1, 1, 0);
      w.strike(0, i + 1, Role.Bass, 55 * (i + 1), 1, 0, false);
    }
    const { left, right } = r.render(4);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
  }, 60000);

  it('setTables: an outgoing voice plays its tail on a private snapshot, untouched by the new chip\'s tables', () => {
    const a = makeChip();
    const b = makeChip();
    for (const h of [a, b]) {
      h.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      h.chip.sustain(1, 110, 0.6, 0.2, 0, 0);
      h.chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
      h.run(quantaFor(0.2));
    }
    // The swap: `b` reads a private copy and lets go; its live memory then fills with someone else's tables.
    const snap = b.mem.slice();
    b.chip.setTables(snap);
    b.mem.fill(0x5a, PATCH_A, PATCH_A + 0x1000);
    b.mem.fill(0x5a, programAddr(0), programAddr(10));
    a.chip.release(1);
    b.chip.release(1);
    const ra = a.run(quantaFor(0.6), true).mono!;
    const rb = b.run(quantaFor(0.6), true).mono!;
    expect(diff(ra, rb)).toBeLessThan(1e-6);
    expect(rms(rb, 0, 2000)).toBeGreaterThan(0.005);
  });

  it('hot-swap through the real host: Marrow → Sparrow → Marrow rings out, finite, and the filter is back at 8', () => {
    const r = hostFor();
    const w = r.writer;
    const marrow = r.host.chip as Marrow;
    w.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
    w.strike(0, 1, Role.Kick, 55, 1, 0, false);
    w.claim(0, 2, Tier.Full, 0, Role.Pad, false, false);
    w.sustain(0, 2, 220, 0.6, 0.2, 0);
    w.strike(0, 2, Role.Pad, 220, 0.8, 0, false);
    w.system(SR / 2, Op.installChip, -1, 0, SoundChipId.Sparrow, 23, 440);
    w.system(SR, Op.installChip, -1, 0, SoundChipId.Marrow, 23, 440);
    const { left, right } = r.render(2);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(r.host.swaps).toBe(2);
    expect(r.host.chip).toBe(marrow);
    expect(marrow.pool.conserved()).toBe(true);
    expect(Array.from(marrow.pool.owner).filter((o) => o === -2).length).toBe(8);
  }, 60000);

  it('a real Daughterboard: Marrow in socket B on 11 keeps its filter, and plays from its own half', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installHalcyon(rom, 0)] });
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Marrow, 12);
    const b = r.host.chipB as unknown as Marrow;
    expect(b).toBeInstanceOf(Marrow);
    expect(b.pool.n).toBe(11);
    expect(b.filterFitted).toBe(true);
    expect(r.wm.mem[PATCH_B + M_HEADER + MHH.magic]).toBe(0x4d);
    const w = r.writer;
    w.claim(0, 500, Tier.Full, 0, Role.Pluck, false, false, 1);
    w.strike(0, 500, Role.Pluck, 330, 1, 0, false);
    let peak = 0;
    r.onQuantum = (o) => {
      const L = o.host.bus.roleBufs[Role.Pluck * 2];
      for (let i = 0; i < QUANTUM; i++) peak = Math.max(peak, Math.abs(L[i]));
    };
    const { left, right } = r.render(0.5);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(peak).toBeGreaterThan(0.02);
    expect(b.pool.conserved()).toBe(true);
  }, 60000);

  it('a real Daughterboard: Marrow first on 12 under Crush, the Keeper\'s kick still lands on the real bus', () => {
    const r = hostFor();
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Sparrow, 12);
    const a = r.host.chip as Marrow;
    expect(a.pool.n).toBe(12);
    const w = r.writer;
    w.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 24; i++) {
      w.claim(0, 10 + i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      w.sustain(0, 10 + i, 220 + i * 13, 0.5, 0.3, 0);
    }
    for (let k = 0; k < 8; k++) w.strike(SR + k * (SR / 2), 1, Role.Kick, 55, 1, 0, false);
    let maxStage = 0;
    const peaks = new Array<number>(9).fill(0);
    r.onQuantum = (o) => {
      maxStage = Math.max(maxStage, a.pool.stage);
      const n = Math.floor((o.host.frame - SR) / (SR / 2));
      if (n < 0 || n > 7) return;
      const L = o.host.bus.roleBufs[Role.Kick * 2];
      for (let i = 0; i < QUANTUM; i++) peaks[n] = Math.max(peaks[n], Math.abs(L[i]));
    };
    const { left, right } = r.render(5.2);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(maxStage).toBe(Pressure.Crush);
    for (let k = 0; k < 8; k++) expect(peaks[k], `kick ${k}`).toBeGreaterThan(0.1);
    expect(a.pool.conserved()).toBe(true);
  }, 60000);

  it('a real Daughterboard: socket B on 7 has its filter pulled; the split moves it back, live', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installHalcyon(rom, 0)] });
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Marrow, 16);
    const b = r.host.chipB as unknown as Marrow;
    expect(b.pool.n).toBe(7);
    expect(b.filterFitted).toBe(false);
    expect(b.pool.countFree()).toBe(7);
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Marrow, 9);
    expect(b.pool.n).toBe(14);
    expect(b.filterFitted).toBe(true);
    expect(b.pool.countFree()).toBe(6);
    expect(b.pool.conserved()).toBe(true);
  });

  it('socket B: half 1, patchBase $3000, its own programs and tables; A\'s half is never read', () => {
    const { chip, run, mem } = makeChip({ half: 1 });
    expect(mem[PATCH_B + M_HEADER + MHH.magic]).toBe(0x4d);
    expect(mem[PATCH_A + M_HEADER + MHH.magic]).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    chip.sustain(1, 110, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
    const first = run(quantaFor(0.4), true).mono!;
    expect(rms(first)).toBeGreaterThan(0.01);
    // Same in either half.
    const a = makeChip();
    a.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    a.chip.sustain(1, 110, 0.6, 0.2, 0, 0);
    a.chip.strike(1, Role.Bass, 110, 1, 0, false, 1, 0);
    const second = a.run(quantaFor(0.4), true).mono!;
    expect(diff(first, second)).toBeLessThan(1e-6);
  });

  it('as the second chip at a share: the report keeps to its own pips', () => {
    const { chip, run } = makeChip({ half: 1, units: 12 });
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.5, 0.2, 0, 0);
    run(quantaFor(0.2));
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    let perm = 0;
    let owned = 0;
    for (let u = 0; u < 23; u++) {
      if ((rep[REPORT_UNIT_FLAGS_BASE + u] | 0) & UnitFlag.Permanent) perm++;
      else if (rep[REPORT_UNITS_BASE + u] === 1) owned++;
    }
    expect(perm).toBe(8);
    expect(owned).toBe(3);
  });

  it('reset through the factory: a fresh chip works', () => {
    const c = createMarrow() as Marrow;
    const mem = new Uint8Array(MEM_SIZE);
    mem[HDR.tickDivider] = 128;
    installMarrow(mem, 0);
    c.init({ sampleRate: SR, mem, poked: new Uint8Array(MEM_SIZE / 8), patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 3 });
    expect(c.pool.countFree()).toBe(15);
  });

  it('stress: all 23 active renders over 2× real time', () => {
    const r = hostFor();
    r.host.applyNow(34, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as Marrow;
    expect(chip.pool.countFree()).toBe(0);
    expect(chip.unitsInUse()).toBe(15);
    const secs = 10;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Marrow stress factor: ${factor.toFixed(1)}× real time (23 units active; machine load: shared)`);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);
});
