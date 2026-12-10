/**
 * Corruption safety (24 §Safety, rule 10): fuzzed Working Memory at every stage never produces
 * non-finite audio and never gets past the limiter. Full stack (real SimCore + Governor + Halcyon +
 * bus + limiter, tools/crawler/harness.ts), plus a raw total-garbage render on the offline host.
 *
 * Stages 4–5 (rules 9 and 10): the Fake Crash buzz sits before the limiter, ends by itself, stutters only
 * inside the sandbox, and heals everything on its reboot; the picture is dim, static and analyses clean;
 * nothing in it is ever saved.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, CEILING } from '../../tools/crawler/harness';
import { OfflineRenderer, scan } from '../audio/offline';
import { Role, ROLE_COUNT, Tier } from '../core/types';
import { HDR, STYLE_A } from './map';
import { SR, encHealMul } from '../governor/tables';
import { LeashLevel, reachRanges, CRASH_LEVEL } from './corruption';
import { SocketOp } from '../audio/ids';
import { REGIONS } from './map';
import { buildCrashImage, crashAlpha, CRASH_MAX_LEVEL, CRASH_FADE_REDUCED_S, FakeCrashLayer } from '../render/fake-crash';
import { analyseFrames, type RecordedFrame } from '../safety/flash-analyser';
import { SH, SNAP_SIZE, TS, TOUCH_STATE_SIZE } from '../core/protocol';
import { WorkingMemory } from './working-memory';
import { ROM_INSTALLERS } from '../app/rom';

function dirty(wm: { mem: Uint8Array; clean: Uint8Array | null }): number {
  let bad = 0;
  for (const r of REGIONS) if (r.heals) for (let a = r.start; a < r.end; a++) if (wm.mem[a] !== wm.clean![a]) bad++;
  return bad;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

describe('Corruption safety, full stack (Nursery, Halcyon, Feral)', () => {
  for (const st of [0, 1, 2, 3, 4, 5]) {
    it(`stage ${st}: finite, under the limiter ceiling, no exceptions`, () => {
      const h = new Harness({ leash: 1, seed: 23 + st });
      const wm = h.renderer.wm;
      // Slowest healing, so the fuzz stays in memory for the whole run.
      wm.writeLegit(STYLE_A + SR.healDiv, encHealMul(1 / 16));
      const r = lcg(st * 7919 + 1);
      if (st > 0) for (const [a, b] of reachRanges(st, LeashLevel.Feral)) for (let x = a; x < b; x++) if (r() < 0.35) wm.writeDamage(x, Math.floor(r() * 256));
      h.core.corruption.setStage(st);
      const res = h.run(standardScript(4), 4, 1);
      expect(res.exceptions).toEqual([]);
      expect(res.nonFinite).toBe(0);
      expect(res.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      if (st > 0) expect(h.core.corruption.stats.writes).toBeGreaterThan(0);
    }, 60000);
  }

  it('Stress held through a run at Alone: still safe', () => {
    const h = new Harness({ leash: 1, seed: 5 });
    h.core.corruption.setStress(true);
    const res = h.run(standardScript(4), 4, 0);
    expect(res.exceptions).toEqual([]);
    expect(res.nonFinite).toBe(0);
    expect(res.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    expect(h.core.corruption.stats.writes).toBeGreaterThan(100);
  }, 60000);
});

describe('Corruption safety, total garbage on the offline host', () => {
  for (const seed of [1, 2, 3]) {
    it(`every chip-visible byte random (seed ${seed}): finite and under the ceiling`, () => {
      const sr = 48000;
      const o = new OfflineRenderer({ seed, sampleRate: sr });
      const m = o.wm;
      const r = lcg(seed * 104729);
      for (let a = 0x2000; a < 0xd700; a++) m.writeDamage(a, Math.floor(r() * 256));
      m.writeDamage(HDR.tickDivider, Math.floor(r() * 256));
      m.writeDamage(HDR.corruptionStage, 4); // Mutiny: POKE reaches neighbours
      let id = 1;
      for (let k = 0; k < 4; k++) {
        for (let role = 0; role < ROLE_COUNT; role++) {
          const t = Math.round((k * 0.5 + role * 0.04) * sr);
          o.writer.claim(t, id, Tier.Full, 1, role as Role, role === Role.Kick, false);
          o.writer.sustain(t, id, 55 * (1 + role), 1, r(), r() * 2 - 1);
          o.writer.strike(t, id, role as Role, 40 + r() * 4000, 1, r() * 2 - 1, r() < 0.3);
          id++;
        }
      }
      const { left, right } = o.render(2.5);
      const s = scan(left, right);
      expect(s.nonFinite).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    }, 60000);
  }
});

describe('Fake Crash safety, full stack (Nursery, Halcyon, Feral, stage 5)', () => {
  it('the buzz plays, touches stutter it, it stays finite and under the ceiling, and the reboot heals', () => {
    const h = new Harness({ leash: 1, seed: 77 });
    h.core.corruption.setStage(5);
    const hooks = [];
    // Touches all through the run: some land inside the crash (Contact Ticks stutter the buzz).
    for (let b = 0; b < 48; b += 0.5) hooks.push({ beat: b, fn: (x: Harness) => x.renderer.touch(1, Math.sin(b), 0) });
    const res = h.run(standardScript(12), 12, 1, hooks);
    expect(res.exceptions).toEqual([]);
    expect(res.nonFinite).toBe(0);
    expect(res.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    const c = h.core.corruption;
    expect(c.stats.crashes).toBeGreaterThan(0);
    expect(h.renderer.host.fakeCrashCount).toBeGreaterThan(0);
    // Rule 9: after Corruption stops and the last crash reboots, everything heals; the Cartridge is clean.
    const saved = JSON.stringify(h.core.saveState());
    c.setStage(0);
    const t0 = h.core.simTime;
    h.core.runUntil(t0 + 48000 * 40);
    expect(c.crashEnd).toBe(0);
    expect(dirty(h.renderer.wm)).toBe(0);
    expect(JSON.stringify(h.core.saveState())).toBe(saved);
  }, 120000);
});

describe('Fake Crash safety, the socket host', () => {
  it('total garbage + the buzz at full level + hostile fields + a storm of touches: finite, under the ceiling, and it ends', () => {
    const sr = 48000;
    const o = new OfflineRenderer({ seed: 9, sampleRate: sr });
    const m = o.wm;
    const r = lcg(4242);
    for (let a = 0x2000; a < 0xd700; a++) m.writeDamage(a, Math.floor(r() * 256));
    m.writeDamage(HDR.corruptionStage, 5);
    let id = 1;
    for (let k = 0; k < 4; k++) {
      for (let role = 0; role < ROLE_COUNT; role++) {
        const t = Math.round((k * 0.4 + role * 0.03) * sr);
        o.writer.claim(t, id, Tier.Full, 1, role as Role, role === Role.Kick, false);
        o.writer.strike(t, id, role as Role, 40 + r() * 4000, 1, r() * 2 - 1, false);
        id++;
      }
    }
    const t0 = Math.round(0.5 * sr);
    o.writer.system(t0, SocketOp.fakeCrash, -1, sr * 1, sr * 0.04, 1);
    o.writer.system(t0 + 100, SocketOp.fakeCrash, -1, NaN, Infinity, -5); // hostile: ends it early, never breaks it
    o.writer.system(t0 + 200, SocketOp.fakeCrash, -1, 1e12, 1e9, 1e9); // hostile: clamped
    const L: Float32Array[] = [];
    const R: Float32Array[] = [];
    for (let q = 0; q < 72; q++) {
      for (let k = 0; k < 6; k++) o.touch(r() * 4 - 1, r() * 2 - 1, 0);
      const out = o.render(0.25);
      L.push(out.left);
      R.push(out.right);
    }
    expect(o.host.fakeCrashCount).toBeGreaterThanOrEqual(2);
    expect(o.host.fakeCrashActive).toBe(false); // even the 1e12-sample request was clamped and ended (16 s max)
    for (let i = 0; i < L.length; i++) {
      const s2 = scan(L[i], R[i]);
      expect(s2.nonFinite).toBe(0);
      expect(s2.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    }
  }, 60000);

  it('the sound really freezes: a loop of loopSamples, repeating until the crash ends, then the live mix again', () => {
    const sr = 48000;
    const o = new OfflineRenderer({ seed: 5, sampleRate: sr });
    o.writer.claim(0, 1, Tier.Full, 1, Role.Pad, false, false);
    o.writer.sustain(0, 1, 220, 1, 0.5, 0);
    o.writer.strike(0, 1, Role.Pad, 220, 1, 0, false);
    const loop = 960;
    const t0 = o.at(0.5);
    o.writer.system(t0, SocketOp.fakeCrash, -1, sr, loop, CRASH_LEVEL);
    const { left } = o.render(2);
    let same = 0;
    for (let i = t0 + 2000; i < t0 + sr - 2000; i++) if (Math.abs(left[i] - left[i + loop]) < 1e-6) same++;
    expect(same).toBeGreaterThan(0.99 * (sr - 4000));
    expect(o.host.fakeCrashActive).toBe(false);
  });

  it('Reseat (Op.reset) silences the buzz at once', () => {
    const sr = 48000;
    const o = new OfflineRenderer({ seed: 3, sampleRate: sr });
    o.writer.system(o.at(0.1), SocketOp.fakeCrash, -1, sr * 4, sr * 0.02, CRASH_LEVEL);
    o.render(0.3);
    expect(o.host.fakeCrashActive).toBe(true);
    o.writer.system(o.at(0.35), 30 /* Op.reset */, -1);
    o.render(0.2);
    expect(o.host.fakeCrashActive).toBe(false);
  });
});

