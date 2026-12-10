import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, RH, VF, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE } from '../../../core/protocol';
import { Kind, Flag } from '../../../core/types';
import { FakeScene, type FakeSceneOptions } from '../../../render/fake-scene';
import { VoiceMap } from '../../../render/events';
import { profileFor } from '../../../render/quality';
import { newPalette } from '../palette';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import type { VideoFrame } from '../types';
import { GlyphRaster, GLYPH_CELLS, CH, GP } from './raster';
import { GlyphPixels } from './canvas2d';
import { SafeLight2D } from '../../../render/safelight-2d';

const SR = 48000;

/** Drives a FakeScene into VideoFrames (snapshot, report, fired events) at 60 fps. */
class Rig {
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
    const short = 720;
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
      touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
      firstTouch: { active: false, x: 0, y: 0, age: 0 },
      touched: true,
      palette: this.palette,
      screen: { pxW: Math.round(short * this.worldW), pxH: Math.round(short * this.worldH), worldW: this.worldW, worldH: this.worldH, pxPerSu: short, cssPerSu: short },
      crunch: 0.3,
      quality: profileFor(1),
      safeLight: true,
      reducedMotion: false,
      memory: null,
      ...extra,
    };
  }
}

function litCells(r: GlyphRaster): number {
  let n = 0;
  for (let i = 0; i < r.inkI.length; i++) if (r.inkI[i] > 0.07 && r.code[i] !== CH.space) n++;
  return n;
}

/** A world with exactly the given objects (no FakeScene). */
function worldFrame(objs: Array<{ id: number; kind: number; x: number; y: number; r?: number; flags?: number; e?: Record<number, number> }>, extra: Partial<VideoFrame> = {}): VideoFrame {
  const rig = new Rig();
  const f = rig.next(extra);
  const s = f.snap;
  s.fill(0, SNAP_HEADER);
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.radius] = o.r ?? 0.03;
    s[b + OF.temperature] = 0.8;
    s[b + OF.flags] = o.flags ?? 0;
    for (const [k, v] of Object.entries(o.e ?? {})) s[b + Number(k)] = v;
  });
  s[SH.objectCount] = objs.length;
  s[SH.ringAlpha] = 0;
  f.fired.count = 0;
  f.report = null;
  (f.voices as VoiceMap).update(null);
  return f;
}

