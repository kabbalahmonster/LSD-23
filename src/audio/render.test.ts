/**
 * Offline audio render tests (design/24 §"Audio render tests", §"Safety tests"): non-finite samples,
 * the −1 dBFS ceiling after the limiter, no silent role, loudness within 3 LU of −16 LUFS, golden
 * renders, limiter bypass under fuzzed Working Memory and malicious Tick Programs, Pressure, and
 * the stress-mode benchmark (≥ 2× real time with 23 units active).
 */
import { describe, it, expect, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfflineRenderer, scan, loudnessLufs, hashRender } from './offline';
import { newLoopState, scheduleLoop, pressureStep, ANCHOR_ID, RECIPE_HZ, midi } from './kit-loop';
import { Role, Tier, ROLE_NAMES, Pressure } from '../core/types';
import { Op, RH } from '../core/protocol';
import { LIMITER_CEILING } from '../safety/limiter';
import { R as REGION, HDR, PATCH_A, PROGRAM_BASE } from '../memory/map';
import type { SoundChip } from './socket';
import { Halcyon } from '../chips/sound/halcyon/halcyon';

const SR = 48000;
const here = dirname(fileURLToPath(import.meta.url));

function roleMeter(r: OfflineRenderer): Float64Array {
  const e = new Float64Array(10);
  const prev = r.onQuantum;
  r.onQuantum = (o) => {
    for (let k = 0; k < 10; k++) {
      const L = o.host.bus.roleBufs[k * 2];
      const R = o.host.bus.roleBufs[k * 2 + 1];
      for (let i = 0; i < 128; i++) e[k] += L[i] * L[i] + R[i] * R[i];
    }
    if (prev) prev(o);
  };
  return e;
}

const HELD = new Set<number>([Role.Bass, Role.Lead, Role.Pad, Role.Pluck]);
const hzFor = (r: number) => RECIPE_HZ[r] ?? (r === Role.Bass ? midi(45) : r === Role.Lead ? midi(69) : r === Role.Pad ? midi(57) : r === Role.Pluck ? midi(57) : midi(81));

