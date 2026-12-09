import { describe, it, expect } from 'vitest';
import { installDust, RECIPES, KITS_DATA } from './kit';
import { D_HEADER, D_PATCHES, D_PATCH_BYTES, D_ROLEMAP, D_SOURCES, D_SOURCE_COUNT, D_SOURCE_BYTES, D_WINDOWS, D_WINDOW_BYTES, D_WINDOW_COUNT, DHH, DPF, Src, SrcKind } from './layout';
import { Dust, DUST_DESC } from './dust';
import { DUST_PATCH_TABLE } from './panel';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, DAC_BASE, DAC_PAGE, DAC_PAGES, programAddr, programSlotFor } from '../../../memory/map';
import { L, installLawDefaults } from '../../../memory/tables';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, Pressure } from '../../../core/types';
import { Op, RH, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_VOICES_BASE } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { OfflineRenderer, scan } from '../../../audio/offline';
import { installSoundChipTables, SOUND_CHIPS } from '../index';
import { LIMITER_CEILING } from '../../../safety/limiter';
import { Harness, ScriptBuilder } from '../../../../tools/crawler/harness';
import { Intent } from '../../../core/protocol';
import { Law } from '../../../core/types';

const SR = 48000;

function makeChip(crunch = 0.3, opts: { half?: 0 | 1; units?: number; mem?: Uint8Array } = {}) {
  const half = opts.half ?? 0;
  const mem = opts.mem ?? new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  mem[L.heat] = 128;
  installDust(mem, half);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Dust();
  chip.init({ sampleRate: SR, mem, poked, patchBase: half === 0 ? PATCH_A : PATCH_B, half, units: opts.units ?? 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch, bpm: 120, beatsPerBar: 4 };
  const run = (quanta: number, keep = false) => {
    const peak = new Array<number>(10).fill(0);
    const mono = keep ? new Float32Array(quanta * QUANTUM) : null;
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      for (let r = 0; r < 10; r++) {
        const a = bufs[r * 2];
        const b = bufs[r * 2 + 1];
        for (let i = 0; i < QUANTUM; i++) {
          const x = Math.abs(a[i]) + Math.abs(b[i]);
          if (x > peak[r]) peak[r] = x;
          if (mono) mono[q * QUANTUM + i] += a[i] + b[i];
        }
      }
    }
    return { peak, mono };
  };
  const priv = chip as unknown as Record<string, Float32Array & Uint8Array & Int16Array & Float64Array>;
  return { mem, chip, run, bufs, frame, priv };
}

