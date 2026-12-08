import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Limiter, LIMITER_CEILING } from './limiter';

const SR = 48000;

describe('limiter', () => {
  it('never lets a sample above −1 dBFS through, for any input', () => {
    const lim = new Limiter(SR);
    const l = new Float32Array(128);
    const r = new Float32Array(128);
    let s = 1;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
    let maxOut = 0;
    for (let q = 0; q < 4000; q++) {
      const scale = q % 7 === 0 ? 1000 : q % 3 === 0 ? 4 : 0.5;
      for (let i = 0; i < 128; i++) {
        l[i] = rnd() * scale;
        r[i] = (i & 1 ? 1 : -1) * scale;
      }
      lim.process(l, r, 0, 128);
      for (let i = 0; i < 128; i++) maxOut = Math.max(maxOut, Math.abs(l[i]), Math.abs(r[i]));
    }
    expect(maxOut).toBeLessThanOrEqual(LIMITER_CEILING + 1e-7);
  });

  it('lookahead means a sudden peak is reduced smoothly, not hard-clipped', () => {
    const lim = new Limiter(SR);
    const l = new Float32Array(128);
    const r = new Float32Array(128);
    const out: number[] = [];
    for (let q = 0; q < 20; q++) {
      for (let i = 0; i < 128; i++) {
        const n = q * 128 + i;
        const x = Math.sin(n * 0.05) * (n > 1000 ? 3 : 0.3);
        l[i] = x;
        r[i] = x;
      }
      lim.process(l, r, 0, 128);
      for (let i = 0; i < 128; i++) out.push(l[i]);
    }
    // Clean below the ceiling: quiet part passes (delayed) unchanged.
    expect(Math.abs(out[600] - Math.sin((600 - lim.lookahead) * 0.05) * 0.3)).toBeLessThan(1e-5);
    // Loud part is limited close to the ceiling, not crushed far below it.
    const loudPeak = Math.max(...out.slice(1600).map(Math.abs));
    expect(loudPeak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-7);
    expect(loudPeak).toBeGreaterThan(LIMITER_CEILING * 0.8);
    expect(lim.gainReductionDb).toBeGreaterThan(6);
  });

  it('replaces non-finite input with silence and asks for a reset when it persists', () => {
    const lim = new Limiter(SR);
    const l = new Float32Array(128).fill(NaN);
    const r = new Float32Array(128).fill(Infinity);
    for (let q = 0; q < 8; q++) {
      l.fill(NaN);
      r.fill(-Infinity);
      lim.process(l, r, 0, 128);
      for (let i = 0; i < 128; i++) {
        expect(Number.isFinite(l[i])).toBe(true);
        expect(Number.isFinite(r[i])).toBe(true);
      }
    }
    expect(lim.resetRequested).toBe(true);
    expect(lim.nonFinite).toBeGreaterThan(0);
  });
});

describe('safety isolation', () => {
  it('src/safety imports nothing from chips or memory modules', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|js|svelte)$/.test(f)) files.push(p);
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    const importRe = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(importRe)) {
        const spec = m[1] ?? m[2] ?? m[3] ?? '';
        if (/(^|\/)(chips|memory)(\/|$)/.test(spec)) offenders.push(`${f}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
