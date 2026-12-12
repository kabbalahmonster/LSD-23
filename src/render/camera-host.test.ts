import { describe, it, expect } from 'vitest';
import { HostCamera } from './camera-host';
import { SnapshotHistory, lerpSnapshot } from './snapshots';
import { GlintTracker, GLINT_MAX_PX, GLINT_INSET, GLINT_FLOATS, glintTriangle } from './glints';
import { VoiceMap } from './events';
import { Camera, CAM_SIZE, HOME_CAMERA, type CameraState } from '../core/camera';
import { SH, OF, OE, TS, EF, EVT_SLOT, SNAP_HEADER, OBJ_STRIDE, SNAP_SIZE, TOUCH_STATE_SIZE, REPORT_SIZE, RH, VF, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE } from '../core/protocol';
import { Kind } from '../core/types';
import { worldSize } from '../core/units';
import type { ScreenInfo } from '../chips/video/types';

const CSS_W = 1600;
const CSS_H = 900;
const WS = worldSize(CSS_W, CSS_H);

function snap(time: number, objs: Array<{ id: number; kind: number; x: number; y: number; r?: number }>, worldW = WS.w * 3, worldH = WS.h * 3): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = time + 1;
  s[SH.time] = time;
  s[SH.worldW] = worldW;
  s[SH.worldH] = worldH;
  s[SH.objectCount] = objs.length;
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.radius] = o.r ?? 0.02;
  });
  return s;
}

function openCam(x: number, y: number, zoom: number): CameraState {
  const c = new Camera(CSS_W, CSS_H, 3);
  c.x = x;
  c.y = y;
  c.zoom = zoom;
  const rec = new Float64Array(CAM_SIZE);
  c.write(rec);
  const h = new HostCamera();
  return { ...h.read(rec) };
}

const screen = (): ScreenInfo => ({ pxW: 1600, pxH: 900, worldW: WS.w, worldH: WS.h, pxPerSu: 900, cssPerSu: WS.pxPerSu });

