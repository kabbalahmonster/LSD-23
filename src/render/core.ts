/**
 * The render host core: the same code runs in the Render Worker (OffscreenCanvas) or on the main
 * thread. Owns the frame loop, reads every renderer-facing channel, drives the installed video chip
 * and ALWAYS finishes with Safe Light (rule 10). Sends nothing back to the Audible World (20 §2).
 */
import { fromInits, type ChannelInits, type Channels } from '../app/channels';
import type { MemoryInit } from '../memory/working-memory';
import { SH, RH, TS, SNAP_SIZE, EVT_SLOT, EF, Evt } from '../core/protocol';
import { VideoChipId } from '../core/types';
import { worldSize } from '../core/units';
import { AudibleClock, perfAbsNow } from './clock';
import { SnapshotHistory } from './snapshots';
import { EventQueue, VoiceMap } from './events';
import { AdaptiveQuality, profileFor, probeStartLevel, effectiveScale, type QualityProfile } from './quality';
import { detectCaps, FULLSCREEN_VS, Program, Target, type GlCaps } from './gl';
import { createVideoChip, hasVideoChip } from '../chips/video/registry';
import type { VideoChip, VideoFrame, ScreenInfo } from '../chips/video/types';
import { newPalette, readPalette } from '../chips/video/palette';
import { Fallback2D } from './safelight-2d';
import { SafeLightGpu } from '../safety/safelight';
import { SL_CELLS } from '../safety/safelight-math';
import { ChipPlan, WEAK_LEVEL } from './chip-plan';
import { DejaVuRing } from './dejavu';
import { FakeCrashLayer, CRASH_CELLS_SHORT } from './fake-crash';
import { COMPOSE_FS } from './compose';
import { GpuPacer } from './pacer';
import { HostCamera } from './camera-host';
import { GlintTracker, GlintGl, drawGlints2d } from './glints';

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface RenderSettings {
  safeLight: boolean;
  reducedMotion: boolean;
  /** The High contrast setting (off-screen glints get opaque, with a thicker outline). Optional: absent = off. */
  highContrast?: boolean;
}

export interface CoreOptions {
  cssW: number;
  cssH: number;
  dpr: number;
  settings: RenderSettings;
  /** 'auto' = probe then adapt; a number = fixed level (lab). */
  quality?: number | 'auto';
  chip?: number;
  /** Force the Canvas 2D path (tests, lab). */
  force2d?: boolean;
  /** Called with stats about twice a second. */
  onStats?: (s: RenderStats) => void;
}

export interface FlashRecording {
  inLum: Float32Array[];
  inRed: Float32Array[];
  outLum: Float32Array[];
  outRed: Float32Array[];
  dt: number[];
  /** Safe Light's own reading per frame: [fraction of cells, engagement]. Recording only (it stalls). */
  gpu: [number, number][];
}

export interface RenderStats {
  mode: 'webgl2' | '2d' | 'none';
  fps: number;
  /** The adaptive metric (2 s average, ms). */
  frameMs: number;
  cpuMs: number;
  gpuMs: number;
  quality: number;
  qualityAuto: boolean;
  width: number;
  height: number;
  injectors: number;
  sharing: number;
  pendingEvents: number;
  safeLightFraction: number;
  safeLightEngage: number;
  renderer: string;
  contextLost: boolean;
  /** GPU back-pressure: fence latency (ms) and ticks skipped so far. */
  fenceMs: number;
  skippedFrames: number;
  /** Fraction of native (DPR ≤ 2) resolution actually rendered (the level's scale, floored by MIN_CSS_DENSITY). */
  renderScale: number;
  /** The canvas's CSS size (compare with width × height: canvas px per CSS px). */
  cssW: number;
  cssH: number;
}

const BOOT_FS = `#version 300 es
precision highp float;
uniform float uT;
uniform vec2 uRes;
uniform vec3 uAccent;
in vec2 vUv;
out vec4 o;
void main() {
  // A short boot screen: a scan line sweeps down, 23 pips light up one by one.
  vec2 p = gl_FragCoord.xy / uRes;
  float t = clamp(uT, 0.0, 1.0);
  float scan = exp(-pow((p.y - (1.0 - t)) * uRes.y / 3.0, 2.0)) * 0.35;
  float s = min(uRes.x, uRes.y);
  vec2 c = (gl_FragCoord.xy - uRes * 0.5) / s;
  float pip = 0.0;
  for (int i = 0; i < 23; i++) {
    float x = (float(i) - 11.0) * 0.018;
    float on = step(float(i) / 23.0, t * 1.15);
    vec2 d = c - vec2(x, 0.0);
    pip += on * exp(-dot(d, d) / 0.000012);
  }
  vec3 col = uAccent * (pip * 0.9 + scan);
  o = vec4(col, 1.0);
}`;

/** The ghost of the last bar has no fingers on it. */
const NO_TOUCHES = { count: 0, data: new Float64Array(TS.base + 8), nowMs: 0 };
const NO_FIRST = { active: false, x: 0, y: 0, age: 0 };