describe('Glyph rasteriser (17 §Glyph, 20 §3)', () => {
  it('has 23 cells across the short side in landscape and portrait, centred on the world', () => {
    const r = new GlyphRaster();
    r.resize(16 / 9, 1);
    expect(r.rows).toBe(GLYPH_CELLS);
    expect(r.cols).toBe(41);
    r.resize(1, 2.2);
    expect(r.cols).toBe(GLYPH_CELLS);
    expect(r.rows).toBe(51);
    // The same position means the same place: world (0, 0) is the centre cell.
    r.resize(1, 1);
    expect(r.colOf(0)).toBe(11);
    expect(r.rowOf(0)).toBe(11);
    expect(r.cx(11)).toBeCloseTo(0, 9);
  });

  it('draws a Pulse as a ring of line characters that follows the circle', () => {
    const r = new GlyphRaster();
    const f = worldFrame([{ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.3, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1, [OE.pulse.ringKind]: 4, [OE.pulse.source]: -1 } }]);
    r.build(f);
    const at = (x: number, y: number) => r.code[r.at(r.colOf(x), r.rowOf(y))];
    expect(at(0, 0.3)).toBe(CH.dash); // top: horizontal tangent
    expect(at(0.3, 0)).toBe(CH.pipe); // right: vertical tangent
    expect([CH.back, CH.slash]).toContain(at(0.3 * Math.SQRT1_2, 0.3 * Math.SQRT1_2));
    expect(at(0, 0)).toBe(CH.space); // hollow
  });

  it('keeps a Void core true black even when matter overlaps it, and shows rim memory', () => {
    const r = new GlyphRaster();
    const f = worldFrame([
      { id: 1, kind: Kind.Void, x: 0, y: 0, r: 0.08, e: { [OE.void.core]: 0.08, [OE.void.pull]: 0.2, [OE.void.rim]: 1 } },
      { id: 2, kind: Kind.Mass, x: 0, y: 0, r: 0.05 },
    ]);
    r.build(f);
    const c = r.at(r.colOf(0), r.rowOf(0));
    expect(r.inkI[c]).toBe(0);
    expect(r.code[c]).toBe(CH.space);
    // Full rim memory: rim cells are solid shade.
    let full = 0;
    for (let i = 0; i < r.code.length; i++) if (r.code[i] === CH.shade75) full++;
    expect(full).toBeGreaterThan(6);
  });

  it('attribute clash: two colours in one cell share it (louder ink, the other becomes paper)', () => {
    const r = new GlyphRaster();
    const f = worldFrame([
      { id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.01 },
      { id: 2, kind: Kind.Pulsar, x: 0.001, y: 0.001 },
    ]);
    r.build(f);
    const c = r.at(r.colOf(0), r.rowOf(0));
    expect(r.clashes).toBeGreaterThan(0);
    expect(r.ink[c]).not.toBe(r.paper[c]);
    expect(r.paperI[c]).toBeGreaterThan(0);
  });

  it('dims muted matter (Flag.Muted, kind-group mutes)', () => {
    const a = new GlyphRaster();
    const b = new GlyphRaster();
    a.build(worldFrame([{ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.08 }]));
    b.build(worldFrame([{ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.08, flags: Flag.Muted }]));
    const c = a.at(a.colOf(0), a.rowOf(0));
    expect(b.inkI[c]).toBeLessThan(a.inkI[c] * 0.5);
    expect(b.inkI[c]).toBeGreaterThan(0.07);
  });

  it('shows only a breathing point before the first touch', () => {
    const r = new GlyphRaster();
    const f = worldFrame([], { touched: false });
    f.snap[SH.started] = 0;
    r.build(f);
    expect(litCells(r)).toBe(1);
    expect(r.code[r.at(r.colOf(0), r.rowOf(0))]).toBe(CH.pip);
  });

  it('settles to darkness when the world goes quiet (silence → black)', () => {
    const r = new GlyphRaster();
    r.build(worldFrame([{ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.1 }]));
    expect(litCells(r)).toBeGreaterThan(10);
    for (let k = 0; k < 90; k++) r.build(worldFrame([]));
    expect(litCells(r)).toBe(0);
    expect(r.g.presence).toBeLessThan(0.5);
  });

  it('shifts whole rows on a kick, and not while the World is held', () => {
    const rig = new Rig();
    const r = new GlyphRaster();
    let maxShift = 0;
    for (let k = 0; k < 120; k++) {
      r.build(rig.next());
      for (const v of r.rowShift) maxShift = Math.max(maxShift, Math.abs(v));
    }
    expect(maxShift).toBeGreaterThan(1.5);
    const held = new Rig({ hold: 1 });
    held.scene.holdAt = held.t;
    const r2 = new GlyphRaster();
    let heldShift = 0;
    for (let k = 0; k < 120; k++) {
      r2.build(held.next());
      for (const v of r2.rowShift) heldShift = Math.max(heldShift, Math.abs(v));
    }
    expect(heldShift).toBeLessThan(0.3);
  });

  it('collapses the palette under Pressure 4', () => {
    const rig = new Rig({ pressure: 4 });
    const r = new GlyphRaster();
    for (let k = 0; k < 30; k++) r.build(rig.next());
    expect(r.g.collapse).toBeGreaterThan(0.9);
    expect(r.g.split).toBeGreaterThan(0.3); // Crush clips: the edges split
  });

  it('time-sharing objects take turns (one lit at a time) no faster than the Safe Light rate', () => {
    const objs = [1, 2, 3].map((id) => ({ id, kind: Kind.Mass, x: -0.5 + id * 0.25, y: 0, r: 0.01 }));
    const report = new Float64Array(REPORT_SIZE);
    report[RH.voiceCount] = 3;
    report[RH.tickRate] = 60;
    report[RH.pressure] = 3;
    objs.forEach((o, v) => {
      const b = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
      report[b + VF.id] = o.id;
      report[b + VF.amp] = 0.3;
      report[b + VF.sharing] = 1;
    });
    let prev = -1;
    let changes = 0;
    for (let k = 0; k < 120; k++) {
      const f = worldFrame(objs, { time: 10 + k / 60 });
      f.report = report;
      (f.voices as VoiceMap).update(report);
      const r = new GlyphRaster();
      r.build(f);
      const lit = objs.map((o) => r.inkI[r.at(r.colOf(o.x), r.rowOf(o.y))] > 0.8);
      expect(lit.filter(Boolean).length).toBe(1);
      const on = lit[0] ? 1 : 0;
      if (prev >= 0 && on !== prev) changes++;
      prev = on;
    }
    expect(changes).toBeGreaterThan(0);
    expect(changes / 2).toBeLessThanOrEqual(2 * 3); // ≤ 3 on/off cycles per second (Safe Light)
  });
});

