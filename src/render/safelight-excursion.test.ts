/**
 * Safe Light across the video chips (24 §Safety tests, "Flash limit"; STATE-REPORT open issue 2).
 *
 * Every chip with a CPU picture (the same images their own flash tests use) goes through the real Safe Light
 * (SafeLightCpu.protect, the reference the GPU path mirrors) at an uneven 8–60 fps, and the protected output is
 * judged by the reference analyser from the very first frame: the strobe scene, the Bang, a crowd, the panic sweep, a
 * Lightning storm (27: eight Lightning Streams and their arcs), annihilation shock rings;
 * clean and with every chip-visible byte random. Cathode runs in all three scope modes (SCOPE ONLY included), Glyph
 * through its own Canvas 2D fallback (which carries Safe Light itself), and the Fake Crash picture over a strobe with
 * a touch storm punching holes in it.
 *
 * Not here: Nebula and Horizon draw only on the GPU. Their protected output is checked in the browser
 * (tests/e2e/video-crawl.spec.ts, "Safe Light holds"), and the GPU Safe Light passes are the shaders of the same math.
 *
 * LSD_SEEDS raises the seeds per scene (default 2).
 */
import { describe, it, expect } from 'vitest';
import { SafeLightCpu } from '../safety/safelight-cpu';
import { FlashAnalyser } from '../safety/flash-analyser';
import { SL_CELLS } from '../safety/safelight-math';
import { SNAP_SIZE, SH, TS, TOUCH_STATE_SIZE } from '../core/protocol';
import { MEM_SIZE } from '../memory/map';
import { WorkingMemory } from '../memory/working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { FrameRig, SR } from '../chips/video/frame-rig';
import type { VideoFrame } from '../chips/video/types';
import type { FakeSceneOptions } from './fake-scene';
import { FakeCrashLayer } from './fake-crash';
import { CathodeBeam } from '../chips/video/cathode/beam';
import { CathodeRef } from '../chips/video/cathode/ref';
import { CATHODE_ROM_BASE, CR, installCathodeRom } from '../chips/video/cathode/rom';
import { PrismPPU, resolveRGBA } from '../chips/video/prism/ppu';
import { CopperList } from '../chips/video/copper/list';
import { newCopperProgram, readCopperProgram } from '../chips/video/copper/program';
import { FrameSignals } from '../chips/video/signals';
import { SiltLcd } from '../chips/video/silt/lcd';
import { newSiltTable, readSiltTable } from '../chips/video/silt/table';
import { GlyphPixels } from '../chips/video/glyph/canvas2d';
import { SafeLight2D } from './safelight-2d';

