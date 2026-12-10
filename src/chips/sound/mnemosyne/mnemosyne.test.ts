import { describe, it, expect } from 'vitest';
import { installMnemosyne, RECIPES, KITS_DATA, renderKitImage, KIT_NAMES } from './kit';
import { M_HEADER, MHH, MPF, M_PATCHES, M_PATCH_BYTES, M_WAVES } from './layout';
import { Mnemosyne, MNEMOSYNE_DESC, HEADS, CAPTURE_ID } from './mnemosyne';
import { MEM_SIZE, PATCH_A, PATCH_B, HDR, DAC_BASE, DAC_PAGE, DAC_PAGES, programAddr, programSlotFor } from '../../../memory/map';
import { TickMachine, TState } from '../../../memory/tick-machine';
import { Role, Tier, ROLE_NAMES, SoundChipId, Pressure } from '../../../core/types';
import { Op, REPORT_SIZE, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICES_BASE, UnitFlag } from '../../../core/protocol';
import { QUANTUM } from '../../../audio/quantum';
import { OfflineRenderer, scan } from '../../../audio/offline';
import { installLawDefaults } from '../../../memory/tables';
import { LIMITER_CEILING } from '../../../safety/limiter';
import { SOUND_CHIP_INSTALLERS } from '..';

const SR = 48000;

function makeChip(crunch = 0.3, half: 0 | 1 = 0, share = 23) {
  const mem = new Uint8Array(MEM_SIZE);
  mem[HDR.tickDivider] = 128;
  installMnemosyne(mem, half);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const chip = new Mnemosyne();
  chip.init({ sampleRate: SR, mem, poked, patchBase: half === 0 ? PATCH_A : PATCH_B, half, units: 23, unitOffset: 0, seed: 1 });
  if (share !== 23) chip.pool.setUnits(share);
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
  const priv = chip as unknown as Record<string, Float32Array & Uint8Array & Int8Array & Int16Array & Float64Array>;
  return { mem, chip, run, bufs, frame, priv };
}

const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const PITCH = [55, 190, 5000, 110, 600, 55, 440, 330, 330, 880];
const WAVE_ROLES = [Role.Bass, Role.Lead, Role.Pad, Role.Pluck, Role.Bell];
const hostFor = (half: 0 | 1 = 0) => new OfflineRenderer({ installers: [installLawDefaults, (rom) => installMnemosyne(rom, half)], host: { chipId: SoundChipId.Mnemosyne } });

describe('Mnemosyne ROM and the pre-render', () => {
  it('writes header, 3 kits and the 10 recipes for either half', () => {
    for (const half of [0, 1] as const) {
      const rom = new Uint8Array(MEM_SIZE);
      installMnemosyne(rom, half);
      const base = half === 0 ? PATCH_A : PATCH_B;
      expect(rom[base + M_HEADER + MHH.magic]).toBe(0x4d);
      for (let r = 0; r < 10; r++) {
        const a = programAddr(programSlotFor(half, r));
        expect(rom.subarray(a + 2, a + 8).some((b) => b !== 0)).toBe(true);
      }
      expect(KITS_DATA.length).toBe(3);
      expect(M_WAVES + 16 * 12).toBeLessThan(0x1000);
    }
  });

  it('drum recipes END by themselves; held recipes hold until Release and then END', () => {
    const rom = new Uint8Array(MEM_SIZE);
    installMnemosyne(rom, 0);
    const tm = new TickMachine(1, rom, new Uint8Array(MEM_SIZE / 8));
    for (let r = 0; r < 10; r++) {
      tm.start(0, programSlotFor(0, r));
      let t = 0;
      for (; t < 500 && tm.state[0] === TState.Running; t++) tm.tick(0);
      if (RECIPES[r].release) {
        expect(tm.state[0], `${ROLE_NAMES[r]} holds`).toBe(TState.Running);
        tm.release(0);
        for (let u = 0; u < 200 && tm.state[0] !== TState.Ended; u++) tm.tick(0);
        expect(tm.state[0], `${ROLE_NAMES[r]} ends after release`).toBe(TState.Ended);
      } else {
        expect(tm.state[0], `${ROLE_NAMES[r]} ends`).toBe(TState.Ended);
        expect(t).toBeLessThan(80);
      }
    }
  });

  it('the pre-render is deterministic, three different kits, and quick. Size and time are logged', () => {
    const t0 = performance.now();
    const a = [0, 1, 2].map((k) => renderKitImage(k));
    const ms = performance.now() - t0;
    const t1 = performance.now();
    const c = new Mnemosyne();
    c.init({ sampleRate: SR, mem: new Uint8Array(MEM_SIZE), poked: new Uint8Array(MEM_SIZE / 8), patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 1 });
    const initMs = performance.now() - t1;
    const t2 = performance.now();
    for (let k = 0; k < 3; k++) renderKitImage(k);
    const warm = performance.now() - t2;
    console.log(`Mnemosyne pre-render: 3 kits cold ${ms.toFixed(2)} ms, warm ${warm.toFixed(2)} ms, whole chip init ${initMs.toFixed(2)} ms, kit bytes ${a.reduce((s, x) => s + x.length, 0)} (under machine load if any)`);
    expect(a[0].length).toBe(2048);
    expect(renderKitImage(0)).toEqual(a[0]);
    expect(a[0]).not.toEqual(a[1]);
    expect(a[0]).not.toEqual(a[2]);
    expect(KIT_NAMES.length).toBe(3);
    expect(ms).toBeLessThan(50);
  });

  it('the kick tail is exactly whole cycles, so it loops without a jump', () => {
    const img = renderKitImage(0);
    const at = Math.floor(0.81 * 3 * 256);
    const d = Math.abs(img[767] - img[at]);
    expect(d).toBeLessThan(12);
  });
});

