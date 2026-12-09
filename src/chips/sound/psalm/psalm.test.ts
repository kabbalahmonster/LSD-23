import { CROSS_TEXT_BASE, CROSS_TEXT_BYTES } from '../../../data/cross-bus';
import { VideoChipId } from '../../../core/types';
import { describe, it, expect } from 'vitest';
import { installPsalm, RECIPES, KITS_DATA } from './kit';
import { S_HEADER, S_LADDER, S_ROLEMAP, S_ROWS, S_FRAMES, S_FRAME_BYTES, S_ROW_STEPS, S_PATCHES, S_PATCH_BYTES, PHH, PPF, PFF, Ph, PHONEMES, ROWS_DEFAULT, FRAMES_DEFAULT, ROWS_OPEN_BYTE, CLS_VOWEL, dRows, dRowStep } from './layout';
import { Psalm, PSALM_DESC } from './psalm';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, PROGRAM_BASE, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, Pressure } from '../../../core/types';
import { Op, RH, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICES_BASE, UnitFlag } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { OfflineRenderer, scan } from '../../../audio/offline';
import { installLawDefaults } from '../../../memory/tables';
import { installHalcyon } from '../halcyon/kit';
import { LIMITER_CEILING } from '../../../safety/limiter';
import { SOUND_CHIPS, SOUND_CHIP_DESCS, SOUND_CHIP_INSTALLERS } from '..';

const SR = 48000;

function makeChip(crunch = 0.3, opt: { half?: 0 | 1; units?: number; unitOffset?: number } = {}) {
  const half = opt.half ?? 0;
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  installPsalm(mem, half);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Psalm();
  chip.init({ sampleRate: SR, mem, poked, patchBase: half ? PATCH_B : PATCH_A, half, units: opt.units ?? 23, unitOffset: opt.unitOffset ?? 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch, bpm: 120, beatsPerBar: 4 };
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
  const priv = chip as unknown as Record<string, Float32Array & Uint8Array & Int8Array>;
  return { mem, chip, run, bufs, frame, priv };
}

const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];

/** Energy in a band (Goertzel at a few frequencies across it). */
function bandEnergy(x: Float32Array, a: number, b: number, lo: number, hi: number, n = 8): number {
  let e = 0;
  for (let k = 0; k < n; k++) {
    const f = lo * Math.pow(hi / lo, n > 1 ? k / (n - 1) : 0);
    const w = (2 * Math.PI * f) / SR;
    const c = 2 * Math.cos(w);
    let s1 = 0;
    let s2 = 0;
    for (let i = a; i < b; i++) {
      const s0 = x[i] + c * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    e += (s1 * s1 + s2 * s2 - c * s1 * s2) / (b - a) ** 2;
  }
  return Math.sqrt(e / n);
}
const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
/** Log-spectrum shape in 12 bands: what tells one vowel from another whatever the note. */
function shape(x: Float32Array, a: number, b: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < 12; k++) {
    const lo = 150 * Math.pow(2, k * 0.38);
    out.push(20 * Math.log10(bandEnergy(x, a, b, lo, lo * 1.25, 4) + 1e-7));
  }
  const m = out.reduce((p, c) => p + c, 0) / out.length;
  return out.map((v) => v - m);
}
const dist = (p: number[], q: number[]) => Math.sqrt(p.reduce((s, v, i) => s + (v - q[i]) ** 2, 0) / p.length);

describe('Psalm: registered and installed', () => {
  it('is in all three registries', () => {
    expect(SOUND_CHIPS[SoundChipId.Psalm]).toBeDefined();
    expect(SOUND_CHIP_DESCS[SoundChipId.Psalm]).toBe(PSALM_DESC);
    expect(SOUND_CHIP_INSTALLERS[SoundChipId.Psalm]).toBe(installPsalm);
  });

  it('writes header, tables, 3 kits and the 10 role recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installPsalm(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + S_HEADER + PHH.magic]).toBe(0x50);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + S_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      expect(S_PATCHES + 30 * S_PATCH_BYTES).toBeLessThan(0x1000);
    }
  });

  it('the ROM has exactly 23 phonemes', () => {
    expect(FRAMES_DEFAULT.length).toBe(23);
    expect(PHONEMES).toBe(23);
    expect(Object.keys(Ph).length).toBe(23);
    expect(new Set(Object.values(Ph)).size).toBe(23);
  });

  it('every recipe uses all three of its patch\'s phonemes, so the panel\'s fields are live on every role', () => {
    for (let r = 0; r < 10; r++) {
      const all = [...RECIPES[r].code, ...(RECIPES[r].release ?? [])];
      for (const t of [0, 1, 2]) expect(all.some(([op, n]) => op === 'TIMBRE' && n === t), `${ROLE_NAMES[r]} TIMBRE ${t}`).toBe(true);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installPsalm(rom, 0);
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
        expect(t).toBeLessThan(60);
      }
    }
  });
});