const SEEDS = Number((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.LSD_SEEDS ?? 2);
const FRAMES = 120;

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

interface Pic {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}
/** A chip: frame in, its picture (before Safe Light) out. */
type Painter = (f: VideoFrame) => Pic;

function cathode(): Painter {
  const b = new CathodeBeam();
  const ref = new CathodeRef(213, 120);
  return (f) => {
    b.build(f);
    ref.frame(b, f);
    return { data: ref.rgba, width: ref.W, height: ref.H };
  };
}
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

function cathodeMem(scope: number, garbage: Uint8Array | null): Uint8Array {
  const mem = garbage ? garbage.slice() : new Uint8Array(MEM_SIZE);
  if (!garbage) installCathodeRom(mem);
  mem[CATHODE_ROM_BASE + CR.scope] = scope;
  return mem;
}

function garbageMem(seed: number): Uint8Array {
  const r = lcg(seed * 7919 + 3);
  const m = new Uint8Array(MEM_SIZE);
  for (let i = 0; i < m.length; i++) m[i] = Math.floor(r() * 256);
  return m;
}

const BANG_AT = 8 * ((60 / 124) * 4);
const SCENES: Array<{ name: string; opts: Partial<FakeSceneOptions>; t0: number; panic?: boolean }> = [
  { name: 'strobe', opts: { strobe: true }, t0: 3 },
  { name: 'Bang', opts: {}, t0: BANG_AT - 0.5 },
  { name: 'crowd', opts: { crowd: 40 }, t0: 6.2 },
  { name: 'panic', opts: {}, t0: 6.2, panic: true },
  // Stream energies (27): eight Lightning Streams snapping every 16th, with the most arcs the World allows. Judged from frame 0.
  { name: 'Lightning storm', opts: { lightning: 8 }, t0: 0.5 },
  // Annihilation shock rings (22 §Collisions) at the worst scripted rate: one every half beat, four places in turn.
  { name: 'annihilate', opts: { annihilateEvery: 0.5, autoBang: false, crowd: 8 }, t0: 6.2 },
];

interface Tally {
  runs: number;
  inFlagged: number;
  outFlagged: number;
  outMax: number;
  held: number;
}

/** Through Safe Light at uneven frame rates; the output judged from frame 0. */
function drive(paint: Painter, scene: (typeof SCENES)[number], seed: number, mem: Uint8Array | null, t: Tally): void {
  const rig = new FrameRig(scene.opts, scene.t0);
  if (scene.panic) rig.scene.panic(rig.t + 0.1 * SR);
  const r = lcg(seed);
  const sl = new SafeLightCpu();
  const aIn = new FlashAnalyser();
  const aOut = new FlashAnalyser();
  let prev = new Uint8Array(0);
  let out = new Uint8Array(0);
  let inBad = 0;
  let outBad = 0;
  for (let k = 0; k < FRAMES; k++) {
    const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
    const f = rig.next({ memory: mem }, dt);
    const pic = paint(f);
    const n = pic.width * pic.height * 4;
    if (out.length !== n) {
      out = new Uint8Array(n);
      prev = new Uint8Array(n);
    }
    if (aIn.pushFrame(pic, dt) > aIn.areaLimit) inBad++;
    sl.protect(prev, pic.data, out, pic.width, pic.height, dt);
    const fo = aOut.pushFrame({ width: pic.width, height: pic.height, data: out }, dt);
    if (fo > aOut.areaLimit) outBad++;
    t.outMax = Math.max(t.outMax, fo);
    t.held += sl.guarded;
    prev.set(out);
  }
  t.runs++;
  if (inBad) t.inFlagged++;
  if (outBad) t.outFlagged++;
}

const tally = (): Tally => ({ runs: 0, inFlagged: 0, outFlagged: 0, outMax: 0, held: 0 });
const report = (name: string, t: Tally) =>
  console.log(`[safe light] ${name}: ${t.runs} runs, raw picture over the limit in ${t.inFlagged}, protected output over it in ${t.outFlagged} (worst ${t.outMax.toFixed(3)}), cell-frames held ${t.held}`);

describe('Safe Light holds on every chip with a CPU picture (uneven frame rates, judged from frame 0)', () => {
  const chips: Array<{ name: string; make: () => Painter; mem: (seed: number, garbage: boolean) => Uint8Array | null }> = [
    { name: 'Prism', make: prism, mem: (s, g) => (g ? garbageMem(s) : null) },
    { name: 'Copper', make: copper, mem: (s, g) => (g ? garbageMem(s) : null) },
    { name: 'Silt', make: silt, mem: (s, g) => (g ? garbageMem(s) : null) },
    { name: 'Cathode', make: cathode, mem: (s, g) => cathodeMem(0, g ? garbageMem(s) : null) },
    { name: 'Cathode SCOPE: OVERLAY', make: cathode, mem: (s, g) => cathodeMem(1, g ? garbageMem(s) : null) },
    { name: 'Cathode SCOPE ONLY', make: cathode, mem: (s, g) => cathodeMem(2, g ? garbageMem(s) : null) },
  ];
  for (const c of chips) {
    it(c.name, () => {
      const t = tally();
      for (const sc of SCENES)
        for (const garbage of [false, true])
          for (let s = 1; s <= SEEDS; s++) drive(c.make(), sc, s * 31 + (garbage ? 7 : 0), c.mem(s, garbage), t);
      report(c.name, t);
      expect(t.outFlagged).toBe(0);
    }, 600_000);
  }

  it('Glyph (its Canvas 2D fallback, protected by the render host after the chip)', () => {
    const t = tally();
    for (const sc of SCENES)
      for (let s = 1; s <= SEEDS; s++) {
        const rig = new FrameRig(sc.opts, sc.t0);
        if (sc.panic) rig.scene.panic(rig.t + 0.1 * SR);
        const r = lcg(s * 17);
        const px = new GlyphPixels();
        const sl = new SafeLight2D();
        sl.setSettings({ safeLight: true, reducedMotion: false });
        const aOut = new FlashAnalyser();
        let shown = new Uint8ClampedArray(0);
        let bad = 0;
        for (let k = 0; k < FRAMES; k++) {
          const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
          const f = rig.next({}, dt);
          const fresh = px.frame(f);
          if (px.bw === 0) continue;
          // The chip's output with its glow at full gain (the brightest the glow can make it).
          if (shown.length !== px.cur.length) shown = new Uint8ClampedArray(px.cur.length);
          const g = 1 + px.glowFor(f.reducedMotion);
          if (fresh) for (let i = 0; i < shown.length; i++) shown[i] = (i & 3) === 3 ? 255 : px.cur[i] * g;
          const buf = shown.slice();
          sl.protect(buf, px.bw, px.bh, dt); // every displayed frame, held or fresh
          const fo = aOut.pushFrame({ width: px.bw, height: px.bh, data: buf }, dt);
          if (fo > aOut.areaLimit) bad++;
          t.outMax = Math.max(t.outMax, fo);
          t.held += sl.safe.guarded;
        }
        t.runs++;
        if (bad) t.outFlagged++;
      }
    report('Glyph 2D', t);
    expect(t.outFlagged).toBe(0);
  }, 600_000);

  it('the Fake Crash picture over an 8 Hz strobe, with a 10 Hz touch storm punching holes', () => {
    const wm = WorkingMemory.create(ROM_INSTALLERS, false);
    const t = tally();
    const bw = 41 * 8;
    const bh = 23 * 8;
    for (const reduced of [false, true])
      for (let s = 1; s <= Math.max(2, SEEDS); s++) {
        const r = lcg(s * 101 + (reduced ? 1 : 0));
        const layer = new FakeCrashLayer();
        const snap = new Float64Array(SNAP_SIZE);
        const touch = new Float64Array(TOUCH_STATE_SIZE);
        const sl = new SafeLightCpu();
        sl.setSettings({ enabled: true, reducedMotion: false });
        const aOut = new FlashAnalyser();
        let prev = new Uint8Array(bw * bh * 4);
        let wall = 0;
        let bad = 0;
        for (let fN = 0; fN < 150; fN++) {
          const dt = 1 / 60 + r() * (1 / 8 - 1 / 60);
          wall += dt;
          const sample = wall * SR;
          snap[SH.stagedUntil] = sample >= 0.5 * SR && sample < 3 * SR ? 3 * SR : 0;
          const n = Math.floor(wall * 20) % 2 === 0 ? 3 : 0;
          for (let i = 0; i < n; i++) {
            const ob = TS.base + i * TS.stride;
            touch[ob + TS.x] = -0.6 + 0.6 * i + 0.05 * (fN % 5);
            touch[ob + TS.y] = 0.2 * Math.sin(fN + i);
            touch[ob + TS.downMs] = wall * 1000 - 10;
          }
          const on = Math.floor(wall * 16) % 2 === 0;
          const buf = new Uint8Array(bw * bh * 4).fill(on ? 255 : 0);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          if (layer.update(snap, true, sample, SR, reduced, 41, 23, wm.mem, null, { count: n, data: touch, nowMs: wall * 1000 })) layer.paintRGBA(buf, bw, bh);
          const out = new Uint8Array(bw * bh * 4);
          sl.protect(prev, buf, out, bw, bh, dt);
          const fo = aOut.pushFrame({ width: bw, height: bh, data: out }, dt);
          if (fo > aOut.areaLimit) bad++;
          t.outMax = Math.max(t.outMax, fo);
          t.held += sl.guarded;
          prev = out;
        }
        t.runs++;
        if (bad) t.outFlagged++;
      }
    report('Fake Crash', t);
    expect(t.outFlagged).toBe(0);
  }, 600_000);
});
