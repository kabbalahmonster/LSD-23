/**
 * Pitch mapping (23 §Pitch). Pure and allocation-free; reads the scale, key and progression from
 * Working Memory on every call (through the safe decoders), so damaged tables really change notes.
 *
 * All intermediate pitches are MIDI note numbers (float). Hz only at the end.
 */
import { Role } from '../core/types';
import { midiToHz } from '../core/units';
import { G, LP, chordIntervals, chordRoot, decInterval, decKey, decProgLen, decScale, decScaleLen, leashCurve, scaleAddr } from './tables';

/** Below this Leash: nearest chord tone. */
export const LEASH_CHORD_BELOW = 0.165;
/** Up to this Leash: nearest allowed note; above it, lerp toward free pitch with the pull curve. */
export const LEASH_SCALE_UPTO = 0.33;
/** Pitch clamp (Hz). Tuned: keeps a big Mass on a low key out of the infrasonic. */
export const MIN_HZ = 27.5;
export const MAX_HZ = 12000;

/** Base octave per role (23 §Units). Kick/snare/tom are recipe pitch near these; hat/clang unpitched-high. */
export const BASE_OCTAVE: readonly number[] = [
  1, // kick
  3, // snare
  8, // hat
  2, // tom
  5, // clang
  2, // bass
  4, // lead
  4, // pad
  4, // pluck
  5, // bell
];
/** Roles that go through the scale. Others use recipe pitch shifted slightly by height. */
export const PITCHED: readonly boolean[] = [false, false, false, false, false, true, true, true, true, true];
/** Recipe-pitch roles: semitones of shift per su of height ("slightly"). Tuned. */
export const RECIPE_SEMITONES_PER_SU = 2;

/** Register by radius for Masses (23 §Units). */
export function massRegister(radius: number): number {
  if (radius < 0.03) return 1;
  if (radius < 0.06) return 0;
  if (radius <= 0.1) return -1;
  return -2;
}

/** A decoded scale (offsets from the key, n tones, period in semitones). */
export class ScaleView {
  readonly offsets = new Int16Array(13);
  n = 7;
  period = 12;
  load(mem: Uint8Array, scale: number): this {
    const a = scaleAddr(scale);
    const n = decScaleLen(mem[a]);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      this.offsets[i] = acc;
      acc += decInterval(mem[a + 1 + i]);
    }
    this.n = n;
    this.period = acc; // ≥ n ≥ 1
    return this;
  }
}

/** The scale tone `degree` steps along the scale from the tone at or below the Tide root. */
export function degreeMidi(sv: ScaleView, keyBase: number, tideRoot: number, degree: number): number {
  const r = ((tideRoot % sv.period) + sv.period) % sv.period;
  let j = 0;
  for (let i = 1; i < sv.n; i++) if (sv.offsets[i] <= r) j = i;
  const idx = j + Math.round(degree);
  const oct = Math.floor(idx / sv.n);
  const k = idx - oct * sv.n;
  return keyBase + sv.offsets[k] + oct * sv.period;
}

/** Nearest scale tone to `midi` (ties go down). */
export function nearestScaleMidi(sv: ScaleView, keyBase: number, midi: number): number {
  const rel = midi - keyBase;
  const o0 = Math.floor(rel / sv.period);
  let best = keyBase;
  let bestD = Infinity;
  for (let o = o0 - 1; o <= o0 + 1; o++) {
    for (let k = 0; k < sv.n; k++) {
      const v = keyBase + sv.offsets[k] + o * sv.period;
      const d = Math.abs(v - midi);
      if (d < bestD - 1e-9) {
        bestD = d;
        best = v;
      }
    }
  }
  return best;
}

const CT = new Int8Array(4);
/** Nearest chord tone (computed chromatically, 12-semitone octave) to `midi`. */
export function nearestChordMidi(chordRootMidi: number, chordByte: number, midi: number): number {
  const n = chordIntervals(chordByte, CT);
  return nearestOf(chordRootMidi, CT, n, midi);
}
const RF = new Int8Array([0, 7]);
/** noMelody: nearest root or fifth. */
export function nearestRootFifth(rootMidi: number, midi: number): number {
  return nearestOf(rootMidi, RF, 2, midi);
}
function nearestOf(root: number, iv: Int8Array, n: number, midi: number): number {
  const o0 = Math.floor((midi - root) / 12);
  let best = root;
  let bestD = Infinity;
  for (let o = o0 - 1; o <= o0 + 1; o++)
    for (let k = 0; k < n; k++) {
      const v = root + iv[k] + o * 12;
      const d = Math.abs(v - midi);
      if (d < bestD - 1e-9) {
        bestD = d;
        best = v;
      }
    }
  return best;
}

/** The Leash rule: chord tone below 0.165, allowed note to 0.33, then lerp(free, allowed, pull). */
export function leashPitch(allowed: number, free: number, chord: number, leash: number, pull: number): number {
  if (leash < LEASH_CHORD_BELOW) return chord;
  if (leash <= LEASH_SCALE_UPTO + 0.5 / 255) return allowed;
  return free + (allowed - free) * pull;
}

export function clampHz(hz: number): number {
  if (!Number.isFinite(hz)) return 220;
  return hz < MIN_HZ ? MIN_HZ : hz > MAX_HZ ? MAX_HZ : hz;
}

