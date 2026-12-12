import { describe, expect, it } from 'vitest';
import { Camera, CAM_SIZE, cameraPan, distanceGain, glintAt, HOME_CAMERA, outsideDistance, PIXEL_ZOOM_STEPS, placeSound, readCamera, wrap, ZOOM_MAX, ZOOM_MIN, type CameraState } from './camera';
import { intentToWorld, viewEvents, viewSnapshot as transformSnap } from './view';
import { pxToSu, panFromX } from './units';
import { EF, EVT_SLOT, Intent, OF, OE, SH, SNAP_HEADER, SNAP_SIZE, OBJ_STRIDE } from './protocol';
import { Kind } from './types';

const P = { x: 0, y: 0 };
const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('wrap', () => {
  it('wraps into [−size/2, size/2)', () => {
    close(wrap(0.4, 1), 0.4);
    close(wrap(0.6, 1), -0.4);
    close(wrap(-0.6, 1), 0.4);
    close(wrap(3.25, 1), 0.25);
  });
});

describe('screen → world', () => {
  const cam = new Camera(800, 400, 3); // landscape: home screen 2 × 1 su, field 6 × 3 su
  it('sizes the field as 3 × 3 home screens', () => {
    close(cam.screenW, 2);
    close(cam.screenH, 1);
    close(cam.fieldW, 6);
    close(cam.fieldH, 3);
  });
  it('is identical to pxToSu at Home, 1×', () => {
    const a = { x: 0, y: 0 };
    for (const [px, py] of [[0, 0], [400, 200], [800, 400], [123, 321]]) {
      pxToSu(px, py, 800, 400, a);
      cam.screenToWorld(px, py, P);
      close(P.x, a.x);
      close(P.y, a.y);
    }
  });
  it('follows the camera centre and zoom', () => {
    cam.x = 1;
    cam.y = -0.5;
    cam.zoom = 2;
    cam.screenToWorld(400, 200, P); // screen centre → camera centre
    close(P.x, 1);
    close(P.y, -0.5);
    cam.screenToWorld(800, 0, P); // top-right corner: +1 su, +0.5 su on screen → half that in world
    close(P.x, 1 + 1 / 2);
    close(P.y, -0.5 + 0.5 / 2);
    cam.zoom = 1 / 3;
    cam.screenToWorld(800, 400, P); // bottom-right at 0.33×: (+1, −0.5) × 3 from the centre, wrapped
    close(P.x, wrap(1 + 3, 6));
    close(P.y, wrap(-0.5 - 1.5, 3));
  });
  it('wraps across the seam (a torus)', () => {
    cam.x = 2.9;
    cam.y = 0;
    cam.zoom = 1;
    cam.screenToWorld(800, 200, P); // right edge: x = 3.9 → −2.1
    close(P.x, -2.1);
  });
  it('round-trips world → px → world', () => {
    cam.x = -2.2;
    cam.y = 1.1;
    cam.zoom = 1.7;
    for (const [wx, wy] of [[-2, 1], [-2.5, 1.4], [2.9, -1.4]]) {
      const px = cam.worldToPx(wx, wy, { x: 0, y: 0 });
      cam.screenToWorld(px.x, px.y, P);
      close(P.x, wrap(wx, 6), 1e-9);
      close(P.y, wrap(wy, 3), 1e-9);
    }
  });
  it('rewrites Intent payloads into world su (points move; lengths and velocities stay: the same instrument at every zoom)', () => {
    cam.x = 2;
    cam.y = -1;
    cam.zoom = 2;
    const f = [0.5, 0.25, 0.1, 1, -1, 1];
    intentToWorld(Intent.releaseMass, f, cam);
    close(f[0], 2.25);
    close(f[1], -0.875);
    expect(f[2]).toBe(0.1); // radius: not ÷ zoom
    expect(f[3]).toBe(1); // vx
    expect(f[4]).toBe(-1); // vy
    close(f[5], 1); // parkNoSnap untouched
    const g = [7, 0.5, 0.5, 0, 0, 0];
    intentToWorld(Intent.moveObject, g, cam);
    close(g[0], 7); // object id untouched
    close(g[1], 2.25);
    close(g[2], -0.75);
    const h = [1, 2, 3, 4, 5, 6];
    expect(intentToWorld(Intent.setMacro, h, cam)).toBe(false);
    expect(h).toEqual([1, 2, 3, 4, 5, 6]);
    // The fling that deletes keeps its velocity too; nothing to move.
    const d = [9, 3, -2];
    expect(intentToWorld(Intent.deleteObject, d, cam)).toBe(false);
    expect(d).toEqual([9, 3, -2]);
  });
  it('the same gesture makes the same matter at 1/3× and 3× (radius and throw in world su)', () => {
    const at = (z: number): number[] => {
      const c = new Camera(800, 400, 3);
      c.zoom = z;
      const f = [0, 0, 0.12, 0.8, 0.3, 0];
      intentToWorld(Intent.releaseMass, f, c);
      return f.slice(2, 5);
    };
    expect(at(ZOOM_MIN)).toEqual(at(1));
    expect(at(ZOOM_MAX)).toEqual(at(1));
  });
});

