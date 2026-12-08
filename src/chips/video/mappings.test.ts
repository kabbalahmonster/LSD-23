/**
 * The sound ↔ light audit (04 §Sound back to world; 23 §Required mappings) and the colour-independence
 * smoke test (07 "Never colour alone"; 17 "every matter kind recognisable by shape or motion").
 * CPU side only: what each chip asks the GPU (or the cell painter) to draw.
 */
import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, Evt, SH, OF, OE, RH, VF, SNAP_HEADER, OBJ_STRIDE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE } from '../../core/protocol';
import { Kind, Flag } from '../../core/types';
import { FakeScene } from '../../render/fake-scene';
import { VoiceMap } from '../../render/events';
import { profileFor, AdaptiveQuality, probeStartLevel } from '../../render/quality';
import { newPalette } from './palette';
import type { VideoFrame } from './types';
import { NebulaScene, INST_FLOATS } from './nebula/scene';
import { SHAPE } from './nebula/shaders';
import { GlyphRaster, CH } from './glyph/raster';
import { harshStep, sharingLit, sharingTurn, interferenceFactor } from './shared';

const SR = 48000;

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
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 4) },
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
function report(voices: Array<{ id: number; amp?: number; pitch?: number; harsh?: number; sharing?: number }>, header: Record<number, number> = {}): Float64Array {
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
    r[b + VF.sharing] = v.sharing ?? 0;
  });
  return r;
}
/** All instances of a shape drawn by the scene. */
function shapes(sc: NebulaScene, shape: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (const L of [sc.quads, sc.rings])
    for (let i = 0; i < L.count; i++) {
      const o = i * INST_FLOATS;
      if ((L.data[o + 3] | 0) === shape) out.push(L.data.slice(o, o + INST_FLOATS));
    }
  return out;
}
function build(objs: Obj[], voices: Parameters<typeof report>[0] | null, extra: Partial<VideoFrame> = {}, header: Record<number, number> = {}, repHeader: Record<number, number> = {}): NebulaScene {
  const sc = new NebulaScene(64);
  sc.build(baseFrame(world(objs, header), voices ? report(voices, repHeader) : null, extra));
  return sc;
}