/** EXT_disjoint_timer_query_webgl2 (where exposed): GPU frame time, read a few frames late. */
interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/** A frame interval over this (ms) counts as a missed frame for adaptive quality (1.5 ticks at 60 Hz). */
export const MISSED_FRAME_MS = 25;

export class RenderCore {
  readonly canvas: AnyCanvas;
  private ch: Channels;
  private opts: CoreOptions;
  private settings: RenderSettings;
  private gl: WebGL2RenderingContext | null = null;
  private caps: GlCaps | null = null;
  private chip: VideoChip | null = null;
  private chipId: number;
  /** Every chip instance alive (the installed one, the Threshold partner, recently used ones). */
  private chips = new Map<number, { chip: VideoChip; used: number }>();
  private chipB: VideoChip | null = null;
  private plan: ChipPlan;
  private mixT = 0;
  /** Déjà vu: the last bar, replayed through a second instance of the installed chip. */
  private dejaVu = new DejaVuRing();
  /** Corruption stage 5: the Fake Crash picture, over the chip and under Safe Light. */
  private crash = new FakeCrashLayer();
  private ghost: VideoChip | null = null;
  private ghostId = -1;
  private ghostUsed = 0;
  private ghostSnap = new Float64Array(SNAP_SIZE);
  private lastDejaVu = -1;
  private tA: Target | null = null;
  private tB: Target | null = null;
  private tG: Target | null = null;
  private composeProg: Program | null = null;
  private bootChip: VideoChip | null = null;
  private safe: SafeLightGpu | null = null;
  private target: Target | null = null;
  private bootProg: Program | null = null;
  private bootVao: WebGLVertexArrayObject | null = null;
  private fallback: Fallback2D | null = null;
  private mode: RenderStats['mode'] = 'none';
  private lostCtx = false;
  private bootUntil = 0;
  private bootStart = 0;

  private clock: AudibleClock;
  private history = new SnapshotHistory();
  private interp = new Float64Array(SNAP_SIZE);
  private events = new EventQueue();
  private voices = new VoiceMap();
  private palette = newPalette();
  private memory: Uint8Array | null = null;
  private adaptive: AdaptiveQuality;
  private qualityAuto: boolean;
  private profile: QualityProfile;

  private cssW: number;
  private cssH: number;
  private dpr: number;
  private pxW = 1;
  private pxH = 1;
  private t0 = performance.now();
  private lastWall = -1;
  private running = false;
  private rafId = 0;
  private touched = false;
  private firstTouch = { active: false, x: 0, y: 0, age: 0, start: 0 };
  private touchView: { count: number; data: Float64Array<ArrayBufferLike>; nowMs: number } = { count: 0, data: new Float64Array(0), nowMs: 0 };
  private fps = 60;
  private cpuMs = 0;
  private gpuMs = 0;
  private metricAvg = 0;
  private lastStats = 0;
  private timer: TimerExt | null = null;
  private queries: WebGLQuery[] = [];
  private queryFree: WebGLQuery[] = [];
  private slDebug: [number, number] = [0, 0];
  private slDebugEnabled = false;
  private hasReport = false;
  /** Back-pressure: frames are skipped while the GPU is behind. */
  private pacer = new GpuPacer();
  /** The camera (26, N1): moves the world into the view while the field is open; an identity while it's closed. */
  private cam = new HostCamera();
  /** Off-screen glints (26 "Picture"): drawn into the chip's picture, before Safe Light. */
  private glints = new GlintTracker();
  private glintGl: GlintGl | null = null;
  private skipped = 0;
  private skippedTotal = 0;
  private prevLong = false;

  constructor(canvas: AnyCanvas, inits: ChannelInits, opts: CoreOptions) {
    this.canvas = canvas;
    this.ch = fromInits(inits);
    this.opts = opts;
    this.settings = { ...opts.settings };
    this.clock = new AudibleClock(this.ch.clock);
    this.cssW = opts.cssW;
    this.cssH = opts.cssH;
    this.dpr = opts.dpr;
    this.chipId = opts.chip ?? VideoChipId.Nebula;
    this.plan = new ChipPlan(this.chipId);
    this.qualityAuto = opts.quality === undefined || opts.quality === 'auto';
    this.adaptive = new AdaptiveQuality(typeof opts.quality === 'number' ? opts.quality : 0);
    this.adaptive.locked = !this.qualityAuto;
    this.profile = profileFor(this.adaptive.level);
    if (inits.memory) this.setMemory(inits.memory);
    this.initGraphics();
  }

  // ───────────────────────── setup ─────────────────────────

