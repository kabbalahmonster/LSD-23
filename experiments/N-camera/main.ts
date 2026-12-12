/**
 * Lab N0 (26-navigable-space.md, checkpoint N0): pan and zoom over the REAL World in a 3 × 3 field. THROWAWAY.
 *
 * Real modules: SimCore + Governor (in ./sim-worker.ts, a trimmed copy of the app's worker), the audio engine,
 * RenderCore with Nebula / Glyph and Safe Light, attachInput (the real recogniser). Lab-side hacks, all here:
 *  - the renderer runs on the main thread and is patched per frame: the snapshot, fired events and touches are
 *    moved into the camera's view, and its screen info says how much world is visible (zoom), so chips draw the
 *    view; Safe Light still runs last inside the renderer, on exactly the image you see.
 *  - attachInput gets a CameraIntentWriter: every Intent's screen-su payload becomes world su through the camera
 *    before it leaves the main thread; its hit test reads a snapshot moved into screen su.
 *  - navigation listeners sit in front of attachInput on the canvas and swallow what they use.
 *
 * URL params: chip=nebula|glyph  scene=corners|seam|home|empty  fall=<screen-widths to −18 dB, default 2>
 *             cam=x,y,zoom (start there)  map=1 (start in Map mode)  q=auto|0..4  ui=0  rm=1
 */
import { createChannels, toInits } from '../../src/app/channels';
import '../../src/app/chips';
import { RenderCore } from '../../src/render/core';
import { createAudioEngine, type AudioEngine } from '../../src/audio/host';
import { attachInput } from '../../src/input/pointer';
import { IntentWriter } from '../../src/input/intents';
import { hitTestSnapshot, type Hit } from '../../src/input/hittest';
import type { SpscRing, SharedBlock } from '../../src/core/channels';
import type { MemoryInit } from '../../src/memory/working-memory';
import type { ScreenInfo } from '../../src/chips/video/types';
import {
  EVT_SLOT,
  Intent,
  OF,
  OBJ_STRIDE,
  REPORT_MAX_VOICES,
  REPORT_VOICES_BASE,
  REPORT_VOICE_STRIDE,
  RH,
  SH,
  SNAP_HEADER,
  SNAP_MAX_OBJECTS,
  SNAP_SIZE,
  TOUCH_STATE_SIZE,
  TS,
  VF,
} from '../../src/core/protocol';
import { Edges, Kind, Law, VideoChipId } from '../../src/core/types';
import { Camera, cameraPan, distanceGain, glintAt, outsideDistance, ZOOM_MAX, ZOOM_MIN } from './camera';
import { intentToWorld, transformEvents, transformSnap } from './transform';
import { drawAfterChip, GlintLayer } from './glint-layer';

const qs = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('void');
// Never shown: it's laid into each chip's picture, before Safe Light (glint-layer.ts).
const glints = document.createElement('canvas');
const readout = $('readout');
const mapBtn = $<HTMLButtonElement>('map');
const homeBtn = $<HTMLButtonElement>('home');
const chipName = qs.get('chip') === 'glyph' ? 'glyph' : 'nebula';
const chipId = chipName === 'glyph' ? VideoChipId.Glyph : VideoChipId.Nebula;
const scene = qs.get('scene') ?? 'corners';
const fall = Number(qs.get('fall') ?? 2) || 2;
$<HTMLSelectElement>('chip').value = chipName;
$<HTMLSelectElement>('scene').value = scene;
for (const id of ['chip', 'scene']) {
  $<HTMLSelectElement>(id).onchange = (e) => {
    qs.set(id, (e.target as HTMLSelectElement).value);
    location.search = qs.toString();
  };
}
if (qs.get('ui') === '0') $('panel').style.display = 'none';

const channels = createChannels();
if (!channels.shared) {
  $('nosab').style.display = 'grid';
  throw new Error('Lab N0 needs cross-origin isolation');
}
const inits = toInits(channels);
const W = () => Math.max(1, innerWidth);
const H = () => Math.max(1, innerHeight);
const cam = new Camera(W(), H(), 3);
if (qs.has('cam')) {
  const [x, y, z] = qs.get('cam')!.split(',').map(Number);
  cam.x = x || 0;
  cam.y = y || 0;
  cam.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z || 1));
}
(window as unknown as { __cam: Camera }).__cam = cam;

