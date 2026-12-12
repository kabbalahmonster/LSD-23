/**
 * Safe Light with camera motion (26 N1 gate: "Safe Light tests at 0 from frame 0 with camera motion"). A fast pan or
 * zoom moves a lot of light at once; Safe Light still runs last and judges the result as usual.
 *
 * The scripted cameras (FakeScene `camera`: fast pans across the seams, zoom 1/3× ↔ 3×, flights out and the Home ease,
 * and all three in turn) over the scripted world, through the same view the render host gives chips (FrameRig), with
 * the host's off-screen glints painted into the picture BEFORE Safe Light, at an uneven 8–60 fps. The protected output
 * is judged by the reference analyser from the very first frame (nothing sliced off).
 *
 * Here: the Canvas 2D fallback (Glyph 2D + SafeLight2D, as the host runs it) and the CPU chips as they stand (Prism,
 * Copper, Silt, Cathode). Nebula draws only on the GPU: its camera scenes run in the browser (tests/e2e/video-crawl
 * .spec.ts, "Safe Light holds with the camera moving"), where the GPU Safe Light passes are the shaders of this math.
 */
import { describe, it, expect } from 'vitest';
import { SafeLightCpu } from '../safety/safelight-cpu';
import { FlashAnalyser } from '../safety/flash-analyser';
import { FrameRig, SR } from '../chips/video/frame-rig';
import type { VideoFrame } from '../chips/video/types';
import type { FakeSceneOptions } from './fake-scene';
import { GlyphPixels } from '../chips/video/glyph/canvas2d';
import { SafeLight2D } from './safelight-2d';
import { GlintTracker, paintGlintsRGBA } from './glints';
import { PrismPPU, resolveRGBA } from '../chips/video/prism/ppu';
import { CopperList } from '../chips/video/copper/list';
import { newCopperProgram, readCopperProgram } from '../chips/video/copper/program';
import { FrameSignals } from '../chips/video/signals';
import { SiltLcd } from '../chips/video/silt/lcd';
import { newSiltTable, readSiltTable } from '../chips/video/silt/table';
import { CathodeBeam } from '../chips/video/cathode/beam';
import { CathodeRef } from '../chips/video/cathode/ref';
import { SH } from '../core/protocol';

const FRAMES = 150;
/** The CSS size the glints are laid out in (16:9, as FrameRig's world). */
const CSS_W = 640;
const CSS_H = 360;

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const BANG_AT = 8 * ((60 / 124) * 4);
export const CAMERA_SCENES: Array<{ name: string; opts: Partial<FakeSceneOptions>; t0: number }> = [
  { name: 'fast pan', opts: { camera: 'pan' }, t0: 6.2 },
  { name: 'zoom in and out', opts: { camera: 'zoom' }, t0: 6.2 },
  { name: 'flights out and Home', opts: { camera: 'home' }, t0: 6.2 },
  { name: 'tour over the strobe', opts: { camera: 'tour', strobe: true }, t0: 3 },
  { name: 'Bang while zooming', opts: { camera: 'zoom' }, t0: BANG_AT - 0.5 },
  { name: 'annihilations while panning', opts: { camera: 'pan', annihilateEvery: 0.5, autoBang: false, crowd: 8 }, t0: 6.2 },
];

