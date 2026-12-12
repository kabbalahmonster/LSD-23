/**
 * Desktop map (11-platform-strategy.md, canonical): the mouse says where, the keyboard says what.
 * Keys are physical positions (`KeyboardEvent.code`), so the left-hand cluster stays put on AZERTY
 * and other layouts. Nothing here needs Alt, Ctrl/Cmd or function keys, and no action needs more
 * than one held letter (plus Shift).
 *
 * Pure: driven by keyDown/keyUp/mouse/wheel/tick with explicit times; emits Intents via a sink.
 */
import { Intent, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_MAX_OBJECTS } from '../core/protocol';
import { Kind } from '../core/types';
import { degreeFromY, ringSpacing } from '../core/units';
import { G } from './params';
import { Ptr, TouchVis } from './recognizer';
import { type Hit, type HitTest, newHit, isGrabbable, findObject } from './hittest';
import { wrap, type CameraState } from '../core/camera';

export interface KeySink {
  intent(code: number, handle: number, a?: number, b?: number, c?: number, d?: number, e?: number, f?: number): void;
}

export interface KeyEnv {
  width: number;
  height: number;
  hitTest?: HitTest;
  /** Latest World snapshot (for number-row order, wheel values, hold state, hover). */
  snapshot?: () => Float64Array | null;
  nextHandle: () => number;
  /** Bars for Capture Next (C held). */
  captureBars?: () => number;
  /** The live camera (26, N1): the hover preview reads pitch and beat from the WORLD under the cursor. */
  camera?: () => CameraState | null;
}

export interface KeyCallbacks {
  toggleDeck?(): void;
  xray?(): void;
  /** Toggle Bare view. */
  bare?(): void;
  /** I: the object under the cursor (id −1 = nothing there). */
  inspect?(id: number, kind: number, xPx: number, yPx: number): void;
  rolled?(scope: number): void;
  /** Space held: the touch recogniser ignores new gestures meanwhile. */
  crunch?(held: boolean): void;
  /** Shift held: ignore Beat Ring snap. */
  noSnap?(held: boolean): void;
  hover?(info: HoverInfo | null): void;
  /** V: cycle the energy for new Streams (27). */
  energy?(): void;
  /** P: full pause (world, clock and sound). */
  pause?(): void;
  /** While this is true every key but P is swallowed, so nothing queues up to fire on resume. */
  paused?(): boolean;
}

/** What the cursor is over (desktop hover preview). */
export interface HoverInfo {
  /** The cursor in screen su (where the preview is drawn). */
  xSu: number;
  ySu: number;
  /** Scale degree from the WORLD height under the cursor (20 §1; 26: pitch stays with world height). */
  degree: number;
  /** Beat position in the bar (0 ≤ beat < beatsPerBar) from the nearest Pulsar, or −1. */
  beat: number;
  /** Bars out from that Pulsar (distance / 0.5 su). */
  bars: number;
  pulsarId: number;
  /** Object under the cursor, or −1. */
  objectId: number;
  objectKind: number;
}

/** Canonical key map: `event.code` → action. */
export const KEY_MAP = {
  KeyA: 'pulse',
  KeyS: 'sparks',
  KeyD: 'mass',
  KeyF: 'stream',
  KeyG: 'pulsar',
  KeyW: 'string',
  KeyE: 'void',
  Space: 'crunch',
  ShiftLeft: 'noSnap',
  ShiftRight: 'noSnap',
  Backquote: 'deck',
  KeyC: 'capture',
  KeyH: 'hold',
  KeyZ: 'dice',
  KeyR: 'reseat',
  KeyQ: 'panic',
  KeyX: 'xray',
  KeyB: 'bare',
  KeyI: 'inspect',
  /** Stream energy for new Streams: cycles Plasma → Fire → Lightning → Acid (27; the ENERGY key's twin, D33). */
  KeyV: 'energy',
  /** Full pause: world, clock and sound (owner, Session 7). The PAUSE key's twin (D33). */
  KeyP: 'pause',
  Digit1: 'strike',
  Digit2: 'strike',
  Digit3: 'strike',
  Digit4: 'strike',
  Digit5: 'strike',
  Digit6: 'strike',
  Digit7: 'strike',
  Digit8: 'strike',
  Digit9: 'strike',
  Digit0: 'strike',
} as const;
export type KeyAction = (typeof KEY_MAP)[keyof typeof KEY_MAP];

