/**
 * Bridge between the channels and the Svelte UI. One rAF loop reads `snapMain`, `reportMain` and
 * `eventsMain` and feeds the reactive `ui` state; events also drive haptics. The UI never touches
 * audio or physics: it only sends Intents.
 *
 *   const input = attachInput(canvas, channels, { firstTouch: ... });
 *   const handle = mountUI(overlayElement, { channels, input, onSettings });
 */
import { tilt } from '../input/tilt';
import { mount, unmount } from 'svelte';
import type { Channels } from '../app/channels';
import {
  Intent,
  SH,
  OF,
  SNAP_HEADER,
  OBJ_STRIDE,
  SNAP_MAX_OBJECTS,
  RH,
  REPORT_UNITS_BASE,
  REPORT_UNIT_FLAGS_BASE,
  UnitFlag,
  EF,
  Evt,
  CK,
  CKF,
  CLOCK_F64,
} from '../core/protocol';
import { HOME_HUES, Kind, Flag, toEnergy } from '../core/types';
import { nextEnergy, energyBlipPos } from './energy';
import { worldSize } from '../core/units';
import type { InputController } from '../input/pointer';
import { IntentWriter } from '../input/intents';
import { createHaptics, HEAVY_IMPULSE, HAPTIC, type Haptics } from '../input/haptics';
import { ui, actions, wake, panelOpen, PIP_COUNT, type FaultKind, type Pip } from './state.svelte';
import { ghostsFromMasks, workbenchActive, shouldShowBoot, UndoOffer, ROLL_UNDO, UNDO_OFFER_MS, dimensionLanded, landingWaitMs } from './groove';
import { bootText, faultText, CAPTURE_EMPTY, CAPTURE_FULL } from './bay';
import { labelled } from './cartridges';
import { loadPanelEdits, loadVideoEdits } from './chip-controls-state.svelte';
import { cartHash } from './label';
import { chipAvailable as dataChipAvailable } from '../data/dimensions';
import { catalogueNumber, type Cartridge } from '../storage/cartridge';
import { loadSettings, saveSettings, effectiveReducedMotion, SettingId, type Settings, type StorageLike } from './settings';
import UIRoot from './UIRoot.svelte';
import { createBlipper } from './blip';
import { readTarget, Field, type InspectTarget } from './inspector';
import { loadSeen, saveSeen, meet } from './visitor-seen';
import { oracleUndoCount } from './visitor-slots';
import { zoomStepsFor } from './navigation';

export interface UIDeps {
  channels: Channels;
  /** The attached input controller: shares its Intent writer and haptics, and drives first touch. */
  input?: InputController;
  /** Used when there is no input controller. */
  writer?: IntentWriter;
  haptics?: Haptics;
  /** Initial settings (default: loaded from localStorage). */
  settings?: Settings;
  storage?: StorageLike | null;
  /** Settings changed: route volume → Op.setVolume, safeLight/reducedMotion → renderer, etc. */
  onSettings?(s: Readonly<Settings>, changed: Partial<Settings>): void;
  onXRay?(on: boolean): void;
  /** Delay before the corner glyphs appear on a first visit (ms, default 45 s). */
  glyphDelayMs?: number;
  /**
   * Save: main builds the current Cartridge (matter from the Sim's Clean Image + state), the UI
   * stamps the title and catalogue number and stores it in IndexedDB. Return null on failure.
   */
  onSave?(title: string): Promise<Cartridge | null>;
  /** Insert a (validated) Cartridge from the library, a file or a link into the running world. */
  onLoad?(cart: Cartridge): void;
  /** Swap the rollback slot (the universe a shared link replaced) back in: SERVICE MENU, ticket #0184. */
  onRollback?(): void;
  /** Full pause on or off: main suspends or resumes the Sim and the audio context. */
  onPause?(on: boolean): void;
  /** The audio engine's recorder, once it exists (WAV export). */
  recorder?(): { startRecording(): void; stopRecording(): Promise<Blob>; readonly recording: boolean; readonly recordingDropped?: number; readonly sampleRate?: number } | null;
  /** The Cartridge this session opened with: panels that mirror the Sim start from it. */
  restored?: Cartridge | null;
  /** Which chips are built (default: the data/dimensions availability hook). */
  chipAvailable?(kind: 'sound' | 'video', id: number): boolean;
}

export interface UIHandle {
  readonly state: typeof ui;
  readonly settings: Readonly<Settings>;
  send(code: number, ...payload: number[]): void;
  /** First touch happened (called automatically through `input`). */
  start(): void;
  showFault(kind: FaultKind, detail?: string): void;
  /** One line on the fault strip, in the machine's voice. */
  notice(text: string): void;
  clearFault(): void;
  toggleDeck(): void;
  setXRay(on: boolean): void;
  setSettings(s: Partial<Settings>): void;
  /** Patch slot set on an object through the Inspector or the Chip panel (−1 = its own). For X-Ray labels. */
  patchOf(id: number): number;
  destroy(): void;
}

