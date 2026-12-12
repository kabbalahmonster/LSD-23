/**
 * DOM adapter for the void canvas (22 "Rules that override everything else").
 *
 * - `touch-action: none`; no context menu, selection, double-tap zoom or pull-to-refresh.
 * - Every pointer-down plays a Contact Tick (touch ring) and writes touch state (triple buffer)
 *   synchronously, before the gesture is known, so the renderer can glow on the very next frame.
 * - Gestures become Intents in the `intents` ring (layout IF; time = audio frame or −1).
 * - Hit-tests use the latest `snapMain` snapshot.
 * - Desktop keys (keys.ts) and wheel are attached here too; right-drag makes a String.
 * - Navigation (navigation.ts; 26, N1), when a `camera` is given: Map mode (M), Home, desktop right/middle-drag
 *   and wheel on empty space. It sees each press first; what it takes never reaches the recogniser. Every Intent
 *   leaves in world su (the writer converts through the camera), and the hit test reads the snapshot moved into
 *   screen su through the camera. The camera is advanced and published (camRender, camSim) every frame it moves.
 * - Gamepad (gamepad.ts): polled each frame once a pad connects; its two fingers go through the same recogniser.
 * - MIDI in (midi.ts): off until `setOptions({ midi: true })` (the Settings toggle), which asks the browser.
 * - Tilt (tilt.ts): listens while the Gravity law is Tilt; iOS permission on the next user gesture.
 */
import type { Channels } from '../app/channels';
import { Intent, SH, TS, TOUCH_STATE_MAX, SNAP_SIZE } from '../core/protocol';
import type { Camera } from '../core/camera';
import { viewSnapshot } from '../core/view';
import { Navigator, CameraPublisher } from './navigation';
import { worldSize } from '../core/units';
import { Recognizer, TouchVis, Phase, type GestureSink } from './recognizer';
import { KeyController, KEY_MAP, type HoverInfo } from './keys';
import { hitTestSnapshot, newHit, type Hit } from './hittest';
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
  /** Map mode turned on or off (MAP key, M). */
  map?(on: boolean): void;
  /** The field opened (first navigation, or a Cartridge with an open field). */
  fieldOpened?(): void;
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
  /**
   * The camera onto the field (26, N1). Given: navigation is on, Intents leave in world su, and the camera is
   * published to `channels.camRender` and `channels.camSim`. Omitted (labs, previews): exactly as before.
   */
  camera?: Camera;
}