describe('sound → light: every required mapping shows (04, 23)', () => {
  const mass = (e: Record<number, number> = {}, flags = 0): Obj => ({ id: 5, kind: Kind.Mass, r: 0.05, flags, e: { [OE.mass.units]: 2, ...e } });

  it('amplitude → brightness', () => {
    const quiet = shapes(build([mass()], [{ id: 5, amp: 0.05 }]), SHAPE.mass)[0];
    const loud = shapes(build([mass()], [{ id: 5, amp: 0.9 }]), SHAPE.mass)[0];
    expect(loud[7]).toBeGreaterThan(quiet[7] * 1.8);
  });

  it('pitch → ripple wavelength: low notes make long rings', () => {
    const low = shapes(build([mass()], [{ id: 5, pitch: 55 }]), SHAPE.ripple)[0];
    const high = shapes(build([mass()], [{ id: 5, pitch: 880 }]), SHAPE.ripple)[0];
    expect(low[8]).toBeGreaterThan(high[8] * 2.5);
  });

  it('harshness → edge fringe', () => {
    const clean = shapes(build([mass()], [{ id: 5, harsh: 0 }]), SHAPE.mass)[0];
    const harsh = shapes(build([mass()], [{ id: 5, harsh: 0.9 }]), SHAPE.mass)[0];
    expect(clean[11]).toBe(0);
    expect(harsh[11]).toBeGreaterThan(0.02);
  });

  it('timbre-flip recipe stepping → the colour steps (quantized, not a glide)', () => {
    const c = (h: number) => shapes(build([mass()], [{ id: 5, harsh: h }]), SHAPE.mass)[0];
    const a = c(0.1);
    const b = c(0.2); // same step: same colour
    const s3 = c(0.8); // step 3: toward white-hot
    expect([b[4], b[5], b[6]]).toEqual([a[4], a[5], a[6]]);
    expect(s3[6]).toBeGreaterThan(a[6] + 0.2); // blue rises toward white
    expect(harshStep(0.1)).toBe(0);
    expect(harshStep(0.6)).toBe(2);
    expect(harshStep(0.9)).toBe(3);
  });

  it('Pressure 3 sharing → sharers take turns, in groups, at a Safe Light-slowed rate', () => {
    const objs = [1, 2, 3].map((id) => ({ id, kind: Kind.Mass, x: id * 0.3 - 0.6, r: 0.02 }));
    const v = objs.map((o) => ({ id: o.id, amp: 0.4, sharing: 1 }));
    const sc = build(objs, v, { time: 10 });
    const I = shapes(sc, SHAPE.mass).map((m) => m[7]);
    const max = Math.max(...I);
    expect(I.filter((x) => x > max * 0.9).length).toBe(1);
    // One turn every 24 ticks at 60 Hz = 2.5 turns/s.
    expect(sharingTurn(1, 0, 60, 2.5, 3)).toBe(2);
    expect(sharingLit(0, 6, 3)).toBe(true);
    expect(sharingLit(1, 6, 3)).toBe(false);
  });

  it('kick → whole-field shove (fluid) and a pump, reduced under reduced motion', () => {
    const header = { [SH.lastKickTime]: 10 * SR - 0.01 * SR, [SH.anchorId]: 1 };
    const objs: Obj[] = [{ id: 1, kind: Kind.Pulsar, flags: Flag.Anchor }];
    const sc = build(objs, [], {}, header, { [RH.lastKickTime]: 10 * SR - 0.01 * SR, [RH.kickLevel]: 1 });
    expect(sc.g.kick[2]).toBeGreaterThan(2);
    expect(sc.g.pump).toBeGreaterThan(0.004);
    const rm = build(objs, [], { reducedMotion: true }, header, { [RH.lastKickTime]: 10 * SR - 0.01 * SR, [RH.kickLevel]: 1 });
    expect(rm.g.kick[2]).toBeLessThan(sc.g.kick[2] * 0.5);
  });

  it('bass energy → fluid agitation and wobble', () => {
    const sc = build([], [], {}, {}, { [RH.bassEnergy]: 0.8 });
    expect(sc.g.bass).toBeGreaterThan(0.5);
    expect(sc.g.wobble).toBeGreaterThan(0);
  });

  it('master clipping → RGB split at the edges', () => {
    const sc = new NebulaScene(64);
    const f = baseFrame(world([]), report([], { [RH.clipping]: 1, [RH.gainReduction]: 9 }));
    for (let k = 0; k < 10; k++) sc.build(f);
    expect(sc.g.split).toBeGreaterThan(0.6);
  });

  it('echo tail → fading ghost copies of the ring', () => {
    const ring = (flags: number): Obj => ({ id: 9, kind: Kind.Pulse, r: 0.3, flags, e: { [OE.pulse.strength]: 1, [OE.pulse.source]: -1 } });
    const plain = shapes(build([ring(Flag.Strikes)], []), SHAPE.ring)[0];
    const echo = shapes(build([ring(Flag.Strikes | Flag.Echo)], []), SHAPE.ring)[0];
    expect(plain[11]).toBe(0);
    expect(echo[11]).toBeGreaterThanOrEqual(2);
  });

  it('silence → light settles into darkness', () => {
    const sc = new NebulaScene(64);
    const lit = baseFrame(world([mass()]), report([{ id: 5, amp: 0.9 }], { [RH.peak]: 0.8 }));
    for (let k = 0; k < 60; k++) sc.build(lit);
    const p0 = sc.g.presence;
    const quiet = baseFrame(world([]), report([], { [RH.peak]: 0 }));
    for (let k = 0; k < 60 * 8; k++) sc.build(quiet);
    expect(p0).toBeGreaterThan(0.3);
    expect(sc.g.presence).toBeLessThan(0.05);
  });

  it('Pressure 4 → the palette collapses and the light gets chunky', () => {
    const sc = new NebulaScene(64);
    const f = baseFrame(world([]), report([], { [RH.pressure]: 4 }));
    for (let k = 0; k < 40; k++) sc.build(f);
    expect(sc.g.crush).toBeGreaterThan(0.95);
  });
});

