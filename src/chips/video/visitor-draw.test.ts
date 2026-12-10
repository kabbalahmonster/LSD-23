/**
 * Rule 1 for the Swarm and the Hive on the built chips: the Swarm's silent boids (e4 flock size, e5 audible Sparks)
 * are decoration round an audible thing, and the Hive's cells (e3 its Pulsar, e4 the 48-bit cells) are its sound's
 * own pattern. Both show by shape on all seven chips: Nebula, Glyph (the raster the GPU chip and Canvas 2D share),
 * Horizon, Prism, Cathode, Copper and Silt, each inside its own 23, and neither shows anything without its Visitor.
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
import { PrismPPU, SPRITES_PER_LINE } from './prism/ppu';
import { PT } from './prism/patterns';
import { CathodeBeam, BEAM_SCREENS } from './cathode/beam';
import { CopperList, COPPER_WRITES } from './copper/list';
import { newCopperProgram, readCopperProgram } from './copper/program';
import { SiltLcd, SILT_ROWS_PER_TICK } from './silt/lcd';
import { newSiltTable, readSiltTable } from './silt/table';
import { FrameSignals } from './signals';

interface V {
  type: number;
  state: number;
  target?: number;
  e4: number;
  e5: number;
}

interface Extra {
  /** More objects (kind, x, y, radius). */
  objs?: Array<{ kind: number; x: number; y: number; r: number }>;
  /** Fingers (x, y). */
  touches?: Array<{ x: number; y: number }>;
}

function frame(v: V | null, pulsar = true, extra: Extra = {}): VideoFrame {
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
  (extra.objs ?? []).forEach((ob, k) => {
    const o = put(200 + k, ob.kind, ob.x, ob.y);
    s[o + OF.radius] = ob.r;
    if (ob.kind === Kind.Void) s[o + OE.void.core] = ob.r;
  });
  s[SH.objectCount] = n;
  const tch = new Float64Array(84);
  const tl = extra.touches ?? [];
  tl.forEach((t, k) => {
    const o = 4 + k * 8;
    tch[o] = 50 + k;
    tch[o + 1] = t.x;
    tch[o + 2] = t.y;
    tch[o + 4] = 1;
  });
  const voices = new VoiceMap();
  voices.update(null);
  return {
    sample: 480000, time: 10, sampleRate: 48000, dt: 1 / 60, wall: 1, hasWorld: true, snap: s, report: null, voices,
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 4) },
    touches: { count: tl.length, data: tch, nowMs: 0 },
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

// ───────────── Prism, Cathode, Copper, Silt: each inside its own 23 ─────────────

const SWARM_AT = { x: 0.25, y: 0.1 };

function prism(f: VideoFrame, p = new PrismPPU()): PrismPPU {
  p.build(f);
  return p;
}
const isMote = (sp: { kind: number; t0: number }) => sp.kind === Kind.Visitor && sp.t0 === PT.dot.t0;
const prismMotes = (p: PrismPPU) => p.sprites.filter(isMote).length;
const litPx = (a: ArrayLike<number>) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== 0) n++;
  return n;
};

function cathode(f: VideoFrame): CathodeBeam {
  const b = new CathodeBeam();
  b.tags = new Set();
  b.build(f);
  return b;
}

function copper(f: VideoFrame): { list: CopperList; px: Uint8Array; wanted: number } {
  const list = new CopperList();
  const prog = newCopperProgram();
  const sig = new FrameSignals();
  readCopperProgram(f.memory, prog);
  sig.update(f);
  list.build(f, prog, sig);
  const px = new Uint8Array(list.width * list.lines * 4);
  list.paint(px);
  let wanted = 0;
  for (let l = 0; l < list.lines; l++) wanted += list.wanted[l];
  return { list, px, wanted };
}

class Silt {
  lcd = new SiltLcd();
  table = newSiltTable();
  sig = new FrameSignals();
  build(f: VideoFrame): this {
    readSiltTable(f.memory, this.table);
    this.sig.update(f);
    this.lcd.build(f, this.table, this.sig);
    return this;
  }
}
const siltLit = (f: VideoFrame) => litPx(new Silt().build(f).lcd.lum);

