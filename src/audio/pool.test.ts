import { describe, it, expect } from 'vitest';
import { UnitPool, FREE } from './pool';
import { Tier, Pressure } from '../core/types';

const halcyon = () =>
  new UnitPool({ units: 23, tiers: { thin: 1, medium: 2, full: 4, keeper: 3 }, keeperUnits: 3, pressureFree: 7, permanentUnits: 0, maxVoices: 48, tickHz: 60 });

function ticks(p: UnitPool, n: number, check = true): void {
  for (let i = 0; i < n; i++) {
    p.tick();
    if (check && !p.conserved()) throw new Error('conservation broken');
  }
}

function heldSum(p: UnitPool): number {
  let s = 0;
  for (let u = 0; u < p.n; u++) if (p.owner[u] !== FREE) s++;
  return s;
}

describe('unit pool and Pressure', () => {
  it('grants the requested tier while abundant', () => {
    const p = halcyon();
    expect(p.claim(0, Tier.Full, 0, false, false)).toBe(4);
    expect(p.claim(1, Tier.Medium, 0, false, false)).toBe(2);
    expect(p.claim(2, Tier.Thin, 0, false, false)).toBe(1);
    ticks(p, 10);
    expect(p.stage).toBe(Pressure.Abundant);
    expect(p.free).toBe(16);
  });

  it('takes the highest tier that fits when short', () => {
    const p = halcyon();
    for (let v = 0; v < 5; v++) p.claim(v, Tier.Full, 0, false, false); // 20
    expect(p.claim(5, Tier.Full, 0, false, false)).toBe(2); // 3 free → Medium
    expect(p.claim(6, Tier.Full, 0, false, false)).toBe(1);
    expect(p.claim(7, Tier.Full, 0, false, false)).toBe(0); // waiting
    expect(p.conserved()).toBe(true);
  });

  it('Keeper reservation is honoured even when the pool is full, and never shared', () => {
    const p = halcyon();
    for (let v = 0; v < 23; v++) p.claim(v, Tier.Thin, 0, false, false);
    expect(p.countFree()).toBe(0);
    p.claim(30, Tier.Keeper, 1, true, false);
    expect(p.units[30]).toBe(3);
    expect(p.conserved()).toBe(true);
    ticks(p, 600);
    expect(p.units[30]).toBe(3);
    expect(p.sharing[30]).toBe(0);
  });

  it('every combination of free, waiting and tiers yields exactly one stage, and units are conserved', () => {
    let bad = 0;
    // Sweep many populations: k Full, m Medium, t Thin voices, optional keeper.
    for (let keeper = 0; keeper < 2; keeper++) {
      for (let k = 0; k <= 7; k++) {
        for (let m = 0; m <= 8; m += 2) {
          for (let t = 0; t <= 24; t += 3) {
            const p = halcyon();
            let v = 0;
            if (keeper) p.claim(v++, Tier.Keeper, 1, true, false);
            for (let i = 0; i < k; i++) p.claim(v++, Tier.Full, 0, false, false);
            for (let i = 0; i < m; i++) p.claim(v++, Tier.Medium, 0, false, false);
            for (let i = 0; i < t && v < 48; i++) p.claim(v++, Tier.Thin, 0, false, false);
            for (let i = 0; i < 60; i++) {
              p.tick();
              if (p.stage < 1 || p.stage > 4 || !p.conserved() || heldSum(p) + p.countFree() !== 23) bad++;
            }
          }
        }
      }
    }
    expect(bad).toBe(0);
  }, 30_000);

  it('thins one tier at a time when the pool runs out, then shares, then crushes', () => {
    const p = halcyon();
    for (let v = 0; v < 6; v++) p.claim(v, Tier.Full, 0, false, false);
    // 4*5 + 3 left → v5 gets Medium(2): 22 held, 1 free.
    ticks(p, 30);
    expect(p.stage).toBe(Pressure.Thin);
    // Pile on Thin claims → more voices than units → waiting (but fewer waiting than the pool).
    for (let v = 6; v < 31; v++) p.claim(v, Tier.Thin, 0, false, false);
    let sawShare = false;
    for (let i = 0; i < 400; i++) {
      p.tick();
      expect(p.conserved()).toBe(true);
      if (p.stage === Pressure.Share) sawShare = true;
    }
    expect(sawShare).toBe(true);
    for (let v = 31; v < 48; v++) p.claim(v, Tier.Thin, 0, false, false);
    let sawCrush = false;
    let suspended = 0;
    for (let i = 0; i < 400; i++) {
      p.tick();
      expect(p.conserved()).toBe(true);
      if (p.stage === Pressure.Crush) sawCrush = true;
      for (let v = 0; v < 48; v++) if (p.suspended[v]) suspended++;
    }
    expect(sawCrush).toBe(true);
    expect(suspended).toBeGreaterThan(0);
  });

  it('share rotates units round-robin so every voice gets a turn', () => {
    const p = halcyon();
    for (let v = 0; v < 30; v++) p.claim(v, Tier.Thin, 0, false, false);
    const sounded = new Uint8Array(30);
    for (let i = 0; i < 200; i++) {
      p.tick();
      for (let v = 0; v < 30; v++) if (p.units[v] > 0) sounded[v] = 1;
    }
    expect(p.stage === Pressure.Share || p.stage === Pressure.Crush).toBe(true);
    expect(Array.from(sounded).every((x) => x === 1)).toBe(true);
  });

  it('Visitors are capped at 7 units and thinned first', () => {
    const p = halcyon();
    for (let v = 0; v < 3; v++) p.claim(v, Tier.Full, 0, false, true);
    expect(p.visitorUnits()).toBeLessThanOrEqual(7);
    for (let v = 3; v < 7; v++) p.claim(v, Tier.Full, 0, false, false);
    p.loud[0] = p.loud[1] = 0.9; // loud visitors still go first
    for (let v = 3; v < 7; v++) p.loud[v] = 0.1;
    for (let v = 7; v < 12; v++) p.claim(v, Tier.Thin, 0, false, false);
    ticks(p, 3);
    // the first voices to lose a tier are visitors
    let visitorThinned = false;
    for (let v = 0; v < 3; v++) if (p.units[v] < 4) visitorThinned = true;
    expect(visitorThinned).toBe(true);
    ticks(p, 300);
    expect(p.visitorUnits()).toBeLessThanOrEqual(7);
  });

  it('recovery: the loudest thinned voice regains one tier per tick once free returns', () => {
    const p = halcyon();
    // 4 Full voices leave exactly pressureFree (7) free once recovered.
    for (let v = 0; v < 4; v++) p.claim(v, Tier.Full, 0, false, false);
    for (let v = 5; v < 12; v++) p.claim(v, Tier.Thin, 0, false, false);
    ticks(p, 120);
    const thinnedBefore = [0, 1, 2, 3].filter((v) => p.units[v] < 4).length;
    expect(thinnedBefore).toBeGreaterThan(0);
    for (let v = 5; v < 12; v++) p.release(v);
    p.loud[2] = 1;
    let prevTotal = 0;
    for (let v = 0; v < 4; v++) prevTotal += p.units[v];
    p.tick();
    let total = 0;
    for (let v = 0; v < 4; v++) total += p.units[v];
    expect(total - prevTotal).toBeLessThanOrEqual(2); // at most one tier step per tick
    ticks(p, 120);
    for (let v = 0; v < 4; v++) expect(p.units[v]).toBe(4);
    expect(p.stage).toBe(Pressure.Abundant);
  });

  it('borrowed units return on demand and conservation holds through release', () => {
    const p = halcyon();
    p.claim(0, Tier.Medium, 0, false, false);
    ticks(p, 20);
    expect(p.borrow(0, 2)).toBe(2);
    expect(p.units[0]).toBe(4);
    p.returnBorrowed(0);
    expect(p.units[0]).toBe(2);
    p.release(0);
    expect(p.countFree()).toBe(23);
    expect(p.conserved()).toBe(true);
  });

  it('fuzz: random claims, releases and borrows never break conservation', () => {
    const p = halcyon();
    let s = 99;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    let bad = 0;
    for (let i = 0; i < 20000; i++) {
      const v = Math.floor(r() * 48);
      const x = r();
      if (x < 0.3) p.claim(v, 1 + Math.floor(r() * 3), r(), r() < 0.03, r() < 0.15);
      else if (x < 0.45) p.release(v);
      else if (x < 0.5) p.borrow(v, 1 + Math.floor(r() * 3));
      else if (x < 0.55) p.returnBorrowed(v);
      else if (x < 0.6) p.retier(v, 1 + Math.floor(r() * 3));
      p.loud[v] = r();
      p.tick();
      if (!p.conserved() || heldSum(p) + p.countFree() !== 23 || p.visitorUnits() > 7) bad++;
    }
    expect(bad).toBe(0);
  });
});
