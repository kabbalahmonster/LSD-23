import { describe, it, expect } from 'vitest';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { midiToHz } from '../core/units';
import { Role } from '../core/types';
import { romInstallers } from './rom';
import { G, encodeMusic, compileProgression } from './tables';
import { massRegister, pitchFromHeight, pitchInField, snapHz, stringHz, recipeHz, FIELD_LOW_HZ, FIELD_HIGH_HZ, MIN_HZ, type PitchOpts } from './pitch';

// Nursery: A dorian, i7 IV7. A2 = MIDI 45 = 110 Hz.
const mem = () => WorkingMemory.create([installLawDefaults, ...romInstallers()], false).mem;
const o = (leash: number, tideStep = 0, extra: Partial<PitchOpts> = {}): PitchOpts => ({ leash, tideStep, noMelody: false, noChords: false, ...extra });
const hz = (midi: number) => midiToHz(midi);

describe('pitch mapping (23 §Pitch)', () => {
  it('Groove: degree = round(y / 0.1) along the scale from the Tide root', () => {
    const m = mem();
    expect(pitchFromHeight(m, 0, 2, o(0.33))).toBeCloseTo(110, 6);
    expect(pitchFromHeight(m, 0.1, 2, o(0.33))).toBeCloseTo(hz(47), 6); // B
    expect(pitchFromHeight(m, 0.21, 2, o(0.33))).toBeCloseTo(hz(48), 6); // C
    expect(pitchFromHeight(m, 0.7, 2, o(0.33))).toBeCloseTo(hz(57), 6); // an octave up
    expect(pitchFromHeight(m, -0.1, 2, o(0.33))).toBeCloseTo(hz(43), 6); // G below
  });
  it('the Tide root moves the degree origin; the key and scale stay fixed', () => {
    const m = mem();
    // IV7 = D: y = 0 → D3, y = 0.1 → E3 (still A dorian notes).
    expect(pitchFromHeight(m, 0, 2, o(0.33, 1))).toBeCloseTo(hz(50), 6);
    expect(pitchFromHeight(m, 0.1, 2, o(0.33, 1))).toBeCloseTo(hz(52), 6);
  });
  it('Locked (< 0.165): nearest chord tone', () => {
    const m = mem();
    // B (47) → nearest of A C E G is C (48).
    expect(pitchFromHeight(m, 0.1, 2, o(0))).toBeCloseTo(hz(48), 6);
    expect(pitchFromHeight(m, 0, 2, o(0.1))).toBeCloseTo(110, 6);
    // Tide IV7 (D F# A C): y = 0.1 → E → nearest D or F#: tie goes down → D.
    expect(pitchFromHeight(m, 0.1, 2, o(0, 1))).toBeCloseTo(hz(50), 6);
  });
  it('chord tones are chromatic, even outside a pentatonic scale', () => {
    const m = mem();
    encodeMusic({ scale: 7, prog: compileProgression('I'), key: 0 }, (a, b) => (m[a] = b)); // C minorPent with a C major chord
    // y = 0.1 → Eb (minorPent degree 1) → nearest chord tone of C major is E (chromatic) — E4 = 64 at octave 4.
    expect(pitchFromHeight(m, 0.1, 4, o(0))).toBeCloseTo(hz(64), 6);
  });
  it('Drift: lerp(free, allowed, pull) with pull 0.6; Feral: free pitch', () => {
    const m = mem();
    const free = 45 + 12 * (0.13 / 0.1) / 7;
    const allowed = 47;
    expect(pitchFromHeight(m, 0.13, 2, o(1))).toBeCloseTo(hz(free), 6);
    expect(pitchFromHeight(m, 0.13, 2, o(0.66))).toBeCloseTo(hz(free + (allowed - free) * 0.6), 1);
    // one full scale of height is an octave
    expect(pitchFromHeight(m, 0.7, 2, o(1))).toBeCloseTo(220, 6);
  });
  it('noMelody locks lead and bell to root and fifth', () => {
    const m = mem();
    expect(pitchFromHeight(m, 0.1, 4, o(0.33, 0, { noMelody: true }), true)).toBeCloseTo(hz(69), 6);
    expect(pitchFromHeight(m, 0.4, 4, o(0.33, 0, { noMelody: true }), true)).toBeCloseTo(hz(76), 6);
  });
  it('noChords ignores the Tide', () => {
    const m = mem();
    expect(pitchFromHeight(m, 0, 2, o(0.33, 1, { noChords: true }))).toBeCloseTo(110, 6);
  });
  it('Mass register by radius', () => {
    expect([0.02, 0.04, 0.08, 0.14].map(massRegister)).toEqual([1, 0, -1, -2]);
  });
  it('Strings: pitch from length and tension, then snapped the same way', () => {
    const m = mem();
    expect(stringHz(0.5, 0.5)).toBeCloseTo(110, 9);
    expect(stringHz(0.01, 0.5)).toBeCloseTo(1100, 9); // length clamped to 0.05
    const f = stringHz(0.45, 0.5); // 122.2 Hz, midi ≈ 46.8
    expect(snapHz(m, f, o(0.33))).toBeCloseTo(hz(47), 6); // B2
    expect(snapHz(m, f, o(0))).toBeCloseTo(hz(48), 6); // C3 chord tone
    expect(snapHz(m, f, o(1))).toBeCloseTo(f, 6);
  });
  it('recipe roles take the key root at their octave, shifted slightly by height', () => {
    const m = mem();
    expect(recipeHz(m, Role.Kick, 0)).toBeCloseTo(55, 6);
    expect(recipeHz(m, Role.Kick, 0.5)).toBeCloseTo(hz(34), 6);
  });
  it('reads Working Memory every time: a damaged key byte moves the note', () => {
    const m = mem();
    m[G.key] = 0; // C
    expect(pitchFromHeight(m, 0, 2, o(0.33))).toBeCloseTo(hz(36), 6);
  });
});