describe('world states made visible', () => {
  it('muted matter dims and greys, and pours no light into the fluid', () => {
    const on = build([{ id: 5, kind: Kind.Mass, r: 0.05 }], [{ id: 5, amp: 0.5 }]);
    const off = build([{ id: 5, kind: Kind.Mass, r: 0.05, flags: Flag.Muted }], [{ id: 5, amp: 0.5 }]);
    const a = shapes(on, SHAPE.mass)[0];
    const b = shapes(off, SHAPE.mass)[0];
    expect(b[7]).toBeLessThan(a[7] * 0.4);
    const sat = (m: Float32Array) => Math.max(m[4], m[5], m[6]) - Math.min(m[4], m[5], m[6]);
    expect(sat(b)).toBeLessThan(sat(a) * 0.7);
    expect(off.dye.count).toBeLessThan(on.dye.count);
  });

  it('Hold freezes the fluid and the light hangs; running resumes', () => {
    const sc = new NebulaScene(64);
    const held = baseFrame(world([], { [SH.hold]: 1 }), null);
    for (let k = 0; k < 30; k++) sc.build(held);
    expect(sc.g.motion).toBeLessThan(0.1);
    expect(sc.g.decay).toBeLessThan(0.3);
    const run = baseFrame(world([]), null);
    for (let k = 0; k < 30; k++) sc.build(run);
    expect(sc.g.motion).toBeGreaterThan(0.9);
  });

  it('the panic sweep draws a ring racing out at the World’s doom speed', () => {
    const sc = new NebulaScene(64);
    const f = baseFrame(world([]), null, { wall: 5 });
    const d = f.fired.data;
    d[EF.type] = Evt.panicSweep;
    d[EF.x] = 0;
    d[EF.y] = 0;
    f.fired.count = 1;
    sc.build(f);
    const f2 = baseFrame(world([]), null, { wall: 5.4 });
    sc.build(f2);
    expect(sc.g.panic[2]).toBeCloseTo(0.6, 2); // 1.5 su/s × 0.4 s
    expect(shapes(sc, SHAPE.ring).length).toBeGreaterThan(0);
  });

  it('Interference: rings of two Pulsars at the same rate carry their pair, so nodes show', () => {
    const objs: Obj[] = [
      { id: 1, kind: Kind.Pulsar, x: -0.3, e: { [OE.pulsar.rate]: 1 } },
      { id: 2, kind: Kind.Pulsar, x: 0.3, e: { [OE.pulsar.rate]: 1 } },
      { id: 3, kind: Kind.Pulse, x: -0.3, r: 0.4, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1, [OE.pulse.source]: 1 } },
    ];
    const on = build(objs, [], {}, { [SH.interference]: 1, [SH.ringAlpha]: 1 });
    expect(on.g.interfCount).toBeGreaterThan(0);
    const ring = shapes(on, SHAPE.ring)[0];
    expect(ring[15]).toBeGreaterThan(0);
    const off = build(objs, [], {}, { [SH.interference]: 0 });
    expect(shapes(off, SHAPE.ring)[0][15]).toBe(0);
    // Node and antinode of the field itself.
    expect(interferenceFactor(0, 0, -0.3, 0, 0.3, 0, 0.25)).toBeCloseTo(1, 6);
    expect(interferenceFactor(0.0625, 0, -0.3, 0, 0.3, 0, 0.25)).toBeCloseTo(0, 6);
  });

  it('Visitors are always mint, whatever the palette says', () => {
    const f = baseFrame(world([{ id: 7, kind: Kind.Visitor }]), null);
    f.palette.kinds.fill(1);
    const sc = new NebulaScene(64);
    sc.build(f);
    const v = shapes(sc, SHAPE.visitor)[0];
    expect([v[4], v[5], v[6]].map((x) => +x.toFixed(2))).toEqual([+(0x7d / 255).toFixed(2), 1, +(0xcf / 255).toFixed(2)]);
  });
});