describe('the Swarm on Prism, Cathode, Copper and Silt', () => {
  it('Prism: one mint one-tile sprite per silent boid, none when every boid is a Spark', () => {
    expect(prismMotes(prism(frame(swarm(40, 6))))).toBe(34);
    expect(prismMotes(prism(frame(swarm(6, 6))))).toBe(0);
    expect(prismMotes(prism(frame(swarm(0, 0))))).toBe(0);
    expect(litPx(prism(frame(swarm(6, 6))).out)).toBe(litPx(prism(frame(swarm(0, 0))).out));
    const thin = new PrismPPU();
    thin.particleScale = 0;
    expect(prismMotes(prism(frame(swarm(64, 0)), thin))).toBe(0);
  });

  it('Prism: motes take turns for the 23 slots a line like any sprite, and never push out a finger or a Void core', () => {
    const row = Array.from({ length: 22 }, (_, k) => ({ kind: Kind.Mass, x: -0.6 + k * 0.05, y: SWARM_AT.y, r: 0.012 }));
    const objs = [...row, { kind: Kind.Void, x: SWARM_AT.x + 0.03, y: SWARM_AT.y, r: 0.01 }];
    const p = new PrismPPU();
    let drawnOnce: boolean[] | null = null;
    let anyDropped = false;
    for (let k = 0; k < 40; k++) {
      const f = frame(swarm(64, 0), true, { objs, touches: [SWARM_AT] });
      f.wall = 1 + k * 0.2;
      prism(f, p);
      expect(p.stats.maxDrawn).toBeLessThanOrEqual(SPRITES_PER_LINE);
      expect(p.stats.worstLine).toBeGreaterThan(SPRITES_PER_LINE);
      const sp = p.sprites;
      for (const s of sp) if (s.t0 === PT.cursor.t0 || s.kind === Kind.Void) expect(s.dropped).toBe(false);
      const motes = sp.filter(isMote);
      expect(motes.length).toBe(64);
      drawnOnce ??= motes.map(() => false);
      motes.forEach((m, i) => {
        if (!m.dropped) drawnOnce![i] = true;
        else anyDropped = true;
      });
    }
    expect(anyDropped).toBe(true);
    expect(drawnOnce!.every(Boolean)).toBe(true);
  });

  it('Cathode: a short mint stroke per silent boid, paid for in beam like any line', () => {
    const a = cathode(frame(swarm(40, 6)));
    const none = cathode(frame(swarm(6, 6)));
    expect(a.ne - none.ne).toBe(34);
    expect(a.tags!.has(`${Kind.Visitor}:mote`)).toBe(true);
    expect(none.tags!.has(`${Kind.Visitor}:mote`)).toBe(false);
    expect(a.stats.needed).toBeGreaterThan(none.stats.needed);
    expect(a.stats.needed - none.stats.needed).toBeLessThan(1); // a whole flock is well under a screen-length
    expect(cathode(frame(swarm(0, 0))).ne).toBe(none.ne);
    // Over budget, the flock is just more picture to refresh: never more than 23 screen-lengths a frame.
    const busy = Array.from({ length: 40 }, (_, k) => ({ kind: Kind.Mass, x: -0.8 + (k % 10) * 0.17, y: -0.4 + Math.floor(k / 10) * 0.2, r: 0.09 }));
    const b = cathode(frame(swarm(64, 0), true, { objs: busy }));
    expect(b.stats.drawn).toBeLessThanOrEqual(BEAM_SCREENS + 1e-6);
  });

  it('Copper: a one-line tick per silent boid, two writes each, only from the writes left over', () => {
    const a = copper(frame(swarm(40, 6)));
    const none = copper(frame(swarm(6, 6)));
    expect(a.wanted - none.wanted).toBe(68);
    expect(litPx(a.px)).toBeGreaterThan(litPx(none.px));
    expect(copper(frame(swarm(0, 0))).wanted).toBe(none.wanted);
    expect(litPx(copper(frame(swarm(0, 0))).px)).toBe(litPx(none.px));
    // A line crowded with matter: the motes lose, the matter keeps every write it had.
    const row = Array.from({ length: 14 }, (_, k) => ({ kind: Kind.Mass, x: -0.45 + k * 0.06, y: SWARM_AT.y, r: 0.02 }));
    const busy = copper(frame(swarm(64, 0), true, { objs: row }));
    const calm = copper(frame(swarm(0, 0), true, { objs: row }));
    for (let l = 0; l < busy.list.lines; l++) expect(busy.list.used[l]).toBeLessThanOrEqual(COPPER_WRITES);
    const L = Math.floor(busy.list.ln(SWARM_AT.y));
    expect(calm.list.used[L]).toBeGreaterThanOrEqual(COPPER_WRITES - 1);
    for (const m of row) {
      const o = (L * busy.list.width + Math.floor(busy.list.px(m.x))) * 4;
      expect([busy.px[o], busy.px[o + 1], busy.px[o + 2]]).toEqual([calm.px[o], calm.px[o + 1], calm.px[o + 2]]);
    }
  });

  it('Silt: a single mint pixel per silent boid, reaching the glass only through the 23-row refresh', () => {
    const d = siltLit(frame(swarm(40, 6))) - siltLit(frame(swarm(6, 6)));
    expect(d).toBeGreaterThanOrEqual(20); // a few boids share a pixel at 144 lines
    expect(d).toBeLessThanOrEqual(34);
    expect(siltLit(frame(swarm(0, 0)))).toBe(siltLit(frame(swarm(6, 6))));
    const s = new Silt();
    let shown = 0;
    for (let k = 0; k < 12; k++) {
      const f = frame(swarm(64, 0));
      f.time = 10 + k / 60;
      f.sample = f.time * 48000;
      f.wall = 1 + k / 60;
      s.build(f);
      expect(s.lcd.refreshed).toBeLessThanOrEqual(SILT_ROWS_PER_TICK);
      shown = litPx(s.lcd.latchedVis);
    }
    expect(shown).toBeGreaterThan(20);
  });
});

