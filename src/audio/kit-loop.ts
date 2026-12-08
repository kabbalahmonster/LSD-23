/**
 * The H1 kit loop: a 16-step groove at 124 BPM in A dorian, written as the requests the Governor
 * would send (Claim / Strike / Sustain / Release), so the lab page and the render tests play the
 * product's real socket path. Also the 8-step Pressure demo.
 *
 * Voice ids here are arbitrary positive "object ids" in their own range (1000+).
 */
import type { RequestWriter } from '../core/sim-contract';
import { Role, Tier } from '../core/types';

export const LOOP_BPM = 124;
export const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
/** A dorian: A B C D E F# G. */
export const A_DORIAN = [0, 2, 3, 5, 7, 9, 10];
/** Scale degree (can be negative/beyond 7) → MIDI note from a root MIDI note. */
export const degree = (root: number, d: number): number => {
  const o = Math.floor(d / 7);
  const i = ((d % 7) + 7) % 7;
  return root + 12 * o + A_DORIAN[i];
};

export const ANCHOR_ID = 1000;
export const HAT_ID = 1001;
export const BASS_ID = 1002;
export const PLUCK_ID = 1003;

/** Pitches the Governor would send for unpitched/recipe roles (Hz). */
export const RECIPE_HZ: Record<number, number> = {
  [Role.Kick]: 55,
  [Role.Snare]: 196,
  [Role.Hat]: 520,
  [Role.Tom]: 130,
  [Role.Clang]: 392,
};

export interface LoopState {
  /** Next step to schedule (absolute step count). */
  step: number;
  /** Frame of step 0. */
  origin: number;
  /** Tap-Pulse id counter. */
  nextId: number;
  started: boolean;
}

export const newLoopState = (origin: number): LoopState => ({ step: 0, origin, nextId: 2000, started: false });

export const stepFrames = (sr: number, bpm = LOOP_BPM): number => (sr * 60) / bpm / 4;

const KICK = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
const HAT = [0.32, 0.22, 0.8, 0.22, 0.32, 0.22, 0.8, 0.3, 0.32, 0.22, 0.8, 0.22, 0.32, 0.42, 0.8, 0.22];
// Bass riff (A2 = MIDI 45), degrees of A dorian from A2, −99 = rest.
const BASS = [0, -99, -99, 0, -99, -99, 2, -99, 0, -99, -1, 0, -99, -99, -3, -99];
// Bell answers (degrees from A5 = MIDI 81) per bar of a 4-bar phrase.
const BELL: number[][] = [
  [-99, -99, -3, -99, -99, -99, -99, 0, -99, -99, -99, -99, -99, -99, -2, -99],
  [-99, -99, -3, -99, -99, -99, -99, 1, -99, -99, -99, -99, -99, -99, -1, -99],
  [-99, -99, -3, -99, -99, -99, -99, 0, -99, -99, 2, -99, -99, -99, -2, -99],
  [-99, -99, -5, -99, -99, -99, -99, -3, -99, -99, -99, -99, -99, -99, -99, -99],
];
// Pluck (String) arpeggio, degrees from A3 (MIDI 57).
const PLUCK = [-99, 4, -99, -99, -99, -99, -99, -99, -99, 6, -99, -99, 4, -99, -99, -99];

export interface LoopOptions {
  /** Which parts play (all on by default). */
  parts?: Partial<Record<'kick' | 'snare' | 'hat' | 'bass' | 'bell' | 'pluck' | 'tom', boolean>>;
  bpm?: number;
  /** Tier override for every non-Keeper claim (audition the groove at Thin/Medium/Full). */
  tier?: Tier;
}

/** Claim the loop's held voices (anchor Keeper, hat group, Mass bass, String pluck). */
export function startLoop(w: RequestWriter, st: LoopState, tier?: Tier): void {
  const t = st.origin;
  w.claim(t, ANCHOR_ID, Tier.Keeper, 1, Role.Kick, true, false);
  w.claim(t, HAT_ID, tier ?? Tier.Medium, 0.4, Role.Hat, false, false);
  w.claim(t, BASS_ID, tier ?? Tier.Full, 0.7, Role.Bass, false, false);
  w.sustain(t, BASS_ID, midi(45), 0.05, 0.2, -0.1, 0);
  w.claim(t, PLUCK_ID, tier ?? Tier.Medium, 0.5, Role.Pluck, false, false);
  w.sustain(t, PLUCK_ID, midi(57), 0, 0.2, 0.35, 0);
  st.started = true;
}

