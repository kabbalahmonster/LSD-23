/**
 * Rule 1 for the Swarm and the Hive on the built chips: the Swarm's silent boids (e4 flock size, e5 audible Sparks)
 * are decoration round an audible thing, and the Hive's cells (e3 its Pulsar, e4 the 48-bit cells) are its sound's
 * own pattern. Both show by shape on Nebula, Glyph (the raster the GPU chip and Canvas 2D share) and Horizon, and
 * neither shows anything without its Visitor.
 */
import { describe, it, expect } from 'vitest';
import { SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, EVT_SLOT } from '../../core/protocol';
import { Kind } from '../../core/types';
import { VState, Visitor } from '../../visitors/types';
import { packCells } from '../../visitors/hive';
import { newPalette } from './palette';
import { VoiceMap } from '../../render/events';
import { profileFor } from '../../render/quality';
import { NebulaScene, INST_FLOATS } from './nebula/scene';
import { SHAPE } from './nebula/shaders';
import { GlyphRaster, CH, blinkExempt } from './glyph/raster';
import { HorizonScene } from './horizon/scene';
import { FACETS } from './horizon/mesh';
import { hiveLive, hiveCellPos, snapSpacing, swarmMote } from './shared';
import type { VideoFrame } from './types';

interface V {
  type: number;
  state: number;
  target?: number;
  e4: number;
  e5: number;
}

function frame(v: V | null, pulsar = true): VideoFrame {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = 1;
  s[SH.time] = 480000;
  s[SH.beat] = 20.3;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.started] = 1;
  s[SH.elasticity] = 0.5;
  s[SH.lastKickTime] = -1;
  let n = 0;
  const put = (id: number, kind: number, x: number, y: number): number => {
    const o = SNAP_HEADER + n++ * OBJ_STRIDE;
    s[o + OF.id] = id;
    s[o + OF.kind] = kind;
    s[o + OF.x] = x;
    s[o + OF.y] = y;
    s[o + OF.radius] = 0.025;
    return o;
  };
  if (pulsar) put(3, Kind.Pulsar, 0, -0.05);
  if (v) {
    const o = put(9, Kind.Visitor, 0.25, 0.1);
    s[o + OE.visitor.type] = v.type;
    s[o + OE.visitor.state] = v.state;
    s[o + OE.visitor.target] = v.target ?? -1;
    s[o + OF.e4] = v.e4;
    s[o + OF.e5] = v.e5;
  }
  s[SH.objectCount] = n;
  const voices = new VoiceMap();
  voices.update(null);
  return {
    sample: 480000, time: 10, sampleRate: 48000, dt: 1 / 60, wall: 1, hasWorld: true, snap: s, report: null, voices,
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 4) },
    touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
    firstTouch: { active: false, x: 0, y: 0, age: 0 },
    touched: true, palette: newPalette(),
    screen: { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720 },
    crunch: 0.3, quality: profileFor(1), safeLight: true, reducedMotion: false, memory: null,
  };
}

const swarm = (e4: number, e5: number): V => ({ type: Visitor.Swarm, state: VState.Flocking, e4, e5 });
// Ring 0: steps 0, 4, 8; ring 1: step 2; ring 2: steps 1 and 15. Six live cells.
const CELLS = packCells([(1 << 0) | (1 << 4) | (1 << 8), 1 << 2, (1 << 1) | (1 << 15)]);
const hive = (e4: number, target = 3): V => ({ type: Visitor.Hive, state: VState.Colonising, target, e4, e5: 5 });

function nebulaDots(f: VideoFrame): { dots: Float32Array[]; segs: number } {
  const sc = new NebulaScene(64);
  sc.build(f);
  const dots: Float32Array[] = [];
  let segs = 0;
  for (let i = 0; i < sc.quads.count; i++) {
    const o = i * INST_FLOATS;
    const shape = sc.quads.data[o + 3] | 0;
    if (shape === SHAPE.dot) dots.push(sc.quads.data.slice(o, o + INST_FLOATS));
    if (shape === SHAPE.seg) segs++;
  }
  return { dots, segs };
}

function glyphCount(f: VideoFrame, pred: (c: number) => boolean): number {
  const r = new GlyphRaster();
  r.build(f);
  let n = 0;
  r.code.forEach((c) => (n += pred(c) ? 1 : 0));
  return n;
}

function horizon(f: VideoFrame): HorizonScene {
  const sc = new HorizonScene();
  sc.build(f);
  return sc;
}