describe('the Hive on Prism, Cathode, Copper and Silt', () => {
  const noPulsar = (c: number) => frame(hive(c, 77), false);

  it('Prism: 2 × 2 blocks on the ring layer, taking no sprite slots', () => {
    const a = prism(frame(hive(CELLS)));
    const b = prism(frame(hive(0)));
    expect(a.n).toBe(b.n);
    expect(litPx(a.out) - litPx(b.out)).toBeGreaterThanOrEqual(16);
    const p = { x: 0, y: 0 };
    hiveCellPos(0, -0.05, snapSpacing(frame(null).snap), 1, 2, p);
    expect(a.out[Math.round(a.pxY(p.y)) * a.W + Math.round(a.pxX(p.x))]).not.toBe(0);
    expect(litPx(prism(noPulsar(CELLS)).out)).toBe(litPx(prism(noPulsar(0)).out));
  });

  it('Cathode: one radial stroke per live cell, on the beam budget', () => {
    const a = cathode(frame(hive(CELLS)));
    const b = cathode(frame(hive(0)));
    expect(a.ne - b.ne).toBe(6);
    expect(a.tags!.has(`${Kind.Visitor}:cell`)).toBe(true);
    expect(a.stats.needed).toBeGreaterThan(b.stats.needed);
    expect(cathode(noPulsar(CELLS)).ne).toBe(cathode(noPulsar(0)).ne);
  });

  it('Copper: a two-line span per live cell along the Beat Rings, as decoration writes', () => {
    const a = copper(frame(hive(CELLS)));
    const b = copper(frame(hive(0)));
    expect(a.wanted - b.wanted).toBe(24);
    expect(litPx(a.px)).toBeGreaterThan(litPx(b.px));
    expect(copper(noPulsar(CELLS)).wanted).toBe(copper(noPulsar(0)).wanted);
  });

  it('Silt: a 3 × 3 dithered block per live cell', () => {
    const d = siltLit(frame(hive(CELLS))) - siltLit(frame(hive(0)));
    expect(d).toBeGreaterThanOrEqual(40);
    expect(d).toBeLessThanOrEqual(54);
    expect(siltLit(noPulsar(CELLS))).toBe(siltLit(noPulsar(0)));
  });
});
