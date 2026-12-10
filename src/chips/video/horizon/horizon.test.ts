import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, Evt, SH, OF, OE, RH, VF, SNAP_HEADER, OBJ_STRIDE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, TS } from '../../../core/protocol';
import { Kind, Flag, VideoChipId } from '../../../core/types';
import { FakeScene, type FakeSceneOptions } from '../../../render/fake-scene';
import { VoiceMap } from '../../../render/events';
import { profileFor } from '../../../render/quality';
import { MEM_SIZE } from '../../../memory/map';
import { VState, Visitor } from '../../../visitors/types';
import { newPalette } from '../palette';
import { createVideoChip, hasVideoChip } from '../registry';
import type { VideoFrame } from '../types';
import { HorizonCamera, CAM_H, T_OBJ_MAX } from './camera';
import { HorizonScene, VERT_FLOATS, SRC, PRESSURE_LOSS, MIN_BODY, SHARD_RETURN_S, pitchHeight, pitchWavelength, lossFor } from './scene';
import { FACETS, MESH, MESH_FLOATS, HORIZON_ROM_BASE, HORIZON_ROM_BYTES, installHorizonRom, readHorizonRom, horizonRomDamage, templates, REST_BODY } from './mesh';
import { HORIZON_DESCRIPTOR, horizonTier, crunchLook, HORIZON_SHORT } from './index';

const SR = 48000;

/** Drives a FakeScene into VideoFrames at 60 fps. */
class Rig {
  scene: FakeScene;
  snap = new Float64Array(SNAP_SIZE);
  rep = new Float64Array(REPORT_SIZE);
  voices = new VoiceMap();
  fired = new Float64Array(EVT_SLOT * 512);
  palette = newPalette();
  t: number;
  wall = 0;
  constructor(opts: Partial<FakeSceneOptions> = {}, t0 = 6.2) {
    this.scene = new FakeScene(opts);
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
    return baseFrame(this.snap, this.rep, { sample: this.t, time: this.t / SR, wall: this.wall, dt, voices: this.voices, fired: { count: n, data: this.fired }, palette: this.palette, ...extra });
  }
}

function baseFrame(snap: Float64Array, report: Float64Array | null, extra: Partial<VideoFrame> = {}): VideoFrame {
  const voices = new VoiceMap();
  voices.update(report);
  return {
    sample: snap[SH.time],
    time: snap[SH.time] / SR,
    sampleRate: SR,
    dt: 1 / 60,
    wall: 1,
    hasWorld: true,
    snap,
    report,
    voices,
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 8) },
    touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
    firstTouch: { active: false, x: 0, y: 0, age: 0 },
    touched: true,
    palette: newPalette(),
    screen: { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720 },
    crunch: 0.3,
    quality: profileFor(1),
    safeLight: true,
    reducedMotion: false,
    memory: null,
    ...extra,
  };
}

interface Obj {
  id: number;
  kind: number;
  x?: number;
  y?: number;
  r?: number;
  flags?: number;
  e?: Record<number, number>;
}
function world(objs: Obj[], header: Record<number, number> = {}): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.time] = 10 * SR;
  s[SH.beat] = 20;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.started] = 1;
  s[SH.elasticity] = 0.5;
  s[SH.viscosity] = 0.3;
  s[SH.lastKickTime] = -1;
  s[SH.objectCount] = objs.length;
  for (const [k, v] of Object.entries(header)) s[Number(k)] = v;
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x ?? 0;
    s[b + OF.y] = o.y ?? 0;
    s[b + OF.radius] = o.r ?? 0.04;
    s[b + OF.temperature] = 0.5;
    s[b + OF.flags] = o.flags ?? 0;
    for (const [k, v] of Object.entries(o.e ?? {})) s[b + Number(k)] = v;
  });
  return s;
}
function report(voices: Array<{ id: number; amp?: number; pitch?: number; harsh?: number }>, header: Record<number, number> = {}): Float64Array {
  const r = new Float64Array(REPORT_SIZE);
  r[RH.sampleRate] = SR;
  r[RH.tickRate] = 60;
  r[RH.pressure] = 1;
  r[RH.lastKickTime] = -1;
  r[RH.voiceCount] = voices.length;
  for (const [k, v] of Object.entries(header)) r[Number(k)] = v;
  voices.forEach((v, i) => {
    const b = REPORT_VOICES_BASE + i * REPORT_VOICE_STRIDE;
    r[b + VF.id] = v.id;
    r[b + VF.amp] = v.amp ?? 0.5;
    r[b + VF.pitch] = v.pitch ?? 220;
    r[b + VF.harsh] = v.harsh ?? 0;
  });
  return r;
}
function events(list: Array<Partial<Record<keyof typeof EF, number>>>): { count: number; data: Float64Array } {
  const data = new Float64Array(EVT_SLOT * Math.max(1, list.length));
  list.forEach((e, i) => {
    for (const [k, v] of Object.entries(e)) data[i * EVT_SLOT + EF[k as keyof typeof EF]] = v as number;
  });
  return { count: list.length, data };
}