describe('colour independence: each kind alone has its own shape signature (07, 17)', () => {
  const kinds = [Kind.Pulse, Kind.Spark, Kind.Mass, Kind.Stream, Kind.Pulsar, Kind.String, Kind.Void, Kind.Visitor];
  function soloFrame(kind: number): VideoFrame {
    const scene = new FakeScene({ solo: kind, worldW: 16 / 9, worldH: 1 });
    const t = 7.2 * SR; // sparks are flying at this moment
    const s = new Float64Array(SNAP_SIZE);
    const r = new Float64Array(REPORT_SIZE);
    scene.writeSnapshot(t, s);
    scene.writeReport(t, r);
    return baseFrame(s, r);
  }

  it('Nebula: distinct sets of shapes per kind', () => {
    const sig = kinds.map((k) => {
      const sc = new NebulaScene(64);
      sc.build(soloFrame(k));
      const set = new Set<number>();
      for (const L of [sc.quads, sc.rings]) for (let i = 0; i < L.count; i++) set.add(L.data[i * INST_FLOATS + 3] | 0);
      if (sc.g.voidCount > 0) set.add(100);
      return [...set].sort((a, b) => a - b).join(',');
    });
    for (const s of sig) expect(s.length).toBeGreaterThan(0);
    expect(new Set(sig).size).toBe(kinds.length);
  });

  it('Glyph: distinct character vocabularies per kind', () => {
    const sets = kinds.map((k) => {
      const r = new GlyphRaster();
      r.build(soloFrame(k));
      const set = new Set<number>();
      for (let i = 0; i < r.code.length; i++) if (r.inkI[i] > 0.07 && r.code[i] !== CH.space && r.code[i] !== CH.dot) set.add(r.code[i]);
      return set;
    });
    for (const s of sets) expect(s.size).toBeGreaterThan(0);
    for (let a = 0; a < sets.length; a++)
      for (let b = a + 1; b < sets.length; b++) {
        const inter = [...sets[a]].filter((x) => sets[b].has(x)).length;
        const union = new Set([...sets[a], ...sets[b]]).size;
        expect(inter / union, `${a} vs ${b}`).toBeLessThan(0.6);
      }
  });
});

describe('quality detection does not under-rate strong GPUs', () => {
  it('climbs fast from a low probe when frames are cheap, and stays put when they are not', () => {
    const q = new AdaptiveQuality(3);
    q.startFastClimb(0);
    let t = 0;
    for (; t < 12; t += 1 / 60) q.sample(4, t);
    expect(q.level).toBe(0);
    const slow = new AdaptiveQuality(3);
    slow.startFastClimb(0);
    for (t = 0; t < 12; t += 1 / 60) slow.sample(9, t);
    expect(slow.level).toBe(3);
    // After the window, the normal (slow, 60 s) rule applies again.
    const late = new AdaptiveQuality(3);
    late.startFastClimb(0);
    for (t = 30; t < 40; t += 1 / 60) late.sample(4, t);
    expect(late.level).toBe(3);
  });

  it('recognises strong desktop and mobile GPUs, including ANGLE strings', () => {
    expect(probeStartLevel({ renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe(0);
    expect(probeStartLevel({ renderer: 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe(0);
    expect(probeStartLevel({ renderer: 'Apple M2' })).toBe(0);
    expect(probeStartLevel({ renderer: 'Mesa Intel(R) HD Graphics 4400 (HSW GT2)' })).toBe(3);
    expect(probeStartLevel({ renderer: 'Google SwiftShader' })).toBe(4);
  });
});