describe('Psalm never speaks by accident', () => {
  const vowels = new Set<number>([Ph.UH, Ph.AE, Ph.EH, Ph.IH]);
  const open = ROWS_DEFAULT.slice(0, 7);
  /** Open syllables that are English or slang anyway: none may appear in a row. */
  const WORDS: Array<[number, number]> = [
    [Ph.D, Ph.UH], // duh
    [Ph.B, Ph.AE], // bae
    [Ph.F, Ph.EH], // feh
  ];

  it('the ROM has no liquids or glides, so most of English cannot be made from it', () => {
    expect(Object.keys(Ph).some((k) => ['L', 'R', 'W', 'Y'].includes(k))).toBe(false);
  });

  it('rows in rotation are open syllables on lax vowels: consonant, vowel, never closed', () => {
    for (const row of open) {
      expect(row.length % 2).toBe(0);
      for (let i = 0; i < row.length; i += 2) {
        expect(FRAMES_DEFAULT[row[i]].cls, 'onset').not.toBe(CLS_VOWEL);
        expect(vowels.has(row[i + 1]), 'lax vowel').toBe(true);
        expect(WORDS.some(([c, w]) => c === row[i] && w === row[i + 1])).toBe(false);
      }
    }
  });

  it('there is no way through the rows to "F AW" (the start of a number it must not say)', () => {
    for (const row of ROWS_DEFAULT) for (let i = 0; i + 1 < row.length; i++) expect(row[i] === Ph.F && row[i + 1] === Ph.AW).toBe(false);
  });

  it('a clean ROM walks only rows 0..6, over thousands of syllables', () => {
    const { chip, run, priv, mem } = makeChip();
    mem[PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES + PPF.mutter] = 2;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 330, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Lead, 330, 0.8, 0, false, 1, 0);
    const seen = new Set<number>();
    const heard = new Set<number>();
    for (let k = 0; k < 2000; k++) {
      run(4);
      seen.add(priv.vRow[0]);
      heard.add(priv.vPhon[0]);
    }
    expect(seen.has(7)).toBe(false);
    expect(seen.size).toBe(7);
    expect(heard.has(Ph.NN)).toBe(false);
    expect(heard.has(Ph.AW)).toBe(false);
  });

  it('only one of the 256 values of the rows byte opens the last row, and the ROM does not hold it', () => {
    let opens = 0;
    for (let b = 0; b < 256; b++) if (dRows(b) === 8) opens++;
    expect(opens).toBe(1);
    const rom = new Uint8Array(MEM_SIZE);
    installPsalm(rom, 0);
    expect(rom[PATCH_A + S_HEADER + PHH.rows]).not.toBe(ROWS_OPEN_BYTE);
    expect(dRows(rom[PATCH_A + S_HEADER + PHH.rows])).toBe(7);
  });
});

