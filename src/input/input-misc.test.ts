import { describe, it, expect } from 'vitest';
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_SIZE, Intent, IF, TF, INTENT_SLOT, TOUCH_SLOT, CK, CLOCK_I32, CLOCK_F64 } from '../core/protocol';
import { Kind, Flag } from '../core/types';
import { SpscRing, SharedBlock } from '../core/channels';
import { hitTestSnapshot, newHit, hitPad, countGrabbable } from './hittest';
import { KeyController, KEY_MAP, hoverInfo, grabbableInCreationOrder } from './keys';
import { createHaptics, HAPTIC } from './haptics';
import { IntentWriter } from './intents';

const W = 400;
const H = 800; // short side 400 px = 1 su

function snapWith(objs: Array<Partial<Record<keyof typeof OF, number>> & { e?: number[] }>): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = 1;
  s[SH.objectCount] = objs.length;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.anchorId] = -1;
  objs.forEach((ob, i) => {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    for (const [k, v] of Object.entries(ob)) if (k !== 'e') s[o + OF[k as keyof typeof OF]] = v as number;
    (ob.e ?? []).forEach((v, j) => (s[o + OF.e0 + j] = v));
  });
  return s;
}

describe('hit areas', () => {
  it('visible radius + 20 px; shrinks to + 8 px with more than 12 grabbables', () => {
    const mass = { id: 1, kind: Kind.Mass, x: 0, y: 0, radius: 0.05 }; // 20 px
    const s = snapWith([mass]);
    const out = newHit();
    expect(hitTestSnapshot(s, 200 + 40, 400, W, H, out)).toBe(true); // 20 + 20
    expect(hitTestSnapshot(s, 200 + 40.5, 400, W, H, out)).toBe(false);

    const crowd = [mass, ...Array.from({ length: 12 }, (_, i) => ({ id: 10 + i, kind: Kind.Mass, x: -0.4, y: 0.9 - i * 0.05, radius: 0.01 }))];
    const c = snapWith(crowd);
    expect(countGrabbable(c)).toBe(13);
    expect(hitPad(13)).toBe(8);
    expect(hitPad(12)).toBe(20);
    expect(hitTestSnapshot(c, 200 + 28, 400, W, H, out)).toBe(true);
    expect(hitTestSnapshot(c, 200 + 29, 400, W, H, out)).toBe(false);
  });
  it('Sparks and Pulses are transparent; dying objects and Streams being drawn too', () => {
    const s = snapWith([
      { id: 1, kind: Kind.Spark, x: 0, y: 0, radius: 0.05 },
      { id: 2, kind: Kind.Pulse, x: 0, y: 0, radius: 0.05 },
      { id: 3, kind: Kind.Stream, x: 0, y: 0, radius: 0.05, flags: Flag.Drawing },
      { id: 4, kind: Kind.Mass, x: 0, y: 0, radius: 0.05, flags: Flag.Dying },
    ]);
    expect(hitTestSnapshot(s, 200, 400, W, H, newHit())).toBe(false);
  });
  it('a let-go Stream’s head can be held for the Inspector (27: ENERGY), but any grabbable object wins the press', () => {
    const alone = snapWith([{ id: 3, kind: Kind.Stream, x: 0, y: 0, radius: 0.012 }]);
    const out = newHit();
    expect(hitTestSnapshot(alone, 200, 400, W, H, out)).toBe(true);
    expect(out.id).toBe(3);
    const both = snapWith([
      { id: 3, kind: Kind.Stream, x: 0, y: 0, radius: 0.012 },
      { id: 4, kind: Kind.Mass, x: 0.05, y: 0, radius: 0.02 },
    ]);
    expect(hitTestSnapshot(both, 200, 400, W, H, out)).toBe(true);
    expect(out.id).toBe(4);
  });
  it('nearest object wins', () => {
    const s = snapWith([
      { id: 1, kind: Kind.Mass, x: 0, y: 0, radius: 0.02 },
      { id: 2, kind: Kind.Mass, x: 0.06, y: 0, radius: 0.02 },
    ]);
    const out = newHit();
    hitTestSnapshot(s, 200 + 18, 400, W, H, out);
    expect(out.id).toBe(2);
    hitTestSnapshot(s, 200 + 5, 400, W, H, out);
    expect(out.id).toBe(1);
  });
  it('Pulsar core 0.025 su, then the dial band to +40 px beyond the hit edge', () => {
    const s = snapWith([{ id: 5, kind: Kind.Pulsar, x: 0, y: 0, radius: 0.2 }]);
    const out = newHit();
    hitTestSnapshot(s, 200 + 30, 400, W, H, out); // core 10 px + 20
    expect(out.dial).toBe(false);
    hitTestSnapshot(s, 200 + 31, 400, W, H, out);
    expect(out.dial).toBe(true);
    expect(hitTestSnapshot(s, 200 + 70, 400, W, H, out)).toBe(true);
    expect(hitTestSnapshot(s, 200 + 71, 400, W, H, out)).toBe(false);
  });
  it('String: 20 px from its line; within 20% of an end grabs that end', () => {
    const s = snapWith([{ id: 8, kind: Kind.String, x: -0.25, y: 0, e: [0.25, 0, 0.5] }]); // px 100..300 at y=400
    const out = newHit();
    expect(hitTestSnapshot(s, 200, 420, W, H, out)).toBe(true);
    expect(out.part).toBe(0);
    expect(hitTestSnapshot(s, 200, 421, W, H, out)).toBe(false);
    hitTestSnapshot(s, 140, 405, W, H, out);
    expect(out.part).toBe(1);
    hitTestSnapshot(s, 141, 405, W, H, out);
    expect(out.part).toBe(0);
    hitTestSnapshot(s, 290, 400, W, H, out);
    expect(out.part).toBe(2);
    expect(out.refX).toBeCloseTo(300, 9);
  });
  it('Visitors are grabbable', () => {
    const s = snapWith([{ id: 101, kind: Kind.Visitor, x: 0.1, y: 0.1, radius: 0.03 }]);
    const out = newHit();
    expect(hitTestSnapshot(s, 240, 360, W, H, out)).toBe(true);
    expect(out.kind).toBe(Kind.Visitor);
  });
});