const ALL_KINDS: Obj[] = [
  { id: 1, kind: Kind.Pulsar, x: -0.5, y: -0.2, flags: Flag.Anchor },
  { id: 2, kind: Kind.Pulse, x: -0.5, y: -0.2, r: 0.3, flags: Flag.Strikes, e: { [OE.pulse.strength]: 0.9, [OE.pulse.ringKind]: 1 } },
  { id: 3, kind: Kind.Mass, x: 0.2, y: 0.1, r: 0.05 },
  { id: 4, kind: Kind.Spark, x: 0.4, y: -0.3, flags: Flag.Audible, e: { [OE.spark.life]: 1 } },
  { id: 5, kind: Kind.String, x: -0.3, y: 0.3, e: { [OE.string.x2]: 0.3, [OE.string.y2]: 0.35, [OE.string.amp]: 0.01 } },
  { id: 6, kind: Kind.Void, x: 0.6, y: 0.2, r: 0.04, e: { [OE.void.core]: 0.04, [OE.void.pull]: 0.12, [OE.void.rim]: 0.5 } },
  { id: 7, kind: Kind.Visitor, x: 0, y: 0.35, r: 0.02, e: { [OE.visitor.type]: Visitor.Saucer, [OE.visitor.state]: VState.Hovering } },
  { id: 8, kind: Kind.Stream, x: 0, y: -0.1, e: { [OE.stream.first]: 0, [OE.stream.count]: 0, [OE.stream.width]: 0.01 } },
];

describe('Horizon: registry and descriptor', () => {
  it('is registered as video chip 5, and its 23 are polygons per object', () => {
    expect(hasVideoChip(VideoChipId.Horizon)).toBe(true);
    expect(createVideoChip(VideoChipId.Horizon).descriptor.key).toBe('horizon');
    expect(HORIZON_DESCRIPTOR.units).toBe(23);
    expect(HORIZON_DESCRIPTOR.unitName).toMatch(/polygon/);
    expect(HORIZON_DESCRIPTOR.resolutionRule).toEqual({ kind: 'short-side', pixels: 240 });
    expect(HORIZON_DESCRIPTOR.touchGuides).toBe(true);
    for (const k of ['pitch', 'loudness', 'harshness', 'kick', 'overBudget'] as const) expect(HORIZON_DESCRIPTOR.reportMap[k].length).toBeGreaterThan(5);
  });
});

