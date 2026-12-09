/**
 * Chip panel controls, end to end: Intent.chipEdit → real SimCore → Working Memory → real Governor and
 * socket host → chip → bus → limiter, offline. Every declared parameter on both chips is compared with
 * and without the edit, on one fixed performance. The comparison is numbers, not ears.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, CEILING, type HarnessResult } from './harness';
import { Intent } from '../../src/core/protocol';
import { SoundChipId } from '../../src/core/types';
import { SOUND_CHIP_DESCS } from '../../src/chips/sound';
import { optionByte, panelParameters, paramAddr, patchAddr, macroRows, operandStep } from '../../src/ui/chip-controls';
import { PATCH_A, PATCH_HALF, PROGRAM_BASE } from '../../src/memory/map';
import { soundChipRanges } from '../../src/chips/sound';
import { decodeShareFragment, encodeShareFragment, parseCartridge, serializeCartridge, validateCartridge } from '../../src/storage/cartridge';
import { Governor } from '../../src/governor/governor';
import { SimCore } from '../../src/world/sim-core';
import { WorkingMemory } from '../../src/memory/working-memory';
import { ROM_INSTALLERS } from '../../src/app/rom';
import '../../src/app/chips';

const BARS = 8;
const T = 60_000;
const CHIPS = [SoundChipId.Halcyon, SoundChipId.Sparrow];

function render(chip: number, edits: Array<[number, number]> = []): HarnessResult {
  const h = new Harness({ chip, log: false, slot: 5 });
  for (const [a, b] of edits) h.core.intent(Intent.chipEdit, -1, [a, b]);
  return h.run(standardScript(BARS), BARS, 1);
}

const rms = (x: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
};
/** Level of (edited − plain) relative to plain, in dB. −Infinity means identical. */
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

describe.each(CHIPS)('chip %i: declared parameters reach the sound', (chip) => {
  const desc = SOUND_CHIP_DESCS[chip]!;
  const plain = render(chip);

  it('the plain render is valid and deterministic, so a difference means the edit', { timeout: T }, () => {
    expect(plain.exceptions).toEqual([]);
    expect(rms(plain.left)).toBeGreaterThan(0.001);
    expect(diffDb(plain, render(chip))).toBeLessThan(-200);
  });

  for (const p of panelParameters(desc)) {
    it(`${p.id}`, { timeout: T }, () => {
      const addr = paramAddr(p, 0);
      const rom = plain.core.wm.rom![addr];
      const target = p.decode === 'enum' ? optionByte(p, rom === optionByte(p, 0) ? 1 : 0) : rom > 127 ? 0 : 255;
      const r = render(chip, [[addr, target]]);
      const db = diffDb(plain, r);
      console.log(`DIFF chip=${chip} ${p.id} ${rom}->${target} ${db.toFixed(1)} dB`);
      expect(r.exceptions).toEqual([]);
      expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      expect(db).toBeGreaterThan(-90);
    });
  }

  it('a patch field and a tick macro operand reach the sound', { timeout: T }, () => {
    const f = desc.patchTable!.fields[0];
    const addr = patchAddr(desc, f.offset, 0, 0, 0);
    const rom = plain.core.wm.rom![addr];
    const a = render(chip, [[addr, rom === 1 ? 2 : 1]]);
    const patchDb = diffDb(plain, a);
    console.log(`DIFF chip=${chip} patch ${f.id} ${patchDb.toFixed(1)} dB`);
    expect(patchDb).toBeGreaterThan(-90);
    const rows = macroRows({}, chip, 0, 0).filter((r) => r.op === 1 || r.op === 2 || r.op === 3);
    expect(rows.length).toBeGreaterThan(0);
    const b = render(chip, [[rows[0].addr + 1, operandStep(rows[0], rows[0].operand > 127 ? 1 : -1)]]);
    const macroDb = diffDb(plain, b);
    console.log(`DIFF chip=${chip} macro ${macroDb.toFixed(1)} dB`);
    expect(macroDb).toBeGreaterThan(-90);
  });

  it('the edit is what a Cartridge carries: share link and file bring back the same render', { timeout: T }, async () => {
    const p = panelParameters(desc).find((q) => q.decode !== 'enum')!;
    const addr = paramAddr(p, 0);
    const byte = plain.core.wm.rom![addr] > 127 ? 3 : 250;
    const edited = render(chip, [[addr, byte]]);
    const saved = validateCartridge({ format: 1, ...edited.core.saveState(), chips: { sound: [{ id: chip }], video: { id: 0 } }, label: {} });
    expect(saved.patchEdits).toEqual([[addr, byte]]);
    const viaLink = await decodeShareFragment((await encodeShareFragment(saved))!);
    const viaFile = parseCartridge(serializeCartridge(saved));
    expect(viaLink.patchEdits).toEqual([[addr, byte]]);
    expect(viaFile.patchEdits).toEqual([[addr, byte]]);
    // A fresh machine, restored the way the worker does it, before the first touch.
    const h = new Harness({ chip, log: false, slot: 5 });
    h.core.chipEdits.restore(viaLink.patchEdits, [h.gov.soundChips.soundA, -1]);
    expect(h.renderer.wm.mem[addr]).toBe(byte);
    expect(diffDb(edited, h.run(standardScript(BARS), BARS, 1))).toBeLessThan(-200);
  });

  it('safety: every table byte at 0, at 255, or random stays finite and under the ceiling', { timeout: 3 * T }, () => {
    const fills: Array<(i: number) => number> = [() => 0, () => 255, (i) => (Math.imul(i + 1, 2654435761) >>> 24) & 255];
    for (const fill of fills) {
      const h = new Harness({ chip, log: false, slot: 5 });
      let i = 0;
      for (const [a, b] of soundChipRanges(0)) for (let addr = a; addr < b; addr++) h.renderer.wm.writeLegit(addr, fill(i++));
      const r = h.run(standardScript(4), 4, 1);
      expect(r.exceptions).toEqual([]);
      expect(r.nonFinite).toBe(0);
      expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
    }
  });
});

