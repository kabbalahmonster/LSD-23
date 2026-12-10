/**
 * MIDI in (11 "External controllers": "notes strike objects or create matter; knobs map to the Big Five and
 * Laws. Clock sync comes after that"). Optional and permission-gated: off until the player turns on MIDI IN in
 * Settings, which asks the browser (Web MIDI isn't in Safari: the toggle then says so, and nothing else changes).
 *
 * Everything maps to Intents a finger can already send (rule 11): faster, never more capable.
 *
 *   Note on, pads from C1 (36) up   strike the nth grabbable object in creation order (like the number row),
 *                                    at the note's velocity
 *   Any other note on               a Pulse: across the screen by pitch class, up it by octave
 *   CC 64 (sustain pedal)           Hold while down, release on lift
 *   CC 70–74                         Leash, Crunch, Heat, Threshold, Strangeness
 *   CC 75–78                         Viscosity, Elasticity, gravity strength, reflections
 *
 * All channels (omni). Clock, SysEx and everything else are ignored for now (clock sync is later work).
 * Pure: `message(bytes, t)`; the DOM side is `MidiInput`.
 */
import { Intent, SH } from '../core/protocol';
import { Law, Macro } from '../core/types';
import { grabbableInCreationOrder } from './keys';

export const MIDI = {
  /** First note of the strike pads (C1 in most controllers' numbering, the GM kick). */
  strikeBase: 36,
  /** Most pads that strike (the rest make Pulses). */
  strikePads: 23,
  /** Weakest strike or Pulse a soft note gives. */
  minStrength: 0.2,
  /** Notes mapped up the screen, lowest to highest. */
  lowNote: 24,
  highNote: 108,
  /** Fraction of the screen the note Pulses spread over. */
  spread: 0.8,
  /** CC numbers. */
  sustain: 64,
  macroCC: 70,
  lawCC: 75,
} as const;

/** CC → Macro, in order from MIDI.macroCC (the Big Five). */
export const MIDI_MACROS = [Macro.Leash, Macro.Crunch, Macro.Heat, Macro.Threshold, Macro.Strangeness] as const;
/** CC → Law and its range, in order from MIDI.lawCC. */
export const MIDI_LAWS: readonly { law: number; lo: number; hi: number; step?: number }[] = [
  { law: Law.Viscosity, lo: 0, hi: 1 },
  { law: Law.Elasticity, lo: 0, hi: 1 },
  { law: Law.GravityStrength, lo: 0, hi: 2 },
  { law: Law.Reflections, lo: 0, hi: 8, step: 1 },
];

export interface MidiSink {
  intent(code: number, handle: number, a?: number, b?: number, c?: number, d?: number, e?: number, f?: number): void;
  nextHandle(): number;
  snapshot?(): Float64Array | null;
  /** World size in su (Pulse positions). */
  world(): { w: number; h: number };
  /** A note or knob arrived (wakes the corner glyphs, counts as the first touch). */
  activity?(): void;
}

export class MidiMapper {
  private sustainDown = false;
  private readonly lastCC = new Int16Array(128).fill(-1);
  /** Messages handled (diagnostic). */
  handled = 0;

  constructor(private sink: MidiSink) {}

  /** One MIDI message. Returns true if it did something. */
  message(d: ArrayLike<number>, t = 0): boolean {
    void t;
    if (!d || d.length < 1) return false;
    const st = d[0] & 0xf0;
    if (st === 0x90 && d.length >= 3 && (d[2] & 127) > 0) return this.noteOn(d[1] & 127, d[2] & 127);
    if (st === 0xb0 && d.length >= 3) return this.cc(d[1] & 127, d[2] & 127);
    return false;
  }

  private done(): true {
    this.handled++;
    this.sink.activity?.();
    return true;
  }

  private noteOn(note: number, vel: number): boolean {
    const strength = Math.max(MIDI.minStrength, vel / 127);
    const pad = note - MIDI.strikeBase;
    if (pad >= 0 && pad < MIDI.strikePads) {
      const snap = this.sink.snapshot?.() ?? null;
      if (snap) {
        const ids = grabbableInCreationOrder(snap);
        if (pad < ids.length) {
          this.sink.intent(Intent.strikeObject, this.sink.nextHandle(), ids[pad], strength);
          return this.done();
        }
      }
    }
    const { x, y } = notePosition(note, this.sink.world());
    this.sink.intent(Intent.createPulse, this.sink.nextHandle(), x, y, strength);
    return this.done();
  }

