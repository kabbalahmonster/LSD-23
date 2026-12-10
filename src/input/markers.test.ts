/**
 * Session 6: Surveyor markers are grabbable (12 "Drag its markers; it'll work around them").
 * Hit-testing finds them without stealing presses away from them; the recogniser picks one up at
 * press (rule 2) and drops it at lift.
 */
import { describe, it, expect } from 'vitest';
import { SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, Intent } from '../core/protocol';
import { Kind } from '../core/types';
import { Visitor } from '../governor/vocab';
import { VT } from '../visitors/types';
import { markerAngle } from '../visitors/euclid';
import { hitTestSnapshot, newHit, type Hit } from './hittest';
import { Recognizer, Phase, TouchVis, type GestureSink } from './recognizer';

const W = 400;
const H = 800;
const SHORT = 400;
const MASK = 0b0001_0001_0001_0001; // steps 0, 4, 8, 12
const PLACED = 1 << 4;

/** A Pulsar (id 7) at (px, py) su and its Surveyor (id 9) sitting on step `sitStep`. */
function scene(px = 0, py = 0, sitStep = 0, mask = MASK, placed = PLACED): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = 1;
  s[SH.objectCount] = 2;
  const put = (i: number, id: number, kind: number, x: number, y: number, r: number): number => {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    s[o + OF.id] = id;
    s[o + OF.kind] = kind;
    s[o + OF.x] = x;
    s[o + OF.y] = y;
    s[o + OF.radius] = r;
    return o;
  };
  put(0, 7, Kind.Pulsar, px, py, 0.025);
  const a = markerAngle(sitStep);
  const v = put(1, 9, Kind.Visitor, px + Math.cos(a) * VT.markerSu, py + Math.sin(a) * VT.markerSu, VT.surveyorRadius);
  s[v + OE.visitor.type] = Visitor.Surveyor;
  s[v + OE.visitor.target] = 7;
  s[v + OF.e4] = mask;
  s[v + OF.e5] = placed;
  return s;
}

/** CSS px of marker `step` (or a point at `r` su from the Pulsar at that step's angle). */
function px(step: number, r: number = VT.markerSu, cx = 0, cy = 0): [number, number] {
  const a = markerAngle(step);
  return [(cx + Math.cos(a) * r) * SHORT + W / 2, H / 2 - (cy + Math.sin(a) * r) * SHORT];
}

const hit = (s: Float64Array, x: number, y: number): Hit | null => {
  const h = newHit();
  return hitTestSnapshot(s, x, y, W, H, h) ? h : null;
};

describe('Surveyor marker hit-testing', () => {
  it('a press on a drawn marker grabs that marker (its onsets and the placed one)', () => {
    const s = scene();
    for (const step of [4, 8, 12]) {
      const h = hit(s, ...px(step))!;
      expect(h.marker).toBe(step);
      expect(h.id).toBe(9);
      expect(h.kind).toBe(Kind.Visitor);
      expect(h.dial).toBe(false);
    }
    // A few px off still counts.
    const [x, y] = px(8);
    expect(hit(s, x + 5, y)!.marker).toBe(8);
  });

  it('the Surveyor sitting on a marker is still grabbed as itself', () => {
    const h = hit(scene(), ...px(0))!;
    expect(h.id).toBe(9);
    expect(h.marker).toBe(-1);
  });

  it('a rest step, the Pulsar core and empty space are not markers', () => {
    const s = scene();
    // Step 2 is a rest halfway between markers 0 and 4: no marker there (it's the Pulsar dial band).
    const r = hit(s, ...px(2));
    expect(r?.marker ?? -1).toBe(-1);
    // The Pulsar core grabs the Pulsar.
    const c = hit(s, W / 2, H / 2)!;
    expect(c.id).toBe(7);
    expect(c.marker).toBe(-1);
    // Far away: nothing at all.
    expect(hit(s, ...px(8, VT.markerSu * 4))).toBeNull();
  });

  it('reach never overlaps a neighbour: adjacent markers each keep their own half', () => {
    const s = scene(0, 0, 8, 0b11 << 4, 0); // steps 4 and 5 are both onsets
    const [ax, ay] = px(4);
    const [bx, by] = px(5);
    expect(hit(s, ax, ay)!.marker).toBe(4);
    expect(hit(s, bx, by)!.marker).toBe(5);
    expect(hit(s, ax + (bx - ax) * 0.4, ay + (by - ay) * 0.4)!.marker).toBe(4);
    expect(hit(s, ax + (bx - ax) * 0.6, ay + (by - ay) * 0.6)!.marker).toBe(5);
  });

  it('no Pulsar in the snapshot (it went): no markers', () => {
    const s = scene();
    s[SNAP_HEADER + OF.kind] = Kind.Spark; // the Pulsar record is now something else
    expect(hit(s, ...px(8))?.marker ?? -1).toBe(-1);
  });
});

