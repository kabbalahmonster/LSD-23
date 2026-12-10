/**
 * D55: a video chip's Chip panel controls (Cathode's phosphor and scope) are legitimate Working Memory writes, like a
 * sound chip's edits: healing brings back the player's choice, a Reseat keeps it, a chip swap leaves it waiting, and a
 * Cartridge carries it (`videoEdits`), validated as untrusted input.
 */
import { describe, it, expect } from 'vitest';
import { ChipEdits, isVideoEditable } from './chip-edits';
import { WorkingMemory } from './working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { CATHODE_ROM_BASE, CR, VectorRom } from '../chips/video/cathode/rom';
import { parseCartridge, serializeCartridge, validateCartridge } from '../storage/cartridge';
import { Intent } from '../core/protocol';
import { SimCore } from '../world/sim-core';
import { Governor } from '../governor/governor';
import { SoundChipId } from '../core/types';

const PHOS = CATHODE_ROM_BASE + CR.phosphor;
const SCOPE = CATHODE_ROM_BASE + CR.scope;
const FOCUS = CATHODE_ROM_BASE + CR.focus;

const fresh = () => {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  const edits = new ChipEdits(wm);
  edits.sync(0, -1);
  return { wm, edits };
};
const rom = (mem: Uint8Array) => {
  const r = new VectorRom();
  r.read(mem);
  return r;
};

describe('what a video control may write', () => {
  it("only Cathode's phosphor and scope bytes: not its magic, focus, shapes, or anything else in the video region", () => {
    expect(isVideoEditable(PHOS)).toBe(true);
    expect(isVideoEditable(SCOPE)).toBe(true);
    for (const a of [CATHODE_ROM_BASE, CATHODE_ROM_BASE + 1, FOCUS, CATHODE_ROM_BASE + CR.table, 0x7000, 0x9000, PHOS + 0.5, NaN, -1]) expect(isVideoEditable(a), String(a)).toBe(false);
  });
  it('refuses bad bytes and leaves memory alone', () => {
    const { wm, edits } = fresh();
    const before = wm.mem.slice();
    for (const b of [256, -1, 1.5, NaN]) expect(edits.edit(PHOS, b)).toBe(false);
    expect(edits.edit(FOCUS, 9)).toBe(false);
    expect(wm.mem).toEqual(before);
    expect(edits.videoToCartridge()).toEqual([]);
  });
});

describe('legitimate writes (13)', () => {
  it('the beam reads the choice; healing restores it after damage; a Reseat keeps it', () => {
    const { wm, edits } = fresh();
    expect(rom(wm.mem).phosphor).toBe(0); // Auto is the factory setting
    expect(edits.edit(PHOS, 2)).toBe(true); // Amber
    expect(edits.edit(SCOPE, 1)).toBe(true); // Overlay
    expect(rom(wm.mem).phosphor).toBe(2);
    expect(rom(wm.mem).scope).toBe(1);
    expect(wm.clean![PHOS]).toBe(2);
    expect(wm.rom![PHOS]).toBe(0);
    wm.writeDamage(PHOS, 0xfd);
    expect(edits.videoToCartridge()).toEqual([[PHOS, 2], [SCOPE, 1]]); // damage is never saved
    for (let i = 0; i < 4000 && wm.mem[PHOS] !== 2; i++) wm.heal(4096);
    expect(wm.mem[PHOS]).toBe(2);
    wm.writeDamage(SCOPE, 0x7e);
    wm.reseat();
    expect(wm.mem[SCOPE]).toBe(1);
  });
  it('back to the factory byte drops the edit, so an untouched chip saves nothing', () => {
    const { edits } = fresh();
    edits.edit(PHOS, 4);
    edits.edit(PHOS, 0);
    expect(edits.videoToCartridge()).toEqual([]);
  });
  it('a sound chip swap leaves it alone (the video tables never move)', () => {
    const { wm, edits } = fresh();
    edits.edit(PHOS, 3);
    edits.sync(SoundChipId.Sparrow, SoundChipId.Halcyon);
    edits.sync(SoundChipId.Halcyon, -1);
    expect(wm.mem[PHOS]).toBe(3);
    expect(edits.videoToCartridge()).toEqual([[PHOS, 3]]);
  });
});

describe('Cartridges (21): videoEdits', () => {
  it('survive a save and a reload into a fresh machine, replacing whatever it had', () => {
    const { edits } = fresh();
    edits.edit(PHOS, 4);
    edits.edit(SCOPE, 2);
    const cart = parseCartridge(serializeCartridge(validateCartridge({ format: 1, videoEdits: edits.videoToCartridge() })));
    expect(cart.videoEdits).toEqual([[PHOS, 4], [SCOPE, 2]]);
    const next = fresh();
    next.edits.edit(PHOS, 1);
    next.edits.restoreVideo(cart.videoEdits);
    expect(next.wm.clean![PHOS]).toBe(4);
    expect(next.wm.mem[SCOPE]).toBe(2);
    next.edits.restoreVideo([]);
    expect(next.wm.mem[PHOS]).toBe(0); // back to factory: the old edit doesn't linger
    expect(next.edits.videoToCartridge()).toEqual([]);
  });
  it('an older Cartridge has none; foreign addresses, duplicates and malformed rows are dropped; bytes clamp', () => {
    expect(validateCartridge({ format: 1 }).videoEdits).toEqual([]);
    const rows = [[PHOS, 2], [PHOS, 3], [FOCUS, 1], [0x2000, 1], [SCOPE, 'x'], 'nope', null, [SCOPE.toString(), 1]];
    expect(validateCartridge({ format: 1, videoEdits: rows }).videoEdits).toEqual([[PHOS, 2]]);
    expect(validateCartridge({ format: 1, videoEdits: [[SCOPE, 999]] }).videoEdits).toEqual([[SCOPE, 255]]);
  });
});

describe('through the real Sim', () => {
  const make = () => {
    const wm = WorkingMemory.create(ROM_INSTALLERS, false);
    const core = new SimCore({ sampleRate: 48000, wm, governor: (o) => new Governor({ ...o, chipAvailable: () => true }), w: 16 / 9, h: 1, firstVisit: false });
    return { wm, core };
  };
  it("Intent.chipEdit from the player's hand writes the register and saveState carries it; a restore brings it back", () => {
    const a = make();
    a.core.intent(Intent.chipEdit, -1, [PHOS, 1]);
    a.core.intent(Intent.chipEdit, -1, [SCOPE, 1]);
    a.core.intent(Intent.chipEdit, -1, [FOCUS, 9]); // not a control: refused
    a.core.intent(Intent.chipEdit, -1, [PHOS + 1, 2], 1); // a Ghost's or Visitor's hand doesn't edit chips
    a.core.runUntil(48000 * 0.05);
    expect(a.wm.mem[FOCUS]).toBe(a.wm.rom![FOCUS]);
    expect(rom(a.wm.mem).phosphor).toBe(1);
    const st = a.core.saveState();
    expect(st.videoEdits).toEqual([[PHOS, 1], [SCOPE, 1]]);
    const b = make();
    b.core.restoreState(st);
    expect(rom(b.wm.mem).phosphor).toBe(1);
    expect(rom(b.wm.mem).scope).toBe(1);
  });
});
