/**
 * PEAT capture page (tools/peat/record.mjs drives it). The real renderer and the real Safe Light, fed by
 * the scripted FakeScene, stepped on a virtual clock at exactly 60 frames a second, so the recorded
 * video plays back at the speed a player would see it, however slow the machine (SwiftShader included).
 *
 * The page never runs on its own: record.mjs installs the virtual clock (performance.now and
 * requestAnimationFrame) before this module loads, then calls `__peat.frame()` once per video frame.
 *
 * URL params:
 *   chip=nebula|prism|cathode|glyph|copper|horizon|silt   force2d=1 (the Canvas 2D fallback, Glyph)
 *   scene=strobe|bang|crash|dense|lightning|annihilate    q=0..4 (quality, fixed)    safe=0 (Safe Light off: a control run only)
 *   dim=1..23 (Dimension palette, default 5). The device pixel ratio is the browser's (record.mjs --dpr).
 *
 * Scenes (the worst cases of 24 §Safe Light):
 *   strobe  8 Hz full-screen white Pulses (FakeScene strobe) over a crowd: the analyser's stress test.
 *   bang    the Crunch on bar 7 and the Bang on bar 8, with a crowd: the brightest single event.
 *   crash   Corruption stage 5 with the videoGlitch byte high, a Fake Crash from 1.0 s to 4.5 s, and a
 *           ten-finger touch storm (fingers landing, holding and lifting several times a second).
 *   dense   a crowd of 20 at Pressure 4 (Crush, clipping: the RGB split) with Bangs, plus a touch storm.
 *   lightning  a Lightning storm (27): eight Lightning Streams snapping every 16th, with the World's most arcs
 *           (3 per grid step) jumping to the Masses, over a crowd.
 */
import { createChannels, toInits } from '../../src/app/channels';
import { createRenderer } from '../../src/render/host';
import { FakeDriver } from '../../src/render/fake-scene';
import { TS, TOUCH_STATE_MAX, SH } from '../../src/core/protocol';
import { worldSize } from '../../src/core/units';
import { STYLE_PALETTES, writePalette } from '../../src/chips/video/palette';
import { MEM_SIZE, HDR } from '../../src/memory/map';
import { VIDEO_CHIP_KEYS } from '../../src/core/types';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { FlashAnalyser } from '../../src/safety/flash-analyser';

const qs = new URLSearchParams(location.search);
const chipKey = (qs.get('chip') ?? 'nebula').toLowerCase();
const chipId = Math.max(0, (VIDEO_CHIP_KEYS as readonly string[]).indexOf(chipKey));
const scene = qs.get('scene') ?? 'strobe';
const quality = Number(qs.get('q') ?? 2);
const canvas = document.getElementById('void') as HTMLCanvasElement;
const channels = createChannels();
const renderer = createRenderer(canvas, toInits(channels), {
  cssW: innerWidth,
  cssH: innerHeight,
  dpr: devicePixelRatio || 1,
  quality,
  worker: false,
  force2d: qs.get('force2d') === '1',
  chip: chipId,
  settings: { safeLight: qs.get('safe') !== '0', reducedMotion: false },
  onStats: (s) => ((window as unknown as { __stats: unknown }).__stats = s),
});

const SR = 48000;
const ws = worldSize(innerWidth, innerHeight);
const sceneOpts = {
  strobe: { strobe: true, crowd: 8, autoBang: false, t: 6.2 },
  bang: { crowd: 12, autoBang: true, t: 12.0 },
  crash: { crowd: 6, autoBang: false, corruptionStage: 5, t: 6.2 },
  dense: { crowd: 20, pressure: 4, autoBang: true, t: 12.5 },
  lightning: { lightning: 8, crowd: 8, autoBang: false, t: 0.2 },
  // Annihilation shock rings at the worst rate we script: one every half beat (about 4 a second), four places in turn.
  annihilate: { crowd: 8, autoBang: false, annihilateEvery: 0.5, t: 6.2 },
  // Not a worst case: the video crawl's scripted scene (bar 4, no Bang), for brightness comparisons.
  crawl: { autoBang: false, t: 6.2 },
}[scene] ?? { t: 6.2 };
const driver = new FakeDriver(channels, { worldW: ws.w, worldH: ws.h, crunch: 0.3, video: chipId, bpm: 124, ...sceneOpts });
driver.seek(sceneOpts.t * SR);
const startSample = sceneOpts.t * SR;

// The Fake Crash (13 stage 5) is held by the Corruption engine through SH.stagedUntil; the FakeScene has
// no engine, so the crash scene writes it: crashed from 1.0 s to 4.5 s into the capture.
if (scene === 'crash') {
  const orig = driver.scene.writeSnapshot.bind(driver.scene);
  driver.scene.writeSnapshot = (t: number, s: Float64Array) => {
    orig(t, s);
    const rel = (t - startSample) / SR;
    s[SH.stagedUntil] = rel >= 1.0 && rel < 4.5 ? startSample + 4.5 * SR : 0;
  };
}

// Working Memory stand-in: every chip's tables, the Dimension's palette, Corruption's glitch byte.
const memBuf = channels.shared ? new SharedArrayBuffer(MEM_SIZE) : new ArrayBuffer(MEM_SIZE);
const pokedBuf = channels.shared ? new SharedArrayBuffer(MEM_SIZE / 8) : new ArrayBuffer(MEM_SIZE / 8);
const mem = new Uint8Array(memBuf);
for (const install of ROM_INSTALLERS) install(mem);
const dim = Number(qs.get('dim') ?? 5);
const [tint, accent] = STYLE_PALETTES[(dim - 1 + 23) % 23];
writePalette(mem, 0, tint, accent);
if (scene === 'crash') mem[HDR.videoGlitch] = 160;
renderer.setMemory({ mem: channels.shared ? memBuf : memBuf.slice(0), poked: pokedBuf, shared: channels.shared });

