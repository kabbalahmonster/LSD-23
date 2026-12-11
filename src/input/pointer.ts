/**
 * DOM adapter for the void canvas (22 "Rules that override everything else").
 *
 * - `touch-action: none`; no context menu, selection, double-tap zoom or pull-to-refresh.
 * - Every pointer-down plays a Contact Tick (touch ring) and writes touch state (triple buffer)
 *   synchronously, before the gesture is known, so the renderer can glow on the very next frame.
 * - Gestures become Intents in the `intents` ring (layout IF; time = audio frame or −1).
 * - Hit-tests use the latest `snapMain` snapshot.
 * - Desktop keys (keys.ts) and wheel are attached here too; right-drag makes a String.
 * - Gamepad (gamepad.ts): polled each frame once a pad connects; its two fingers go through the same recogniser.
 * - MIDI in (midi.ts): off until `setOptions({ midi: true })` (the Settings toggle), which asks the browser.
 * - Tilt (tilt.ts): listens while the Gravity law is Tilt; iOS permission on the next user gesture.
 */
import type { Channels } from '../app/channels';
import { Intent, SH, TS, TOUCH_STATE_MAX } from '../core/protocol';
import { worldSize } from '../core/units';
import { Recognizer, TouchVis, Phase, type GestureSink } from './recognizer';
import { KeyController, type HoverInfo } from './keys';
import { hitTestSnapshot, type Hit } from './hittest';
import { IntentWriter } from './intents';
import { keyGoesToElement, releaseUiFocus, focusTracker } from './focus';
import { createHaptics, type Haptics } from './haptics';
import { GamepadInput } from './gamepad';
import { MidiInput } from './midi';
import { tilt } from './tilt';
import { Gravity } from '../core/types';

/** Optional hooks. Every member may also be added later with `subscribe`. */
export interface InputListener {
  /** First pointer-down or key press ever: resume audio, request fullscreen + wake lock here. */
  firstTouch?(xPx: number, yPx: number): void;
  /**
   * Called on every pointer-up and key-down (user-activation events on all browsers; touch
   * pointer-down does not grant activation everywhere). Retry audio resume here if needed.
   */
  activation?(): void;
  /** Any touch on the void (wakes the corner glyphs). */
  activity?(xPx: number, yPx: number): void;
  inspect?(objectId: number, kind: number, xPx: number, yPx: number): void;
  hover?(info: HoverInfo | null): void;
  toggleDeck?(): void;
  xray?(): void;
  bare?(): void;
  /** The Dice key rolled (the UI offers Undo). */
  rolled?(scope: number): void;
  /** V: cycle the energy for new Streams (27). */
  energy?(): void;
  /** P: full pause toggled from the keyboard. */
  pause?(): void;
}

export interface InputOptions extends InputListener {
  oneFinger?: boolean;
  haptics?: boolean | Haptics;
  /** Share one writer between input and UI (keeps the rings single-producer). */
  writer?: IntentWriter;
  /** Bars for Capture Next (C held). */
  captureBars?: () => number;
  /** Where to listen for keys (default window). */
  keyTarget?: Window | HTMLElement;
}

export interface InputController {
  readonly writer: IntentWriter;
  readonly recognizer: Recognizer;
  readonly keys: KeyController;
  readonly haptics: Haptics;
  readonly gamepad: GamepadInput;
  readonly midi: MidiInput;
  /** Send an Intent from UI code: send(Intent.setMacro, macroId, value). */
  send(code: number, ...payload: number[]): void;
  /** One-Finger Mode: arm the next touch(es). 1 String, 2 Void, 0 disarm. */
  arm(kind: 0 | 1 | 2): void;
  /** Action Row Crunch button: hold/release. */
  setCrunchHeld(held: boolean): void;
  setOptions(o: { oneFinger?: boolean; haptics?: boolean; captureBars?: () => number; midi?: boolean; paused?: boolean }): void;
  subscribe(l: InputListener): () => void;
  /** Latest snapshot frame, or null before the Sim has published one. */
  snapshot(): Float64Array | null;
  /** Re-read the canvas size (also automatic via ResizeObserver). */
  resize(): void;
  detach(): void;
}

