/**
 * Navigation (26, N1): the gesture handler, the camera's publication, and the whole input path through a fake DOM
 * (Map mode makes no matter, Intents leave in world su, setField goes first, the hit test reads through the camera,
 * M and Home, Pause). The field-closed identity is covered by the existing input tests, which run unchanged.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Camera, CAM, readCamera, HOME_CAMERA, type CameraState, FIELD_TILES } from '../core/camera';
import { Intent, IF, SH, OF, SNAP_HEADER } from '../core/protocol';
import { Kind } from '../core/types';
import { TripleBuffer } from '../core/channels';
import { createChannels, type Channels } from '../app/channels';
import { Navigator, CameraPublisher, NAV, type NavWriter } from './navigation';
import { attachInput, type InputController } from './pointer';
import { IntentWriter } from './intents';
import { hitTestSnapshot, newHit } from './hittest';
import { hoverInfo } from './keys';
import { viewSnapshot } from '../core/view';
import { SNAP_SIZE } from '../core/protocol';
import { degreeFromY } from '../core/units';

const W = 800;
const H = 600;
const SHORT = 600;

function recWriter(): NavWriter & { log: number[][] } {
  let h = 0;
  const log: number[][] = [];
  return {
    log,
    write: (code, _h, a = 0) => {
      log.push([code, a]);
      return true;
    },
    nextHandle: () => ++h,
  };
}

describe('Navigator: Map mode and the field', () => {
  it('starts closed at Home; Home and pans do nothing while closed', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    expect(nav.open).toBe(false);
    expect(nav.away).toBe(false);
    expect(nav.home()).toBe(false);
    cam.panByPx(100, 0);
    expect(cam.x).toBe(0);
  });

  it('Map mode opens the field once, sending setField(3) through the writer, and calls the hooks', () => {
    const cam = new Camera(W, H);
    const w = recWriter();
    const maps: boolean[] = [];
    let opened = 0;
    const nav = new Navigator(cam, w, { map: (on) => maps.push(on), opened: () => opened++ });
    nav.setMap(true);
    nav.setMap(true);
    expect(nav.map).toBe(true);
    expect(cam.tiles).toBe(FIELD_TILES);
    expect(w.log).toEqual([[Intent.setField, 3]]);
    expect(opened).toBe(1);
    nav.setMap(false);
    nav.toggleMap();
    expect(maps).toEqual([true, false, true]);
    // It stays open, and doesn't send again.
    nav.setMap(false);
    expect(nav.open).toBe(true);
    expect(nav.openField()).toBe(false);
    expect(w.log.length).toBe(1);
  });

  it('who gets a press: Map mode takes every one; otherwise only a mouse right/middle press on empty space; never while paused', () => {
    const nav = new Navigator(new Camera(W, H), recWriter());
    expect(nav.wantsDown(false, 0, false)).toBe(false);
    expect(nav.wantsDown(true, 0, false)).toBe(false);
    expect(nav.wantsDown(true, 2, false)).toBe(true);
    expect(nav.wantsDown(true, 1, false)).toBe(true);
    expect(nav.wantsDown(true, 2, true)).toBe(false); // on an object: a String, as today
    expect(nav.wantsDown(false, 2, false)).toBe(false);
    nav.setMap(true);
    expect(nav.wantsDown(false, 0, true)).toBe(true);
    nav.paused = true;
    expect(nav.wantsDown(false, 0, false)).toBe(false);
    expect(nav.wantsDown(true, 2, false)).toBe(false);
  });

  it('desktop: a right/middle press opens nothing until it drags past the threshold, then pans from the press', () => {
    const cam = new Camera(W, H);
    const w = recWriter();
    const nav = new Navigator(cam, w);
    // A plain click: owned, but nothing opens or moves.
    nav.down(1, 400, 300, 0);
    expect(nav.owns(1)).toBe(true);
    nav.move(1, 400 + NAV.dragPx - 1, 300, 20);
    expect(nav.up(1, 400 + NAV.dragPx - 1, 300, 40)).toBe(true);
    expect(nav.open).toBe(false);
    expect(w.log).toEqual([]);
    expect([cam.x, cam.y, cam.vx, cam.dragging]).toEqual([0, 0, 0, false]);
    // A real drag: opens the field once it passes the threshold, and the world follows the cursor from the press.
    nav.down(2, 400, 300, 100);
    nav.move(2, 405, 300, 110);
    expect(nav.open).toBe(false);
    nav.move(2, 460, 300, 130);
    expect(w.log).toEqual([[Intent.setField, 3]]);
    expect(cam.x).toBeCloseTo(-60 / SHORT, 9);
    nav.up(2, 460, 300, 900);
    expect(cam.dragging).toBe(false);
  });

  it('one finger pans: the world moves with the finger', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    nav.down(1, 400, 300, 0);
    expect(nav.owns(1)).toBe(true);
    nav.move(1, 500, 250, 400);
    expect(cam.x).toBeCloseTo(-100 / SHORT, 9);
    expect(cam.y).toBeCloseTo(-50 / SHORT, 9);
    expect(nav.away).toBe(true);
    nav.up(1, 500, 250, 1000); // slow lift: no fling
    expect(cam.vx).toBe(0);
    expect(nav.owns(1)).toBe(false);
    expect(cam.dragging).toBe(false);
  });

  it('a quick release flings (momentum), which slides and eases to a stop', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    nav.down(1, 400, 300, 0);
    for (let i = 1; i <= 5; i++) nav.move(1, 400 + i * 20, 300, i * 10);
    nav.up(1, 500, 300, 55);
    expect(cam.vx).toBeLessThan(0); // finger went right, the camera slides left
    const x0 = cam.x;
    nav.tick(100, 0.05);
    expect(cam.x).toBeLessThan(x0);
    for (let i = 0; i < 200; i++) nav.tick(100 + i * 16, 0.016);
    expect(cam.vx).toBe(0);
  });

  it('a pinch zooms about the pinch centre (the world point under it stays put)', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    const before = cam.screenToWorld(500, 300, { x: 0, y: 0 });
    nav.down(1, 450, 300, 0);
    nav.down(2, 550, 300, 10);
    expect(cam.zooming).toBe(true);
    nav.move(1, 400, 300, 50);
    nav.move(2, 600, 300, 60);
    expect(cam.zoom).toBeCloseTo(2, 6);
    const after = cam.screenToWorld(500, 300, { x: 0, y: 0 });
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    // Lift one: carries on panning with the other, no jump.
    nav.up(2, 600, 300, 70);
    const x0 = cam.x;
    nav.move(1, 400, 300, 80);
    expect(cam.x).toBe(x0);
    // The last lift of a pinch is not a tap and doesn't fling.
    nav.up(1, 400, 300, 90);
    expect(cam.vx).toBe(0);
    expect(cam.homing).toBe(false);
    expect(cam.zooming).toBe(false);
  });

  it('double-tap in Map mode goes Home over half a second', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    cam.panByPx(300, -120);
    cam.zoomAt(400, 300, 2.5);
    expect(nav.away).toBe(true);
    nav.down(1, 300, 300, 1000);
    nav.up(1, 302, 301, 1080);
    expect(cam.homing).toBe(false);
    nav.down(1, 305, 302, 1200);
    nav.up(1, 305, 302, 1260);
    expect(cam.homing).toBe(true);
    for (let t = 0; t < 0.6; t += 0.05) nav.tick(2000, 0.05);
    expect([cam.x, cam.y, cam.zoom]).toEqual([0, 0, 1]);
    expect(nav.away).toBe(false);
  });

  it('two taps too far apart or too slow are not a double-tap; taps outside Map mode never go Home', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    cam.panByPx(200, 0);
    nav.down(1, 300, 300, 0);
    nav.up(1, 300, 300, 50);
    nav.down(1, 300 + NAV.doubleTapPx + 5, 300, 150);
    nav.up(1, 300 + NAV.doubleTapPx + 5, 300, 200);
    expect(cam.homing).toBe(false);
    nav.down(1, 300, 300, 1000);
    nav.up(1, 300, 300, 1050);
    nav.down(1, 300, 300, 1050 + NAV.doubleTapMs + 1);
    nav.up(1, 300, 300, 1050 + NAV.doubleTapMs + 40);
    expect(cam.homing).toBe(false);
    nav.setMap(false);
    // A desktop pan's quick clicks: still no Home.
    nav.down(5, 300, 300, 5000);
    nav.up(5, 300, 300, 5040);
    nav.down(5, 300, 300, 5100);
    nav.up(5, 300, 300, 5140);
    expect(cam.homing).toBe(false);
  });

  it('wheel: zooms on empty space (opening the field), keeps its meaning over an object, eases off the 1× snap after', () => {
    const cam = new Camera(W, H);
    const w = recWriter();
    const nav = new Navigator(cam, w);
    expect(nav.wheel(400, 300, 100, 0, true)).toBe(false);
    expect(nav.open).toBe(false);
    expect(nav.wheel(400, 300, -300, 0, false)).toBe(true);
    expect(w.log).toEqual([[Intent.setField, 3]]);
    expect(cam.zoom).toBeCloseTo(Math.exp(300 * NAV.wheelPerPx), 9);
    expect(cam.zooming).toBe(true);
    nav.tick(NAV.wheelIdleMs + 1, 0.016);
    expect(cam.zooming).toBe(false);
    // In Map mode it zooms over objects too.
    nav.setMap(true);
    expect(nav.wheel(400, 300, 100, 1000, true)).toBe(true);
    nav.paused = true;
    expect(nav.wheel(400, 300, 100, 2000, false)).toBe(false);
  });

  it('pause stops the momentum', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    cam.fling(2000, 0);
    expect(cam.vx).not.toBe(0);
    nav.paused = true;
    expect(cam.vx).toBe(0);
  });

  it('pixel chips settle on their zoom steps', () => {
    const cam = new Camera(W, H);
    const nav = new Navigator(cam, recWriter());
    nav.setMap(true);
    cam.zoomSteps = [1 / 3, 1 / 2, 1, 2, 3];
    cam.zoomAt(400, 300, 1.7);
    for (let i = 0; i < 120; i++) nav.tick(i * 16, 0.016);
    expect(cam.zoom).toBe(2);
  });
});

describe('CameraPublisher', () => {
  it('publishes the CAM record to every target only when the camera changed', () => {
    const a = new TripleBuffer(16, false);
    const b = new TripleBuffer(16, false);
    const cam = new Camera(W, H);
    const pub = new CameraPublisher([a, b]);
    expect(pub.publish(cam, true)).toBe(true);
    expect(pub.publish(cam)).toBe(false);
    const out = {} as CameraState;
    expect(readCamera(a.read(), 0, out)).toMatchObject({ x: 0, y: 0, zoom: 1, tiles: 1 });
    cam.openField();
    cam.panByPx(60, 0);
    expect(pub.publish(cam)).toBe(true);
    expect(pub.version).toBe(2);
    const fa = a.read();
    const fb = b.read();
    expect(fa[CAM.tiles]).toBe(3);
    expect(fb[CAM.x]).toBeCloseTo(-60 / SHORT, 9);
    expect(readCamera(fb, 0, out).x).toBeCloseTo(cam.x, 12);
    // A target that never got a frame reads Home.
    expect(readCamera(new TripleBuffer(16, false).read(), 0, out)).toMatchObject(HOME_CAMERA);
  });
});

describe('IntentWriter through the camera', () => {
  const read = (ch: Channels): number[][] => {
    const out: number[][] = [];
    for (let o = ch.intents.peek(); o >= 0; o = ch.intents.peek()) {
      const d = ch.intents.data;
      out.push([d[o + IF.type], d[o + IF.p0], d[o + IF.p0 + 1], d[o + IF.p0 + 2], d[o + IF.p0 + 3], d[o + IF.p0 + 4], d[o + IF.p0 + 5]]);
      ch.intents.release();
    }
    return out;
  };

  it('closed field: payloads leave untouched (identity)', () => {
    const ch = createChannels(false);
    const w = new IntentWriter(ch.intents, ch.touch, ch.clock);
    w.camera = new Camera(W, H);
    w.write(Intent.createString, 1, 0.1, 0.2, -0.3, 0.4);
    w.write(Intent.releaseMass, 2, 0.5, -0.25, 0.08, 1.5, -2, 1);
    expect(read(ch)).toEqual([
      [Intent.createString, 0.1, 0.2, -0.3, 0.4, 0, 0],
      [Intent.releaseMass, 0.5, -0.25, 0.08, 1.5, -2, 1],
    ]);
  });

  it('open field: points through the camera; lengths and velocities unchanged at any zoom; other fields untouched', () => {
    const ch = createChannels(false);
    const w = new IntentWriter(ch.intents, ch.touch, ch.clock);
    const cam = new Camera(W, H);
    cam.openField();
    cam.x = 1;
    cam.y = -0.5;
    cam.zoom = 2;
    w.camera = cam;
    w.write(Intent.createPulse, 1, 0.2, 0.1, 1);
    w.write(Intent.releaseMass, 2, 0.2, 0.1, 0.08, 1, -2, 1);
    w.write(Intent.moveObject, 3, 42, 0.4, 0, 2);
    w.write(Intent.visitorControl, 4, 7, 3, 5, 0.2, 0.2);
    w.write(Intent.setMacro, 5, 2, 0.75);
    const r = read(ch);
    expect(r[0][0]).toBe(Intent.createPulse);
    expect(r[0][1]).toBeCloseTo(1.1, 12);
    expect(r[0][2]).toBeCloseTo(-0.45, 12);
    expect(r[0][3]).toBe(1);
    expect(r[1].slice(1)).toEqual([1.1, -0.45, 0.08, 1, -2, 1].map((v, i) => (i < 2 ? expect.closeTo(v, 12) : v)));
    expect(r[2][1]).toBe(42);
    expect(r[2][2]).toBeCloseTo(1.2, 12);
    expect(r[2][4]).toBe(2);
    expect(r[3].slice(1, 4)).toEqual([7, 3, 5]);
    expect(r[3][4]).toBeCloseTo(1.1, 12);
    expect(r[4]).toEqual([Intent.setMacro, 2, 0.75, 0, 0, 0, 0]);
  });
});

describe('hit test and hover through the camera', () => {
  function snapWithMass(x: number, y: number, r = 0.05): Float64Array {
    const s = new Float64Array(SNAP_SIZE);
    s[SH.seq] = 1;
    s[SH.objectCount] = 1;
    s[SH.beatsPerBar] = 4;
    s[SH.timeMul] = 1;
    const o = SNAP_HEADER;
    s[o + OF.id] = 9;
    s[o + OF.kind] = Kind.Mass;
    s[o + OF.x] = x;
    s[o + OF.y] = y;
    s[o + OF.radius] = r;
    return s;
  }

  it('finds a Mass in another tile once the camera is over it, and sizes it by zoom', () => {
    const cam = new Camera(W, H);
    cam.openField();
    const world = snapWithMass(1.8, 0.4);
    const view = new Float64Array(SNAP_SIZE);
    const hit = newHit();
    viewSnapshot(world, view, cam, cam.zoom);
    expect(hitTestSnapshot(view, 400, 300, W, H, hit, cam.zoom)).toBe(false);
    cam.x = 1.8;
    cam.y = 0.4;
    cam.zoom = 3;
    viewSnapshot(world, view, cam, cam.zoom);
    // 0.05 su × 3 × 600 px = 90 px radius: a press 100 px off centre is still on it (pad 20 px).
    expect(hitTestSnapshot(view, 500, 300, W, H, hit, cam.zoom)).toBe(true);
    expect(hit.id).toBe(9);
    expect(hit.radiusPx).toBeCloseTo(90, 9);
  });

  it('the hover preview reads pitch from WORLD height and beats from world distance', () => {
    const cam = new Camera(W, H);
    cam.openField();
    cam.y = 1; // a tile up
    const info = hoverInfo(null, 400, 300, W, H, undefined, cam);
    expect(info.ySu).toBe(0); // drawn at the cursor
    expect(info.degree).toBe(degreeFromY(1));
    const closed = hoverInfo(null, 400, 300, W, H, undefined, new Camera(W, H));
    expect(closed.degree).toBe(degreeFromY(0));
  });
});

// ───────────────────────── The whole input path, through a fake DOM ─────────────────────────

type Fn = (e: unknown) => void;
class FakeTarget {
  private l = new Map<string, Set<Fn>>();
  addEventListener(t: string, f: Fn): void {
    if (!this.l.has(t)) this.l.set(t, new Set());
    this.l.get(t)!.add(f);
  }
  removeEventListener(t: string, f: Fn): void {
    this.l.get(t)?.delete(f);
  }
  emit(t: string, e: unknown): void {
    for (const f of this.l.get(t) ?? []) f(e);
  }
}

const g = globalThis as Record<string, unknown>;
let saved: Record<string, unknown> = {};

function ptr(id: number, x: number, y: number, t: number, o: { type?: string; button?: number; buttons?: number } = {}) {
  return { pointerId: id, pointerType: o.type ?? 'touch', button: o.button ?? 0, buttons: o.buttons ?? 0, clientX: x, clientY: y, timeStamp: t, pressure: 0.5, preventDefault() {} };
}
function key(code: string, t = 0, extra: Record<string, unknown> = {}) {
  return { code, key: code, repeat: false, ctrlKey: false, altKey: false, metaKey: false, target: null, defaultPrevented: false, timeStamp: t, preventDefault() {}, ...extra };
}

describe('attachInput with a camera', () => {
  let ch: Channels;
  let canvas: FakeTarget;
  let keys: FakeTarget;
  let cam: Camera;
  let input: InputController;
  let maps: boolean[];

  beforeEach(() => {
    saved = { window: g.window, document: g.document, requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame };
    g.window = new FakeTarget();
    g.document = { documentElement: { style: {} }, body: { style: {} }, activeElement: null };
    g.requestAnimationFrame = () => 1;
    g.cancelAnimationFrame = () => undefined;
    ch = createChannels(false);
    canvas = Object.assign(new FakeTarget(), {
      style: {},
      parentElement: null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
      setPointerCapture: () => undefined,
    });
    keys = new FakeTarget();
    cam = new Camera(W, H);
    maps = [];
    input = attachInput(canvas as unknown as HTMLElement, ch, { camera: cam, haptics: false, keyTarget: keys as unknown as HTMLElement, map: (on) => maps.push(on) });
  });
  afterEach(() => {
    input.detach();
    Object.assign(g, saved);
  });

  const intents = (): number[][] => {
    const out: number[][] = [];
    for (let o = ch.intents.peek(); o >= 0; o = ch.intents.peek()) {
      const d = ch.intents.data;
      out.push([d[o + IF.type], d[o + IF.p0], d[o + IF.p0 + 1], d[o + IF.p0 + 2], d[o + IF.p0 + 3], d[o + IF.p0 + 4], d[o + IF.p0 + 5]]);
      ch.intents.release();
    }
    return out;
  };
  const tap = (x: number, y: number, t: number, type = 'touch') => {
    canvas.emit('pointerdown', ptr(1, x, y, t, { type }));
    canvas.emit('pointerup', ptr(1, x, y, t + 60, { type }));
  };
  const MATTER = new Set<number>([Intent.createPulse, Intent.createSparks, Intent.beginMass, Intent.beginStream, Intent.createPulsar, Intent.createString, Intent.beginVoid, Intent.contact]);

  it('publishes Home at once; the field stays closed and a tap is exactly as today', () => {
    expect(readCamera(ch.camRender.read(), 0, {} as CameraState)).toMatchObject({ tiles: 1, zoom: 1 });
    expect(ch.camSim.read()[CAM.seq]).toBeGreaterThan(0);
    tap(500, 200, 0);
    const pulse = intents().find((r) => r[0] === Intent.createPulse)!;
    expect(pulse[1]).toBeCloseTo(100 / SHORT, 12);
    expect(pulse[2]).toBeCloseTo(100 / SHORT, 12);
    expect(input.nav!.open).toBe(false);
  });

  it('M: Map mode on opens the field (setField first), and nothing a finger or a matter key does makes matter', () => {
    keys.emit('keydown', key('KeyM'));
    expect(input.nav!.map).toBe(true);
    expect(maps).toEqual([true]);
    const first = intents();
    expect(first).toEqual([[Intent.setField, 3, 0, 0, 0, 0, 0]]);
    // A minute of hard navigating, compressed: taps, double-taps, drags, flicks, pinches, holds, matter keys.
    let t = 1000;
    for (let i = 0; i < 20; i++) {
      tap(200 + i * 10, 300, t);
      t += 100;
      canvas.emit('pointerdown', ptr(2, 300, 300, t));
      for (let k = 1; k < 8; k++) canvas.emit('pointermove', ptr(2, 300 + k * 30, 300 - k * 10, t + k * 8));
      canvas.emit('pointerup', ptr(2, 510, 230, t + 64));
      t += 200;
      canvas.emit('pointerdown', ptr(3, 350, 300, t));
      canvas.emit('pointerdown', ptr(4, 450, 300, t + 5));
      canvas.emit('pointermove', ptr(3, 300, 300, t + 40));
      canvas.emit('pointermove', ptr(4, 500, 300, t + 45));
      canvas.emit('pointerup', ptr(3, 300, 300, t + 80));
      canvas.emit('pointerup', ptr(4, 500, 300, t + 90));
      t += 200;
      canvas.emit('pointerdown', ptr(5, 400, 400, t));
      canvas.emit('pointerup', ptr(5, 400, 400, t + 900)); // a long hold: would be a Mass
      t += 1000;
      for (const c of ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyW', 'KeyE']) {
        keys.emit('keydown', key(c, t));
        keys.emit('keyup', key(c, t + 30));
      }
      t += 100;
    }
    const during = intents();
    expect(during.filter((r) => MATTER.has(r[0])).length).toBe(0);
    expect(during.length).toBe(0);
    expect(input.nav!.away).toBe(true);
    // Leaving Map mode: matter again, at the world point under the finger.
    keys.emit('keydown', key('KeyM', t));
    expect(maps).toEqual([true, false]);
    const c = { x: 0, y: 0 };
    cam.screenToWorld(500, 200, c);
    tap(500, 200, t + 100);
    const pulse = intents().find((r) => r[0] === Intent.createPulse)!;
    expect(pulse[1]).toBeCloseTo(c.x, 9);
    expect(pulse[2]).toBeCloseTo(c.y, 9);
  });

  it('desktop: right-drag on empty space opens the field and pans; setField leaves before the next world Intent', () => {
    canvas.emit('pointerdown', ptr(7, 400, 300, 0, { type: 'mouse', button: 2, buttons: 2 }));
    canvas.emit('pointermove', ptr(7, 460, 300, 20, { type: 'mouse', buttons: 2 }));
    canvas.emit('pointerup', ptr(7, 460, 300, 400, { type: 'mouse', button: 2 }));
    expect(cam.x).toBeCloseTo(-60 / SHORT, 9);
    tap(400, 300, 1000, 'mouse');
    const r = intents();
    expect(r[0]).toEqual([Intent.setField, 3, 0, 0, 0, 0, 0]);
    expect(r.filter((x) => x[0] === Intent.createString).length).toBe(0); // the drag panned, no String
    const pulse = r.find((x) => x[0] === Intent.createPulse)!;
    expect(r.indexOf(pulse)).toBeGreaterThan(0);
    expect(pulse[1]).toBeCloseTo(-60 / SHORT, 9);
  });

  it('desktop: a plain right-click or middle-click on empty space opens no field and makes nothing', () => {
    canvas.emit('pointerdown', ptr(9, 400, 300, 0, { type: 'mouse', button: 2, buttons: 2 }));
    canvas.emit('pointermove', ptr(9, 405, 303, 20, { type: 'mouse', buttons: 2 }));
    canvas.emit('pointerup', ptr(9, 405, 303, 60, { type: 'mouse', button: 2 }));
    canvas.emit('pointerdown', ptr(10, 300, 200, 100, { type: 'mouse', button: 1, buttons: 4 }));
    canvas.emit('pointerup', ptr(10, 300, 200, 150, { type: 'mouse', button: 1 }));
    expect(input.nav!.open).toBe(false);
    expect(cam.tiles).toBe(1);
    const r = intents().filter((x) => x[0] !== Intent.contact);
    expect(r).toEqual([]);
  });

  it('desktop: right-drag starting on an object still makes a String; the wheel on it keeps its meaning; on empty space it zooms', () => {
    // A Mass in the tile to the right, brought under the cursor by the camera.
    input.nav!.openField();
    cam.x = 1.5;
    const f = ch.snapMain.writeFrame();
    f[SH.seq] = 1;
    f[SH.objectCount] = 1;
    f[SNAP_HEADER + OF.id] = 11;
    f[SNAP_HEADER + OF.kind] = Kind.Mass;
    f[SNAP_HEADER + OF.x] = 1.5;
    f[SNAP_HEADER + OF.radius] = 0.06;
    ch.snapMain.publish();
    intents();
    canvas.emit('pointerdown', ptr(8, 400, 300, 0, { type: 'mouse', button: 2, buttons: 2 }));
    canvas.emit('pointermove', ptr(8, 600, 300, 50, { type: 'mouse', buttons: 2 }));
    canvas.emit('pointerup', ptr(8, 600, 300, 100, { type: 'mouse', button: 2 }));
    const s = intents().find((r) => r[0] === Intent.createString)!;
    expect(s[1]).toBeCloseTo(1.5, 9); // starts at the Mass, in world su
    expect(s[3]).toBeCloseTo(1.5 + 200 / SHORT, 9);
    expect(cam.x).toBe(1.5);
    // Wheel on the Mass: its size, as today.
    const wheel = (x: number, y: number, dy: number, t: number) => canvas.emit('wheel', { clientX: x, clientY: y, deltaY: dy, deltaMode: 0, ctrlKey: false, timeStamp: t, preventDefault() {} });
    wheel(400, 300, -100, 200);
    const sz = intents().find((r) => r[0] === Intent.setObjectValue)!;
    expect(sz[1]).toBe(11);
    expect(cam.zoom).toBe(1);
    // Wheel on empty space: zoom.
    wheel(100, 100, -100, 300);
    expect(cam.zoom).toBeGreaterThan(1);
    expect(intents().length).toBe(0);
  });

  it('Home key: back to the centre over half a second; Home on a control that used it is left alone', () => {
    input.nav!.setMap(true);
    cam.panByPx(200, 100);
    keys.emit('keydown', key('Home', 0, { defaultPrevented: true }));
    expect(cam.homing).toBe(false);
    keys.emit('keydown', key('Home'));
    expect(cam.homing).toBe(true);
  });

  it('paused: no navigation, M and Home are swallowed, and the momentum stops', () => {
    input.nav!.setMap(true);
    cam.fling(3000, 0);
    input.setOptions({ paused: true });
    expect(cam.vx).toBe(0);
    keys.emit('keydown', key('KeyM'));
    expect(input.nav!.map).toBe(true);
    canvas.emit('pointerdown', ptr(1, 400, 300, 0));
    expect(input.nav!.activeCount).toBe(0);
    input.setOptions({ paused: false });
    keys.emit('keydown', key('KeyM'));
    expect(input.nav!.map).toBe(false);
  });

  it('`,` and `.` are not bound (kept for rotation in N2)', () => {
    input.nav!.setMap(true);
    intents();
    keys.emit('keydown', key('Comma'));
    keys.emit('keydown', key('Period'));
    expect(cam.rotation).toBe(0);
    expect(intents().length).toBe(0);
  });
});
