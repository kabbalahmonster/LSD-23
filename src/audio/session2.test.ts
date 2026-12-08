/** Session 2: host request ordering, Keeper semantics in the pool, Int16 WAV parts. */
import { describe, it, expect } from 'vitest';
import { OfflineRenderer } from './offline';
import { RingRequestWriter } from '../core/writers';
import { Op } from '../core/protocol';
import { Role, Tier, Pressure } from '../core/types';
import { UnitPool } from './pool';
import { encodeWav, wavPartsFromInt16 } from './wav';

describe('socket host: requests apply at their own sample, whatever order they were written in', () => {
  it('a future Strike does not hold back an earlier request written after it', () => {
    const r = new OfflineRenderer();
    const w = new RingRequestWriter(r.channels.notes); // write order, like the live Sim
    w.claim(0, 1, Tier.Medium, 0.5, Role.Bell, false, false);
    w.strike(24000, 1, Role.Bell, 880, 1, 0, false); // 0.5 s ahead
    w.claim(0, 2, Tier.Medium, 0.5, Role.Bell, false, false);
    w.strike(256, 2, Role.Bell, 660, 1, 0, false); // written later, due first
    const { left } = r.render(0.25);
    let first = -1;
    for (let i = 0; i < left.length; i++) if (Math.abs(left[i]) > 1e-4) { first = i; break; }
    expect(first).toBeGreaterThanOrEqual(256);
    expect(first).toBeLessThan(256 + 512);
    expect(r.host.pending).toBe(1); // the 0.5 s strike still waits
  });
  it('fadeAll with a negative time cancels a full-stop fade', () => {
    const r = new OfflineRenderer();
    r.host.applyNow(Op.fadeAll, -1, 2);
    r.render(0.05);
    r.host.applyNow(Op.fadeAll, -1, -1);
    r.writer.claim(r.frame, 1, Tier.Medium, 0.5, Role.Bell, false, false);
    r.writer.strike(r.frame, 1, Role.Bell, 880, 1, 0, false);
    const { left } = r.render(0.2);
    let pk = 0;
    for (const v of left) pk = Math.max(pk, Math.abs(v));
    expect(pk).toBeGreaterThan(0.05);
  });
  it('the Claim patch field reaches the chip (Inspector timbre)', () => {
    const r = new OfflineRenderer();
    const hz = (slot: number) => {
      const o = new OfflineRenderer();
      o.writer.claim(0, 1, Tier.Full, 0.5, Role.Pluck, false, false);
      if (slot >= 0) o.writer.system(0, Op.claim, 1, Tier.Full, 0.5, Role.Pluck, 0, 0, slot + 1);
      o.writer.strike(10, 1, Role.Pluck, 330, 1, 0, false);
      return o.render(0.3).left;
    };
    const a = hz(-1);
    const b = hz(1); // GLASS
    let d = 0;
    for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    expect(d).toBeGreaterThan(0.01);
    void r;
  });
});

const cfg = () => ({ units: 23, tiers: { thin: 1, medium: 2, full: 4, keeper: 3 }, keeperUnits: 3, pressureFree: 7, permanentUnits: 0, maxVoices: 64, tickHz: 60 });
function crowd(p: UnitPool, from: number, n: number): void {
  for (let v = from; v < from + n; v++) p.claim(v, Tier.Full, 0.5, false, false);
}
function tickUntil(p: UnitPool, stage: number, max = 600): boolean {
  for (let i = 0; i < max; i++) {
    p.tick();
    expect(p.conserved()).toBe(true);
    if (p.stage === stage) return true;
  }
  return false;
}

describe('Keeper semantics (pool ↔ Governor): priority 1 full, < 1 half', () => {
  it('a full Keeper keeps all its units through Crush', () => {
    const p = new UnitPool(cfg());
    p.claim(0, Tier.Keeper, 1, true, false);
    crowd(p, 1, 55);
    expect(tickUntil(p, Pressure.Crush)).toBe(true);
    for (let i = 0; i < 120; i++) p.tick();
    expect(p.units[0]).toBe(3);
  });
  it('a half Keeper (Drift) yields to Crush down to Thin, never to nothing, and takes its share back after', () => {
    const p = new UnitPool(cfg());
    p.claim(0, Tier.Keeper, 0.5, true, false);
    crowd(p, 1, 55);
    expect(tickUntil(p, Pressure.Crush)).toBe(true);
    p.tick();
    expect(p.units[0]).toBe(1);
    for (let i = 0; i < 240; i++) {
      p.tick();
      expect(p.units[0]).toBeGreaterThanOrEqual(1);
      expect(p.suspended[0]).toBe(0);
    }
    for (let v = 1; v <= 55; v++) p.release(v);
    for (let i = 0; i < 120; i++) p.tick();
    expect(p.units[0]).toBe(3);
  });
  it('turning a Keeper into an ordinary voice (Feral) returns its reservation down to the tier', () => {
    const p = new UnitPool(cfg());
    p.claim(0, Tier.Keeper, 1, true, false);
    expect(p.units[0]).toBe(3);
    p.setKeeper(0, false, Tier.Thin, 0.5);
    expect(p.keeper[0]).toBe(0);
    expect(p.units[0]).toBe(1);
    p.setKeeper(0, true, Tier.Keeper, 0.5);
    expect(p.units[0]).toBe(3);
    expect(p.conserved()).toBe(true);
  });
});

describe('recording', () => {
  it('Int16 WAV parts equal the Float encoder byte for byte (no Float copy needed)', () => {
    const n = 1000;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      l[i] = Math.sin(i / 7) * 0.8;
      r[i] = Math.cos(i / 5) * 0.6;
    }
    const chunks: Int16Array[] = [];
    for (let s = 0; s < n; s += 300) {
      const m = Math.min(300, n - s);
      const c = new Int16Array(m * 2);
      for (let i = 0; i < m; i++) {
        c[i * 2] = Math.round(l[s + i] * 32767);
        c[i * 2 + 1] = Math.round(r[s + i] * 32767);
      }
      chunks.push(c);
    }
    const parts = wavPartsFromInt16(chunks, n, 48000);
    const total = parts.reduce((a, p) => a + p.length, 0);
    const joined = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      joined.set(p, o);
      o += p.length;
    }
    expect(joined).toEqual(encodeWav(l, r, 48000));
    // 23 minutes at 48 kHz: Int16 is the floor (~265 MB) and the host folds it into Blobs every 8 MB.
    expect((23 * 60 * 48000 * 4) / 1e6).toBeLessThan(300);
  });
});
