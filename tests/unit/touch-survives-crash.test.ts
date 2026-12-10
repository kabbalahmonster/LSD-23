/**
 * Safety test (24 §Safety tests, "Touch survives"): input still works in all Corruption stages,
 * *including a Fake Crash*. src/memory/corruption.test.ts forces stages 0–5 but its touches land before
 * any crash is scheduled; this one waits, through the real SimCore and Governor, until a Fake Crash is
 * actually holding, then touches during it: matter is born, the touch is heard as contact, the snapshot
 * still says the crash is on, and once the reboot lands the world is still there.
 */
import { describe, it, expect } from 'vitest';
import { WorkingMemory } from '../../src/memory/working-memory';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { STYLE_A } from '../../src/memory/map';
import { SR } from '../../src/governor/tables';
import { Evt, Intent, SH, SNAP_SIZE } from '../../src/core/protocol';
import { Kind, Macro } from '../../src/core/types';
import type { FlashWriter } from '../../src/core/sim-contract';
import { SimCore } from '../../src/world/sim-core';
import { Governor } from '../../src/governor/governor';
import '../../src/app/chips';

const RATE = 48000;

class Rec implements FlashWriter {
  readonly ev: number[][] = [];
  flash(): void {}
  event(type: number, time: number, _x: number, _y: number, _s: number, id: number, a: number, b: number): void {
    this.ev.push([type, time, id, a, b]);
  }
  since(type: number, t: number): number {
    return this.ev.filter((e) => e[0] === type && e[1] >= t).length;
  }
}

describe('touch survives a Fake Crash (24 §Safety tests)', () => {
  it('during a running Fake Crash, touches still make matter and contact; after the reboot the world is intact', () => {
    const wm = WorkingMemory.create(ROM_INSTALLERS, false);
    const fx = new Rec();
    const c = new SimCore({ sampleRate: RATE, wm, flash: fx, governor: (g) => new Governor(g), w: 16 / 9, h: 1, firstVisit: false });
    c.intent(Intent.setMacro, -1, [Macro.Leash, 1]);
    c.intent(Intent.setMacro, -1, [Macro.Strangeness, 1]);
    c.intent(Intent.contact, 0, [0, 0, 1, 0]);
    c.intent(Intent.createPulsar, 0, [-0.4, 0, -1]);
    c.runUntil(RATE * 0.1);
    wm.writeLegit(STYLE_A + SR.maxCorruption, 5);
    c.corruption.setStage(5);

    // Wait (up to 200 bars) for a crash to be holding.
    const step = RATE / 60;
    let t = c.simTime;
    const limit = t + 200 * 2 * RATE;
    while (!c.corruption.crashing(t) && t < limit) c.runUntil((t += step));
    expect(c.corruption.crashing(t), 'a Fake Crash happened within 200 bars').toBe(true);
    const crashEnd = c.corruption.crashEnd;
    const snap = new Float64Array(SNAP_SIZE);

    // Touch during it: well before it ends.
    const masses0 = c.world.count(Kind.Mass);
    const born0 = fx.since(Evt.objectBorn, 0);
    const tt = c.simTime;
    c.intent(Intent.contact, tt, [0.2, 0.1, 1, 0]);
    c.intent(Intent.createPulse, tt, [0.2, 0.1, 1]);
    c.intent(Intent.beginMass, tt, [0.3, -0.2, 0.03], 0, 7);
    c.intent(Intent.releaseMass, tt + RATE * 0.1, [0.3, -0.2, 0.06, 0, 0, 0], 0, 7);
    c.intent(Intent.createSparks, tt, [0, 0.3, 0.2, 0.1, 6]);
    c.runUntil(tt + RATE * 0.25);
    expect(c.simTime).toBeLessThan(crashEnd); // all of it inside the crash
    expect(c.corruption.crashing(c.simTime)).toBe(true);
    c.writeSnapshot(snap);
    expect(snap[SH.stagedUntil]).toBeGreaterThan(0);
    expect(fx.since(Evt.objectBorn, 0) - born0).toBeGreaterThanOrEqual(3);
    expect(fx.since(Evt.contact, tt)).toBeGreaterThanOrEqual(1);
    expect(c.world.count(Kind.Mass)).toBe(masses0 + 1);

    // After the reboot: the crash is over, and the player's matter is still there.
    c.runUntil(crashEnd + RATE);
    expect(c.corruption.crashing(c.simTime)).toBe(false);
    c.writeSnapshot(snap);
    expect(snap[SH.stagedUntil]).toBe(0);
    expect(c.world.count(Kind.Mass)).toBeGreaterThanOrEqual(1);
    expect(c.world.count(Kind.Pulsar)).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 64; i++) expect(Number.isFinite(snap[i])).toBe(true);
  }, 120_000);
});