export function stopLoop(w: RequestWriter, time: number): void {
  for (const id of [ANCHOR_ID, HAT_ID, BASS_ID, PLUCK_ID]) w.release(time, id);
}

/** Schedule every step whose time is before `until` (frames). */
export function scheduleLoop(w: RequestWriter, st: LoopState, sr: number, until: number, opts: LoopOptions = {}): void {
  const p = { kick: true, snare: true, hat: true, bass: true, bell: true, pluck: true, tom: true, ...opts.parts };
  const sf = stepFrames(sr, opts.bpm ?? LOOP_BPM);
  if (!st.started) startLoop(w, st, opts.tier);
  for (;;) {
    const t = st.origin + st.step * sf;
    if (t >= until) return;
    const s = st.step % 16;
    const bar = Math.floor(st.step / 16) % 4;
    const fill = bar === 3 && s >= 12;
    if (p.kick && KICK[s]) w.strike(t, ANCHOR_ID, Role.Kick, RECIPE_HZ[Role.Kick], 0.95, 0, false);
    if (p.snare && SNARE[s]) w.strike(t, ANCHOR_ID, Role.Snare, RECIPE_HZ[Role.Snare], 0.85, 0.05, false);
    if (p.hat) w.strike(t, HAT_ID, Role.Hat, RECIPE_HZ[Role.Hat], HAT[s], 0.3, false);
    if (p.bass && BASS[s] !== -99 && !fill) {
      const hz = midi(degree(45, BASS[s]));
      w.sustain(t, BASS_ID, hz, 0.05, 0.2, -0.1, 0);
      w.strike(t, BASS_ID, Role.Bass, hz, s === 0 ? 0.95 : 0.75, -0.1, false);
    }
    if (p.tom && fill && s >= 13) {
      const id = st.nextId++;
      w.claim(t, id, opts.tier ?? Tier.Medium, 0.5, Role.Tom, false, false);
      w.strike(t, id, Role.Tom, RECIPE_HZ[Role.Tom] * [1.5, 1.25, 1][s - 13], 0.7, (s - 14) * 0.4, false);
    }
    if (p.bell && BELL[bar][s] !== -99) {
      const id = st.nextId++;
      w.claim(t, id, opts.tier ?? Tier.Medium, 0.5, Role.Bell, false, false);
      w.strike(t, id, Role.Bell, midi(degree(81, BELL[bar][s])), 0.6, ((s % 5) - 2) * 0.25, false, 1.2);
    }
    if (p.pluck && PLUCK[s] !== -99) w.strike(t, PLUCK_ID, Role.Pluck, midi(degree(57, PLUCK[s] + (bar === 2 ? 1 : 0))), 0.55, 0.35, false);
    st.step++;
  }
}

/**
 * Pressure demo, step k (0..7): piles voices on. Each step adds more Masses (bass), Streams (lead),
 * Sparks (hats) and Pulsars (bell pings). Returns the ids it claimed (so the caller can release).
 */
export function pressureStep(w: RequestWriter, time: number, k: number, idBase: number): number[] {
  const ids: number[] = [];
  const add = (role: Role, tier: Tier, hz: number, lvl: number, pan: number) => {
    const id = idBase + ids.length;
    ids.push(id);
    w.claim(time, id, tier, 0.3, role, false, false);
    w.sustain(time, id, hz, lvl, 0.3, pan, 0);
    w.strike(time, id, role, hz, 0.6, pan, false);
  };
  const n = 3 + k; // 3 + 4 + … + 10 = 52 voices by the last step: Thin → Share → Crush
  for (let i = 0; i < n; i++) {
    const d = (k * 3 + i * 2) % 9;
    if (i % 3 === 0) add(Role.Bass, Tier.Full, midi(degree(45, d - 4)), 0.06, (i % 5) * 0.4 - 0.8);
    else if (i % 3 === 1) add(Role.Lead, Tier.Full, midi(degree(69, d)), 0.12, (i % 5) * 0.4 - 0.8);
    else add(Role.Pad, Tier.Medium, midi(degree(57, d)), 0.1, (i % 5) * 0.4 - 0.8);
  }
  return ids;
}