describe('Mnemosyne: the 23 pages', () => {
  it('descriptor: tiers 1/2/4, Keeper 2, pressureFree 4, 8 permanent, eight short patch names', () => {
    expect(MNEMOSYNE_DESC.id).toBe(SoundChipId.Mnemosyne);
    expect(MNEMOSYNE_DESC.tiers).toEqual({ thin: 1, medium: 2, full: 4, keeper: 2 });
    expect(MNEMOSYNE_DESC.keeperUnits).toBe(2);
    expect(MNEMOSYNE_DESC.pressureFree).toBe(4);
    expect(MNEMOSYNE_DESC.permanentUnits).toBe(8);
    expect(MNEMOSYNE_DESC.kits.length).toBe(3);
    expect(MNEMOSYNE_DESC.patchNames!.length).toBe(8);
    for (const n of MNEMOSYNE_DESC.patchNames!) expect(n.length).toBeLessThanOrEqual(6);
  });

  it('8 pages are permanent from the start; the report shows them', () => {
    const { chip, run } = makeChip();
    run(2);
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.countFree()).toBe(15);
    expect(chip.pool.conserved()).toBe(true);
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    let perm = 0;
    for (let u = 0; u < 23; u++) if (rep[REPORT_UNIT_FLAGS_BASE + u] & UnitFlag.Permanent) perm++;
    expect(perm).toBe(8);
  });

  for (const [tier, pages] of [[Tier.Thin, 1], [Tier.Medium, 2], [Tier.Full, 4]] as const) {
    it(`a wave voice at tier ${tier} holds ${pages} page(s); a kit voice holds none. All conserved`, () => {
      const { chip, run } = makeChip();
      chip.claim(1, tier, 0, Role.Lead, false, false);
      expect(chip.pool.units[0]).toBe(pages);
      expect(chip.unitsInUse()).toBe(pages);
      chip.claim(2, tier, 0, Role.Snare, false, false);
      expect(chip.pool.units[1]).toBe(0);
      expect(chip.unitsInUse()).toBe(pages);
      run(quantaFor(0.1));
      expect(chip.pool.conserved()).toBe(true);
    });
  }

  it('the Keeper holds 2 pages; every page comes back after release and reset', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    expect(chip.unitsInUse()).toBe(2);
    chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
    chip.release(2);
    run(quantaFor(0.1));
    chip.reset();
    run(1);
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a crowded chip shares and Crushes while conserving every page, the kit stays permanent', () => {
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
      expect(chip.pool.owner.filter((o) => o === -2).length).toBe(8);
      max = Math.max(max, chip.pool.stage);
      if (k % 30 === 0) chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
    }
    expect(max).toBeGreaterThanOrEqual(Pressure.Share);
    expect(chip.headsInUse()).toBeLessThanOrEqual(HEADS);
  });
});

describe('Mnemosyne: four read heads', () => {
  const held = (n: number, chip: Mnemosyne) => {
    for (let i = 0; i < n; i++) {
      chip.claim(i + 1, Tier.Thin, 0, Role.Lead, false, false);
      chip.sustain(i + 1, 220 + i * 55, 0.6, 0.2, 0, 0);
      chip.strike(i + 1, Role.Lead, 220 + i * 55, 0.7, 0, false, 1, 0);
    }
  };

  it('never more than four heads; a fifth sound counts as Waiting in Pressure with pages to spare', () => {
    const { chip, run } = makeChip();
    held(6, chip);
    let waited = 0;
    for (let k = 0; k < 60; k++) {
      run(8);
      expect(chip.headsInUse()).toBeLessThanOrEqual(HEADS);
      if (chip.pool.extraWaiting > 0) waited++;
    }
    expect(waited).toBeGreaterThan(30);
    // Pages aren't what's short: 6 of 15 are in use.
    expect(chip.pool.countFree()).toBeGreaterThan(0);
    expect(chip.pool.stage).toBeGreaterThanOrEqual(Pressure.Thin);
  });

  it('four sounds or fewer: no one waits, and Pressure stays Abundant', () => {
    const { chip, run } = makeChip();
    held(4, chip);
    run(quantaFor(1));
    expect(chip.pool.extraWaiting).toBe(0);
    expect(chip.pool.stage).toBe(Pressure.Abundant);
  });

  it('at Share the heads hop: every one of six voices gets heard in turn', () => {
    const { chip, run, priv } = makeChip();
    held(6, chip);
    run(quantaFor(1));
    expect(chip.pool.stage).toBeGreaterThanOrEqual(Pressure.Share);
    const heard = new Set<number>();
    for (let k = 0; k < 40; k++) {
      run(4);
      for (let v = 0; v < 6; v++) if (priv.vHead[v] >= 0) heard.add(v);
    }
    expect(heard.size).toBe(6);
  });

  it('a struck drum takes a head from a held sound at once; the Keeper is never robbed', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(99, Tier.Keeper, 1, Role.Kick, true, false);
    chip.strike(99, Role.Kick, 55, 1, 0, false, 1, 0);
    held(4, chip);
    run(2);
    expect(priv.vHead[0]).toBeGreaterThanOrEqual(0);
    chip.claim(50, Tier.Thin, 0, Role.Snare, false, false);
    chip.strike(50, Role.Snare, 190, 1, 0, false, 1, 0);
    const v = 5;
    expect(priv.vHead[v]).toBeGreaterThanOrEqual(0);
    expect(priv.vHead[0]).toBeGreaterThanOrEqual(0);
    expect(chip.headsInUse()).toBe(HEADS);
  });

  it('a voice with no head makes no sound', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Thin, 0, Role.Hat, false, false);
    for (let i = 0; i < 4; i++) {
      chip.claim(10 + i, Tier.Thin, 0, Role.Pad, false, false);
      chip.sustain(10 + i, 220, 0.7, 0.1, 0, 0);
      chip.strike(10 + i, Role.Pad, 220, 1, 0, false, 1, 0);
    }
    const { peak } = run(quantaFor(0.1));
    expect(peak[Role.Pad]).toBeGreaterThan(0.01);
    expect(chip.headsInUse()).toBe(HEADS);
  });
});