// ───────────────────────── Renderer: the real one, on the main thread, looking through the camera ─────────────────────────

const dpr = Math.min(2, devicePixelRatio || 1);
const qParam = qs.get('q') ?? 'auto';
const core = new RenderCore(canvas, inits, {
  cssW: W(),
  cssH: H(),
  dpr,
  settings: { safeLight: true, reducedMotion: qs.get('rm') === '1' },
  quality: qParam === 'auto' ? 'auto' : Number(qParam),
  chip: chipId,
});
// Safe Light runs regardless; its debug readback (a GPU stall) is only switched on with ?sl=1.
if (qs.get('sl') === '1') core.enableSafeLightDebug(true);
(window as unknown as { __core: RenderCore }).__core = core;
type Patchable = {
  screen(): ScreenInfo;
  history: { interpolate(sample: number, out: Float64Array): boolean };
  events: { fire(now: number, wall: number): { data: Float64Array; count: number } };
  ch: { touchState: { read(): Float64Array } };
  chips: Map<number, { chip: object }>;
  chipId: number;
};
const pc = core as unknown as Patchable;
/**
 * Two ways to put the camera into a chip:
 *  - Nebula (and any chip that draws su → px from the screen info): the screen info says how much world is
 *    visible, so everything zooms, rings included. Positions are only moved (scale 1).
 *  - Glyph: its cells are a fixed 1/23 su at short/23 px whatever the screen info says, so it gets positions and
 *    radii scaled into screen su instead (scale = zoom) and its cells keep their size (the pixel-chip rule, at
 *    scale 1 always). Time-based Glyph effects don't zoom.
 */
const glyphMode = () => pc.chipId === VideoChipId.Glyph;
const frameScale = () => (glyphMode() ? cam.zoom : 1);
{
  const screen = pc.screen.bind(core);
  pc.screen = () => {
    const s = screen();
    if (glyphMode()) return s;
    s.worldW = cam.visW;
    s.worldH = cam.visH;
    s.pxPerSu *= cam.zoom;
    s.cssPerSu *= cam.zoom;
    // Nebula keeps its own world size from its pixel size (its fluid grids stay screen-sized): tell it too.
    for (const e of pc.chips.values()) {
      const c = e.chip as { worldW?: number; worldH?: number };
      if (typeof c.worldW === 'number') {
        c.worldW = cam.visW;
        c.worldH = cam.visH;
      }
    }
    return s;
  };
  const interp = pc.history.interpolate.bind(pc.history);
  pc.history.interpolate = (sample, out) => {
    const ok = interp(sample, out);
    if (ok) transformSnap(out, out, cam, frameScale());
    return ok;
  };
  const fire = pc.events.fire.bind(pc.events);
  pc.events.fire = (now, wall) => {
    const f = fire(now, wall);
    transformEvents(f.data, f.count, EVT_SLOT, cam, frameScale());
    return f;
  };
  // Fingers arrive in screen su; the frame speaks view su (screen su ÷ zoom).
  const tsRead = pc.ch.touchState.read.bind(pc.ch.touchState);
  const tsBuf = new Float64Array(TOUCH_STATE_SIZE);
  pc.ch.touchState.read = () => {
    const src = tsRead();
    tsBuf.set(src.subarray(0, TOUCH_STATE_SIZE));
    const n = glyphMode() ? 0 : Math.min(10, tsBuf[TS.count] | 0);
    for (let k = 0; k < n; k++) {
      const o = TS.base + k * TS.stride;
      tsBuf[o + TS.x] /= cam.zoom;
      tsBuf[o + TS.y] /= cam.zoom;
      tsBuf[o + TS.radius] /= cam.zoom;
    }
    return tsBuf;
  };
}
core.start();

// ───────────────────────── Sim + audio ─────────────────────────

