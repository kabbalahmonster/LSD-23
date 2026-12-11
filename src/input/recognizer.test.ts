import { describe, it, expect, beforeEach } from 'vitest';
import { Recognizer, type GestureSink } from './recognizer';
import { Intent } from '../core/protocol';
import { Kind } from '../core/types';
import type { Hit } from './hittest';
import { G } from './params';

interface Rec {
  code: number;
  handle: number;
  args: number[];
}

const NAMES: Record<number, string> = Object.fromEntries(Object.entries(Intent).map(([k, v]) => [v, k]));

class TestSink implements GestureSink {
  log: Rec[] = [];
  contacts = 0;
  inspected: number[] = [];
  intent(code: number, handle: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.log.push({ code, handle, args: [a, b, c, d, e, f] });
  }
  contact(): void {
    this.contacts++;
  }
  inspect(id: number): void {
    this.inspected.push(id);
  }
  /** Gesture intents, without the contact bookkeeping and stream extends. */
  names(): string[] {
    return this.log.filter((r) => r.code !== Intent.contact && r.code !== Intent.extendStream && r.code !== Intent.growMass && r.code !== Intent.growVoid).map((r) => NAMES[r.code]);
  }
  of(code: number): Rec[] {
    return this.log.filter((r) => r.code === code);
  }
}

const W = 400;
const H = 800;
/** Throw scale on this 400 px-wide phone: the finger's own speed, 1 / 400 su per px (owner, 2026-12-10). */
const THROW_K = Math.max(G.throwSuPerPx, 1 / Math.min(W, H));
let sink: TestSink;
let rec: Recognizer;
let hitFn: ((x: number, y: number, out: Hit) => boolean) | undefined;

beforeEach(() => {
  sink = new TestSink();
  hitFn = undefined;
  rec = new Recognizer(sink, { width: W, height: H, hitTest: (x, y, out) => (hitFn ? hitFn(x, y, out) : false) });
});

/** Move pointer `id` in a straight line from (x0,y0) by (dx,dy) per `stepMs`, `steps` times, starting at t0. */
function line(id: number, x0: number, y0: number, dx: number, dy: number, stepMs: number, steps: number, t0: number): { x: number; y: number; t: number } {
  let x = x0;
  let y = y0;
  let t = t0;
  for (let i = 0; i < steps; i++) {
    x += dx;
    y += dy;
    t += stepMs;
    rec.move(id, x, y, t);
  }
  return { x, y, t };
}

function tap(id: number, x: number, y: number, t: number, holdMs = 50): void {
  rec.down(id, x, y, t);
  rec.tick(t + holdMs / 2);
  rec.up(id, x, y, t + holdMs);
}

describe('instant response', () => {
  it('fires contact at pointer-down before the gesture is known', () => {
    rec.down(1, 100, 100, 0);
    expect(sink.contacts).toBe(1);
    expect(sink.log[0].code).toBe(Intent.contact);
    expect(sink.names()).toEqual([]);
  });
});

describe('tap and charging boundaries (180 ms, 12 px)', () => {
  for (const [ms, expected] of [
    [179, 'createPulse'],
    [180, 'createPulse'],
    [181, 'releaseMass'],
  ] as const) {
    it(`still lift at ${ms} ms → ${expected}`, () => {
      rec.down(1, 200, 400, 0);
      rec.up(1, 200, 400, ms);
      expect(sink.names().at(-1)).toBe(expected);
    });
  }
  it('11 px movement is still a tap; 12 px enters Moving', () => {
    rec.down(1, 200, 400, 0);
    rec.move(1, 211, 400, 50);
    rec.up(1, 211, 400, 100);
    expect(sink.names()).toEqual(['createPulse']);

    rec.down(2, 100, 100, 1000);
    rec.move(2, 112, 100, 1050);
    rec.up(2, 112, 100, 1100);
    // slow (< 800 px/s) and within 250 ms → resolves as a short Drag
    expect(sink.names().slice(1)).toEqual(['beginStream', 'endStream']);
  });
  it('tap Pulse lands at the touch point in su (y up, centre origin)', () => {
    tap(1, 300, 200, 0);
    const p = sink.of(Intent.createPulse)[0];
    expect(p.args[0]).toBeCloseTo(0.25, 9);
    expect(p.args[1]).toBeCloseTo(0.5, 9);
  });
});