describe('Horizon: the camera keeps every position where the world says it is', () => {
  for (const [W, H] of [[16 / 9, 1], [1, 2.17], [1, 1]] as const) {
    it(`matter projects back onto its own screen point and size (${W.toFixed(2)} × ${H.toFixed(2)})`, () => {
      const cam = new HorizonCamera(W, H);
      const P = new Float64Array(3);
      const S = new Float64Array(2);
      for (let k = 0; k < 200; k++) {
        const sx = (Math.sin(k * 1.3) * W) / 2;
        const sy = (Math.cos(k * 0.7) * H) / 2;
        const r = 0.005 + (k % 7) * 0.02;
        const t = cam.objectT(sy, r);
        cam.point(sx, sy, t, P);
        expect(cam.project(P[0], P[1], P[2], S)).toBe(true);
        expect(S[0]).toBeCloseTo(sx, 9);
        expect(S[1]).toBeCloseTo(sy, 9);
        // On-screen size: a point r·t to the side of the centre projects r away.
        cam.project(P[0] + r * t, P[1], P[2], S);
        expect(S[0] - sx).toBeCloseTo(r, 9);
        // It floats over the floor (or over the horizon), never under it.
        expect(cam.heightOf(P[0], P[1], P[2])).toBeGreaterThan(0);
        expect(t).toBeLessThanOrEqual(T_OBJ_MAX);
      }
    });
  }
  it('has an inverse mapping from a touch to the floor under it, and a horizon at the same place on every screen', () => {
    for (const [W, H] of [[16 / 9, 1], [1, 2.17]] as const) {
      const cam = new HorizonCamera(W, H);
      expect(cam.horizonY / (H / 2)).toBeCloseTo(0.62, 9);
      const F = new Float64Array(2);
      const S = new Float64Array(2);
      for (let k = 0; k < 100; k++) {
        const sx = ((k % 10) / 9 - 0.5) * W;
        const sy = -H / 2 + (Math.floor(k / 10) / 10) * (cam.horizonY + H / 2 - 0.01);
        expect(cam.floorAt(sx, sy, F)).toBe(true);
        expect(cam.screenOfFloor(F[0], F[1], S)).toBe(true);
        expect(S[0]).toBeCloseTo(sx, 8);
        expect(S[1]).toBeCloseTo(sy, 8);
      }
      // Further up the screen is further away along the floor ("further away is higher").
      cam.floorAt(0, -0.2, F);
      const z1 = F[1];
      cam.floorAt(0, 0.1, F);
      expect(F[1]).toBeGreaterThan(z1);
      expect(cam.floorAt(0, cam.horizonY + 0.01, F)).toBe(false);
      expect(cam.floorT(cam.horizonY + 0.01)).toBe(Infinity);
      // The floor point is on the floor.
      const P = new Float64Array(3);
      cam.point(0.1, -0.3, cam.floorT(-0.3), P);
      expect(cam.heightOf(P[0], P[1], P[2])).toBeCloseTo(0, 9);
      expect(CAM_H).toBeGreaterThan(0);
    }
  });
});

