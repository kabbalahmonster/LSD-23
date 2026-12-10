/**
 * Panic is a clean slate (22 §Panic), Visitors included: from the Panic they plant, strike and change
 * nothing, they leave (or are swept) taking what they planted, their alterations heal, nobody new
 * arrives until the sweep is done, and nothing they planted keeps a claim (rule 7). The crawler found a
 * Gardener String planted in the same step as a Panic outliving the sweep with a Governor voice and
 * units on the chip (slots 19 and 23, every chip).
 */
import { describe, it, expect } from 'vitest';
import { Intent, IF, INTENT_SLOT } from '../core/protocol';
import type { FlashWriter, RequestWriter } from '../core/sim-contract';
import { Kind, Macro, Source, Tier } from '../core/types';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { Governor } from '../governor/governor';
import { SimCore } from '../world/sim-core';
import type { Body } from '../world/body';
import { Gardener } from './gardener';
import { Parasite } from './parasite';
import { Surveyor } from './surveyor';
import { Visitor } from './types';

const SR = 48000;
const BAR = 2 * SR; // 120 bpm, 4/4

class NoFlash implements FlashWriter {
  flash(): void {}
  event(): void {}
}

/** Claims and releases per id, as the chip would see them. */
class Ledger implements RequestWriter {
  readonly held = new Map<number, number>();
  claim(_t: number, id: number, _tier: Tier): void {
    this.held.set(id, (this.held.get(id) ?? 0) + 1);
  }
  release(_t: number, id: number): void {
    this.held.delete(id);
  }
  strike(): void {}
  sustain(): void {}
  couple(): void {}
  setLevel(): void {}
  system(): void {}
}

/** Strangeness 0 by default: Alone, so nothing arrives by itself and there is no Corruption (only what a test spawns). */
function make(strangeness = 0) {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false, 23);
  const req = new Ledger();
  let gov!: Governor;
  const core = new SimCore({ sampleRate: SR, wm, firstVisit: false, seed: 23, governor: (g) => (gov = new Governor(g)), flash: new NoFlash(), requests: req, w: 1.6, h: 1 });
  core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  core.intent(Intent.contact, 0, [0, 0, 0, 0]);
  core.runUntil(SR * 0.1);
  core.intent(Intent.setMacro, -1, [Macro.Strangeness, strangeness]);
  core.runUntil(core.simTime + SR * 0.2);
  return { core, wm, req, gov: () => gov };
}

function run(core: SimCore, until: number): void {
  while (core.simTime < until) core.step();
}

function visitorMatter(core: SimCore): Body[] {
  const out: Body[] = [];
  core.world.forEach((m) => {
    if (m.owner >= Source.VisitorBase && m.kind !== Kind.Pulse) out.push(m as Body);
  });
  return out;
}

/** Every Governor voice must have a living object behind it. */
function orphanVoices(core: SimCore, gov: Governor): number[] {
  const out: number[] = [];
  gov.forEachVoice((id) => {
    const m = core.world.get(id);
    if (id >= 0 && (!m || (m as Body).gone)) out.push(id);
  });
  return out;
}

function rec(code: number, time: number, source: number, payload: number[] = []): Float64Array {
  const r = new Float64Array(INTENT_SLOT);
  r[IF.type] = code;
  r[IF.time] = time;
  r[IF.source] = source;
  for (let i = 0; i < payload.length; i++) r[IF.p0 + i] = payload[i];
  return r;
}

