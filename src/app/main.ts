/**
 * Startup, lifecycle and wiring (20-system-spec.md §3, §4). Lead-owned.
 *
 *  1. Black void + breathing point immediately (renderer, before anything else loads).
 *  2. Sim Worker builds Working Memory; AudioContext + worklet load in the background (suspended).
 *  3. First touch: resume audio, fullscreen + wake lock on touch devices; the Sim starts bar 1.
 *  4. Autosave every 23 s and when hidden; resume on the next downbeat when shown again.
 */
import { createChannels, toInits, type ChannelInits } from './channels';
import { createRenderer, type Renderer } from '../render/host';
import { createAudioEngine, AudioFault, type AudioEngine } from '../audio/host';
import { attachInput } from '../input/pointer';
import { mountUI, type UIHandle } from '../ui/bridge';
import { loadSettings, saveSettings, effectiveReducedMotion } from '../ui/settings';
import type { MemoryInit } from '../memory/working-memory';
import { CK, SH, Intent } from '../core/protocol';
import { Macro } from '../core/types';
import { validateCartridge, decodeShareFragment, catalogueNumber, CartridgeError, type Cartridge, type CartridgeObject } from '../storage/cartridge';
import { saveCartridge, loadCartridge, stashAutosaveForRollback, AUTOSAVE_KEY } from '../storage/db';

const AUTOSAVE_MS = 23_000;