describe('Psalm: the 23 formant resonators', () => {
  it('descriptor: tiers 1/3/5, Keeper 5, pressureFree 5, no aux, eight patch names', () => {
    expect(PSALM_DESC.id).toBe(SoundChipId.Psalm);
    expect(PSALM_DESC.tiers).toEqual({ thin: 1, medium: 3, full: 5, keeper: 5 });
    expect(PSALM_DESC.keeperUnits).toBe(5);
    expect(PSALM_DESC.pressureFree).toBe(5);
    expect(PSALM_DESC.kits.length).toBe(3);
    expect(PSALM_DESC.patchNames!.length).toBe(8);
    for (const n of PSALM_DESC.patchNames!) expect(n.length).toBeLessThanOrEqual(6);
  });

  it('a Keeper at every tier, and each resonator held is one in the chain', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.claim(2, Tier.Medium, 0, Role.Pad, false, false);
    chip.claim(3, Tier.Thin, 0, Role.Pluck, false, false);
    expect(chip.unitsInUse()).toBe(9);
    for (const [id, r, hz] of [[1, Role.Lead, 330], [2, Role.Pad, 220], [3, Role.Pluck, 440]] as const) {
      chip.sustain(id, hz, 0.6, 0.2, 0, 0);
      chip.strike(id, r, hz, 0.8, 0, false, 1, 0);
    }
    run(quantaFor(0.1));
    expect([priv.vN[0], priv.vN[1], priv.vN[2]]).toEqual([5, 3, 1]);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('four Full voices and a Medium use exactly 23; the report shows them', () => {
    const { chip } = makeChip();
    for (let i = 0; i < 5; i++) chip.claim(i + 1, Tier.Full, 0, Role.Lead, false, false);
    expect(chip.unitsInUse()).toBe(23);
    expect(chip.pool.conserved()).toBe(true);
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    expect(Array.from(rep.subarray(REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23)).every((o) => o !== -1)).toBe(true);
  });

  it('a crowded chip shares and Crushes, conserving every resonator at every stage', () => {
    const { chip, run } = makeChip();
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 40; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      chip.sustain(i, 220 * (1 + (i % 5) * 0.25), 0.4, 0.3, 0, 0);
    }
    let max = 0;
    const seen = new Set<number>();
    for (let k = 0; k < 160; k++) {
      run(4);
      expect(chip.pool.conserved()).toBe(true);
      max = Math.max(max, chip.pool.stage);
      seen.add(chip.pool.stage);
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(max).toBe(Pressure.Crush);
    expect(chip.pool.keeper.some((k, v) => k === 1 && chip.pool.units[v] === 5)).toBe(true);
    chip.reset();
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('thinning: speech gets vaguer, then buzz (two vowels are less different at each tier down)', () => {
    const vowel = (tier: Tier, hz: number, ph: number) => {
      const { chip, run, mem } = makeChip(0);
      const pb = PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES;
      mem[pb + PPF.ph0] = ph;
      mem[pb + PPF.sing] = 0;
      mem[pb + PPF.vibCents] = 0;
      chip.claim(1, tier, 0, Role.Lead, false, false);
      chip.sustain(1, hz, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Lead, hz, 0.8, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      return shape(mono!, Math.round(0.15 * SR), Math.round(0.45 * SR));
    };
    // F2 is what tells these two apart: one resonator has nowhere to put it.
    const gap = (t: Tier) => {
      const hi = (x: number[]) => x[9] + x[10];
      return Math.abs(hi(vowel(t, 110, Ph.IH)) - hi(vowel(t, 110, Ph.OO)));
    };
    const full = gap(Tier.Full);
    const med = gap(Tier.Medium);
    const thin = gap(Tier.Thin);
    console.log(`vowel gap at F2: full ${full.toFixed(1)} medium ${med.toFixed(1)} thin ${thin.toFixed(1)} dB`);
    expect(full).toBeGreaterThan(thin * 2);
    expect(med).toBeGreaterThan(thin * 1.5);
  });
});

describe('Psalm: every role sounds, and is recognisable at Thin', () => {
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

  for (const tier of [Tier.Thin, Tier.Full]) {
    it(`the kick reads as a kick at tier ${tier}: a low thump, falling, over in a moment`, () => {
      const { chip, run } = makeChip();
      chip.claim(1, tier, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      const body = [Math.round(0.08 * SR), Math.round(0.2 * SR)] as const;
      const low = bandEnergy(mono!, body[0], body[1], 45, 110);
      const high = bandEnergy(mono!, body[0], body[1], 1000, 3000);
      console.log(`kick tier ${tier}: rms ${rms(mono!, 0, 0.25 * SR).toFixed(3)} low ${low.toFixed(4)} high ${high.toFixed(4)}`);
      expect(low).toBeGreaterThan(high * 3);
      expect(rms(mono!, 0, Math.round(0.25 * SR))).toBeGreaterThan(0.08);
      expect(rms(mono!, Math.round(0.4 * SR), Math.round(0.5 * SR))).toBeLessThan(0.002);
      expect(chip.voiceCount()).toBe(0);
    });
  }

  it('beatbox: hat and snare are far brighter than the kick, and the hat is short', () => {
    /** RMS of the first difference over RMS: how much of the signal is high up, for tones and noise alike. */
    const bright = (x: Float32Array, a: number, b: number) => {
      let d = 0;
      let e = 0;
      for (let i = a + 1; i < b; i++) {
        d += (x[i] - x[i - 1]) ** 2;
        e += x[i] * x[i];
      }
      return Math.sqrt(d / (e + 1e-12));
    };
    const hit = (role: Role, hz: number, tier: Tier) => {
      const { chip, run } = makeChip();
      chip.claim(1, tier, 0, role, false, false);
      chip.strike(1, role, hz, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.4), true);
      return { bright: bright(mono!, 0, Math.round(0.12 * SR)), end: rms(mono!, Math.round(0.25 * SR), Math.round(0.4 * SR)), all: rms(mono!, 0, Math.round(0.08 * SR)) };
    };
    for (const tier of [Tier.Thin, Tier.Full]) {
      const kick = hit(Role.Kick, 55, tier);
      const hat = hit(Role.Hat, 5000, tier);
      const snare = hit(Role.Snare, 190, tier);
      console.log(`brightness tier ${tier}: kick ${kick.bright.toFixed(3)} snare ${snare.bright.toFixed(3)} hat ${hat.bright.toFixed(3)}`);
      expect(hat.bright).toBeGreaterThan(kick.bright * 4);
      expect(snare.bright).toBeGreaterThan(kick.bright * 3);
      expect(hat.end).toBeLessThan(0.002);
      expect(hat.all).toBeGreaterThan(0.02);
      expect(snare.all).toBeGreaterThan(0.03);
    }
  });
});

describe('Psalm: what makes it itself', () => {
  it('height sings: a higher note moves the formants, not only the pitch', () => {
    const at = (hz: number) => {
      const { chip, run, priv } = makeChip(0);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, hz, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Lead, hz, 0.8, 0, false, 1, 0);
      run(quantaFor(0.3));
      return priv.vPhon[0];
    };
    expect(at(110)).toBe(Ph.OO);
    expect(at(1400)).toBe(Ph.EE);
    expect(new Set([110, 165, 220, 330, 440, 660, 880, 1400].map(at)).size).toBeGreaterThanOrEqual(6);
    // And it's heard: the same note ladder position, measured on the audio.
    const spec = (sing: number, hz: number) => {
      const { chip, run, mem } = makeChip(0);
      const pb = PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES;
      mem[pb + PPF.sing] = sing;
      mem[pb + PPF.vibCents] = 0;
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, hz, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Lead, hz, 0.8, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      return { hi: bandEnergy(mono!, Math.round(0.15 * SR), Math.round(0.45 * SR), 1900, 2600, 8), lo: bandEnergy(mono!, Math.round(0.15 * SR), Math.round(0.45 * SR), 150, 400, 8) };
    };
    const low = spec(255, 110);
    const high = spec(255, 1000);
    expect(high.hi / (high.lo + 1e-6)).toBeGreaterThan(low.hi / (low.lo + 1e-6));
  });

  it('a Stream drawn upward runs through the vowels on a single voice', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.strike(1, Role.Lead, 110, 0.8, 0, false, 1, 0);
    const heard: number[] = [];
    for (let k = 0; k < 24; k++) {
      const hz = 110 * Math.pow(2, k * 0.16);
      chip.sustain(1, hz, 0.6, 0.2, 0, 0.01);
      run(quantaFor(0.05));
      const p = priv.vPhon[0];
      if (heard[heard.length - 1] !== p) heard.push(p);
    }
    expect(heard.length).toBeGreaterThanOrEqual(7);
  });

  it('collision: two voices trade vowels for the coupling, then go back', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 110, 0.6, 0.2, 0, 0);
    chip.sustain(2, 1000, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Lead, 110, 0.8, 0, false, 1, 0);
    chip.strike(2, Role.Lead, 1000, 0.8, 0, false, 1, 0);
    run(quantaFor(0.2));
    const a = priv.vPhon[0];
    const b = priv.vPhon[1];
    expect(a).not.toBe(b);
    chip.couple(1, 2, 0.4, 0.3); // one mild hit: traded, without enough babble to mutter
    run(quantaFor(0.06));
    expect(priv.vPhon[0]).toBe(b);
    expect(priv.vPhon[1]).toBe(a);
    run(quantaFor(0.7));
    expect(priv.vPhon[0]).toBe(a);
    expect(priv.vPhon[1]).toBe(b);
  });

  it('collision babble: enough collisions set everyone muttering, drums never, and it dies away', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
    chip.claim(3, Tier.Medium, 0, Role.Bass, false, false);
    chip.sustain(1, 330, 0.6, 0.2, 0, 0);
    chip.sustain(2, 220, 0.6, 0.2, 0, 0);
    chip.sustain(3, 55, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Lead, 330, 0.8, 0, false, 1, 0);
    run(quantaFor(0.2));
    const calm = new Set<number>();
    for (let k = 0; k < 30; k++) {
      run(4);
      calm.add(priv.vPhon[0]);
    }
    expect(calm.size).toBe(1);
    expect(chip.babbleLevel).toBe(0);
    for (let i = 0; i < 3; i++) {
      chip.couple(1, 2, 1, 0.05);
      run(4);
    }
    expect(chip.babbleLevel).toBeGreaterThan(0.5);
    run(quantaFor(0.15));
    const lead = new Set<number>();
    const pad = new Set<number>();
    const bass = new Set<number>();
    for (let k = 0; k < 40; k++) {
      run(4);
      lead.add(priv.vPhon[0]);
      pad.add(priv.vPhon[1]);
      bass.add(priv.vPhon[2]);
    }
    expect(lead.size).toBeGreaterThanOrEqual(4);
    expect(pad.size).toBeGreaterThanOrEqual(4);
    expect(bass.size).toBe(1);
    run(quantaFor(8));
    expect(chip.babbleLevel).toBeLessThan(0.05);
    const after = new Set<number>();
    for (let k = 0; k < 20; k++) {
      run(4);
      after.add(priv.vPhon[0]);
    }
    expect(after.size).toBe(1);
  });

  it('fusion: a choir on one syllable, in spare resonators only, given back under Pressure', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, -1, 0);
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    run(quantaFor(0.6));
    expect(chip.pool.units[0]).toBe(8);
    expect(priv.vG2T[0]).toBeGreaterThan(0);
    expect(priv.vN2[0]).toBe(3);
    for (let i = 10; i < 15; i++) {
      chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(i, 330, 0.4, 0.2, 0, 0);
    }
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    expect(priv.vN2[0]).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('echo repeats the last syllable, quieter, in spare resonators; with none spare, no echo', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    chip.strike(1, Role.Pluck, 1000, 1, 0, false, 1, 0);
    const a = run(quantaFor(0.05)).peak[Role.Pluck];
    const syllable = priv.vPhon[0];
    run(quantaFor(0.7));
    expect(chip.voiceCount()).toBe(0);
    chip.strike(1, Role.Pluck, 110, 1, 0, true, 1, 0); // at a pitch that would be a different vowel: it isn't
    expect(chip.voiceCount()).toBe(1);
    expect(chip.unitsInUse()).toBe(3);
    const e = run(quantaFor(0.06)).peak[Role.Pluck];
    expect(e).toBeGreaterThan(0.02);
    expect(e).toBeLessThan(a);
    expect(priv.vPhon[0]).toBe(syllable);
    run(quantaFor(0.8));
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    const n = chip.voiceCount();
    expect(chip.pool.countFree()).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(n);
  });

  it('sharing: at Share a voice stops dead when cut, and comes back on a consonant', () => {
    const { chip, run, priv } = makeChip();
    for (let i = 0; i < 30; i++) {
      chip.claim(i, Tier.Thin, 0, Role.Lead, false, false);
      chip.sustain(i, 220, 0.5, 0.2, 0, 0);
    }
    let share = false;
    let consonants = 0;
    for (let k = 0; k < 200; k++) {
      run(2);
      if (chip.pool.stage >= Pressure.Share) share = true;
      for (let v = 0; v < 30; v++) if (priv.vOn[v] && chip.pool.units[v] > 0 && priv.vPhon[v] >= Ph.B) consonants++;
      expect(chip.pool.conserved()).toBe(true);
    }
    expect(share).toBe(true);
    expect(consonants).toBeGreaterThan(5);
  });

  it('Crunch high: a lower rate, fewer bits, and the vowels collapse into one mumble', () => {
    const gapAt = (c: number) => {
      const vowel = (ph: number) => {
        const { chip, run, mem } = makeChip(c);
        const pb = PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES;
        for (const f of [PPF.ph0, PPF.ph1, PPF.ph2]) mem[pb + f] = ph;
        mem[pb + PPF.sing] = 0;
        mem[pb + PPF.vibCents] = 0;
        chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
        chip.sustain(1, 110, 0.6, 0.2, 0, 0);
        chip.strike(1, Role.Lead, 110, 0.8, 0, false, 1, 0);
        return shape(run(quantaFor(0.5), true).mono!, Math.round(0.15 * SR), Math.round(0.45 * SR));
      };
      return dist(vowel(Ph.EE), vowel(Ph.AW));
    };
    const clean = gapAt(0);
    const mumbled = gapAt(1);
    console.log(`two vowels apart: clean ${clean.toFixed(1)} dB, crushed ${mumbled.toFixed(1)} dB`);
    expect(mumbled).toBeLessThan(clean * 0.8);
    // Bits: a quiet signal falls below the crushed output's last step.
    const { chip } = makeChip();
    const quiet = (c: number) => {
      const l = Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i * 0.05) * 0.01);
      const r = l.slice();
      chip.outputStage(l, r, 0, 2048, c);
      return rms(l, 1024, 2048);
    };
    expect(quiet(1)).toBeLessThan(quiet(0) * 0.2);
    // Rate: the internal clock falls too.
    const rateAt = (c: number) => {
      const m = makeChip(c);
      m.chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      m.chip.strike(1, Role.Lead, 220, 0.8, 0, false, 1, 0);
      m.run(20);
      return (m.priv.vRateInc[0] as unknown as number) * SR;
    };
    expect(rateAt(0)).toBeCloseTo(8000, -2);
    expect(rateAt(1)).toBeLessThan(3500);
  });

  it("the Keeper's kick is heard when it lands on the anchor's running snare with no resonator spare", () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    expect(chip.pool.countFree()).toBe(0);
    chip.strike(1, Role.Snare, 190, 1, 0, false, 1, 0);
    run(quantaFor(0.03));
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(run(quantaFor(0.06)).peak[Role.Kick]).toBeGreaterThan(0.01);
  });

  it('a snare landing on the Keeper\'s running kick with no resonator spare leaves the kick sounding', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    run(quantaFor(0.03));
    chip.strike(1, Role.Snare, 190, 1, 0, false, 1, 0);
    expect(run(quantaFor(0.06)).peak[Role.Kick]).toBeGreaterThan(0.01);
  });

  it('the kick survives full Crunch: still a low thump, through the chip\'s own output stage', () => {
    const { chip, bufs, frame } = makeChip(1);
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    const n = quantaFor(0.3);
    const mono = new Float32Array(n * QUANTUM);
    for (let q = 0; q < n; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      const l = bufs[Role.Kick * 2];
      chip.outputStage(l, bufs[Role.Kick * 2 + 1], 0, QUANTUM, 1);
      mono.set(l, q * QUANTUM);
    }
    console.log(`kick at full Crunch, Keeper, one channel: rms ${rms(mono, 0, Math.round(0.25 * SR)).toFixed(3)}`);
    expect(rms(mono, 0, Math.round(0.25 * SR))).toBeGreaterThan(0.08);
    const body = [Math.round(0.08 * SR), Math.round(0.2 * SR)] as const;
    expect(bandEnergy(mono, body[0], body[1], 45, 110)).toBeGreaterThan(bandEnergy(mono, body[0], body[1], 1000, 3000));
  });

  it('a falling rate takes the top of the voice away, not its level', () => {
    const level = (c: number, r: Role, hz: number) => {
      const { chip, run } = makeChip(c);
      chip.claim(1, Tier.Full, 0, r, false, false);
      chip.sustain(1, hz, 0.6, 0.2, 0, 0);
      chip.strike(1, r, hz, 0.8, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.6), true);
      return rms(mono!, Math.round(0.2 * SR), Math.round(0.55 * SR));
    };
    for (const [r, hz] of [[Role.Lead, 330], [Role.Pad, 220], [Role.Bass, 55]] as const) {
      const clean = level(0, r, hz);
      const crushed = level(1, r, hz);
      expect(crushed, ROLE_NAMES[r]).toBeGreaterThan(clean * 0.25);
    }
  });

  it('kits: each one renders differently, on the same performance', () => {
    const perf = (kit: number) => {
      const { chip, run } = makeChip();
      chip.setKit(kit);
      const parts: Float32Array[] = [];
      for (const [r, hz] of [[Role.Kick, 55], [Role.Hat, 5000], [Role.Snare, 190], [Role.Lead, 440], [Role.Pad, 220]] as const) {
        chip.claim(r + 1, Tier.Full, 0, r, false, false);
        chip.strike(r + 1, r, hz, 1, 0, false, 1, 0);
        parts.push(run(quantaFor(0.25), true).mono!);
      }
      return parts;
    };
    const a = perf(0);
    const b = perf(1);
    const c = perf(2);
    const diff = (p: Float32Array[], q: Float32Array[]) => p.map((x, i) => {
      let s = 0;
      for (let k = 0; k < x.length; k++) s += (x[k] - q[i][k]) ** 2;
      return Math.sqrt(s / x.length);
    });
    for (const d of [diff(a, b), diff(a, c), diff(b, c)]) expect(d.filter((x) => x > 0.005).length).toBeGreaterThanOrEqual(4);
  });

  it('kit Tongues mutters all the time; the default kit doesn\'t', () => {
    const walk = (kit: number) => {
      const { chip, run, priv } = makeChip();
      chip.setKit(kit);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 330, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Lead, 330, 0.8, 0, false, 1, 0);
      const s = new Set<number>();
      for (let k = 0; k < 60; k++) {
        run(4);
        s.add(priv.vPhon[0]);
      }
      return s.size;
    };
    expect(walk(0)).toBe(1);
    expect(walk(2)).toBeGreaterThanOrEqual(4);
  });
});