  private initGraphics(): void {
    const c = this.canvas as HTMLCanvasElement;
    if (!this.opts.force2d) {
      const gl = c.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null;
      if (gl) {
        this.gl = gl;
        (c as unknown as EventTarget).addEventListener('webglcontextlost', (e: Event) => {
          e.preventDefault();
          this.onLost();
        });
        (c as unknown as EventTarget).addEventListener('webglcontextrestored', () => this.onRestored());
        try {
          this.initGl();
          this.mode = 'webgl2';
          return;
        } catch (err) {
          console.error('[render] WebGL2 init failed, using Canvas 2D', err);
          this.gl = null;
        }
      }
    }
    // No WebGL2 (20 §3): the Canvas 2D version of Glyph, with the same Safe Light logic in JavaScript.
    const ctx = c.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null;
    if (ctx) {
      this.fallback = new Fallback2D(ctx);
      this.fallback.chip.px.crash = this.crash;
      // Glints go into the chip's picture, before the fallback's Safe Light.
      this.fallback.overlay = (c, ww) => drawGlints2d(c, this.glints, ww / this.cssW, this.settings.highContrast === true);
      this.fallback.setQuality(this.profile);
      this.fallback.setSettings(this.settings);
      this.mode = '2d';
    }
    this.applySize();
  }

  private initGl(): void {
    const gl = this.gl!;
    this.caps = detectCaps(gl);
    if (this.qualityAuto && !this.probed) {
      this.probed = true;
      const px = this.cssW * this.cssH * Math.min(2, this.dpr) ** 2;
      const level = probeStartLevel({
        renderer: this.caps.renderer,
        vendor: this.caps.vendor,
        cores: (globalThis.navigator as Navigator | undefined)?.hardwareConcurrency,
        memoryGB: (globalThis.navigator as unknown as { deviceMemory?: number } | undefined)?.deviceMemory,
        pixels: px,
        floatTargets: this.caps.floatTargets,
      });
      this.adaptive.set(level, this.wall());
      this.adaptive.startFastClimb(this.wall());
      this.profile = profileFor(level);
    }
    this.timer = (this.caps.timerQuery as TimerExt | null) ?? null;
    this.queries = [];
    this.queryFree = [];
    this.target = new Target(gl, 4, 4, 'rgba8', true, 'linear');
    this.safe = new SafeLightGpu(gl, this.caps.floatTargets);
    this.safe.setSettings({ enabled: this.settings.safeLight, reducedMotion: this.settings.reducedMotion });
    this.bootProg = new Program(gl, FULLSCREEN_VS, BOOT_FS, 'boot');
    this.composeProg = new Program(gl, FULLSCREEN_VS, COMPOSE_FS, 'compose');
    this.crash.initGl(gl);
    this.glintGl = new GlintGl(gl);
    this.bootVao = gl.createVertexArray();
    this.chips.clear();
    this.chip = null;
    this.chipB = null;
    this.ghost = null;
    this.ghostId = -1;
    this.tA = this.tB = this.tG = null;
    this.installChip(this.chipId);
    this.applySize();
  }

  private probed = false;
  private probeN = 0;
  private frameN = 0;
  private probePx = new Uint8Array(4);

  /** The cached instance of chip `id`, created (and initialised) on first use. */
  private chipFor(id: number): VideoChip | null {
    const gl = this.gl;
    if (!gl || !this.caps) return null;
    let e = this.chips.get(id);
    if (!e) {
      const chip = createVideoChip(id);
      chip.init({ gl, floatTargets: this.caps.floatTargets, floatLinear: this.caps.floatLinear }, this.profile);
      chip.setQuality(this.profile);
      chip.resize(this.pxW, this.pxH);
      e = { chip, used: this.wall() };
      this.chips.set(id, e);
    }
    e.used = this.wall();
    return e.chip;
  }

  private installChip(id: number): void {
    this.chipId = id;
    this.chip = this.chipFor(id);
    this.plan.out.primary = id;
  }

  /** Free chips nobody has drawn for a while (the installed one and the Threshold partner stay). */
  private evictChips(wall: number): void {
    for (const [id, e] of this.chips) {
      if (e.chip === this.chip || e.chip === this.chipB || wall - e.used < 20) continue;
      e.chip.dispose();
      this.chips.delete(id);
    }
    if (this.ghost && wall - this.ghostUsed > 30) {
      this.ghost.dispose();
      this.ghost = null;
      this.ghostId = -1;
    }
  }

  /** Start a boot screen in the installed chip's style. */
  private boot(wall: number, seconds?: number): void {
    // One swap can arrive as a snapshot change and as events a frame apart: don't restart the screen.
    if (this.bootChip === this.chip && wall - this.bootStart < 0.35 && wall < this.bootUntil) return;
    this.bootChip = this.chip;
    this.bootStart = wall;
    this.bootUntil = wall + (seconds ?? this.chip?.bootSeconds ?? 0.6);
  }

  private onLost(): void {
    this.lostCtx = true;
    this.pacer.lost();
    for (const e of this.chips.values()) e.chip.lost();
    this.ghost?.lost();
    this.chips.clear();
    this.chip = null;
    this.chipB = null;
    this.ghost = null;
    this.ghostId = -1;
    this.tA = this.tB = this.tG = null;
    this.composeProg = null;
    this.crash.lost();
    this.glintGl?.lost();
    this.glintGl = null;
    this.safe = null;
    this.target = null;
    this.bootProg = null;
  }

