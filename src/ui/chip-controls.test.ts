/** The panel's data: built from descriptors alone, and every control's byte means what the chip reads. */
import { chipForObject, patchNamesOf } from './chip-controls';
import { Kind } from '../core/types';
import { describe, it, expect } from 'vitest';
import { SOUND_CHIP_DESCS, SOUND_CHIP_INSTALLERS, isSoundChipBuilt, soundChipRanges } from '../chips/sound';
import { SoundChipId } from '../core/types';
import { PATCH_A, PATCH_B, PATCH_HALF, MEM_SIZE } from '../memory/map';
import { addrOf, isChipEditable, keyOf } from '../memory/chip-edits';
import { decSigned } from '../memory/decode';
import { byteAt, bytePos, factoryByte, macroRows, operandStep, operandValue, optionByte, optionOf, panelParameters, paramAddr, patchAddr, posByte, spoken } from './chip-controls';

const CHIPS = [SoundChipId.Halcyon, SoundChipId.Sparrow];
const ROM = (id: number, half: 0 | 1) => {
  const r = new Uint8Array(MEM_SIZE);
  SOUND_CHIP_INSTALLERS[id]!(r, half);
  return r;
};

describe.each(CHIPS)('chip %i', (id) => {
  const d = SOUND_CHIP_DESCS[id]!;
  const fields = [...panelParameters(d), ...d.patchTable!.fields];

  it('has parameters of its own; the kit stays with its selector', () => {
    const p = panelParameters(d);
    expect(p.length).toBeGreaterThan(0);
    expect(p.some((x) => x.id === 'kit')).toBe(false);
  });
  it('every parameter is in the chip\'s own tables, on both sockets', () => {
    for (const p of panelParameters(d)) {
      expect(p.addr).toBeGreaterThanOrEqual(PATCH_A);
      expect(p.addr).toBeLessThan(PATCH_A + PATCH_HALF);
      expect(paramAddr(p, 1)).toBe(p.addr - PATCH_A + PATCH_B);
      expect(isChipEditable(paramAddr(p, 1))).toBe(true);
    }
  });
  it('patch fields stay inside one patch and inside the half, for every kit and role', () => {
    const t = d.patchTable!;
    for (const f of t.fields) {
      expect(f.offset).toBeLessThan(t.stride);
      expect(isChipEditable(patchAddr(d, f.offset, 1, 2, 9))).toBe(true);
      expect(patchAddr(d, f.offset, 1, 2, 9)).toBeLessThan(PATCH_B + PATCH_HALF);
    }
  });
  it('enum options round-trip through their bytes', () => {
    for (const f of fields) {
      if (f.decode !== 'enum') continue;
      expect(f.options!.length).toBeGreaterThan(1);
      f.options!.forEach((_, i) => expect(optionOf(f, optionByte(f, i))).toBe(i));
    }
  });
  it('sliders round-trip every byte, and every byte is spoken as a finite value', () => {
    for (const f of fields) {
      if (f.decode === 'enum') continue;
      for (let b = 0; b < 256; b++) {
        expect(posByte(f, bytePos(f, b))).toBe(b);
        expect(Number.isFinite(Number(spoken(f, b)))).toBe(true);
      }
    }
  });
  it('factory bytes are the installer\'s, and the same on both sockets', () => {
    const a = ROM(id, 0);
    const b = ROM(id, 1);
    for (const [s, e] of soundChipRanges(0)) {
      for (let addr = s; addr < e; addr++) {
        const k = keyOf(addr);
        expect(factoryByte(id, k)).toBe(a[addr]);
        expect(b[addrOf(1, k)]).toBe(a[addr]);
      }
    }
  });
  it('every role has a tick macro to show; each row reads as the machine reads it', () => {
    for (let role = 0; role < 10; role++) {
      const rows = macroRows({}, id, 0, role);
      expect(rows.length, `role ${role}`).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(32);
      for (const r of rows) {
        expect(isChipEditable(r.addr)).toBe(true);
        expect(r.op).toBeLessThan(16);
        const up = operandStep(r, 1);
        const down = operandStep(r, -1);
        expect(up >= 0 && up <= 255 && down >= 0 && down <= 255).toBe(true);
      }
    }
  });
  it('an edit shows up in the rows and over the factory byte', () => {
    const r = macroRows({}, id, 0, 0)[0];
    const edits = { [id]: { [keyOf(r.addr + 1)]: 200 } };
    expect(byteAt(edits, id, r.addr + 1)).toBe(200);
    expect(macroRows(edits, id, 0, 0)[0].operand).toBe(200);
  });
  it('a signed operand stops at its ends rather than wrapping', () => {
    const r = { addr: 0x4002, op: 1, operand: 127, release: false };
    expect(decSigned(operandStep(r, 1))).toBe(127);
    expect(operandValue({ ...r, operand: 0xff })).toBe(-1);
    expect(decSigned(operandStep({ ...r, operand: 128 }, -1))).toBe(-128);
  });
});

describe('a chip with no descriptor', () => {
  it('has no tables to show', () => {
    expect(SOUND_CHIP_DESCS[99]).toBeUndefined();
    expect(factoryByte(99, 0)).toBe(0);
  });
});

describe('patch names follow the chip', () => {
  it('each of the seven gives its own eight, short enough for the label; an unknown chip gets generic names', () => {
    for (const id of Object.values(SoundChipId).filter(isSoundChipBuilt)) {
      const names = patchNamesOf(id);
      expect(names.length, String(id)).toBe(9);
      expect(names[0]).toBe('OWN');
      for (const n of names) expect(n.length, n).toBeLessThanOrEqual(7);
    }
    expect(patchNamesOf(SoundChipId.Sparrow)).not.toEqual(patchNamesOf(SoundChipId.Halcyon));
    expect(patchNamesOf(99)[1]).toBe('PATCH 1');
  });
  it('with two chips, objects route as 15 says: the Keeper, Masses, Streams and Strings on A; the rest on B', () => {
    expect(chipForObject(Kind.Mass, false, 0, 1)).toBe(0);
    expect(chipForObject(Kind.String, false, 0, 1)).toBe(0);
    expect(chipForObject(Kind.Pulsar, true, 0, 1)).toBe(0);
    expect(chipForObject(Kind.Pulsar, false, 0, 1)).toBe(1);
    expect(chipForObject(Kind.Pulsar, false, 0, -1)).toBe(0);
  });
});
