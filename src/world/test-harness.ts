/** Test helpers for src/world (not shipped code). */
import { Transport } from '../core/transport';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults, encodeLaws, encodeMacros, L, type LawsView, type MacrosView } from '../memory/tables';
import type { RomInstaller } from '../memory/working-memory';

/**
 * World tests run with the PARK law on unless they say otherwise: most of them test parking itself ("space
 * is time"). The shipped default (PARK_DEFAULT) is off; `park: false` gives a test that.
 */
const lawInstallers = (park = true): RomInstaller[] => [installLawDefaults, (rom) => (rom[L.park] = park ? 1 : 0)];
import type { WorldEvent } from '../core/sim-contract';
import { World } from './world';
import { NullGovernor } from './governor-like';
import { SimCore, type SimCoreOptions } from './sim-core';

export const SR = 48000;

export interface Harness {
  world: World;
  tr: Transport;
  wm: WorkingMemory;
  gov: NullGovernor;
  events: WorldEvent[];
  /** Current step start. */
  t: number;
  step: number;
  /** Run steps until t ≥ until. */
  run(until: number): void;
  laws(l: Partial<LawsView>): void;
  macros(m: Partial<MacrosView>): void;
}

export function worldHarness(o: { w?: number; h?: number; bpm?: number; bpb?: number; leash?: number; seed?: number; park?: boolean } = {}): Harness {
  const wm = WorkingMemory.create(lawInstallers(o.park), false);
  const tr = new Transport(SR, o.bpm ?? 120);
  tr.beatsPerBar = o.bpb ?? 4;
  tr.start(0);
  const gov = new NullGovernor();
  gov.leash = o.leash ?? 0.33;
  const world = new World({ transport: tr, mem: wm.mem, w: o.w ?? 1, h: o.h ?? 1, hooks: gov, seed: o.seed ?? 23 });
  const h: Harness = {
    world,
    tr,
    wm,
    gov,
    events: [],
    t: 0,
    step: SR / 60,
    run(until: number) {
      while (h.t < until) {
        const t1 = h.t + h.step;
        world.beginStep(h.t, t1);
        world.step();
        world.events.sort();
        for (let i = 0; i < world.events.count; i++) h.events.push({ ...world.events.at(i) });
        world.flushDead(t1);
        h.t = t1;
      }
    },
    laws(l) {
      encodeLaws(l, (a, b) => wm.writeLegit(a, b));
    },
    macros(m) {
      encodeMacros(m, (a, b) => wm.writeLegit(a, b));
    },
  };
  return h;
}

export function coreHarness(o: Partial<SimCoreOptions> & { leash?: number } = {}): { core: SimCore; gov: NullGovernor; wm: WorkingMemory } {
  const wm = o.wm ?? WorkingMemory.create(lawInstallers(), false);
  let gov!: NullGovernor;
  const core = new SimCore({
    sampleRate: SR,
    wm,
    seed: 23,
    firstVisit: false,
    ...o,
    governor: (g) => {
      gov = new NullGovernor(g);
      gov.record = true;
      if (o.leash !== undefined) gov.leash = o.leash;
      return gov;
    },
  });
  return { core, gov, wm };
}