describe('the camera in the render host (26 N1)', () => {
  it('is an exact identity while the field is closed: same arrays, same numbers', () => {
    const h = new HostCamera();
    h.read(new Float64Array(CAM_SIZE)); // never written: Home
    expect(h.open).toBe(false);
    const w = snap(10, [{ id: 1, kind: Kind.Mass, x: 0.5, y: -0.2 }], WS.w, WS.h);
    expect(h.snapshot(w)).toBe(w);
    const ts = new Float64Array(TOUCH_STATE_SIZE);
    ts[TS.count] = 1;
    ts[TS.base + TS.x] = 0.3;
    expect(h.touches(ts)).toBe(ts);
    const ev = new Float64Array(EVT_SLOT * 2);
    ev[EF.x] = 0.4;
    h.events(ev, 1);
    expect(ev[EF.x]).toBe(0.4);
    const s = h.screen(screen());
    expect([s.worldW, s.worldH, s.pxPerSu, s.cssPerSu]).toEqual([WS.w, WS.h, 900, WS.pxPerSu]);
    expect([s.zoom, s.camX, s.camY, s.fieldW, s.fieldH]).toEqual([1, 0, 0, WS.w, WS.h]);
    expect([h.wrapW, h.wrapH]).toEqual([0, 0]);
  });

  it('a closed field ignores a stray camera position (the record decodes to Home)', () => {
    const c = new Camera(CSS_W, CSS_H, 1);
    c.x = 0.5; // ignored: closed
    const rec = new Float64Array(CAM_SIZE);
    c.write(rec);
    rec[1] = 0.7;
    rec[3] = 2;
    const h = new HostCamera();
    h.read(rec);
    expect(h.open).toBe(false);
    expect([h.cam.x, h.cam.y, h.cam.zoom]).toEqual([0, 0, 1]);
  });

  it('open: the snapshot, events and fingers move into the view; the screen says how much is visible', () => {
    const h = new HostCamera();
    h.set(openCam(WS.w * 1.2, 0, 0.5));
    expect(h.open).toBe(true);
    const fw = WS.w * 3;
    // An object just across the seam from the camera is drawn the short way round.
    const w = snap(10, [{ id: 1, kind: Kind.Mass, x: -fw / 2 + 0.1, y: 0.25 }]);
    const v = h.snapshot(w);
    expect(v).not.toBe(w);
    expect(v[SNAP_HEADER + OF.x]).toBeCloseTo(fw / 2 - WS.w * 1.2 + 0.1, 9);
    expect(v[SNAP_HEADER + OF.y]).toBeCloseTo(0.25, 9);
    expect(v[SH.worldW]).toBeCloseTo(WS.w / 0.5, 9);
    // The world snapshot itself is untouched (Déjà vu records it).
    expect(w[SNAP_HEADER + OF.x]).toBeCloseTo(-fw / 2 + 0.1, 12);
    const ev = new Float64Array(EVT_SLOT);
    ev[EF.x] = WS.w * 1.2 + 0.3;
    h.events(ev, 1);
    expect(ev[EF.x]).toBeCloseTo(0.3, 9);
    const ts = new Float64Array(TOUCH_STATE_SIZE);
    ts[TS.count] = 1;
    ts[TS.base + TS.x] = 0.3;
    ts[TS.base + TS.radius] = 0.05;
    const tv = h.touches(ts);
    expect(tv).not.toBe(ts);
    expect(tv[TS.base + TS.x]).toBeCloseTo(0.6, 12);
    expect(tv[TS.base + TS.radius]).toBeCloseTo(0.1, 12);
    expect(ts[TS.base + TS.x]).toBe(0.3);
    const s = h.screen(screen());
    expect(s.worldW).toBeCloseTo(WS.w * 2, 9);
    expect(s.pxPerSu).toBeCloseTo(450, 9);
    expect(s.cssPerSu).toBeCloseTo(WS.pxPerSu * 0.5, 9);
    expect(s.zoom).toBe(0.5);
    expect(s.fieldW).toBeCloseTo(fw, 9);
    // Pixels per su still agree with the visible world.
    expect(s.pxW / s.worldW).toBeCloseTo(s.pxPerSu, 6);
  });

  it('interpolates the short way round the seam while the field is open (no sweep, no freeze)', () => {
    const fw = WS.w * 3;
    const fh = WS.h * 3;
    const a = snap(0, [{ id: 1, kind: Kind.Spark, x: fw / 2 - 0.02, y: 0 }]);
    const b = snap(100, [{ id: 1, kind: Kind.Spark, x: -fw / 2 + 0.02, y: 0 }]);
    const out = new Float64Array(SNAP_SIZE);
    lerpSnapshot(a, b, 0.25, out, undefined, fw, fh);
    expect(out[SNAP_HEADER + OF.x]).toBeCloseTo(fw / 2 - 0.01, 9); // still gliding toward the seam
    lerpSnapshot(a, b, 0.75, out, undefined, fw, fh);
    expect(out[SNAP_HEADER + OF.x]).toBeCloseTo(fw / 2 + 0.01, 9); // just past it: the view wraps it into place
    const h = new HostCamera();
    h.set(openCam(-fw / 2 + 0.3, 0, 1));
    const v = h.snapshot(out);
    expect(v[SNAP_HEADER + OF.x]).toBeCloseTo(-0.29, 9);
    // Closed: today's rule (a teleport just appears at b).
    lerpSnapshot(a, b, 0.5, out);
    expect(out[SNAP_HEADER + OF.x]).toBe(-fw / 2 + 0.02);
    // Through SnapshotHistory, with the wrap sizes from the camera.
    const hist = new SnapshotHistory();
    hist.push(a);
    hist.push(b);
    hist.interpolate(50, out, fw, fh);
    expect(Math.abs(out[SNAP_HEADER + OF.x])).toBeCloseTo(fw / 2, 9);
  });

  it('Stream points and String ends cross the seam the short way too', () => {
    const fw = WS.w * 3;
    const fh = WS.h * 3;
    const a = snap(0, [{ id: 2, kind: Kind.String, x: 0, y: fh / 2 - 0.01 }]);
    const b = snap(100, [{ id: 2, kind: Kind.String, x: 0, y: fh / 2 - 0.01 }]);
    a[SNAP_HEADER + OE.string.y2] = fh / 2 - 0.02;
    b[SNAP_HEADER + OE.string.y2] = -fh / 2 + 0.02;
    const out = new Float64Array(SNAP_SIZE);
    lerpSnapshot(a, b, 0.5, out, undefined, fw, fh);
    expect(out[SNAP_HEADER + OE.string.y2]).toBeCloseTo(fh / 2, 9);
  });
});