export const KEY_PARAMS = {
  captureHoldMs: 450,
  holdDoubleMs: 400,
  wheelStep: 100,
  pinchIdleMs: 250,
  pinchSuPerDelta: 0.0008,
  massWheelStep: 0.06,
  tensionWheelStep: 0.05,
  minStringPx: 8,
  sparkCount: 4,
} as const;

const vel = { vx: 0, vy: 0, speed: 0 };
const hit: Hit = newHit();

export class KeyController {
  private cursor = new Ptr();
  private cx: number;
  private cy: number;
  private cursorKnown = false;
  private held = new Map<string, { t: number; handle: number; x: number; y: number; r: number; fired: boolean; sentR: number }>();
  private lastHoldPress = -1e9;
  private wheelAcc = 0;
  private wheelTarget = -1;
  private pinch: { handle: number; r: number; lastT: number; x: number; y: number } | null = null;

  constructor(
    private sink: KeySink,
    private env: KeyEnv,
    private cb: KeyCallbacks = {},
  ) {
    this.cx = env.width / 2;
    this.cy = env.height / 2;
    this.cursor.id = 0;
  }

  setView(w: number, h: number): void {
    this.env.width = w;
    this.env.height = h;
    if (!this.cursorKnown) {
      this.cx = w / 2;
      this.cy = h / 2;
    }
  }

  private short(): number {
    return Math.max(1, Math.min(this.env.width, this.env.height));
  }
  private sx(px: number): number {
    return (px - this.env.width / 2) / this.short();
  }
  private sy(py: number): number {
    return (this.env.height / 2 - py) / this.short();
  }
  private emit(code: number, h: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.sink.intent(code, h, a, b, c, d, e, f);
  }

  /** Handles a key press. Returns true if the key is ours (caller should preventDefault). */
  keyDown(code: string, t: number, repeat = false, mods: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {}): boolean {
    if (mods.ctrl || mods.alt || mods.meta) return false;
    const action = (KEY_MAP as Record<string, KeyAction>)[code];
    if (!action) return false;
    if (this.cb.paused?.() && action !== 'pause') return true;
    if (repeat || this.held.has(code)) return true;
    const x = this.cx;
    const y = this.cy;
    const h = this.env.nextHandle();
    const rec = { t, handle: h, x, y, r: 0, fired: false, sentR: 0 };
    switch (action) {
      case 'pulse':
        this.emit(Intent.createPulse, h, this.sx(x), this.sy(y), 1);
        return true;
      case 'sparks': {
        this.cursor.velocity(vel);
        let vx = vel.vx * G.throwSuPerPx;
        let vy = -vel.vy * G.throwSuPerPx;
        if (vel.speed < 50) {
          vx = 0;
          vy = 0.3;
        }
        this.emit(Intent.createSparks, h, this.sx(x), this.sy(y), vx, vy, KEY_PARAMS.sparkCount);
        return true;
      }
      case 'mass':
        rec.r = rec.sentR = G.massR0;
        this.emit(Intent.beginMass, h, this.sx(x), this.sy(y), rec.r);
        break;
      case 'stream':
        this.emit(Intent.beginStream, h, this.sx(x), this.sy(y));
        break;
      case 'pulsar':
        this.emit(Intent.createPulsar, h, this.sx(x), this.sy(y), -1);
        return true;
      case 'string':
        break;
      case 'void':
        rec.r = rec.sentR = G.voidR0;
        this.emit(Intent.beginVoid, h, this.sx(x), this.sy(y), rec.r);
        break;
      case 'crunch':
        this.emit(Intent.beginCrunch, h);
        this.cb.crunch?.(true);
        break;
      case 'noSnap':
        this.cb.noSnap?.(true);
        break;
      case 'deck':
        this.cb.toggleDeck?.();
        return true;
      case 'capture':
        break;
      case 'hold':
        this.pressHold(h, t);
        return true;
      case 'dice':
        this.emit(Intent.roll, h, 0);
        this.cb.rolled?.(0);
        return true;
      case 'reseat':
        this.emit(Intent.reseat, h);
        return true;
      case 'panic':
        this.emit(Intent.panic, h);
        return true;
      case 'xray':
        this.cb.xray?.();
        return true;
      case 'bare':
        this.cb.bare?.();
        return true;
      case 'inspect':
        if (this.env.hitTest?.(x, y, hit) && !hit.dial) this.cb.inspect?.(hit.id, hit.kind, x, y);
        else this.cb.inspect?.(-1, -1, x, y);
        return true;
      case 'energy':
        this.cb.energy?.();
        return true;
      case 'pause':
        this.cb.pause?.();
        return true;
      case 'strike':
        this.strikeNth(code === 'Digit0' ? 9 : Number(code.slice(5)) - 1, h);
        return true;
    }
    this.held.set(code, rec);
    return true;
  }

