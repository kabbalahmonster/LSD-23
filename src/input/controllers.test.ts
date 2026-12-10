/**
 * External controllers (11, 22 "Controller and key mapping"): tilt maths and filtering, gamepad fingers through the
 * real recogniser, gamepad buttons, MIDI notes and knobs. Everything must come out as Intents a finger can send.
 */
import { describe, it, expect } from 'vitest';
import { screenGravity, TiltFilter, TILT, TiltSensor } from './tilt';
import { GamepadMapper, stickVelocity, PAD, B, PAD_FINGER_L, type PadState } from './gamepad';
import { MidiMapper, MIDI, notePosition } from './midi';
import { Recognizer, Phase, type GestureSink } from './recognizer';
import { Intent, SH, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, OF } from '../core/protocol';
import { Kind, Macro, Law, SettingId } from '../core/types';
import { G } from './params';

/** The Intents a touch can produce (gesture recogniser, Action Row, Macro Deck, Laws panel). */
const TOUCH_INTENTS = new Set<number>([
  Intent.createPulse, Intent.createSparks, Intent.beginMass, Intent.growMass, Intent.releaseMass, Intent.beginStream,
  Intent.extendStream, Intent.endStream, Intent.createPulsar, Intent.createString, Intent.beginVoid, Intent.growVoid,
  Intent.endVoid, Intent.strikeObject, Intent.moveObject, Intent.releaseObject, Intent.deleteObject, Intent.beginCrunch,
  Intent.releaseCrunch, Intent.hold, Intent.releaseHold, Intent.stopAll, Intent.reseat, Intent.setMacro, Intent.setLaw,
  Intent.roll, Intent.captureBars, Intent.cancelGesture, Intent.contact, Intent.dialPulsar, Intent.setObjectValue,
]);

const near = (a: number, b: number, e = 1e-9): boolean => Math.abs(a - b) <= e;

describe('tilt', () => {
  it('projects real gravity onto the screen, for every screen orientation', () => {
    const g = screenGravity(90, 0, 0); // upright portrait
    expect(near(g.x, 0) && near(g.y, -1)).toBe(true);
    const flat = screenGravity(0, 0, 0); // on the table
    expect(Math.hypot(flat.x, flat.y)).toBeLessThan(1e-9);
    const right = screenGravity(0, 30, 0); // flat, right edge down
    expect(right.x).toBeCloseTo(0.5, 9);
    expect(right.y).toBeCloseTo(0, 9);
    const back = screenGravity(30, 0, 0); // top raised a little: things fall to the bottom
    expect(back.y).toBeCloseTo(-0.5, 9);
    // Landscape, top of the device to the left (angle 90): the device's left edge is the floor.
    const land = screenGravity(0, -90, 90);
    expect(land.x).toBeCloseTo(0, 9);
    expect(land.y).toBeCloseTo(-1, 9);
    for (const a of [0, 90, 180, 270]) for (const b of [-170, -45, 0, 60, 170]) for (const c of [-89, 0, 45]) {
      const v = screenGravity(b, c, a);
      expect(Math.hypot(v.x, v.y)).toBeLessThanOrEqual(1 + 1e-9);
    }
    const bad = screenGravity(NaN, 0, 0);
    expect(bad).toEqual({ x: 0, y: -1 });
  });

  it('smooths and throttles: at most maxHz updates, only on a real change', () => {
    const f = new TiltFilter();
    let sent = 0;
    for (let i = 0; i < 600; i++) if (f.push(60 + 20 * Math.sin(i / 30), 10, 0, i * (1000 / 120))) sent++;
    expect(sent).toBeLessThanOrEqual(Math.ceil(5 * TILT.maxHz) + 1);
    expect(sent).toBeGreaterThan(10);
    const still = new TiltFilter();
    let n = 0;
    for (let i = 0; i < 240; i++) if (still.push(90, 0, 0, i * 16)) n++;
    expect(n).toBe(1);
    expect(still.push(NaN, 0, 0, 5000)).toBe(false);
  });

  it('sends Intent.setSetting(tilt, x, y), nothing else; with no sensor the API reports absent', () => {
    const t = new TiltSensor();
    const got: number[][] = [];
    t.attach({ intent: (code, _h, a, b, c) => void got.push([code, a ?? 0, b ?? 0, c ?? 0]) });
    t.request(); // Node: no window, so no sensor
    expect(t.status).toBe('absent');
    for (const g of got) {
      expect(g[0]).toBe(Intent.setSetting);
      expect(g[1]).toBe(SettingId.tilt);
    }
  });
});