async function boot(): Promise<void> {
  const canvas = document.getElementById('void') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui') as HTMLElement;
  const settings = loadSettings();
  const channels = createChannels();
  const inits: ChannelInits = toInits(channels);
  const fallback = !channels.shared;

  // ── 1. The void, immediately ──
  const cssSize = () => ({ w: Math.max(1, canvas.clientWidth || innerWidth), h: Math.max(1, canvas.clientHeight || innerHeight) });
  let size = cssSize();
  let ui: UIHandle | null = null;
  const renderer: Renderer = createRenderer(canvas, inits, {
    cssW: size.w,
    cssH: size.h,
    settings: { safeLight: settings.safeLight, reducedMotion: effectiveReducedMotion(settings) },
    onError: () => ui?.showFault('video'),
  });

  // ── 2. Cartridge to open: shared link beats autosave (which is kept for rollback) ──
  let cart: Cartridge | null = null;
  let cartError = false;
  if (location.hash.startsWith('#c=')) {
    try {
      cart = await decodeShareFragment(location.hash);
      await stashAutosaveForRollback();
    } catch (e) {
      cartError = e instanceof CartridgeError || true;
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (!cart && !cartError) cart = await loadCartridge(AUTOSAVE_KEY);
  const firstVisit = !settings.visited && !cart;

  // ── 3. Audio context early (suspended) so the Sim knows the real sample rate ──
  type ACCtor = typeof AudioContext;
  const AC = (globalThis as { AudioContext?: ACCtor }).AudioContext ?? (globalThis as { webkitAudioContext?: ACCtor }).webkitAudioContext;
  let context: AudioContext | null = null;
  try {
    context = AC ? new AC({ latencyHint: 'interactive' }) : null;
  } catch {
    context = null;
  }

  // ── 4. Sim Worker ──
  const sim = new Worker(new URL('../world/sim-worker.ts', import.meta.url), { type: 'module', name: 'lsd-sim' });
  let engine: AudioEngine | null = null;
  let wantAudio = false;
  let memoryInit: MemoryInit | null = null;

  const restore = cart ? { matter: cart.matter as CartridgeObject[], shape: cart.shape } : null;
  sim.postMessage({
    type: 'init',
    channels: inits,
    sampleRate: context?.sampleRate ?? 48000,
    settings: { firstVisit, seed: cart?.seed ?? 23, cssW: size.w, cssH: size.h, reducedMotion: effectiveReducedMotion(settings), restore },
  });

  const pendingSaves: Array<(m: { matter: CartridgeObject[]; shape: number }) => void> = [];

  sim.onmessage = async (e: MessageEvent) => {
    const m = e.data as { type: string; [k: string]: unknown };
    switch (m.type) {
      case 'memory': {
        memoryInit = m.init as MemoryInit;
        inits.memory = memoryInit;
        renderer.setMemory(memoryInit);
        if (!context) {
          ui?.showFault('audio');
          return;
        }
        try {
          engine = await createAudioEngine(channels, memoryInit, { context, volume: settings.volume, phoneMode: settings.speakerVoicing });
          if (fallback) wireFallbackAudio(engine);
          if (wantAudio) void startAudio();
        } catch (err) {
          if (err instanceof AudioFault) ui?.showFault('audio');
          else throw err;
        }
        return;
      }
      case 'saved': {
        const cb = pendingSaves.shift();
        cb?.(m as unknown as { matter: CartridgeObject[]; shape: number });
        return;
      }
      case 'out': // fallback transport from the Sim
        if (m.notes && engine) engine.simPort.postMessage({ t: 'notes', d: m.notes }, [(m.notes as Float64Array).buffer]);
        if (m.eventsRender) renderer.ingest('eventsRender', m.eventsRender as Float64Array);
        if (m.snapRender) renderer.ingest('snapRender', m.snapRender as Float64Array);
        if (m.eventsMain) channels.eventsMain.ingest(m.eventsMain as Float64Array);
        if (m.snapMain) channels.snapMain.ingest(m.snapMain as Float64Array);
        return;
      case 'memorySync':
        engine?.postMemory(0, m.bytes as Uint8Array);
        return;
      case 'error':
        console.error('[sim]', m.message);
        return;
    }
  };

  // ── 5. Audio start on the first touch (and retry on later activations) ──
  let wakeLock: { release(): Promise<void> } | null = null;
  const startAudio = async () => {
    wantAudio = true;
    if (!engine) return; // starts as soon as the engine is ready; the ripple is already drawn
    try {
      await engine.resume();
    } catch {
      /* retried on the next activation */
    }
  };
  const requestImmersion = () => {
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (coarse && !document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => undefined);
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (wl && !wakeLock) void wl.request('screen').then((l) => (wakeLock = l)).catch(() => undefined);
  };

  const input = attachInput(canvas, channels, {
    oneFinger: settings.oneFinger,
    haptics: settings.haptics,
    firstTouch: () => {
      void startAudio();
      requestImmersion();
      if (!settings.visited) {
        settings.visited = true;
        saveSettings(settings);
      }
    },
    activation: () => {
      if (wantAudio && engine && engine.context.state !== 'running' && !document.hidden) void engine.resume().catch(() => undefined);
      if (fallback) pumpIntents();
    },
  });

  ui = mountUI(uiRoot, {
    channels,
    input,
    settings,
    glyphDelayMs: firstVisit ? 45_000 : 0,
    onSettings: (s, changed) => {
      if ('safeLight' in changed || 'reducedMotion' in changed) renderer.setSettings({ safeLight: s.safeLight, reducedMotion: effectiveReducedMotion(s) });
    },
  });
  if (cartError) ui.showFault('cartridge');

  // Restore macros from the Cartridge (laws come with its Dimension in Session 3).
  if (cart) {
    const c = cart;
    const m = c.macros;
    for (const [id, v] of [[Macro.Leash, m.leash], [Macro.Crunch, m.crunch], [Macro.Heat, m.heat], [Macro.Strangeness, m.strangeness]] as const) input.send(Intent.setMacro, id, v);
  }

  // ── 6. Fallback transport pumps (no cross-origin isolation) ──
  function pumpIntents(): void {
    const d = channels.intents.drainOutgoing();
    if (d) sim.postMessage({ type: 'intents', data: d }, [d.buffer]);
  }
  function wireFallbackAudio(eng: AudioEngine): void {
    eng.simPort.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as { t: string; d?: Float64Array };
      if (msg.t === 'report' && msg.d) sim.postMessage({ type: 'report', data: msg.d }, [msg.d.buffer]);
    };
  }
  if (fallback) {
    setInterval(() => {
      pumpIntents();
      sim.postMessage({ type: 'clock', frame: channels.clock.load(CK.frame), running: channels.clock.load(CK.running) });
      const ts = channels.touchState.drainOutgoing();
      if (ts) renderer.ingest('touchState', ts);
      const rr = channels.reportRender.drainOutgoing();
      if (rr) renderer.ingest('reportRender', rr);
      renderer.ingest('clock', { i32: channels.clock.i32.slice(), f64: channels.clock.f64.slice() });
    }, 4);
  }

  // ── 7. Resize, rotation ──
  const onResize = () => {
    size = cssSize();
    renderer.resize(size.w, size.h, Math.min(2, devicePixelRatio || 1));
    sim.postMessage({ type: 'resize', cssW: size.w, cssH: size.h });
    input.resize();
  };
  new ResizeObserver(onResize).observe(canvas);
  addEventListener('orientationchange', onResize);

  // ── 8. Autosave (Cartridge format) ──
  const requestMatter = () =>
    new Promise<{ matter: CartridgeObject[]; shape: number }>((res) => {
      pendingSaves.push(res);
      sim.postMessage({ type: 'save' });
    });
  const autosave = async () => {
    const snap = channels.snapMain.read();
    if (!(snap[SH.started] > 0)) return; // nothing played yet
    const { matter, shape } = await requestMatter();
    const c = validateCartridge({
      format: 1,
      dimension: { slot: snap[SH.dimension] || 5 },
      macros: { leash: snap[SH.leash], crunch: snap[SH.crunch], heat: snap[SH.heat], threshold: snap[SH.threshold], strangeness: snap[SH.strangeness] },
      laws: {
        gravity: snap[SH.gravity],
        gravityStrength: snap[SH.gravityStrength],
        edges: snap[SH.edges],
        reflections: snap[SH.reflections],
        viscosity: snap[SH.viscosity],
        elasticity: snap[SH.elasticity],
        time: snap[SH.timeMul],
        interference: snap[SH.interference],
      },
      key: { root: snap[SH.key], scale: snap[SH.scale] },
      tempo: { bpm: snap[SH.bpm], swing: snap[SH.swing] },
      matter,
      seed: cart?.seed ?? 23,
      shape,
      label: { title: '', catalogue: catalogueNumber(cart?.seed ?? 23) },
    });
    await saveCartridge(AUTOSAVE_KEY, c);
  };
  setInterval(() => void autosave(), AUTOSAVE_MS);

  // ── 9. Interruptions (20 §4) ──
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sim.postMessage({ type: 'suspend' });
      void engine?.suspend();
      void autosave();
      void wakeLock?.release().catch(() => undefined);
      wakeLock = null;
    } else if (wantAudio) {
      void engine?.resume().then(() => sim.postMessage({ type: 'resume' }));
      requestImmersion();
    }
  });
  addEventListener('pagehide', () => void autosave());

  // Dev/test hooks (read-only views).
  (globalThis as { __lsd?: unknown }).__lsd = { channels, renderer, get engine() { return engine; }, sim, ui, input };
}

void boot();

// Offline play (installed PWA). Production builds only; dev never caches.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