describe('Horizon: exactly 23 polygons per object, conserved', () => {
  it('every kind of matter draws exactly 23 facets, whatever the Pressure', () => {
    for (const stage of [1, 2, 3, 4]) {
      const sc = new HorizonScene();
      const rep = report([{ id: 3, amp: 0.6, pitch: 330 }], { [RH.pressure]: stage });
      for (const o of ALL_KINDS) {
        sc.build(baseFrame(world([o]), rep));
        expect(sc.objects).toBe(1);
        expect(sc.objectFacets).toBe(FACETS);
      }
      sc.build(baseFrame(world(ALL_KINDS), rep));
      expect(sc.objectFacets).toBe(FACETS * ALL_KINDS.length);
    }
  });

  it('templates hold 23 facets each, and the ones loose at rest are the Mass motes, the Surveyor markers and the Visitor cloud', () => {
    const T = templates();
    expect(T.length).toBe(6);
    for (const m of T) expect(m.length).toBe(23);
    expect(REST_BODY[MESH.mass]).toBe(20);
    expect(REST_BODY[MESH.surveyor] + 16).toBe(23);
  });

  it('Pressure takes polygons off every body (17: "objects lose polygons"), and they are still drawn, loose', () => {
    expect(PRESSURE_LOSS[1]).toBe(0);
    expect(lossFor(4, 0.3, 0)).toBeGreaterThan(lossFor(2, 0.3, 0));
    const loose: number[] = [];
    for (const stage of [1, 2, 3, 4]) {
      const sc = new HorizonScene();
      const rep = report([], { [RH.pressure]: stage });
      const objs: Obj[] = [];
      for (let k = 0; k < 6; k++) objs.push({ id: 10 + k, kind: Kind.Mass, x: -0.6 + k * 0.24, y: 0, r: 0.04 });
      let f = baseFrame(world(objs), rep);
      for (let i = 0; i < 90; i++) {
        f = { ...f, wall: 1 + i / 60 };
        sc.build(f);
      }
      expect(sc.objectFacets).toBe(FACETS * objs.length);
      expect(sc.bodyFacets).toBe(Math.max(MIN_BODY, FACETS - PRESSURE_LOSS[stage]));
      loose.push(sc.looseFacets);
    }
    // At rest a Mass has three motes; every stage after that loses more.
    expect(loose[0]).toBe(3 * 6);
    for (let i = 1; i < loose.length; i++) expect(loose[i]).toBeGreaterThan(loose[i - 1]);
    expect(loose[3]).toBe((3 + PRESSURE_LOSS[4]) * 6);
  });

  it('a collision throws shards from both bodies, and every shard comes home', () => {
    const sc = new HorizonScene();
    const objs: Obj[] = [
      { id: 21, kind: Kind.Mass, x: -0.05, y: 0, r: 0.04 },
      { id: 22, kind: Kind.Mass, x: 0.05, y: 0, r: 0.04 },
    ];
    const snap = world(objs);
    const rep = report([]);
    let f = baseFrame(snap, rep);
    for (let i = 0; i < 30; i++) sc.build({ ...f, wall: i / 60 });
    expect(sc.looseFacets).toBe(6);
    f = { ...f, wall: 0.5, fired: events([{ type: Evt.collision, x: 0, y: 0, id: 21, a: 22, strength: 1 }]) };
    sc.build(f);
    const peak: number[] = [];
    for (let i = 1; i < 30; i++) {
      sc.build({ ...f, wall: 0.5 + i / 60, fired: { count: 0, data: f.fired.data } });
      peak.push(sc.looseFacets);
    }
    expect(Math.max(...peak)).toBeGreaterThan(6);
    for (let i = 0; i < Math.ceil((SHARD_RETURN_S + 1.5) * 60); i++) sc.build({ ...f, wall: 1 + i / 60, fired: { count: 0, data: f.fired.data } });
    expect(sc.looseFacets).toBe(6);
    expect(sc.objectFacets).toBe(46);
  });

  it('a crowded, crunching, banging FakeScene never draws an object with more or fewer than 23', () => {
    const rig = new Rig({ crowd: 30, pressure: 4, autoBang: true });
    const sc = new HorizonScene();
    let ms = 0;
    for (let i = 0; i < 60 * 20; i += 7) {
      const f = rig.next({}, 7 / 60);
      const t0 = performance.now();
      sc.build(f);
      ms += performance.now() - t0;
      expect(sc.objectFacets).toBe(FACETS * sc.objects);
      expect(sc.solid.n % 3).toBe(0);
      expect(sc.glow.n % 3).toBe(0);
    }
    // Scene build stays well inside a frame (generous bound: this machine is shared and loaded).
    expect(ms / Math.ceil(1200 / 7)).toBeLessThan(25);
  }, 60000);
});