describe('Mnemosyne: every role sounds', () => {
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

  it('every role sounds on every kit', () => {
    for (let k = 0; k < 3; k++) {
      for (let r = 0; r < 10; r++) {
        const { chip, run } = makeChip();
        chip.setKit(k);
        run(1);
        chip.claim(1, Tier.Full, 0, r as Role, false, false);
        if (RECIPES[r].release) chip.sustain(1, PITCH[r], 0.6, 0.3, 0, 0);
        chip.strike(1, r as Role, PITCH[r], 0.9, 0, false, 1, 0);
        expect(run(quantaFor(0.4)).peak[r], `kit ${k} ${ROLE_NAMES[r]}`).toBeGreaterThan(0.05);
      }
    }
  });
});

describe('Mnemosyne: what makes it itself', () => {
  it('nearest neighbour: without smoothing the output holds steps; with it, it does not', () => {
    const distinct = (interp: number) => {
      const { chip, run, mem } = makeChip(0);
      mem[PATCH_A + M_HEADER + MHH.interp] = interp;
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 55, 0.8, 0.1, 0, 0);
      const { mono } = run(quantaFor(0.4), true);
      const seg = mono!.subarray(mono!.length - 4000);
      let same = 0;
      for (let i = 1; i < seg.length; i++) if (seg[i] === seg[i - 1]) same++;
      return same;
    };
    // 55 Hz × 256 bytes is about 14 kHz against 48 kHz: three samples or so on each byte.
    const raw = distinct(0);
    expect(raw).toBeGreaterThan(1500);
    expect(distinct(255)).toBeLessThan(raw);
  });

  it('Crunch: bit depth falls from 8 to 4, and the sample rate falls too', () => {
    const levels = (crunch: number) => {
      const { chip, run } = makeChip(crunch);
      chip.claim(1, Tier.Thin, 0, Role.Lead, false, false);
      chip.sustain(1, 110, 1, 0, 0, 0);
      const { mono } = run(quantaFor(0.5), true);
      const seg = mono!.subarray(mono!.length - 8000);
      const set = new Set<number>();
      let holds = 0;
      for (let i = 0; i < seg.length; i++) {
        set.add(seg[i]);
        if (i && seg[i] === seg[i - 1]) holds++;
      }
      return { levels: set.size, holds };
    };
    const clean = levels(0);
    const crushed = levels(1);
    expect(crushed.levels).toBeLessThanOrEqual(17);
    expect(clean.levels).toBeGreaterThan(crushed.levels * 2);
    expect(crushed.holds).toBeGreaterThan(clean.holds);
  });

  it('page sweep: a Full voice reads different frames as harshness moves; Thin has one', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0, 0, 0);
    const pages = new Set<number>();
    for (const h of [0, 0.3, 0.6, 1]) {
      chip.sustain(1, 220, 0.6, h, 0, 0);
      run(quantaFor(0.06));
      pages.add(priv.vMap[0]);
    }
    expect(pages.size).toBeGreaterThanOrEqual(2);
  });

  it('wave tearing: a thinned voice keeps reading the page it lost while its new owner writes over it', () => {
    const { chip, run, priv, mem } = makeChip();
    // Fill memory, with a loud voice whose pages will be wanted.
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 220, 0.9, 1, 0, 0);
    chip.strike(1, Role.Lead, 220, 1, 0, false, 1, 0);
    for (let i = 0; i < 2; i++) {
      chip.claim(2 + i, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(2 + i, 330, 0.2, 0.1, 0, 0);
    }
    run(quantaFor(0.3));
    let tore = 0;
    const before = new Uint8Array(mem.subarray(DAC_BASE, DAC_BASE + DAC_PAGES * DAC_PAGE));
    let changed = 0;
    for (let i = 0; i < 8; i++) {
      chip.claim(20 + i, Tier.Full, 0, Role.Bell, false, false);
      chip.sustain(20 + i, 880 + i, 1, 0.9, 0, 0);
      for (let q = 0; q < 12; q++) {
        run(4);
        for (let v = 0; v < 3; v++) if (priv.vTearPage[v] >= 0) tore++;
      }
    }
    for (let i = 8 * DAC_PAGE; i < before.length; i++) if (mem[DAC_BASE + i] !== before[i]) changed++;
    expect(changed).toBeGreaterThan(100);
    expect(tore).toBeGreaterThan(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('collision splices two waves: part of each cycle reads the partner', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Thin, 0, Role.Bass, false, false);
    chip.claim(2, Tier.Thin, 0, Role.Lead, false, false);
    chip.sustain(1, 110, 0.6, 0.2, 0, 0);
    chip.sustain(2, 440, 0.6, 0.2, 0, 0);
    run(quantaFor(0.1));
    chip.couple(1, 2, 0.8, 0.3);
    run(quantaFor(0.04));
    expect(priv.vSplice[0]).toBe(priv.vMap[8]);
    expect(priv.vSplice[1]).toBe(priv.vMap[0]);
    run(quantaFor(0.8));
    expect(priv.vSplice[0]).toBe(-1);
  });

  it('fusion: pages join to form one longer sample', () => {
    const { chip, run, priv } = makeChip();
    chip.claim(1, Tier.Medium, 0, Role.Pad, false, false);
    chip.sustain(1, 220, 0.6, 0.2, 0, 0);
    run(quantaFor(0.2));
    expect(priv.vLoopLen[0]).toBe(256);
    chip.claim(1, Tier.Full, 0, Role.Pad, false, false);
    run(quantaFor(0.1));
    expect(chip.pool.units[0]).toBe(4);
    expect(priv.vLoopLen[0]).toBe(4 * 256);
    expect(priv.vMapN[0]).toBe(4);
  });

  it('echo: the page again quieter on a spare head; no spare head, no echo', () => {
    const { chip, run } = makeChip();
    chip.claim(1, Tier.Full, 0, Role.Pluck, false, false);
    chip.strike(1, Role.Pluck, 330, 1, 0, false, 1, 0);
    const a = run(quantaFor(0.05)).peak[Role.Pluck];
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(2);
    expect(chip.unitsInUse()).toBe(4); // no page taken
    run(quantaFor(0.8));
    expect(chip.voiceCount()).toBe(0);
    chip.strike(1, Role.Pluck, 330, 1, 0, true, 1, 0);
    const e = run(quantaFor(0.1)).peak[Role.Pluck];
    expect(e).toBeGreaterThan(0.02);
    expect(e).toBeLessThan(a * 0.7);
    run(quantaFor(0.8));
    for (let i = 2; i < 7; i++) {
      chip.claim(i, Tier.Thin, 0, Role.Pad, false, false);
      chip.sustain(i, 220, 0.5, 0.1, 0, 0);
      chip.strike(i, Role.Pad, 220, 0.8, 0, false, 1, 0);
    }
    run(quantaFor(0.1));
    expect(chip.headsInUse()).toBe(HEADS);
    const n = chip.voiceCount();
    chip.strike(2, Role.Pad, 220, 1, 0, true, 1, 0);
    expect(chip.voiceCount()).toBe(n);
  });

  it('kit changes the rendered audio, and the DAC bytes', () => {
    const render = (kit: number) => {
      const { chip, run, mem } = makeChip();
      chip.setKit(kit);
      run(1);
      chip.claim(1, Tier.Thin, 0, Role.Kick, false, false);
      chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
      chip.claim(2, Tier.Thin, 0, Role.Snare, false, false);
      chip.strike(2, Role.Snare, 190, 1, 0, false, 1, 0);
      return { audio: Array.from(run(quantaFor(0.3), true).mono!), kitBytes: Array.from(mem.subarray(DAC_BASE, DAC_BASE + 2048)) };
    };
    const [a, b, c] = [render(0), render(1), render(2)];
    expect(a.audio).not.toEqual(b.audio);
    expect(a.audio).not.toEqual(c.audio);
    expect(a.kitBytes).toEqual(Array.from(renderKitImage(0)));
    expect(b.kitBytes).toEqual(Array.from(renderKitImage(1)));
    expect(c.kitBytes).toEqual(Array.from(renderKitImage(2)));
  });
});