export interface InputController {
  readonly writer: IntentWriter;
  readonly recognizer: Recognizer;
  readonly keys: KeyController;
  readonly haptics: Haptics;
  readonly gamepad: GamepadInput;
  readonly midi: MidiInput;
  /** Navigation (Map mode, Home, the field), when a camera was given. */
  readonly nav: Navigator | null;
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

/** A trackpad pinch (ctrl+wheel) sends small deltas: in Map mode it zooms this much faster than the wheel. */
const TRACKPAD_PINCH = 6;

export function attachInput(canvas: HTMLElement, channels: Channels, opts: InputOptions = {}): InputController {
  const writer = opts.writer ?? new IntentWriter(channels.intents, channels.touch, channels.clock);
  const camera = opts.camera ?? null;
  if (camera) writer.camera = camera;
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
  // The hit test speaks screen su: with an open field it reads the snapshot moved through the camera (scale =
  // zoom), recomputed only when the snapshot or the camera changed.
  const viewSnap = camera ? new Float64Array(SNAP_SIZE) : null;
  let viewSeq = -1;
  let viewCam = -1;
  const hitSnapshot = (): Float64Array | null => {
    const s = snapshot();
    if (!s || !camera || !viewSnap || !camera.open) return s;
    if (s[SH.seq] !== viewSeq || publisher!.version !== viewCam) {
      viewSnapshot(s, viewSnap, camera, camera.zoom);
      viewSeq = s[SH.seq];
      viewCam = publisher!.version;
    }
    return viewSnap;
  };
  const hitTest = (x: number, y: number, out: Hit): boolean => {
    const s = hitSnapshot();
    return !!s && hitTestSnapshot(s, x, y, cssW, cssH, out, camera && camera.open ? camera.zoom : 1);
  };
  const navHit = newHit();
  const overObject = (x: number, y: number): boolean => hitTest(x, y, navHit);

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
    { width: cssW, height: cssH, hitTest, snapshot, nextHandle: writer.nextHandle, captureBars: () => captureFn(), camera: () => camera },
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

  // ── navigation (26, N1) ──
  const nav = camera
    ? new Navigator(camera, writer, {
        map: (on) => call('map', on),
        opened: () => call('fieldOpened'),
      })
    : null;
  const publisher = camera ? new CameraPublisher([channels.camRender, channels.camSim]) : null;
  if (camera) publisher!.publish(camera, true);
  /** Desktop keys that make matter: swallowed while Map mode is lit (26: no matter until you leave it). */
  const MATTER_KEYS = new Set<string>(['pulse', 'sparks', 'mass', 'stream', 'pulsar', 'string', 'void']);
  /**
   * Navigation keys (26): M toggles Map mode, Home goes Home; while Map mode is lit the matter keys are swallowed.
   * `,` and `.` are kept for rotation (N2). Returns true when the key was navigation's.
   */
  const navKey = (e: KeyboardEvent): boolean => {
    if (!nav || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.code === 'KeyM') {
      if (!e.repeat) nav.toggleMap();
      return true;
    }
    // A focused control that used Home itself (a slider going to its minimum) keeps it.
    if (e.code === 'Home') {
      if (e.defaultPrevented) return false;
      nav.home();
      return true;
    }
    const action = (KEY_MAP as Record<string, string>)[e.code];
    return nav.map && action !== undefined && MATTER_KEYS.has(action);
  };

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
    const mouse = e.pointerType === 'mouse';
    // Navigation sees the press first: Map mode takes every press; a right/middle press on empty space pans.
    if (nav && (nav.map || (mouse && (e.button === 1 || e.button === 2))) && nav.wantsDown(mouse, e.button, !nav.map && overObject(x, y))) {
      nav.down(e.pointerId, x, y, e.timeStamp);
      first(x, y);
      call('activity', x, y);
      return;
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
    if (nav?.move(e.pointerId, x, y, e.timeStamp)) return;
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
    if (nav?.up(e.pointerId, x, y, e.timeStamp)) {
      call('activation');
      return;
    }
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
    if (nav?.cancel(e.pointerId, e.timeStamp)) return;
    if (rightDrag && rightDrag.id === e.pointerId) rightDrag = null;
    rec.cancel(e.pointerId, e.timeStamp);
    writeTouchState();
  };

  const prevent = (e: Event): void => e.preventDefault();
  const onWheel = (e: WheelEvent): void => {
    const { x, y } = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (nav && !paused) {
      // Map mode: the wheel (and a trackpad pinch, which arrives as ctrl+wheel) zooms anywhere. Otherwise the
      // plain wheel on empty space zooms; on an object it keeps its meaning (keys.wheel).
      const zoomed = nav.map ? nav.wheel(x, y, e.ctrlKey ? dy * TRACKPAD_PINCH : dy, e.timeStamp, false) : !e.ctrlKey && nav.wheel(x, y, dy, e.timeStamp, overObject(x, y));
      if (zoomed) {
        e.preventDefault();
        first(x, y);
        return;
      }
    }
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
    if (nav && !paused && navKey(e)) {
      e.preventDefault();
      first(-1, -1);
      call('activity', -1, -1);
      tilt.activation();
      call('activation');
      return;
    }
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
    nav?.releaseAll();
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
    camera?.setScreen(cssW, cssH);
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
  let lastT = -1;
  const frame = (): void => {
    const t = performance.now();
    if (nav && camera) {
      nav.tick(t, lastT >= 0 ? (t - lastT) / 1000 : 0);
      publisher!.publish(camera);
    }
    lastT = t;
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
    nav,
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
      if (o.paused !== undefined) {
        paused = o.paused;
        if (nav) nav.paused = o.paused;
      }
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
