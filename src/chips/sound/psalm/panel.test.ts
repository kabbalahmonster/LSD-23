/**
 * Psalm's Chip panel, end to end: Intent.chipEdit → real SimCore → Working Memory → real Governor and socket host →
 * chip → bus → limiter, offline. Every declared parameter and patch field is compared with and without the edit, on one
 * fixed performance. The comparison is numbers, not ears.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, CEILING, type HarnessResult } from '../../../../tools/crawler/harness';
import { Intent } from '../../../core/protocol';
import { Role, SoundChipId } from '../../../core/types';
import { optionByte, panelParameters, paramAddr, patchAddr } from '../../../ui/chip-controls';
import { PSALM_DESC } from './psalm';
import { PPF } from './layout';
import '../../../app/chips';

const BARS = 8;
const T = 60_000;
const chip = SoundChipId.Psalm;

function render(edits: Array<[number, number]> = []): HarnessResult {
  const h = new Harness({ chip, log: false, slot: 5 });
  for (const [a, b] of edits) h.core.intent(Intent.chipEdit, -1, [a, b]);
  return h.run(standardScript(BARS), BARS, 1);
}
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

describe('Psalm: declared parameters reach the sound through the real path', () => {
  const plain = render();

  it('the plain render is valid and deterministic, so a difference means the edit', { timeout: T }, () => {
    expect(plain.exceptions).toEqual([]);
    expect(rms(plain.left)).toBeGreaterThan(0.001);
    expect(diffDb(plain, render())).toBeLessThan(-200);
  });

  for (const p of panelParameters(PSALM_DESC)) {
    it(`parameter ${p.id}`, { timeout: T }, () => {
      const addr = paramAddr(p, 0);
      const rom = plain.core.wm.rom![addr];
      const target = p.decode === 'enum' ? optionByte(p, rom === optionByte(p, 0) ? 1 : 0) : rom > 127 ? 0 : 255;
      // Mutter speed only shows on a voice that's muttering, so both sides of this one are in the Tongues-style pad.
      const also: Array<[number, number]> = p.id === 'speak' ? [[patchAddr(PSALM_DESC, PPF.mutter, 0, 0, Role.Pad), 2]] : [];
      const base = also.length ? render(also) : plain;
      const r = render([...also, [addr, target]]);
      const db = diffDb(base, r);
      console.log(`DIFF ${p.id} ${rom}->${target} ${db.toFixed(1)} dB`);
      expect(r.exceptions).toEqual([]);
      expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      expect(db).toBeGreaterThan(-60);
    });
  }

  // A patch field, on the roles the performance is sure to play.
  for (const f of PSALM_DESC.patchTable!.fields) {
    const role = f.id === 'vib' || f.id === 'sing' || f.id === 'mutter' || f.id === 'breath' ? Role.Pad : f.id === 'strike' ? Role.Kick : Role.Kick;
    it(`patch field ${f.id}`, { timeout: T }, () => {
      const addr = patchAddr(PSALM_DESC, f.offset, 0, 0, role);
      const rom = plain.core.wm.rom![addr];
      const target = f.id === 'mutter' ? 2 : f.decode === 'enum' ? (rom === 3 ? 4 : 3) : rom > 127 ? 0 : 255;
      const r = render([[addr, target]]);
      const db = diffDb(plain, r);
      console.log(`DIFF patch ${f.id} ${rom}->${target} ${db.toFixed(1)} dB`);
      expect(r.exceptions).toEqual([]);
      expect(db).toBeGreaterThan(-60);
    });
  }
});
