/**
 * Safe Light specification, "Reduced motion" (24): when the preference is set, reduce field shoves.
 * (Screen shake and fast flicker are covered by the video and Safe Light suites: safelight.test.ts
 * "reduced motion is stricter", safelight-guard.test.ts, corruption-safety.test.ts and the chip suites.)
 * Nothing tested the World side: a kick's field shove on free matter must be weaker with it on, and
 * the setting must come from the player's Intent.
 */
import { describe, it, expect } from 'vitest';
import { SimCore } from '../../src/world/sim-core';
import { Governor } from '../../src/governor/governor';
import { WorkingMemory } from '../../src/memory/working-memory';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { Intent } from '../../src/core/protocol';
import { Kind, Macro, SettingId } from '../../src/core/types';

const RATE = 48000;

function vxAfter(reduced: boolean, viaIntent: boolean, shove: boolean): number {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  const c = new SimCore({ sampleRate: RATE, wm, governor: (g) => new Governor(g), w: 16 / 9, h: 1, firstVisit: false });
  c.intent(Intent.setMacro, -1, [Macro.Leash, 1]); // Feral: nothing parks
  c.intent(Intent.contact, 0, [0, 0, 1, 0]);
  c.intent(Intent.beginMass, 0, [0.3, 0, 0.05], 0, 1);
  c.intent(Intent.releaseMass, RATE * 0.05, [0.3, 0, 0.05, 0, 0, 0], 0, 1);
  c.runUntil(RATE * 0.2);
  if (viaIntent) {
    c.intent(Intent.setSetting, c.simTime, [SettingId.reducedMotion, reduced ? 1 : 0]);
    c.runUntil(c.simTime + RATE * 0.02);
  } else c.world.reducedMotion = reduced;
  expect(c.world.reducedMotion).toBe(reduced);
  let m: { vx: number; vy: number; x: number } | undefined;
  c.world.forEach((b) => void (b.kind === Kind.Mass && (m = b as unknown as { vx: number; vy: number; x: number })));
  expect(m).toBeDefined();
  if (shove) c.world.scheduleShove(c.simTime + 10, 0.1, 0, 1);
  c.runUntil(c.simTime + RATE * 0.05);
  return m!.vx;
}

/** What the shove alone added to the Mass's speed away from it (same run with and without the shove). */
const shoveSpeed = (reduced: boolean, viaIntent: boolean): number => vxAfter(reduced, viaIntent, true) - vxAfter(reduced, viaIntent, false);

describe('reduced motion softens field shoves (24 §Safe Light specification)', () => {
  it('a kick shove moves free matter about half as much with reduced motion on', () => {
    const full = shoveSpeed(false, false);
    const soft = shoveSpeed(true, false);
    expect(full).toBeGreaterThan(0);
    expect(soft).toBeGreaterThan(0);
    expect(soft / full).toBeGreaterThan(0.35);
    expect(soft / full).toBeLessThan(0.65);
  });

  it('a reduced-motion change made before the first touch reaches the World (it used to be dropped)', () => {
    const c = new SimCore({ sampleRate: RATE, wm: WorkingMemory.create(ROM_INSTALLERS, false), governor: (g) => new Governor(g), w: 16 / 9, h: 1, firstVisit: false });
    c.intent(Intent.setSetting, -1, [SettingId.reducedMotion, 1]);
    c.runUntil(RATE * 0.05);
    expect(c.world.reducedMotion).toBe(true);
    c.intent(Intent.setSetting, -1, [SettingId.reducedMotion, 0]);
    c.runUntil(RATE * 0.1);
    expect(c.world.reducedMotion).toBe(false);
  });

  it("the player's setting reaches the World through Intent.setSetting once the world is running", () => {
    expect(shoveSpeed(true, true)).toBeCloseTo(shoveSpeed(true, false), 3);
    expect(shoveSpeed(false, true)).toBeCloseTo(shoveSpeed(false, false), 3);
  });
});