function report(voices: Array<{ id: number; amp: number }>): Float64Array {
  const r = new Float64Array(REPORT_SIZE);
  r[RH.seq] = Math.random() + 1;
  r[RH.sampleRate] = 48000;
  r[RH.voiceCount] = voices.length;
  voices.forEach((v, i) => {
    const b = REPORT_VOICES_BASE + i * REPORT_VOICE_STRIDE;
    r[b + VF.id] = v.id;
    r[b + VF.amp] = v.amp;
  });
  return r;
}

describe('off-screen glints (26 "Picture"; rule 1)', () => {
  const look = { reducedMotion: false, highContrast: false };
  const step = (t: GlintTracker, w: Float64Array, rep: Float64Array | null, cam: CameraState, frames: number, dt = 1 / 60, lk = look) => {
    const vm = new VoiceMap();
    vm.update(rep);
    let n = 0;
    for (let i = 0; i < frames; i++) n = t.update(w, true, rep, vm, cam, CSS_W, CSS_H, dt, lk);
    return n;
  };

  it('none while the field is closed, whatever is audible', () => {
    const t = new GlintTracker();
    const w = snap(0, [{ id: 1, kind: Kind.Mass, x: 3, y: 0 }]);
    expect(step(t, w, report([{ id: 1, amp: 0.5 }]), { ...HOME_CAMERA }, 30)).toBe(0);
  });

  it('one glint on the edge toward an audible off-screen object, sized by loudness, never a step to full', () => {
    const t = new GlintTracker();
    const cam = openCam(0, 0, 1);
    const w = snap(0, [
      { id: 1, kind: Kind.Mass, x: WS.w * 1.2, y: 0 }, // off right, loud
      { id: 2, kind: Kind.Mass, x: -WS.w * 1.2, y: 0 }, // off left, quiet
      { id: 3, kind: Kind.Mass, x: 0, y: WS.h * 1.1 }, // off top, silent
      { id: 4, kind: Kind.Mass, x: 0.1, y: 0 }, // on screen, loud
      { id: 5, kind: Kind.Pulse, x: 0, y: -WS.h * 1.1 }, // a wavefront: never
    ]);
    const rep = report([
      { id: 1, amp: 0.4 },
      { id: 2, amp: 0.03 },
      { id: 4, amp: 0.5 },
      { id: 5, amp: 0.5 },
    ]);
    expect(step(t, w, rep, cam, 1)).toBe(1); // the quiet one is still below the floor after one frame
    // After one frame the loud glint is still small (slewed, never a step to full).
    expect(t.out[3]).toBeLessThan(GLINT_MAX_PX * 0.75);
    expect(step(t, w, rep, cam, 2)).toBe(2);
    const sizeAt = (id: number) => {
      for (let i = 0; i < t.count; i++) {
        const o = i * GLINT_FLOATS;
        if ((id === 1 && t.out[o] > CSS_W / 2) || (id === 2 && t.out[o] < CSS_W / 2)) return t.out[o + 3];
      }
      return -1;
    };
    // After half a second it's near full size.
    step(t, w, rep, cam, 30);
    expect(sizeAt(1)).toBeGreaterThan(GLINT_MAX_PX * 0.9);
    expect(sizeAt(2)).toBeLessThan(sizeAt(1));
    // On the edge, inset, pointing outward.
    for (let i = 0; i < t.count; i++) {
      const o = i * GLINT_FLOATS;
      const right = t.out[o] > CSS_W / 2;
      expect(t.out[o]).toBeCloseTo(right ? CSS_W - GLINT_INSET : GLINT_INSET, 6);
      expect(t.out[o + 1]).toBeCloseTo(CSS_H / 2, 6);
      expect(Math.cos(t.out[o + 2])).toBeCloseTo(right ? 1 : -1, 6);
    }
  });

  it('follows the camera across the seam (the short way), and fades out when the object comes on screen', () => {
    const t = new GlintTracker();
    const fw = WS.w * 3;
    const w = snap(0, [{ id: 1, kind: Kind.Mass, x: fw / 2 - 0.1, y: 0 }]);
    const rep = report([{ id: 1, amp: 0.3 }]);
    // Camera just across the seam on the left: the object is a short way to the LEFT.
    expect(step(t, w, rep, openCam(-fw / 2 + WS.w, 0, 1), 20)).toBe(1);
    expect(t.out[0]).toBeCloseTo(GLINT_INSET, 6);
    // Now on screen: no glint is drawn.
    expect(step(t, w, rep, openCam(fw / 2 - 0.2, 0, 1), 1)).toBe(0);
    // Back off screen at once: it grows back from where it had faded to, not from full.
    const n = step(t, w, rep, openCam(-fw / 2 + WS.w, 0, 1), 1);
    expect(n).toBe(1);
    // Zoomed out far enough, the object is on screen again.
    expect(step(t, w, rep, openCam(-fw / 2 + WS.w, 0, 1 / 3), 1)).toBe(0);
  });

  it('shrinks slowly when the sound stops, and goes when the object dies', () => {
    const t = new GlintTracker();
    const cam = openCam(0, 0, 1);
    const w = snap(0, [{ id: 1, kind: Kind.Mass, x: WS.w * 1.2, y: 0 }]);
    step(t, w, report([{ id: 1, amp: 0.15 }]), cam, 60);
    const full = t.out[3];
    step(t, w, report([]), cam, 6);
    expect(t.count).toBe(1);
    expect(t.out[3]).toBeLessThan(full);
    expect(t.out[3]).toBeGreaterThan(full * 0.7);
    expect(step(t, snap(1, []), report([]), cam, 1)).toBe(0);
    expect(t.tracked).toBe(0);
  });

  it('Reduced motion slews more slowly; High contrast keeps a bigger minimum', () => {
    const cam = openCam(0, 0, 1);
    const w = snap(0, [{ id: 1, kind: Kind.Mass, x: WS.w * 1.2, y: 0 }]);
    const rep = report([{ id: 1, amp: 0.4 }]);
    const a = new GlintTracker();
    const b = new GlintTracker();
    step(a, w, rep, cam, 6, 1 / 60, look);
    step(b, w, rep, cam, 6, 1 / 60, { reducedMotion: true, highContrast: false });
    expect(b.out[3]).toBeLessThan(a.out[3]);
    const c = new GlintTracker();
    step(c, w, report([{ id: 1, amp: 0.006 }]), cam, 120, 1 / 60, { reducedMotion: false, highContrast: true });
    expect(c.out[3]).toBeGreaterThanOrEqual(7);
  });

  it('the outline triangle contains the fill triangle', () => {
    const f = new Float32Array(6);
    const o = new Float32Array(6);
    glintTriangle(100, 50, 0.3, 12, 0, f, 0);
    glintTriangle(100, 50, 0.3, 12, 2, o, 0);
    const area = (p: Float32Array) => Math.abs((p[2] - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (p[3] - p[1])) / 2;
    expect(area(o)).toBeGreaterThan(area(f));
  });
});