// Touch storm: ten fingers, seeded, landing, wandering and lifting several times a second.
let seed = 0x23;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const fingers: Array<{ id: number; x: number; y: number; vx: number; vy: number; down: number; until: number } | null> = new Array(TOUCH_STATE_MAX).fill(null);
let nextId = 1;
const storm = scene === 'crash' || scene === 'dense';
function touches(frame: number): void {
  if (!storm) return;
  const nowMs = performance.timeOrigin + performance.now();
  for (let k = 0; k < fingers.length; k++) {
    const f = fingers[k];
    if (f && frame >= f.until) fingers[k] = null;
    else if (f) {
      f.x = Math.max(-ws.w / 2, Math.min(ws.w / 2, f.x + f.vx / 60));
      f.y = Math.max(-ws.h / 2, Math.min(ws.h / 2, f.y + f.vy / 60));
    } else if (rnd() < 0.08) {
      const x = (rnd() - 0.5) * ws.w;
      const y = (rnd() - 0.5) * ws.h;
      fingers[k] = { id: nextId++, x, y, vx: (rnd() - 0.5) * 0.8, vy: (rnd() - 0.5) * 0.8, down: nowMs, until: frame + 6 + Math.floor(rnd() * 50) };
      driver.scene.tap(driver.audible() + 0.03 * SR, x, y);
    }
  }
  const tf = channels.touchState.writeFrame();
  let n = 0;
  for (const f of fingers) {
    if (!f) continue;
    const o = TS.base + n * TS.stride;
    tf[o + TS.id] = f.id;
    tf[o + TS.x] = f.x;
    tf[o + TS.y] = f.y;
    tf[o + TS.downMs] = f.down;
    tf[o + TS.state] = 1;
    tf[o + TS.radius] = 0;
    tf[o + TS.targetId] = -1;
    n++;
  }
  tf[TS.count] = n;
  tf[TS.perfMs] = nowMs;
  tf[TS.seq] = (tf[TS.seq] || 0) + 1;
  channels.touchState.publish();
}

// Per frame: what was shown, judged by the JS reference analyser (the same definition as Safe Light, run
// on the final pixels, so it also catches anything drawn after Safe Light), and the lit-pixel share.
const analyser = new FlashAnalyser();
const grab = document.createElement('canvas');
const g2 = grab.getContext('2d', { willReadFrequently: true })!;
let frameN = 0;
let flagged = 0;
let maxFraction = 0;
let litSum = 0;
let lumSum = 0;

interface VirtualTime {
  step(ms: number): void;
}
async function frame(encode: boolean): Promise<{ png: string | null; fraction: number; lit: number; mean: number }> {
  const vt = (window as unknown as { __vt: VirtualTime }).__vt;
  touches(frameN);
  driver.pump();
  if (!channels.shared) {
    for (const name of ['snapRender', 'reportRender', 'touchState'] as const) {
      const d = channels[name].drainOutgoing();
      if (d) renderer.ingest(name, d);
    }
    const ev = channels.eventsRender.drainOutgoing();
    if (ev) renderer.ingest('eventsRender', ev);
    renderer.ingest('clock', { i32: channels.clock.i32.slice(), f64: channels.clock.f64.slice() });
  }
  vt.step(1000 / 60); // runs the renderer's frame at exactly +1/60 s
  // Read the drawing buffer in the same task, before it's presented and cleared.
  if (grab.width !== canvas.width || grab.height !== canvas.height) {
    grab.width = canvas.width;
    grab.height = canvas.height;
  }
  g2.drawImage(canvas, 0, 0);
  const img = g2.getImageData(0, 0, grab.width, grab.height);
  const fraction = analyser.pushFrame({ width: img.width, height: img.height, data: img.data }, 1 / 60);
  if (fraction > analyser.areaLimit) flagged++;
  maxFraction = Math.max(maxFraction, fraction);
  let lit = 0;
  let sum = 0;
  let n = 0;
  const d = img.data;
  for (let i = 0; i < d.length; i += 16) {
    const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    sum += l;
    if (l > 0.08) lit++;
    n++;
  }
  litSum += lit / n;
  lumSum += sum / n;
  frameN++;
  let png: string | null = null;
  if (encode) {
    const blob: Blob = await new Promise((res) => grab.toBlob((b) => res(b!), 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    png = btoa(s);
  }
  return { png, fraction, lit: lit / n, mean: sum / n };
}

function summary() {
  const s = (window as unknown as { __stats?: { skippedFrames: number; mode: string; quality: number; width: number; height: number } }).__stats;
  return {
    chip: chipKey + (qs.get('force2d') === '1' ? '-2d' : ''),
    scene,
    frames: frameN,
    flaggedFrames: flagged,
    maxFraction: +maxFraction.toFixed(4),
    meanLitShare: +(litSum / Math.max(1, frameN)).toFixed(4),
    meanLuminance: +(lumSum / Math.max(1, frameN)).toFixed(4),
    mode: s?.mode,
    quality: s?.quality,
    size: s ? `${s.width}x${s.height}` : '',
    css: `${innerWidth}x${innerHeight}`,
    dpr: devicePixelRatio,
    skippedFrames: s?.skippedFrames ?? -1,
  };
}

(window as unknown as { __peat: unknown }).__peat = { frame, summary, ready: true };