  keyUp(code: string, t: number): boolean {
    const action = (KEY_MAP as Record<string, KeyAction>)[code];
    const rec = this.held.get(code);
    if (!action || !rec) return !!action;
    this.held.delete(code);
    this.tick(t);
    const x = this.cx;
    const y = this.cy;
    switch (action) {
      case 'mass': {
        this.cursor.velocity(vel);
        const thrown = vel.speed >= G.throwPxPerS;
        this.emit(Intent.releaseMass, rec.handle, this.sx(x), this.sy(y), rec.r, thrown ? vel.vx * G.throwSuPerPx : 0, thrown ? -vel.vy * G.throwSuPerPx : 0, this.shiftHeld() ? 1 : 0);
        break;
      }
      case 'stream':
        this.emit(Intent.extendStream, rec.handle, this.sx(x), this.sy(y));
        this.emit(Intent.endStream, rec.handle, this.sx(x), this.sy(y));
        break;
      case 'string':
        if (Math.hypot(x - rec.x, y - rec.y) >= KEY_PARAMS.minStringPx) this.emit(Intent.createString, rec.handle, this.sx(rec.x), this.sy(rec.y), this.sx(x), this.sy(y));
        break;
      case 'void':
        this.emit(Intent.endVoid, rec.handle, this.sx(x), this.sy(y), rec.r);
        break;
      case 'crunch':
        this.emit(Intent.releaseCrunch, rec.handle);
        this.cb.crunch?.(false);
        break;
      case 'noSnap':
        if (!this.shiftHeld()) this.cb.noSnap?.(false);
        break;
      case 'capture':
        if (!rec.fired) this.emit(Intent.captureBars, rec.handle, this.env.captureBars?.() ?? 0, 0);
        break;
      default:
        break;
    }
    return true;
  }

  /** Is this key held down as one of ours (pressed while the world had it)? */
  isHeld(code: string): boolean {
    return this.held.has(code);
  }

  /** Release everything (window blur). */
  releaseAll(t: number): void {
    for (const code of [...this.held.keys()]) this.keyUp(code, t);
  }

  private shiftHeld(): boolean {
    return this.held.has('ShiftLeft') || this.held.has('ShiftRight');
  }

  /** Cursor moved (px). Feeds velocity, held-key matter and the hover preview. */
  mouseMove(x: number, y: number, t: number, buttons = 0): void {
    this.cx = x;
    this.cy = y;
    this.cursorKnown = true;
    this.cursor.addSample(x, y, t);
    for (const [code, rec] of this.held) {
      const action = (KEY_MAP as Record<string, KeyAction>)[code];
      if (action === 'mass') this.emit(Intent.growMass, rec.handle, this.sx(x), this.sy(y), rec.r);
      else if (action === 'void') this.emit(Intent.growVoid, rec.handle, this.sx(x), this.sy(y), rec.r);
      else if (action === 'stream' && Math.abs(x - rec.x) + Math.abs(y - rec.y) >= G.extendMinPx) {
        rec.x = x;
        rec.y = y;
        this.emit(Intent.extendStream, rec.handle, this.sx(x), this.sy(y));
      }
    }
    if (this.cb.hover) this.cb.hover(buttons === 0 ? this.hover() : null);
  }

  mouseLeave(): void {
    this.cb.hover?.(null);
  }