interface Pic {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** The host's glints for this frame, painted into the chip's picture (before Safe Light). */
function glintsInto(rig: FrameRig, tracker: GlintTracker, f: VideoFrame, pic: Pic, look = { reducedMotion: false, highContrast: false }): number {
  const n = tracker.update(rig.world, true, rig.rep, rig.voices, rig.cam.cam, CSS_W, CSS_H, f.dt, look);
  if (n > 0) paintGlintsRGBA(tracker, pic.data, pic.width, pic.height, pic.width / CSS_W, look.highContrast);
  return n;
}

interface Tally {
  runs: number;
  outFlagged: number;
  outMax: number;
  glints: number;
  zoomMin: number;
  zoomMax: number;
}
const tally = (): Tally => ({ runs: 0, outFlagged: 0, outMax: 0, glints: 0, zoomMin: 9, zoomMax: 0 });
const report = (name: string, t: Tally) =>
  console.log(`[safe light, camera] ${name}: ${t.runs} runs, protected output over the limit in ${t.outFlagged} (worst ${t.outMax.toFixed(3)}), glint-frames ${t.glints}, zoom ${t.zoomMin.toFixed(2)}–${t.zoomMax.toFixed(2)}`);

type Painter = (f: VideoFrame) => Pic;

function prism(): Painter {
  const p = new PrismPPU();
  let rgba = new Uint8Array(4);
  return (f) => {
    p.build(f);
    if (rgba.length !== p.W * p.H * 4) rgba = new Uint8Array(p.W * p.H * 4);
    resolveRGBA(p, rgba);
    return { data: rgba, width: p.W, height: p.H };
  };
}
function copper(): Painter {
  const list = new CopperList();
  const prog = newCopperProgram();
  const sig = new FrameSignals();
  let px = new Uint8Array(4);
  return (f) => {
    readCopperProgram(f.memory, prog);
    sig.update(f);
    list.build(f, prog, sig);
    const n = list.width * list.lines * 4;
    if (px.length !== n) px = new Uint8Array(n);
    list.paint(px);
    return { data: px, width: list.width, height: list.lines };
  };
}
function silt(): Painter {
  const lcd = new SiltLcd();
  const table = newSiltTable();
  const sig = new FrameSignals();
  let out = new Uint8Array(4);
  return (f) => {
    readSiltTable(f.memory, table);
    sig.update(f);
    lcd.build(f, table, sig);
    if (out.length !== lcd.w * lcd.h * 4) out = new Uint8Array(lcd.w * lcd.h * 4);
    const T = table.tints;
    for (let i = 0; i < lcd.w * lcd.h; i++) {
      const d = lcd.disp[i];
      for (let ch = 0; ch < 3; ch++) {
        const c1 = T[ch], c2 = T[3 + ch], c3 = T[6 + ch];
        const v = d <= 0 ? 0 : d < 1 ? c1 * d : d < 2 ? c1 + (c2 - c1) * (d - 1) : c2 + (c3 - c2) * Math.min(1, d - 2);
        out[i * 4 + ch] = Math.round(Math.max(0, Math.min(1, v)) * 255);
      }
      out[i * 4 + 3] = 255;
    }
    return { data: out, width: lcd.w, height: lcd.h };
  };
}
function cathode(): Painter {
  const b = new CathodeBeam();
  const ref = new CathodeRef(213, 120);
  return (f) => {
    b.build(f);
    ref.frame(b, f);
    return { data: ref.rgba, width: ref.W, height: ref.H };
  };
}

describe('Safe Light with the camera moving (26 N1), judged from frame 0', () => {
  it('the Canvas 2D fallback (Glyph 2D, glints in, then SafeLight2D as the host runs it)', () => {
    const t = tally();
    for (const sc of CAMERA_SCENES)
      for (const rm of [false, true]) {
        const rig = new FrameRig(sc.opts, sc.t0);
        const r = lcg(sc.name.length * 131 + (rm ? 7 : 0));
        const px = new GlyphPixels();
        const sl = new SafeLight2D();
        sl.setSettings({ safeLight: true, reducedMotion: rm });
        const aOut = new FlashAnalyser();
        const tracker = new GlintTracker();
        let shown = new Uint8ClampedArray(0);
        let bad = 0;
        for (let k = 0; k < FRAMES; k++) {
          const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
          const f = rig.next({ reducedMotion: rm }, dt);
          t.zoomMin = Math.min(t.zoomMin, rig.cam.cam.zoom);
          t.zoomMax = Math.max(t.zoomMax, rig.cam.cam.zoom);
          const fresh = px.frame(f);
          if (px.bw === 0) continue;
          if (shown.length !== px.cur.length) shown = new Uint8ClampedArray(px.cur.length);
          const g = 1 + px.glowFor(f.reducedMotion);
          if (fresh) for (let i = 0; i < shown.length; i++) shown[i] = (i & 3) === 3 ? 255 : px.cur[i] * g;
          const buf = shown.slice();
          if (glintsInto(rig, tracker, f, { data: buf, width: px.bw, height: px.bh }, { reducedMotion: rm, highContrast: rm })) t.glints++;
          sl.protect(buf, px.bw, px.bh, dt);
          const fo = aOut.pushFrame({ width: px.bw, height: px.bh, data: buf }, dt);
          if (fo > aOut.areaLimit) bad++;
          t.outMax = Math.max(t.outMax, fo);
        }
        t.runs++;
        if (bad) t.outFlagged++;
      }
    report('Glyph 2D', t);
    // The scripts really moved the camera over the whole zoom range, and off-screen sound really glinted.
    expect(t.zoomMin).toBeLessThan(0.34);
    expect(t.zoomMax).toBeGreaterThan(2.9);
    expect(t.glints).toBeGreaterThan(0);
    expect(t.outFlagged).toBe(0);
  }, 600_000);

  const chips: Array<{ name: string; make: () => Painter }> = [
    { name: 'Prism', make: prism },
    { name: 'Copper', make: copper },
    { name: 'Silt', make: silt },
    { name: 'Cathode', make: cathode },
  ];
  for (const c of chips) {
    it(`${c.name} (as it stands: the host's view, glints in, the reference Safe Light)`, () => {
      const t = tally();
      for (const sc of CAMERA_SCENES) {
        const rig = new FrameRig(sc.opts, sc.t0);
        const r = lcg(sc.name.length * 977);
        const paint = c.make();
        const sl = new SafeLightCpu();
        const aOut = new FlashAnalyser();
        const tracker = new GlintTracker();
        let prev = new Uint8Array(0);
        let out = new Uint8Array(0);
        let bad = 0;
        for (let k = 0; k < FRAMES; k++) {
          const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
          const f = rig.next({}, dt);
          t.zoomMin = Math.min(t.zoomMin, rig.cam.cam.zoom);
          t.zoomMax = Math.max(t.zoomMax, rig.cam.cam.zoom);
          const pic = paint(f);
          const n = pic.width * pic.height * 4;
          if (out.length !== n) {
            out = new Uint8Array(n);
            prev = new Uint8Array(n);
          }
          const buf = pic.data.slice();
          if (glintsInto(rig, tracker, f, { data: buf, width: pic.width, height: pic.height })) t.glints++;
          sl.protect(prev, buf, out, pic.width, pic.height, dt);
          const fo = aOut.pushFrame({ width: pic.width, height: pic.height, data: out }, dt);
          if (fo > aOut.areaLimit) bad++;
          t.outMax = Math.max(t.outMax, fo);
          prev.set(out);
        }
        t.runs++;
        if (bad) t.outFlagged++;
      }
      report(c.name, t);
      expect(t.outFlagged).toBe(0);
    }, 600_000);
  }

  it('the rig really views the world through the camera (and stays an identity without one)', () => {
    const still = new FrameRig({}, 6.2);
    const f0 = still.next();
    expect(f0.screen.zoom).toBeUndefined();
    const rig = new FrameRig({ camera: 'zoom' }, 7.2);
    const f = rig.next();
    expect(rig.cam.open).toBe(true);
    expect(f.screen.zoom).toBeCloseTo(rig.cam.cam.zoom, 12);
    expect(f.snap[SH.worldW]).toBeCloseTo((16 / 9) / rig.cam.cam.zoom, 9);
    expect(rig.world[SH.worldW]).toBeCloseTo((16 / 9) * 3, 9);
    void SR;
  });
});