type ACCtor = typeof AudioContext;
const AC = (globalThis as { AudioContext?: ACCtor }).AudioContext;
let context: AudioContext | null = null;
try {
  context = AC ? new AC({ latencyHint: 'interactive' }) : null;
} catch {
  context = null;
}
let engine: AudioEngine | null = null;
let wantAudio = false;
const sim = new Worker(new URL('./sim-worker.ts', import.meta.url), { type: 'module', name: 'lsd-n0-sim' });
sim.postMessage({ type: 'init', channels: inits, sampleRate: context?.sampleRate ?? 48000, settings: { w: cam.fieldW, h: cam.fieldH, seed: 23, videoChip: chipId } });
sim.onmessage = async (e: MessageEvent) => {
  const m = e.data as { type: string; init?: MemoryInit; message?: string };
  if (m.type === 'memory' && m.init) {
    inits.memory = m.init;
    core.setMemory(m.init);
    if (!context) return;
    engine = await createAudioEngine(channels, m.init, { context, phoneMode: matchMedia('(pointer: coarse)').matches });
    if (wantAudio) void engine.resume();
  } else if (m.type === 'error') console.error('[n0 sim]', m.message);
};
const startAudio = () => {
  wantAudio = true;
  if (engine && engine.context.state !== 'running') void engine.resume().catch(() => undefined);
};
let lastCamMsg = '';
function sendCamera(): void {
  const msg = { type: 'camera', x: cam.x, y: cam.y, zoom: cam.zoom, visW: cam.visW, visH: cam.visH, screenW: cam.screenW, screenH: cam.screenH, fieldW: cam.fieldW, fieldH: cam.fieldH, fall };
  const key = `${msg.x.toFixed(4)},${msg.y.toFixed(4)},${msg.zoom.toFixed(4)},${msg.fieldW}`;
  if (key === lastCamMsg) return;
  lastCamMsg = key;
  sim.postMessage(msg);
}

// ───────────────────────── Input: the real recogniser, through the camera ─────────────────────────

/** Every Intent leaves in world su (rule 2: converted here, on the main thread, before it goes). */
class CameraIntentWriter extends IntentWriter {
  private f = [0, 0, 0, 0, 0, 0];
  constructor(intents: SpscRing, touch: SpscRing | null, clock: SharedBlock | null) {
    super(intents, touch, clock);
  }
  override write(code: number, handle: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): boolean {
    const p = this.f;
    p[0] = a;
    p[1] = b;
    p[2] = c;
    p[3] = d;
    p[4] = e;
    p[5] = f;
    intentToWorld(code, p, cam);
    return super.write(code, handle, p[0], p[1], p[2], p[3], p[4], p[5]);
  }
  /** Scenes speak world su already. */
  writeWorld(code: number, handle: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): boolean {
    return super.write(code, handle, a, b, c, d, e, f);
  }
}
const writer = new CameraIntentWriter(channels.intents, channels.touch, channels.clock);

// The recogniser's hit test reads the snapshot in screen su (moved and scaled through the camera).
const rawSnap = channels.snapMain.read.bind(channels.snapMain);
const hitSnap = new Float64Array(SNAP_SIZE);
channels.snapMain.read = () => {
  const s = rawSnap();
  transformSnap(s, hitSnap, cam, cam.zoom);
  return hitSnap;
};
const hit = { id: -1, marker: -1 } as unknown as Hit;
const overObject = (px: number, py: number) => {
  const s = channels.snapMain.read();
  return s[SH.seq] > 0 && hitTestSnapshot(s, px, py, W(), H(), hit);
};

// ── Navigation: in front of attachInput, so it sees (and swallows) its gestures first ──
let mapMode = qs.get('map') === '1';
const setMap = (on: boolean) => {
  mapMode = on;
  mapBtn.setAttribute('aria-pressed', String(on));
};
setMap(mapMode);
mapBtn.onclick = () => setMap(!mapMode);
homeBtn.onclick = () => cam.goHome();

interface NavPtr {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
  samples: Array<[number, number, number]>;
}
const nav = new Map<number, NavPtr>();
let pinch: { d: number; mx: number; my: number } | null = null;
let lastTap = { t: -1e9, x: 0, y: 0 };
let accidental = 0; // matter-making Intents sent while Map mode was lit (should stay 0)