describe('pitch across an open field (26, N1)', () => {
  it('inside the home tile it is exactly pitchFromHeight, even on the clamps', () => {
    const m = mem();
    for (const half of [0.5, 1.085]) {
      for (let y = -half; y <= half + 1e-9; y += 0.037) {
        for (const oct of [0, 2, 4, 6]) {
          for (const leash of [0.1, 0.33, 0.8]) expect(pitchInField(m, y, oct, o(leash), oct === 4, half)).toBe(pitchFromHeight(m, y, oct, o(leash), oct === 4));
        }
      }
    }
    // A big bass Mass on the home floor still sits on the clamp, as today.
    expect(pitchInField(m, -0.5, 0, o(0.33), false, 0.5)).toBe(MIN_HZ);
  });
  it('outside it, notes stay between E1 and C8 (landscape ±1.5 su, tall portrait ±3.25 su), on the scale', () => {
    const m = mem();
    for (const [home, field] of [[0.5, 1.5], [1.085, 3.255]]) {
      for (let y = -field; y <= field + 1e-9; y += 0.05) {
        if (Math.abs(y) <= home) continue;
        for (const oct of [0, 1, 2, 3, 4, 5, 6]) {
          for (const leash of [0.1, 0.33]) {
            const f = pitchInField(m, y, oct, o(leash), oct >= 4, home);
            expect(f).toBeGreaterThanOrEqual(FIELD_LOW_HZ);
            expect(f).toBeLessThanOrEqual(FIELD_HIGH_HZ);
            // Folded by whole periods: still a note of A dorian (snapping it doesn't move it).
            expect(snapHz(m, f, o(0.33))).toBeCloseTo(f, 6);
          }
        }
      }
    }
  });
  it('higher is still higher across the tiles while it stays in the band', () => {
    const m = mem();
    expect(pitchInField(m, 0.9, 4, o(0.33), false, 0.5)).toBeGreaterThan(pitchInField(m, 0.4, 4, o(0.33), false, 0.5));
    expect(pitchInField(m, -0.9, 4, o(0.33), false, 0.5)).toBeLessThan(pitchInField(m, -0.4, 4, o(0.33), false, 0.5));
  });
});