describe('gamepad', () => {
  function pad(o: { axes?: number[]; down?: number[]; lt?: number; rt?: number } = {}): PadState {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: (o.down ?? []).includes(i), value: (o.down ?? []).includes(i) ? 1 : 0 }));
    buttons[B.LT].value = o.lt ?? 0;
    buttons[B.RT].value = o.rt ?? 0;
    return { axes: o.axes ?? [0, 0, 0, 0], buttons };
  }
  function rig(snap: Float64Array | null = null) {
    const out: number[][] = [];
    let h = 0;
    const sink: GestureSink = { intent: (code, _h, ...f) => void out.push([code, ...(f as number[])]), contact: () => {}, inspect: () => {} };
    const rec = new Recognizer(sink, { width: 800, height: 600, hitTest: () => false, nextHandle: () => ++h });
    const deck: number[] = [];
    const gp = new GamepadMapper(rec, {
      intent: (code, _h, ...f) => void out.push([code, ...(f as number[])]),
      nextHandle: () => ++h,
      snapshot: () => snap,
      toggleDeck: () => deck.push(1),
    }, 800, 600);
    return { out, rec, gp, deck };
  }
  const codes = (out: number[][]): number[] => out.map((o) => o[0]);

  it('stick dead zone and curve', () => {
    expect(stickVelocity(0.1, 0.1)).toEqual({ x: 0, y: 0 });
    const full = stickVelocity(1, 0);
    expect(full.x).toBeCloseTo(PAD.speed, 6);
    expect(stickVelocity(NaN, 0)).toEqual({ x: 0, y: 0 });
  });

  it('A tapped is a finger tap: a Pulse through the recogniser, at the left cursor', () => {
    const { out, rec, gp } = rig();
    let t = 1000;
    gp.update(pad({ down: [B.A] }), t);
    rec.tick((t += 16));
    gp.update(pad({ down: [B.A] }), (t += 16));
    gp.update(pad(), (t += 16));
    rec.tick((t += 400));
    const p = out.find((o) => o[0] === Intent.createPulse);
    expect(p).toBeTruthy();
    expect(p![1]).toBeCloseTo((800 * 0.35 - 400) / 600, 6);
  });

  it('A held is a Mass that grows; the stick drags the finger', () => {
    const { out, rec, gp } = rig();
    let t = 1000;
    for (let i = 0; i < 60; i++) {
      gp.update(pad({ down: [B.A] }), (t += 16));
      rec.tick(t);
    }
    gp.update(pad(), (t += 16));
    expect(codes(out)).toContain(Intent.beginMass);
    expect(codes(out)).toContain(Intent.releaseMass);
    expect(rec.pointers.some((p) => p.id === PAD_FINGER_L && p.phase !== Phase.Free)).toBe(false);
  });

  it('LB and RB together, cursors apart, make a String: two fingers on one controller', () => {
    const { out, rec, gp } = rig();
    let t = 1000;
    gp.update(pad({ down: [B.LB, B.RB] }), (t += 16));
    for (let i = 0; i < 20; i++) {
      gp.update(pad({ down: [B.LB, B.RB] }), (t += 16));
      rec.tick(t);
    }
    gp.update(pad(), (t += 16));
    expect(codes(out)).toContain(Intent.createString);
  });

  it('buttons: Sparks, Pulsar, Void, Dice, Reseat, Hold twice = stop, Big Crunch, deck', () => {
    const { out, gp, deck } = rig();
    let t = 1000;
    const press = (b: number, holdMs = 16) => {
      gp.update(pad({ down: [b] }), (t += 16));
      if (holdMs > 16) gp.update(pad({ down: [b] }), (t += holdMs));
      gp.update(pad(), (t += 16));
    };
    press(B.X);
    press(B.Y);
    press(B.B, 600);
    press(B.Up);
    press(B.Left);
    press(B.Down, 400);
    press(B.Right);
    press(B.Start);
    press(B.Start);
    const c = codes(out);
    for (const k of [Intent.createSparks, Intent.createPulsar, Intent.beginVoid, Intent.growVoid, Intent.endVoid, Intent.roll, Intent.reseat, Intent.beginCrunch, Intent.releaseCrunch, Intent.hold, Intent.stopAll]) expect(c).toContain(k);
    expect(deck.length).toBe(1);
    for (const k of c) expect(TOUCH_INTENTS.has(k)).toBe(true);
  });

  it('triggers swell Crunch and Heat up from where they are, and back on release', () => {
    const snap = new Float64Array(SNAP_SIZE);
    snap[SH.seq] = 1;
    snap[SH.crunch] = 0.3;
    snap[SH.heat] = 0.5;
    const { out, gp } = rig(snap);
    let t = 0;
    gp.update(pad({ lt: 1 }), (t += 16));
    gp.update(pad({ lt: 1, rt: 0.5 }), (t += 16));
    gp.update(pad(), (t += 16));
    const crunch = out.filter((o) => o[0] === Intent.setMacro && o[1] === Macro.Crunch).map((o) => o[2]);
    const heat = out.filter((o) => o[0] === Intent.setMacro && o[1] === Macro.Heat).map((o) => o[2]);
    expect(crunch[0]).toBeCloseTo(1, 6);
    expect(crunch[crunch.length - 1]).toBeCloseTo(0.3, 6);
    expect(heat[0]).toBeCloseTo(0.75, 6);
    expect(heat[heat.length - 1]).toBeCloseTo(0.5, 6);
  });

  it('unplugging mid-gesture lets everything go', () => {
    const { out, rec, gp } = rig();
    let t = 1000;
    for (let i = 0; i < 30; i++) {
      gp.update(pad({ down: [B.A, B.B, B.Down] }), (t += 16));
      rec.tick(t);
    }
    gp.update(null, (t += 16));
    const c = codes(out);
    expect(c).toContain(Intent.releaseMass);
    expect(c).toContain(Intent.endVoid);
    expect(c).toContain(Intent.releaseCrunch);
    void G;
  });
});

