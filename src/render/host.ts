/**
 * The renderer, as the lead wires it (src/app). One call:
 *
 *   const r = createRenderer(canvas, toInits(channels), { onStats });
 *   r.resize(innerWidth, innerHeight, devicePixelRatio);
 *   r.setMemory(memoryInit);           // when the Sim posts Working Memory (renders before that)
 *   r.setSettings({ safeLight: true, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
 *
 * Uses an OffscreenCanvas Render Worker when the browser allows `transferControlToOffscreen`,
 * else runs the same RenderCore on the main thread. Without WebGL2 it falls back to Canvas 2D.
 * In the postMessage transport (no cross-origin isolation), the producer side calls `ingest()` with
 * the data its `drainOutgoing()` returns (snapRender, reportRender, touchState, eventsRender, clock).
 */
import type { ChannelInits } from '../app/channels';
import type { MemoryInit } from '../memory/working-memory';
import { RenderCore, type RenderSettings, type RenderStats, type FlashRecording } from './core';
import type { ToWorker, FromWorker } from './messages';

export type { RenderSettings, RenderStats, FlashRecording } from './core';

export interface RendererOptions {
  /** 'auto' (default): worker if possible. false: always main thread. */
  worker?: boolean | 'auto';
  /** Initial CSS size and DPR (defaults: the canvas's client size, window.devicePixelRatio). */
  cssW?: number;
  cssH?: number;
  dpr?: number;
  /** Defaults: Safe Light on; reduced motion from the OS preference. */
  settings?: Partial<RenderSettings>;
  /** 'auto' (default) = probe and adapt (20 §5); a number fixes the level (lab). */
  quality?: number | 'auto';
  /** Video chip id (VideoChipId). Default Nebula. */
  chip?: number;
  /** Force the Canvas 2D path. */
  force2d?: boolean;
  onStats?: (s: RenderStats) => void;
  onError?: (message: string) => void;
}

export interface Renderer {
  readonly mode: 'worker' | 'main';
  setMemory(init: MemoryInit): void;
  resize(cssW: number, cssH: number, dpr: number): void;
  setSettings(s: Partial<RenderSettings>): void;
  /** Latest stats (fps, frame ms, quality level…). */
  stats(): RenderStats;
  setQuality(level: number | 'auto'): void;
  setChip(id: number): void;
  /** postMessage transport only. */
  ingest(channel: keyof ChannelInits, data: Float64Array | { i32: Int32Array; f64: Float64Array }): void;
  /** Lab/tests: report Safe Light's flashing fraction and engagement in stats. */
  debugSafeLight(on: boolean): void;
  /** Lab/tests: record Safe Light's 32 × 18 analysis of input and output for `frames` frames. */
  record(frames: number): Promise<FlashRecording>;
  dispose(): void;
}

const EMPTY: RenderStats = {
  mode: 'none',
  fps: 0,
  frameMs: 0,
  cpuMs: 0,
  gpuMs: 0,
  quality: 0,
  qualityAuto: true,
  width: 0,
  height: 0,
  injectors: 0,
  sharing: 0,
  pendingEvents: 0,
  safeLightFraction: 0,
  safeLightEngage: 0,
  renderer: '',
  contextLost: false,
  fenceMs: 0,
  skippedFrames: 0,
  renderScale: 1,
  cssW: 0,
  cssH: 0,
};

function defaultReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function createRenderer(canvas: HTMLCanvasElement, channels: ChannelInits, opts: RendererOptions = {}): Renderer {
  const cssW = opts.cssW ?? (canvas.clientWidth || 1);
  const cssH = opts.cssH ?? (canvas.clientHeight || 1);
  const dpr = opts.dpr ?? (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  const settings: RenderSettings = { safeLight: true, reducedMotion: defaultReducedMotion(), ...opts.settings };
  const quality = opts.quality ?? 'auto';
  const canWorker =
    opts.worker !== false && typeof Worker !== 'undefined' && typeof (canvas as { transferControlToOffscreen?: unknown }).transferControlToOffscreen === 'function';

  if (canWorker) {
    let last: RenderStats = EMPTY;
    let recWait: ((r: FlashRecording) => void) | null = null;
    const worker = new Worker(new URL('./render-worker.ts', import.meta.url), { type: 'module', name: 'lsd23-render' });
    const send = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'stats' || m.type === 'ready') {
        last = m.stats;
        opts.onStats?.(m.stats);
      } else if (m.type === 'record') {
        recWait?.(m.data);
        recWait = null;
      } else if (m.type === 'error') {
        console.error('[render-worker]', m.message);
        opts.onError?.(m.message);
      }
    };
    worker.onerror = (e) => {
      console.error('[render-worker]', e.message);
      opts.onError?.(e.message);
    };
    const off = canvas.transferControlToOffscreen();
    send({ type: 'init', canvas: off, inits: channels, cssW, cssH, dpr, settings, quality, chip: opts.chip, force2d: opts.force2d }, [off]);
    return {
      mode: 'worker',
      setMemory: (init) => send({ type: 'memory', init }),
      resize: (w, h, d) => send({ type: 'resize', cssW: w, cssH: h, dpr: d }),
      setSettings: (s) => send({ type: 'settings', settings: s }),
      stats: () => last,
      setQuality: (level) => send({ type: 'quality', level }),
      setChip: (id) => send({ type: 'chip', id }),
      ingest: (channel, data) => send({ type: 'ingest', channel, data }),
      debugSafeLight: (on) => send({ type: 'debug', safeLight: on }),
      record: (frames) =>
        new Promise<FlashRecording>((res) => {
          recWait = res;
          send({ type: 'record', frames });
        }),
      dispose: () => {
        send({ type: 'dispose' });
        setTimeout(() => worker.terminate(), 200);
      },
    };
  }

  const core = new RenderCore(canvas, channels, { cssW, cssH, dpr, settings, quality, chip: opts.chip, force2d: opts.force2d, onStats: opts.onStats });
  core.start();
  return {
    mode: 'main',
    setMemory: (init) => core.setMemory(init),
    resize: (w, h, d) => core.resize(w, h, d),
    setSettings: (s) => core.setSettings(s),
    stats: () => core.stats(),
    setQuality: (level) => core.setQuality(level),
    setChip: (id) => core.setChip(id),
    ingest: (channel, data) => core.ingest(channel, data),
    debugSafeLight: (on) => core.enableSafeLightDebug(on),
    record: (frames) => new Promise<FlashRecording>((res) => core.record(frames, res)),
    dispose: () => core.dispose(),
  };
}