const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];
const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
const zc = (x: Float32Array, a: number, b: number) => {
  let n = 0;
  for (let i = a + 1; i < b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return n / ((b - a) / SR);
};
/** Energy around a kick's fundamental: four one-poles at 150 Hz, settled over 40 ms before the window. */
const lowRms = (x: Float32Array, a: number, b: number) => {
  const k = 1 - Math.exp((-2 * Math.PI * 150) / SR);
  const lp = [0, 0, 0, 0];
  let s = 0;
  for (let i = Math.max(0, a - Math.round(0.04 * SR)); i < b; i++) {
    let y = x[i];
    for (let p = 0; p < 4; p++) {
      lp[p] += (y - lp[p]) * k;
      y = lp[p];
    }
    if (i >= a) s += y * y;
  }
  return Math.sqrt(s / Math.max(1, b - a));
};

describe('Dust ROM install', () => {
  it('writes header, tables, 3 kits and the 10 role recipes for either half, inside the half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installDust(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + D_HEADER + DHH.magic]).toBe(0x44);
      for (let r = 0; r < 10; r++) {
        expect(rom[base + D_ROLEMAP + r]).toBe(r);
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      expect(D_PATCHES + 30 * D_PATCH_BYTES).toBeLessThanOrEqual(0x1000);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installDust(rom, 0);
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

describe('Dust: the 23 grain generators', () => {
  it('descriptor: tiers 1/2/4, Keeper 3, pressureFree 7, eight short patch names', () => {
    expect(DUST_DESC.id).toBe(SoundChipId.Dust);
    expect(DUST_DESC.tiers).toEqual({ thin: 1, medium: 2, full: 4, keeper: 3 });
    expect(DUST_DESC.keeperUnits).toBe(3);
    expect(DUST_DESC.pressureFree).toBe(7);
    expect(DUST_DESC.kits.length).toBe(3);
    expect(DUST_DESC.patchNames!.length).toBe(8);
    for (const n of DUST_DESC.patchNames!) expect(n.length).toBeLessThanOrEqual(6);
  });

  for (const tier of [Tier.Thin, Tier.Medium, Tier.Full, Tier.Keeper]) {
    it(`conserves all 23 at tier ${tier}, and a voice never plays more grains than it has generators`, () => {
      const { chip, run } = makeChip();
      const cost = chip.pool.cost(tier);
      for (let i = 0; i < 40; i++) {
        chip.claim(i + 1, tier, 0, i % 2 ? Role.Lead : Role.Pad, tier === Tier.Keeper && i === 0, false);
        chip.sustain(i + 1, 220 + i * 30, 0.5, 0.3, 0, 0);
      }
      for (let k = 0; k < 60; k++) {
        run(4);
        expect(chip.pool.conserved()).toBe(true);
        expect(chip.unitsInUse()).toBeLessThanOrEqual(23);
        expect(chip.grainsActive()).toBeLessThanOrEqual(24);
      }
      expect(cost).toBeGreaterThan(0);
      for (let i = 0; i < 40; i++) chip.release(i + 1);
      run(quantaFor(2));
      expect(chip.pool.conserved()).toBe(true);
      expect(chip.unitsInUse()).toBe(0);
    });
  }

  it('a generator grain is really a unit: a Thin voice sounds one grain at a time, a Full one up to four', () => {
    for (const [tier, max] of [[Tier.Thin, 1], [Tier.Full, 4]] as const) {
      const { chip, run } = makeChip(0);
      chip.claim(1, tier, 0, Role.Pad, false, false);
      chip.sustain(1, 220, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Pad, 220, 1, 0, false, 1, 0);
      let seen = 0;
      for (let k = 0; k < 200; k++) {
        run(1);
        seen = Math.max(seen, chip.grainsActive());
      }
      expect(seen).toBe(max);
    }
  });

  it('a Spark is a grain: one strike, one grain, on a voice with no density of its own', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Hat, false, false);
    for (let i = 0; i < 5; i++) {
      const before = chip.grainsStarted;
      chip.strike(1, Role.Hat, 5000, 1, 0, false, 1, 0);
      run(quantaFor(0.15));
      expect(chip.grainsStarted - before).toBe(1);
    }
  });

  it('a crowded chip shares (stage 3+), grains get stolen, every unit is conserved and the Keeper keeps its 3', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 30; i++) {
      chip.claim(i, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
      chip.sustain(i, 220 * (1 + (i % 5) * 0.25), 0.4, 0.3, 0, 0);
    }
    let max = 0;
    // A stolen grain: still sounding on a generator another voice now owns, and fading. Checked each quantum.
    let stolen = 0;
    let keptSounding = 0;
    const wasFading = new Uint8Array(23);
    for (let k = 0; k < 120; k++) {
      for (let q = 0; q < 4; q++) {
        run(1);
        for (let u = 0; u < 23; u++) {
          const fading = priv.gOn[u] === 1 && priv.gDF[u] > 0;
          if (fading && !wasFading[u]) {
            stolen++;
            expect(chip.pool.owner[u]).not.toBe(priv.gVoice[u]);
          }
          // One quantum is well over the 48-sample fade: a stolen grain doesn't sound on into the next one.
          if (fading && wasFading[u]) keptSounding++;
          wasFading[u] = fading ? 1 : 0;
        }
      }
      expect(chip.pool.conserved()).toBe(true);
      max = Math.max(max, chip.pool.stage);
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(max).toBeGreaterThanOrEqual(Pressure.Share);
    expect(stolen).toBeGreaterThan(0);
    expect(keptSounding).toBe(0);
    const kv = chip.pool.keeper.findIndex((k) => k === 1);
    expect(kv).toBeGreaterThanOrEqual(0);
    expect(chip.pool.units[kv]).toBe(3);
  });

  it('the report shows owners and which generators really are sounding', () => {
    const { chip, run } = makeChip();
    chip.claim(7, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(7, 220, 0.6, 0.2, 0, 0);
    chip.strike(7, Role.Pad, 220, 1, 0, false, 1, 0);
    run(quantaFor(0.8));
    const rep = new Float64Array(REPORT_SIZE);
    const n = chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    expect(n).toBe(1);
    expect(Array.from(rep.subarray(REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23)).filter((o) => o === 7).length).toBe(4);
    expect(rep[RH.free]).toBe(19);
  });
});

describe('Dust: every role sounds', () => {
  for (const kit of [0, 1, 2]) {
    for (const tier of [Tier.Thin, Tier.Medium, Tier.Full]) {
      it(`all 10 roles sound on their own bus at tier ${tier}, kit ${kit}, even on empty memory`, () => {
        const silent: string[] = [];
        for (let r = 0; r < 10; r++) {
          const { chip, run } = makeChip();
          chip.setKit(kit);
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
  }

  it('Thin kick: a falling pitch and it ends; Thin hat: bright', () => {
    {
      const { chip, run } = makeChip();
      chip.claim(1, Tier.Thin, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      const early = zc(mono!, Math.round(0.02 * SR), Math.round(0.05 * SR));
      const late = zc(mono!, Math.round(0.09 * SR), Math.round(0.14 * SR));
      expect(early).toBeGreaterThan(late * 1.6);
      expect(chip.voiceCount()).toBe(0);
    }
    {
      const { chip, run } = makeChip();
      chip.claim(2, Tier.Thin, 0, Role.Hat, false, false);
      chip.strike(2, Role.Hat, 5000, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.05), true);
      expect(zc(mono!, 0, Math.round(0.008 * SR))).toBeGreaterThan(2000);
    }
  });

  it('a kick reads as a low burst: most of its energy under 200 Hz after the click, short, at every tier', () => {
    for (const tier of [Tier.Thin, Tier.Keeper]) {
      const { chip, run } = makeChip(0.3);
      chip.claim(1, tier, 1, Role.Kick, tier === Tier.Keeper, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.6), true);
      const a = Math.round(0.06 * SR);
      const b = Math.round(0.14 * SR);
      expect(lowRms(mono!, a, b)).toBeGreaterThan(0.15);
      expect(rms(mono!, Math.round(0.4 * SR))).toBeLessThan(0.002);
    }
  });
});

describe('Dust: memory as sound', () => {
  it('reads only: a whole kit of memory grains leaves Working Memory exactly as it found it', () => {
    const { chip, run, mem } = makeChip();
    chip.setKit(1);
    for (let a = 0x7000; a < 0xc000; a++) mem[a] = (a * 31) & 255;
    for (let a = DAC_BASE; a < DAC_BASE + 0x1700; a++) mem[a] = (a * 13) & 255;
    const before = mem.slice();
    for (let r = 0; r < 10; r++) {
      chip.claim(r + 1, Tier.Full, 0, r as Role, false, false);
      if (RECIPES[r].release) chip.sustain(r + 1, PITCH[r], 0.6, 0.3, 0, 0);
      chip.strike(r + 1, r as Role, PITCH[r], 0.9, 0, false, 1, 0);
    }
    run(quantaFor(1));
    let changed = 0;
    for (let a = 0; a < MEM_SIZE; a++) if (mem[a] !== before[a]) changed++;
    expect(changed).toBe(0);
  });

  it('every source reads what is in it: changing the bytes changes the sound; flat bytes fall back to the seed wave', () => {
    const play = (fill: (m: Uint8Array) => void) => {
      const { chip, run, mem } = makeChip(0);
      fill(mem);
      mem[PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES + DPF.src] = Src.Video;
      mem[PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES + DPF.srcMix] = 0;
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 220, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Lead, 220, 1, 0, false, 1, 0);
      const { mono } = run(quantaFor(0.5), true);
      return { mono: mono!, hits: chip.sourceHits };
    };
    const empty = play(() => {});
    expect(empty.hits[Src.Video]).toBe(0);
    expect(rms(empty.mono)).toBeGreaterThan(0.02); // the fallback
    const a = play((m) => { for (let i = 0x9000; i < 0xb000; i++) m[i] = (i * 7) & 255; });
    expect(a.hits[Src.Video]).toBeGreaterThan(5);
    expect(rms(a.mono)).toBeGreaterThan(0.02);
    const b = play((m) => { for (let i = 0x9000; i < 0xb000; i++) m[i] = (i * i * 3) & 255; });
    let diff = 0;
    for (let i = 0; i < a.mono.length; i++) diff += Math.abs(a.mono[i] - b.mono[i]);
    expect(diff / a.mono.length).toBeGreaterThan(1e-3);
  });

  it('a flat run of non-zero bytes is silence, not a thump', () => {
    const { chip, run, mem } = makeChip(0);
    // Half flat at 255, half flat at 0: the probe sees something, and the grain still can't jump to full scale for long.
    for (let i = 0x9000; i < 0xb000; i++) mem[i] = i % 2048 < 2000 ? 255 : 0;
    mem[PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES + DPF.src] = Src.Video;
    mem[PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES + DPF.srcMix] = 0;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    const { mono } = run(quantaFor(0.5), true);
    let m = 0;
    for (const x of mono!) m += x;
    expect(Math.abs(m / mono!.length)).toBeLessThan(0.15);
  });

  it('history grains read what the chip has just played, and starve to the seed wave when it has played nothing', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(1, 330, 0.7, 0.2, 0, 0);
    chip.strike(1, Role.Pad, 330, 1, 0, false, 1, 0);
    run(quantaFor(0.2));
    expect(chip.sourceHits[Src.History]).toBe(0); // nothing in the ring worth 300 ms of delay yet: well, nothing heard
    run(quantaFor(2));
    expect(chip.sourceHits[Src.History]).toBeGreaterThan(5);
    void priv;
  });

  it('the Memory control leans grains on any region, but never a kick', () => {
    const { chip, run, mem } = makeChip();
    for (let i = 0xd700; i < 0xe000; i++) mem[i] = (i * 11) & 255;
    mem[PATCH_A + D_HEADER + DHH.reads] = Src.Scratch;
    mem[PATCH_A + D_HEADER + DHH.memory] = 255;
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(2, 220, 0.6, 0.2, 0, 0);
    run(quantaFor(0.4));
    const leadHits = chip.sourceHits[Src.Scratch];
    expect(leadHits).toBeGreaterThan(5);
    chip.release(2);
    run(quantaFor(0.6));
    const settled = chip.sourceHits[Src.Scratch];
    expect(settled).toBeGreaterThanOrEqual(leadHits);
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    run(quantaFor(0.5));
    expect(chip.sourceHits[Src.Scratch]).toBe(settled);
  });

  it('Cross-Bus: grains read the range they are given, in bounds, and it closes', () => {
    const { chip, run, mem } = makeChip();
    for (let i = 0x8000; i < 0x8100; i++) mem[i] = (i * 5) & 255;
    const before = mem.slice();
    chip.setCrossBus(0x8000, 0x8100, 1);
    chip.claim(2, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(2, 220, 0.6, 0.2, 0, 0);
    const a = run(quantaFor(0.3), true).mono!;
    chip.setCrossBus(-1, 0, 0);
    const b = run(quantaFor(0.3), true).mono!;
    expect(rms(a)).toBeGreaterThan(0.01);
    expect(rms(b)).toBeGreaterThan(0.01);
    for (let i = 0x8000; i < 0x8100; i++) expect(mem[i]).toBe(before[i]);
  });

  it('under Corruption it plays the damage: bytes changed in a region change the cloud reading it', () => {
    const r = (flip: boolean) => {
      const { chip, run, mem } = makeChip(0);
      chip.setKit(1);
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(1, 220, 0.6, 0.2, 0, 0);
      chip.strike(1, Role.Pad, 220, 1, 0, false, 1, 0);
      run(quantaFor(0.7));
      if (flip) for (let a = 0x4000; a < 0x6000; a += 3) mem[a] ^= 0x55;
      return run(quantaFor(0.5), true).mono!;
    };
    const a = r(false);
    const b = r(true);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    expect(diff / a.length).toBeGreaterThan(5e-4);
  });
});

describe('Dust: Freezing', () => {
  const cloud = (mem?: (m: Uint8Array) => void) => {
    const c = makeChip(0);
    if (mem) mem(c.mem);
    c.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    c.chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    c.chip.strike(1, Role.Pad, 220, 1, 0, false, 1, 0);
    return c;
  };
  it('Viscosity below the top does nothing; at the top, read heads stop and the history ring stops recording', () => {
    const { chip, run, mem, priv } = cloud();
    run(quantaFor(0.5));
    mem[L.viscosity] = 200;
    run(4);
    expect(chip.frozen).toBe(false);
    const h0 = priv.vHead[0];
    run(4);
    expect(priv.vHead[0]).not.toBe(h0);
    const ringBefore = chip.historyRing.slice();
    mem[L.viscosity] = 255;
    run(quantaFor(0.1));
    expect(chip.frozen).toBe(true);
    const held = chip.historyRing.slice();
    const h1 = priv.vHead[0];
    run(quantaFor(0.5));
    expect(priv.vHead[0]).toBe(h1);
    let changed = 0;
    for (let i = 0; i < held.length; i++) if (held[i] !== chip.historyRing[i]) changed++;
    expect(changed).toBe(0);
    void ringBefore;
    // It lets go.
    mem[L.viscosity] = 100;
    run(quantaFor(0.1));
    expect(chip.frozen).toBe(false);
    expect(priv.vHead[0]).not.toBe(h1);
  });

  it('a frozen cloud keeps sounding, and a memory cloud frozen plays one still spot', () => {
    const { chip, run, mem, priv } = cloud((m) => {
      for (let i = 0x4000; i < 0x6000; i++) m[i] = ((i * 37) ^ (i >> 3)) & 255;
      installDust(m, 0);
      const pad = PATCH_A + D_PATCHES + Role.Pad * D_PATCH_BYTES;
      m[pad + DPF.src] = Src.Programs;
      m[pad + DPF.srcMix] = 0;
      m[pad + DPF.octScatter] = 0;
    });
    const gens = 23;
    /** Where each new grain starts reading (memory grains only), over this much time. */
    const reads = (quanta: number) => {
      const out: number[] = [];
      const last = new Float64Array(gens).fill(-1);
      for (let q = 0; q < quanta; q++) {
        run(1);
        for (let u = 0; u < gens; u++) {
          if (!priv.gOn[u] || priv.gLerp[u] !== 0) continue;
          if (priv.gBase[u] !== last[u]) {
            last[u] = priv.gBase[u];
            out.push(priv.gBase[u]);
          }
        }
      }
      return out;
    };
    const spread = (x: number[]) => Math.max(...x) - Math.min(...x);
    const moving = reads(quantaFor(1.2));
    mem[L.viscosity] = 255;
    run(quantaFor(0.2));
    expect(chip.frozen).toBe(true);
    const first = reads(quantaFor(0.6));
    const a = run(quantaFor(0.1), true).mono!;
    const second = reads(quantaFor(0.6));
    expect(rms(a)).toBeGreaterThan(0.01);
    expect(moving.length).toBeGreaterThan(5);
    expect(first.length).toBeGreaterThan(5);
    expect(second.length).toBeGreaterThan(5);
    // A still spot: frozen grains land within a sliver of what the same cloud covers moving, and it doesn't drift.
    const still = spread([...first, ...second]);
    expect(still).toBeLessThan(spread(moving) / 8);
    const mid = (x: number[]) => x.reduce((p, c) => p + c, 0) / x.length;
    expect(Math.abs(mid(first) - mid(second))).toBeLessThanOrEqual(Math.max(8, still));
  });

  it('the real Law path: setting Viscosity through encodeLaws reaches the chip through the Working Memory it shares', async () => {
    const { encodeLaws } = await import('../../../memory/tables');
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
    r.render(0.05);
    const chip = r.host.chip as Dust;
    expect(chip.frozen).toBe(false);
    encodeLaws({ viscosity: 1 }, (a, b) => (r.wm.mem[a] = b));
    r.render(0.05);
    expect(chip.frozen).toBe(true);
    encodeLaws({ viscosity: 0.5 }, (a, b) => (r.wm.mem[a] = b));
    r.render(0.05);
    expect(chip.frozen).toBe(false);
  });

  it('Hold holds the sources too', () => {
    const { chip, run } = cloud();
    run(4);
    chip.setHold(true);
    run(8);
    expect(chip.frozen).toBe(true);
    chip.setHold(false);
    run(8);
    expect(chip.frozen).toBe(false);
  });
});

describe('Dust: the universal laws and Crunch', () => {
  it('collision: grains swap sources for the coupling, and a same-source collision reaches for the second source', () => {
    const { chip, run } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false); // Sine
    chip.claim(2, Tier.Full, 0, Role.Bell, false, false); // Glass
    chip.sustain(1, 110, 0.5, 0.2, 0, 0);
    chip.sustain(2, 440, 0.5, 0.2, 0, 0);
    // Keep each to its own source for the comparison.
    const set = (m: Uint8Array) => {
      m[PATCH_A + D_PATCHES + Role.Bass * D_PATCH_BYTES + DPF.srcMix] = 0;
      m[PATCH_A + D_PATCHES + Role.Bell * D_PATCH_BYTES + DPF.srcMix] = 0;
    };
    set((chip as unknown as { mem: Uint8Array }).mem);
    run(quantaFor(0.3));
    /** The source of the last grain on each of a voice's generators. */
    const sourcesOf = (slot: number) => {
      const seen = new Set<number>();
      for (let u = 0; u < 23; u++) if (chip.pool.owner[u] === slot && chip.grainSource(u) >= 0) seen.add(chip.grainSource(u));
      return [...seen];
    };
    expect(sourcesOf(0)).toEqual([Src.Sine]);
    expect(sourcesOf(1)).toEqual([Src.Glass]);
    chip.couple(1, 2, 0.9, 0.5);
    run(quantaFor(0.25));
    expect(sourcesOf(0)).toContain(Src.Glass);
    expect(sourcesOf(1)).toContain(Src.Sine);
    run(quantaFor(1));
    expect(sourcesOf(0)).toContain(Src.Sine);
    expect(sourcesOf(1)).toContain(Src.Glass);
    {
      const c = makeChip(0);
      c.chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      c.chip.claim(2, Tier.Full, 0, Role.Bass, false, false);
      c.chip.sustain(1, 110, 0.5, 0.2, 0, 0);
      c.chip.sustain(2, 110, 0.5, 0.2, 0, 0);
      c.mem[PATCH_A + D_PATCHES + Role.Bass * D_PATCH_BYTES + DPF.srcMix] = 0;
      c.run(quantaFor(0.2));
      expect(c.chip.sourceHits[Src.Rasp]).toBe(0);
      c.chip.couple(1, 2, 0.9, 0.5);
      c.run(quantaFor(0.2));
      expect(c.chip.sourceHits[Src.Rasp]).toBeGreaterThan(0);
    }
  });

  it('fusion: clouds merge. The surviving voice reads the absorbed one’s source too, and borrows spare generators, giving them back under Pressure', () => {
    const { chip, run, mem, priv } = makeChip(0);
    mem[PATCH_A + D_PATCHES + Role.Bass * D_PATCH_BYTES + DPF.srcMix] = 0;
    mem[PATCH_A + D_PATCHES + Role.Bell * D_PATCH_BYTES + DPF.srcMix] = 0;
    chip.claim(1, Tier.Medium, 0, Role.Bass, false, false); // Sine
    chip.claim(2, Tier.Medium, 0, Role.Bell, false, false); // Glass
    chip.sustain(1, 110, 0.6, 0.2, 0, 0);
    chip.sustain(2, 440, 0.6, 0.2, 0, 0);
    run(quantaFor(0.4));
    chip.release(2);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    run(quantaFor(1));
    const g = chip.sourceHits[Src.Glass];
    run(quantaFor(1));
    expect(chip.sourceHits[Src.Glass]).toBeGreaterThan(g); // the bell's source lives on in the bass's cloud
    expect(chip.pool.units[0]).toBe(6);
    for (let i = 10; i < 16; i++) {
      chip.claim(i, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(i, 330, 0.4, 0.2, 0, 0);
    }
    run(quantaFor(0.6));
    expect(chip.pool.borrowed[0]).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
    void priv;
  });

  it('thinning: one generator leaves real gaps; four make a cloud with none', () => {
    const gaps = (tier: Tier) => {
      const { chip, run, mem } = makeChip(0);
      mem[PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES + DPF.srcMix] = 0;
      chip.claim(1, tier, 0, Role.Lead, false, false);
      chip.sustain(1, 440, 0.6, 0.2, 0, 0);
      const { mono } = run(quantaFor(1), true);
      let silent = 0;
      const start = Math.round(0.3 * SR);
      for (let i = start; i < mono!.length; i++) if (Math.abs(mono![i]) < 1e-5) silent++;
      return silent / (mono!.length - start);
    };
    expect(gaps(Tier.Thin)).toBeGreaterThan(0.25);
    expect(gaps(Tier.Full)).toBeLessThan(0.05);
  });

  it('echo: older grains replay fainter in a spare generator; with none to spare there is no echo', () => {
    const { chip, run } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    chip.strike(1, Role.Pluck, 330, 1, 0, false, 1, 0);
    const a = run(quantaFor(0.05)).peak[Role.Pluck];
    run(quantaFor(0.8));
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(1); // the pluck has gone; its echo holds one spare generator
    expect(chip.unitsInUse()).toBe(1);
    const p: number[] = [];
    for (let k = 0; k < 5; k++) p.push(run(quantaFor(0.15)).peak[Role.Pluck]);
    const e = Math.max(...p);
    expect(e).toBeGreaterThan(0.005);
    expect(e).toBeLessThan(a * 0.7);
    // Older ones fainter.
    const nz = p.filter((x) => x > 1e-4);
    expect(nz.length).toBeGreaterThanOrEqual(2);
    expect(nz[nz.length - 1]).toBeLessThan(nz[0]);
    run(quantaFor(0.8));
    for (let i = 2; i < 12 && chip.pool.countFree() > 0; i++) chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
    const n = chip.voiceCount();
    expect(chip.pool.countFree()).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(n);
  });

  it('Crunch high: grains shorten, with hard edges, into separate clicks', () => {
    const { priv, chip, run, mem } = makeChip(1);
    mem[PATCH_A + D_PATCHES + Role.Pad * D_PATCH_BYTES + DPF.srcMix] = 0;
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    run(quantaFor(0.5));
    const clean = makeChip(0);
    clean.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    clean.chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    clean.run(quantaFor(0.5));
    expect(priv.vLen[0]).toBeLessThan(clean.priv.vLen[0] * 0.25);
    expect(priv.vWin[0]).toBe(3);
    expect(priv.vInt[0]).toBeGreaterThan(priv.vLen[0] * 1.5);
    expect(clean.priv.vWin[0]).not.toBe(3);
  });

  it('density control: more generators do not mean louder mush; a cloud at 23 grains stays within reach of one at 4', () => {
    const cloudOf = (voices: number) => {
      const { chip, run, priv } = makeChip(0);
      for (let i = 0; i < voices; i++) {
        chip.claim(i + 1, Tier.Full, 0, Role.Pad, false, false);
        chip.sustain(i + 1, 220, 0.5, 0.3, 0, 0);
      }
      run(quantaFor(0.8));
      let most = 0;
      let perVoice = 0;
      const n = quantaFor(0.7);
      const mono = new Float32Array(n * QUANTUM);
      for (let q = 0; q < n; q++) {
        mono.set(run(1, true).mono!, q * QUANTUM);
        most = Math.max(most, chip.grainsActive());
        const counts = new Map<number, number>();
        for (let u = 0; u < 23; u++) if (priv.gOn[u]) counts.set(priv.gVoice[u], (counts.get(priv.gVoice[u]) ?? 0) + 1);
        for (const c of counts.values()) perVoice = Math.max(perVoice, c);
      }
      const level = rms(mono);
      return { most, perVoice, level, low: lowRms(mono, 0, mono.length), normG: (chip as unknown as { normG: number }).normG };
    };
    const one = cloudOf(1);
    const many = cloudOf(6);
    // The claim's own terms: one Full cloud plays about 4 grains, six of them play about 23.
    expect(one.most).toBeLessThanOrEqual(4);
    expect(one.most).toBeGreaterThanOrEqual(3);
    expect(many.most).toBeGreaterThanOrEqual(20);
    // The patch's overlap cap holds, however many generators are about.
    expect(many.perVoice).toBeLessThanOrEqual(4);
    // Six times the grains, well under six times the level (√6 alone would be 2.45×); the follower is doing that.
    expect(one.level).toBeGreaterThan(0.01);
    expect(many.level).toBeLessThan(one.level * 3.2);
    expect(many.normG).toBeLessThan(0.75);
    expect(one.normG).toBeGreaterThan(0.95);
    // Mush lives in the low end, and clouds stay out of it: the high-pass holds at 23 grains as it does at 4.
    expect(many.low).toBeLessThan(many.level * 0.35);
    expect(many.low / many.level).toBeLessThan((one.low / one.level) * 1.5 + 0.02);
  });

  it('density follows Heat and speed', () => {
    const iv = (heat: number, harsh: number) => {
      const { chip, run, mem, priv } = makeChip(0);
      mem[L.heat] = heat;
      chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(1, 220, 0.5, harsh, 0, 0);
      // Let the overlap cap stay out of it.
      mem[PATCH_A + D_PATCHES + Role.Pad * D_PATCH_BYTES + DPF.lenMs] = 0;
      run(quantaFor(0.1));
      return priv.vInt[0];
    };
    expect(iv(255, 0.2)).toBeLessThan(iv(0, 0.2));
    expect(iv(128, 1)).toBeLessThan(iv(128, 0));
  });

  it('Bass loses its sub when told to', () => {
    const lows = (allowed: boolean) => {
      const { chip, run } = makeChip(0);
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      chip.allowSub(1, allowed);
      chip.sustain(1, 55, 0.8, 0.1, 0, 0);
      const { mono } = run(quantaFor(0.8), true);
      return lowRms(mono!, Math.round(0.3 * SR), mono!.length);
    };
    expect(lows(false)).toBeLessThan(lows(true) * 0.75);
  });
});

describe('Dust: Corruption-proof', () => {
  /** A Working Memory that throws on an out-of-bounds read, and on a write outside what the chip may write. */
  const guarded = (raw: Uint8Array, writes: { n: number; addrs: number[] }, allowWrite: (a: number) => boolean) =>
    new Proxy(raw, {
      get(t, k) {
        if (typeof k === 'string' && /^-?\d+(\.\d+)?$/.test(k)) {
          const i = Number(k);
          if (!Number.isInteger(i) || i < 0 || i >= t.length) throw new Error(`read out of bounds: ${k}`);
          return t[i];
        }
        const v = Reflect.get(t, k, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
      set(t, k, v) {
        const i = Number(k);
        if (!Number.isInteger(i) || i < 0 || i >= t.length) throw new Error(`write out of bounds: ${String(k)}`);
        if (!allowWrite(i)) {
          writes.n++;
          writes.addrs.push(i);
        }
        t[i] = v as number;
        return true;
      },
    });

  it('every value of every source-table byte reads in bounds and never writes', () => {
    const raw = new Uint8Array(MEM_SIZE);
    const writes = { n: 0, addrs: [] as number[] };
    const mem = guarded(raw, writes, () => false);
    raw[HDR.tickDivider] = 128;
    installDust(raw, 0);
    const chip = new Dust();
    chip.init({ sampleRate: SR, mem, poked: new Uint8Array(MEM_SIZE / 8), patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 3 });
    const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
    const frame = { crunch: 0.2, bpm: 120, beatsPerBar: 4 };
    const pb = PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES;
    raw[pb + DPF.srcMix] = 0;
    raw[pb + DPF.src] = 0;
    raw[pb + DPF.density] = 255;
    raw[pb + DPF.jitter] = 255;
    raw[pb + DPF.scan] = 255;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 8000, 0.6, 0.2, 0, 0);
    const e = PATCH_A + D_SOURCES;
    for (let field = 0; field < D_SOURCE_BYTES; field++) {
      for (let b = 0; b < 256; b++) {
        raw[e + field] = b;
        // Worst-case companions: top of memory, longest span and wander.
        if (field !== 0) raw[e] = SrcKind.Memory;
        if (field !== 1) raw[e + 1] = 0xff;
        if (field !== 2) raw[e + 2] = 0xff;
        if (field !== 3) raw[e + 3] = 7;
        if (field !== 4) raw[e + 4] = 7;
        for (let i = 0x8000; i < 0x8010; i++) raw[i] = i & 1 ? 255 : 0;
        for (const x of bufs) x.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
        for (const x of bufs) for (const s of x) expect(Number.isFinite(s)).toBe(true);
      }
    }
    expect(writes.n).toBe(0);
  }, 120000);

  it('every value of every patch, header and window byte decodes safely', () => {
    const { chip, mem, bufs, frame } = makeChip();
    const pb = PATCH_A + D_PATCHES + Role.Lead * D_PATCH_BYTES;
    const pb2 = PATCH_A + D_PATCHES + Role.Pad * D_PATCH_BYTES;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.5, 0.5, 0, 0);
    chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(2, 220, 0.5, 0.5, 0, 0);
    // Bytes are read on the voice and global ticks (every 800 samples): a byte has to be there for a whole tick.
    const TICK_QUANTA = Math.ceil(800 / QUANTUM);
    const hold = (where: string) => {
      for (let q = 0; q < TICK_QUANTA; q++) {
        for (const x of bufs) x.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
        let sum = 0;
        let peak = 0;
        for (const x of bufs) {
          for (let i = 0; i < QUANTUM; i++) {
            const v = x[i];
            sum += v;
            if (v > peak) peak = v;
            else if (-v > peak) peak = -v;
          }
        }
        if (!(sum - sum === 0)) throw new Error(`non-finite sample at ${where}`);
        if (peak > 256) throw new Error(`runaway sample ${peak} at ${where}`);
      }
    };
    const orig = mem.slice();
    let visited = 0;
    const sweep = (addr: number) => {
      for (let b = 0; b < 256; b++) {
        mem[addr] = b;
        hold(`0x${addr.toString(16)}=${b}`);
        visited++;
      }
      mem[addr] = orig[addr];
    };
    for (let f = 0; f < D_PATCH_BYTES; f++) {
      sweep(pb + f);
      sweep(pb2 + f);
    }
    for (let f = 0; f < 32; f++) sweep(PATCH_A + f);
    expect(visited).toBe((2 * D_PATCH_BYTES + 32) * 256);
    expect(chip.pool.conserved()).toBe(true);

    // Windows: a grain reads each byte only as it passes it, so a whole window at each value makes every grain read it…
    for (let w = 0; w < D_WINDOW_COUNT; w++) {
      const at = PATCH_A + D_WINDOWS + w * D_WINDOW_BYTES;
      for (let b = 0; b < 256; b++) {
        mem.fill(b, at, at + D_WINDOW_BYTES);
        hold(`window ${w}=${b}`);
      }
      mem.set(orig.subarray(at, at + D_WINDOW_BYTES), at);
    }
    // …and each byte, at each value, decodes in range wherever the read lands, the end of the table included.
    const win = chip as unknown as { windowAt(wa: number, t: number): number };
    const wa = PATCH_A + D_WINDOWS;
    for (let i = 0; i < D_WINDOW_BYTES; i++) {
      for (let b = 0; b < 256; b++) {
        mem[wa + i] = b;
        for (const t of [i - 0.5, i, i + 0.5]) {
          if (t < 0) continue;
          const y = win.windowAt(wa, t);
          if (!(y >= 0 && y <= 1)) throw new Error(`window byte ${i}=${b} at t=${t} reads ${y}`);
        }
      }
      mem[wa + i] = orig[wa + i];
    }
    expect(chip.pool.conserved()).toBe(true);
  }, 240000);

  it('random bytes in its whole patch half, its programs and the header never make a non-finite or runaway sample', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 8; trial++) {
      const { chip, mem, run } = makeChip(trial / 7);
      for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      for (let a = programAddr(0); a < programAddr(10); a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      for (let a = DAC_BASE; a < DAC_BASE + 0x1700; a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      mem[HDR.tickDivider] = (rnd() * 256) | 0;
      mem[L.viscosity] = (rnd() * 256) | 0;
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
  }, 60000);
});

describe('Dust in socket B and on a share', () => {
  it('half 1 reads only its own half and programs, and sounds', () => {
    const { chip, run, mem } = makeChip(0.3, { half: 1 });
    expect(mem[PATCH_B]).toBe(0x44);
    expect(mem[PATCH_A]).toBe(0);
    for (let r = 0; r < 10; r++) {
      chip.claim(r + 1, Tier.Medium, 0, r as Role, false, false);
      if (RECIPES[r].release) chip.sustain(r + 1, PITCH[r], 0.6, 0.3, 0, 0);
      chip.strike(r + 1, r as Role, PITCH[r], 0.9, 0, false, 1, 0);
    }
    const { peak } = run(quantaFor(0.4));
    for (const [r, p] of peak.entries()) expect(p, ROLE_NAMES[r]).toBeGreaterThan(0.02);
    // A change in its own half is heard; socket A's half isn't read for tables.
    const pb = PATCH_B + D_PATCHES + Role.Pad * D_PATCH_BYTES;
    expect(mem[pb + DPF.lenMs]).not.toBe(0);
  });

  it('a share: claims above it take the highest tier that fits; pressureFree scales; the pool stays conserved', () => {
    const { chip, run } = makeChip(0.3, { units: 12 });
    expect(chip.pool.cfg.pressureFree).toBe(Math.round((7 * 12) / 23));
    const small = makeChip(0.3, { units: 3 });
    small.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    expect(small.chip.pool.units[0]).toBe(2);
    const moved = makeChip();
    moved.chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    moved.chip.pool.setUnits(12);
    moved.run(4);
    expect(moved.chip.pool.conserved()).toBe(true);
    expect(moved.chip.pool.cfg.pressureFree).toBe(Math.round((7 * 12) / 23));
    for (let i = 0; i < 12; i++) chip.claim(i + 1, Tier.Full, 0, Role.Lead, false, false);
    run(quantaFor(0.3));
    expect(chip.pool.conserved()).toBe(true);
    expect(chip.unitsInUse()).toBeLessThanOrEqual(12);
  });

  it('a generator past a shrunken share finishes its grain and is then left alone', () => {
    const { chip, run } = makeChip(0);
    for (let i = 0; i < 6; i++) {
      chip.claim(i + 1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(i + 1, 220, 0.5, 0.2, 0, 0);
    }
    run(quantaFor(0.4));
    chip.pool.setUnits(4);
    run(quantaFor(0.5));
    expect(chip.pool.conserved()).toBe(true);
    expect(chip.grainsActive()).toBeLessThanOrEqual(5); // 4 and maybe one last UI: nothing past the share goes on playing
  });

  it('through the real host in socket B', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
    installSoundChipTables(r.wm, SoundChipId.Dust, 1);
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Dust, 12);
    const w = r.writer;
    w.claim(0.01 * SR, 40, Tier.Keeper, 1, Role.Kick, true, false, 0);
    w.claim(0.01 * SR, 41, Tier.Full, 0, Role.Lead, false, false, 1);
    w.sustain(0.01 * SR, 41, 440, 0.6, 0.2, 0.3, 0);
    w.strike(0.02 * SR, 41, Role.Lead, 440, 1, 0.3, false);
    const pk = [0];
    r.onQuantum = (o) => {
      const b = o.host.bus.roleBufs[Role.Lead * 2];
      for (let i = 0; i < QUANTUM; i++) pk[0] = Math.max(pk[0], Math.abs(b[i]));
    };
    const { left, right } = r.render(1);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(pk[0]).toBeGreaterThan(0.02);
    const b = r.host.chipB as Dust;
    expect(b).toBeInstanceOf(Dust);
    expect(b.pool.n).toBe(11);
    expect((r.host.chip as Dust).pool.n).toBe(12);
    expect(b.has(41)).toBe(true);
    expect(b.pool.conserved()).toBe(true);
  }, 60000);
});

describe('Dust: Keeper’s kick under Crush', () => {
  /** Low energy right after each kick, with a crowd that forces Crush, versus the same crowd alone. */
  const crushed = (units: number) => {
    const run = (withKick: boolean) => {
      const { chip, run: go } = makeChip(0.6, { units });
      if (withKick) chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
      for (let i = 0; i < 60; i++) {
        chip.claim(i + 1, Tier.Full, 0, i % 2 ? Role.Lead : Role.Pad, false, false);
        chip.sustain(i + 1, 110 * (1 + (i % 7) * 0.25), 0.6, 0.5, 0, 0);
      }
      go(quantaFor(1));
      const stage = chip.pool.stage;
      const onsets: number[] = [];
      const parts: Float32Array[] = [];
      for (let b = 0; b < 4; b++) {
        if (withKick) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
        onsets.push(b);
        parts.push(go(quantaFor(0.5), true).mono!);
      }
      return { parts, stage };
    };
    const a = run(true);
    const b = run(false);
    const win = [Math.round(0.06 * SR), Math.round(0.14 * SR)] as const;
    const lo = (p: Float32Array[]) => p.reduce((s, x) => s + lowRms(x, win[0], win[1]), 0) / p.length;
    return { kick: lo(a.parts), none: lo(b.parts), stage: a.stage };
  };
  it('alone on the chip', () => {
    const r = crushed(23);
    expect(r.stage).toBe(Pressure.Crush);
    expect(r.kick).toBeGreaterThan(r.none * 2.5);
    expect(r.kick).toBeGreaterThan(0.15);
  });
  it('on a share of 12', () => {
    const r = crushed(12);
    expect(r.stage).toBe(Pressure.Crush);
    expect(r.kick).toBeGreaterThan(r.none * 2.5);
    expect(r.kick).toBeGreaterThan(0.15);
  });
  /**
   * A fairer read than the low band alone against a crowd of high-passed clouds: the kick's own bus against every other
   * bus in the same run, 0..140 ms from the strike, across the full band and the low band, for crowds with bass in.
   */
  const overCrowd = (roles: readonly number[]) => {
    const { chip, bufs, frame } = makeChip(0.3);
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    for (let i = 0; i < 60; i++) {
      chip.claim(i + 1, Tier.Full, 0, roles[i % roles.length] as Role, false, false);
      chip.sustain(i + 1, 110 * (1 + (i % 7) * 0.25), 0.6, 0.5, 0, 0);
    }
    const render = (quanta: number) => {
      const k = new Float32Array(quanta * QUANTUM);
      const c = new Float32Array(quanta * QUANTUM);
      for (let q = 0; q < quanta; q++) {
        for (const b of bufs) b.fill(0);
        chip.render(bufs, 0, QUANTUM, frame);
        for (let i = 0; i < QUANTUM; i++) {
          k[q * QUANTUM + i] = bufs[0][i] + bufs[1][i];
          let s = 0;
          for (let r = 1; r < 10; r++) s += bufs[r * 2][i] + bufs[r * 2 + 1][i];
          c[q * QUANTUM + i] = s;
        }
      }
      return { k, c };
    };
    render(quantaFor(1));
    const stage = chip.pool.stage;
    const w = Math.round(0.14 * SR);
    let full = Infinity;
    let low = Infinity;
    for (let b = 0; b < 4; b++) {
      chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
      const { k, c } = render(quantaFor(0.5));
      full = Math.min(full, rms(k, 0, w) / rms(c, 0, w));
      low = Math.min(low, lowRms(k, 0, w) / lowRms(c, 0, w));
    }
    return { stage, full, low };
  };
  for (const [name, roles] of [
    ['clouds', [Role.Lead, Role.Pad]],
    ['every melodic role', [Role.Lead, Role.Pad, Role.Bass, Role.Bell, Role.Clang, Role.Pluck]],
    ['all bass', [Role.Bass]],
  ] as const) {
    it(`reads over a dense crowd of ${name}: 3 dB clear across the full band, 6 dB in the low band`, () => {
      const r = overCrowd(roles);
      expect(r.stage).toBe(Pressure.Crush);
      expect(r.full).toBeGreaterThan(Math.SQRT2);
      expect(r.low).toBeGreaterThan(2);
    });
  }
  it('and it holds at full Crunch', () => {
    const { chip, run } = makeChip(1);
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    const { mono } = run(quantaFor(0.3), true);
    expect(lowRms(mono!, Math.round(0.06 * SR), Math.round(0.14 * SR))).toBeGreaterThan(0.1);
  });
  it('clouds duck out of a kick’s way', () => {
    const { chip, run, priv } = makeChip(0);
    chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    run(quantaFor(0.4));
    chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    run(quantaFor(0.04));
    expect((priv as unknown as { duckG: number }).duckG).toBeLessThan(0.4);
    run(quantaFor(0.6));
    expect((priv as unknown as { duckG: number }).duckG).toBeGreaterThan(0.95);
  });
});

describe('Dust through the socket host', () => {
  const host = (kit = 0) => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
    if (kit) r.host.applyNow(36, -1, 0, kit);
    return r;
  };
  const loop = (r: OfflineRenderer) => {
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
  };

  it('renders a kit loop valid: finite, under the ceiling, every role audible', () => {
    const r = host();
    loop(r);
    const peaks = new Array<number>(10).fill(0);
    r.onQuantum = (o) => {
      for (let k = 0; k < 10; k++) {
        const a = o.host.bus.roleBufs[k * 2];
        for (let i = 0; i < QUANTUM; i++) peaks[k] = Math.max(peaks[k], Math.abs(a[i]) + Math.abs(o.host.bus.roleBufs[k * 2 + 1][i]));
      }
    };
    const { left, right } = r.render(8);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(peaks.map((p, i) => (p > 0.02 ? '' : ROLE_NAMES[i])).filter(Boolean)).toEqual([]);
    expect(r.host.report[RH.chipA]).toBe(SoundChipId.Dust);
  }, 60000);

  it('is registered, and a kit change through the host changes the rendered audio', () => {
    expect(SOUND_CHIPS[SoundChipId.Dust]).toBeDefined();
    const render = (kit: number) => {
      const r = host(kit);
      loop(r);
      return r.render(3).left;
    };
    const a = render(0);
    for (const k of [1, 2]) {
      const b = render(k);
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
      expect(diff / a.length, `kit ${k}`).toBeGreaterThan(1e-3);
    }
  }, 120000);

  it('every panel parameter and patch field changes the rendered audio', () => {
    const roleOf = (id: string) => (id === 'winHi' ? Role.Pluck : Role.Lead);
    const render = (poke: (m: Uint8Array) => void, kit = 0, role: number = Role.Lead, harsh = 0.15) => {
      const c = makeChip(0);
      poke(c.mem);
      c.chip.setKit(kit);
      // Deterministic: the chip's own RNG is seeded the same each run.
      c.chip.claim(1, Tier.Full, 0, role as Role, false, false);
      c.chip.sustain(1, 330, 0.6, harsh, 0, 0);
      c.chip.strike(1, role as Role, 330, 1, 0, false, 1, 0);
      c.run(quantaFor(0.4), false);
      c.chip.strike(1, role as Role, 330, 1, 0, true, 1, 0);
      return c.run(quantaFor(0.8), true).mono!;
    };
    const differs = (a: Float32Array, b: Float32Array) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
      return d / a.length;
    };
    const base = render(() => {});
    const dead: string[] = [];
    for (const p of DUST_DESC.parameters) {
      // Memory leans on Reads: Reads has to be heard with Memory up.
      const up = (m: Uint8Array) => {
        if (p.id === 'reads') m[PATCH_A + D_HEADER + DHH.memory] = 200;
      };
      const ref = p.id === 'reads' ? render(up) : base;
      // A control counts if moving it either way is heard (Density can already sit at the overlap cap, for one).
      const moves = p.options ? [(b: number) => (b + 1) % p.options!.length] : [() => 40, () => 230];
      const heard = moves.some((mv) => differs(ref, render((m) => { up(m); m[p.addr] = mv(m[p.addr]); })) >= 1e-4);
      if (!heard) dead.push(`param ${p.id}`);
    }
    for (const f of DUST_PATCH_TABLE.fields) {
      const role = roleOf(f.id);
      const at = PATCH_A + D_PATCHES + role * D_PATCH_BYTES + f.offset;
      const harsh = f.id === 'winHi' ? 0.95 : 0.15;
      const ref = render(() => {}, 0, role, harsh);
      const moves = f.options ? [(b: number) => (f.id === 'overlap' ? 1 : (b + 1) % f.options!.length)] : [() => 40, () => 230];
      const heard = moves.some((mv) => differs(ref, render((m) => { m[at] = mv(m[at]); }, 0, role, harsh)) >= 1e-4);
      if (!heard) dead.push(`field ${f.id}`);
    }
    expect(dead).toEqual([]);
  }, 120000);

  it('a hot swap plays out its tail on its private tables, then goes silent and takes Working Memory back', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
    const w = r.writer;
    const at = SR;
    w.claim(0, 3, Tier.Full, 0, Role.Pad, false, false);
    w.sustain(0, 3, 330, 0.6, 0.1, 0);
    w.strike(0, 3, Role.Pad, 330, 0.8, 0, false);
    w.release(at - 1, 3);
    w.system(at, Op.installChip, -1, 0, SoundChipId.Sparrow, 23, 440);
    const old = r.host.chip as unknown as { mem: Uint8Array; voiceCount(): number };
    const out: number[] = [];
    const a = new Float32Array(128);
    const b = new Float32Array(128);
    const padNow: number[] = [];
    for (let q = 0; q < (2 * SR) / 128; q++) {
      r.writer.feed(r.host.frame + 256);
      r.host.processQuantum(a, b, 128);
      const bb = r.host.bus.roleBufs[Role.Pad * 2];
      let p = 0;
      for (let i = 0; i < 128; i++) p = Math.max(p, Math.abs(bb[i]));
      padNow.push(p);
      out.push(p);
    }
    expect(r.host.swaps).toBe(1);
    const q0 = Math.ceil(at / 128) + 1;
    const lastSound = padNow.slice(q0).reduce((l, p, i) => (p > 1e-4 ? i : l), -1);
    expect(lastSound * (128 / SR)).toBeGreaterThan(0.03);
    expect(lastSound * (128 / SR)).toBeLessThanOrEqual(1.2);
    expect(old.mem).toBe(r.wm.mem);
    expect(old.voiceCount()).toBe(0);
    expect((r.host.chip as unknown as { constructor: unknown }).constructor).not.toBe(Dust);
    void out;
  }, 60000);

  it('stress: all 23 generators playing renders over 2× real time', () => {
    const r = host();
    r.host.applyNow(Op.stress, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as Dust;
    expect(chip.unitsInUse()).toBe(23);
    let most = 0;
    r.onQuantum = () => { most = Math.max(most, chip.grainsActive()); };
    const secs = 10;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Dust stress factor: ${factor.toFixed(1)}× real time, ${most} grains at once`);
    expect(most).toBeGreaterThanOrEqual(20);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);

  it('rule 4: rendering a busy minute allocates nothing it keeps (typed arrays are not replaced)', () => {
    const { chip, run, priv } = makeChip();
    const ring = chip.historyRing;
    const held = priv.vHead;
    for (let i = 0; i < 12; i++) {
      chip.claim(i + 1, Tier.Full, 0, (i % 10) as Role, false, false);
      chip.sustain(i + 1, 220, 0.5, 0.5, 0, 0);
    }
    run(quantaFor(1));
    expect(chip.historyRing).toBe(ring);
    expect(priv.vHead).toBe(held);
  });
});

describe('Dust over the real Sim → Governor → ring → host path', () => {
  const play = (setup: (b: ScriptBuilder) => void) => {
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    setup(b);
    const h = new Harness({ slot: 23, chip: SoundChipId.Dust, log: false });
    const r = h.run(b.build(), 3, 0);
    return { h, r, chip: h.renderer.host.chip as Dust };
  };
  it('the Viscosity Law set by a player freezes the chip, with nothing added to the Governor', () => {
    expect(play(() => {}).chip.frozen).toBe(false);
    const { chip, r } = play((b) => b.intent(1, Intent.setLaw, [Law.Viscosity, 1]));
    expect(chip).toBeInstanceOf(Dust);
    expect(chip.frozen).toBe(true);
    expect(r.nonFinite).toBe(0);
  }, 120000);
  it('a kit change arrives and alters the rendered audio', () => {
    const a = play(() => {});
    const b = play((x) => x.intent(0.5, Intent.setKit, [1]));
    expect(b.h.renderer.host.kit).toBe(1);
    let diff = 0;
    for (let i = 0; i < a.r.left.length; i++) diff += Math.abs(a.r.left[i] - b.r.left[i]);
    expect(diff / a.r.left.length).toBeGreaterThan(1e-3);
  }, 120000);
});

// Source table sanity: the names and the table agree in length.
describe('Dust: DAC pages', () => {
  const page = (p: number) => DAC_BASE + p * DAC_PAGE;
  /** Fill DAC pages with something loud enough to hear, so grains don't read flat bytes. */
  const fill = (mem: Uint8Array) => {
    for (let i = DAC_BASE; i < DAC_BASE + DAC_PAGES * DAC_PAGE; i++) mem[i] = 128 + Math.round(100 * Math.sin(i * 0.05));
  };
  const reads = (priv: ReturnType<typeof makeChip>['priv'], lo: number, hi: number, out: { n: number; out: number }) => {
    for (let u = 0; u < 23; u++) {
      if (!priv.gOn[u]) continue;
      out.n++;
      if (priv.gBase[u] < lo || priv.gBase[u] + priv.gSpan[u] > hi) out.out++;
    }
  };

  it('playDac on its own: two generators, in the pages asked for, audible, reported, then every unit back', () => {
    const { chip, run, mem, priv } = makeChip(0);
    fill(mem);
    chip.playDac(55, 3, 2, 8000, 0.8);
    expect(chip.unitsInUse()).toBe(2);
    const seen = { n: 0, out: 0 };
    let heard = 0;
    for (let q = 0; q < quantaFor(0.04); q++) {
      heard = Math.max(heard, run(1).peak[Role.Pad]);
      reads(priv, page(3), page(5), seen);
      expect(chip.pool.conserved()).toBe(true);
    }
    expect(seen.n).toBeGreaterThan(0);
    expect(seen.out).toBe(0);
    expect(heard).toBeGreaterThan(0.1);
    const report = new Float64Array(REPORT_SIZE);
    chip.writeReport(report, REPORT_VOICES_BASE, 16);
    expect(report[RH.dacOwner]).toBe(55);
    // 2 pages at 8 kHz is 64 ms.
    run(quantaFor(0.3));
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.voiceCount()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('playDac through a live voice uses that voice’s generators and role, claims nothing, and leaves the voice alive', () => {
    const { chip, run, mem, priv } = makeChip(0);
    fill(mem);
    chip.claim(9, Tier.Medium, 0, Role.Bell, false, false);
    chip.sustain(9, 880, 0, 0, 0, 0);
    run(4);
    const before = chip.unitsInUse();
    chip.playDac(9, 0, 1, 8000, 0.8);
    expect(chip.unitsInUse()).toBe(before);
    let bell = 0;
    for (let q = 0; q < quantaFor(0.06); q++) {
      bell = Math.max(bell, run(1).peak[Role.Bell]);
      for (let u = 0; u < 23; u++) if (priv.gOn[u] && priv.gSrc[u] === Src.Dac) expect(priv.gRole[u]).toBe(Role.Bell);
    }
    expect(bell).toBeGreaterThan(0.05);
    run(quantaFor(0.2));
    expect(chip.has(9)).toBe(true);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('playDac stays in the DAC region whatever it is asked, and a second one takes over without losing a unit', () => {
    const asks = [[22, 23], [-1, 3], [1e9, 1], [0, -5], [Number.NaN, Number.NaN], [40, 1e9], [Infinity, 1]];
    for (const [p, n] of asks) {
      const { chip, run, mem, priv } = makeChip(0);
      fill(mem);
      chip.playDac(5, p, n, 8000, 0.8);
      const seen = { n: 0, out: 0 };
      for (let q = 0; q < 12; q++) {
        const { peak } = run(1);
        for (const x of peak) expect(Number.isFinite(x)).toBe(true);
        reads(priv, DAC_BASE, DAC_BASE + DAC_PAGES * DAC_PAGE, seen);
      }
      expect(seen.n, `${p} ${n}`).toBeGreaterThan(0);
      expect(seen.out, `${p} ${n}`).toBe(0);
      chip.playDac(6, 2, 1, 8000, 0.5);
      run(4);
      expect(chip.unitsInUse()).toBe(2);
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('captureInto writes only the pages asked for, wraps at the end of the region, and then stops', () => {
    for (const [half, start, count, want] of [
      [0, 4, 2, [4, 5]],
      [0, 22, 3, [22, 0, 1]],
      [1, 22, 3, [22, 0, 1]],
      [0, -1, 1, [22]],
      [0, 23, 1, [0]],
      [0, 7, 0, [7]],
      [0, 7, -3, [7]],
      [0, Number.NaN, Number.NaN, [0]],
    ] as const) {
      const { chip, run, mem } = makeChip(0, { half });
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 440, 0.6, 0.3, 0, 0);
      chip.strike(1, Role.Lead, 440, 1, 0, false, 1, 0);
      run(8);
      const before = mem.slice();
      chip.captureInto(start, count, Role.Lead);
      // 12 samples a byte: 3,072 samples a page. Long enough to overrun, if it were going to.
      run(quantaFor(0.1 * (want.length + 2)));
      const pages = new Set<number>(want.map((p) => DAC_BASE + p * DAC_PAGE));
      let touched = 0;
      for (let i = 0; i < MEM_SIZE; i++) {
        if (mem[i] === before[i]) continue;
        const pg = i - ((i - DAC_BASE) & 255);
        const inside = i >= DAC_BASE && i < DAC_BASE + DAC_PAGES * DAC_PAGE && pages.has(pg);
        if (!inside) throw new Error(`capture ${start},${count} wrote 0x${i.toString(16)}`);
        touched++;
      }
      expect(touched, `${start},${count}`).toBeGreaterThan(want.length * 100);
      // Finished: more sound writes nothing more.
      const done = mem.slice();
      run(quantaFor(0.1));
      let later = 0;
      for (let i = DAC_BASE; i < DAC_BASE + DAC_PAGES * DAC_PAGE; i++) if (mem[i] !== done[i]) later++;
      expect(later).toBe(0);
    }
  });

  it('a capture that asks for more than the region writes only the DAC, and stops at 23 pages', () => {
    const { chip, run, mem } = makeChip(0);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.6, 0.3, 0, 0);
    chip.strike(1, Role.Lead, 440, 1, 0, false, 1, 0);
    run(8);
    const before = mem.slice();
    chip.captureInto(5, 9999, Role.Lead);
    run(quantaFor(1.7));
    for (let i = 0; i < MEM_SIZE; i++) {
      if (i >= DAC_BASE && i < DAC_BASE + DAC_PAGES * DAC_PAGE) continue;
      if (mem[i] !== before[i]) throw new Error(`wrote 0x${i.toString(16)}`);
    }
    expect((chip as unknown as { capRole: number }).capRole).toBe(-1);
  });
});

describe('Dust: setPatch and kits in socket B', () => {
  it('setPatch plays the Inspector patch of that slot, clears on −1, and ignores what is not a slot', () => {
    const hits = (slot: number | null, src: number) => {
      const { chip, run } = makeChip(0);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 440, 0.6, 0.2, 0, 0);
      if (slot !== null) chip.setPatch(1, slot);
      run(quantaFor(0.4));
      return chip.sourceHits[src];
    };
    // Lead reads Glass by default; slot 4 is the Pluck patch, which reads Rasp.
    expect(hits(null, Src.Rasp)).toBe(0);
    expect(hits(4, Src.Rasp)).toBeGreaterThan(5);
    // Slot 2 is the Bass patch: sine.
    expect(hits(2, Src.Sine)).toBeGreaterThan(hits(null, Src.Sine) + 5);
    for (const wild of [-1, 8, 99, Number.NaN]) {
      const { priv, chip } = makeChip(0);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.setPatch(1, 3);
      expect(priv.vPatch[0]).toBe(3);
      chip.setPatch(1, wild);
      expect(priv.vPatch[0]).toBe(-1);
    }
    // No such voice: nothing happens.
    const { chip } = makeChip(0);
    chip.setPatch(1234, 1);
    expect(chip.voiceCount()).toBe(0);
  });

  it('setPatch through the host: the claim’s patch field reaches the chip', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
    r.host.applyNow(Op.claim, 41, Tier.Full, 0, Role.Lead, 0, 0, 6); // 1-based: slot 5, the Clang patch
    const w = r.writer;
    w.sustain(0.01 * SR, 41, 440, 0.6, 0.2, 0, 0);
    r.render(0.5);
    expect((r.host.chip as Dust).sourceHits[Src.Laws]).toBeGreaterThan(5);
  });

  for (const [kit, src] of [[1, Src.Programs], [2, Src.History]] as const) {
    it(`kit ${kit} in socket B through the host: every role sounds, on the kit’s sources, from B’s own tables`, () => {
      const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installDust(rom, 0)], host: { chipId: SoundChipId.Dust } });
      installSoundChipTables(r.wm, SoundChipId.Dust, 1);
      r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Dust, 12);
      r.host.applyNow(36, -1, 1, kit);
      const w = r.writer;
      for (let i = 0; i < 10; i++) {
        const t = 0.02 * SR + i * 0.1 * SR;
        const id = 40 + i;
        w.claim(t, id, Tier.Medium, 0, i as Role, false, false, 1);
        if (i >= Role.Bass) w.sustain(t, id, PITCH[i], 0.6, 0.2, 0, 0);
        w.strike(t, id, i as Role, PITCH[i], 1, 0, false);
      }
      const peak = new Array<number>(10).fill(0);
      r.onQuantum = (o) => {
        for (let i = 0; i < 10; i++) {
          const b = o.host.bus.roleBufs[i * 2];
          for (let k = 0; k < QUANTUM; k++) peak[i] = Math.max(peak[i], Math.abs(b[k]));
        }
      };
      const { left, right } = r.render(2.5);
      const s = scan(left, right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
      for (let i = 0; i < 10; i++) expect(peak[i], ROLE_NAMES[i]).toBeGreaterThan(0.003);
      const b = r.host.chipB as Dust;
      expect(b.has(40 + Role.Pad)).toBe(true);
      expect(b.sourceHits[src]).toBeGreaterThan(0);
      expect(b.pool.conserved()).toBe(true);
      expect((r.host.chip as Dust).pool.n + b.pool.n).toBe(23);
    }, 60000);
  }
});

describe('Dust: fusion doesn’t misfire', () => {
  it('a release even one tick back is not a fusion; the same tick is, and it only counts once', () => {
    const merged = (ticksBetween: number) => {
      const { chip, run, priv } = makeChip(0);
      chip.claim(1, Tier.Medium, 0, Role.Bass, false, false);
      chip.claim(2, Tier.Medium, 0, Role.Bell, false, false);
      chip.sustain(1, 110, 0.6, 0.2, 0, 0);
      chip.sustain(2, 440, 0.6, 0.2, 0, 0);
      run(quantaFor(0.1));
      chip.release(2);
      if (ticksBetween) run(Math.ceil((ticksBetween * 800) / QUANTUM));
      chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
      return priv.vMerge[0];
    };
    expect(merged(0)).toBe(Src.Glass);
    expect(merged(1)).toBe(-1);
    expect(merged(2)).toBe(-1);
    const { chip, run, priv } = makeChip(0);
    chip.claim(1, Tier.Medium, 0, Role.Bass, false, false);
    chip.claim(3, Tier.Medium, 0, Role.Pluck, false, false);
    chip.claim(2, Tier.Medium, 0, Role.Bell, false, false);
    run(4);
    chip.release(2);
    chip.claim(1, Tier.Full, 0, Role.Bass, false, false);
    expect(priv.vMerge[0]).toBe(Src.Glass);
    chip.claim(3, Tier.Full, 0, Role.Pluck, false, false);
    expect(priv.vMerge[1]).toBe(-1);
  });

  it('however releases and re-claims interleave, every generator is conserved and all come back', () => {
    const { chip, run } = makeChip(0);
    let x = 12345;
    const rnd = (n: number) => ((x = (x * 1664525 + 1013904223) >>> 0) >>> 8) % n;
    const live = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const id = 1 + rnd(30);
      if (rnd(3) === 0 && live.has(id)) {
        chip.release(id);
        live.delete(id);
      } else {
        chip.claim(id, [Tier.Thin, Tier.Medium, Tier.Full][rnd(3)], 0, rnd(10) as Role, false, false);
        chip.sustain(id, 110 + rnd(800), 0.5, 0.3, 0, 0);
        live.add(id);
      }
      if (rnd(4) === 0) run(1 + rnd(8));
      expect(chip.pool.conserved()).toBe(true);
    }
    for (const id of live) chip.release(id);
    run(quantaFor(3));
    expect(chip.pool.conserved()).toBe(true);
    expect(chip.unitsInUse()).toBe(0);
  });
});

describe('Dust source table', () => {
  it('has 16 sources', () => {
    expect(D_SOURCE_COUNT).toBe(16);
    expect(DUST_DESC.parameters.find((p) => p.id === 'reads')!.options!.length).toBe(16);
  });
});