describe('MIDI', () => {
  function rig(objects = 0) {
    const snap = new Float64Array(SNAP_SIZE);
    snap[SH.seq] = 1;
    snap[SH.objectCount] = objects;
    for (let i = 0; i < objects; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      snap[o + OF.id] = 10 + i;
      snap[o + OF.kind] = Kind.Mass;
    }
    const out: number[][] = [];
    let h = 0;
    const m = new MidiMapper({ intent: (code, _h, ...f) => void out.push([code, ...(f as number[])]), nextHandle: () => ++h, snapshot: () => snap, world: () => ({ w: 1.6, h: 1 }) });
    return { m, out, snap };
  }

  it('pads strike objects in creation order at their velocity; other notes make Pulses; note off does nothing', () => {
    const { m, out } = rig(3);
    m.message([0x99, MIDI.strikeBase + 1, 127]);
    m.message([0x90, MIDI.strikeBase + 2, 32]);
    m.message([0x90, MIDI.strikeBase + 5, 100]); // no 6th object: a Pulse
    m.message([0x90, 72, 64]);
    m.message([0x80, 72, 0]);
    m.message([0x90, 72, 0]); // running-status note off
    expect(out[0]).toEqual([Intent.strikeObject, 11, 1]);
    expect(out[1][0]).toBe(Intent.strikeObject);
    expect(out[1][1]).toBe(12);
    expect(out[1][2]).toBeCloseTo(32 / 127, 6);
    expect(out[2][0]).toBe(Intent.createPulse);
    expect(out[3][0]).toBe(Intent.createPulse);
    expect(out.length).toBe(4);
  });

  it('higher notes land higher on screen, all inside it', () => {
    const w = { w: 1.6, h: 1 };
    expect(notePosition(84, w).y).toBeGreaterThan(notePosition(48, w).y);
    for (let n = 0; n < 128; n++) {
      const p = notePosition(n, w);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(0.8);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(0.5);
    }
  });

  it('knobs drive the Big Five and the Laws; the sustain pedal is Hold', () => {
    const { m, out } = rig();
    m.message([0xb0, MIDI.macroCC + 2, 127]);
    m.message([0xb0, MIDI.macroCC + 2, 127]); // repeat: ignored
    m.message([0xb0, MIDI.lawCC + 3, 64]);
    m.message([0xb0, MIDI.lawCC + 2, 127]);
    m.message([0xb0, MIDI.sustain, 127]);
    m.message([0xb0, MIDI.sustain, 0]);
    expect(out[0]).toEqual([Intent.setMacro, Macro.Heat, 1]);
    expect(out[1]).toEqual([Intent.setLaw, Law.Reflections, 4]);
    expect(out[2]).toEqual([Intent.setLaw, Law.GravityStrength, 2]);
    expect(out[3][0]).toBe(Intent.hold);
    expect(out[4][0]).toBe(Intent.releaseHold);
    expect(out.length).toBe(5);
  });

  it('garbage, clock and SysEx are ignored; every output is a touch Intent', () => {
    const { m, out } = rig(2);
    m.message([]);
    m.message([0xf8]);
    m.message([0xf0, 1, 2, 3, 0xf7]);
    m.message([0x90]);
    for (let i = 0; i < 2000; i++) m.message([(i * 37) & 255, (i * 13) & 255, (i * 7) & 255]);
    for (const o of out) expect(TOUCH_INTENTS.has(o[0])).toBe(true);
    for (const o of out) for (const v of o) expect(Number.isFinite(v)).toBe(true);
  });
});