describe('camera motion', () => {
  it('zooms about the cursor and clamps to 0.33×–3×', () => {
    const cam = new Camera(800, 400, 3);
    const before = cam.screenToWorld(700, 100, { x: 0, y: 0 });
    cam.zoomAt(700, 100, 2.5);
    const after = cam.screenToWorld(700, 100, { x: 0, y: 0 });
    close(after.x, before.x);
    close(after.y, before.y);
    cam.zoomAt(400, 200, 100);
    expect(cam.zoom).toBe(ZOOM_MAX);
    cam.zoomAt(400, 200, 0.0001);
    expect(cam.zoom).toBe(ZOOM_MIN);
  });
  it('snaps gently to 1× near it, but not while zooming', () => {
    const cam = new Camera(800, 400, 3);
    cam.zoom = 1.08;
    cam.zooming = true;
    cam.update(0.5);
    close(cam.zoom, 1.08);
    cam.zooming = false;
    for (let i = 0; i < 60; i++) cam.update(1 / 60);
    expect(cam.zoom).toBe(1);
    cam.zoom = 1.5;
    cam.update(1);
    close(cam.zoom, 1.5);
  });
  it('slides on after a fling and stops', () => {
    const cam = new Camera(800, 400, 3);
    cam.fling(-800, 0); // finger left → camera right
    cam.update(1 / 60);
    expect(cam.x).toBeGreaterThan(0);
    for (let i = 0; i < 600; i++) cam.update(1 / 60);
    expect(cam.vx).toBe(0);
  });
  it('eases Home in half a second', () => {
    const cam = new Camera(800, 400, 3);
    cam.x = 2.8;
    cam.y = -1.2;
    cam.zoom = 0.4;
    cam.goHome();
    cam.update(0.1);
    expect(cam.x).toBeLessThan(2.8);
    expect(cam.x).toBeGreaterThan(2);
    for (let i = 0; i < 40; i++) cam.update(1 / 60);
    expect(cam.x).toBe(0);
    expect(cam.y).toBe(0);
    expect(cam.zoom).toBe(1);
  });
});