describe('Psalm: Corruption-proof', () => {
  it('random bytes in its whole patch half, its programs and the header never make a non-finite or runaway sample', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 8; trial++) {
      const { chip, mem, run } = makeChip(trial / 7);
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

  it('every byte value of every phoneme-frame field decodes safely, at every tier and rate', () => {
    for (const tier of [Tier.Thin, Tier.Medium, Tier.Full]) {
      const { chip, mem, run } = makeChip(0.6);
      const fr = PATCH_A + S_FRAMES + Ph.AH * S_FRAME_BYTES;
      mem[PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES + PPF.ph0] = Ph.AH;
      mem[PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES + PPF.sing] = 0;
      chip.claim(1, tier, 0, Role.Lead, false, false);
      chip.sustain(1, 220, 0.5, 0.5, 0, 0);
      chip.strike(1, Role.Lead, 220, 0.8, 0, false, 1, 0);
      for (let f = 0; f < S_FRAME_BYTES; f++) {
        const keep = mem[fr + f];
        for (let b = 0; b < 256; b += 5) {
          mem[fr + f] = b;
          const { peak } = run(1);
          expect(Number.isFinite(peak[Role.Lead])).toBe(true);
          expect(peak[Role.Lead]).toBeLessThan(40);
        }
        mem[fr + f] = keep;
      }
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('every byte value of every header and patch field decodes safely', () => {
    const { chip, mem, run } = makeChip(0.5);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.5, 0.5, 0, 0);
    chip.strike(1, Role.Lead, 440, 0.8, 0, false, 1, 0);
    const pb = PATCH_A + S_PATCHES + Role.Lead * S_PATCH_BYTES;
    for (let f = 0; f < 32; f++) {
      const keepP = mem[pb + f];
      const keepH = mem[PATCH_A + f];
      for (let b = 0; b < 256; b += 15) {
        mem[pb + f] = b;
        if (f !== PHH.magic) mem[PATCH_A + f] = b;
        const { peak } = run(1);
        expect(Number.isFinite(peak[Role.Lead])).toBe(true);
        expect(peak[Role.Lead]).toBeLessThan(40);
      }
      mem[pb + f] = keepP;
      mem[PATCH_A + f] = keepH;
    }
  });

  it('the worst-case frame stepping can\'t blow the chain up: sharp formants, jumping every frame', () => {
    const { chip, mem, run } = makeChip(0);
    const fr = PATCH_A + S_FRAMES + Ph.EE * S_FRAME_BYTES;
    chip.claim(1, Tier.Full, 0, Role.Bell, false, false);
    chip.strike(1, Role.Bell, 880, 1, 0, false, 1, 0);
    chip.sustain(1, 880, 1, 1, 0, 0);
    let seed = 3;
    for (let k = 0; k < 400; k++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      for (let i = 0; i < 5; i++) {
        mem[fr + PFF.f + i] = (seed >>> (i * 5)) & 255;
        mem[fr + PFF.b + i] = 0; // the narrowest bandwidth there is
      }
      const { peak } = run(3);
      expect(Number.isFinite(peak[Role.Bell])).toBe(true);
      expect(peak[Role.Bell]).toBeLessThan(25);
    }
  });

  it('a scrambled ROM changes what it says: tongues, and still in the rows\' legal phonemes', () => {
    const { chip, mem, run, priv } = makeChip();
    chip.setKit(2);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 330, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Lead, 330, 0.8, 0, false, 1, 0);
    const clean = run(quantaFor(0.8), true).mono!;
    let seed = 11;
    for (let a = PATCH_A + S_ROWS; a < PATCH_A + S_ROWS + 8 * S_ROW_STEPS; a++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      mem[a] = seed >>> 24;
    }
    for (let a = PATCH_A + S_LADDER; a < PATCH_A + S_LADDER + 10; a++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      mem[a] = seed >>> 24;
    }
    const seen = new Set<number>();
    for (let k = 0; k < 200; k++) {
      run(4);
      seen.add(priv.vPhon[0]);
      expect(priv.vPhon[0]).toBeGreaterThanOrEqual(0);
      expect(priv.vPhon[0]).toBeLessThan(23);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
    expect(clean.length).toBeGreaterThan(0);
    for (let b = 0; b < 256; b++) {
      const s = dRowStep(b);
      expect(s === -1 || (s >= 0 && s < 23)).toBe(true);
    }
  });

  it('the shut row opens only on the one damaged byte, as data, and heals with the byte', () => {
    const { chip, mem, run, priv } = makeChip();
    chip.setKit(2);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 330, 0.6, 0.2, 0, 0);
    chip.strike(1, Role.Lead, 330, 0.8, 0, false, 1, 0);
    mem[PATCH_A + S_HEADER + PHH.rows] = ROWS_OPEN_BYTE;
    let rowSeven = false;
    for (let k = 0; k < 1500 && !rowSeven; k++) {
      run(4);
      if (priv.vRow[0] === 7) rowSeven = true;
    }
    expect(rowSeven).toBe(true);
    mem[PATCH_A + S_HEADER + PHH.rows] = 7;
    run(quantaFor(0.6));
    let again = false;
    for (let k = 0; k < 600; k++) {
      run(4);
      if (priv.vRow[0] === 7) again = true;
    }
    expect(again).toBe(false);
  });
});

describe('Psalm as the second chip, and on a share', () => {
  it('socket B reads only half 1: its tables at $3000, its programs in slots 10..19, its pips after A\'s', () => {
    const { chip, run, mem } = makeChip(0.3, { half: 1, units: 7, unitOffset: 16 });
    // Half A and its programs are garbage: B must not read them.
    for (let a = PATCH_A; a < PATCH_B; a++) mem[a] = 0xff;
    for (let a = programAddr(0); a < programAddr(10); a++) mem[a] = 0xff;
    expect(chip.pool.n).toBe(7);
    chip.claim(1, Tier.Full, 0, Role.Kick, true, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    const { peak } = run(quantaFor(0.15));
    expect(peak[Role.Kick]).toBeGreaterThan(0.1);
    const rep = new Float64Array(REPORT_SIZE);
    rep.fill(-9, REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    expect(rep[REPORT_UNITS_BASE + 15]).toBe(-9);
    expect(rep[REPORT_UNITS_BASE + 16]).toBe(1);
    expect(rep[REPORT_UNIT_FLAGS_BASE + 16] & UnitFlag.ChipB).toBeTruthy();
    expect(rep[REPORT_UNIT_FLAGS_BASE + 16] & UnitFlag.Keeper).toBeTruthy();
    expect(chip.pool.conserved()).toBe(true);
  });

  it('claims above the share take the highest tier that fits, and pressureFree scales with the share', () => {
    for (const [units, pf] of [[23, 5], [12, 3], [7, 2], [4, 1], [2, 1], [1, 1]] as const) {
      const { chip } = makeChip(0.3, { units });
      expect(chip.pool.cfg.pressureFree).toBe(pf);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      const want = units >= 5 ? 5 : units >= 3 ? 3 : 1;
      expect(chip.pool.units[0], `share ${units}`).toBe(want);
      expect(chip.pool.conserved()).toBe(true);
    }
    const { chip } = makeChip(0.3, { units: 2 });
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    expect(chip.pool.units[0]).toBe(2);
  });

  it('setTables: the tail reads its private copy, untouched by what happens to live memory', () => {
    const render = (swap: boolean) => {
      const { chip, mem, run } = makeChip();
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(1, 220, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Pad, 220, 0.8, 0, false, 1, 0);
      run(quantaFor(0.3));
      if (swap) {
        const snap = mem.slice();
        chip.setTables(snap);
        // The incoming chip's tables land on live memory.
        mem.fill(0xa5, PATCH_A, PATCH_B);
        mem.fill(0x5a, PROGRAM_BASE, PROGRAM_BASE + 2560);
      }
      chip.release(1);
      return run(quantaFor(0.4), true).mono!;
    };
    const a = render(false);
    const b = render(true);
    let d = 0;
    for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    expect(d).toBeLessThan(1e-6);
  });
});

function keeperKickUnderCrush(units: number) {
  // Real host, real limiter. A share of 12 is a real Daughterboard: Psalm in socket A, Halcyon in socket B.
  const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installPsalm(rom, 0)], host: { chipId: SoundChipId.Psalm } });
  if (units !== 23) r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Halcyon, units);
  expect((r.host.chip as Psalm).pool.n).toBe(units);
  const w = r.writer;
  const spb = SR / 2;
  w.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
  const crowd = units * 3;
  for (let i = 0; i < crowd; i++) {
    w.claim(10, 100 + i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
    w.sustain(10, 100 + i, 110 * (1 + (i % 7) * 0.5), 0.35, 0.3, 0);
    w.strike(10, 100 + i, i % 2 ? Role.Lead : Role.Pad, 110 * (1 + (i % 7) * 0.5), 0.6, 0, false);
  }
  const beats = 12;
  for (let b = 2; b < beats; b++) w.strike(b * spb, 1, Role.Kick, 55, 1, 0, false);
  let maxStage = 0;
  r.onQuantum = (o) => {
    maxStage = Math.max(maxStage, (o.host.chip as Psalm).pool.stage);
  };
  const { left, right } = r.render(beats / 2);
  return { left, right, maxStage, chip: r.host.chip as Psalm };
}

describe('Psalm through the socket host', () => {
  for (const units of [23, 12]) {
    it(`the Keeper's kick is heard under Crush, on ${units} resonators`, () => {
      const { left, right, maxStage, chip } = keeperKickUnderCrush(units);
      const s = scan(left, right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
      expect(maxStage).toBe(Pressure.Crush);
      expect(chip.pool.conserved()).toBe(true);
      // Each kick's window against the gap before it, in the kick's own band.
      const spb = SR / 2;
      let heard = 0;
      for (let b = 4; b < 12; b++) {
        const a = Math.round(b * spb);
        const hit = bandEnergy(left, a + 2400, a + 9600, 45, 120);
        const gap = bandEnergy(left, a + 14000, a + 21000, 45, 120);
        if (hit > gap * 1.5 && hit > 0.002) heard++;
      }
      console.log(`kick under Crush on ${units}: ${heard}/8 heard`);
      expect(heard).toBeGreaterThanOrEqual(7);
    }, 60000);
  }

  it('renders a kit loop valid: finite, under the ceiling, every role audible', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installPsalm(rom, 0)], host: { chipId: SoundChipId.Psalm } });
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
    console.log(`Psalm role peaks: ${peaks.map((p, i) => `${ROLE_NAMES[i]} ${p.toFixed(2)}`).join(' ')}`);
    expect(r.host.report[RH.chipA]).toBe(SoundChipId.Psalm);
  }, 60000);

  it('a real Daughterboard: Psalm in socket B plays from its own half, and the split moves it live', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installHalcyon(rom, 0)] });
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Psalm, 12);
    const b = r.host.chipB as unknown as Psalm;
    expect(b).toBeInstanceOf(Psalm);
    expect(b.pool.n).toBe(11);
    expect(b.pool.cfg.pressureFree).toBe(2);
    expect(r.wm.mem[PATCH_B + S_HEADER + PHH.magic]).toBe(0x50);
    const w = r.writer;
    w.claim(0, 500, Tier.Full, 0, Role.Pad, false, false, 1);
    w.sustain(0, 500, 330, 0.6, 0.3, 0);
    w.strike(0, 500, Role.Pad, 330, 1, 0, false);
    for (let i = 0; i < 6; i++) {
      w.claim(0, 600 + i, Tier.Full, 0, Role.Lead, false, false, 1);
      w.sustain(0, 600 + i, 220 + 40 * i, 0.4, 0.3, 0);
      w.strike(0, 600 + i, Role.Lead, 220 + 40 * i, 0.8, 0, false);
    }
    let peak = 0;
    r.onQuantum = (o) => {
      for (const role of [Role.Pad, Role.Lead]) {
        const L = o.host.bus.roleBufs[role * 2];
        for (let i = 0; i < QUANTUM; i++) peak = Math.max(peak, Math.abs(L[i]));
      }
    };
    const one = r.render(1);
    expect(scan(one.left, one.right).nonFinite).toBe(0);
    expect(peak).toBeGreaterThan(0.02);
    expect(b.voiceCount()).toBe(7);
    expect(b.unitsInUse()).toBeLessThanOrEqual(11);
    expect(b.pool.conserved()).toBe(true);
    // The split moves: it shrinks to 5 under its voices, then grows back, conserving all the way.
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Psalm, 18);
    expect(b.pool.n).toBe(5);
    expect(b.pool.conserved()).toBe(true);
    const two = r.render(1);
    expect(scan(two.left, two.right).nonFinite).toBe(0);
    expect(b.pool.conserved()).toBe(true);
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Psalm, 3);
    expect(b.pool.n).toBe(20);
    const three = r.render(1);
    const s = scan(three.left, three.right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(b.pool.conserved()).toBe(true);
  }, 60000);

  it('stress: 23 resonators active renders well over 2× real time', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installPsalm(rom, 0)], host: { chipId: SoundChipId.Psalm } });
    r.host.applyNow(34, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as Psalm;
    expect(chip.unitsInUse()).toBe(23);
    const secs = 10;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Psalm stress factor: ${factor.toFixed(1)}× real time (23 resonators active; shared machine under load)`);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);
});

describe('Psalm: the Cross-Bus text ring, through the real path', () => {
  const play = async (video: number, sound = SoundChipId.Psalm) => {
    const { Harness, standardScript } = await import('../../../../tools/crawler/harness');
    const h = new Harness({ slot: 6, chip: sound, log: true });
    h.gov.restoreChips([{ id: sound, pinned: true }], { id: video, pinned: true }, 23, 0);
    const before = h.renderer.wm.mem.slice(CROSS_TEXT_BASE, CROSS_TEXT_BASE + CROSS_TEXT_BYTES);
    h.run(standardScript(4), 4, 0);
    return { after: h.renderer.wm.mem.slice(CROSS_TEXT_BASE, CROSS_TEXT_BASE + CROSS_TEXT_BYTES), before, h };
  };
  it('Glyph seated: phonemes land in the ring, each a phoneme number', async () => {
    const { after } = await play(VideoChipId.Glyph);
    expect(after[0]).toBeGreaterThan(0);
    let written = 0;
    for (let i = 1; i < after.length; i++) {
      if (!after[i]) continue;
      written++;
      expect(after[i]).toBeLessThanOrEqual(23);
    }
    expect(written).toBeGreaterThan(8);
  }, 120000);
  it('Nebula seated: the ring stays shut', async () => {
    const { after, before } = await play(VideoChipId.Nebula);
    expect(Array.from(after)).toEqual(Array.from(before));
  }, 120000);
  it('writes only the ring: a wild range closes it, and the head stays inside whatever byte 0 holds', () => {
    const c = new Psalm();
    const mem = new Uint8Array(MEM_SIZE);
    const chip = c as unknown as { mem: Uint8Array; setCrossBus: (a: number, b: number, n: number) => void; writeText: (p: number) => void; textAt: number };
    chip.mem = mem;
    for (const [a, b] of [[-1, 0], [Number.NaN, 5], [10, 10], [10, 11]]) {
      chip.setCrossBus(a, b, 1);
      expect(chip.textAt).toBe(-1);
    }
    chip.setCrossBus(CROSS_TEXT_BASE, CROSS_TEXT_BASE + CROSS_TEXT_BYTES, 1);
    for (let h = 0; h < 256; h++) {
      mem[CROSS_TEXT_BASE] = h;
      chip.writeText(22);
      expect(mem[CROSS_TEXT_BASE]).toBeGreaterThanOrEqual(1);
    }
    for (let i = 0; i < MEM_SIZE; i++) if (i < CROSS_TEXT_BASE || i >= CROSS_TEXT_BASE + CROSS_TEXT_BYTES) expect(mem[i]).toBe(0);
  });
});
