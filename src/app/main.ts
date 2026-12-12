/**
 * Startup, lifecycle and wiring (20-system-spec.md §3, §4). Lead-owned.
 *
 *  1. Black void + breathing point immediately (renderer, before anything else loads).
 *  2. Sim Worker builds Working Memory; AudioContext + worklet load in the background (suspended).
 *  3. First touch: resume audio, fullscreen + wake lock on touch devices; the Sim starts bar 1.
 *  4. Autosave every 23 s and when hidden; resume on the next downbeat when shown again.
 */
import { loadSiliconSeed } from '../chips/sound/marrow/silicon';
import './chips';
import { BUILT_CHIPS } from './chips';
import { createChannels, toInits, type ChannelInits } from './channels';
import { createRenderer, type Renderer } from '../render/host';
import { createAudioEngine, AudioFault, type AudioEngine } from '../audio/host';
import { attachInput } from '../input/pointer';
import { mountUI, type UIHandle } from '../ui/bridge';
import { mountXRay } from '../ui/xray';
import { chipVersionNotes, soundRevision, videoRevision } from '../storage/chip-versions';
import { loadSettings, saveSettings, effectiveReducedMotion } from '../ui/settings';
import type { MemoryInit } from '../memory/working-memory';
import { CK, SH, Intent } from '../core/protocol';
import { CARTRIDGE_FORMAT, validateCartridge, decodeShareFragment, catalogueNumber, type Cartridge, type CartridgeObject } from '../storage/cartridge';
import { saveCartridge, loadCartridge, stashAutosaveForRollback, peekRollback, swapRollback, parkSession, unparkSession, AUTOSAVE_KEY } from '../storage/db';
import { Gravity } from '../core/types';
import { ShakeSensor } from './shake';
import { Camera } from '../core/camera';

