import { describe, it, expect } from 'vitest';
import type { RequestWriter } from '../core/sim-contract';
import { Role, Tier } from '../core/types';
import { Camera, CAM_SIZE, readCamera, writeCamera, HOME_CAMERA, FALL_DB } from '../core/camera';
import { TripleBuffer } from '../core/channels';
import { panFromX } from '../core/units';
import { CameraRequests } from './camera-requests';

type Call = [string, ...unknown[]];

/** Records every argument by position, as the real writer reads them (an omitted optional = undefined). */
class Recorder implements RequestWriter {
  calls: Call[] = [];
  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket?: number): void {
    this.calls.push(['claim', time, id, tier, priority, role, keeper, visitor, socket]);
  }
  strike(time: number, id: number, role: Role, hz: number, strength: number, pan: number, echo: boolean, decayMul?: number, attackSoft?: number): void {
    this.calls.push(['strike', time, id, role, hz, strength, pan, echo, decayMul, attackSoft]);
  }
  sustain(time: number, id: number, hz: number, level: number, harsh: number, pan: number, glide?: number): void {
    this.calls.push(['sustain', time, id, hz, level, harsh, pan, glide]);
  }
  couple(...a: unknown[]): void {
    this.calls.push(['couple', ...a]);
  }
  release(...a: unknown[]): void {
    this.calls.push(['release', ...a]);
  }
  setLevel(...a: unknown[]): void {
    this.calls.push(['setLevel', ...a]);
  }
  system(...a: unknown[]): void {
    this.calls.push(['system', ...a]);
  }
}

const W = 16 / 9;
const CSS_W = 1600;
const CSS_H = 900;

function rig(bodies: Record<number, { x: number; y: number }>) {
  const rec = new Recorder();
  const req = new CameraRequests(rec, (id) => bodies[id]);
  const cam = new Camera(CSS_W, CSS_H);
  const buf = new Float64Array(CAM_SIZE);
  /** Publish the camera as the main thread would, and decode it as the Sim Worker does. */
  const sync = () => {
    cam.write(buf);
    readCamera(buf, 0, req.cam);
  };
  return { rec, req, cam, sync };
}

/** The same requests through a CameraRequests and straight to a recorder. */
function script(w: RequestWriter): void {
  w.claim(10, 1, Tier.Full, 3, Role.Lead, false, false, 0);
  w.strike(11, 1, Role.Lead, 440, 0.7, 0.3, false);
  w.strike(12, 2, Role.Kick, 55, 0.9, -0.2, true, 1.5, 0.1);
  w.strike(13, 99, Role.Bell, 880, 0.5, 0.1, false, 1, 0); // bodiless
  w.sustain(14, 3, 220, 0.4, 0.2, -0.5);
  w.sustain(15, 3, 221, 0.45, 0.25, -0.4, 0.05);
  w.couple(16, 1, 3, 0.5, 2);
  w.release(17, 3);
  w.setLevel(18, 4, 0.8, false);
  w.system(19, 7, 1, 1, 2, 3);
}

