/**
 * Bridge between the channels and the Svelte UI. One rAF loop reads `snapMain`, `reportMain` and
 * `eventsMain` and feeds the reactive `ui` state; events also drive haptics. The UI never touches
 * audio or physics: it only sends Intents.
 *
 *   const input = attachInput(canvas, channels, { firstTouch: ... });
 *   const handle = mountUI(overlayElement, { channels, input, onSettings });
 */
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
import { HOME_HUES, Kind } from '../core/types';
import { worldSize } from '../core/units';
import type { InputController } from '../input/pointer';
import { IntentWriter } from '../input/intents';
import { createHaptics, HEAVY_IMPULSE, type Haptics } from '../input/haptics';
import { ui, actions, wake, PIP_COUNT, type FaultKind, type Pip } from './state.svelte';
import { loadSettings, saveSettings, effectiveReducedMotion, SettingId, type Settings, type StorageLike } from './settings';
import UIRoot from './UIRoot.svelte';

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
}

export interface UIHandle {
  readonly state: typeof ui;
  readonly settings: Readonly<Settings>;
  send(code: number, ...payload: number[]): void;
  /** First touch happened (called automatically through `input`). */
  start(): void;
  showFault(kind: FaultKind, detail?: string): void;
  clearFault(): void;
  toggleDeck(): void;
  setXRay(on: boolean): void;
  setSettings(s: Partial<Settings>): void;
  destroy(): void;
}

const neutralHue = 0xa9c8ff;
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
  deps.input?.setOptions({ haptics: settings.haptics, oneFinger: settings.oneFinger });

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
    deps.input?.setOptions({ haptics: settings.haptics, oneFinger: settings.oneFinger });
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
  actions.crunchHeld = (held) => {
    if (deps.input) deps.input.setCrunchHeld(held);
    else send(held ? Intent.beginCrunch : Intent.releaseCrunch);
  };

  let glyphAt = Infinity;
  const start = (): void => {
    if (ui.started) return;
    ui.started = true;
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
    hover: (i) => (ui.hover = i),
  });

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
      edge(SH.bpm, snap, (v) => v > 0 && (ui.time.bpm = Math.round(v)));
      edge(SH.swing, snap, (v) => v > 0 && (ui.time.swing = v));
      edge(SH.key, snap, (v) => (ui.time.key = v));
      edge(SH.scale, snap, (v) => (ui.time.scale = v));
      edge(SH.beatsPerBar, snap, (v) => v > 0 && (ui.time.beatsPerBar = v));
      edge(SH.hold, snap, (v) => (ui.hold = v));
      edge(SH.crunchPhase, snap, (v) => (ui.crunchPhase = v));
      edge(SH.dimension, snap, (v) => v > 0 && (ui.dimension = v));
      const beat = Math.floor(snap[SH.beat]);
      if (beat !== lastBeat) {
        if (lastBeat >= 0 && beat > lastBeat && ui.pressure >= 4 && ui.started) haptics.play('pressure');
        lastBeat = beat;
      }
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
      if (ui.chipA !== rep[RH.chipA] && rep[RH.chipA] >= 0) ui.chipA = rep[RH.chipA];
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
          // Population limit: a dull tick instead of the object.
          const ws = worldSize(innerWidth, innerHeight);
          writer.tick(0.5, d[off + EF.x], ws.w, ws.h, 1);
          break;
        }
        case Evt.fault:
          if (d[off + EF.a] === 5) showFault('audio');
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
    clearFault: () => void (ui.fault = null),
    toggleDeck: () => void (ui.deckOpen = !ui.deckOpen),
    setXRay,
    setSettings: applySettings,
    destroy: () => {
      cancelAnimationFrame(raf);
      unsub?.();
      mq?.removeEventListener?.('change', onMq);
      void unmount(app);
    },
  };
}
