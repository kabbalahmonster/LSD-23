/**
 * The render host core: the same code runs in the Render Worker (OffscreenCanvas) or on the main
 * thread. Owns the frame loop, reads every renderer-facing channel, drives the installed video chip
 * and ALWAYS finishes with Safe Light (rule 10). Sends nothing back to the Audible World (20 §2).
 */
import { fromInits, type ChannelInits, type Channels } from '../app/channels';
import type { MemoryInit } from '../memory/working-memory';
import { SH, RH, TS, SNAP_SIZE, EVT_SLOT } from '../core/protocol';
import { VideoChipId } from '../core/types';
import { worldSize } from '../core/units';
import { AudibleClock, perfAbsNow } from './clock';
import { SnapshotHistory } from './snapshots';
import { EventQueue, VoiceMap } from './events';
import { AdaptiveQuality, profileFor, probeStartLevel, type QualityProfile } from './quality';
import { detectCaps, FULLSCREEN_VS, Program, Target, type GlCaps } from './gl';
import { createVideoChip } from '../chips/video/registry';
import type { VideoChip, VideoFrame, ScreenInfo } from '../chips/video/types';
import { newPalette, readPalette } from '../chips/video/palette';
import { Glyph2D } from '../chips/video/glyph/canvas2d';
import { SafeLightGpu } from '../safety/safelight';
import { SL_CELLS } from '../safety/safelight-math';

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface RenderSettings {
  safeLight: boolean;
  reducedMotion: boolean;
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

/** EXT_disjoint_timer_query_webgl2 (where exposed): GPU frame time, read a few frames late. */
interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export class RenderCore {
  readonly canvas: AnyCanvas;
  private ch: Channels;
  private opts: CoreOptions;
  private settings: RenderSettings;
  private gl: WebGL2RenderingContext | null = null;
  private caps: GlCaps | null = null;
  private chip: VideoChip | null = null;
  private chipId: number;
  private safe: SafeLightGpu | null = null;
  private target: Target | null = null;
  private bootProg: Program | null = null;
  private bootVao: WebGLVertexArrayObject | null = null;
  private fallback: Glyph2D | null = null;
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
      this.fallback = new Glyph2D(ctx);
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
    this.bootVao = gl.createVertexArray();
    this.installChip(this.chipId);
    this.applySize();
  }

  private probed = false;
  private probeN = 0;
  private probePx = new Uint8Array(4);

  private installChip(id: number): void {
    const gl = this.gl;
    if (!gl || !this.caps) return;
    if (this.chip) this.chip.dispose();
    this.chipId = id;
    this.chip = createVideoChip(id);
    this.chip.init({ gl, floatTargets: this.caps.floatTargets, floatLinear: this.caps.floatLinear }, this.profile);
    this.chip.setQuality(this.profile);
    this.chip.resize(this.pxW, this.pxH);
  }

  private onLost(): void {
    this.lostCtx = true;
    this.chip?.lost();
    this.chip = null;
    this.safe = null;
    this.target = null;
    this.bootProg = null;
  }

  private onRestored(): void {
    this.lostCtx = false;
    try {
      this.initGl();
      // Sound never stopped; show a short boot screen while the picture comes back.
      this.bootStart = this.wall();
      this.bootUntil = this.bootStart + 0.9;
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

  setChip(id: number): void {
    this.installChip(id);
    this.bootStart = this.wall();
    this.bootUntil = this.bootStart + 0.6;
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
    this.rec = { left: frames, data: { inLum: [], inRed: [], outLum: [], outRed: [], dt: [] }, done };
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
    this.chip?.dispose();
    this.safe?.dispose();
    this.target?.dispose();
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
    this.chip?.setQuality(this.profile);
    this.fallback?.setQuality(this.profile);
    this.applySize();
  }

  private applySize(): void {
    const dpr = Math.min(2, this.dpr);
    const scale = this.mode === '2d' ? Math.min(1, 1.25 / dpr) : this.profile.renderScale;
    const w = Math.max(1, Math.round(this.cssW * dpr * scale));
    const h = Math.max(1, Math.round(this.cssH * dpr * scale));
    if (w !== this.pxW || h !== this.pxH || this.canvas.width !== w || this.canvas.height !== h) {
      this.pxW = w;
      this.pxH = h;
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.target?.resize(w, h);
    this.chip?.resize(w, h);
    this.safe?.resize(w, h);
    this.fallback?.resize(w, h);
  }

  private screen(): ScreenInfo {
    const ws = worldSize(this.cssW, this.cssH);
    return { pxW: this.pxW, pxH: this.pxH, worldW: ws.w, worldH: ws.h, pxPerSu: Math.min(this.pxW, this.pxH), cssPerSu: ws.pxPerSu };
  }

  /** One frame. Public for tests/lab stepping. */
  frame(): void {
    const t0 = performance.now();
    const wall = this.wall();
    const rawDt = this.lastWall < 0 ? 1 / 60 : wall - this.lastWall;
    this.lastWall = wall;
    const dt = Math.min(1 / 15, Math.max(0, rawDt));
    if (rawDt > 0) this.fps += (1 / rawDt - this.fps) * 0.08;
    const nowAbs = perfAbsNow();

    // Touch state: read first, so the glow is on THIS frame (rule 2), before audio or the Sim exist.
    const ts = this.ch.touchState.read();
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
    const hasWorld = this.history.interpolate(sample, this.interp);
    if (hasWorld && this.interp[SH.started] > 0) this.touched = true;

    // Events and Deferred Flashes whose sound has landed.
    if (this.ch.shared) this.events.drain(this.ch.eventsRender, wall);
    const fired = this.events.fire(sample, wall);
    for (let i = 0; i < fired.count; i++) {
      const type = fired.data[i * EVT_SLOT];
      if (type === 23 /* Evt.boot */) {
        this.bootStart = wall;
        this.bootUntil = wall + 0.6;
      }
    }
    if (hasWorld && this.interp[SH.video] >= 0 && this.interp[SH.video] !== this.chipId && this.gl) {
      this.setChip(this.interp[SH.video] | 0);
    }

    // Palette (decoded every frame: Corruption of the Shared Zone shows at once).
    readPalette(this.memory, this.palette);

    const f: VideoFrame = {
      sample,
      time: Number.isNaN(sample) ? NaN : sample / sr,
      sampleRate: sr,
      dt,
      wall,
      hasWorld,
      snap: this.interp,
      report,
      voices: this.voices,
      fired,
      touches: this.touchView,
      firstTouch: this.firstTouch,
      touched: this.touched,
      palette: this.palette,
      screen: this.screen(),
      crunch: hasWorld ? this.interp[SH.crunch] : 0.3,
      quality: this.profile,
      safeLight: this.settings.safeLight,
      reducedMotion: this.settings.reducedMotion,
      memory: this.memory,
    };

    if (this.mode === 'webgl2') this.drawGl(f, wall, dt);
    else if (this.mode === '2d' && this.fallback) {
      this.fallback.render(f);
      if (this.rec) {
        const mk = () => new Float32Array(SL_CELLS);
        const il = mk(), ir = mk(), ol = mk(), or = mk();
        this.fallback.debugCells(il, ir, ol, or);
        this.pushRec(il, ir, ol, or, dt);
      }
    }

    this.cpuMs = performance.now() - t0;
    // Probe frames (fast-climb window, no GPU timer): wait for the GPU on 1 frame in 8, so the climb is
    // judged on real cost, never on submit time alone.
    let synced = -1;
    const fast = wall < this.adaptive.fastUntil && this.qualityAuto && this.mode === 'webgl2';
    if (fast && this.gpuMs <= 0 && this.gl && (this.probeN++ & 7) === 0) {
      this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.probePx);
      synced = performance.now() - t0;
    }
    // The adaptive metric: GPU time where measurable; else a missed frame shows as a long interval.
    const metric = this.gpuMs > 0 ? Math.max(this.cpuMs, this.gpuMs) : synced >= 0 ? synced : rawDt * 1000 > 18 ? rawDt * 1000 : this.cpuMs;
    this.metricAvg += (metric - this.metricAvg) * 0.05;
    // In the fast window without a timer, only synchronised probe frames count.
    const counts = !fast || this.gpuMs > 0 || synced >= 0;
    if (rawDt < 0.5 && counts) {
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

  private drawGl(f: VideoFrame, wall: number, dt: number): void {
    const gl = this.gl!;
    if (this.lostCtx || gl.isContextLost() || !this.chip || !this.target || !this.safe) return;
    this.pollTimers();
    let q: WebGLQuery | null = null;
    if (this.timer) {
      q = this.queryFree.pop() ?? gl.createQuery();
      if (q) gl.beginQuery(this.timer.TIME_ELAPSED_EXT, q);
    }
    if (wall < this.bootUntil && this.bootProg) {
      this.target.bind();
      gl.bindVertexArray(this.bootVao);
      const a = this.palette.accent;
      this.bootProg
        .use()
        .f1('uT', (wall - this.bootStart) / Math.max(0.1, this.bootUntil - this.bootStart))
        .f2('uRes', this.target.width, this.target.height)
        .f3('uAccent', a[0], a[1], a[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      this.chip.render(f, { fbo: this.target.fbo, texture: this.target.tex, width: this.target.width, height: this.target.height });
    }
    // Safety sits after the socket. Always.
    this.safe.run(this.target.tex, dt, this.pxW, this.pxH);
    if (q && this.timer) {
      gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      this.queries.push(q);
    }
    if (this.rec) {
      const mk = () => new Float32Array(SL_CELLS);
      const il = mk(), ir = mk(), ol = mk(), or = mk();
      this.safe.debugCells(this.target.tex, 'in', il, ir);
      this.safe.debugCells(this.target.tex, 'out', ol, or);
      this.pushRec(il, ir, ol, or, dt);
    }
  }

  private pushRec(il: Float32Array, ir: Float32Array, ol: Float32Array, or: Float32Array, dt: number): void {
    if (!this.rec) return;
    const r = this.rec.data;
    r.inLum.push(il);
    r.inRed.push(ir);
    r.outLum.push(ol);
    r.outRed.push(or);
    r.dt.push(dt);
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
    if (this.queries.length > 6) {
      // Results never arrive on some drivers: give up on GPU timing.
      this.timer = null;
      this.gpuMs = 0;
    }
  }
}