describe('Horizon: pure black at rest, nothing animates without a cause', () => {
  it('before the first touch only the breathing point is lit; the floor and fog are black', () => {
    const sc = new HorizonScene();
    const f = baseFrame(world([]), null, { touched: false, hasWorld: false });
    for (let i = 0; i < 30; i++) sc.build({ ...f, wall: i / 60 });
    expect(sc.g.black).toBe(true);
    expect(sc.g.presence).toBe(0);
    expect(sc.g.fog).toEqual([0, 0, 0]);
    expect(sc.g.sky).toEqual([0, 0, 0]);
    expect(sc.g.grid).toEqual([0, 0, 0]);
    expect(sc.lights.n).toBe(0);
    expect(sc.sources.n).toBe(0);
    expect(sc.solid.n).toBe(0);
    expect(sc.decoTris).toBe(4); // the breathing point
  });

  it('an empty, silent world settles to darkness', () => {
    const sc = new HorizonScene();
    const loud = baseFrame(world([{ id: 3, kind: Kind.Mass, r: 0.05 }]), report([{ id: 3, amp: 0.9 }], { [RH.peak]: 0.8 }));
    for (let i = 0; i < 60; i++) sc.build({ ...loud, wall: i / 60 });
    expect(sc.g.presence).toBeGreaterThan(0.3);
    const silent = baseFrame(world([]), report([]));
    for (let i = 0; i < 60 * 30; i++) sc.build({ ...silent, wall: 1 + i / 60 });
    expect(sc.g.presence).toBeLessThan(0.002);
    expect(Math.max(...sc.g.fog)).toBeLessThan(0.002);
    expect(sc.solid.n + sc.glow.n).toBe(0);
  });

  it('with no sound, no harshness and no time passing, the picture is identical frame to frame', () => {
    const sc = new HorizonScene();
    const f = baseFrame(world(ALL_KINDS), report([]), { dt: 0 });
    sc.build(f);
    const a = sc.solid.data.slice(0, sc.solid.n * VERT_FLOATS);
    sc.build(f);
    const b = sc.solid.data.slice(0, sc.solid.n * VERT_FLOATS);
    expect(Array.from(b)).toEqual(Array.from(a));
  });
});