describe('sound through the camera', () => {
  it('pans exactly as today at Home, 1×', () => {
    for (const x of [-1, -0.3, 0, 0.42, 1]) close(cameraPan(x, 2, 2, 1, 1), panFromX(x, 2, 1));
  });
  it('is full level in view, −18 dB at two long sides beyond, then silent', () => {
    expect(outsideDistance(0.9, 0.4, 2, 1)).toBe(0);
    expect(distanceGain(0, 2)).toBe(1);
    close(20 * Math.log10(distanceGain(4, 2)), -18, 1e-9);
    close(20 * Math.log10(distanceGain(2, 2)), -9, 1e-9);
    expect(distanceGain(4.4, 2)).toBe(0);
    expect(distanceGain(10, 2)).toBe(0);
  });
  it('measures the fall-off in the long side: portrait and landscape hear a 3 × 3 field alike, never silent', () => {
    const worst = (w: number, h: number, z: number): number => {
      const c = new Camera(w, h, 3);
      c.zoom = z;
      const out: [number, number] = [0, 0];
      let min = 1;
      for (let i = 0; i <= 120; i++)
        for (let j = 0; j <= 120; j++) {
          placeSound((i / 120 - 0.5) * c.fieldW, (j / 120 - 0.5) * c.fieldH, c, out);
          min = Math.min(min, out[1]);
        }
      return 20 * Math.log10(min);
    };
    // Worst case in the field (dB): 16:9 about −10.3 at 1×, −13.8 at 3×; 390 × 844 about −9.9 and −13.2.
    for (const [w, h] of [[1920, 1080], [390, 844], [844, 390], [1080, 1080]])
      for (const z of [ZOOM_MIN, 1, ZOOM_MAX]) {
        const db = worst(w, h, z);
        expect(db).toBeGreaterThan(-18);
        expect(Number.isFinite(db)).toBe(true);
      }
    close(worst(390, 844, 1), worst(844, 390, 1), 1e-9);
    close(worst(1920, 1080, 1), -10.3, 0.1);
    close(worst(1920, 1080, 3), -13.8, 0.1);
    close(worst(390, 844, 1), -9.9, 0.1);
    close(worst(390, 844, 3), -13.2, 0.1);
    // Portrait: the far corner straight above, at 1×, is the same distance in long sides as landscape's to the side.
    const p = new Camera(390, 844, 3);
    const out: [number, number] = [0, 0];
    placeSound(0, p.fieldH / 2 - 1e-9, p, out);
    expect(out[1]).toBeGreaterThan(0);
  });
  it('narrows the image a little when zoomed out', () => {
    expect(Math.abs(cameraPan(1, 2, 2, 1, ZOOM_MIN))).toBeLessThan(Math.abs(cameraPan(1, 2, 2, 1, 1)));
  });
});

describe('glints', () => {
  it('sit on the edge towards the object, and not for on-screen objects', () => {
    expect(glintAt(100, 100, 800, 400, 10)).toBeNull();
    const g = glintAt(2000, 200, 800, 400, 10)!;
    close(g.x, 790);
    close(g.y, 200);
    const c = glintAt(-400, -200, 800, 400, 10)!;
    expect(c.x).toBeLessThan(400);
    expect(c.y).toBeCloseTo(10, 6);
  });
});

describe('snapshot → view', () => {
  it('moves objects into the view, wrapped, and scales for the hit test', () => {
    const cam = new Camera(800, 400, 3);
    cam.x = 2.5;
    cam.y = 0;
    cam.zoom = 2;
    const s = new Float64Array(SNAP_SIZE);
    s[SH.objectCount] = 2;
    let o = SNAP_HEADER;
    s[o + OF.kind] = Kind.Mass;
    s[o + OF.x] = -2.9; // just across the seam from the camera
    s[o + OF.y] = 0.2;
    s[o + OF.radius] = 0.05;
    o += OBJ_STRIDE;
    s[o + OF.kind] = Kind.String;
    s[o + OF.x] = 2.9;
    s[o + OF.y] = 0;
    s[o + OE.string.x2] = -2.9; // the other end, across the seam
    s[o + OE.string.y2] = 0;
    const d = new Float64Array(SNAP_SIZE);
    transformSnap(s, d, cam, 1);
    close(d[SNAP_HEADER + OF.x], 0.6);
    close(d[SNAP_HEADER + OF.y], 0.2);
    close(d[o + OF.x], 0.4);
    close(d[o + OE.string.x2], 0.6); // short way round, not across the screen
    close(d[SH.worldW], 1);
    transformSnap(s, d, cam, cam.zoom);
    close(d[SNAP_HEADER + OF.x], 1.2);
    close(d[SNAP_HEADER + OF.radius], 0.1);
  });
});