export interface PitchOpts {
  leash: number;
  /** Tide step index (Governor state). */
  tideStep: number;
  noMelody: boolean;
  noChords: boolean;
}

/** Current chord byte for a Tide step (noChords: Tide ignored → first chord). */
export function chordAt(mem: Uint8Array, tideStep: number, noChords: boolean): number {
  const n = decProgLen(mem[G.progLen]);
  const s = noChords ? 0 : ((tideStep % n) + n) % n;
  return mem[G.prog + s];
}

const SV = new ScaleView();

/** Pitch of a pitched role from height (degree = round(y / 0.1)), with octave = base + register. */
export function pitchFromHeight(mem: Uint8Array, y: number, octave: number, o: PitchOpts, lead = false): number {
  const key = decKey(mem[G.key]);
  SV.load(mem, decScale(mem[G.scale]));
  const chord = chordAt(mem, o.tideStep, o.noChords);
  const tideRoot = chordRoot(chord);
  const keyBase = 12 * (octave + 1) + key;
  const rootMidi = keyBase + tideRoot;
  const yy = Number.isFinite(y) ? y : 0;
  let allowed = degreeMidi(SV, keyBase, tideRoot, Math.round(yy / 0.1));
  if (lead && o.noMelody) allowed = nearestRootFifth(rootMidi, allowed);
  const free = rootMidi + (12 * (yy / 0.1)) / SV.n;
  const chordTone = lead && o.noMelody ? allowed : nearestChordMidi(rootMidi, chord, allowed);
  const pull = leashCurve(mem, LP.pull, o.leash);
  return clampHz(midiToHz(leashPitch(allowed, free, chordTone, o.leash, pull)));
}

/**
 * Navigable space (26, N1): the open field is one keyboard, so height keeps rising across the tiles above and below
 * Home (owner/lead decision, Session 8). Three home screens tall that's ±15 degrees in landscape (±26 in a tall
 * portrait field), which would push big bass Masses onto the 27.5 Hz clamp (inaudible on a phone) and Bells to the
 * 12 kHz clamp. So OUTSIDE the home tile only, a note that would fall below FIELD_LOW_HZ or above FIELD_HIGH_HZ is
 * moved by whole scale periods (the same degree one period up or down) until it's inside. Inside the home tile
 * (|y| ≤ homeHalfH) it's exactly pitchFromHeight: the closed field, and Home, sound as today.
 */
export const FIELD_LOW_HZ = 41.2; // E1: the bottom of a bass guitar
export const FIELD_HIGH_HZ = 4186; // C8: the top of a piano

export function pitchInField(mem: Uint8Array, y: number, octave: number, o: PitchOpts, lead: boolean, homeHalfH: number): number {
  let hz = pitchFromHeight(mem, y, octave, o, lead);
  if (!(Math.abs(y) > homeHalfH)) return hz;
  SV.load(mem, decScale(mem[G.scale]));
  const step = SV.n * 0.1; // one scale period of height
  let yy = y;
  for (let i = 0; i < 16 && hz < FIELD_LOW_HZ; i++) {
    yy += step;
    hz = pitchFromHeight(mem, yy, octave, o, lead);
  }
  for (let i = 0; i < 16 && hz > FIELD_HIGH_HZ; i++) {
    yy -= step;
    hz = pitchFromHeight(mem, yy, octave, o, lead);
  }
  return hz;
}

/** Snap a free frequency (Strings: from length and tension) the same way. */
export function snapHz(mem: Uint8Array, hz: number, o: PitchOpts): number {
  const f = clampHz(hz);
  const midi = 69 + 12 * Math.log2(f / 440);
  const key = decKey(mem[G.key]);
  SV.load(mem, decScale(mem[G.scale]));
  const chord = chordAt(mem, o.tideStep, o.noChords);
  const rootMidi = key + chordRoot(chord);
  const allowed = nearestScaleMidi(SV, key, midi);
  const chordTone = nearestChordMidi(rootMidi, chord, midi);
  const pull = leashCurve(mem, LP.pull, o.leash);
  return clampHz(midiToHz(leashPitch(allowed, midi, chordTone, o.leash, pull)));
}

/** String pitch from length and tension (22 §Strings). */
export function stringHz(length: number, tension: number): number {
  const len = Math.max(0.05, Number.isFinite(length) ? length : 0.05);
  const t = Math.min(1, Math.max(0, Number.isFinite(tension) ? tension : 0.5));
  return 110 * (0.5 / len) * Math.pow(2, t - 0.5);
}

/** Recipe pitch for unpitched roles: the key's root at the role's octave, shifted slightly by height. */
export function recipeHz(mem: Uint8Array, role: Role, y: number): number {
  const key = decKey(mem[G.key]);
  const yy = Math.max(-1, Math.min(1, Number.isFinite(y) ? y : 0));
  return clampHz(midiToHz(12 * (BASE_OCTAVE[role] + 1) + key + yy * RECIPE_SEMITONES_PER_SU));
}

/** Root of the current key at an octave, Hz (Wake Chord). */
export function keyRootHz(mem: Uint8Array, octave: number): number {
  return midiToHz(12 * (octave + 1) + decKey(mem[G.key]));
}