describe('Horizon: how it shows the sound', () => {
  const massAt = (pitch: number, amp = 0.8, harsh = 0) => {
    const sc = new HorizonScene();
    sc.build(baseFrame(world([{ id: 3, kind: Kind.Mass, r: 0.05 }]), report([{ id: 3, amp, pitch, harsh }])));
    return sc;
  };
  const standing = (sc: HorizonScene) => {
    for (let i = 0; i < sc.sources.n; i++) if (sc.sources.b[i * 4 + 2] === SRC.standing) return i;
    return -1;
  };

  it('pitch → ripple height across the floor (and low notes roll longer)', () => {
    expect(pitchHeight(880)).toBeGreaterThan(pitchHeight(110));
    expect(pitchWavelength(110)).toBeGreaterThan(pitchWavelength(880));
    const hi = massAt(1760);
    const lo = massAt(82);
    const ih = standing(hi);
    const il = standing(lo);
    expect(ih).toBeGreaterThanOrEqual(0);
    expect(il).toBeGreaterThanOrEqual(0);
    expect(hi.sources.b[ih * 4]).toBeGreaterThan(lo.sources.b[il * 4] * 2);
    expect(lo.sources.c[il * 4 + 2]).toBeGreaterThan(hi.sources.c[ih * 4 + 2]);
    // Silence: no ripple.
    expect(standing(massAt(440, 0))).toBe(-1);
  });

  it('loudness → glow (a brighter light pool) and fog', () => {
    const run = (amp: number) => {
      const sc = new HorizonScene();
      const f = baseFrame(world([{ id: 3, kind: Kind.Mass, r: 0.05 }]), report([{ id: 3, amp }], { [RH.peak]: amp }));
      for (let i = 0; i < 60; i++) sc.build({ ...f, wall: i / 60 });
      let I = 0;
      for (let i = 0; i < sc.lights.n; i++) I = Math.max(I, sc.lights.b[i * 4 + 3]);
      return { I, fog: sc.g.fog[0] + sc.g.fog[1] + sc.g.fog[2] };
    };
    const quiet = run(0.05);
    const loud = run(0.9);
    expect(loud.I).toBeGreaterThan(quiet.I * 2);
    expect(loud.fog).toBeGreaterThan(quiet.fog * 1.5);
  });

  it('harshness → polygon jitter', () => {
    const shake = (harsh: number) => {
      const sc = new HorizonScene();
      const f = baseFrame(world([{ id: 3, kind: Kind.Mass, r: 0.05 }]), report([{ id: 3, amp: 0.5, harsh }]), { dt: 0 });
      sc.build(f);
      const a = sc.solid.data.slice(0, sc.solid.n * VERT_FLOATS);
      sc.build(f);
      let d = 0;
      for (let i = 0; i < a.length; i += VERT_FLOATS) d = Math.max(d, Math.abs(a[i] - sc.solid.data[i]) + Math.abs(a[i + 1] - sc.solid.data[i + 1]));
      return d;
    };
    expect(shake(0)).toBe(0);
    expect(shake(0.9)).toBeGreaterThan(0.001);
  });

  it('kick → the floor heaves (a lift and a ring from the anchor), the moment the kick is heard', () => {
    const sc = new HorizonScene();
    const snap = world([{ id: 1, kind: Kind.Pulsar, x: -0.4, y: -0.1, flags: Flag.Anchor }], { [SH.anchorId]: 1 });
    const rep = report([], { [RH.lastKickTime]: 10 * SR - 10, [RH.kickLevel]: 1 });
    sc.build(baseFrame(snap, rep));
    expect(sc.g.lift).toBeGreaterThan(0.005);
    let ring = -1;
    for (let i = 0; i < sc.sources.n; i++) if (sc.sources.b[i * 4 + 2] === SRC.ring && Math.abs(sc.sources.a[i * 4] + 0.4) < 1e-6) ring = i;
    expect(ring).toBeGreaterThanOrEqual(0);
    expect(sc.sources.b[ring * 4]).toBeGreaterThan(0);
    // Reduced motion calms it.
    const calm = new HorizonScene();
    calm.build(baseFrame(snap, rep, { reducedMotion: true }));
    expect(calm.g.lift).toBeLessThan(sc.g.lift * 0.5);
  });

  it('a Pulse ripples the floor under its ring, and its crest stands on the floor', () => {
    const sc = new HorizonScene();
    const pulse: Obj = { id: 2, kind: Kind.Pulse, x: 0, y: -0.2, r: 0.2, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1, [OE.pulse.ringKind]: 1 } };
    sc.build(baseFrame(world([pulse]), report([])));
    let ring = -1;
    for (let i = 0; i < sc.sources.n; i++) if (sc.sources.b[i * 4 + 2] === SRC.ring && Math.abs(sc.sources.a[i * 4 + 2] - 0.2) < 1e-6) ring = i;
    expect(ring).toBeGreaterThanOrEqual(0);
    // 23 crest facets (as 46 triangles) in the glow layer, each base vertex on the floor.
    expect(sc.glow.tris).toBe(46);
    const cam = sc.cam;
    let onFloor = 0;
    for (let v = 0; v < sc.glow.n; v++) {
      const o = v * VERT_FLOATS;
      const h = cam.heightOf(sc.glow.data[o], sc.glow.data[o + 1], sc.glow.data[o + 2]);
      if (Math.abs(h) < 0.01) onFloor++;
      expect(h).toBeGreaterThan(-0.01);
    }
    expect(onFloor).toBeGreaterThan(sc.glow.n / 3);
  });

  it('the Bang throws every facet and is a bloom, not a white-out, under Safe Light', () => {
    const sc = new HorizonScene();
    const snap = world([{ id: 3, kind: Kind.Mass, r: 0.05 }]);
    const f = baseFrame(snap, report([]), { fired: events([{ type: Evt.bang, x: 0, y: 0 }]) });
    sc.build(f);
    for (let i = 1; i < 10; i++) sc.build({ ...f, wall: 1 + i / 60, fired: { count: 0, data: f.fired.data } });
    expect(sc.looseFacets).toBe(FACETS);
    expect(sc.g.invert).toBeLessThanOrEqual(0.3);
  });
});