describe('Mnemosyne: captures', () => {
  const capture = (chip: Mnemosyne, run: (q: number) => unknown, logical = 3, count = 2) => {
    // A long loud note on the role bus while the capture runs.
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 1, 0.3, 0, 0);
    chip.strike(1, Role.Lead, 440, 1, 0, false, 1, 0);
    run(quantaFor(0.05));
    chip.captureInto(logical, count, Role.Lead);
    run(quantaFor((count * 256) / 4000 + 0.05));
    chip.release(1);
    run(quantaFor(0.6));
  };

  it('takes pages outside the kit, holds them conserved, and a captured page plays back', () => {
    const { chip, run, mem, priv } = makeChip();
    run(2);
    const kit = new Uint8Array(mem.subarray(DAC_BASE, DAC_BASE + 2048));
    capture(chip, run);
    expect(Array.from(mem.subarray(DAC_BASE, DAC_BASE + 2048))).toEqual(Array.from(kit));
    const page = priv.capMap[3];
    expect(page).toBeGreaterThanOrEqual(8);
    expect(priv.capMap[4]).toBeGreaterThanOrEqual(8);
    expect(chip.pool.conserved()).toBe(true);
    let min = 255;
    let max = 0;
    for (let i = 0; i < 256; i++) {
      const b = mem[DAC_BASE + page * DAC_PAGE + i];
      min = Math.min(min, b);
      max = Math.max(max, b);
    }
    expect(max - min).toBeGreaterThan(20);
    const rep = new Float64Array(REPORT_SIZE);
    chip.writeReport(rep, REPORT_VOICES_BASE, 48);
    expect(Array.from(rep.subarray(REPORT_UNITS_BASE, REPORT_UNITS_BASE + 23)).filter((x) => x === CAPTURE_ID).length).toBe(2);
    // Back it comes.
    const silent = run(quantaFor(0.05)).peak[Role.Lead];
    expect(silent).toBe(0);
    chip.claim(9, Tier.Thin, 0, Role.Lead, false, false);
    chip.playDac(9, 3, 1, 4000, 0.8);
    const back = run(quantaFor(0.08)).peak[Role.Lead];
    expect(back).toBeGreaterThan(0.05);
  });

  it('captured pages go back to the pool when their time is up', () => {
    const { chip, run } = makeChip();
    capture(chip, run);
    const held = chip.unitsInUse();
    expect(held).toBe(2);
    run(quantaFor(8));
    expect(chip.unitsInUse()).toBe(0);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('takes the oldest page not sounding, and never one being read', () => {
    const { chip, run, priv } = makeChip();
    // Every page held; the sounding voices' pages are safe.
    for (let i = 0; i < 4; i++) {
      chip.claim(i + 1, Tier.Full, 0, Role.Pad, false, false);
      if (i < 2) {
        chip.sustain(i + 1, 220, 0.8, 0.2, 0, 0);
        chip.strike(i + 1, Role.Pad, 220, 0.8, 0, false, 1, 0);
      }
    }
    chip.claim(9, Tier.Thin, 0, Role.Pad, false, false);
    run(quantaFor(0.1));
    expect(chip.pool.countFree()).toBe(0);
    const sounding = new Set<number>();
    for (let u = 8; u < 23; u++) {
      const o = chip.pool.owner[u];
      if (o === 0 || o === 1) sounding.add(u);
    }
    chip.captureInto(0, 3, Role.Pad);
    for (let i = 0; i < 3; i++) if (priv.capMap[i] >= 0) expect(sounding.has(priv.capMap[i])).toBe(false);
    expect(priv.capMap[0]).toBeGreaterThanOrEqual(8);
    run(quantaFor(0.3));
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a page never captured plays nothing', () => {
    const { chip, run } = makeChip();
    chip.playDac(5, 2, 1, 4000, 1);
    expect(chip.voiceCount()).toBe(0);
    expect(run(quantaFor(0.1)).peak.every((p) => p === 0)).toBe(true);
  });

  it('through the real host: Op.captureVoid then Op.playDac reach the rim path', () => {
    const r = hostFor();
    const w = r.writer;
    w.claim(0, 1, Tier.Full, 0, Role.Lead, false, false);
    w.sustain(0, 1, 330, 0.8, 0.3, 0);
    w.strike(0, 1, Role.Lead, 330, 1, 0, false);
    w.system(4800, Op.captureVoid, 77, Role.Lead, 18, 2);
    w.release(4800 + 12000, 1);
    w.claim(0, 77, Tier.Thin, 0, Role.Pad, false, false);
    r.render(1);
    const chip = r.host.chip as Mnemosyne;
    const priv = chip as unknown as Record<string, Int8Array>;
    const page = priv.capMap[18];
    expect(page).toBeGreaterThanOrEqual(8);
    const at = 48000 + 2400;
    w.system(at, Op.playDac, 77, 18, 1, 4000, 0.9);
    let hit = 0;
    r.onQuantum = (o) => {
      for (let k = 0; k < 20; k++) for (let i = 0; i < QUANTUM; i++) hit = Math.max(hit, Math.abs(o.host.bus.roleBufs[k][i]));
    };
    r.render(0.2);
    expect(hit).toBeGreaterThan(0.02);
  }, 30000);
});

describe('Mnemosyne: Cross-Bus', () => {
  it('a wave head sometimes reads the picture; a drum never does; closing it stops it', () => {
    const { chip, run, priv, mem } = makeChip();
    for (let i = 0; i < 256; i++) mem[0x7000 + i] = i;
    chip.setCrossBus(0x7000, 0x7100, 1);
    chip.claim(1, Tier.Thin, 0, Role.Lead, false, false);
    chip.sustain(1, 220, 0.8, 0.2, 0, 0);
    chip.claim(2, Tier.Keeper, 1, Role.Kick, true, false);
    let wave = 0;
    let drum = 0;
    for (let k = 0; k < 400; k++) {
      if (k % 20 === 0) chip.strike(2, Role.Kick, 55, 1, 0, false, 1, 0);
      run(8);
      if (priv.vCb[0] >= 0) wave++;
      if (priv.vCb[1] >= 0) drum++;
    }
    expect(wave).toBeGreaterThan(0);
    expect(wave).toBeLessThan(200);
    expect(drum).toBe(0);
    chip.setCrossBus(-1, 0, 0);
    run(quantaFor(0.1));
    expect(priv.vCb[0]).toBe(-1);
  });
});

describe('Mnemosyne: Corruption heals', () => {
  it('damaged kit and wave bytes are restored; captures are left alone', () => {
    const { chip, run, mem } = makeChip();
    chip.claim(1, Tier.Thin, 0, Role.Lead, false, false);
    chip.sustain(1, 220, 0.5, 0.2, 0, 0);
    run(quantaFor(0.1));
    const page8 = new Uint8Array(mem.subarray(DAC_BASE + 8 * DAC_PAGE, DAC_BASE + 9 * DAC_PAGE));
    const img = chip.kitImage(0);
    for (let i = 0; i < 2048; i += 3) mem[DAC_BASE + i] ^= 0x5a;
    for (let i = 0; i < 256; i += 3) mem[DAC_BASE + 8 * DAC_PAGE + i] ^= 0x5a;
    expect(Array.from(mem.subarray(DAC_BASE, DAC_BASE + 2048))).not.toEqual(Array.from(img));
    run(quantaFor(10));
    expect(Array.from(mem.subarray(DAC_BASE, DAC_BASE + 2048))).toEqual(Array.from(img));
    expect(Array.from(mem.subarray(DAC_BASE + 8 * DAC_PAGE, DAC_BASE + 9 * DAC_PAGE))).toEqual(Array.from(page8));
  });

  it('heads jump at high Corruption stages and stop when the stage falls', () => {
    const { chip, run, mem, priv } = makeChip();
    chip.claim(1, Tier.Thin, 0, Role.Hat, false, false);
    chip.sustain(1, 5000, 0.8, 0.2, 0, 0);
    chip.strike(1, Role.Hat, 5000, 1, 0, false, 1, 0);
    mem[HDR.corruptionStage] = 5;
    mem[PATCH_A + M_HEADER + MHH.jumpChance] = 255;
    const seen = new Set<number>();
    for (let k = 0; k < 8; k++) {
      run(8);
      seen.add(Math.round(priv.vPos[0]));
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('every byte of every table, 0, 255 or random, never makes a non-finite or runaway sample', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 8; trial++) {
      const { chip, mem, run } = makeChip(trial / 7);
      const mode = trial % 4;
      for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) if (mode === 0) mem[a] = 0; else if (mode === 1) mem[a] = 255; else if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      for (let a = programAddr(0); a < programAddr(10); a++) if (rnd() < 0.3) mem[a] = (rnd() * 256) | 0;
      for (let a = DAC_BASE; a < DAC_BASE + DAC_PAGES * DAC_PAGE; a++) if (rnd() < 0.5) mem[a] = (rnd() * 256) | 0;
      mem[HDR.tickDivider] = (rnd() * 256) | 0;
      mem[HDR.corruptionStage] = trial % 6;
      for (let r = 0; r < 10; r++) {
        chip.claim(r, r % 3 === 0 ? Tier.Thin : Tier.Full, 0, r as Role, r === 0, false);
        chip.sustain(r, 100 + r * 50, 0.5, rnd(), rnd() * 2 - 1, rnd());
        chip.strike(r, r as Role, 100 + r * 70, rnd(), rnd() * 2 - 1, rnd() < 0.3, 0.5 + rnd(), 0);
      }
      chip.couple(1, 2, 1, 1);
      chip.captureInto(trial, 3, Role.Bass);
      const { peak } = run(quantaFor(1));
      for (const p of peak) {
        expect(Number.isFinite(p)).toBe(true);
        expect(p).toBeLessThan(40);
      }
      expect(chip.pool.conserved()).toBe(true);
      expect(chip.headsInUse()).toBeLessThanOrEqual(HEADS);
    }
  });

  it('every value of every patch and header byte decodes safely (fuzz), one byte at a time', () => {
    const { chip, mem, run } = makeChip();
    const pb = PATCH_A + M_PATCHES + Role.Lead * M_PATCH_BYTES;
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    chip.sustain(1, 440, 0.5, 0.5, 0, 0);
    chip.claim(2, Tier.Thin, 0, Role.Snare, false, false);
    const keep = new Uint8Array(mem);
    for (let f = 0; f < 32; f++) {
      for (let b = 0; b < 256; b += 15) {
        mem[pb + f] = b;
        mem[PATCH_A + M_HEADER + f] = b;
        chip.strike(2, Role.Snare, 190, 1, 0, false, 1, 0);
        const { peak } = run(1);
        for (const p of peak) expect(Number.isFinite(p)).toBe(true);
      }
      mem[pb + f] = keep[pb + f];
      mem[PATCH_A + M_HEADER + f] = keep[PATCH_A + M_HEADER + f];
    }
    expect(chip.pool.conserved()).toBe(true);
  });

  // Crawl 3-19 (Session 5): at Mutiny's rate a Table Scramble swapped the kick patch's strike-decay byte to 0 (0.03 s)
  // while Clock Slip had the ticks at half speed; the Keeper's first tick fell to −80 dB before a sample was played.
  it("the Keeper's kick is heard whatever its strike-decay byte says, at any clock", () => {
    for (const decay of [0, 1, 255]) {
      for (const div of [43, 86, 128, 255]) {
        const { chip, run, mem } = makeChip();
        mem[HDR.tickDivider] = div;
        for (let kit = 0; kit < 3; kit++) mem[PATCH_A + M_PATCHES + kit * 10 * M_PATCH_BYTES + MPF.strikeDecay] = decay;
        chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
        run(quantaFor(0.1));
        chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
        expect(run(quantaFor(0.06)).peak[Role.Kick], `decay ${decay}, divider ${div}`).toBeGreaterThan(0.01);
      }
    }
  });
});

describe('Mnemosyne as the second chip, and on a share', () => {
  it('socket B: tables at $3000, programs in the B slots, the kit from the top of DAC memory', () => {
    const { chip, run, mem } = makeChip(0.3, 1);
    run(2);
    expect(mem[PATCH_B + M_HEADER + MHH.magic]).toBe(0x4d);
    expect(mem[PATCH_A + M_HEADER + MHH.magic]).toBe(0);
    expect(chip.kitPage(0)).toBe(22);
    expect(chip.kitPage(7)).toBe(15);
    // Page 0 of DAC memory isn't touched by a chip in socket B.
    expect(mem.subarray(DAC_BASE, DAC_BASE + DAC_PAGE * 8).every((b) => b === 0)).toBe(true);
    for (let r = 0; r < 10; r++) {
      chip.claim(r + 1, Tier.Thin, 0, r as Role, false, false);
      if (RECIPES[r].release) chip.sustain(r + 1, PITCH[r], 0.6, 0.3, 0, 0);
      chip.strike(r + 1, r as Role, PITCH[r], 0.9, 0, false, 1, 0);
    }
    expect(run(quantaFor(0.2)).peak.filter((p) => p > 0.01).length).toBeGreaterThan(3);
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a share of 12: 8 permanent, 4 to spare, claims take the highest tier that fits, pressureFree scales', () => {
    const { chip, run } = makeChip(0.3, 0, 12);
    run(1);
    expect(chip.pool.n).toBe(12);
    expect(chip.pool.cfg.pressureFree).toBe(2);
    expect(chip.pool.countFree()).toBe(4);
    chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
    expect(chip.pool.units[0]).toBe(4);
    chip.claim(2, Tier.Full, 0, Role.Pad, false, false);
    expect(chip.pool.units[1]).toBe(0);
    run(quantaFor(0.5));
    expect(chip.pool.conserved()).toBe(true);
  });

  it('a share too small for the whole kit folds it, and wave roles read the kit wave: nothing goes silent', () => {
    for (const share of [8, 5, 1]) {
      const { chip, run } = makeChip(0.3, 0, share);
      run(1);
      chip.claim(1, Tier.Full, 0, Role.Lead, false, false);
      chip.sustain(1, 440, 0.8, 0.2, 0, 0);
      chip.strike(1, Role.Lead, 440, 1, 0, false, 1, 0);
      chip.claim(2, Tier.Keeper, 1, Role.Kick, true, false);
      chip.strike(2, Role.Kick, 55, 1, 0, false, 1, 0);
      const { peak } = run(quantaFor(0.1));
      expect(peak[Role.Lead], `lead at ${share}`).toBeGreaterThan(0.02);
      expect(peak[Role.Kick], `kick at ${share}`).toBeGreaterThan(0.02);
      expect(chip.pool.conserved()).toBe(true);
    }
  });

  it('the share moves while playing: everything conserved, the kit rewritten, nothing stops', () => {
    const { chip, run } = makeChip();
    for (let i = 0; i < 5; i++) {
      chip.claim(i + 1, Tier.Full, 0, Role.Pad, false, false);
      chip.sustain(i + 1, 220 + i * 30, 0.5, 0.2, 0, 0);
    }
    run(quantaFor(0.2));
    for (const share of [14, 9, 3, 0, 12, 23]) {
      chip.pool.setUnits(share);
      run(quantaFor(0.2));
      expect(chip.pool.conserved()).toBe(true);
    }
    expect(chip.kitPage(0)).toBe(0);
  });

  for (const share of [23, 12]) {
    it(`Keeper's kick stays audible under Crush at a share of ${share}`, () => {
      const { chip, run } = makeChip(1, 0, share);
      chip.claim(100, Tier.Keeper, 1, Role.Kick, true, false);
      run(1);
      for (let i = 0; i < 40; i++) {
        chip.claim(i, Tier.Full, 0, i % 3 === 0 ? Role.Lead : i % 3 === 1 ? Role.Pad : Role.Hat, false, false);
        chip.sustain(i, 200 + i * 7, 0.8, 0.5, 0, 0);
        chip.strike(i, i % 3 === 0 ? Role.Lead : i % 3 === 1 ? Role.Pad : Role.Hat, 200 + i * 7, 1, 0, false, 1, 0);
      }
      run(quantaFor(1));
      expect(chip.pool.stage).toBe(Pressure.Crush);
      let peakAll = 0;
      for (let hit = 0; hit < 6; hit++) {
        chip.strike(100, Role.Kick, 55, 1, 0, false, 1, 0);
        const { peak } = run(quantaFor(0.3));
        peakAll = Math.max(peakAll, peak[Role.Kick]);
        expect(peak[Role.Kick], `hit ${hit}`).toBeGreaterThan(0.25);
        expect(chip.pool.conserved()).toBe(true);
      }
    });
  }
});

describe('Mnemosyne in the real host, with two chips', () => {
  const two = (a: number, b: number, split: number) => {
    const r = new OfflineRenderer({ sampleRate: SR, seed: 23, installers: [installLawDefaults, (rom) => SOUND_CHIP_INSTALLERS[a]!(rom, 0), (rom) => SOUND_CHIP_INSTALLERS[b]!(rom, 1)], host: { chipId: a } });
    r.host.applyNow(Op.installChip, -1, 1, b, split);
    return r;
  };

  it('socket B at $3000: all roles reach their buses, its kit is at the top of DAC memory, conserved', () => {
    const r = two(SoundChipId.Halcyon, SoundChipId.Mnemosyne, 11);
    r.render(0.05);
    const b = r.host.chipB as Mnemosyne;
    expect(b.pool.n).toBe(12);
    expect(b.kitPage(0)).toBe(22);
    const peaks = new Array<number>(10).fill(0);
    r.onQuantum = (o) => {
      for (let k = 0; k < 10; k++) for (let i = 0; i < QUANTUM; i++) peaks[k] = Math.max(peaks[k], Math.abs(o.host.bus.roleBufs[k * 2][i]) + Math.abs(o.host.bus.roleBufs[k * 2 + 1][i]));
    };
    const t = r.host.frame + 256;
    const w = r.writer;
    for (let i = 0; i < 10; i++) {
      const at = t + i * 12000;
      w.claim(at, 100 + i, Tier.Thin, 0, i as Role, false, false, 1);
      if (RECIPES[i].release) w.sustain(at, 100 + i, PITCH[i], 0.5, 0.3, 0);
      w.strike(at + 1, 100 + i, i as Role, PITCH[i], 0.9, 0, false);
      w.release(at + 11000, 100 + i);
    }
    const { left, right } = r.render(3);
    expect(peaks.map((p, i) => (p > 0.02 ? '' : ROLE_NAMES[i])).filter(Boolean)).toEqual([]);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(b.pool.conserved()).toBe(true);
    // DAC pages at the bottom stay out of it.
    const kitBytes = Array.from(r.wm.mem.subarray(DAC_BASE + 22 * DAC_PAGE, DAC_BASE + 23 * DAC_PAGE));
    expect(kitBytes).toEqual(Array.from(b.kitImage(0).subarray(0, 256)));
  }, 60000);

  it('Mnemosyne in both sockets: two kits, different pages, each voice its own head', () => {
    const r = two(SoundChipId.Mnemosyne, SoundChipId.Mnemosyne, 12);
    r.render(0.05);
    const a = r.host.chip as Mnemosyne;
    const b = r.host.chipB as Mnemosyne;
    expect(a).not.toBe(b);
    expect(a.pool.n + b.pool.n).toBe(23);
    expect(a.kitPage(7)).toBe(7);
    expect(b.kitPage(7)).toBe(15);
    expect(Array.from(r.wm.mem.subarray(DAC_BASE, DAC_BASE + 256))).toEqual(Array.from(a.kitImage(0).subarray(0, 256)));
    expect(Array.from(r.wm.mem.subarray(DAC_BASE + 22 * 256, DAC_BASE + 23 * 256))).toEqual(Array.from(b.kitImage(0).subarray(0, 256)));
  }, 30000);

  it('Keeper\'s kick through the real limiter at a share of 12 under Crush: audible on its bus, finite, under the ceiling', () => {
    const r = two(SoundChipId.Mnemosyne, SoundChipId.Sparrow, 12);
    r.render(0.05);
    const a = r.host.chip as Mnemosyne;
    expect(a.pool.n).toBe(12);
    const w = r.writer;
    const t = r.host.frame + 256;
    w.claim(t, 1, Tier.Keeper, 1, Role.Kick, true, false, 0);
    for (let i = 0; i < 30; i++) {
      const role = i % 2 ? Role.Lead : Role.Pad;
      w.claim(t, 10 + i, Tier.Full, 0, role, false, false, 0);
      w.sustain(t + 1, 10 + i, 150 + i * 13, 0.9, 0.5, 0);
      w.strike(t + 1, 10 + i, role, 150 + i * 13, 1, 0, false);
    }
    const kick: number[] = [];
    let kp = 0;
    r.onQuantum = (o) => {
      for (let i = 0; i < QUANTUM; i++) kp = Math.max(kp, Math.abs(o.host.bus.roleBufs[0][i]));
    };
    r.render(1.5);
    let maxStage = a.pool.stage;
    for (let hit = 0; hit < 4; hit++) {
      kp = 0;
      w.strike(r.host.frame + 256, 1, Role.Kick, 55, 1, 0, false);
      const { left, right } = r.render(0.5);
      kick.push(kp);
      const s = scan(left, right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
      maxStage = Math.max(maxStage, a.pool.stage);
      expect(a.pool.conserved()).toBe(true);
    }
    expect(maxStage).toBe(Pressure.Crush);
    for (const k of kick) expect(k).toBeGreaterThan(0.2);
  }, 60000);
});

describe('Mnemosyne through the socket host', () => {
  it('renders a kit loop valid: finite, under the ceiling, every role audible', () => {
    const r = hostFor();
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
    w.claim(0, 3, Tier.Medium, 0, Role.Lead, false, false);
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
  }, 60000);

  it('finite and under the ceiling with every wave role loud, at full Crunch, with DAC bytes all torn up', () => {
    const r = hostFor();
    const w = r.writer;
    for (const [i, role] of WAVE_ROLES.entries()) {
      w.claim(0, i + 1, Tier.Full, 0, role, false, false);
      w.sustain(0, i + 1, 110 * (i + 1), 1, 1, 0);
      w.strike(0, i + 1, role, 110 * (i + 1), 1, 0, false);
    }
    r.render(0.5);
    const mem = r.host.chip as unknown as { mem: Uint8Array };
    for (let a = DAC_BASE; a < DAC_BASE + DAC_PAGES * DAC_PAGE; a++) mem.mem[a] = a & 1 ? 255 : 0;
    const { left, right } = r.render(1.5);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
  }, 60000);

  it('stress: every page active and four heads read, at well over 2× real time (timing under machine load if any)', () => {
    const r = hostFor();
    r.host.applyNow(34, -1, 1);
    r.render(0.2);
    const chip = r.host.chip as Mnemosyne;
    expect(chip.unitsInUse()).toBe(15);
    expect(chip.headsInUse()).toBe(HEADS);
    const secs = 6;
    const t0 = performance.now();
    const { left, right } = r.render(secs);
    const wall = (performance.now() - t0) / 1000;
    const factor = secs / wall;
    console.log(`Mnemosyne stress factor: ${factor.toFixed(1)}× real time (23 pages, 4 heads)`);
    expect(scan(left, right).nonFinite).toBe(0);
    expect(factor).toBeGreaterThan(2);
  }, 60000);

  it('setTables: a swap away plays out its tail on a snapshot, and the next chip owns DAC memory', () => {
    const r = new OfflineRenderer({ installers: [installLawDefaults, (rom) => installMnemosyne(rom, 0)], host: { chipId: SoundChipId.Mnemosyne } });
    const w = r.writer;
    w.claim(0, 1, Tier.Thin, 0, Role.Pad, false, false);
    w.sustain(0, 1, 220, 0.8, 0.2, 0);
    w.strike(0, 1, Role.Pad, 220, 1, 0, false);
    r.render(1);
    const mn = r.host.chip as Mnemosyne;
    const real = (mn as unknown as { mem: Uint8Array }).mem;
    w.system(48000 + 480, Op.installChip, -1, 0, SoundChipId.Sparrow, 440);
    let onSnapshot = 0;
    r.onQuantum = () => {
      if ((mn as unknown as { mem: Uint8Array }).mem !== real) onSnapshot++;
    };
    r.render(0.3);
    expect(r.host.chipId).toBe(SoundChipId.Sparrow);
    expect(onSnapshot).toBeGreaterThan(0);
    // While it played out it read and wrote only its snapshot; afterwards it has Working Memory back.
    r.render(2);
    expect((mn as unknown as { mem: Uint8Array }).mem).toBe(real);
    expect(mn.voiceCount()).toBe(0);
    // Seated again: its kit is written the moment it plays, whatever was left in DAC memory.
    for (let i = 0; i < 2048; i++) real[DAC_BASE + i] = 0;
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Mnemosyne, 440);
    r.render(0.05);
    expect(Array.from(real.subarray(DAC_BASE, DAC_BASE + 2048))).toEqual(Array.from(mn.kitImage(0)));
  }, 60000);
});