describe('CameraRequests: the listener is the camera (26, N1)', () => {
  const bodies = { 1: { x: 0.3, y: 0.1 }, 2: { x: -0.6, y: -0.3 }, 3: { x: 0.1, y: 0.4 } };

  it('closed field at Home: an exact identity (same calls, same arguments)', () => {
    const direct = new Recorder();
    script(direct);
    const { rec, req, sync } = rig(bodies);
    sync();
    expect(req.identity).toBe(true);
    script(req);
    expect(rec.calls).toEqual(direct.calls);
    // An untouched camSim (never written) decodes to Home too.
    const fresh = new TripleBuffer(CAM_SIZE, false);
    readCamera(fresh.read(), 0, req.cam);
    expect(req.cam).toEqual({ ...HOME_CAMERA });
    expect(req.identity).toBe(true);
  });

  it('open field at Home, 1×: matter on screen keeps full level and the screen pan', () => {
    const { rec, req, cam, sync } = rig(bodies);
    cam.openField();
    sync();
    expect(req.identity).toBe(false);
    req.strike(0, 1, Role.Lead, 440, 0.7, 0.3, false);
    const [, , , , , s, p] = rec.calls[0] as [string, number, number, number, number, number, number];
    expect(s).toBeCloseTo(0.7, 12);
    expect(p).toBeCloseTo(panFromX(0.3, W, 1), 12);
  });

  it('off screen fades with distance, to silence beyond earshot (strike dropped, still claimed)', () => {
    const far = { 1: { x: 0.3, y: 0.1 } };
    const { rec, req, cam, sync } = rig(far);
    cam.openField();
    // Pan one screen right: the body is now a screen-width-ish to the left, off screen.
    cam.panByPx(-CSS_W, 0);
    sync();
    expect(req.cam.x).toBeCloseTo(W, 9);
    req.strike(0, 1, Role.Lead, 440, 1, 0, false);
    const s1 = (rec.calls[0] as number[])[5];
    expect(s1).toBeLessThan(1);
    expect(s1).toBeGreaterThan(Math.pow(10, FALL_DB / 20) - 1e-9);
    expect((rec.calls[0] as number[])[6]).toBe(-1); // hard left
    // Beyond earshot. (At the default fall-off, −18 dB two screen-widths out, nothing in a 3 × 3 field is ever
    // that far from the view; a shorter fall-off shows the silence.)
    far[1] = { x: -2.5, y: -1.4 };
    for (let i = 0; i < 20; i++) cam.zoomAt(CSS_W / 2, CSS_H / 2, 1.2);
    sync();
    req.cam.fall = 0.25;
    rec.calls.length = 0;
    req.claim(1, 1, Tier.Full, 3, Role.Lead, false, false);
    req.strike(1, 1, Role.Lead, 440, 1, 0, false);
    expect(rec.calls.map((c) => c[0])).toEqual(['claim']);
  });

  it('bodiless voices keep the Governor\'s pan and level wherever the camera is', () => {
    const { rec, req, cam, sync } = rig({});
    cam.openField();
    cam.panByPx(-CSS_W, -CSS_H);
    sync();
    req.strike(5, 42, Role.Bell, 880, 0.6, 0.25, false, 1, 0);
    req.sustain(6, 43, 110, 0.3, 0.1, -0.2);
    expect(rec.calls).toEqual([
      ['strike', 5, 42, Role.Bell, 880, 0.6, 0.25, false, 1, 0],
      ['sustain', 6, 43, 110, 0.3, 0.1, -0.2, undefined],
    ]);
    expect(req.heldCount).toBe(0);
  });

  it('held voices follow the camera, are forgotten on release, and get the Governor\'s values back at Home', () => {
    const b = { 3: { x: 0.1, y: 0.4 }, 4: { x: -0.2, y: 0 } };
    const { rec, req, cam, sync } = rig(b);
    req.sustain(1, 3, 220, 0.4, 0.2, -0.5, 0.05);
    req.sustain(1, 4, 110, 0.5, 0.1, 0.1);
    expect(req.heldCount).toBe(2);
    expect(req.moved).toBe(false);
    rec.calls.length = 0;
    cam.openField();
    cam.panByPx(-CSS_W / 2, 0); // half a screen right
    sync();
    expect(req.moved).toBe(true);
    req.refresh(2);
    expect(req.moved).toBe(false);
    expect(rec.calls.length).toBe(2);
    const c3 = rec.calls.find((c) => c[2] === 3)! as [string, number, number, number, number, number, number, number];
    expect(c3[0]).toBe('sustain');
    expect(c3[3]).toBe(220);
    expect(c3[6]).toBeLessThan(-0.5); // further left now
    expect(c3[7]).toBe(0.05);
    req.release(3, 4);
    expect(req.heldCount).toBe(1);
    // A body that's gone is forgotten on the next refresh.
    delete (b as Record<number, unknown>)[3];
    cam.panByPx(10, 0);
    sync();
    rec.calls.length = 0;
    req.refresh(4);
    expect(rec.calls.length).toBe(0);
    expect(req.heldCount).toBe(0);
    // Back to a closed field: the Governor's own values again.
    b[3] = { x: 0.1, y: 0.4 };
    req.sustain(5, 3, 220, 0.4, 0.2, -0.5, 0.05);
    cam.setScreen(CSS_W, CSS_H, 1);
    sync();
    expect(req.identity).toBe(true);
    rec.calls.length = 0;
    req.refresh(6);
    expect(rec.calls).toEqual([['sustain', 6, 3, 220, 0.4, 0.2, -0.5, 0.05]]);
  });

  it('decodes the camera from a camSim triple buffer, allocation-free into the same object', () => {
    const tb = new TripleBuffer(CAM_SIZE, false);
    const cam = new Camera(CSS_W, CSS_H, 3);
    cam.panByPx(-200, 100);
    writeCamera(cam, tb.writeFrame());
    tb.publish();
    const { req } = rig({});
    const target = req.cam;
    readCamera(tb.read(), 0, req.cam);
    expect(tb.fresh).toBe(true);
    expect(req.cam).toBe(target);
    expect(req.cam.x).toBeCloseTo(cam.x, 12);
    expect(req.cam.tiles).toBe(3);
  });
});