describe('shared Visitor helpers', () => {
  it('hiveLive reads ring r step s from bit 16r + s, and rejects junk', () => {
    expect(hiveLive(CELLS, 0, 4)).toBe(true);
    expect(hiveLive(CELLS, 0, 5)).toBe(false);
    expect(hiveLive(CELLS, 1, 2)).toBe(true);
    expect(hiveLive(CELLS, 2, 15)).toBe(true);
    expect(hiveLive(CELLS, 2, 14)).toBe(false);
    for (const bad of [0, -1, NaN, Infinity]) expect(hiveLive(bad, 0, 0)).toBe(false);
  });

  it('swarm motes stay round the body and are finite', () => {
    const p = { x: 0, y: 0 };
    for (let i = 0; i < 64; i++) {
      swarmMote(i, 64, 0.2, -0.1, 3.7, p);
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(Math.hypot(p.x - 0.2, p.y + 0.1)).toBeLessThan(0.1);
    }
  });
});

describe('the Swarm: silent boids round an audible flock', () => {
  it('Nebula: one mint dot per silent boid (e4 − e5), none when every boid is a Spark', () => {
    const base = nebulaDots(frame(null)).dots.length;
    expect(nebulaDots(frame(swarm(40, 6))).dots.length - nebulaDots(frame(swarm(6, 6))).dots.length).toBe(34);
    expect(nebulaDots(frame(swarm(0, 0))).dots.length).toBeGreaterThanOrEqual(base);
    const motes = nebulaDots(frame(swarm(40, 6))).dots.filter((d) => d[4] > 0.4 && d[5] > 0.9 && d[6] > 0.7 && d[8] < 0.002);
    expect(motes.length).toBe(34);
  });

  it('Glyph: drifting punctuation, which never takes the attribute blink', () => {
    const punct = (c: number) => c === CH.quote || c === CH.tick || c === CH.comma;
    expect(glyphCount(frame(swarm(6, 6)), punct)).toBe(0);
    expect(glyphCount(frame(swarm(64, 8)), punct)).toBeGreaterThan(3);
    for (const c of [CH.dot, CH.comma, CH.quote, CH.tick]) expect(blinkExempt(c)).toBe(true);
    expect(blinkExempt(CH.diamond)).toBe(false);
  });

  it('Horizon: still exactly 23 polygons; the fifteen loose ones fly as the flock', () => {
    for (const v of [swarm(64, 8), swarm(23, 8), swarm(8, 8)]) {
      const sc = horizon(frame(v));
      expect(sc.objectFacets).toBe(FACETS * sc.objects);
    }
  });
});

describe('the Hive: live cells on three Beat Rings', () => {
  it('Nebula: a dot per live cell at its ring position, and the sweep; nothing without cells or a Pulsar', () => {
    const withCells = nebulaDots(frame(hive(CELLS)));
    const none = nebulaDots(frame(hive(0)));
    expect(withCells.dots.length - none.dots.length).toBe(6);
    expect(withCells.segs - none.segs).toBe(1);
    const noPulsar = nebulaDots(frame(hive(CELLS, 77), false));
    const noPulsarNoCells = nebulaDots(frame(hive(0, 77), false));
    expect(noPulsar.dots.length).toBe(noPulsarNoCells.dots.length);
    // Cell (ring 1, step 2) sits on the second Beat Ring round the Pulsar.
    const f = frame(hive(CELLS));
    const p = { x: 0, y: 0 };
    hiveCellPos(0, -0.05, snapSpacing(f.snap), 1, 2, p);
    expect(withCells.dots.some((d) => Math.hypot(d[0] - p.x, d[1] - p.y) < 1e-4)).toBe(true);
  });

  it('Glyph: shade blocks, not solid blocks, so the blink inverts them instead of blanking them', () => {
    const shade = (c: number) => c === CH.shade25 || c === CH.shade50 || c === CH.shade75;
    const n = glyphCount(frame(hive(CELLS)), shade) - glyphCount(frame(hive(0)), shade);
    expect(n).toBeGreaterThanOrEqual(4); // six cells, a couple may share a cell 23 across
    expect(n).toBeLessThanOrEqual(6);
    expect(glyphCount(frame(hive(CELLS)), (c) => c === CH.block)).toBe(glyphCount(frame(hive(0)), (c) => c === CH.block));
  });

  it('Horizon: lit floor tiles (two triangles each), the body keeping its 23', () => {
    const a = horizon(frame(hive(CELLS)));
    const b = horizon(frame(hive(0)));
    expect(a.decoTris - b.decoTris).toBe(12);
    expect(a.objectFacets).toBe(FACETS * a.objects);
    expect(horizon(frame(hive(CELLS, 77), false)).decoTris).toBe(horizon(frame(hive(0, 77), false)).decoTris);
  });
});
