/**
 * Open issue 4 (Session 4): Psalm's Keeper kick went silent when it landed on the anchor's running snare with no
 * units free (it took a sub-voice with nothing in it). Every built chip runs the same scenario here.
 */
import { describe, it, expect } from 'vitest';
import { MEM_SIZE, PATCH_A, HDR } from '../memory/map';
import { QUANTUM } from './quantum';
import { Role, Tier, SoundChipId } from '../core/types';
import { SOUND_CHIPS, SOUND_CHIP_INSTALLERS } from '../chips/sound';
import { installLawDefaults } from '../memory/tables';

const SR = 48000;
const quantaFor = (s: number) => Math.ceil((s * SR) / QUANTUM);
const NAMES = Object.fromEntries(Object.entries(SoundChipId).filter(([, v]) => typeof v === 'number').map(([k, v]) => [v, k]));

function makeChip(id: number) {
  const mem = new Uint8Array(MEM_SIZE);
  installLawDefaults(mem);
  mem[HDR.tickDivider] = 128;
  SOUND_CHIP_INSTALLERS[id]!(mem, 0);
  const chip = SOUND_CHIPS[id]!();
  chip.init({ sampleRate: SR, mem, poked: new Uint8Array(MEM_SIZE / 8), patchBase: PATCH_A, half: 0, units: 23, unitOffset: 0, seed: 1 });
  const bufs = Array.from({ length: 20 }, () => new Float32Array(QUANTUM));
  const frame = { crunch: 0.3, bpm: 120, beatsPerBar: 4 };
  const run = (quanta: number) => {
    let kick = 0;
    for (let q = 0; q < quanta; q++) {
      for (const b of bufs) b.fill(0);
      chip.render(bufs, 0, QUANTUM, frame);
      for (let i = 0; i < QUANTUM; i++) kick = Math.max(kick, Math.abs(bufs[Role.Kick * 2][i]) + Math.abs(bufs[Role.Kick * 2 + 1][i]));
    }
    return kick;
  };
  const pool = (chip as unknown as { pool?: { countFree(): number } }).pool;
  return { chip, run, pool };
}

function crowd(chip: ReturnType<typeof makeChip>) {
  chip.chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
  for (let i = 2; i < 30 && (chip.pool?.countFree() ?? 0) > 0; i++) chip.chip.claim(i, Tier.Full, 0, Role.Pad, false, false);
}

describe.each(Object.keys(SOUND_CHIPS).map(Number))('chip %i: the Keeper kick is never swallowed', (id) => {
  it(`${NAMES[id]}: a kick on the anchor's running snare with no units free is heard`, () => {
    const c = makeChip(id);
    crowd(c);
    c.chip.strike(1, Role.Snare, 190, 1, 0, false, 1, 0);
    c.run(quantaFor(0.03));
    c.chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(c.run(quantaFor(0.06))).toBeGreaterThan(0.01);
  });
  it(`${NAMES[id]}: control: with units free, the same kick is heard`, () => {
    const c = makeChip(id);
    c.chip.claim(1, Tier.Keeper, 1, Role.Kick, true, false);
    c.chip.strike(1, Role.Snare, 190, 1, 0, false, 1, 0);
    c.run(quantaFor(0.03));
    c.chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    expect(c.run(quantaFor(0.06))).toBeGreaterThan(0.01);
  });
  it(`${NAMES[id]}: a snare on the anchor's running kick with no units free leaves the kick sounding`, () => {
    const c = makeChip(id);
    crowd(c);
    c.chip.strike(1, Role.Kick, 55, 1, 0, false, 1, 0);
    c.run(quantaFor(0.03));
    c.chip.strike(1, Role.Snare, 190, 1, 0, false, 1, 0);
    expect(c.run(quantaFor(0.06))).toBeGreaterThan(0.01);
  });
});