  /** Wheel over the void. Returns true if consumed (caller should preventDefault). */
  wheel(x: number, y: number, deltaY: number, ctrl: boolean, t: number): boolean {
    this.cx = x;
    this.cy = y;
    if (ctrl) {
      // Trackpad pinch arrives as ctrl+wheel. Pinching in (positive deltaY) grows a Void.
      if (!this.pinch) {
        if (deltaY <= 0) return true;
        const h = this.env.nextHandle();
        this.pinch = { handle: h, r: G.voidR0, lastT: t, x, y };
        this.emit(Intent.beginVoid, h, this.sx(x), this.sy(y), G.voidR0);
      }
      const p = this.pinch;
      p.lastT = t;
      p.x = x;
      p.y = y;
      if (deltaY > 0) p.r = Math.min(G.voidR1, p.r + deltaY * KEY_PARAMS.pinchSuPerDelta);
      this.emit(Intent.growVoid, p.handle, this.sx(x), this.sy(y), p.r);
      return true;
    }
    if (!this.env.hitTest || !this.env.hitTest(x, y, hit) || hit.dial) {
      this.wheelAcc = 0;
      this.wheelTarget = -1;
      return false; // over nothing: nothing happens (and the page may scroll, which it can't)
    }
    if (hit.id !== this.wheelTarget) {
      this.wheelTarget = hit.id;
      this.wheelAcc = 0;
    }
    this.wheelAcc += deltaY;
    const steps = Math.trunc(this.wheelAcc / KEY_PARAMS.wheelStep);
    if (steps === 0) return true;
    this.wheelAcc -= steps * KEY_PARAMS.wheelStep;
    const up = -steps; // wheel up (negative deltaY) raises the value
    const h = this.env.nextHandle();
    const snap = this.env.snapshot?.() ?? null;
    const o = snap ? findObject(snap, hit.id) : -1;
    switch (hit.kind) {
      case Kind.Pulsar:
        this.emit(Intent.dialPulsar, h, hit.id, up);
        break;
      case Kind.Mass:
      case Kind.Void: {
        const r0 = o >= 0 ? snap![o + OF.radius] : hit.radiusPx / (this.short() * (this.env.camera?.()?.zoom ?? 1));
        const r = Math.min(G.massR1, Math.max(G.massR0, r0 * (1 + up * KEY_PARAMS.massWheelStep)));
        this.emit(Intent.setObjectValue, h, hit.id, 2, r);
        break;
      }
      case Kind.String: {
        const t0 = o >= 0 ? snap![o + OE.string.tension] : 0.5;
        this.emit(Intent.setObjectValue, h, hit.id, 3, Math.min(1, Math.max(0, t0 + up * KEY_PARAMS.tensionWheelStep)));
        break;
      }
      default:
        break;
    }
    void t;
    return true;
  }

  /** Time-based updates: held D/E growth, C hold-to-arm, trackpad pinch end. */
  tick(t: number): void {
    for (const [code, rec] of this.held) {
      const action = (KEY_MAP as Record<string, KeyAction>)[code];
      if (action === 'mass') {
        const k = Math.min(1, Math.max(0, (t - rec.t) / G.massGrowMs));
        rec.r = G.massR0 + (G.massR1 - G.massR0) * k;
        if (rec.r - rec.sentR >= G.growMinSu) {
          rec.sentR = rec.r;
          this.emit(Intent.growMass, rec.handle, this.sx(this.cx), this.sy(this.cy), rec.r);
        }
      } else if (action === 'void') {
        const k = Math.min(1, Math.max(0, (t - rec.t) / G.voidGrowMs));
        rec.r = G.voidR0 + (G.voidR1 - G.voidR0) * k;
        if (rec.r - rec.sentR >= G.growMinSu) {
          rec.sentR = rec.r;
          this.emit(Intent.growVoid, rec.handle, this.sx(this.cx), this.sy(this.cy), rec.r);
        }
      } else if (action === 'capture' && !rec.fired && t - rec.t >= KEY_PARAMS.captureHoldMs) {
        rec.fired = true;
        this.emit(Intent.captureBars, rec.handle, this.env.captureBars?.() ?? 4, 1);
      }
    }
    if (this.pinch && t - this.pinch.lastT >= KEY_PARAMS.pinchIdleMs) {
      const p = this.pinch;
      this.emit(Intent.endVoid, p.handle, this.sx(p.x), this.sy(p.y), p.r);
      this.pinch = null;
    }
  }

  private pressHold(h: number, t: number): void {
    if (this.lastHoldWasHold && t - this.lastHoldPress <= KEY_PARAMS.holdDoubleMs) {
      // Pressed twice: full stop.
      this.emit(Intent.stopAll, h);
      this.localHold = 2;
      this.lastHoldWasHold = false;
      return;
    }
    this.lastHoldPress = t;
    const snap = this.env.snapshot?.() ?? null;
    const state = snap && snap[SH.seq] > 0 ? snap[SH.hold] | 0 : this.localHold;
    if (state === 0) {
      this.emit(Intent.hold, h);
      this.localHold = 1;
      this.lastHoldWasHold = true;
    } else {
      this.emit(Intent.releaseHold, h);
      this.localHold = 0;
      this.lastHoldWasHold = false;
    }
  }
  private localHold = 0;
  private lastHoldWasHold = false;