class Sink implements GestureSink {
  log: Array<{ code: number; args: number[] }> = [];
  order: string[] = [];
  intent(code: number, _h: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.log.push({ code, args: [a, b, c, d, e, f] });
    if (code !== Intent.contact) this.order.push(`intent:${code}`);
  }
  contact(): void {
    this.order.push('contact');
  }
  of(code: number): number[][] {
    return this.log.filter((r) => r.code === code).map((r) => r.args);
  }
}

describe('Recogniser: dragging a marker', () => {
  const make = (s = scene()) => {
    const sink = new Sink();
    const rec = new Recognizer(sink, { width: W, height: H, hitTest: (x, y, out) => hitTestSnapshot(s, x, y, W, H, out) });
    return { sink, rec };
  };

  it('press: contact first, then the pickup (op 2) at once; the touch shows as an object touch', () => {
    const { sink, rec } = make();
    rec.down(1, ...px(8), 0);
    expect(sink.order[0]).toBe('contact');
    expect(sink.of(Intent.visitorControl)).toEqual([[9, 2, 8, 0, 0, 0]]);
    const p = rec.pointers.find((q) => q.id === 1)!;
    expect(p.phase).toBe(Phase.Marker);
    expect(Recognizer.visState(p)).toBe(TouchVis.object);
  });

  it('drag and lift: one drop (op 3) at the marker position under the finger, no Pulse, Stream or Mass', () => {
    const { sink, rec } = make();
    const [x0, y0] = px(8);
    rec.down(1, x0 + 2, y0, 0);
    const [x1, y1] = px(10);
    for (let i = 1; i <= 10; i++) rec.move(1, x0 + 2 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10, i * 30);
    rec.tick(2000); // long hold: still no Mass, no Inspector
    rec.up(1, x1 + 2, y1, 2000);
    const drops = sink.of(Intent.visitorControl).filter((a) => a[1] === 3);
    expect(drops.length).toBe(1);
    const [, , step, xs, ys] = drops[0];
    expect(step).toBe(8);
    // The offset from finger to marker is kept: the drop lands on marker 10's ring position.
    const a = markerAngle(10);
    expect(xs).toBeCloseTo(Math.cos(a) * VT.markerSu, 3);
    expect(ys).toBeCloseTo(Math.sin(a) * VT.markerSu, 3);
    for (const code of [Intent.createPulse, Intent.beginStream, Intent.beginMass, Intent.moveObject, Intent.releaseObject]) expect(sink.of(code).length).toBe(0);
  });

  it('a tap on a marker drops it in place (placing it); a cancel sends op 4', () => {
    const { sink, rec } = make();
    rec.down(1, ...px(12), 0);
    rec.up(1, ...px(12), 60);
    expect(sink.of(Intent.visitorControl).map((a) => a[1])).toEqual([2, 3]);
    expect(sink.of(Intent.createPulse).length).toBe(0);
    rec.down(2, ...px(4), 100);
    rec.cancel(2, 150);
    expect(sink.of(Intent.visitorControl).slice(-1)[0].slice(0, 3)).toEqual([9, 4, 4]);
  });

  it('a press away from the markers is still an ordinary tap (Pulse)', () => {
    const { sink, rec } = make();
    rec.down(1, ...px(8, VT.markerSu * 3), 0);
    rec.up(1, ...px(8, VT.markerSu * 3), 60);
    expect(sink.of(Intent.createPulse).length).toBe(1);
    expect(sink.of(Intent.visitorControl).length).toBe(0);
  });
});