describe('double-tap (300 ms, 40 px)', () => {
  it('second tap within 300 ms and 40 px → Pulsar (first already fired its Pulse)', () => {
    tap(1, 200, 400, 0, 50); // lift at 50
    tap(2, 240, 400, 350, 50); // down 300 ms after the first lift, exactly 40 px away
    expect(sink.names()).toEqual(['createPulse', 'createPulsar']);
  });
  it('301 ms gap → two Pulses', () => {
    tap(1, 200, 400, 0, 50);
    tap(2, 200, 400, 351, 50);
    expect(sink.names()).toEqual(['createPulse', 'createPulse']);
  });
  it('41 px away → two Pulses', () => {
    tap(1, 200, 400, 0, 50);
    tap(2, 241, 400, 200, 50);
    expect(sink.names()).toEqual(['createPulse', 'createPulse']);
  });
  it('a third tap does not chain', () => {
    tap(1, 200, 400, 0);
    tap(2, 200, 400, 100);
    tap(3, 200, 400, 200);
    expect(sink.names()).toEqual(['createPulse', 'createPulsar', 'createPulse']);
  });
});

describe('flick vs drag (250 ms, 800 px/s, velocity over 80 ms)', () => {
  it('800 px/s lifted at 100 ms → Flick (Sparks)', () => {
    rec.down(1, 100, 400, 0);
    const e = line(1, 100, 400, 8, 0, 10, 10, 0); // 8 px / 10 ms = 800 px/s
    rec.up(1, e.x, e.y, e.t);
    const n = sink.names();
    expect(n.every((x) => x === 'createSparks')).toBe(true);
    expect(n.length).toBe(3);
    expect(sink.of(Intent.createSparks)[0].args[2]).toBeCloseTo(800 * THROW_K, 6);
  });
  it('799 px/s → Drag (Stream), not Flick', () => {
    rec.down(1, 100, 400, 0);
    const e = line(1, 100, 400, 7.99, 0, 10, 10, 0);
    rec.up(1, e.x, e.y, e.t);
    expect(sink.names()).toEqual(['beginStream', 'endStream']);
  });
  it('fast lift at 250 ms is a Flick; at 251 ms it is a Drag', () => {
    rec.down(1, 0, 400, 0);
    const e = line(1, 0, 400, 2, 0, 1, 250, 0); // 2000 px/s, lift at 250
    rec.up(1, e.x, e.y, 250);
    expect(sink.names()[0]).toBe('createSparks');

    sink.log = [];
    rec.down(2, 0, 100, 1000);
    const f = line(2, 0, 100, 1.5, 0, 1, 251, 1000);
    rec.up(2, f.x, f.y, f.t);
    expect(sink.names()).toEqual(['beginStream', 'endStream']);
  });
  it('provisional Stream is visual only: nothing is sent while Moving', () => {
    rec.down(1, 100, 400, 0);
    line(1, 100, 400, 3, 0, 10, 10, 0); // at 100 ms, Moving
    expect(sink.names()).toEqual([]);
    rec.tick(251);
    expect(sink.names()).toEqual(['beginStream']);
    expect(sink.of(Intent.extendStream).length).toBeGreaterThan(3); // the provisional path is replayed
  });
  it('velocity uses only the last 80 ms', () => {
    rec.down(1, 100, 400, 0);
    line(1, 100, 400, 20, 0, 10, 5, 0); // fast early (2000 px/s) until 50 ms…
    const e = line(1, 200, 400, 1, 0, 10, 15, 50); // …then slow (100 px/s) for 150 ms
    rec.up(1, e.x, e.y, e.t);
    expect(sink.names()).toEqual(['beginStream', 'endStream']);
  });
});

describe('charging, park and throw (300 px/s)', () => {
  it('Mass grows from 0.02 to 0.14 su over 1.5 s and follows drift', () => {
    rec.down(1, 200, 400, 0);
    rec.tick(181);
    const b = sink.of(Intent.beginMass)[0];
    expect(b.args[2]).toBeCloseTo(0.02, 3);
    rec.tick(180 + 750);
    rec.move(1, 205, 405, 940);
    rec.tick(180 + 1500);
    rec.tick(3000);
    const grows = sink.of(Intent.growMass);
    expect(grows.at(-1)!.args[2]).toBeCloseTo(0.14, 6);
    expect(grows.some((g) => Math.abs(g.args[0] - 5 / 400) < 1e-9)).toBe(true);
    rec.up(1, 205, 405, 3100);
    const r = sink.of(Intent.releaseMass)[0];
    expect(r.args[2]).toBeCloseTo(0.14, 6);
    expect(r.args[3]).toBe(0);
    expect(r.args[4]).toBe(0);
  });
  it('lift at 299 px/s parks; 300 px/s throws at the finger\'s speed (max(0.002, 1 / short side) su per px)', () => {
    rec.down(1, 200, 400, 0);
    rec.tick(500);
    const e = line(1, 200, 400, 2.99, 0, 10, 8, 500); // 299 px/s (slow enough to stay Charging)
    rec.up(1, e.x, e.y, e.t);
    expect(sink.of(Intent.releaseMass)[0].args[3]).toBe(0);

    rec.down(2, 200, 400, 2000);
    rec.tick(2500);
    const f = line(2, 200, 400, 0, -3, 10, 8, 2500); // 300 px/s upward on screen
    rec.up(2, f.x, f.y, f.t);
    const t = sink.of(Intent.releaseMass)[1];
    expect(t.args[3]).toBeCloseTo(0, 9);
    expect(t.args[4]).toBeCloseTo(300 * THROW_K, 9); // screen up = +y su
  });
  it('Shift sets the no-snap flag', () => {
    rec.noSnap = true;
    rec.down(1, 200, 400, 0);
    rec.up(1, 200, 400, 400);
    expect(sink.of(Intent.releaseMass)[0].args[5]).toBe(1);
  });
});