describe('offline renders', () => {
  it('kit loop: valid samples, under the ceiling, every part audible, loudness near −16 LUFS', () => {
    const r = new OfflineRenderer();
    const st = newLoopState(0);
    scheduleLoop(r.writer, st, SR, r.at(24));
    const e = roleMeter(r);
    const { left, right } = r.render(24);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    for (const role of [Role.Kick, Role.Snare, Role.Hat, Role.Tom, Role.Bass, Role.Pluck, Role.Bell]) {
      expect(e[role], ROLE_NAMES[role]).toBeGreaterThan(1e-3);
    }
    // After the trim settles (first 6 s), the session sits within 3 LU of target.
    const lufs = loudnessLufs(left, right, SR, 6 * SR, 24 * SR);
    expect(Math.abs(lufs - -16)).toBeLessThanOrEqual(3);
    for (let t = 6; t < 24; t += 3) {
      const st3 = loudnessLufs(left, right, SR, t * SR, (t + 3) * SR);
      expect(Math.abs(st3 - -16), `short-term at ${t}s = ${st3.toFixed(1)}`).toBeLessThanOrEqual(3);
    }
  });

  it('no role is silent, at any tier, in stereo or summed to mono', () => {
    for (const tier of [Tier.Full, Tier.Medium, Tier.Thin]) {
      for (let role = 0; role < 10; role++) {
        const r = new OfflineRenderer();
        r.writer.claim(0, 1, tier, 1, role as Role, false, false);
        if (HELD.has(role)) r.writer.sustain(0, 1, hzFor(role), 0.05, 0.3, 0.8, 0);
        r.writer.strike(0, 1, role as Role, hzFor(role), 0.9, 0.8, false);
        const { left, right } = r.render(0.5);
        let st = 0;
        let mono = 0;
        for (let i = 0; i < left.length; i++) {
          st += left[i] * left[i] + right[i] * right[i];
          const m = (left[i] + right[i]) * 0.5;
          mono += 2 * m * m;
        }
        const name = `${ROLE_NAMES[role]} @ tier ${tier}`;
        expect(st, name).toBeGreaterThan(1e-2);
        expect(mono / st, `${name} mono`).toBeGreaterThan(0.4);
      }
    }
  });

  it('a strike lands on its exact sample (plus the limiter lookahead)', () => {
    const r = new OfflineRenderer();
    const at = 10_000 + 37;
    r.writer.claim(0, 5, Tier.Full, 1, Role.Kick, false, false);
    r.writer.strike(at, 5, Role.Kick, 55, 1, 0, false);
    const { left } = r.render(0.5);
    let first = -1;
    for (let i = 0; i < left.length; i++) {
      if (Math.abs(left[i]) > 1e-4) {
        first = i;
        break;
      }
    }
    expect(first - at).toBeGreaterThanOrEqual(r.host.limiter.lookahead - 2);
    expect(first - at).toBeLessThanOrEqual(r.host.limiter.lookahead + 48);
  });

  it('a Contact Tick sounds within the next quantum, with no units and no Governor', () => {
    const r = new OfflineRenderer();
    r.render(0.05);
    const before = r.frame;
    r.touch(1, 0, 0);
    const { left } = r.render(0.02);
    let first = -1;
    for (let i = 0; i < left.length; i++) if (Math.abs(left[i]) > 1e-3 && first < 0) first = i;
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(128 + r.host.limiter.lookahead);
    expect(r.host.report[RH.free]).toBe(23);
    void before;
  });

  it('golden renders: changes to the chip output are flagged', () => {
    const r = new OfflineRenderer();
    const st = newLoopState(0);
    scheduleLoop(r.writer, st, SR, r.at(4));
    const { left, right } = r.render(4);
    const h = hashRender(left, right);
    const file = join(here, 'golden-renders.json');
    const golden: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    if (!golden['kit-loop-4s'] || process.env.UPDATE_GOLDEN === '1') {
      golden['kit-loop-4s'] = h;
      writeFileSync(file, JSON.stringify(golden, null, 2) + '\n');
    }
    expect(h, 'Halcyon output changed: if deliberate, rerun with UPDATE_GOLDEN=1').toBe(golden['kit-loop-4s']);
  });

  it('echo: a spare operator repeats the note at −12 dB', () => {
    const r = new OfflineRenderer();
    r.writer.claim(0, 9, Tier.Medium, 1, Role.Bell, false, false);
    r.writer.strike(0, 9, Role.Bell, 880, 1, 0, false);
    r.writer.strike(r.at(0.2), 9, Role.Bell, 880, 1, 0, true);
    let echoes = 0;
    r.onQuantum = (o) => (echoes = Math.max(echoes, o.host.report[RH.echoCount]));
    r.render(0.5);
    expect(echoes).toBe(1);
  });

  it('Wake Chord sounds in the chip voice and returns its units', () => {
    const r = new OfflineRenderer();
    r.writer.system(0, Op.setTempoInfo, -1, 124, 4);
    r.writer.system(0, Op.wake, -1, 220, 1, 0.7);
    const { left } = r.render(1);
    let e = 0;
    for (const v of left) e += v * v;
    expect(e).toBeGreaterThan(1);
    expect(r.host.report[RH.free]).toBeLessThan(23);
    r.render(6);
    expect(r.host.report[RH.free]).toBe(23);
  });
});

describe('Pressure in renders', () => {
  it('a crowded world reaches Crush, stays valid, conserves units, and keeps the Keeper kick', () => {
    const r = new OfflineRenderer();
    const st = newLoopState(0);
    const sf = (SR * 60) / 124 / 4;
    scheduleLoop(r.writer, st, SR, r.at(10), { parts: { bell: false, tom: false } });
    let id = 50_000;
    for (let k = 0; k < 8; k++) id += pressureStep(r.writer, Math.round(k * 4 * sf), k, id).length;
    // Pile on a swarm of one-shots too.
    for (let i = 0; i < 400; i++) {
      const t = Math.round(r.at(2) + i * 0.02 * SR);
      r.writer.claim(t, 90_000 + i, Tier.Thin, 0, Role.Bell, false, false);
      r.writer.strike(t, 90_000 + i, Role.Bell, midi(76 + (i % 7)), 0.4, 0, false);
    }
    let maxStage = 0;
    let kickWhileCrushed = 0;
    let bad = 0;
    const kickE = { v: 0 };
    r.onQuantum = (o) => {
      const rep = o.host.report;
      maxStage = Math.max(maxStage, rep[RH.pressure]);
      const L = o.host.bus.roleBufs[Role.Kick * 2];
      let e = 0;
      for (let i = 0; i < 128; i++) e += L[i] * L[i];
      kickE.v += e;
      if (rep[RH.pressure] === Pressure.Crush) kickWhileCrushed += e;
      if ((o.host.quanta & 7) === 0 && !(o.host.chip as Halcyon).pool.conserved()) bad++;
    };
    const { left, right } = r.render(10);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(bad).toBe(0);
    expect(maxStage).toBe(Pressure.Crush);
    expect(kickWhileCrushed).toBeGreaterThan(0.5);
    void ANCHOR_ID;
  }, 30_000);
});