describe('Glyph pixels + JS Safe Light', () => {
  function run(opts: Partial<FakeSceneOptions>, t0: number, frames: number, extra: Partial<VideoFrame> = {}, setup?: (rig: Rig) => void) {
    const rig = new Rig(opts, t0);
    setup?.(rig);
    const px = new GlyphPixels();
    // The render host's Safe Light (render/safelight-2d.ts), after the chip, as in the app.
    const sl = new SafeLight2D();
    sl.setSettings({ safeLight: extra.safeLight ?? true, reducedMotion: extra.reducedMotion ?? false });
    sl.debug = true;
    const aIn = new FlashAnalyser();
    const aOut = new FlashAnalyser();
    let flaggedIn = 0;
    let flaggedOut = 0;
    let shown = new Uint8ClampedArray(0);
    for (let k = 0; k < frames; k++) {
      const f = rig.next(extra);
      const fresh = px.frame(f);
      if (px.bw === 0) continue;
      // The chip's output: the cells plus the glow, stood in for by its full gain (the brightest it can add).
      if (shown.length !== px.cur.length) shown = new Uint8ClampedArray(px.cur.length);
      const g = 1 + px.glowFor(f.reducedMotion);
      if (fresh || k === 0) for (let i = 0; i < shown.length; i++) shown[i] = (i & 3) === 3 ? 255 : px.cur[i] * g;
      const buf = shown.slice();
      sl.protect(buf, px.bw, px.bh, f.dt);
      if (aIn.pushCells(sl.inLum, sl.inRed, f.dt) > aIn.areaLimit) flaggedIn++;
      if (aOut.pushCells(sl.outLum, sl.outRed, f.dt) > aOut.areaLimit) flaggedOut++;
    }
    return { flaggedIn, flaggedOut, px };
  }

  it('paints 8 × 8 ROM glyphs per cell into a small buffer', () => {
    const { px } = run({}, 6.2, 3);
    expect(px.bw).toBe(41 * 8);
    expect(px.bh).toBe(23 * 8);
    let lit = 0;
    for (let i = 0; i < px.cur.length; i += 4) if (px.cur[i] + px.cur[i + 1] + px.cur[i + 2] > 60) lit++;
    expect(lit).toBeGreaterThan(200);
  });

  it('keeps a full-screen strobe within the flash limit', () => {
    const r = run({ strobe: true }, 3, 240);
    expect(r.flaggedOut).toBe(0);
  }, 30_000);

  it('the Bang, the panic sweep and Pressure 4 stay within the flash limit (Safe Light on, and reduced motion)', () => {
    const bangAt = 8 * ((60 / 124) * 4); // auto Bang on bar 8
    expect(run({}, bangAt - 0.5, 180).flaggedOut).toBe(0);
    expect(run({}, bangAt - 0.5, 180, { reducedMotion: true }).flaggedOut).toBe(0);
    const panic = run({}, 6.2, 150, {}, (rig) => rig.scene.panic(rig.t + 0.1 * SR));
    expect(panic.flaggedOut).toBe(0);
    expect(run({ pressure: 4 }, 6.2, 150).flaggedOut).toBe(0);
  }, 60_000);

  it('shows the panic sweep as a ring of light racing outward', () => {
    const rig = new Rig({}, 6.2);
    const r = new GlyphRaster();
    rig.scene.panic(rig.t + 0.02 * SR);
    let saw = false;
    for (let k = 0; k < 40; k++) {
      r.build(rig.next());
      for (let i = 0; i < r.ink.length; i++) if (r.ink[i] === GP.accent && r.code[i] === CH.hash && r.inkI[i] > 0.5) saw = true;
    }
    expect(saw).toBe(true);
  });
});