describe('Horizon: touch, Visitors and the guides', () => {
  it('a touch marks the floor under the finger on the very next frame (rule 2)', () => {
    const sc = new HorizonScene();
    const td = new Float64Array(84);
    td[TS.base + TS.id] = 1;
    td[TS.base + TS.x] = 0.3;
    td[TS.base + TS.y] = -0.2;
    td[TS.base + TS.state] = 0;
    sc.build(baseFrame(world([]), null, { touches: { count: 1, data: td, nowMs: 0 } }));
    let disc = -1;
    for (let i = 0; i < sc.sources.n; i++) if (sc.sources.b[i * 4 + 2] === SRC.disc) disc = i;
    expect(disc).toBeGreaterThanOrEqual(0);
    expect(sc.sources.a[disc * 4]).toBeCloseTo(0.3, 6);
    expect(sc.sources.a[disc * 4 + 1]).toBeCloseTo(-0.2, 6);
    expect(sc.decoTris).toBeGreaterThan(0);
  });

  it("the Saucer's lamps fold into its beam while it scans (rule 1: the sweep is heard, so it's seen)", () => {
    const objs = (state: number): Obj[] => [
      { id: 3, kind: Kind.Mass, x: 0, y: -0.2, r: 0.03 },
      { id: 9, kind: Kind.Visitor, x: 0, y: 0.2, r: 0.02, e: { [OE.visitor.type]: Visitor.Saucer, [OE.visitor.state]: state, [OE.visitor.target]: 3, [OF.e4]: 0.5 } },
    ];
    const minY = (state: number) => {
      const sc = new HorizonScene();
      const f = baseFrame(world(objs(state)), report([]));
      for (let i = 0; i < 40; i++) sc.build({ ...f, wall: i / 60 });
      expect(sc.objectFacets).toBe(46);
      // Lowest projected point of the glow layer (the lamps / beam).
      const S = new Float64Array(2);
      let y = Infinity;
      for (let v = 0; v < sc.glow.n; v++) {
        const o = v * VERT_FLOATS;
        sc.cam.project(sc.glow.data[o], sc.glow.data[o + 1], sc.glow.data[o + 2], S);
        y = Math.min(y, S[1]);
      }
      return y;
    };
    expect(minY(VState.Hovering)).toBeGreaterThan(0.1);
    expect(minY(VState.Scanning)).toBeLessThan(-0.1);
  });

  it("the Surveyor lays one of its own 23 on each onset it tends; the rest circle it", () => {
    const sc = new HorizonScene();
    const mask = 0b1000100010001; // four steps
    const f = baseFrame(
      world([
        { id: 1, kind: Kind.Pulsar, x: 0, y: 0 },
        { id: 9, kind: Kind.Visitor, x: 0.3, y: 0.1, r: 0.02, e: { [OE.visitor.type]: Visitor.Surveyor, [OE.visitor.state]: VState.Surveying, [OE.visitor.target]: 1, [OF.e4]: mask } },
      ]),
      report([]),
    );
    for (let i = 0; i < 60; i++) sc.build({ ...f, wall: i / 60 });
    expect(sc.objectFacets).toBe(46);
    // 16 markers − 4 used = 12 loose, plus nothing else loose at Pressure 1.
    expect(sc.looseFacets).toBe(12);
  });

  it('Visitors are always mint', () => {
    const sc = new HorizonScene();
    sc.build(baseFrame(world([ALL_KINDS[6]]), report([])));
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < sc.solid.n; v++) {
      const o = v * VERT_FLOATS;
      r += sc.solid.data[o + 3];
      g += sc.solid.data[o + 4];
      b += sc.solid.data[o + 5];
    }
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });
});

