/** Chip panel edits as legitimate Working Memory writes (13), and `patchEdits` as untrusted input (21). */
import { describe, it, expect } from 'vitest';
import { ChipEdits, MAX_CHIP_EDITS, addrOf, halfOf, isChipEditable, keyOf, PROGRAM_EDIT_END } from './chip-edits';
import { WorkingMemory } from './working-memory';
import { HDR, PATCH_A, PATCH_B, PROGRAM_BASE, PALETTE_BASE, DAC_BASE, SCRATCH_SHARED_DELTA, programAddr } from './map';
import { L } from './tables';
import { parseCartridge, validateCartridge, serializeCartridge, CartridgeError } from '../storage/cartridge';
import { installHalcyon } from '../chips/sound/halcyon/kit';

const fresh = () => {
  const wm = WorkingMemory.create([(rom) => installHalcyon(rom, 0)], false);
  const edits = new ChipEdits(wm);
  edits.sync(0, -1);
  return { wm, edits };
};

describe('what can be edited', () => {
  it('only the sound chips\' own tables: never the header, laws, Style, palettes, video, DAC or scratch', () => {
    for (const a of [HDR.tickDivider, HDR.corruptionStage, L.crunch, L.leash, 0x0100, PALETTE_BASE, 0x7000, DAC_BASE, SCRATCH_SHARED_DELTA, 0xffff, PROGRAM_EDIT_END, programAddr(20)]) {
      expect(isChipEditable(a), a.toString(16)).toBe(false);
    }
    for (const a of [PATCH_A, PATCH_B + 0xfff, PROGRAM_BASE, PROGRAM_EDIT_END - 1]) expect(isChipEditable(a), a.toString(16)).toBe(true);
    for (const a of [NaN, Infinity, 8192.5, -1, '8192' as unknown as number, null as unknown as number]) expect(isChipEditable(a)).toBe(false);
  });
  it('addresses map to the same key on either socket', () => {
    for (const k of [0, 5, 0xfff, 0x1000, 0x1000 + 2559]) {
      expect(keyOf(addrOf(0, k))).toBe(k);
      expect(keyOf(addrOf(1, k))).toBe(k);
      expect(halfOf(addrOf(1, k))).toBe(1);
      expect(halfOf(addrOf(0, k))).toBe(0);
    }
  });
  it('refuses bad bytes, foreign addresses and an empty socket, and leaves memory alone', () => {
    const { wm, edits } = fresh();
    const before = wm.mem.slice();
    for (const [a, b] of [[PATCH_A, 256], [PATCH_A, -1], [PATCH_A, 1.5], [PATCH_A, NaN], [L.crunch, 3], [PATCH_B, 3], [NaN, 1]]) expect(edits.edit(a, b)).toBe(false);
    expect(wm.mem).toEqual(before);
    expect(edits.toCartridge()).toEqual([]);
  });
});

describe('legitimate writes (13)', () => {
  const a = PATCH_A + 5;
  it('healing restores the edit, not the factory byte; a Reseat keeps it; damage is never saved', () => {
    const { wm, edits } = fresh();
    const factory = wm.rom![a];
    const byte = factory ^ 0x3c;
    expect(edits.edit(a, byte)).toBe(true);
    expect(wm.clean![a]).toBe(byte);
    expect(wm.rom![a]).toBe(factory);
    wm.writeDamage(a, byte ^ 0xff);
    expect(edits.toCartridge()).toEqual([[a, byte]]);
    for (let i = 0; i < 2000 && wm.mem[a] !== byte; i++) wm.heal(4096);
    expect(wm.mem[a]).toBe(byte);
    wm.writeDamage(a, byte ^ 0xff);
    wm.reseat();
    expect(wm.mem[a]).toBe(byte);
  });
  it('going back to the factory byte drops the edit', () => {
    const { wm, edits } = fresh();
    edits.edit(a, wm.rom![a] ^ 1);
    edits.edit(a, wm.rom![a]);
    expect(edits.toCartridge()).toEqual([]);
    expect(edits.size).toBe(0);
    expect(wm.clean![a]).toBe(wm.rom![a]);
  });
  it('holds at most the limit, so a Cartridge always fits', () => {
    const { wm, edits } = fresh();
    let taken = 0;
    for (let i = 0; i < 0x1000 + 2560; i++) {
      const addr = addrOf(0, i);
      if (edits.edit(addr, wm.rom![addr] ^ 0xff)) taken++;
    }
    expect(taken).toBe(MAX_CHIP_EDITS);
    const c = validateCartridge({ format: 1, patchEdits: edits.toCartridge(), label: {} });
    expect(c.patchEdits).toHaveLength(MAX_CHIP_EDITS);
    expect(() => serializeCartridge(c)).not.toThrow();
  });
});

