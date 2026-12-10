/**
 * Working Memory (24 §Unit tests): "Every field decodes to a safe value for all 256 byte values".
 *
 * tests/unit/core.test.ts checks law bytes are finite and src/governor/tables.test.ts sweeps the Governor
 * and Style tables; the chips sweep their own halves. This file pins the shared decoders to their
 * declared ranges (not just finite), and the header and law/macro bytes every thread reads, one byte at a
 * time with every other byte also at random, so a field can't lean on its neighbours being sane.
 */
import { describe, it, expect } from 'vitest';
import { decRange, decExp, decEnum, decSigned, decUnit, decodeTickDivider } from '../../src/memory/decode';
import { L, readLaws, readMacros, newLaws, newMacros } from '../../src/memory/tables';

const ALL = Array.from({ length: 256 }, (_, i) => i);

describe('shared decoders: every byte to a legal value (rule 8)', () => {
  it('decRange, decExp, decUnit, decEnum and decSigned stay inside their ranges, for every byte and out-of-range integers', () => {
    const inputs = [...ALL, -1, 256, 1e6, -1e6, 0x7fffffff];
    for (const b of inputs) {
      const r = decRange(b, -3, 7);
      expect(r).toBeGreaterThanOrEqual(-3);
      expect(r).toBeLessThanOrEqual(7);
      const e = decExp(b, 20, 20000);
      expect(e).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(e).toBeLessThanOrEqual(20000 + 1e-6);
      const u = decUnit(b);
      expect(u >= 0 && u <= 1).toBe(true);
      for (const n of [1, 3, 5, 9, 23]) {
        const k = decEnum(b, n);
        expect(Number.isInteger(k) && k >= 0 && k < n).toBe(true);
      }
      expect(decEnum(b, 0)).toBe(0);
      const s = decSigned(b);
      expect(Number.isInteger(s) && s >= -128 && s <= 127).toBe(true);
      const t = decodeTickDivider(b);
      expect(t).toBeGreaterThan(0.12);
      expect(t).toBeLessThan(8);
    }
  });
});

describe('laws and macros: every byte of every field, with garbage around it', () => {
  it('each law and macro decodes inside its declared range for all 256 values', () => {
    let s = 23;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16) & 255;
    const mem = new Uint8Array(0x10000);
    const laws = newLaws();
    const mac = newMacros();
    const fields = Object.values(L);
    let checks = 0;
    for (const addr of fields) {
      for (const v of ALL) {
        for (let a = 0x1000; a < 0x1020; a++) mem[a] = rnd();
        mem[addr] = v;
        readLaws(mem, laws);
        readMacros(mem, mac);
        expect([0, 1, 2, 3, 4]).toContain(laws.gravity);
        expect(laws.gravityStrength >= 0 && laws.gravityStrength <= 2).toBe(true);
        expect([0, 1, 2]).toContain(laws.edges);
        expect(Number.isInteger(laws.reflections) && laws.reflections >= 0 && laws.reflections <= 8).toBe(true);
        expect(laws.viscosity >= 0 && laws.viscosity <= 1).toBe(true);
        expect(laws.elasticity >= 0 && laws.elasticity <= 1).toBe(true);
        expect([0.5, 1, 2]).toContain(laws.timeMul);
        expect(typeof laws.interference).toBe('boolean');
        expect(laws.massG >= 0 && laws.massG <= 10).toBe(true);
        expect(laws.lightTrim >= 0.5 && laws.lightTrim < 2).toBe(true);
        expect(laws.windStrength >= 0 && laws.windStrength <= 0.4).toBe(true);
        expect(laws.windAngle >= 0 && laws.windAngle <= Math.PI * 2).toBe(true);
        expect(laws.restitutionFloor >= 0 && laws.restitutionFloor <= 0.5).toBe(true);
        for (const k of Object.keys(mac) as (keyof typeof mac)[]) expect(mac[k] >= 0 && mac[k] <= 1, `${k} at byte ${v}`).toBe(true);
        checks++;
      }
    }
    expect(checks).toBe(fields.length * 256);
  });
});