  private onRestored(): void {
    this.lostCtx = false;
    try {
      this.initGl();
      // Sound never stopped; show a short boot screen while the picture comes back.
      this.boot(this.wall(), 0.9);
    } catch (err) {
      console.error('[render] restore failed', err);
    }
  }

  // ───────────────────────── API ─────────────────────────

  setMemory(init: MemoryInit): void {
    this.memory = new Uint8Array(init.mem);
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.dpr = dpr > 0 ? dpr : 1;
    this.applySize();
  }

  setSettings(s: Partial<RenderSettings>): void {
    this.settings = { ...this.settings, ...s };
    this.safe?.setSettings({ enabled: this.settings.safeLight, reducedMotion: this.settings.reducedMotion });
    this.fallback?.setSettings(this.settings);
  }

  /** Fixed level (lab) or 'auto'. */
  setQuality(level: number | 'auto'): void {
    this.qualityAuto = level === 'auto';
    this.adaptive.locked = !this.qualityAuto;
    if (typeof level === 'number') this.adaptive.set(level, this.wall());
    this.applyProfile();
  }

  /** Install a video chip now, with its boot screen (lab, or a swap the Governor landed). */
  setChip(id: number): void {
    if (!this.gl) return;
    this.installChip(id);
    this.boot(this.wall());
  }

  /** postMessage fallback transport: feed a channel's new data. */
  ingest(name: keyof ChannelInits, data: Float64Array | { i32: Int32Array; f64: Float64Array }): void {
    const c = this.ch as unknown as Record<string, { ingest?: (d: Float64Array) => void }>;
    if (name === 'clock') {
      const d = data as { i32: Int32Array; f64: Float64Array };
      this.ch.clock.i32.set(d.i32.subarray(0, this.ch.clock.i32.length));
      this.ch.clock.f64.set(d.f64.subarray(0, this.ch.clock.f64.length));
      return;
    }
    if (name === 'eventsRender') {
      const d = data as Float64Array;
      for (let o = 0; o + EVT_SLOT <= d.length; o += EVT_SLOT) this.events.push(d.subarray(o, o + EVT_SLOT), this.wall());
      return;
    }
    c[name]?.ingest?.(data as Float64Array);
  }

  /**
   * Lab / tests: record the 32 × 18 analysis of the chip image and of the protected output for the
   * next `frames` frames (stalls the GPU; diagnostic only). Replay them through the JS analyser.
   */
  record(frames: number, done: (r: FlashRecording) => void): void {
    this.rec = { left: frames, data: { inLum: [], inRed: [], outLum: [], outRed: [], dt: [], gpu: [] }, done };
  }
  private rec: { left: number; data: FlashRecording; done: (r: FlashRecording) => void } | null = null;

  /** Lab / tests: read Safe Light's reduction every ~250 ms (a small stall; never in the product). */
  enableSafeLightDebug(on: boolean): void {
    this.slDebugEnabled = on;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    const g = globalThis as unknown as { cancelAnimationFrame?: (id: number) => void };
    if (g.cancelAnimationFrame) g.cancelAnimationFrame(this.rafId);
    else clearTimeout(this.rafId);
  }

  dispose(): void {
    this.stop();
    for (const e of this.chips.values()) e.chip.dispose();
    this.chips.clear();
    this.ghost?.dispose();
    this.safe?.dispose();
    this.target?.dispose();
    this.tA?.dispose();
    this.tB?.dispose();
    this.tG?.dispose();
  }

  stats(): RenderStats {
    const cs = this.chip?.stats() ?? this.fallback?.stats() ?? { unitsUsed: 0, sharing: 0 };
    return {
      mode: this.mode,
      fps: this.fps,
      frameMs: this.metricAvg,
      cpuMs: this.cpuMs,
      gpuMs: this.gpuMs,
      quality: this.adaptive.level,
      qualityAuto: this.qualityAuto,
      width: this.pxW,
      height: this.pxH,
      injectors: cs.unitsUsed,
      sharing: cs.sharing,
      pendingEvents: this.events.size,
      safeLightFraction: this.slDebug[0],
      safeLightEngage: this.slDebug[1],
      renderer: this.caps?.renderer ?? (this.mode === '2d' ? 'canvas2d' : ''),
      contextLost: this.lostCtx,
      fenceMs: this.pacer.fenceMs,
      skippedFrames: this.skippedTotal,
      renderScale: this.mode === '2d' ? Math.min(1, 1.25 / Math.min(2, this.dpr)) : effectiveScale(this.profile.renderScale, this.dpr),
      cssW: this.cssW,
      cssH: this.cssH,
    };
  }

  // ───────────────────────── frame loop ─────────────────────────