describe('the whole way through a chip swap and a real restoreState', () => {
  const core = () => {
    let gov!: Governor;
    const c = new SimCore({ sampleRate: 48000, wm: WorkingMemory.create(ROM_INSTALLERS, false), governor: (g) => (gov = new Governor(g)), firstVisit: false });
    return { c, gov };
  };
  const addr = PATCH_A + 5;

  it('a swap away and back brings the edit back; the other chip never sees it', () => {
    const { c, gov } = core();
    const a = gov.soundChips.soundA;
    const b = a === SoundChipId.Halcyon ? SoundChipId.Sparrow : SoundChipId.Halcyon;
    const wm = c.wm;
    const rom = wm.rom![addr];
    const byte = rom ^ 0x55;
    c.intent(Intent.chipEdit, -1, [addr, byte]);
    c.step();
    expect(wm.mem[addr]).toBe(byte);
    expect(wm.clean![addr]).toBe(byte);
    const seat = (id: number) => {
      gov.restoreChips([{ id, pinned: false }], { id: 0, pinned: false }, 16, c.simTime);
      c.step();
    };
    seat(b);
    expect(wm.mem[addr]).toBe(wm.rom![addr]);
    expect(c.saveState().patchEdits).toEqual([]);
    seat(a);
    expect(wm.mem[addr]).toBe(byte);
    expect(c.saveState().patchEdits).toEqual([[addr, byte]]);
  });

  it('restoreState applies edits to the chip the Cartridge names, and they survive damage and a Reseat', () => {
    const { c, gov } = core();
    const id = SoundChipId.Sparrow;
    c.restoreState({ ...c.saveState(), chips: { sound: [{ id, revision: 1, pinned: false }], video: { id: 0, revision: 1, pinned: false }, split: 16 }, patchEdits: [[addr, 77], [PROGRAM_BASE + 3, 9]] });
    expect(gov.soundChips.soundA).toBe(id);
    const wm = c.wm;
    expect(wm.mem[addr]).toBe(77);
    expect(wm.mem[PROGRAM_BASE + 3]).toBe(9);
    wm.writeDamage(addr, 200);
    expect(c.saveState().patchEdits).toEqual([[PROGRAM_BASE + 3, 9], [addr, 77]].sort((x, y) => x[0] - y[0]));
    wm.reseat();
    expect(wm.mem[addr]).toBe(77);
    expect(PATCH_HALF).toBe(0x1000);
  });

  it('over the real Sim-to-host path: from the swap sample on, the seated chip plays the edited byte', { timeout: T }, () => {
    const h = new Harness({ chip: SoundChipId.Halcyon, log: false, pinChip: false, slot: 5 });
    h.gov.pins.chips = false;
    const host = h.renderer.host;
    const wm = h.renderer.wm;
    const a = paramAddr(SOUND_CHIP_DESCS[SoundChipId.Sparrow]!.parameters.find((p) => p.id === 'echo')!, 0);
    const byte = 201;
    const swap = (id: number) => (hh: Harness) => hh.core.intent(Intent.installChip, -1, [0, id]);
    const edit = (hh: Harness) => hh.core.intent(Intent.chipEdit, -1, [a, byte]);
    // The first quantum after each landing is the one that counts: healing would repair it a moment later anyway.
    const seen: Array<{ chip: number; byte: number; frame: number; okAt: number }> = [];
    let last = host.chipId;
    const orig = host.apply.bind(host);
    host.apply = (d: Float64Array, o: number) => {
      orig(d, o);
      if (host.chipId !== last) {
        last = host.chipId;
        seen.push({ chip: last, byte: -1, frame: host.frame, okAt: -1 });
      }
    };
    const quantum = host.processQuantum.bind(host);
    host.processQuantum = (l: Float32Array, r: Float32Array, n: number) => {
      quantum(l, r, n);
      const s = seen[seen.length - 1];
      if (s && s.byte < 0) s.byte = wm.mem[a];
      if (s && s.okAt < 0 && wm.mem[a] === byte) s.okAt = host.frame;
    };
    // Sparrow in, edit it, away to Halcyon, back to Sparrow: the swap back is the one under test.
    const beats = (n: number, fn: (hh: Harness) => void) => ({ beat: n, fn });
    const r = h.run(standardScript(16), 16, 0, [beats(2, swap(SoundChipId.Sparrow)), beats(12, edit), beats(14, swap(SoundChipId.Halcyon)), beats(26, swap(SoundChipId.Sparrow))]);
    expect(r.exceptions).toEqual([]);
    console.log('SWAPS', JSON.stringify(seen));
    expect(seen.map((x) => x.chip)).toEqual([SoundChipId.Sparrow, SoundChipId.Halcyon, SoundChipId.Sparrow]);
    expect(seen[1].byte).not.toBe(byte); // Halcyon doesn't get Sparrow's edit
    expect(seen[2].byte).toBe(byte);
    expect(wm.clean![a]).toBe(byte);
  });
});