const AUTOSAVE_MS = 23_000;
const RECENT_MS = 4_000;
const SIM_ANSWER_MS = 3_000;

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
    settings: { safeLight: settings.safeLight, reducedMotion: effectiveReducedMotion(settings), highContrast: settings.highContrast },
    onError: () => ui?.showFault('video'),
  });

  // ── 2. Cartridge to open: shared link beats autosave (which is kept for rollback) ──
  let cart: Cartridge | null = null;
  let cartError = false;
  let inserting = false;
  await unparkSession();
  if (location.hash.startsWith('#c=')) {
    try {
      cart = await decodeShareFragment(location.hash);
      await stashAutosaveForRollback();
    } catch (e) {
      cartError = true;
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
  // A bad link changes nothing, so the session it failed to replace carries on.
  if (!cart) cart = await loadCartridge(AUTOSAVE_KEY);
  // A link pasted into a tab that's already open only changes the fragment. It still has to insert.
  addEventListener('hashchange', () => {
    if (location.hash.startsWith('#c=')) location.reload();
  });
  const firstVisit = !settings.visited && !cart;

  // First-visit Saucer (12): persisted per device, never in Cartridges.
  const VKEY = 'lsd23.visitors.v1';
  let vstate = { firstSaucerDone: false, playedS: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(VKEY) ?? 'null');
    if (raw && typeof raw === 'object') vstate = { firstSaucerDone: raw.firstSaucerDone === true, playedS: Number.isFinite(raw.playedS) ? Math.max(0, raw.playedS) : 0 };
  } catch {
    /* defaults */
  }
  const saveVState = () => {
    try {
      localStorage.setItem(VKEY, JSON.stringify(vstate));
    } catch {
      /* storage unavailable */
    }
  };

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
    settings: { firstVisit, seed: cart?.seed ?? 23, cssW: size.w, cssH: size.h, tiles: cart?.field?.tiles, reducedMotion: effectiveReducedMotion(settings), restore, firstSaucerDone: vstate.firstSaucerDone, playedS: vstate.playedS, state: cart ? { dimension: cart.dimension, macros: cart.macros, laws: cart.laws, levels: cart.levels, mutes: cart.mutes, key: cart.key, tempo: cart.tempo, ghosts: cart.ghosts, flightPlan: cart.flightPlan, chips: cart.chips, patchEdits: cart.patchEdits, benchEdits: cart.benchEdits, videoEdits: cart.videoEdits, threshold: cart.threshold } : undefined },
  });

  type Saved = { matter: CartridgeObject[]; shape: number; state: Record<string, unknown> };
  const pendingSaves: Array<(m: Saved) => void> = [];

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
          engine = await createAudioEngine(channels, memoryInit, { context, volume: settings.volume, phoneMode: settings.speakerVoicing, silicon: loadSiliconSeed() });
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
        cb?.(m as unknown as Saved);
        return;
      }
      case 'out': // fallback transport from the Sim
        if (m.notes && engine) engine.simPort.postMessage({ t: 'notes', d: m.notes }, [(m.notes as Float64Array).buffer]);
        if (m.eventsRender) renderer.ingest('eventsRender', m.eventsRender as Float64Array);
        if (m.snapRender) renderer.ingest('snapRender', m.snapRender as Float64Array);
        if (m.eventsMain) channels.eventsMain.ingest(m.eventsMain as Float64Array);
        if (m.snapMain) channels.snapMain.ingest(m.snapMain as Float64Array);
        return;
      case 'cleanImage':
        xray.setClean(m.bytes as Uint8Array);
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
  /** Full pause (owner, Session 7): the interruption path (20 §4), held until the player resumes. */
  let paused = false;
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

  // Shake to Reseat (13, #0207): opt-in from the SERVICE MENU, never listening before the first touch. The same
  // Reseat as the key. Ignored while Gravity is Tilt, where shaking the snow globe is the point.
  const shake = new ShakeSensor(
    () => ui?.send(ui.settings.shakeAction === 1 ? Intent.panic : Intent.reseat),
    () => !ui?.state.started || ui.state.laws.gravity === Gravity.Tilt,
    (m) => ui && (ui.state.shakePeak = Math.round(m)),
  );

  // ── The camera onto the field (26, N1): one per page. Input moves it, advances it every frame and publishes it
  // to the Render and Sim workers (camRender, camSim) whenever it changes. Closed (Home, exactly today's world)
  // until the player first navigates.
  const camera = new Camera(size.w, size.h);
  const input = attachInput(canvas, channels, {
    camera,
    oneFinger: settings.oneFinger,
    haptics: settings.haptics,
    firstTouch: () => {
      void startAudio();
      requestImmersion();
      if (ui?.settings.shakeReseat) shake.want(true);
      if (!settings.visited) {
        settings.visited = true;
        saveSettings(settings);
      }
    },
    activation: () => {
      if (!paused && wantAudio && engine && engine.context.state !== 'running' && !document.hidden) void engine.resume().catch(() => undefined);
      if (fallback) pumpIntents();
      shake.activation();
    },
  });

  ui = mountUI(uiRoot, {
    channels,
    input,
    settings,
    glyphDelayMs: firstVisit ? 45_000 : 0,
    onXRay: (on) => xray.setOn(on),
    chipAvailable: BUILT_CHIPS,
    restored: cart,
    recorder: () => engine,
    onSave: async (title) => {
      const c = await buildCartridge();
      if (c) c.label.title = title;
      return c;
    },
    // Inserting a Cartridge: it becomes the session, and the machine reboots into it (the restore path is the
    // same one the autosave uses, so the world is rebuilt cleanly). The first touch starts it, as always.
    onLoad: (c) => {
      inserting = true; // No autosave may land on top of it on the way out.
      void saveCartridge(AUTOSAVE_KEY, c).then(() => location.reload());
    },
    // The rollback slot (#0184): the universe a shared link replaced comes back, and the one being left (built from
    // the Clean Image, so damage is never saved) takes its place in the slot. Then it reboots into it, like a Cartridge.
    // Full pause: the same suspend as a hidden tab (Sim stops, audio context suspends, so the clock and every
    // sound stop where they are), but held until the player resumes. Visuals follow the audible clock, so they freeze too.
    onPause: (on) => {
      if (on === paused) return;
      paused = on;
      input.setOptions({ paused: on });
      if (on) {
        sim.postMessage({ type: 'suspend' });
        void engine?.suspend();
        void autosave();
        void wakeLock?.release().catch(() => undefined);
        wakeLock = null;
      } else {
        if (wantAudio) void engine?.resume().then(() => sim.postMessage({ type: 'resume' }));
        else sim.postMessage({ type: 'resume' });
        const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
        if (wl && !wakeLock) void wl.request('screen').then((l) => (wakeLock = l)).catch(() => undefined);
      }
    },
    onRollback: () => {
      if (inserting) return;
      inserting = true;
      void (async () => {
        let current: Cartridge | null = null;
        try {
          current = await buildCartridge();
        } catch {
          current = null;
        }
        if (await swapRollback(current ?? cart)) return location.reload();
        inserting = false;
        ui?.notice('ROLLBACK REFUSED. THE SLOT IS AS IT WAS.');
      })();
    },
    onSettings: (s, changed) => {
      if ('shakeReseat' in changed) {
        if (s.shakeReseat) shake.request(); // inside the toggle's tap, so iOS may ask
        else shake.want(false);
      }
      if ('safeLight' in changed || 'reducedMotion' in changed || 'highContrast' in changed) renderer.setSettings({ safeLight: s.safeLight, reducedMotion: effectiveReducedMotion(s), highContrast: s.highContrast });
    },
  });
  if (cartError) ui.showFault('cartridge');
  shake.subscribe((st) => ui && (ui.state.shakeStatus = st));
  void peekRollback().then((r) => {
    if (r && ui) ui.state.rollback = { title: r.label.title, catalogue: r.label.catalogue };
  });
  // What the Sim doesn't take at init: the Chip panel's pick, through the same Intent it sends.
  if (cart && cart.kit >= 0) ui.send(Intent.setKit, cart.kit);

  // X-Ray (06 Modes of view): toggled by X or the Chip panel.
  let memView: Uint8Array | null = null;
  // A Cartridge's chips that aren't on this build fall back; X-Ray says so (21 "Versioning").
  const chipNotes = cart ? chipVersionNotes(cart.chips, (kind, id) => (BUILT_CHIPS(kind, id) ? (kind === 'sound' ? soundRevision(id) : videoRevision(id)) : null)) : [];
  const xray = mountXRay(uiRoot, {
    channels,
    memory: () => (memView ??= memoryInit ? new Uint8Array(memoryInit.mem) : null),
    patchOf: (id) => ui?.patchOf(id) ?? -1,
    requestClean: () => sim.postMessage({ type: 'cleanImage' }),
    reducedMotion: () => effectiveReducedMotion(settings),
    chipRevision: (kind, id) => (kind === 'sound' ? soundRevision(id) : videoRevision(id)),
    chipNotes: () => chipNotes,
    camera: () => camera,
  });
  /**
   * Open the field without navigating (a Cartridge saved with an open field, 26 "Data"): sends Intent.setField
   * first, like the first navigation does. For the lead's Cartridge path; safe to call more than once.
   */
  const openField = (): boolean => input.nav?.openField() ?? false;
  // A Cartridge saved with an open field comes back open, with the camera where it was (the Sim opened its field
  // before restoring the matter; this keeps the main thread's camera and Map-mode state in step).
  if (cart?.field && openField()) {
    camera.x = cart.field.camera.nx * camera.fieldW;
    camera.y = cart.field.camera.ny * camera.fieldH;
    camera.zoom = cart.field.camera.zoom;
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
      // The camera (26, N1): the CAM record to both workers, only when it changed.
      const cr = channels.camRender.drainOutgoing();
      if (cr) renderer.ingest('camRender', cr);
      const cs = channels.camSim.drainOutgoing();
      if (cs) sim.postMessage({ type: 'camera', data: cs }, [cs.buffer]);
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
    new Promise<Saved>((res, rej) => {
      // A Sim that doesn't answer must not leave Save stuck, or stack up requests behind it.
      const timer = setTimeout(() => {
        pendingSaves.splice(pendingSaves.indexOf(answer), 1);
        rej(new Error('the Sim did not answer'));
      }, SIM_ANSWER_MS);
      const answer = (m: Saved): void => {
        clearTimeout(timer);
        res(m);
      };
      pendingSaves.push(answer);
      sim.postMessage({ type: 'save' });
    });
  async function buildCartridge(): Promise<Cartridge | null> {
    const snap = channels.snapMain.read();
    if (!(snap[SH.started] > 0)) return null; // nothing played yet
    // State comes from the Sim's Clean Image + Governor, so damage is never saved.
    const { matter, shape, state } = await requestMatter();
    return validateCartridge({
      format: CARTRIDGE_FORMAT,
      ...state,
      kit: snap[SH.kit],
      kindPatch: ui?.state.kindPatch,
      energy: ui?.state.energy ?? 0,
      ...(camera.open ? { field: { tiles: camera.tiles, camera: { nx: camera.x / camera.fieldW, ny: camera.y / camera.fieldH, zoom: camera.zoom } } } : {}),
      matter,
      seed: cart?.seed ?? 23,
      shape,
      label: { title: '', catalogue: catalogueNumber(cart?.seed ?? 23) },
    });
  }
  // A reload or a closed tab ends the page before the Sim can answer, so the last thing written on the way out
  // comes from a copy kept here: at most a few seconds old while the tab is showing.
  let recent: Cartridge | null = null;
  let recentAt = 0;
  const keepRecent = (c: Cartridge): void => {
    recent = c;
    recentAt = Date.now();
  };
  // A session that can't be kept says so, once, while there's still time to do something about it.
  let autosaveFailed = false;
  const autosave = async () => {
    let ok = true;
    try {
      const c = await buildCartridge();
      if (c) keepRecent(c); // a hidden tab has no other way to refresh it
      if (c && !inserting) ok = await saveCartridge(AUTOSAVE_KEY, c);
    } catch {
      ok = false;
    }
    if (!ok && !autosaveFailed) ui?.notice('AUTOSAVE REFUSED. THIS SESSION IS NOT ON TAPE.');
    autosaveFailed = !ok;
  };
  setInterval(() => void autosave(), AUTOSAVE_MS);
  setInterval(() => {
    if (document.hidden) return;
    void buildCartridge()
      .then((c) => c && keepRecent(c))
      .catch(() => undefined); // too big: autosave reports it
  }, RECENT_MS);
  // Played time and the first Saucer, for the next visit.
  setInterval(() => {
    const snap = channels.snapMain.read();
    if (!(snap[SH.started] > 0) || document.hidden) return;
    vstate.playedS += 5;
    if (snap[SH.firstSaucerDone] > 0) vstate.firstSaucerDone = true;
    saveVState();
  }, 5000);

  // ── 9. Interruptions (20 §4) ──
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sim.postMessage({ type: 'suspend' });
      void engine?.suspend();
      void autosave();
      void wakeLock?.release().catch(() => undefined);
      wakeLock = null;
    } else if (wantAudio && !paused) {
      void engine?.resume().then(() => sim.postMessage({ type: 'resume' }));
      requestImmersion();
    }
  });
  addEventListener('pagehide', () => {
    if (recent && !inserting) parkSession(recent, recentAt);
  });

  // Dev/test hooks (read-only views).
  (globalThis as { __lsd?: unknown }).__lsd = { channels, renderer, get engine() { return engine; }, sim, ui, input, cartridge: buildCartridge, camera, openField };
}

void boot();

// Offline play (installed PWA). Production builds only; dev never caches.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