const neutralHue = 0xa9c8ff;
/** Fault display: lines visible at once, and how long each stays (ms). */
const FAULT_LINES = 3;
const FAULT_SHOW_MS = 2300;
const clockTmp = new Float64Array(CLOCK_F64);

export function mountUI(target: HTMLElement, deps: UIDeps): UIHandle {
  const { channels } = deps;
  const writer = deps.input?.writer ?? deps.writer ?? new IntentWriter(channels.intents, channels.touch, channels.clock);
  const haptics = deps.input?.haptics ?? deps.haptics ?? createHaptics();
  const load = (): Settings => (deps.storage === undefined ? loadSettings() : loadSettings(deps.storage));
  const save = (s: Settings): boolean => (deps.storage === undefined ? saveSettings(s) : saveSettings(s, deps.storage));
  let settings: Settings = deps.settings ?? load();
  const glyphDelay = deps.glyphDelayMs ?? 45_000;

  ui.settings = { ...settings };
  ui.hapticsAvailable = haptics.available;
  haptics.enabled = settings.haptics;
  deps.input?.setOptions({ haptics: settings.haptics, oneFinger: settings.oneFinger, captureBars: () => ui.captureBars, midi: settings.midi });
  deps.input?.midi?.subscribe((st) => (ui.midiStatus = st));
  tilt.subscribe((st) => (ui.tiltStatus = st));
  ui.visitorSeen = deps.storage === undefined ? loadSeen() : loadSeen(deps.storage);

  const send = (code: number, ...payload: number[]): void => void writer.send(code, writer.nextHandle(), ...payload);

  const applySettings = (patch: Partial<Settings>): void => {
    const changed: Partial<Settings> = {};
    for (const k of Object.keys(patch) as (keyof Settings)[]) {
      if (patch[k] !== undefined && patch[k] !== settings[k]) (changed as Record<string, unknown>)[k] = patch[k];
    }
    if (!Object.keys(changed).length) return;
    settings = { ...settings, ...changed };
    ui.settings = { ...settings };
    save(settings);
    haptics.enabled = settings.haptics;
    deps.input?.setOptions({ haptics: settings.haptics, oneFinger: settings.oneFinger, ...('midi' in changed ? { midi: settings.midi } : {}) });
    if (changed.oneFinger === false && ui.oneFingerArm) actions.arm(0);
    ui.reducedMotion = effectiveReducedMotion(settings);
    for (const [k, v] of Object.entries(changed)) {
      const id = (SettingId as Record<string, number>)[k];
      if (id === undefined) continue;
      const num = typeof v === 'boolean' ? (v ? 1 : 0) : v === null ? -1 : (v as number);
      send(Intent.setSetting, id, num);
    }
    if ('reducedMotion' in changed) send(Intent.setSetting, SettingId.reducedMotion, ui.reducedMotion ? 1 : 0);
    deps.onSettings?.(settings, changed);
  };

  actions.send = send;
  actions.setSettings = applySettings;
  actions.arm = (kind) => {
    ui.oneFingerArm = kind;
    if (deps.input) deps.input.arm(kind);
    else send(Intent.oneFingerArm, kind);
  };
  // Controls that sound: in-key blips, rate-limited per control (blip.ts). Silent before the first touch.
  const blipper = createBlipper((degree, strength, pan) => send(Intent.uiBlip, degree, strength, pan));
  actions.blip = (key, pos, pan, opts) => {
    if (ui.started) blipper.blip(key, pos, pan, opts);
  };

  // The Inspector ring: opened by press-and-hold (recogniser → `inspect`), follows its object.
  /** Patch slot per object id (the snapshot doesn't carry it). */
  const patches = new Map<number, number>();
  const openInspector = (id: number, _kind: number, xPx: number, yPx: number): void => {
    const snap = channels.snapMain.read();
    const t = snap[SH.seq] > 0 ? readTarget(snap, id, patches.get(id) ?? -1) : null;
    if (!t) return;
    ui.deckOpen = false;
    ui.panel = null;
    ui.inspect = { ...t, px: xPx, py: yPx };
    wake();
  };
  actions.inspect = openInspector;
  actions.setBare = (on) => {
    ui.bare = on;
    if (on) {
      ui.deckOpen = false;
      ui.panel = null;
      ui.docked = [];
      ui.inspect = null;
      ui.settingsOpen = false;
      ui.xray = false;
    }
    wake();
  };
  actions.closeInspector = () => {
    const t = ui.inspect;
    if (t) patches.set(t.id, t.patch);
    ui.inspect = null;
  };

  // ── Session 3 ──
  const undo = new UndoOffer();
  actions.roll = (scope) => {
    send(Intent.roll, scope);
    undo.rolled(performance.now());
    ui.undoUntil = performance.now() + UNDO_OFFER_MS;
  };
  actions.undoRoll = () => {
    if (undo.take(performance.now())) send(Intent.roll, ROLL_UNDO);
    ui.undoUntil = 0;
  };
  actions.chipAvailable = (kind, id) => (deps.chipAvailable ?? dataChipAvailable)(kind, id);
  actions.saveCart = async (title) => {
    // A Dimension just tapped is what the player means to save, but its laws, tempo and chips only exist once its
    // bar line has landed it, so Save waits for that. If it never lands, the Cartridge is what's actually loaded.
    const s = channels.snapMain.read();
    if (s[SH.started] > 0) await dimensionLanded(() => channels.snapMain.read()[SH.dimension], () => ui.dimension, landingWaitMs(s[SH.bpm], s[SH.beatsPerBar]));
    const c = await deps.onSave?.(title);
    if (!c) return null;
    // Each recipe gets its own catalogue number (the seed alone would number them all the same).
    return labelled({ ...c, label: { title: '', catalogue: catalogueNumber(cartHash(c) & 0x7fffffff) } }, title);
  };
  actions.loadCart = (c) => deps.onLoad?.(c);
  actions.rollback = () => deps.onRollback?.();
  actions.record = async (on) => {
    const rec = deps.recorder?.() ?? null;
    if (!rec) return false;
    if (on) {
      rec.startRecording();
      ui.recording = true;
      ui.recordStart = performance.now();
      return true;
    }
    ui.recording = false;
    const blob = await rec.stopRecording();
    const { downloadBlob, wavName } = await import('./cartridges');
    downloadBlob(blob, wavName());
    // Never a silent gap: if the machine couldn't keep up, the WAV is saved anyway and says how much it lost.
    const lost = rec.recordingDropped ?? 0;
    if (lost > 0) pushFault(dropoutText(lost, rec.sampleRate ?? 48000));
    return true;
  };
  actions.showFault = (kind, detail) => showFault(kind, detail);
  // Patch per matter kind (Chip panel): every live object of the kind now, and each new one as it's born.
  actions.patchKind = (kind, slot) => {
    if (kind < 0 || kind >= ui.kindPatch.length) return;
    ui.kindPatch[kind] = slot;
    for (const [id, k] of kindOf) {
      if (k !== kind) continue;
      send(Intent.setObjectValue, id, Field.patch, slot);
      patches.set(id, slot);
    }
  };

  // The ENERGY key and V (27): the energy for new Streams. The writer stamps it into every beginStream.
  actions.setEnergy = (e) => {
    ui.energy = toEnergy(e);
    writer.streamEnergy = ui.energy;
  };
  actions.cycleEnergy = () => {
    actions.setEnergy(nextEnergy(ui.energy));
    actions.blip('energy-key', energyBlipPos(ui.energy), 0, { force: true, steps: 8 });
    wake();
  };

  // Navigable space (26, N1): Map mode and Home. The Navigator (input) holds the truth; the UI mirrors it.
  const nav = deps.input?.nav ?? null;
  actions.setMap = (on) => nav?.setMap(on);
  actions.home = () => {
    if (nav?.home()) wake();
  };
  const mapChanged = (on: boolean): void => {
    ui.map = on;
    ui.fieldOpen = !!nav?.open;
    // Like the other toggles, it sounds; and the Deck gets out of the way of the world you're about to move.
    actions.blip('map-key', on ? 0.79 : 0.5, 0, { force: true });
    if (on) ui.deckOpen = false;
    wake();
  };

  actions.crunchHeld = (held) => {
    if (deps.input) deps.input.setCrunchHeld(held);
    else send(held ? Intent.beginCrunch : Intent.releaseCrunch);
  };

  let glyphAt = Infinity;
  let startedAt = Infinity;
  const start = (): void => {
    if (ui.started) return;
    ui.started = true;
    startedAt = performance.now();
    wake();
    glyphAt = performance.now() + (settings.visited ? 0 : glyphDelay);
    if (!settings.visited) applySettings({ visited: true });
  };

  const unsub = deps.input?.subscribe({
    firstTouch: start,
    activity: () => wake(),
    toggleDeck: () => {
      if (!ui.started) return;
      ui.deckOpen = !ui.deckOpen;
      wake();
    },
    xray: () => setXRay(!ui.xray),
    energy: () => actions.cycleEnergy(),
    pause: () => actions.pause(!ui.paused),
    rolled: () => {
      undo.rolled(performance.now());
      ui.undoUntil = performance.now() + UNDO_OFFER_MS;
    },
    hover: (i) => (ui.hover = i),
    map: mapChanged,
    fieldOpened: () => (ui.fieldOpen = true),
    inspect: (id, kind, x, y) => {
      if (id < 0 || ui.inspect?.id === id) actions.closeInspector();
      else openInspector(id, kind, x, y);
    },
    bare: () => {
      if (ui.started) actions.setBare(!ui.bare);
    },
  });

  // PWA install (11 "Installed PWA"): offered once, quietly, in the Service Menu only. No nagging.
  type InstallPrompt = Event & { prompt(): Promise<void>; userChoice?: Promise<{ outcome: string }> };
  let installEvt: InstallPrompt | null = null;
  const onInstallable = (e: Event): void => {
    e.preventDefault(); // no browser mini-infobar
    installEvt = e as InstallPrompt;
    ui.installable = true;
  };
  const onInstalled = (): void => {
    installEvt = null;
    ui.installable = false;
  };
  if (typeof addEventListener === 'function') {
    addEventListener('beforeinstallprompt', onInstallable);
    addEventListener('appinstalled', onInstalled);
  }
  actions.install = () => {
    const e = installEvt;
    if (!e) return;
    installEvt = null;
    ui.installable = false; // a prompt can only be used once
    void e.prompt().catch(() => undefined);
  };

  // Installed already? Checked once at mount, before any fullscreen request (Chrome reports display-mode
  // fullscreen for a fullscreen tab too). iOS home-screen apps set navigator.standalone.
  try {
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const mode = matchMedia('(display-mode: standalone), (display-mode: minimal-ui)').matches || (matchMedia('(display-mode: fullscreen)').matches && !document.fullscreenElement);
    ui.installed = standalone || mode;
  } catch {
    ui.installed = false;
  }
  if (typeof addEventListener === 'function') addEventListener('appinstalled', () => (ui.installed = true));

  // Full screen (owner, Session 7): a SERVICE MENU switch that follows the real state (Esc or back leaves it too).
  const onFullscreen = (): void => {
    ui.fullscreen = typeof document !== 'undefined' && !!document.fullscreenElement;
  };
  if (typeof document !== 'undefined') {
    ui.fullscreenAvailable = !!document.fullscreenEnabled && typeof document.documentElement?.requestFullscreen === 'function';
    document.addEventListener('fullscreenchange', onFullscreen);
    onFullscreen();
  }
  actions.fullscreen = (on) => {
    if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => undefined);
    else if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  };

  // Full pause (owner, Session 7): world, clock and sound stop together; the frozen world stays visible (D57).
  actions.pause = (on) => {
    if (on && !ui.started) return;
    if (on === ui.paused) return;
    ui.paused = on;
    if (on) {
      ui.deckOpen = false;
      actions.closeInspector();
    }
    deps.onPause?.(on);
    wake();
  };

  const setXRay = (on: boolean): void => {
    ui.xray = on; // the frame loop reports the change through onXRay
  };

  // Reduced motion follows the OS unless set explicitly.
  ui.reducedMotion = effectiveReducedMotion(settings);
  const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const onMq = (): void => void (ui.reducedMotion = effectiveReducedMotion(settings));
  mq?.addEventListener?.('change', onMq);

  const app = mount(UIRoot, { target });

  // ── per-frame bridge ──
  const kindOf = new Map<number, number>();
  let snapSeq = -1;
  let reportSeq = -1;
  const prev = new Float64Array(64).fill(NaN);
  let lastBeat = -1;
  const pending: { time: number; ms: number }[] = [];
  const ghostMeta = new Map<number, { bars: number; born: number; level?: number }>();
  let ghostBorn = 0;
  if (deps.restored) {
    // The Sim numbers restored Ghosts in Cartridge order, from 1.
    deps.restored.ghosts.forEach((g, i) => ghostMeta.set(i + 1, { bars: g.lengthBars, born: ++ghostBorn, level: g.level }));
    ui.flight.steps = (deps.restored.flightPlan?.steps ?? []).map(([slot, bars]) => ({ slot, bars }));
    ui.kindPatch = deps.restored.kindPatch.slice();
    actions.setEnergy(deps.restored.energy ?? 0);
    if (deps.restored.kit >= 0) ui.kit = deps.restored.kit;
    loadPanelEdits(deps.restored.patchEdits, deps.restored.chips.sound, deps.restored.benchEdits);
    loadVideoEdits(deps.restored.videoEdits);
    ui.splitA = deps.restored.chips.sound.length > 1 ? deps.restored.chips.split : 23;
    ui.thresholdA = deps.restored.threshold.a;
    ui.thresholdB = deps.restored.threshold.b;
  }
  let faultN = 0;
  let xrayWas = false;

  const edge = (i: number, snap: Float64Array, apply: (v: number) => void): void => {
    const v = snap[i];
    if (v !== prev[i]) {
      prev[i] = v;
      apply(v);
    }
  };

  const setPip = (p: Pip, owner: number, flags: number): void => {
    const visitor = (flags & UnitFlag.Visitor) !== 0;
    let kind = owner >= 0 ? (kindOf.get(owner) ?? -1) : -1;
    if (visitor) kind = Kind.Visitor;
    const hue = owner < 0 ? -1 : kind >= 0 ? HOME_HUES[kind] : neutralHue;
    if (p.hue !== hue) p.hue = hue;
    if (p.kind !== kind) p.kind = kind;
    const keeper = (flags & UnitFlag.Keeper) !== 0;
    const sharing = (flags & UnitFlag.Sharing) !== 0;
    const sounding = (flags & UnitFlag.Sounding) !== 0;
    const chipB = (flags & UnitFlag.ChipB) !== 0;
    if (p.keeper !== keeper) p.keeper = keeper;
    if (p.sharing !== sharing) p.sharing = sharing;
    if (p.sounding !== sounding) p.sounding = sounding;
    if (p.visitor !== visitor) p.visitor = visitor;
    if (p.chipB !== chipB) p.chipB = chipB;
  };

  const audibleFrame = (): number => {
    if (!channels.clock.readF64(CK.seq, clockTmp) || !(clockTmp[CKF.sampleRate] > 0)) return Infinity;
    const nowAbs = performance.timeOrigin + performance.now();
    return clockTmp[CKF.audibleFrame] + ((nowAbs - clockTmp[CKF.perfMs]) * clockTmp[CKF.sampleRate]) / 1000;
  };

  const haptic = (time: number, ms: number): void => {
    // Never before the first touch (browsers block vibration without user activation anyway).
    if (!ui.started || !haptics.enabled || pending.length > 16) return;
    pending.push({ time, ms });
  };

  const tgt = {} as InspectTarget;
  const camPt = { x: 0, y: 0 };
  const followInspector = (snap: Float64Array): void => {
    const cur = ui.inspect;
    if (!cur) return;
    const t = readTarget(snap, cur.id, cur.patch, tgt);
    if (!t || (t.flags & Flag.Dying)) {
      actions.closeInspector();
      return;
    }
    // Follow the object (CSS px, through the camera), and adopt live values; only touch what changed.
    let px: number;
    let py: number;
    if (nav?.open) {
      nav.camera.worldToPx(t.x, t.y, camPt);
      px = Math.round(camPt.x);
      py = Math.round(camPt.y);
    } else {
      const w = innerWidth;
      const h = innerHeight;
      const short = Math.max(1, Math.min(w, h));
      px = Math.round(t.x * short + w / 2);
      py = Math.round(h / 2 - t.y * short);
    }
    if (Math.abs(px - cur.px) >= 1) cur.px = px;
    if (Math.abs(py - cur.py) >= 1) cur.py = py;
    if (cur.flags !== t.flags) cur.flags = t.flags;
    if (cur.rate !== t.rate) cur.rate = t.rate;
    if (Math.abs(cur.trim - t.trim) > 1e-6) cur.trim = t.trim;
    if (Math.abs(cur.tension - t.tension) > 1e-4) cur.tension = t.tension;
    if (cur.anchor !== t.anchor) cur.anchor = t.anchor;
    if (Math.abs(cur.radius - t.radius) > 1e-4) cur.radius = t.radius;
  };

  let raf = 0;
  const frame = (): void => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();

    // Snapshot.
    const snap = channels.snapMain.read();
    if (snap[SH.seq] > 0 && snap[SH.seq] !== snapSeq) {
      snapSeq = snap[SH.seq];
      kindOf.clear();
      const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
      for (let i = 0; i < n; i++) {
        const o = SNAP_HEADER + i * OBJ_STRIDE;
        kindOf.set(snap[o + OF.id], snap[o + OF.kind]);
      }
      edge(SH.leash, snap, (v) => (ui.macros[0] = v));
      edge(SH.crunch, snap, (v) => (ui.macros[1] = v));
      edge(SH.heat, snap, (v) => (ui.macros[2] = v));
      edge(SH.threshold, snap, (v) => (ui.macros[3] = v));
      edge(SH.strangeness, snap, (v) => (ui.macros[4] = v));
      edge(SH.gravity, snap, (v) => (ui.laws.gravity = v));
      edge(SH.gravityStrength, snap, (v) => (ui.laws.gravityStrength = v));
      edge(SH.edges, snap, (v) => (ui.laws.edges = v));
      edge(SH.reflections, snap, (v) => (ui.laws.reflections = v));
      edge(SH.viscosity, snap, (v) => (ui.laws.viscosity = v));
      edge(SH.elasticity, snap, (v) => (ui.laws.elasticity = v));
      edge(SH.timeMul, snap, (v) => (ui.laws.timeMul = v || 1));
      edge(SH.interference, snap, (v) => (ui.laws.interference = v));
      edge(SH.park, snap, (v) => (ui.laws.park = v));
      edge(SH.bpm, snap, (v) => v > 0 && (ui.time.bpm = Math.round(v)));
      edge(SH.swing, snap, (v) => v > 0 && (ui.time.swing = v));
      edge(SH.key, snap, (v) => (ui.time.key = v));
      edge(SH.scale, snap, (v) => (ui.time.scale = v));
      edge(SH.beatsPerBar, snap, (v) => v > 0 && (ui.time.beatsPerBar = v));
      edge(SH.tideRoot, snap, (v) => (ui.time.tideRoot = Number.isFinite(v) ? v : 0));
      edge(SH.capture, snap, (v) => (ui.capture = v | 0));
      edge(SH.captureBars, snap, (v) => v > 0 && ui.capture > 0 && (ui.captureBars = v));
      edge(SH.ghostCount, snap, (v) => (ui.ghostCount = v | 0));
      edge(SH.soundB, snap, (v) => seated(1, (ui.chipB = Number.isFinite(v) && v >= 0 ? v : -1), now));
      edge(SH.thresholdA, snap, (v) => (ui.thresholdA = v > 0 ? v | 0 : 0));
      edge(SH.thresholdB, snap, (v) => (ui.thresholdB = v > 0 ? v | 0 : 0));
      edge(SH.flightStep, snap, (v) => {
        ui.flight.current = Number.isFinite(v) && v >= 0 ? v | 0 : -1;
        if (ui.flight.current < 0) ui.flight.mode = 0; // A plan played once has finished: the transport lets go.
      });
      edge(SH.kit, snap, (v) => (ui.kit = Number.isFinite(v) && v >= 0 ? v | 0 : 0));
      edge(SH.pinned, snap, (v) => (ui.pinned = Number.isFinite(v) ? v | 0 : 0));
      edge(SH.visitorEnabledMask, snap, (v) => Number.isFinite(v) && (ui.visitorMask = v | 0));
      edge(SH.stress, snap, (v) => (ui.stress = v > 0));
      edge(SH.corruptionStage, snap, (v) => (ui.corruption = Number.isFinite(v) ? v | 0 : 0));
      const undo = oracleUndoCount(snap);
      if (ui.oracleUndo !== undo) ui.oracleUndo = undo;
      if (snap[SH.ghostMask] !== prev[SH.ghostMask] || snap[SH.ghostMuteMask] !== prev[SH.ghostMuteMask]) {
        prev[SH.ghostMask] = snap[SH.ghostMask];
        prev[SH.ghostMuteMask] = snap[SH.ghostMuteMask];
        ui.ghosts = ghostsFromMasks(snap[SH.ghostMask], snap[SH.ghostMuteMask], ui.ghosts, ghostMeta);
      }
      edge(SH.video, snap, (v) => {
        seated(2, (ui.video = Number.isFinite(v) && v >= 0 ? v : 0), now);
        // Pixel chips settle on whole-number zooms so their pixels stay square (26 "Camera").
        if (nav) nav.camera.zoomSteps = zoomStepsFor(ui.video);
      });
      // The grid position, in 16ths (Time panel), only while someone can see it.
      if (panelOpen('time')) {
        const sixteenth = Math.floor(snap[SH.beat] * 4) / 4;
        if (ui.time.beat !== sixteenth) ui.time.beat = sixteenth;
      }
      edge(SH.hold, snap, (v) => (ui.hold = v));
      edge(SH.crunchPhase, snap, (v) => (ui.crunchPhase = v));
      edge(SH.dimension, snap, (v) => v > 0 && (ui.dimension = v));
      // Pressure 4 (22 "Haptics"): 8 ms on every beat, landing with the audio like the others.
      const beat = Math.floor(snap[SH.beat]);
      if (beat !== lastBeat) {
        if (lastBeat >= 0 && beat > lastBeat && ui.pressure >= 4) haptic(snap[SH.time], HAPTIC.pressure);
        lastBeat = beat;
      }
      if (ui.inspect) followInspector(snap);
    } else if (ui.inspect && nav?.open && snap[SH.seq] > 0) followInspector(snap); // the camera moved, the world didn't

    // Navigation (26, N1): mirror the camera for the HOME key, the Inspector's ring size and Map mode.
    if (nav) {
      if (ui.map !== nav.map) ui.map = nav.map;
      if (ui.fieldOpen !== nav.open) ui.fieldOpen = nav.open;
      const away = nav.away;
      if (ui.camAway !== away) ui.camAway = away;
      const z = Math.round(nav.camera.zoom * 100) / 100;
      if (ui.zoom !== z) ui.zoom = z;
    }

    // Chip Report → Operator Strip.
    const rep = channels.reportMain.read();
    if (rep[RH.seq] > 0 && rep[RH.seq] !== reportSeq) {
      reportSeq = rep[RH.seq];
      for (let i = 0; i < PIP_COUNT; i++) setPip(ui.pips[i], rep[REPORT_UNITS_BASE + i], rep[REPORT_UNIT_FLAGS_BASE + i] | 0);
      setPip(ui.noise, rep[RH.noiseOwner], rep[RH.noiseOwner] >= 0 ? UnitFlag.Sounding : 0);
      setPip(ui.dac, rep[RH.dacOwner], rep[RH.dacOwner] >= 0 ? UnitFlag.Sounding : 0);
      const pr = Math.min(4, Math.max(1, rep[RH.pressure] | 0 || 1));
      if (ui.pressure !== pr) ui.pressure = pr;
      const kick = Math.round(Math.min(1, Math.max(0, rep[RH.kickLevel])) * 50) / 50;
      if (ui.kick !== kick) ui.kick = kick;
      const load = Math.round(rep[RH.load] * 100) / 100;
      if (ui.load !== load) ui.load = load;
      const peakLoad = Math.round(rep[RH.peakLoad] * 100) / 100;
      if (ui.peakLoad !== peakLoad) ui.peakLoad = peakLoad;
      const free = Math.max(0, Math.min(23, rep[RH.free] | 0));
      if (ui.freeUnits !== free) ui.freeUnits = free;
      const voices = rep[RH.voiceCount] | 0;
      if (ui.voiceCount !== voices) ui.voiceCount = voices;
      const split = rep[RH.splitA] | 0;
      if (split >= 0 && split <= 23 && ui.splitA !== split) ui.splitA = split; // 0 or 23: mid-crossing, all on one chip
      // Socket A follows the Chip Report: it changes when the audio thread actually seats the chip (the downbeat).
      if (ui.chipA !== rep[RH.chipA] && rep[RH.chipA] >= 0) seated(0, (ui.chipA = rep[RH.chipA]), now);
    }

    // World events → haptics, refusals, faults.
    const ev = channels.eventsMain;
    for (let off = ev.peek(), guard = 0; off >= 0 && guard < 256; off = ev.peek(), guard++) {
      const d = ev.data;
      const type = d[off + EF.type];
      const t = d[off + EF.time];
      switch (type) {
        case Evt.haptic:
          haptic(t, d[off + EF.a]);
          break;
        case Evt.pulsarFire:
          if (d[off + EF.b] === 1 || d[off + EF.b] === 3) haptic(t, 15);
          break;
        case Evt.collision:
          if (d[off + EF.strength] >= HEAVY_IMPULSE) haptic(t, 25);
          break;
        case Evt.bang:
          haptic(t, 60);
          break;
        case Evt.pressureStage:
          ui.pressure = Math.min(4, Math.max(1, d[off + EF.a] | 0));
          break;
        case Evt.holdChanged:
          ui.hold = d[off + EF.a];
          break;
        case Evt.refused: {
          // Population limit: a dull tick instead of the object, panned from where it is on screen (the event is
          // in world su; the Contact Tick speaks screen su).
          const ws = worldSize(innerWidth, innerHeight);
          const xs = nav?.open ? nav.camera.worldToSu(d[off + EF.x], d[off + EF.y], camPt).x : d[off + EF.x];
          writer.tick(0.5, xs, ws.w, ws.h, 1);
          break;
        }
        case Evt.fault: {
          const code = d[off + EF.a];
          if (code === 5) showFault('audio');
          else if (ui.started) pushFault(faultText(code, d[off + EF.b]));
          break;
        }
        case Evt.objectBorn: {
          const kind = d[off + EF.kind] | 0;
          const slot = ui.kindPatch[kind] ?? -1;
          if (slot >= 0) {
            const id = d[off + EF.id];
            send(Intent.setObjectValue, id, Field.patch, slot);
            patches.set(id, slot);
          }
          break;
        }
        case Evt.ghostCaptured: {
          const id = d[off + EF.a] | 0;
          if (id <= 0) {
            if (ui.started) pushFault(id < 0 ? CAPTURE_FULL : CAPTURE_EMPTY);
            break;
          }
          ghostMeta.set(id, { bars: d[off + EF.b] | 0, born: ++ghostBorn });
          const g = ui.ghosts.find((x) => x.id === id);
          if (g) g.bars = d[off + EF.b] | 0;
          break;
        }
        case Evt.ghostEnded: {
          const id = d[off + EF.a] | 0;
          ghostMeta.delete(id);
          ui.ghosts = ui.ghosts.filter((x) => x.id !== id);
          break;
        }
        case Evt.flightStep:
          ui.flight.current = d[off + EF.a] | 0;
          break;
        case Evt.chipSwapped: {
          const socket = d[off + EF.a] | 0;
          if (socket >= 0 && socket <= 2) {
            const chip = d[off + EF.b] | 0;
            if (ui.swapPending[socket] !== -1) ui.seatedAt[socket] = now;
            ui.swapPending[socket] = -1;
            if (socket === 0) ui.chipA = chip;
            else if (socket === 1) ui.chipB = chip;
            else ui.video = chip;
            haptic(t, HAPTIC.heavy);
            showBoot(socket, chip, false, now);
          }
          break;
        }
        case Evt.boot: {
          // a = chip id, b = socket (0 sound, 2 video). A Reseat boots socket 0 with the same chip.
          // A chip id below 0 boots the installed chip: −2 (BOOT_FAKE_CRASH) is a Fake Crash reboot, −1 the
          // Corruption engine's own Reseat.
          const socket = d[off + EF.b] | 0;
          const crash = (d[off + EF.a] | 0) === -2;
          const chip = (d[off + EF.a] | 0) < 0 ? ui.chipA : d[off + EF.a] | 0;
          const reseat = socket === 0 && chip === ui.chipA && now - ui.seatedAt[0] > 600;
          showBoot(socket, chip, reseat, now, crash);
          break;
        }
        case Evt.visitorArrive: {
          const type = d[off + EF.a] | 0;
          const seen = meet(ui.visitorSeen, type); // first met: its cast light comes on, and stays on (never Fnord)
          if (seen !== ui.visitorSeen) {
            ui.visitorSeen = seen;
            if (deps.storage === undefined) saveSeen(seen);
            else saveSeen(seen, deps.storage);
          }
          break;
        }
        case Evt.corruptionStage:
          ui.corruption = d[off + EF.a] | 0;
          break;
        default:
          break;
      }
      ev.release();
    }

    // Haptics land when their sound does.
    if (pending.length) {
      const af = audibleFrame();
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i];
        if (af === Infinity || p.time <= af || p.time < 0) {
          haptics.play(p.ms);
          pending.splice(i, 1);
        }
      }
    }

    if (ui.started && !ui.glyphsReady && now >= glyphAt) ui.glyphsReady = true;
    const wb = workbenchActive(innerWidth, innerHeight, settings.workbench);
    if (ui.workbench !== wb) {
      ui.workbench = wb;
      if (wb && ui.panel && !ui.docked.includes(ui.panel)) ui.docked = [...ui.docked, ui.panel];
      if (!wb) ui.panel = ui.docked[ui.docked.length - 1] ?? ui.panel;
    }
    if (ui.undoUntil && now >= ui.undoUntil) ui.undoUntil = 0;
    if (ui.faults.length && now - ui.faults[0].at > FAULT_SHOW_MS) ui.faults = ui.faults.filter((f) => now - f.at <= FAULT_SHOW_MS);
    const portrait = innerHeight > innerWidth && innerWidth < 760;
    if (ui.portrait !== portrait) ui.portrait = portrait;
    const short = !portrait && innerHeight < 520;
    if (ui.short !== short) ui.short = short;
    if (deps.input) {
      const armed = deps.input.recognizer.armed;
      if (ui.oneFingerArm !== armed) ui.oneFingerArm = armed;
    }
    if (ui.xray !== xrayWas) {
      xrayWas = ui.xray;
      deps.onXRay?.(ui.xray);
    }
  };
  raf = requestAnimationFrame(frame);

  /** A socket now holds `chip`: a pending swap to it has landed (clunk), whichever signal came first. */
  function seated(socket: number, chip: number, now: number): void {
    const p = ui.swapPending[socket];
    if (p === -1 || (p !== chip && !(p === -2 && chip < 0))) return;
    ui.swapPending[socket] = -1;
    ui.seatedAt[socket] = now;
  }

  let bootAt = -Infinity;
  let bootSocket = -1;
  function showBoot(socket: number, chip: number, reseat: boolean, now: number, crash = false): void {
    if (!shouldShowBoot(ui.started, startedAt, now)) return;
    // A swap can arrive as both chipSwapped and boot: one screen.
    if (socket === bootSocket && now - bootAt < 500) return;
    bootAt = now;
    bootSocket = socket;
    const n = (ui.boot?.n ?? 0) + 1;
    ui.boot = { ...bootText({ socket, chip, soundA: ui.chipA, soundB: ui.chipB, video: ui.video, reseat, crash, splitA: ui.splitA }), n };
  }

  function dropoutText(frames: number, sampleRate: number): string {
    return `TAPE DROPOUT: ${(frames / sampleRate).toFixed(2)} S LOST. WAV SAVED ANYWAY.`;
  }

  function pushFault(text: string): void {
    const at = performance.now();
    const last = ui.faults[ui.faults.length - 1];
    if (last && last.text === text && at - last.at < 600) return;
    ui.faults = [...ui.faults.slice(-(FAULT_LINES - 1)), { n: ++faultN, text, at }];
  }

  function showFault(kind: FaultKind, detail = ''): void {
    ui.fault = kind;
    ui.faultDetail = detail;
  }

  return {
    state: ui,
    get settings() {
      return settings;
    },
    send,
    start,
    showFault,
    notice: pushFault,
    clearFault: () => void (ui.fault = null),
    toggleDeck: () => void (ui.deckOpen = !ui.deckOpen),
    setXRay,
    setSettings: applySettings,
    patchOf: (id) => patches.get(id) ?? -1,
    destroy: () => {
      cancelAnimationFrame(raf);
      unsub?.();
      mq?.removeEventListener?.('change', onMq);
      if (typeof removeEventListener === 'function') {
        removeEventListener('beforeinstallprompt', onInstallable);
        removeEventListener('appinstalled', onInstalled);
        document.removeEventListener('fullscreenchange', onFullscreen);
      }
      void unmount(app);
    },
  };
}