describe('two fingers (120 ms, 30% pinch)', () => {
  it('second finger at 120 ms → String between the last positions', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 300, 400, 120);
    rec.tick(400);
    rec.move(2, 320, 420, 420);
    rec.up(1, 100, 400, 500);
    rec.up(2, 320, 420, 520);
    expect(sink.names()).toEqual(['createString']);
    const s = sink.of(Intent.createString)[0].args;
    expect(s[0]).toBeCloseTo(-0.25, 9);
    expect(s[2]).toBeCloseTo(0.3, 9);
  });
  it('second finger at 121 ms → two independent gestures', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 300, 400, 121);
    rec.up(1, 100, 400, 150);
    rec.up(2, 300, 400, 200);
    expect(sink.names()).toEqual(['createPulse', 'createPulse']);
  });
  it('distance shrinking exactly 30% → Void at the midpoint; 29% → String', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 300, 400, 50);
    rec.move(1, 129, 400, 100); // 200 → 171: 14.5%
    rec.move(2, 271, 400, 110); // 142: 29%
    expect(sink.names()).toEqual([]);
    rec.move(2, 269, 400, 120); // 140: 30%
    expect(sink.names()).toEqual(['beginVoid']);
    const v = sink.of(Intent.beginVoid)[0].args;
    expect(v[0]).toBeCloseTo((129 + 269) / 2 / 400 - 0.5, 9);
    rec.move(1, 180, 400, 150);
    rec.move(2, 220, 400, 160); // 40 px: 80% shrink → full size
    rec.up(1, 180, 400, 200);
    rec.up(2, 220, 400, 210);
    expect(sink.names()).toEqual(['beginVoid', 'endVoid']);
    expect(sink.of(Intent.endVoid)[0].args[2]).toBeCloseTo(0.1, 9);
    expect(Math.max(...sink.of(Intent.growVoid).map((g) => g.args[2]))).toBeLessThanOrEqual(0.1);

    sink.log = [];
    rec.down(3, 100, 400, 1000);
    rec.down(4, 300, 400, 1050);
    rec.move(4, 242, 400, 1100); // 142: 29%
    rec.up(3, 100, 400, 1200);
    rec.up(4, 242, 400, 1210);
    expect(sink.names()).toEqual(['createString']);
  });
  it('later fingers are independent: charge a Mass while a second finger taps', () => {
    rec.down(1, 100, 400, 0);
    rec.tick(300); // charging
    tap(2, 300, 200, 400);
    rec.up(1, 100, 400, 800);
    expect(sink.names()).toEqual(['beginMass', 'createPulse', 'releaseMass']);
  });
});

describe('three fingers (150 ms, held 300 ms)', () => {
  it('three within 150 ms held 300 ms → Crunch until any lifts', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 200, 400, 60);
    rec.down(3, 300, 400, 150);
    rec.tick(449);
    expect(sink.names()).toEqual([]);
    rec.tick(450);
    expect(sink.names()).toEqual(['beginCrunch']);
    // gestures during the Crunch are ignored
    tap(4, 200, 100, 500);
    expect(sink.names()).toEqual(['beginCrunch']);
    expect(sink.contacts).toBe(4); // …but still get their instant contact
    rec.up(2, 200, 400, 900);
    expect(sink.names()).toEqual(['beginCrunch', 'releaseCrunch']);
    rec.up(1, 100, 400, 950);
    rec.up(3, 300, 400, 960);
    expect(sink.names()).toEqual(['beginCrunch', 'releaseCrunch']);
  });
  it('third finger at 151 ms → no Crunch (two-finger String + independent tap)', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 200, 400, 60);
    rec.down(3, 300, 400, 151);
    rec.up(3, 300, 400, 200);
    rec.tick(600);
    rec.up(1, 100, 400, 700);
    rec.up(2, 200, 400, 700);
    expect(sink.names()).toEqual(['createPulse', 'createString']);
  });
  it('lifting before 300 ms cancels quietly', () => {
    rec.down(1, 100, 400, 0);
    rec.down(2, 200, 400, 10);
    rec.down(3, 300, 400, 20);
    rec.up(1, 100, 400, 200);
    rec.tick(600);
    rec.up(2, 200, 400, 650);
    rec.up(3, 300, 400, 650);
    expect(sink.names()).toEqual([]);
  });
  it('external Crunch (Space / button) ignores new gestures', () => {
    rec.externalCrunch = true;
    tap(1, 200, 400, 0);
    expect(sink.names()).toEqual([]);
  });
});