  private schedule(): void {
    if (!this.running) return;
    const g = globalThis as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number };
    if (typeof g.requestAnimationFrame === 'function') this.rafId = g.requestAnimationFrame(() => this.tick());
    else this.rafId = setTimeout(() => this.tick(), 16) as unknown as number;
  }

  private tick(): void {
    try {
      this.frame();
    } catch (err) {
      console.error('[render] frame failed', err);
    }
    this.schedule();
  }

  private wall(): number {
    return (performance.now() - this.t0) / 1000;
  }

  private applyProfile(): void {
    this.profile = profileFor(this.adaptive.level);
    for (const e of this.chips.values()) e.chip.setQuality(this.profile);
    this.ghost?.setQuality(this.ghostProfile());
    this.fallback?.setQuality(this.profile);
    this.applySize();
  }

  private applySize(): void {
    const dpr = Math.min(2, this.dpr);
    const scale = this.mode === '2d' ? Math.min(1, 1.25 / dpr) : effectiveScale(this.profile.renderScale, dpr);
    const w = Math.max(1, Math.round(this.cssW * dpr * scale));
    const h = Math.max(1, Math.round(this.cssH * dpr * scale));
    if (w !== this.pxW || h !== this.pxH || this.canvas.width !== w || this.canvas.height !== h) {
      this.pxW = w;
      this.pxH = h;
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.target?.resize(w, h);
    this.tA?.resize(w, h);
    this.tB?.resize(w, h);
    this.tG?.resize(w, h);
    for (const e of this.chips.values()) e.chip.resize(w, h);
    this.ghost?.resize(w, h);
    this.safe?.resize(w, h);
    this.fallback?.resize(w, h);
  }

  private screen(): ScreenInfo {
    const ws = worldSize(this.cssW, this.cssH);
    return { pxW: this.pxW, pxH: this.pxH, worldW: ws.w, worldH: ws.h, pxPerSu: Math.min(this.pxW, this.pxH), cssPerSu: ws.pxPerSu };
  }

  /** One frame. Public for tests/lab stepping. */
  frame(): void {
    let t0 = performance.now();
    const wall = this.wall();
    // The GPU is behind: draw nothing this tick, so its queue can't grow and starve input (rule 2).
    if (this.gl && !this.lostCtx && !this.rec && this.pacer.behind(this.gl, wall)) {
      this.skipFrame(wall);
      return;
    }
    // Probe frames (fast-climb window, no GPU timer): 1 frame in 8 is timed on the GPU. Drain the queue
    // first, so the probe times this frame alone, not this frame plus the ones still in flight (on a
    // phone that latency is two or three frames, and read as cost it stepped quality down).
    const fast = wall < this.adaptive.fastUntil && this.qualityAuto && this.mode === 'webgl2';
    const probe = fast && this.gpuMs <= 0 && this.gl !== null && !this.lostCtx && (this.probeN++ & 7) === 0;
    if (probe) {
      this.gl!.readPixels(0, 0, 1, 1, this.gl!.RGBA, this.gl!.UNSIGNED_BYTE, this.probePx);
      t0 = performance.now();
    }
    const rawDt = this.lastWall < 0 ? 1 / 60 : wall - this.lastWall;
    this.lastWall = wall;
    const dt = Math.min(1 / 15, Math.max(0, rawDt));
    if (rawDt > 0) this.fps += (1 / rawDt - this.fps) * 0.08;
    const nowAbs = perfAbsNow();

    // The camera (Main → Render), before anything is moved into its view.
    const cam = this.cam;
    cam.read(this.ch.camRender.read());

    // Touch state: read first, so the glow is on THIS frame (rule 2), before audio or the Sim exist.
    // Fingers arrive in screen su; the chips get them in view su (the same array while the field is closed).
    const ts = cam.touches(this.ch.touchState.read());
    const count = Math.max(0, Math.min(10, ts[TS.count] | 0));
    this.touchView.count = count;
    this.touchView.data = ts;
    this.touchView.nowMs = nowAbs;
    if (count > 0 && !this.touched) {
      this.touched = true;
      this.firstTouch.active = true;
      this.firstTouch.x = ts[TS.base + TS.x];
      this.firstTouch.y = ts[TS.base + TS.y];
      this.firstTouch.start = wall;
    }
    if (this.firstTouch.active) {
      this.firstTouch.age = wall - this.firstTouch.start;
      if (this.firstTouch.age > 3.5) this.firstTouch.active = false;
    }

    // Audible time (rule 3).
    const sample = this.clock.now(nowAbs);
    const sr = this.clock.valid ? this.clock.sampleRate : 48000;

    // Chip Report.
    const rep = this.ch.reportRender.read();
    if (!this.hasReport && rep[RH.sampleRate] > 0) this.hasReport = true;
    const report = this.hasReport ? rep : null;
    this.voices.update(report);

    // Snapshots → the world at the audible time.
    const snap = this.ch.snapRender.read();
    if (this.ch.snapRender.fresh || this.history.length === 0) this.history.push(snap);
    // Interpolated in world su (the short way round the seam when the field is open), then viewed once below.
    const hasWorld = this.history.interpolate(sample, this.interp, cam.wrapW, cam.wrapH);
    if (hasWorld && this.interp[SH.started] > 0) this.touched = true;

    // Events and Deferred Flashes whose sound has landed.
    if (this.ch.shared) this.events.drain(this.ch.eventsRender, wall);
    const fired = this.events.fire(sample, wall);
    let bootNow = false;
    for (let i = 0; i < fired.count; i++) {
      const o = i * EVT_SLOT;
      const type = fired.data[o + EF.type];
      if (type === Evt.boot) bootNow = true;
      else if (type === Evt.chipSwapped && (fired.data[o + EF.a] | 0) === 2) bootNow = true;
      else if (type === Evt.dejaVu) this.startDejaVu(fired.data[o + EF.time], fired.data[o + EF.a]);
    }
    if (hasWorld && this.interp[SH.dejaVuTime] > 0) this.startDejaVu(this.interp[SH.dejaVuTime], 0);
    if (this.gl) {
      // Which chip(s): the installed one, or a Threshold pair (dissolve, or a bar-line cut when weak).
      const weak = this.profile.level >= WEAK_LEVEL;
      const installed = hasWorld && this.interp[SH.video] >= 0 ? this.interp[SH.video] | 0 : this.chipId;
      const p = this.plan.update(this.interp, hasWorld, this.memory, installed, weak, hasVideoChip);
      if (p.primary !== this.chipId) {
        this.installChip(p.primary);
        // A chip swap boots; a Threshold crossing is a cut (the image is already on its way over).
        if (!p.thresholdCut) bootNow = true;
      }
      this.chipB = p.secondary >= 0 ? this.chipFor(p.secondary) : null;
      this.mixT = p.mix;
      if (bootNow) this.boot(wall);
      // Déjà vu can happen from Corruption stage 2: have the ghost chip ready before it's needed.
      if (hasWorld && this.interp[SH.corruptionStage] >= 2) this.ensureGhost(wall);
      if ((++this.frameN & 63) === 0) this.evictChips(wall);
    }
    if (hasWorld) {
      this.dejaVu.record(this.interp, sample);
      this.dejaVu.recordEvents(fired.data, fired.count);
    }
    // Déjà vu keeps the world in world su (it's replayed through the camera as it is then); the chips get the view.
    cam.events(fired.data, fired.count);
    // Off-screen glints: audible matter outside the view (world su, the Chip Report's voices). Nothing while closed.
    this.glints.update(this.interp, hasWorld, report, this.voices, cam.cam, this.cssW, this.cssH, dt, {
      reducedMotion: this.settings.reducedMotion,
      highContrast: this.settings.highContrast === true,
    });

    // The Fake Crash punches its holes on the glass: view su × zoom (Glyph 2D calls it with the same frame).
    this.crash.holeScale = cam.open ? cam.cam.zoom : 1;

    // Palette (decoded every frame: Corruption of the Shared Zone shows at once).
    readPalette(this.memory, this.palette);

    const f: VideoFrame = {
      sample,
      time: Number.isNaN(sample) ? NaN : sample / sr,
      sampleRate: sr,
      dt,
      wall,
      hasWorld,
      snap: cam.snapshot(this.interp),
      report,
      voices: this.voices,
      fired,
      touches: this.touchView,
      firstTouch: this.firstTouch,
      touched: this.touched,
      palette: this.palette,
      screen: cam.screen(this.screen()),
      crunch: hasWorld ? this.interp[SH.crunch] : 0.3,
      quality: this.profile,
      safeLight: this.settings.safeLight,
      reducedMotion: this.settings.reducedMotion,
      memory: this.memory,
    };

    if (this.mode === 'webgl2') this.drawGl(f, wall, dt);
    else if (this.mode === '2d' && this.fallback) {
      const gs = this.dejaVu.strength(f.sample);
      if (gs > 0.002 && this.dejaVu.ghostAt(f.sample, this.ghostSnap)) this.fallback.setGhost(this.ghostFrame(f), gs);
      else this.fallback.setGhost(null, 0);
      this.fallback.light.debug = this.rec !== null;
      this.fallback.render(f, dt);
      if (this.rec) {
        const mk = () => new Float32Array(SL_CELLS);
        const il = mk(), ir = mk(), ol = mk(), or = mk();
        this.fallback.debugCells(il, ir, ol, or);
        this.pushRec(il, ir, ol, or, dt);
      }
    }

    if (this.gl && !this.lostCtx) this.pacer.mark(this.gl, wall);
    this.cpuMs = performance.now() - t0;
    // Probe frames (fast-climb window, no GPU timer): wait for the GPU on 1 frame in 8, so the climb is
    // judged on real cost, never on submit time alone.
    let synced = -1;
    if (probe && this.gl) {
      this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.probePx);
      synced = performance.now() - t0;
    }
    // The adaptive metric: GPU time where measurable; else a missed frame shows as a long interval. Only
    // a real miss (MISSED_FRAME_MS, 1.5 ticks at 60 Hz) counts as one: rAF start times jitter by a few ms.
    let metric = this.gpuMs > 0 ? Math.max(this.cpuMs, this.gpuMs) : synced >= 0 ? synced : rawDt * 1000 > MISSED_FRAME_MS ? rawDt * 1000 : this.cpuMs;
    // Frames were skipped waiting for the GPU: the real cost is the whole interval.
    const paced = this.skipped > 0;
    if (paced) metric = Math.max(metric, rawDt * 1000);
    this.skipped = 0;
    this.metricAvg += (metric - this.metricAvg) * 0.05;
    // In the fast window without a timer, only synchronised probe frames count.
    const counts = !fast || this.gpuMs > 0 || synced >= 0 || paced;
    // One long gap with no skipped ticks is the tab coming back; long frames in a row are a slow GPU.
    const isLong = rawDt >= 0.5;
    const realFrame = !isLong || paced || this.prevLong;
    this.prevLong = isLong;
    if (realFrame && counts) {
      const before = this.adaptive.level;
      this.adaptive.sample(metric, wall);
      if (this.adaptive.level !== before) this.applyProfile();
    }
    if (wall - this.lastStats > 0.5) {
      this.lastStats = wall;
      if (this.slDebugEnabled && this.safe) this.slDebug = this.safe.debugRead();
      if (this.slDebugEnabled && this.fallback) this.slDebug = this.fallback.safeLightState();
      this.opts.onStats?.(this.stats());
    }
  }

  /** A tick with nothing drawn: keep taking in what the producers send, and keep the stats going. */
  private skipFrame(wall: number): void {
    this.skipped++;
    this.skippedTotal++;
    const snap = this.ch.snapRender.read();
    if (this.ch.snapRender.fresh) this.history.push(snap);
    if (this.ch.shared) this.events.drain(this.ch.eventsRender, wall);
    if (wall - this.lastStats > 0.5) {
      this.lastStats = wall;
      this.opts.onStats?.(this.stats());
    }
  }

  private startDejaVu(start: number, len: number): void {
    if (!(start > 0) || Math.abs(start - this.lastDejaVu) < 1) return;
    this.lastDejaVu = start;
    this.dejaVu.trigger(start, len > 0 ? len : DejaVuRing.barSamples(this.interp));
  }

  /** This frame as the ghost sees it: the world one bar ago, no fingers on it. */
  private ghostFrame(f: VideoFrame): VideoFrame {
    const gt = this.ghostSnap[SH.time];
    // The ghost was recorded in world su: it's seen through the camera as it is now.
    this.cam.events(this.dejaVu.fired.data, this.dejaVu.fired.count);
    const snap = this.cam.snapshot(this.ghostSnap, this.cam.ghostView);
    return { ...f, sample: gt, time: gt / (f.sampleRate || 48000), snap, fired: this.dejaVu.fired, touches: NO_TOUCHES, firstTouch: NO_FIRST };
  }

  /** The ghost runs on the cheapest settings of its chip: it is only ever seen half-transparent. */
  private ghostProfile(): QualityProfile {
    return profileFor(Math.max(this.profile.level, 3));
  }

  private ensureGhost(wall: number): VideoChip | null {
    const gl = this.gl;
    if (!gl || !this.caps) return null;
    if (!this.ghost || this.ghostId !== this.chipId) {
      this.ghost?.dispose();
      const g = createVideoChip(this.chipId);
      const q = this.ghostProfile();
      g.init({ gl, floatTargets: this.caps.floatTargets, floatLinear: this.caps.floatLinear }, q);
      g.setQuality(q);
      g.resize(this.pxW, this.pxH);
      this.ghost = g;
      this.ghostId = this.chipId;
    }
    this.ghostUsed = wall;
    return this.ghost;
  }

  private ensureTarget(t: Target | null): Target {
    if (t) {
      t.resize(this.pxW, this.pxH);
      return t;
    }
    return new Target(this.gl!, this.pxW, this.pxH, 'rgba8', true, 'linear');
  }

  private drawGl(f: VideoFrame, wall: number, dt: number): void {
    const gl = this.gl!;
    if (this.lostCtx || gl.isContextLost() || !this.chip || !this.target || !this.safe) return;
    this.pollTimers();
    let q: WebGLQuery | null = null;
    if (this.timer) {
      q = this.queryFree.pop() ?? gl.createQuery();
      if (q) gl.beginQuery(this.timer.TIME_ELAPSED_EXT, q);
    }
    const target = this.target;
    const asTarget = (t: Target) => ({ fbo: t.fbo, texture: t.tex, width: t.width, height: t.height });
    if (wall < this.bootUntil) {
      const u = (wall - this.bootStart) / Math.max(0.1, this.bootUntil - this.bootStart);
      const bc = this.bootChip === this.chip ? this.chip : null;
      if (bc && bc.renderBoot) bc.renderBoot(f, asTarget(target), u);
      else if (this.bootProg) {
        target.bind();
        gl.bindVertexArray(this.bootVao);
        const a = this.palette.accent;
        this.bootProg.use().f1('uT', u).f2('uRes', target.width, target.height).f3('uAccent', a[0], a[1], a[2]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    } else {
      // Déjà vu: the bar before, through a second instance of the chip, ghosted over the live picture.
      const gs = this.dejaVu.strength(f.sample);
      let ghostOn = false;
      if (gs > 0.002) {
        const g = this.ensureGhost(wall);
        if (g && this.dejaVu.ghostAt(f.sample, this.ghostSnap)) {
          this.tG = this.ensureTarget(this.tG);
          g.render(this.ghostFrame(f), asTarget(this.tG));
          ghostOn = true;
        }
      }
      const dissolve = this.chipB !== null && this.chipB !== this.chip;
      if (!dissolve && !ghostOn) {
        // The common case: one chip straight into Safe Light's input, no extra pass.
        this.chip.render(f, asTarget(target));
      } else {
        this.tA = this.ensureTarget(this.tA);
        this.chip.render(f, asTarget(this.tA));
        if (dissolve) {
          this.tB = this.ensureTarget(this.tB);
          this.chipB!.render(f, asTarget(this.tB));
        }
        this.compose(target, dissolve, ghostOn ? gs : 0);
      }
      // Off-screen glints, into the chip's picture (26 "Picture"): every chip gets them, and Safe Light judges them.
      if (this.glints.count > 0 && this.glintGl) this.glintGl.draw(this.glints, asTarget(target), this.cssW, this.cssH, this.settings.highContrast === true);
    }
    // Fake Crash (13, stage 5): garbage tiles over everything the chip drew, holes where fingers are. Before Safe Light.
    const short = Math.max(1, Math.min(target.width, target.height));
    const cols = Math.ceil((CRASH_CELLS_SHORT * target.width) / short) + 1;
    const rows = Math.ceil((CRASH_CELLS_SHORT * target.height) / short) + 1;
    if (this.crash.update(f.snap, f.hasWorld, f.sample, f.sampleRate, f.reducedMotion, cols, rows, f.memory, f.palette, f.touches)) {
      target.bind();
      gl.bindVertexArray(this.bootVao);
      this.crash.drawGl(target.width, target.height);
    }
    // Safety sits after the socket. Always.
    this.safe.run(target.tex, dt, this.pxW, this.pxH);
    if (q && this.timer) {
      gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      this.queries.push(q);
    }
    if (this.rec) {
      const mk = () => new Float32Array(SL_CELLS);
      const il = mk(), ir = mk(), ol = mk(), or = mk();
      this.safe.debugCells(target.tex, 'in', il, ir);
      this.safe.debugCells(target.tex, 'out', ol, or);
      this.pushRec(il, ir, ol, or, dt);
    }
  }

  private compose(target: Target, dissolve: boolean, ghost: number): void {
    const gl = this.gl!;
    const p = this.composeProg;
    if (!p) return;
    target.bind();
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.bootVao);
    const short = Math.min(target.width, target.height);
    const a = this.palette.accent;
    p.use()
      .tex('uA', 0, this.tA!.tex)
      .tex('uB', 1, dissolve ? this.tB!.tex : this.tA!.tex)
      .tex('uG', 2, ghost > 0 ? this.tG!.tex : this.tA!.tex)
      .f2('uRes', target.width, target.height)
      .f1('uMixOn', dissolve ? 1 : 0)
      .f1('uT', this.mixT)
      .f1('uBlock', Math.max(2, Math.round(short / 180)))
      .f1('uGhost', ghost * 0.55)
      .f3('uGhostTint', 0.55 + a[0] * 0.45, 0.55 + a[1] * 0.45, 0.55 + a[2] * 0.45)
      .f2('uGhostOff', 0.0035 * (short / target.width), -0.0025 * (short / target.height));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private pushRec(il: Float32Array, ir: Float32Array, ol: Float32Array, or: Float32Array, dt: number): void {
    if (!this.rec) return;
    const r = this.rec.data;
    r.inLum.push(il);
    r.inRed.push(ir);
    r.outLum.push(ol);
    r.outRed.push(or);
    r.dt.push(dt);
    r.gpu.push(this.gl && this.safe ? this.safe.debugRead() : [-1, -1]);
    if (--this.rec.left <= 0) {
      const done = this.rec.done;
      this.rec = null;
      done(r);
    }
  }

  private pollTimers(): void {
    const gl = this.gl!;
    const t = this.timer;
    if (!t) return;
    const disjoint = gl.getParameter(t.GPU_DISJOINT_EXT);
    while (this.queries.length > 0) {
      const q = this.queries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      this.queries.shift();
      this.queryFree.push(q);
      if (!disjoint && ns > 0) this.gpuMs += (ns / 1e6 - this.gpuMs) * 0.2;
    }
    if (this.queries.length > 12) {
      // Results never arrive on some drivers: give up on GPU timing.
      this.timer = null;
      this.gpuMs = 0;
    }
  }
}