describe('Horizon: the mesh ROM in Working Memory', () => {
  it('installs, reads back and is the built-in table when memory is blank', () => {
    const mem = new Uint8Array(MEM_SIZE);
    const a = new Float32Array(6 * MESH_FLOATS);
    const b = new Float32Array(6 * MESH_FLOATS);
    readHorizonRom(null, a);
    readHorizonRom(mem, b);
    expect(Array.from(b)).toEqual(Array.from(a));
    installHorizonRom(mem);
    expect(horizonRomDamage(mem)).toBe(0);
    expect(readHorizonRom(mem, b)).toBe(false);
    expect(HORIZON_ROM_BASE + HORIZON_ROM_BYTES).toBeLessThanOrEqual(0xc000);
    expect(HORIZON_ROM_BASE).toBeGreaterThanOrEqual(0x7800); // clear of Glyph's character ROM
  });
  it('damage throws vertices around, any byte decodes to a finite vertex, and the scene follows the live table', () => {
    const mem = new Uint8Array(MEM_SIZE);
    installHorizonRom(mem);
    for (let i = 0; i < HORIZON_ROM_BYTES; i += 3) mem[HORIZON_ROM_BASE + i] = (i * 97 + 13) & 0xff;
    const out = new Float32Array(6 * MESH_FLOATS);
    expect(readHorizonRom(mem, out)).toBe(true);
    for (const v of out) expect(Number.isFinite(v)).toBe(true);
    expect(horizonRomDamage(mem)).toBeGreaterThan(100);
    const clean = new HorizonScene();
    const hurt = new HorizonScene();
    const f = baseFrame(world([{ id: 3, kind: Kind.Mass, r: 0.05 }]), report([]), { dt: 0 });
    clean.build(f);
    hurt.build({ ...f, memory: mem });
    expect(hurt.objectFacets).toBe(FACETS);
    expect(Array.from(hurt.solid.data.slice(0, 30))).not.toEqual(Array.from(clean.solid.data.slice(0, 30)));
  });
  it('the video glitch knob flings vertices off to wild coordinates (Corruption)', () => {
    const mem = new Uint8Array(MEM_SIZE);
    installHorizonRom(mem);
    mem[0x0030] = 255;
    const sc = new HorizonScene();
    const objs: Obj[] = [];
    for (let k = 0; k < 10; k++) objs.push({ id: 30 + k, kind: Kind.Mass, x: -0.7 + k * 0.15, y: 0, r: 0.03 });
    sc.build(baseFrame(world(objs), report([]), { memory: mem, dt: 0 }));
    const S = new Float64Array(2);
    let far = 0;
    for (let v = 0; v < sc.solid.n; v++) {
      const o = v * VERT_FLOATS;
      sc.cam.project(sc.solid.data[o], sc.solid.data[o + 1], sc.solid.data[o + 2], S);
      if (Math.abs(S[1]) > 0.3) far++;
    }
    expect(far).toBeGreaterThan(0);
  });
});

describe('Horizon: quality and Crunch', () => {
  it('quality levels shed cost monotonically; level 4 drops decorative shards, never anyone’s 23', () => {
    for (let l = 1; l <= 4; l++) {
      const a = horizonTier(l - 1);
      const b = horizonTier(l);
      expect(b.floorDensity).toBeLessThan(a.floorDensity);
      expect(b.debrisCap).toBeLessThanOrEqual(a.debrisCap);
    }
    expect(horizonTier(0).reflections).toBe(true);
    expect(horizonTier(4).reflections).toBe(false);
    expect(horizonTier(4).bloomDiv).toBe(0);
    expect(horizonTier(0).short).toBe(HORIZON_SHORT);
    const sc = new HorizonScene();
    sc.debrisScale = 0;
    const f = baseFrame(world(ALL_KINDS), report([]), { fired: events([{ type: Evt.collision, x: 0.2, y: 0.1, id: 3, a: 4, strength: 1 }]) });
    sc.build(f);
    expect(sc.objectFacets).toBe(FACETS * ALL_KINDS.length);
  });
  it('Crunch: fewer pixels, fewer colours, a coarser vertex grid', () => {
    const lo = crunchLook(0.1, 240);
    const hi = crunchLook(0.95, 240);
    expect(lo).toEqual({ short: 240, snap: 1, levels: 31 });
    expect(hi.short).toBeLessThan(lo.short);
    expect(hi.snap).toBeGreaterThan(lo.snap);
    expect(hi.levels).toBeLessThan(lo.levels);
    // High Crunch also loosens polygons (17 §Crunch: "polygons wobble and break apart").
    expect(lossFor(1, 1, 0)).toBeGreaterThan(lossFor(1, 0.3, 0));
  });
});