describe('Fake Crash safety, the picture', () => {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  it('is dim and static: every channel at most CRASH_MAX_LEVEL, the same image for the same crash', () => {
    const a = buildCrashImage(wm.mem, null, 1234, 41, 23);
    const b = buildCrashImage(wm.mem, null, 1234, 41, 23);
    expect(Array.from(a)).toEqual(Array.from(b));
    let max = 0;
    let lit = 0;
    for (let i = 0; i < a.length; i += 4) {
      max = Math.max(max, a[i], a[i + 1], a[i + 2]);
      if (a[i] + a[i + 1] + a[i + 2] > 30) lit++;
      expect(a[i + 3]).toBeLessThanOrEqual(255);
    }
    expect(max).toBeLessThanOrEqual(Math.ceil(CRASH_MAX_LEVEL * 255));
    expect(lit).toBeGreaterThan(0);
    // Garbage from total-garbage memory is just as bounded.
    const g = new Uint8Array(65536).map((_, i) => (i * 97 + 13) & 255);
    const c = buildCrashImage(g, null, 99, 41, 23);
    for (let i = 0; i < c.length; i += 4) expect(Math.max(c[i], c[i + 1], c[i + 2])).toBeLessThanOrEqual(Math.ceil(CRASH_MAX_LEVEL * 255));
  });

  it('a whole crash (void → garbage → void), and a touch storm punching holes, pass the flash analyser', () => {
    const sr = 48000;
    const layer = new FakeCrashLayer();
    const snap = new Float64Array(SNAP_SIZE);
    const touch = new Float64Array(TOUCH_STATE_SIZE);
    const bw = 41 * 8;
    const bh = 23 * 8;
    const frames: RecordedFrame[] = [];
    const start = sr;
    const end = start + 2 * sr;
    for (const reduced of [false, true]) {
      frames.length = 0;
      for (let f = 0; f < 60 * 4; f++) {
        const sample = (f / 60) * sr;
        snap[SH.stagedUntil] = sample >= start && sample < end ? end : 0;
        // Fingers tapping on and off at 10 Hz in different places (the worst a player can do).
        const n = f % 6 < 3 ? 3 : 0;
        for (let i = 0; i < n; i++) {
          const ob = TS.base + i * TS.stride;
          touch[ob + TS.x] = -0.6 + 0.6 * i + 0.05 * (f % 5);
          touch[ob + TS.y] = 0.2 * Math.sin(f + i);
          touch[ob + TS.downMs] = f * (1000 / 60) - 10;
        }
        const buf = new Uint8ClampedArray(bw * bh * 4);
        for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
        if (layer.update(snap, true, sample, sr, reduced, 41, 23, wm.mem, null, { count: n, data: touch, nowMs: f * (1000 / 60) })) layer.paintRGBA(buf, bw, bh);
        frames.push({ width: bw, height: bh, data: buf });
      }
      const res = analyseFrames(frames, 60);
      expect(res.passes).toBe(true);
    }
  }, 60000);

  it('with reduced motion it fades in and out over CRASH_FADE_REDUCED_S instead of cutting', () => {
    const sr = 48000;
    expect(crashAlpha(0, 0, sr * 2, sr, false)).toBe(1);
    expect(crashAlpha(0, 0, sr * 2, sr, true)).toBe(0);
    expect(crashAlpha(CRASH_FADE_REDUCED_S * sr * 0.5, 0, sr * 2, sr, true)).toBeCloseTo(0.5, 5);
    expect(crashAlpha(sr, 0, sr * 2, sr, true)).toBe(1);
    expect(crashAlpha(sr * 2 - 1, 0, sr * 2, sr, true)).toBeLessThan(0.01);
    expect(crashAlpha(sr * 2, 0, sr * 2, sr, true)).toBe(0);
  });
});