describe('closed field (today\'s world)', () => {
  it('starts closed at Home and ignores pan and zoom until opened', () => {
    const cam = new Camera(800, 400);
    expect(cam.open).toBe(false);
    close(cam.fieldW, 2);
    cam.panByPx(100, 50);
    cam.zoomAt(400, 200, 2);
    cam.fling(1000, 0);
    cam.update(0.1);
    expect([cam.x, cam.y, cam.zoom]).toEqual([0, 0, 1]);
    cam.openField();
    close(cam.fieldW, 6);
    expect([cam.x, cam.y]).toEqual([0, 0]); // exactly Home, not wrap noise
    cam.panByPx(100, 0);
    expect(cam.x).toBeLessThan(0);
  });
  it('maps screen ↔ world exactly like pxToSu, without wrapping matter just past the edge', () => {
    const cam = new Camera(800, 400);
    const a = { x: 0, y: 0 };
    for (const [px, py] of [[0, 0], [820, 200], [-30, 450]]) {
      pxToSu(px, py, 800, 400, a);
      cam.screenToWorld(px, py, P);
      close(P.x, a.x);
      close(P.y, a.y);
    }
  });
  it('is an identity on snapshots, events and Intents', () => {
    const cam = new Camera(800, 400);
    const s = new Float64Array(SNAP_SIZE);
    s[SH.worldW] = 2;
    s[SH.worldH] = 1;
    s[SH.objectCount] = 1;
    s[SNAP_HEADER + OF.kind] = Kind.Mass;
    s[SNAP_HEADER + OF.x] = 1.04; // just past the right edge
    s[SNAP_HEADER + OF.y] = -0.3;
    s[SNAP_HEADER + OF.radius] = 0.05;
    const d = new Float64Array(SNAP_SIZE);
    transformSnap(s, d, cam, 1);
    expect(Array.from(d)).toEqual(Array.from(s));
    const ev = new Float64Array(EVT_SLOT);
    ev[EF.x] = -1.1;
    ev[EF.y] = 0.4;
    viewEvents(ev, 1, EVT_SLOT, cam);
    expect([ev[EF.x], ev[EF.y]]).toEqual([-1.1, 0.4]);
    const f = [1.02, 0.3, 0.1, 2, -1, 0];
    intentToWorld(Intent.releaseMass, f, cam);
    expect(f).toEqual([1.02, 0.3, 0.1, 2, -1, 0]);
  });
  it('hears everything as today: pan from x, full level', () => {
    const cam = new Camera(800, 400);
    const out: [number, number] = [0, 0];
    for (const x of [-1.2, -0.4, 0, 0.7, 1.05]) {
      placeSound(x, 0.3, cam, out);
      close(out[0], panFromX(x, 2, 1));
      expect(out[1]).toBe(1);
    }
  });
});

describe('pixel chips', () => {
  it('settle on whole-number scales when let go', () => {
    const cam = new Camera(800, 400, 3);
    cam.zoomSteps = PIXEL_ZOOM_STEPS;
    cam.zoom = 1.6;
    for (let i = 0; i < 120; i++) cam.update(1 / 60);
    expect(cam.zoom).toBe(2);
    cam.zoom = 0.4;
    for (let i = 0; i < 120; i++) cam.update(1 / 60);
    close(cam.zoom, 1 / 3);
    expect(cam.moving).toBe(false);
  });
});

describe('the CAM record', () => {
  it('round-trips, and decodes garbage as Home', () => {
    const cam = new Camera(800, 400, 3);
    cam.x = 1.5;
    cam.y = -0.25;
    cam.zoom = 0.5;
    const buf = new Float64Array(CAM_SIZE);
    cam.write(buf);
    const out = { ...HOME_CAMERA } as CameraState;
    readCamera(buf, 0, out);
    expect([out.x, out.y, out.zoom, out.tiles, out.fieldW, out.visW]).toEqual([1.5, -0.25, 0.5, 3, 6, 4]);
    readCamera(new Float64Array(CAM_SIZE), 0, out);
    expect(out).toEqual(HOME_CAMERA);
    buf[3] = NaN;
    readCamera(buf, 0, out);
    expect(out).toEqual(HOME_CAMERA);
  });
});
