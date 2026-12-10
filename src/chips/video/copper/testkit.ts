/**
 * Test helpers for Copper and Silt (no GL): drive a FakeScene into VideoFrames, or build a world with
 * exactly the given objects and voices. Imported only by tests.
 */
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, SH, OF, SNAP_HEADER, OBJ_STRIDE, RH, VF, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, TS } from '../../../core/protocol';
import { FakeScene, type FakeSceneOptions } from '../../../render/fake-scene';
import { VoiceMap } from '../../../render/events';
import { profileFor } from '../../../render/quality';
import { newPalette } from '../palette';
import type { VideoFrame } from '../types';

export const SR = 48000;

/** Drives a FakeScene into VideoFrames (snapshot, report, fired events) at 60 fps. */
export class Rig {
  scene: FakeScene;
  snap = new Float64Array(SNAP_SIZE);
  rep = new Float64Array(REPORT_SIZE);
  voices = new VoiceMap();
  fired = new Float64Array(EVT_SLOT * 512);
  palette = newPalette();
  t: number;
  wall = 0;
  constructor(
    opts: Partial<FakeSceneOptions> = {},
    t0 = 6.2,
    readonly worldW = 16 / 9,
    readonly worldH = 1,
  ) {
    this.scene = new FakeScene({ worldW, worldH, ...opts });
    this.t = t0 * SR;
  }
  next(extra: Partial<VideoFrame> = {}, dt = 1 / 60): VideoFrame {
    const t0 = this.t;
    this.t += dt * SR;
    this.wall += dt;
    this.scene.writeSnapshot(this.t, this.snap);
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
    return frameOf(this.snap, this.rep, this.voices, { count: n, data: this.fired }, this.palette, this.t, this.wall, dt, this.worldW, this.worldH, extra);
  }
}

export function frameOf(
  snap: Float64Array,
  rep: Float64Array | null,
  voices: VoiceMap,
  fired: { count: number; data: Float64Array },
  palette: ReturnType<typeof newPalette>,
  t: number,
  wall: number,
  dt: number,
  worldW: number,
  worldH: number,
  extra: Partial<VideoFrame> = {},
): VideoFrame {
  const short = 720;
  return {
    sample: t,
    time: t / SR,
    sampleRate: SR,
    dt,
    wall,
    hasWorld: true,
    snap,
    report: rep,
    voices,
    fired,
    touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
    firstTouch: { active: false, x: 0, y: 0, age: 0 },
    touched: true,
    palette,
    screen: { pxW: Math.round(short * worldW), pxH: Math.round(short * worldH), worldW, worldH, pxPerSu: short, cssPerSu: short },
    crunch: 0.3,
    quality: profileFor(1),
    safeLight: true,
    reducedMotion: false,
    memory: null,
    ...extra,
  };
}

export interface Obj {
  id: number;
  kind: number;
  x: number;
  y: number;
  r?: number;
  flags?: number;
  temp?: number;
  e?: Record<number, number>;
}
export interface Voice {
  id: number;
  amp: number;
  pitch?: number;
  harsh?: number;
  sharing?: number;
}

/** A hand-built world: exactly these objects and voices, advanced by `step()`. */
export class World {
  snap = new Float64Array(SNAP_SIZE);
  rep = new Float64Array(REPORT_SIZE);
  voices = new VoiceMap();
  fired = new Float64Array(EVT_SLOT * 16);
  firedN = 0;
  palette = newPalette();
  t = 10 * SR;
  wall = 1;
  objs: Obj[] = [];
  vox: Voice[] = [];
  audio = true;
  touches: Array<{ x: number; y: number }> = [];
  header: Record<number, number> = {};
  report: Record<number, number> = {};
  constructor(
    readonly worldW = 16 / 9,
    readonly worldH = 1,
  ) {}
  /** Queue an event for the next frame. */
  event(type: number, x: number, y: number, strength = 1, id = -1): void {
    const o = this.firedN++ * EVT_SLOT;
    this.fired[o + EF.type] = type;
    this.fired[o + EF.time] = this.t;
    this.fired[o + EF.x] = x;
    this.fired[o + EF.y] = y;
    this.fired[o + EF.strength] = strength;
    this.fired[o + EF.id] = id;
  }
  step(extra: Partial<VideoFrame> = {}, dt = 1 / 60): VideoFrame {
    this.t += dt * SR;
    this.wall += dt;
    const s = this.snap;
    s.fill(0);
    s[SH.time] = this.t;
    s[SH.beat] = (this.t / SR) * 2;
    s[SH.bpm] = 120;
    s[SH.beatsPerBar] = 4;
    s[SH.timeMul] = 1;
    s[SH.started] = 1;
    s[SH.elasticity] = 0.5;
    s[SH.viscosity] = 0.3;
    s[SH.lastKickTime] = -1;
    s[SH.anchorId] = -1;
    s[SH.objectCount] = this.objs.length;
    s[SH.video] = 4;
    for (const [k, v] of Object.entries(this.header)) s[Number(k)] = v;
    this.objs.forEach((o, i) => {
      const b = SNAP_HEADER + i * OBJ_STRIDE;
      s[b + OF.id] = o.id;
      s[b + OF.kind] = o.kind;
      s[b + OF.x] = o.x;
      s[b + OF.y] = o.y;
      s[b + OF.radius] = o.r ?? 0.04;
      s[b + OF.temperature] = o.temp ?? 0.5;
      s[b + OF.flags] = o.flags ?? 0;
      for (const [k, v] of Object.entries(o.e ?? {})) s[b + Number(k)] = v;
    });
    let rep: Float64Array | null = null;
    if (this.audio) {
      rep = this.rep;
      rep.fill(0);
      rep[RH.seq] = this.t;
      rep[RH.time] = this.t;
      rep[RH.pressure] = 1;
      rep[RH.sampleRate] = SR;
      rep[RH.tickRate] = 60;
      rep[RH.lastKickTime] = -1;
      for (const [k, v] of Object.entries(this.report)) rep[Number(k)] = v;
      rep[RH.voiceCount] = this.vox.length;
      this.vox.forEach((v, i) => {
        const o = REPORT_VOICES_BASE + i * REPORT_VOICE_STRIDE;
        rep![o + VF.id] = v.id;
        rep![o + VF.amp] = v.amp;
        rep![o + VF.pitch] = v.pitch ?? 220;
        rep![o + VF.harsh] = v.harsh ?? 0;
        rep![o + VF.sharing] = v.sharing ?? 0;
      });
    }
    this.voices.update(rep);
    const f = frameOf(s, rep, this.voices, { count: this.firedN, data: this.fired }, this.palette, this.t, this.wall, dt, this.worldW, this.worldH, extra);
    this.firedN = 0;
    if (this.touches.length) {
      const d = new Float64Array(84);
      d[TS.count] = this.touches.length;
      this.touches.forEach((p, k) => {
        const o = TS.base + k * TS.stride;
        d[o + TS.id] = k + 1;
        d[o + TS.x] = p.x;
        d[o + TS.y] = p.y;
        d[o + TS.state] = 1;
      });
      f.touches = { count: this.touches.length, data: d, nowMs: 0 };
    }
    return f;
  }
}