export function attachInput(canvas: HTMLElement, channels: Channels, opts: InputOptions = {}): InputController {
  const writer = opts.writer ?? new IntentWriter(channels.intents, channels.touch, channels.clock);
  const haptics: Haptics = typeof opts.haptics === 'object' ? opts.haptics : createHaptics({ enabled: opts.haptics !== false });
  const listeners: InputListener[] = [opts];
  const call = <K extends keyof InputListener>(k: K, ...args: Parameters<NonNullable<InputListener[K]>>): void => {
    for (const l of listeners) (l[k] as ((...a: unknown[]) => void) | undefined)?.(...args);
  };

  let rect = canvas.getBoundingClientRect();
  let cssW = Math.max(1, rect.width);
  let cssH = Math.max(1, rect.height);
  let world = worldSize(cssW, cssH);
  let started = false;

  const snapshot = (): Float64Array | null => {
    const s = channels.snapMain.read();
    return s[SH.seq] > 0 ? s : null;
  };
  const hitTest = (x: number, y: number, out: Hit): boolean => {
    const s = snapshot();
    return !!s && hitTestSnapshot(s, x, y, cssW, cssH, out);
  };

  const first = (x: number, y: number): void => {
    if (started) return;
    started = true;
    call('firstTouch', x, y);
  };

  const sink: GestureSink = {
    intent: (code, h, a, b, c, d, e, f) => void writer.write(code, h, a, b, c, d, e, f),
    contact: (_id, x, y, strength) => {
      // Rule 2 of the 12: the finger is never late. Tick + glow first, everything else after.
      writer.tick(strength, rec.sx(x), world.w, world.h, 0);
      haptics.play('contact');
      first(x, y);
      call('activity', x, y);
    },
    inspect: (id, kind, x, y) => call('inspect', id, kind, x, y),
  };

  let captureFn: () => number = opts.captureBars ?? (() => 4);
  const rec = new Recognizer(sink, { width: cssW, height: cssH, hitTest, nextHandle: writer.nextHandle });
  const keys = new KeyController(
    sink,
    { width: cssW, height: cssH, hitTest, snapshot, nextHandle: writer.nextHandle, captureBars: () => captureFn() },
    {
      toggleDeck: () => call('toggleDeck'),
      xray: () => call('xray'),
      bare: () => call('bare'),
      inspect: (id, kind, x, y) => call('inspect', id, kind, x, y),
      rolled: (sc) => call('rolled', sc),
      crunch: (h) => (rec.externalCrunch = h || buttonCrunch),
      noSnap: (h) => (rec.noSnap = h),
      hover: (i) => call('hover', i),
      energy: () => call('energy'),
      pause: () => call('pause'),
      paused: () => paused,
    },
  );
  /** Full pause: the void takes no gestures, so nothing queues to fire on resume. */
  let paused = false;
  let buttonCrunch = false;

  // ── external controllers (all Intents a finger can already send: rule 11) ──
  const activityAt = (): void => {
    first(-1, -1);
    call('activity', -1, -1);
  };
  const gamepad = new GamepadInput(
    rec,
    {
      intent: (code, h, a, b, c, d, e, f) => void writer.write(code, h, a, b, c, d, e, f),
      nextHandle: writer.nextHandle,
      snapshot,
      captureBars: () => captureFn(),
      toggleDeck: () => call('toggleDeck'),
      crunch: (h) => (rec.externalCrunch = h || buttonCrunch),
      activity: activityAt,
    },
    cssW,
    cssH,
    canvas.parentElement,
  );
  const midi = new MidiInput({
    intent: (code, h, a, b, c, d, e, f) => void writer.write(code, h, a, b, c, d, e, f),
    nextHandle: writer.nextHandle,
    snapshot,
    world: () => world,
    activity: activityAt,
  });
  tilt.attach({ intent: (code, h, a, b, c) => void writer.write(code, h, a, b, c) });
  let tiltCheck = 0;

  // ── touch state (Main → Render) ──
  let tsSeq = 0;
  let lastCount = 0;
  const writeTouchState = (): void => {
    const f = channels.touchState.writeFrame();
    let n = 0;
    const put = (id: number, x: number, y: number, downMs: number, state: number, pressure: number, radius: number, target: number): void => {
      if (n >= TOUCH_STATE_MAX) return;
      const o = TS.base + n * TS.stride;
      f[o + TS.id] = id;
      f[o + TS.x] = rec.sx(x);
      f[o + TS.y] = rec.sy(y);
      f[o + TS.downMs] = downMs;
      f[o + TS.state] = state;
      f[o + TS.pressure] = pressure;
      f[o + TS.radius] = radius;
      f[o + TS.targetId] = target;
      n++;
    };
    for (const p of rec.pointers) {
      if (p.phase === Phase.Free) continue;
      put(p.id, p.x, p.y, p.downT, Recognizer.visState(p), p.pressure, Recognizer.visRadius(p), p.hit.id >= 0 && !p.hit.dial ? p.hit.id : -1);
    }
    if (rightDrag) put(-2, rightDrag.x, rightDrag.y, rightDrag.t, TouchVis.two, 0, 0, -1);
    keys.forEachVirtual((id, x, y, t, state, r) => put(id, x, y, t, state, 0, r, -1));
    if (n === 0 && lastCount === 0) return;
    lastCount = n;
    f[TS.seq] = ++tsSeq;
    f[TS.count] = n;
    f[TS.perfMs] = performance.now();
    channels.touchState.publish();
  };

  // ── pointer events ──
  const local = (e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } => ({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  let rightDrag: { id: number; x0: number; y0: number; x: number; y: number; t: number; h: number } | null = null;

  const onDown = (e: PointerEvent): void => {
    e.preventDefault();
    if (paused) return;
    releaseUiFocus();
    const { x, y } = local(e);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
    if (e.pointerType === 'mouse' && e.button === 2) {
      // Right-drag: String from press to release. Still an instant contact.
      sink.contact!(e.pointerId, x, y, 0.7);
      rightDrag = { id: e.pointerId, x0: x, y0: y, x, y, t: e.timeStamp, h: writer.nextHandle() };
      writeTouchState();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    rec.down(e.pointerId, x, y, e.timeStamp, e.pressure);
    writeTouchState();
  };

  const onMove = (e: PointerEvent): void => {
    const { x, y } = local(e);
    if (e.pointerType === 'mouse') keys.mouseMove(x, y, e.timeStamp, e.buttons);
    if (rightDrag && rightDrag.id === e.pointerId) {
      rightDrag.x = x;
      rightDrag.y = y;
      writeTouchState();
      return;
    }
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (list && list.length > 1) {
      for (const c of list) {
        const p = local(c);
        rec.move(e.pointerId, p.x, p.y, c.timeStamp, c.pressure);
      }
    } else rec.move(e.pointerId, x, y, e.timeStamp, e.pressure);
    writeTouchState();
  };

  const onUp = (e: PointerEvent): void => {
    const { x, y } = local(e);
    if (rightDrag && rightDrag.id === e.pointerId) {
      const r = rightDrag;
      rightDrag = null;
      if (Math.hypot(x - r.x0, y - r.y0) >= 8) writer.write(Intent.createString, r.h, rec.sx(r.x0), rec.sy(r.y0), rec.sx(x), rec.sy(y));
      writeTouchState();
      call('activation');
      return;
    }
    rec.up(e.pointerId, x, y, e.timeStamp);
    writeTouchState();
    tilt.activation();
    call('activation');
  };

  const onCancel = (e: PointerEvent): void => {
    if (rightDrag && rightDrag.id === e.pointerId) rightDrag = null;
    rec.cancel(e.pointerId, e.timeStamp);
    writeTouchState();
  };

  const prevent = (e: Event): void => e.preventDefault();
  const onWheel = (e: WheelEvent): void => {
    const { x, y } = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (keys.wheel(x, y, dy, e.ctrlKey, e.timeStamp) || e.ctrlKey) e.preventDefault();
  };
  const onLeave = (): void => keys.mouseLeave();

  // ── keys ──
  const keyTarget: Window | HTMLElement = opts.keyTarget ?? window;
  const isEditable = keyGoesToElement;
  const onKeyDown = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    if (isEditable(e.target, e.code)) return;
    // A UI control already acted on this Space/Enter (an Inspector arrow): the world doesn't get it too.
    if (e.defaultPrevented && (e.code === 'Space' || e.code === 'Enter')) return;
    if (e.code === 'Escape') return;
    const handled = keys.keyDown(e.code, e.timeStamp, e.repeat, { ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (handled) {
      e.preventDefault();
      if (!e.repeat && !e.code.startsWith('Shift')) {
        call('activity', -1, -1);
        first(-1, -1);
      }
    }
    tilt.activation();
    call('activation');
    writeTouchState();
  };
  const onKeyUp = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    // A key the focused control owns (Tab, then Space on a button): let its keyup click it.
    if (!keys.isHeld(e.code) && isEditable(e.target, e.code)) return;
    if (keys.keyUp(e.code, e.timeStamp)) e.preventDefault();
    writeTouchState();
  };
  const onBlur = (): void => {
    keys.releaseAll(performance.now());
    gamepad.releaseAll(performance.now());
    writeTouchState();
  };

  // ── styles that keep the browser out of the way ──
  const st = canvas.style as CSSStyleDeclaration & Record<string, string>;
  st.touchAction = 'none';
  st.userSelect = 'none';
  st.webkitUserSelect = 'none';
  st['webkitTouchCallout'] = 'none';
  st['webkitTapHighlightColor'] = 'transparent';
  const docSt = document.documentElement.style;
  const prevOverscroll = docSt.overscrollBehavior;
  docSt.overscrollBehavior = 'none';
  document.body.style.overscrollBehavior = 'none';

  const passiveFalse: AddEventListenerOptions = { passive: false };
  canvas.addEventListener('pointerdown', onDown, passiveFalse);
  canvas.addEventListener('pointermove', onMove, passiveFalse);
  canvas.addEventListener('pointerup', onUp, passiveFalse);
  canvas.addEventListener('pointercancel', onCancel, passiveFalse);
  canvas.addEventListener('lostpointercapture', onCancel as EventListener);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('contextmenu', prevent);
  canvas.addEventListener('selectstart', prevent);
  canvas.addEventListener('dblclick', prevent);
  canvas.addEventListener('touchstart', prevent, passiveFalse);
  canvas.addEventListener('touchmove', prevent, passiveFalse);
  canvas.addEventListener('gesturestart', prevent, passiveFalse);
  canvas.addEventListener('wheel', onWheel, passiveFalse);
  const untrackFocus = focusTracker.install(window);
  keyTarget.addEventListener('keydown', onKeyDown);
  keyTarget.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  const resize = (): void => {
    rect = canvas.getBoundingClientRect();
    cssW = Math.max(1, rect.width);
    cssH = Math.max(1, rect.height);
    world = worldSize(cssW, cssH);
    rec.setView(cssW, cssH);
    keys.setView(cssW, cssH);
    gamepad.mapper.setView(cssW, cssH);
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(canvas);
  window.addEventListener('resize', resize);
  window.addEventListener('scroll', resize, { passive: true });

  // ── time-based transitions: Charging growth, Inspect, Crunch hold, held keys ──
  let raf = 0;
  const frame = (): void => {
    const t = performance.now();
    gamepad.poll(t);
    rec.tick(t);
    keys.tick(t);
    // Tilt listens only while the Gravity law is Tilt (from the panel, a Cartridge, the Dice or a Dimension).
    if ((++tiltCheck & 15) === 0) {
      const s = snapshot();
      if (s) tilt.want((s[SH.gravity] | 0) === Gravity.Tilt);
    }
    if (rec.activeCount() > 0 || rightDrag || lastCount > 0) writeTouchState();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  const controller: InputController = {
    writer,
    recognizer: rec,
    keys,
    haptics,
    gamepad,
    midi,
    send: (code, ...payload) => void writer.send(code, writer.nextHandle(), ...payload),
    arm: (kind) => rec.arm(kind),
    setCrunchHeld: (held) => {
      buttonCrunch = held;
      rec.externalCrunch = held;
      writer.write(held ? Intent.beginCrunch : Intent.releaseCrunch, writer.nextHandle());
    },
    setOptions: (o) => {
      if (o.haptics !== undefined) haptics.enabled = o.haptics;
      if (o.captureBars) captureFn = o.captureBars;
      if (o.oneFinger === false && rec.armed) rec.arm(0);
      if (o.midi !== undefined) midi.enable(o.midi);
      if (o.paused !== undefined) paused = o.paused;
    },
    subscribe: (l) => {
      listeners.push(l);
      return () => {
        const i = listeners.indexOf(l);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    snapshot,
    resize,
    detach: () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      gamepad.detach();
      midi.detach();
      tilt.want(false);
      tilt.attach(null);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onCancel as EventListener);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', prevent);
      canvas.removeEventListener('selectstart', prevent);
      canvas.removeEventListener('dblclick', prevent);
      canvas.removeEventListener('touchstart', prevent);
      canvas.removeEventListener('touchmove', prevent);
      canvas.removeEventListener('gesturestart', prevent);
      canvas.removeEventListener('wheel', onWheel);
      untrackFocus();
      keyTarget.removeEventListener('keydown', onKeyDown);
      keyTarget.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', resize);
      docSt.overscrollBehavior = prevOverscroll;
    },
  };
  return controller;
}
