/**
 * Stream energies over the real Governor → ring → host path, on every sound chip and for every energy
 * (27-stream-energies.md, D60; 24 §Offline renders). Each energy is patch and articulation data, so every chip
 * must play it without energy-specific code: the render is valid (finite, under the limiter's ceiling), the
 * Stream's lead isn't silent, contacts sound through the normal path, units are conserved and nothing leaks
 * after the Panic. Whether each energy *sounds* like fire, lightning or acid is the owner's checkpoint (E3).
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder, CEILING } from '../../tools/crawler/harness';
import { Evt, EnergyAct } from '../core/protocol';
import { Energy, ENERGY_NAMES, Role, SoundChipId } from '../core/types';
import { SOUND_CHIPS } from '../chips/sound';

const NAMES = Object.fromEntries(Object.entries(SoundChipId).filter(([, v]) => typeof v === 'number').map(([k, v]) => [v, k]));

/** A scene with Masses, a String, Sparks and a Pulsar; two Streams of `energy` drawn across them; a Panic at the end. */
function script(energy: number) {
  const s = new ScriptBuilder();
  s.tap(0, 0.1, 0.1);
  s.pulsar(0.5, 0, -0.35);
  s.mass(1, -0.2, 0.05, 0.05);
  s.mass(1.5, 0.15, 0.1, 0.04);
  s.mass(2, 0.05, -0.15, 0.03);
  s.string(2.5, -0.3, 0.25, 0.3, 0.25);
  s.sparks(3, 0.2, -0.2, -0.3, 0.2, 3);
  const path: [number, number][] = [];
  for (let i = 0; i <= 24; i++) path.push([-0.35 + i * 0.03, 0.08 + 0.12 * Math.sin(i / 3)]);
  path[0] = [path[0][0], path[0][1], energy] as unknown as [number, number]; // beginStream p2 = energy
  s.stream(4, path, 0.25);
  const back = path.slice().reverse().map(([x, y]) => [x, y - 0.1] as [number, number]);
  back[0] = [back[0][0], back[0][1], energy] as unknown as [number, number];
  s.stream(11, back, 0.2);
  s.panic(18);
  return s.build();
}

describe.each(Object.keys(SOUND_CHIPS).map(Number))('Stream energies on sound chip %i', (chip) => {
  it.each([Energy.Plasma, Energy.Fire, Energy.Lightning, Energy.Acid])(`${NAMES[chip]}: energy %i renders valid, audible and conserved`, (energy) => {
    const h = new Harness({ slot: 5, chip, keepAudio: true, log: false });
    const r = h.run(script(energy), 6, 3);
    const lead = r.rolePeak[Role.Lead];
    const contacts = r.events.get(Evt.energy) ?? 0;
    console.log(`[energy] ${NAMES[chip]} ${ENERGY_NAMES[energy]}: lead peak ${lead.toFixed(3)}, out peak ${r.peak.toFixed(3)}, ${r.lufs.toFixed(1)} LUFS, energy events ${contacts}`);
    expect(r.exceptions).toEqual([]);
    expect(r.nonFinite).toBe(0);
    expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6); // the limiter is untouched (rule 10)
    expect(r.lufs).toBeGreaterThan(-50); // not silent
    expect(lead).toBeGreaterThan(0.005); // the Stream's own voice sounds
    expect(r.conservationFailures).toBe(0); // rule 7
    expect(r.sustainViolations).toBe(0);
    expect(r.lostVoices).toBe(0);
    expect(r.unitsAtEnd).toBe(0); // everything an energy destroyed gave its units back; the Panic cleared the rest
    expect(r.governorVoicesAtEnd).toBe(0);
    if (energy !== Energy.Plasma) expect(contacts).toBeGreaterThan(0); // it touched the scene, through the normal path
    else expect(contacts).toBe(0);
  }, 60_000);
});

void EnergyAct;