describe('touching objects', () => {
  const MASS = 7;
  beforeEach(() => {
    hitFn = (x, y, out) => {
      const dx = x - 200;
      const dy = y - 400;
      if (dx * dx + dy * dy > 40 * 40) return false;
      out.id = MASS;
      out.kind = Kind.Mass;
      out.part = 0;
      out.refX = 200;
      out.refY = 400;
      out.dial = false;
      out.cx = 200;
      out.cy = 400;
      out.radiusPx = 20;
      return true;
    };
  });
  it('strike: lift within 180 ms; 181 ms is not a strike', () => {
    rec.down(1, 205, 400, 0);
    rec.up(1, 205, 400, 180);
    rec.down(2, 205, 400, 1000);
    rec.up(2, 205, 400, 1181);
    expect(sink.names()).toEqual(['strikeObject']);
    expect(sink.of(Intent.strikeObject)[0].args[0]).toBe(MASS);
  });
  it('move ≥ 12 px keeps the grab offset; slow release parks', () => {
    rec.down(1, 210, 400, 0);
    rec.move(1, 221, 400, 40);
    expect(sink.names()).toEqual([]);
    rec.move(1, 222, 400, 50);
    expect(sink.names()).toEqual(['moveObject']);
    const m = sink.of(Intent.moveObject)[0].args;
    expect(m[0]).toBe(MASS);
    expect(m[1]).toBeCloseTo((212 - 200) / 400, 9); // object centre follows with the offset kept
    rec.tick(400);
    rec.up(1, 222, 400, 600);
    const r = sink.of(Intent.releaseObject)[0].args;
    expect(r[3]).toBe(0);
  });
  it('inspect after 500 ms still (499 is not yet)', () => {
    rec.down(1, 200, 400, 0);
    rec.tick(499);
    expect(sink.inspected).toEqual([]);
    rec.tick(500);
    expect(sink.inspected).toEqual([MASS]);
    rec.up(1, 200, 400, 700);
    expect(sink.names()).toEqual([]);
  });
  it('fling ≥ 1,200 px/s off-screen deletes; 1,199 px/s releases', () => {
    rec.down(1, 200, 400, 0);
    let e = line(1, 200, 400, 12, 0, 10, 10, 0); // 1200 px/s → right edge (x=320 → 80 px away)
    rec.up(1, e.x, e.y, e.t);
    expect(sink.names().at(-1)).toBe('deleteObject');

    sink.log = [];
    rec.down(2, 200, 400, 1000);
    e = line(2, 200, 400, 11.99, 0, 10, 10, 1000);
    rec.up(2, e.x, e.y, e.t);
    expect(sink.names().at(-1)).toBe('releaseObject');
  });
  it('fast fling not heading off-screen soon is a release (throw), not a delete', () => {
    const big = new Recognizer(sink, { width: 4000, height: 4000, hitTest: (x, y, out) => hitFn!(x - 1800, y - 3600, out) });
    big.down(1, 2000, 4000 - 20, 0);
    let x = 2000;
    for (let t = 10; t <= 100; t += 10) big.move(1, (x -= 0), 4000 - 20 - t * 1.5, t); // 1500 px/s up, 3.8 s to exit
    big.up(1, x, 4000 - 170, 100);
    expect(sink.names().at(-1)).toBe('releaseObject');
  });
});