  private cc(n: number, value: number): boolean {
    if (this.lastCC[n] === value) return false;
    this.lastCC[n] = value;
    const v = value / 127;
    if (n === MIDI.sustain) {
      const down = value >= 64;
      if (down === this.sustainDown) return false;
      this.sustainDown = down;
      const snap = this.sink.snapshot?.() ?? null;
      const held = snap && snap[SH.seq] > 0 ? (snap[SH.hold] | 0) !== 0 : !down;
      if (down && !held) this.sink.intent(Intent.hold, this.sink.nextHandle());
      else if (!down) this.sink.intent(Intent.releaseHold, this.sink.nextHandle());
      return this.done();
    }
    const m = n - MIDI.macroCC;
    if (m >= 0 && m < MIDI_MACROS.length) {
      this.sink.intent(Intent.setMacro, this.sink.nextHandle(), MIDI_MACROS[m], v);
      return this.done();
    }
    const l = n - MIDI.lawCC;
    if (l >= 0 && l < MIDI_LAWS.length) {
      const L = MIDI_LAWS[l];
      let x = L.lo + (L.hi - L.lo) * v;
      if (L.step) x = Math.round(x / L.step) * L.step;
      this.sink.intent(Intent.setLaw, this.sink.nextHandle(), L.law, x);
      return this.done();
    }
    return false;
  }
}

/** Where a note's Pulse lands (su): pitch class across, octave up (height sets pitch, 20 §1). */
export function notePosition(note: number, world: { w: number; h: number }): { x: number; y: number } {
  const n = Math.max(MIDI.lowNote, Math.min(MIDI.highNote, note));
  const x = ((note % 12) / 11 - 0.5) * world.w * MIDI.spread;
  const y = ((n - MIDI.lowNote) / (MIDI.highNote - MIDI.lowNote) - 0.5) * world.h * MIDI.spread;
  return { x, y };
}

export type MidiStatus = 'off' | 'waiting' | 'live' | 'absent' | 'denied';


/** DOM side: asks for Web MIDI when enabled, listens to every input, follows hot-plugging. */
export class MidiInput {
  status: MidiStatus = 'off';
  readonly mapper: MidiMapper;
  private access: MIDIAccess | null = null;
  private on = false;
  private readonly listeners = new Set<(s: MidiStatus) => void>();

  constructor(sink: MidiSink) {
    this.mapper = new MidiMapper(sink);
  }

  static available(): boolean {
    return typeof navigator !== 'undefined' && typeof (navigator as Navigator & { requestMIDIAccess?: unknown }).requestMIDIAccess === 'function';
  }

  subscribe(fn: (s: MidiStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private set(s: MidiStatus): void {
    if (s === this.status) return;
    this.status = s;
    for (const l of this.listeners) l(s);
  }

  private handler = (e: MIDIMessageEvent): void => {
    if (this.on && e.data) this.mapper.message(e.data, e.timeStamp);
  };

  private bind(): void {
    const a = this.access;
    if (!a) return;
    let n = 0;
    a.inputs.forEach((i) => {
      i.onmidimessage = this.on ? this.handler : null;
      n++;
    });
    if (this.on) this.set(n > 0 ? 'live' : 'waiting');
  }

  /** Turn MIDI in on (asks permission the first time) or off. */
  enable(on: boolean): void {
    this.on = on;
    if (!on) {
      this.bind();
      this.set('off');
      return;
    }
    if (this.access) {
      this.bind();
      return;
    }
    if (!MidiInput.available()) {
      this.set('absent');
      return;
    }
    this.set('waiting');
    navigator
      .requestMIDIAccess({ sysex: false })
      .then((a) => {
        this.access = a;
        a.onstatechange = () => this.bind();
        this.bind();
      })
      .catch(() => this.set('denied'));
  }

  detach(): void {
    this.enable(false);
    if (this.access) this.access.onstatechange = null;
  }
}
