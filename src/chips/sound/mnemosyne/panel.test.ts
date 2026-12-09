/**
 * Through the real path: Intent.chipEdit → SimCore → Working Memory → Governor and socket host → chip → bus → limiter.
 * Every declared parameter and patch field compared with and without the edit, on one fixed performance, plus the
 * kit selection. The comparison is numbers, not ears.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, CEILING, type HarnessResult } from '../../../../tools/crawler/harness';
import { Intent } from '../../../core/protocol';
import { Role, SoundChipId } from '../../../core/types';
import { optionByte, panelParameters, paramAddr, patchAddr } from '../../../ui/chip-controls';
import { MNEMOSYNE_DESC } from './mnemosyne';

const BARS = 8;
const T = 120_000;
const chip = SoundChipId.Mnemosyne;
const render = (edits: Array<[number, number]> = [], kit = -1, setup?: (h: Harness) => void): HarnessResult => {
  const h = new Harness({ chip, log: false, slot: 5 });
  for (const [a, b] of edits) h.core.intent(Intent.chipEdit, -1, [a, b]);
  if (kit >= 0) h.core.intent(Intent.setKit, -1, [kit]);
  if (setup) setup(h);
  return h.run(standardScript(BARS), BARS, 1);
};
const rms = (x: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
};
function diffDb(a: HarnessResult, b: HarnessResult): number {
  const n = Math.min(a.left.length, b.left.length);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = a.left[i] - b.left[i];
    const e = a.right[i] - b.right[i];
    s += d * d + e * e;
  }
  return 10 * Math.log10(s / (2 * n) + 1e-300) - 20 * Math.log10(Math.hypot(rms(a.left), rms(a.right)) / Math.SQRT2 + 1e-12);
}

describe('Mnemosyne: the panel reaches the sound (real Sim, Governor and host)', () => {
  const plain = render();

  it('the plain render is valid and deterministic', { timeout: T }, () => {
    expect(plain.exceptions).toEqual([]);
    expect(plain.nonFinite).toBe(0);
    expect(plain.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    expect(rms(plain.left)).toBeGreaterThan(0.001);
    expect(diffDb(plain, render())).toBeLessThan(-200);
  });

  for (const p of panelParameters(MNEMOSYNE_DESC)) {
    it(`parameter ${p.id}`, { timeout: T }, () => {
      const addr = paramAddr(p, 0);
      const rom = plain.core.wm.rom![addr];
      const target = p.decode === 'enum' ? optionByte(p, rom === optionByte(p, 0) ? 1 : 0) : rom > 127 ? 0 : 255;
      const r = render([[addr, target]]);
      const db = diffDb(plain, r);
      console.log(`DIFF ${p.id} ${rom}->${target} ${db.toFixed(1)} dB`);
      expect(r.exceptions).toEqual([]);
      expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      expect(db).toBeGreaterThan(-90);
    });
  }

  it('every patch field, on the role that uses it', { timeout: 4 * T }, () => {
    const role: Record<string, number> = { source: Role.Kick, page: Role.Kick, pages: Role.Kick, loop: Role.Kick, loopAt: Role.Kick, rate: Role.Kick };
    for (const f of MNEMOSYNE_DESC.patchTable!.fields) {
      const addr = patchAddr(MNEMOSYNE_DESC, f.offset, 0, 0, role[f.id] ?? Role.Bass);
      const rom = plain.core.wm.rom![addr];
      const target = f.decode === 'enum' ? (rom === 1 ? 2 : 1) : rom > 127 ? 0 : 255;
      const db = diffDb(plain, render([[addr, target]]));
      console.log(`DIFF patch ${f.id} ${db.toFixed(1)} dB`);
      expect(db, f.id).toBeGreaterThan(-90);
    }
  });

  it('each kit changes the rendered audio', { timeout: T }, () => {
    for (const k of [1, 2]) {
      const db = diffDb(plain, render([], k));
      console.log(`DIFF kit ${k} ${db.toFixed(1)} dB`);
      expect(db).toBeGreaterThan(-60);
    }
  });
});
