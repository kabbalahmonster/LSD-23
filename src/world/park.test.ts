/**
 * The PARK law (owner, 2026-12-10: "I want things to be able to move and interact. Elements need gravity.").
 * Off (the default): nothing parks, every Mass is free under Gravity, mutual Mass gravity, Void pull and
 * the kick shove. On: today's parking ("space is time"). Saved in Cartridges; safe for every byte.
 */
import { describe, it, expect } from 'vitest';
import { Intent } from '../core/protocol';
import { Flag, Gravity, Law } from '../core/types';
import { L, PARK_DEFAULT, readLaws, newLaws, installLawDefaults } from '../memory/tables';
import { validateCartridge } from '../storage/cartridge';
import { worldHarness, coreHarness, SR } from './test-harness';

function slowRelease(park: boolean) {
  const h = worldHarness({ park, w: 1, h: 16 / 9 });
  h.laws({ gravity: Gravity.Down, gravityStrength: 1 });
  const w = h.world;
  const m = w.createMass(0.1, 0.3, 0.04, 0, 0, true)!;
  // A slow lift (0.1 su/s, under the 0.6 park speed) through the real release path.
  (w as unknown as { releaseBody(b: unknown, vx: number, vy: number, noSnap: boolean): void }).releaseBody(m, 0.1, 0, true);
  const y0 = m.y;
  h.run(SR * 1);
  return { m, y0, h };
}

describe('PARK law', () => {
  it('ships off', () => {
    expect(PARK_DEFAULT).toBe(false);
    const rom = new Uint8Array(0x10000);
    installLawDefaults(rom);
    expect(readLaws(rom, newLaws()).park).toBe(false);
  });

  it('off: a slowly released Mass is free and falls under Gravity Down', () => {
    const { m, y0 } = slowRelease(false);
    expect(m.flags & Flag.Parked).toBeFalsy();
    expect(y0 - m.y).toBeGreaterThan(0.15);
  });

  it('on: the same release parks and stays put (unchanged)', () => {
    const { m, y0 } = slowRelease(true);
    expect(m.flags & Flag.Parked).toBeTruthy();
    expect(Math.abs(y0 - m.y)).toBeLessThan(0.07); // ring capture may nudge it onto a ring
  });

  it('turning it off frees Masses already parked', () => {
    const h = worldHarness({ park: true });
    const m = h.world.createMass(0.2, 0.1, 0.04, 0, 0, false)!;
    h.world.park(m, true);
    h.run(SR * 0.1);
    expect(m.flags & Flag.Parked).toBeTruthy();
    h.laws({ park: false });
    h.run(SR * 0.2);
    expect(m.flags & Flag.Parked).toBeFalsy();
  });

  it('off, no Gravity law: free Masses still pull each other together (G = 5)', () => {
    const h = worldHarness({ park: false, w: 1, h: 16 / 9 });
    h.laws({ gravity: Gravity.None, viscosity: 0.35 });
    const a = h.world.createMass(-0.15, 0, 0.05, 0, 0, false)!;
    const b = h.world.createMass(0.15, 0, 0.05, 0, 0, false)!;
    for (const m of [a, b]) m.flags |= Flag.Free;
    h.run(SR * 1);
    expect(b.x - a.x).toBeLessThan(0.3 - 0.1); // they've visibly closed in a second
  });

  it('setLaw Park through the Sim, and the decoder is safe for every byte', () => {
    const { core } = coreHarness();
    core.intent(Intent.setLaw, -1, [Law.Park, 0]);
    core.runUntil(SR * 0.05);
    expect(core.world.laws.park).toBe(false);
    core.intent(Intent.setLaw, -1, [Law.Park, 1]);
    core.runUntil(SR * 0.1);
    expect(core.world.laws.park).toBe(true);
    const mem = new Uint8Array(0x10000);
    const out = newLaws();
    for (let b = 0; b < 256; b++) {
      mem[L.park] = b;
      expect(typeof readLaws(mem, out).park).toBe('boolean');
      expect(out.park).toBe((b & 1) === 1);
    }
  });

  it('Cartridges: an old one without PARK gets the default; a saved value decodes; junk is clamped', () => {
    const base = { format: 1, laws: { gravity: 0, gravityStrength: 0, edges: 0, reflections: 0, viscosity: 0, elasticity: 0.5, time: 1, interference: 0 } };
    expect(validateCartridge(base).laws.park).toBe(PARK_DEFAULT ? 1 : 0);
    expect(validateCartridge({ ...base, laws: { ...base.laws, park: 1 } }).laws.park).toBe(1);
    expect(validateCartridge({ ...base, laws: { ...base.laws, park: 'x' } }).laws.park).toBe(PARK_DEFAULT ? 1 : 0);
    expect(validateCartridge({ ...base, laws: { ...base.laws, park: 9 } }).laws.park).toBe(1);
  });
});
