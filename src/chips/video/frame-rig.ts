/**
 * Test and screenshot helper (not shipped: only tests import it): drives a scripted FakeScene into VideoFrames at a
 * fixed frame rate, the same way the render host does (snapshot, report, voices, fired events), and builds frames
 * holding exactly the objects a test asks for.
 *
 * With a scripted camera (FakeSceneOptions.camera, 26 N1) it does what the host does with the CAM record: the world
 * snapshot (kept in `world`) and the fired events go into the camera's view, and the screen info says how much world
 * is visible. Without one, nothing changes.
 */
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, SH, OF, RH, VF, SNAP_HEADER, OBJ_STRIDE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE } from '../../core/protocol';
import { FakeScene, type FakeSceneOptions } from '../../render/fake-scene';
import { VoiceMap } from '../../render/events';
import { profileFor } from '../../render/quality';
import { HostCamera } from '../../render/camera-host';
import { newPalette } from './palette';
import type { VideoFrame } from './types';

export const SR = 48000;

export class FrameRig {
  scene: FakeScene;
  snap = new Float64Array(SNAP_SIZE);
  rep = new Float64Array(REPORT_SIZE);
  voices = new VoiceMap();
  fired = new Float64Array(EVT_SLOT * 512);
  touch = new Float64Array(84);
  palette = newPalette();
  t: number;
  wall = 0;
  /** The world snapshot (world su) when a camera is scripted; `snap` is then the view. */
  world = new Float64Array(SNAP_SIZE);
  readonly cam = new HostCamera();
  constructor(
    opts: Partial<FakeSceneOptions> = {},
    t0 = 6.2,
    readonly worldW = 16 / 9,
    readonly worldH = 1,
    readonly short = 720,
  ) {
    this.scene = new FakeScene({ worldW, worldH, ...opts });
    this.t = t0 * SR;
  }
  next(extra: Partial<VideoFrame> = {}, dt = 1 / 60): VideoFrame {
    const t0 = this.t;
    this.t += dt * SR;
    this.wall += dt;
    const camOn = !!this.scene.o.camera;
    if (camOn) this.cam.set(this.scene.cameraAt(this.t, { ...this.cam.cam }));
    this.scene.writeSnapshot(this.t, camOn ? this.world : this.snap);
    if (camOn) this.cam.snapshot(this.world, this.snap);
    this.scene.writeReport(this.t, this.rep);
    this.voices.update(this.rep);
    let n = 0;
    this.scene.events(t0, this.t, (type, time, x, y, strength, id, role, kind, a, b) => {
      if (n >= 512) return;
      const o = n++ * EVT_SLOT;
      const d = this.fired;
      d[o + EF.type] = type;
      d[o + EF.time] = time;
      d[o + EF.x] = x;
      d[o + EF.y] = y;
      d[o + EF.strength] = strength;
      d[o + EF.id] = id;
      d[o + EF.role] = role;
      d[o + EF.kind] = kind;
      d[o + EF.a] = a;
      d[o + EF.b] = b;
    });
    if (camOn) this.cam.events(this.fired, n);
    const short = this.short;
    const screen = { pxW: Math.round(short * this.worldW), pxH: Math.round(short * this.worldH), worldW: this.worldW, worldH: this.worldH, pxPerSu: short, cssPerSu: short };
    if (camOn) this.cam.screen(screen);
    return {
      sample: this.t,
      time: this.t / SR,
      sampleRate: SR,
      dt,
      wall: this.wall,
      hasWorld: true,
      snap: this.snap,
      report: this.rep,
      voices: this.voices,
      fired: { count: n, data: this.fired },
      touches: { count: 0, data: this.touch, nowMs: 0 },
      firstTouch: { active: false, x: 0, y: 0, age: 0 },
      touched: true,
      palette: this.palette,
      screen,
      crunch: 0.3,
      quality: profileFor(1),
      safeLight: true,
      reducedMotion: false,
      memory: null,
      ...extra,
    };
  }
}

export interface ObjSpec {
  id: number;
  kind: number;
  x: number;
  y: number;
  r?: number;
  flags?: number;
  temp?: number;
  vx?: number;
  vy?: number;
  /** Raw field offsets (OF/OE) → values. */
  e?: Record<number, number>;
}

/** Write exactly these objects into a frame's snapshot (no scripted scene, no report unless given). */
export function setWorld(f: VideoFrame, objs: ObjSpec[], keepReport = false): VideoFrame {
  const s = f.snap;
  s.fill(0, SNAP_HEADER);
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.vx] = o.vx ?? 0;
    s[b + OF.vy] = o.vy ?? 0;
    s[b + OF.radius] = o.r ?? 0.03;
    s[b + OF.temperature] = o.temp ?? 0.8;
    s[b + OF.flags] = o.flags ?? 0;
    for (const [k, v] of Object.entries(o.e ?? {})) s[b + Number(k)] = v;
  });
  s[SH.objectCount] = objs.length;
  s[SH.ringAlpha] = 0;
  s[SH.lastKickTime] = -1;
  s[SH.bangTime] = 0;
  f.fired.count = 0;
  if (!keepReport) {
    f.report = null;
    (f.voices as VoiceMap).update(null);
  }
  return f;
}

let seq = 1;
/** Give a frame a Chip Report holding exactly these voices (and optional header values). */
export function setVoices(f: VideoFrame, voices: Array<{ id: number; amp: number; pitch?: number; harsh?: number; sharing?: number; role?: number }>, header: Partial<Record<keyof typeof RH, number>> = {}): VideoFrame {
  const r = new Float64Array(REPORT_SIZE);
  r[RH.seq] = seq++;
  r[RH.sampleRate] = SR;
  r[RH.pressure] = 1;
  r[RH.tickRate] = 60;
  r[RH.lastKickTime] = -1;
  r[RH.voiceCount] = voices.length;
  voices.forEach((v, i) => {
    const b = REPORT_VOICES_BASE + i * REPORT_VOICE_STRIDE;
    r[b + VF.id] = v.id;
    r[b + VF.amp] = v.amp;
    r[b + VF.pitch] = v.pitch ?? 220;
    r[b + VF.harsh] = v.harsh ?? 0;
    r[b + VF.sharing] = v.sharing ?? 0;
    r[b + VF.role] = v.role ?? 6;
  });
  for (const [k, v] of Object.entries(header)) r[RH[k as keyof typeof RH]] = v as number;
  f.report = r;
  (f.voices as VoiceMap).update(r);
  return f;
}

/** A frame with nothing in it: no world objects, no report, no events. */
export function quietFrame(rig: FrameRig, extra: Partial<VideoFrame> = {}): VideoFrame {
  return setWorld(rig.next(extra), []);
}