  private strikeNth(n: number, h: number): void {
    const snap = this.env.snapshot?.() ?? null;
    if (!snap) return;
    const ids = grabbableInCreationOrder(snap);
    if (n < ids.length) this.emit(Intent.strikeObject, h, ids[n], 0.85);
  }

  /** Hover preview at the current cursor. */
  hover(): HoverInfo {
    const snap = this.env.snapshot?.() ?? null;
    return hoverInfo(snap, this.cx, this.cy, this.env.width, this.env.height, this.env.hitTest, this.env.camera?.() ?? null);
  }

  /** Held keys that should glow like fingers (for touch state). */
  forEachVirtual(cb: (id: number, xPx: number, yPx: number, downMs: number, state: number, radius: number) => void): void {
    let i = 0;
    for (const [code, rec] of this.held) {
      const action = (KEY_MAP as Record<string, KeyAction>)[code];
      if (action === 'mass' || action === 'void') cb(1000 + i, this.cx, this.cy, rec.t, TouchVis.charging, rec.r);
      else if (action === 'stream') cb(1000 + i, this.cx, this.cy, rec.t, TouchVis.moving, 0);
      else if (action === 'string') cb(1000 + i, rec.x, rec.y, rec.t, TouchVis.two, 0);
      i++;
    }
  }
}

/** Grabbable object ids in creation order (ids ascend with creation). */
export function grabbableInCreationOrder(snap: Float64Array): number[] {
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    if (isGrabbable(snap[o + OF.kind]) && snap[o + OF.kind] !== Kind.Visitor) ids.push(snap[o + OF.id]);
  }
  return ids.sort((a, b) => a - b);
}

const hoverHit = newHit();

/**
 * Pitch degree and beat position under a point (desktop hover preview). `snap` is the World snapshot (world su);
 * with an open-field `cam`, the point is moved into the world first and distances go the short way round.
 */
export function hoverInfo(snap: Float64Array | null, xPx: number, yPx: number, w: number, h: number, hitTest?: HitTest, cam: CameraState | null = null): HoverInfo {
  const short = Math.max(1, Math.min(w, h));
  const xSu = (xPx - w / 2) / short;
  const ySu = (h / 2 - yPx) / short;
  const open = !!cam && cam.tiles > 1;
  const fw = open ? cam!.fieldW : 0;
  const fh = open ? cam!.fieldH : 0;
  // World point under the cursor (identity while the field is closed).
  const wx = open ? wrap(cam!.x + xSu / cam!.zoom, fw) : xSu;
  const wy = open ? wrap(cam!.y + ySu / cam!.zoom, fh) : ySu;
  const dxy = (ax: number, ay: number): number => (open ? Math.hypot(wrap(ax - wx, fw), wrap(ay - wy, fh)) : Math.hypot(ax - wx, ay - wy));
  const info: HoverInfo = { xSu, ySu, degree: degreeFromY(wy), beat: -1, bars: 0, pulsarId: -1, objectId: -1, objectKind: -1 };
  if (hitTest && hitTest(xPx, yPx, hoverHit) && !hoverHit.dial) {
    info.objectId = hoverHit.id;
    info.objectKind = hoverHit.kind;
  }
  if (!snap) return info;
  const bpb = snap[SH.beatsPerBar] || 4;
  const spacing = ringSpacing(bpb, snap[SH.timeMul] || 1);
  const anchor = snap[SH.anchorId];
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  let best = Infinity;
  let bx = 0;
  let by = 0;
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    if (snap[o + OF.kind] !== Kind.Pulsar) continue;
    const d = dxy(snap[o + OF.x], snap[o + OF.y]) - (snap[o + OF.id] === anchor ? 1e-6 : 0);
    if (d < best) {
      best = d;
      info.pulsarId = snap[o + OF.id];
      bx = snap[o + OF.x];
      by = snap[o + OF.y];
    }
  }
  if (info.pulsarId >= 0) {
    const d = dxy(bx, by);
    const beats = d / spacing;
    info.beat = beats % bpb;
    info.bars = beats / bpb;
  }
  return info;
}