describe('Pulsar dial band', () => {
  const PULSAR = 3;
  beforeEach(() => {
    hitFn = (x, y, out) => {
      const d = Math.hypot(x - 200, y - 400);
      const core = 10;
      if (d > core + 20 + 40) return false;
      out.id = PULSAR;
      out.kind = Kind.Pulsar;
      out.part = 0;
      out.refX = out.cx = 200;
      out.refY = out.cy = 400;
      out.radiusPx = core;
      out.dial = d > core + 20;
      return true;
    };
  });
  it('moving around the Pulsar steps the rate every 45°', () => {
    const R = 50;
    rec.down(1, 200 + R, 400, 0);
    let t = 0;
    for (let deg = 5; deg <= 100; deg += 5) {
      t += 10;
      const a = (deg * Math.PI) / 180;
      rec.move(1, 200 + R * Math.cos(a), 400 + R * Math.sin(a), t); // clockwise on screen
    }
    rec.up(1, 200 + R * Math.cos((100 * Math.PI) / 180), 400 + R * Math.sin((100 * Math.PI) / 180), t + 10);
    const dials = sink.of(Intent.dialPulsar);
    expect(dials.length).toBe(2);
    expect(dials.every((d) => d.args[0] === PULSAR && d.args[1] === 1)).toBe(true);
    expect(sink.names().filter((n) => n !== 'dialPulsar')).toEqual([]);
  });
  it('a tap in the band is an ordinary Pulse; straight movement is a Stream', () => {
    tap(1, 255, 400, 0);
    expect(sink.names()).toEqual(['createPulse']);
    sink.log = [];
    rec.down(2, 255, 400, 1000);
    const e = line(2, 255, 400, 4, 0, 10, 10, 1000);
    rec.tick(1300);
    rec.up(2, e.x, e.y, 1300);
    expect(sink.names()).toEqual(['beginStream', 'endStream']);
  });
});

describe('String ends', () => {
  it('passes the grabbed part through to moveObject', () => {
    hitFn = (_x, _y, out) => {
      out.id = 9;
      out.kind = Kind.String;
      out.part = 2;
      out.refX = 300;
      out.refY = 400;
      out.dial = false;
      out.cx = out.cy = 0;
      out.radiusPx = 0;
      return true;
    };
    rec.down(1, 300, 400, 0);
    rec.move(1, 300, 420, 50);
    expect(sink.of(Intent.moveObject)[0].args[3]).toBe(2);
  });
});

describe('One-Finger Mode', () => {
  it('String: the next two touches place its ends', () => {
    rec.arm(1);
    tap(1, 100, 400, 0);
    tap(2, 300, 400, 500);
    expect(sink.names()).toEqual(['oneFingerArm', 'createString', 'oneFingerArm']);
    expect(rec.armed).toBe(0);
  });
  it('Void: the next touch grows a Void while held', () => {
    rec.arm(2);
    rec.down(1, 200, 400, 0);
    rec.tick(600);
    rec.tick(1300);
    rec.up(1, 200, 400, 1400);
    expect(sink.names()).toEqual(['oneFingerArm', 'beginVoid', 'endVoid', 'oneFingerArm']);
    expect(sink.of(Intent.endVoid)[0].args[2]).toBeCloseTo(0.1, 9);
  });
});

describe('handles', () => {
  it('all Intents of one gesture share a handle; gestures differ', () => {
    rec.down(1, 100, 400, 0);
    const e = line(1, 100, 400, 3, 0, 20, 20, 0);
    rec.up(1, e.x, e.y, e.t);
    const hs = new Set(sink.log.filter((r) => r.code !== Intent.contact).map((r) => r.handle));
    expect(hs.size).toBe(1);
    tap(2, 100, 100, 2000);
    expect(sink.of(Intent.createPulse)[0].handle).not.toBe([...hs][0]);
  });
});

describe('a Stream head (27: hold it for the Inspector ENERGY item)', () => {
  const STREAM = 42;
  beforeEach(() => {
    hitFn = (x, y, out) => {
      if (Math.hypot(x - 200, y - 400) > 25) return false;
      out.id = STREAM;
      out.kind = Kind.Stream;
      out.part = 0;
      out.refX = 200;
      out.refY = 400;
      out.dial = false;
      out.cx = 200;
      out.cy = 400;
      out.radiusPx = 5;
      out.marker = -1;
      return true;
    };
  });
  it('held still: the Inspector opens on it', () => {
    rec.down(1, 200, 400, 0);
    rec.tick(500);
    expect(sink.inspected).toEqual([STREAM]);
  });
  it('a press that moves draws a new Stream (never grabs or moves the old one)', () => {
    rec.down(1, 200, 400, 0);
    const e = line(1, 200, 400, 3, 0, 20, 20, 0);
    rec.up(1, e.x, e.y, e.t);
    expect(sink.of(Intent.moveObject).length).toBe(0);
    expect(sink.names()).toEqual(['beginStream', 'endStream']);
  });
});