describe('patchEdits as untrusted input (21)', () => {
  /** A small seeded generator of nonsense values. */
  const nasty = (r: () => number): unknown => {
    const pick = [NaN, Infinity, -Infinity, -1, 0, 255, 256, 1e9, 0x2000, 0x3fff, 0x4000, PROGRAM_EDIT_END, 0x1000, 8192.5, '8192', '', null, undefined, true, {}, [], [1, 2], '__proto__', 'x'.repeat(40)];
    return r() < 0.3 ? Math.floor(r() * 0x10000) : pick[Math.floor(r() * pick.length)];
  };
  it('whatever a Cartridge says, what comes out is a legal [address, byte] list that writes only chip tables', { timeout: 60_000 }, () => {
    let s = 23;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let round = 0; round < 40; round++) {
      const rows = Array.from({ length: Math.floor(r() * 64) }, () => (r() < 0.8 ? [nasty(r), nasty(r), nasty(r)].slice(0, 1 + Math.floor(r() * 3)) : nasty(r)));
      let c;
      try {
        c = parseCartridge(JSON.stringify({ format: 1, patchEdits: r() < 0.1 ? nasty(r) : rows, label: {} }));
      } catch (e) {
        expect(e).toBeInstanceOf(CartridgeError);
        continue;
      }
      const { wm, edits } = fresh();
      const outside = (bytes: Uint8Array) => [bytes.slice(0, 0x2000), bytes.slice(PROGRAM_EDIT_END)];
      const before = outside(wm.mem);
      edits.restore(c.patchEdits, [0, -1]);
      for (const [a, b] of c.patchEdits) {
        expect(isChipEditable(a)).toBe(true);
        expect(Number.isInteger(b) && b >= 0 && b <= 255).toBe(true);
      }
      expect(outside(wm.mem)).toEqual(before);
    }
  });
  it('a malformed row is dropped rather than turned into byte 0', () => {
    const c = validateCartridge({ format: 1, patchEdits: [[PATCH_A, 'x'], [PATCH_A + 1, null], [PATCH_A + 2, 7], [L.crunch, 1], 'nope'], label: {} });
    expect(c.patchEdits).toEqual([[PATCH_A + 2, 7]]);
  });
});

describe('edits on a chip that is not seated (benchEdits)', () => {
  const a = PATCH_A + 5;
  it('survive a save and a reload, and come back when their chip is seated', () => {
    const { wm, edits } = fresh();
    expect(edits.edit(a, wm.rom![a] ^ 0x3c)).toBe(true);
    const byte = wm.clean![a];
    edits.sync(1, -1); // swapped to Sparrow: the Halcyon edit now has no address to be saved under
    expect(edits.toCartridge()).toEqual([]);
    const bench = edits.benchToCartridge();
    expect(bench).toEqual([[0, keyOf(a), byte]]);

    // Through a real Cartridge, into a fresh machine that has Sparrow seated.
    const cart = parseCartridge(serializeCartridge(validateCartridge({ format: 1, benchEdits: bench })));
    expect(cart.benchEdits).toEqual(bench);
    const next = fresh();
    next.edits.sync(1, -1);
    next.edits.restore([], [1, -1], 0, cart.benchEdits);
    expect(next.edits.benchToCartridge()).toEqual(bench);
    next.edits.sync(0, -1);
    expect(next.wm.clean![a]).toBe(byte);
    expect(next.edits.toCartridge()).toEqual([[a, byte]]);
    expect(next.edits.benchToCartridge()).toEqual([]);
  });
  it('a seated chip\'s patchEdits win over a bench entry for the same byte', () => {
    const { wm, edits } = fresh();
    const f = wm.rom![a];
    edits.restore([[a, f ^ 1]], [0, -1], 0, [[0, keyOf(a), f ^ 2]]);
    expect(edits.toCartridge()).toEqual([[a, f ^ 1]]);
  });
  it('an older Cartridge has none; a bad row is dropped, never guessed at', () => {
    expect(validateCartridge({ format: 1 }).benchEdits).toEqual([]);
    const good = [2, 5, 9];
    // Chip ids reach 13 since the second row (28); 14 is past the end.
    const rows = [good, [14, 5, 9], [-1, 5, 9], [1.5, 5, 9], [2, -1, 9], [2, 5.5, 9], [2, 0x1000 + 2560, 9], [2, 5, 'x'], 'nope', null];
    expect(validateCartridge({ format: 1, benchEdits: rows }).benchEdits).toEqual([good]);
    expect(validateCartridge({ format: 1, benchEdits: [[2, 5, 999]] }).benchEdits).toEqual([[2, 5, 255]]);
  });
});