class Sink {
  log: { code: number; args: number[] }[] = [];
  intent(code: number, _h: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.log.push({ code, args: [a, b, c, d, e, f] });
  }
  codes(): number[] {
    return this.log.map((l) => l.code);
  }
}

function keys(snap: Float64Array | null = null, cb = {}) {
  const sink = new Sink();
  let h = 0;
  const k = new KeyController(
    sink,
    { width: W, height: H, nextHandle: () => ++h, snapshot: () => snap, hitTest: snap ? (x, y, out) => hitTestSnapshot(snap, x, y, W, H, out) : undefined },
    cb,
  );
  return { sink, k };
}

describe('key map (physical codes)', () => {
  it('I inspects what the cursor is over; B toggles Bare view', () => {
    const seen: number[] = [];
    let bare = 0;
    const hitTest = (x: number, _y: number, h: { id: number; kind: number; dial: boolean }): boolean => {
      if (x < 100) return false;
      h.id = 7;
      h.kind = 2;
      h.dial = false;
      return true;
    };
    const k = new KeyController({ intent: () => undefined }, { width: 400, height: 400, nextHandle: () => 1, hitTest: hitTest as never }, { inspect: (id) => seen.push(id), bare: () => bare++ });
    expect(k.keyDown('KeyI', 1)).toBe(true);
    k.keyUp('KeyI', 2);
    expect(k.keyDown('KeyB', 3)).toBe(true);
    expect(seen.length).toBe(1);
    expect(bare).toBe(1);
  });
  it('covers the canonical table and uses no modifier keys', () => {
    for (const code of ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyW', 'KeyE', 'Space', 'ShiftLeft', 'Backquote', 'KeyC', 'KeyH', 'KeyZ', 'KeyR', 'KeyQ', 'KeyX', 'Digit1', 'Digit0'])
      expect(KEY_MAP).toHaveProperty(code);
    for (const code of Object.keys(KEY_MAP)) expect(code).not.toMatch(/^(Alt|Control|Meta|F\d)/);
  });
  it('ignores combinations with Ctrl/Alt/Cmd (left to the browser/OS)', () => {
    const { sink, k } = keys();
    expect(k.keyDown('KeyA', 0, false, { ctrl: true })).toBe(false);
    expect(k.keyDown('KeyA', 0, false, { alt: true })).toBe(false);
    expect(sink.log).toEqual([]);
  });
  it('A Pulse and G Pulsar at the cursor; repeats ignored', () => {
    const { sink, k } = keys();
    k.mouseMove(300, 200, 0);
    k.keyDown('KeyA', 10);
    k.keyUp('KeyA', 20);
    k.keyDown('KeyG', 30);
    k.keyDown('KeyG', 40, true);
    expect(sink.codes()).toEqual([Intent.createPulse, Intent.createPulsar]);
    expect(sink.log[0].args[0]).toBeCloseTo(0.25, 9);
    expect(sink.log[0].args[1]).toBeCloseTo(0.5, 9);
  });
  it('D holds a growing Mass that follows the cursor and throws on a moving release', () => {
    const { sink, k } = keys();
    k.mouseMove(200, 400, 0);
    k.keyDown('KeyD', 0);
    k.tick(1500);
    for (let t = 1510; t <= 1600; t += 10) k.mouseMove(200 + (t - 1500) * 0.5, 400, t); // 500 px/s
    k.keyUp('KeyD', 1600);
    const rel = sink.log.find((l) => l.code === Intent.releaseMass)!;
    expect(rel.args[2]).toBeCloseTo(0.14, 6);
    expect(rel.args[3]).toBeCloseTo(500 * 0.002, 6);
  });
  it('F Stream, E Void, W String press-move-release', () => {
    const { sink, k } = keys();
    k.mouseMove(100, 100, 0);
    k.keyDown('KeyF', 0);
    k.mouseMove(150, 100, 50);
    k.keyUp('KeyF', 60);
    k.keyDown('KeyE', 100);
    k.tick(1400);
    k.keyUp('KeyE', 1400);
    k.mouseMove(100, 100, 1900);
    k.keyDown('KeyW', 2000);
    k.mouseMove(300, 300, 2100);
    k.keyUp('KeyW', 2200);
    const c = sink.codes();
    expect(c).toContain(Intent.beginStream);
    expect(c).toContain(Intent.endStream);
    expect(sink.log.find((l) => l.code === Intent.endVoid)!.args[2]).toBeCloseTo(0.1, 6);
    const s = sink.log.find((l) => l.code === Intent.createString)!;
    expect(s.args[0]).toBeCloseTo(-0.25, 6);
    expect(s.args[2]).toBeCloseTo(0.25, 6);
  });
  it('Space holds Crunch and releases the Bang; Shift = no-snap', () => {
    const calls: string[] = [];
    const { sink, k } = keys(null, { crunch: (h: boolean) => calls.push(`crunch:${h}`), noSnap: (h: boolean) => calls.push(`snap:${h}`) });
    k.keyDown('Space', 0);
    k.keyUp('Space', 500);
    k.keyDown('ShiftLeft', 600);
    k.keyUp('ShiftLeft', 700);
    expect(sink.codes()).toEqual([Intent.beginCrunch, Intent.releaseCrunch]);
    expect(calls).toEqual(['crunch:true', 'crunch:false', 'snap:true', 'snap:false']);
  });
  it('C taps Capture Past; held ≥ 450 ms arms Capture Next', () => {
    const { sink, k } = keys();
    k.keyDown('KeyC', 0);
    k.keyUp('KeyC', 100);
    k.keyDown('KeyC', 1000);
    k.tick(1449);
    expect(sink.log.length).toBe(1);
    k.tick(1450);
    k.keyUp('KeyC', 1600);
    expect(sink.log.map((l) => [l.code, l.args[1]])).toEqual([
      [Intent.captureBars, 0],
      [Intent.captureBars, 1],
    ]);
  });
  it('H holds, H again releases, H twice quickly stops', () => {
    const { sink, k } = keys();
    k.keyDown('KeyH', 0);
    k.keyUp('KeyH', 50);
    k.keyDown('KeyH', 1000);
    k.keyUp('KeyH', 1050);
    k.keyDown('KeyH', 2000);
    k.keyUp('KeyH', 2050);
    k.keyDown('KeyH', 2300);
    expect(sink.codes()).toEqual([Intent.hold, Intent.releaseHold, Intent.hold, Intent.stopAll]);
  });
  it('Z Dice, R Reseat, Q Panic, X and Backquote callbacks', () => {
    const calls: string[] = [];
    const { sink, k } = keys(null, { xray: () => calls.push('x'), toggleDeck: () => calls.push('deck') });
    for (const c of ['KeyZ', 'KeyR', 'KeyQ', 'KeyX', 'Backquote']) {
      k.keyDown(c, 0);
      k.keyUp(c, 10);
    }
    expect(sink.codes()).toEqual([Intent.roll, Intent.reseat, Intent.panic]);
    expect(calls).toEqual(['x', 'deck']);
  });
  it('number row strikes grabbable objects in creation order', () => {
    const snap = snapWith([
      { id: 9, kind: Kind.Mass, x: 0, y: 0, radius: 0.02 },
      { id: 4, kind: Kind.String, x: 0, y: 0.2, e: [0.1, 0.2, 0.5] },
      { id: 6, kind: Kind.Spark, x: 0, y: 0 },
    ]);
    expect(grabbableInCreationOrder(snap)).toEqual([4, 9]);
    const { sink, k } = keys(snap);
    k.keyDown('Digit2', 0);
    k.keyDown('Digit3', 0);
    expect(sink.log.map((l) => [l.code, l.args[0]])).toEqual([[Intent.strikeObject, 9]]);
  });
  it('wheel over an object adjusts its main value; over nothing does nothing', () => {
    const snap = snapWith([
      { id: 1, kind: Kind.Mass, x: 0, y: 0, radius: 0.1 },
      { id: 2, kind: Kind.Pulsar, x: 0, y: 0.5 },
      { id: 3, kind: Kind.String, x: -0.25, y: -0.5, e: [0.25, -0.5, 0.5] },
    ]);
    const { sink, k } = keys(snap);
    expect(k.wheel(200, 400, -100, false, 0)).toBe(true);
    expect(sink.log[0].args.slice(0, 3)).toEqual([1, 2, 0.1 * 1.06]);
    k.wheel(200, 200, 100, false, 10);
    expect(sink.log[1].code).toBe(Intent.dialPulsar);
    expect(sink.log[1].args[1]).toBe(-1);
    k.wheel(200, 600, -100, false, 20);
    expect(sink.log[2].args.slice(0, 3)).toEqual([3, 3, 0.55]);
    expect(k.wheel(20, 20, 100, false, 30)).toBe(false);
    expect(sink.log.length).toBe(3);
  });
  it('ctrl+wheel (trackpad pinch) grows a Void that ends after idling', () => {
    const { sink, k } = keys();
    k.wheel(200, 400, 30, true, 0);
    k.wheel(200, 400, 30, true, 20);
    k.tick(100);
    expect(sink.codes().includes(Intent.endVoid)).toBe(false);
    k.tick(300);
    expect(sink.codes()).toEqual([Intent.beginVoid, Intent.growVoid, Intent.growVoid, Intent.endVoid]);
  });
  it('hover preview: degree from height and beat position from the nearest Pulsar', () => {
    const snap = snapWith([{ id: 2, kind: Kind.Pulsar, x: 0, y: 0 }]);
    const info = hoverInfo(snap, 200, 400 - 0.3 * 400, W, H);
    expect(info.degree).toBe(3);
    expect(info.beat).toBeCloseTo(0.3 / 0.125, 9);
    expect(info.pulsarId).toBe(2);
  });
});

describe('haptics', () => {
  it('patterns per spec, at most one in any 50 ms window, settings-gated', () => {
    const calls: number[] = [];
    const h = createHaptics({ vibrate: (ms) => (calls.push(ms), true) });
    expect(HAPTIC).toEqual({ contact: 5, kick: 15, heavy: 25, bang: 60, pressure: 8 });
    expect(h.play('contact', 0)).toBe(true);
    expect(h.play('kick', 49)).toBe(false);
    expect(h.play('kick', 50)).toBe(true);
    expect(h.play('bang', 80)).toBe(false);
    h.enabled = false;
    expect(h.play('bang', 500)).toBe(false);
    expect(calls).toEqual([5, 15]);
  });
  it('does nothing without the Vibration API', () => {
    const h = createHaptics({ vibrate: null });
    expect(h.available).toBe(false);
    expect(h.play('bang', 0)).toBe(false);
  });
});

describe('intent writer', () => {
  it('writes IF layout with audio time (−1 before audio) and source 0', () => {
    const ring = new SpscRing(16, INTENT_SLOT, false);
    const touch = new SpscRing(16, TOUCH_SLOT, false);
    const clock = new SharedBlock(CLOCK_I32, CLOCK_F64, false);
    const w = new IntentWriter(ring, touch, clock);
    w.send(Intent.createPulse, 7, 0.1, 0.2, 1);
    clock.store(CK.frame, 48000);
    w.write(Intent.panic, 8);
    let o = ring.peek();
    expect([ring.data[o + IF.type], ring.data[o + IF.time], ring.data[o + IF.source], ring.data[o + IF.handle], ring.data[o + IF.p0 + 1]]).toEqual([Intent.createPulse, -1, 0, 7, 0.2]);
    ring.release();
    o = ring.peek();
    expect(ring.data[o + IF.time]).toBe(48000);
    w.tick(0.7, 0.5, 1, 2);
    const t = touch.peek();
    expect(touch.data[t + TF.strength]).toBe(0.7);
    expect(touch.data[t + TF.pan]).toBeCloseTo(0.6, 9);
  });
});

void OE;