describe('safety: limiter bypass', () => {
  it('fuzzed Working Memory and malicious Tick Programs never get past the limiter', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const r = new OfflineRenderer({ seed });
      let s = seed * 7919;
      const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16) & 255;
      const mem = r.wm.mem;
      // Corrupt the header (incl. the tick divider: Clock Slip to near audio rate), patches, programs.
      for (let a = REGION.header.start; a < REGION.header.end; a++) if (a >= 0x10) mem[a] = rnd();
      mem[HDR.tickDivider] = 255;
      for (let a = PATCH_A; a < PATCH_A + 0x1000; a++) mem[a] = rnd();
      for (let a = PROGRAM_BASE; a < PROGRAM_BASE + 32 * 256; a++) mem[a] = rnd();
      // Malicious programs: max level, endless loops, POKE storms.
      for (let slot = 0; slot < 10; slot++) {
        const b = PROGRAM_BASE + slot * 256;
        const prog = [3, 255, 6, 255, 7, 255, 1, 127, 2, 127, 4, 127, 0xd, 0, 0xb, 255, 9, 0xf8];
        if (seed % 2 === 0) for (let i = 0; i < prog.length; i++) mem[b + 2 + i] = prog[i];
      }
      const st = newLoopState(0);
      scheduleLoop(r.writer, st, SR, r.at(4));
      for (let k = 0; k < 4; k++) pressureStep(r.writer, r.at(k * 0.5), k, 70_000 + k * 100);
      r.writer.system(r.at(1), Op.setCrunch, -1, 1);
      r.writer.system(r.at(2), Op.stress, -1, 1);
      const { left, right } = r.render(4);
      const sc = scan(left, right);
      expect(sc.nonFinite, `seed ${seed}`).toBe(0);
      expect(sc.peak, `seed ${seed}`).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
      expect((r.host.chip as Halcyon).pool.conserved()).toBe(true);
    }
  });

  it('a chip that emits non-finite samples is silenced and reset', () => {
    class Broken extends Halcyon {
      override outputStage(l: Float32Array, rr: Float32Array, s: number, e: number): void {
        for (let i = s; i < e; i++) {
          l[i] = NaN;
          rr[i] = Infinity;
        }
      }
    }
    const r = new OfflineRenderer({ host: { factories: { 0: (): SoundChip => new Broken() } } });
    r.writer.claim(0, 1, Tier.Full, 1, Role.Bass, false, false);
    r.writer.strike(0, 1, Role.Bass, 110, 1, 0, false);
    const { left, right } = r.render(0.2);
    const sc = scan(left, right);
    expect(sc.nonFinite).toBe(0);
    expect(sc.peak).toBe(0);
    expect(r.host.guardResets).toBeGreaterThan(0);
  });
});

describe('benchmark', () => {
  it('stress mode: 23 units active renders at ≥ 2× real time', () => {
    const r = new OfflineRenderer();
    r.writer.system(0, Op.stress, -1, 1);
    r.render(0.2);
    expect(r.host.report[RH.free]).toBe(0);
    const secs = 8;
    const t0 = performance.now();
    r.render(secs);
    const ms = performance.now() - t0;
    const factor = (secs * 1000) / ms;
    console.log(`[bench] stress mode, 23 units: ${factor.toFixed(1)}× real time (${ms.toFixed(0)} ms for ${secs} s)`);
    expect(r.host.report[RH.free]).toBe(0);
    expect(factor).toBeGreaterThanOrEqual(2);
  });
});