describe('Panic: a clean slate for Visitors too', { timeout: 30_000 }, () => {
  it('a String the Gardener plants in the same step as a Panic is taken back: no Visitor matter, voices or units survive the sweep', () => {
    const { core, req, gov } = make();
    const v = core.visitors.spawn(Visitor.Gardener, core.simTime) as Gardener;
    run(core, core.simTime + 6 * BAR);
    expect(v.strings.length).toBeGreaterThanOrEqual(3);
    // The race the crawler found: the Panic first, then a planting due at the same sample.
    const t = core.simTime + 100;
    core.intent(Intent.panic, t, [], Source.Player);
    core.intent(Intent.createString, t, [0.1, 0.2, 0.15, 0.3], v.source);
    run(core, core.simTime + 3 * BAR);
    expect(core.visitors.count).toBe(0);
    expect(visitorMatter(core)).toEqual([]);
    expect(orphanVoices(core, gov())).toEqual([]);
    let n = 0;
    gov().forEachVoice(() => n++);
    expect(n).toBe(0);
    expect([...req.held.keys()].filter((id) => id >= 0)).toEqual([]);
  });

  it('during the sweep nothing new arrives, and a Visitor makes, strikes and changes nothing; afterwards they may come again', () => {
    const { core } = make(1);
    const d = core.visitors;
    const s = d.spawn(Visitor.Surveyor, core.simTime) as Surveyor;
    run(core, core.simTime + BAR);
    const t = core.simTime + 10;
    core.intent(Intent.panic, t, [], Source.Player);
    run(core, core.simTime + 0.05 * SR);
    expect(d.hushed(core.simTime)).toBe(true);
    expect(s.leaving || s.done).toBe(true);
    for (const code of [Intent.createString, Intent.createPulsar, Intent.createSparks, Intent.strikeObject, Intent.setLaw, Intent.abductObject])
      expect(d.drops(code, rec(code, core.simTime, Source.VisitorBase + 5), 0, core.simTime)).toBe(true);
    // Letting go, putting back and healing still pass.
    for (const code of [Intent.deleteObject, Intent.returnObject, Intent.setObjectValue, Intent.releaseObject])
      expect(d.drops(code, rec(code, core.simTime, Source.VisitorBase + 5), 0, core.simTime)).toBe(false);
    // The player is never stopped.
    expect(d.drops(Intent.createString, rec(Intent.createString, core.simTime, Source.Player), 0, core.simTime)).toBe(false);
    run(core, t + BAR + 0.9 * SR);
    expect(d.hushed(core.simTime)).toBe(false);
    // Invaded: arrivals come back on the next roll.
    run(core, core.simTime + 9 * BAR);
    expect(d.count).toBeGreaterThan(0);
  });

  it('a Visitor that has left can no longer plant: an Intent it queued before leaving makes nothing', () => {
    const { core } = make();
    const v = core.visitors.spawn(Visitor.Gardener, core.simTime) as Gardener;
    run(core, core.simTime + 3 * BAR);
    const src = v.source;
    core.intent(Intent.createString, core.simTime + 200, [-0.1, -0.2, -0.15, -0.3], src);
    v.leave();
    run(core, core.simTime + 0.5 * SR);
    expect(visitorMatter(core).filter((m) => m.owner === src && m.kind === Kind.String)).toEqual([]);
    expect(core.visitors.drops(Intent.createPulsar, rec(Intent.createPulsar, core.simTime, src + 1), 0, core.simTime)).toBe(true); // no such Visitor
  });

  it('a Parasite lets go at the Panic: its host gets its units back, and the infection heals at once', () => {
    const { core, wm } = make();
    core.intent(Intent.beginMass, -1, [0.2, 0.1, 0.06], 0, 10);
    core.intent(Intent.releaseMass, -1, [0.2, 0.1, 0.06, 0, 0, 1], 0, 10);
    run(core, core.simTime + 0.2 * SR);
    let host: Body | undefined;
    core.world.forEach((m) => {
      if (m.kind === Kind.Mass) host = m as Body;
    });
    host!.temperature = 1;
    const p = core.visitors.spawn(Visitor.Parasite, core.simTime) as Parasite;
    for (let i = 0; i < 40 && !p.attached; i++) run(core, core.simTime + BAR);
    expect(p.attached).toBe(true);
    run(core, core.simTime + 5 * BAR);
    expect(host!.drained).toBeGreaterThan(0);
    expect(wm.pins.size).toBeGreaterThan(0);
    core.intent(Intent.panic, core.simTime + 10, [], Source.Player);
    run(core, core.simTime + 0.02 * SR);
    expect(p.attached).toBe(false);
    expect(host!.drained).toBe(0);
    expect(wm.pins.size).toBe(0);
    run(core, core.simTime + 2 * BAR);
    expect(core.visitors.count).toBe(0);
  });
});