const midDist = () => {
  const p = [...nav.values()];
  return { mx: (p[0].x + p[1].x) / 2, my: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
};
const swallow = (e: Event) => {
  e.preventDefault();
  e.stopImmediatePropagation();
};
canvas.addEventListener(
  'pointerdown',
  (e) => {
    startAudio();
    const desktopPan = e.pointerType === 'mouse' && (e.button === 1 || e.button === 2) && !overObject(e.clientX, e.clientY);
    if (!mapMode && !desktopPan) return;
    swallow(e);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
    nav.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, samples: [[e.timeStamp, e.clientX, e.clientY]] });
    cam.vx = cam.vy = 0;
    cam.dragging = true;
    if (nav.size === 2) {
      pinch = midDist();
      cam.zooming = true;
    }
  },
  { passive: false },
);
canvas.addEventListener(
  'pointermove',
  (e) => {
    const p = nav.get(e.pointerId);
    if (!p) return;
    swallow(e);
    if (nav.size >= 2 && pinch) {
      p.x = e.clientX;
      p.y = e.clientY;
      const m = midDist();
      cam.panByPx(m.mx - pinch.mx, m.my - pinch.my);
      if (pinch.d > 10 && m.d > 10) cam.zoomAt(m.mx, m.my, m.d / pinch.d);
      pinch = m;
      return;
    }
    cam.panByPx(e.clientX - p.x, e.clientY - p.y);
    p.x = e.clientX;
    p.y = e.clientY;
    p.samples.push([e.timeStamp, e.clientX, e.clientY]);
    while (p.samples.length > 2 && e.timeStamp - p.samples[0][0] > 90) p.samples.shift();
  },
  { passive: false },
);
const navUp = (e: PointerEvent) => {
  const p = nav.get(e.pointerId);
  if (!p) return;
  swallow(e);
  nav.delete(e.pointerId);
  if (nav.size === 1) {
    // Pinch → one finger: carry on panning from where that finger is, no jump.
    pinch = null;
    cam.zooming = false;
    for (const q of nav.values()) q.samples = [[e.timeStamp, q.x, q.y]];
    return;
  }
  if (nav.size > 0) return;
  pinch = null;
  cam.zooming = false;
  cam.dragging = false;
  const s0 = p.samples[0];
  const dt = (e.timeStamp - s0[0]) / 1000;
  if (dt > 0.01 && e.timeStamp - p.samples[p.samples.length - 1][0] < 60) cam.fling((e.clientX - s0[1]) / dt, (e.clientY - s0[2]) / dt);
  // Double-tap (Map mode): Home.
  const moved = Math.hypot(e.clientX - p.x0, e.clientY - p.y0);
  if (mapMode && moved < 12 && e.timeStamp - p.t0 < 300) {
    if (e.timeStamp - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      cam.goHome();
      lastTap.t = -1e9;
    } else lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
  }
};
canvas.addEventListener('pointerup', navUp, { passive: false });
canvas.addEventListener('pointercancel', navUp, { passive: false });
canvas.addEventListener(
  'wheel',
  (e) => {
    // The wheel on an object keeps its meaning; on empty space (or in Map mode) it zooms.
    if (!mapMode && overObject(e.clientX, e.clientY)) return;
    swallow(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    cam.zooming = true;
    cam.zoomAt(e.clientX, e.clientY, Math.exp(-dy * 0.0015));
    clearTimeout(wheelEnd);
    wheelEnd = setTimeout(() => (cam.zooming = false), 180);
  },
  { passive: false },
);
let wheelEnd: ReturnType<typeof setTimeout> | undefined;
window.addEventListener(
  'keydown',
  (e: KeyboardEvent) => {
    if (e.code === 'KeyM' && !e.repeat) {
      setMap(!mapMode);
      e.stopImmediatePropagation();
    } else if (e.code === 'Home') {
      cam.goHome();
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  },
  true,
);

const MATTER = new Set<number>([Intent.createPulse, Intent.createSparks, Intent.beginMass, Intent.beginStream, Intent.createPulsar, Intent.createString, Intent.beginVoid]);
const input = attachInput(canvas, channels, {
  writer,
  haptics: false,
  firstTouch: () => startAudio(),
  activation: () => startAudio(),
});
{
  // Count matter made while Map mode is lit (the lab must show this stays at zero).
  const w = writer.write.bind(writer);
  writer.write = (code, h, a, b, c, d, e, f) => {
    if (mapMode && MATTER.has(code)) accidental++;
    return w(code, h, a, b, c, d, e, f);
  };
}

// ───────────────────────── Scenes (world su) and the lab's laws ─────────────────────────

function cluster(cx: number, cy: number, pulsars: number, masses: number): void {
  for (let i = 0; i < pulsars; i++) writer.writeWorld(Intent.createPulsar, writer.nextHandle(), cx + i * 0.22, cy + i * 0.08, -1);
  for (let i = 0; i < masses; i++) {
    const a = (i / masses) * Math.PI * 2 + 0.4;
    const x = cx + Math.cos(a) * 0.3;
    const y = cy + Math.sin(a) * 0.24;
    const h = writer.nextHandle();
    writer.writeWorld(Intent.beginMass, h, x, y, 0.045);
    writer.writeWorld(Intent.releaseMass, h, x, y, 0.045, 0, 0, 0);
  }
}
let scenePlaced = false;
function placeScene(): void {
  if (scenePlaced) return;
  scenePlaced = true;
  const sw = cam.screenW;
  const sh = cam.screenH;
  writer.writeWorld(Intent.setLaw, 0, Law.Edges, Edges.Wrap);
  if (chipId !== VideoChipId.Nebula) writer.writeWorld(Intent.installChip, 0, 2, chipId);
  if (scene === 'corners' || scene === 'home') {
    cluster(-sw, sh, 2, 3); // top-left tile
    cluster(sw, -sh, 2, 3); // bottom-right tile
  }
  if (scene === 'home') cluster(0, 0, 1, 2);
  if (scene === 'seam') {
    // A cluster straddling the right/left seam: the torus, seen from both sides.
    cluster(cam.fieldW / 2 - 0.12, 0.15, 2, 3);
    cluster(0, -sh, 1, 2);
  }
}
// Queued now; the Sim takes them on its first step (time starts with the audio, on the first touch).
placeScene();

// ───────────────────────── Glints, readout, camera to the Sim ─────────────────────────

const gctx = glints.getContext('2d')!;
// The glints go into the chip's own picture, so Safe Light (which runs last, on the target) judges them too.
let glintLayer: GlintLayer | null = null;
let glintsDrawn = false;
function wrapChips(): void {
  const gl = (core as unknown as { gl: WebGL2RenderingContext | null }).gl;
  if (!gl) return;
  const layer = (glintLayer ??= new GlintLayer(gl, glints));
  for (const e of pc.chips.values()) {
    drawAfterChip(e.chip as { render(f: unknown, t: { fbo: WebGLFramebuffer | null; width: number; height: number }): void }, (t) => {
      if (glintsDrawn) layer.drawOver(t);
    });
  }
}
const glintLevel = new Map<number, number>();
const objPos = new Map<number, { x: number; y: number; kind: number }>();
const tmp = { x: 0, y: 0 };
let audibleOff = 0;
let lastT = performance.now();
let lastReadout = 0;
let edgesFixedAt = 0;

function resizeGlints(): void {
  glints.width = Math.round(W() * dpr);
  glints.height = Math.round(H() * dpr);
}
resizeGlints();

function drawGlints(dt: number): void {
  const s = rawSnap();
  objPos.clear();
  const n = s[SH.seq] > 0 ? Math.min(SNAP_MAX_OBJECTS, s[SH.objectCount] | 0) : 0;
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    objPos.set(s[o + OF.id], { x: s[o + OF.x], y: s[o + OF.y], kind: s[o + OF.kind] });
  }
  // Loudness per object from the Chip Report (the real voices, after the distance gain).
  const rep = channels.reportMain.read();
  const seen = new Set<number>();
  if (rep[RH.sampleRate] > 0) {
    const vn = Math.min(REPORT_MAX_VOICES, rep[RH.voiceCount] | 0);
    for (let v = 0; v < vn; v++) {
      const o = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
      const id = rep[o + VF.id];
      const amp = Math.max(0, rep[o + VF.amp]);
      if (!objPos.has(id)) continue;
      seen.add(id);
      // Slew-limited (fast-ish up, slow down): a glint grows and shrinks, it never flashes.
      const prev = glintLevel.get(id) ?? 0;
      const k = amp > prev ? 1 - Math.exp(-dt / 0.12) : 1 - Math.exp(-dt / 0.5);
      glintLevel.set(id, prev + (amp - prev) * k);
    }
  }
  for (const [id, lvl] of glintLevel) {
    if (!seen.has(id)) {
      const next = lvl * Math.exp(-dt / 0.5);
      if (next < 0.002 || !objPos.has(id)) glintLevel.delete(id);
      else glintLevel.set(id, next);
    }
  }
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gctx.clearRect(0, 0, W(), H());
  audibleOff = 0;
  for (const [id, lvl] of glintLevel) {
    const p = objPos.get(id)!;
    if (p.kind === Kind.Pulse) continue; // a wavefront isn't a place
    cam.worldToPx(p.x, p.y, tmp);
    const g = glintAt(tmp.x, tmp.y, W(), H(), 14);
    if (!g || lvl < 0.004) continue;
    audibleOff++;
    // Size by loudness (colour-independent: white with a dark outline, shape and size carry it).
    const size = 5 + Math.min(1, Math.sqrt(lvl / 0.25)) * 11;
    gctx.save();
    gctx.translate(g.x, g.y);
    gctx.rotate(g.angle);
    gctx.beginPath();
    gctx.moveTo(size * 0.7, 0);
    gctx.lineTo(-size * 0.5, size * 0.6);
    gctx.lineTo(-size * 0.5, -size * 0.6);
    gctx.closePath();
    gctx.fillStyle = 'rgba(245, 240, 230, 0.85)';
    gctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    gctx.lineWidth = 2;
    gctx.stroke();
    gctx.fill();
    gctx.restore();
  }
  glintsDrawn = audibleOff > 0;
}

function frame(): void {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  cam.update(dt);
  sendCamera();
  wrapChips();
  drawGlints(dt);
  // The lab's field is a torus: if a Dimension load put the Edges law back, put Wrap back.
  const s = rawSnap();
  if (s[SH.seq] > 0 && s[SH.started] > 0 && (s[SH.edges] | 0) !== Edges.Wrap && now - edgesFixedAt > 1000) {
    edgesFixedAt = now;
    writer.writeWorld(Intent.setLaw, 0, Law.Edges, Edges.Wrap);
  }
  if (now - lastReadout > 150) {
    lastReadout = now;
    const st = core.stats();
    // What the nearest cluster sounds like from here (scene corners: the top-left one).
    const v = cam.worldToView(-cam.screenW, cam.screenH, { x: 0, y: 0 });
    const g = distanceGain(outsideDistance(v.x, v.y, cam.visW, cam.visH), cam.screenW, fall);
    const pan = cameraPan(v.x, cam.visW, cam.screenW, cam.screenH, cam.zoom);
    readout.textContent =
      `cam x ${cam.x.toFixed(2)}  y ${cam.y.toFixed(2)}  zoom ${cam.zoom.toFixed(2)}×\n` +
      `field ${cam.fieldW.toFixed(2)} × ${cam.fieldH.toFixed(2)} su  wrap  ${mapMode ? 'MAP' : 'play'}\n` +
      `top-left cluster: ${g > 0 ? (20 * Math.log10(g)).toFixed(1) + ' dB' : 'silent'}  pan ${pan.toFixed(2)}\n` +
      `off-screen glints ${glintLayer ? audibleOff : 'off (no WebGL2)'}  matter in Map mode ${accidental}\n` +
      `${engine ? engine.context.state : 'audio …'}  fps ${st.fps.toFixed(0)}  q ${st.quality}${qs.get('sl') === '1' ? `  safe ${(st.safeLightFraction * 100).toFixed(0)}%` : ''}`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

addEventListener('resize', () => {
  cam.setScreen(W(), H(), 3);
  core.resize(W(), H(), dpr);
  resizeGlints();
  input.resize();
  sim.postMessage({ type: 'field', w: cam.fieldW, h: cam.fieldH });
});
