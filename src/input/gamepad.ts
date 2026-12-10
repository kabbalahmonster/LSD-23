/**
 * Gamepad (11 "External controllers"): "the two sticks act as two fingers, so a String or a pinch works with
 * one controller. The triggers drive Crunch and Heat, and the face buttons create matter."
 *
 * Every result here is already reachable by touch (rule 11): the two fingers go through the SAME gesture
 * recogniser as real fingers (virtual pointer ids PAD_FINGER_L / PAD_FINGER_R), so tap, hold, throw, drag,
 * flick, double-tap, String, pinch and touching objects behave exactly as on glass, with the same numbers. The
 * buttons send the same Intents as the keys and the Action Row. Faster, never more capable.
 *
 * Standard mapping (W3C "standard" layout; other layouts use the same indices, best effort):
 *
 *   Left stick      moves finger L          Right stick     moves finger R
 *   A or LB (hold)  finger L down           RB (hold)       finger R down    (LB + RB together: String / pinch)
 *   X               Sparks at finger L, thrown along the left stick
 *   Y               Pulsar at finger L
 *   B (hold)        Void at finger L, growing while held
 *   LT / RT         Crunch / Heat swell: pulls the macro up from where it is, back on release
 *   Start           Hold (twice: full stop)          Back       Capture (hold: arm Capture Next)
 *   D-pad up        Dice                             D-pad down Big Crunch (hold, release to Bang)
 *   D-pad left      Reseat                           D-pad right the Macro Deck
 *
 * Only the first connected pad plays. Pure: `update(pad, t)` with an explicit time; the DOM polling and the two
 * cursor dots are in `GamepadInput` below.
 */
import { Intent, SH } from '../core/protocol';
import { Macro } from '../core/types';
import { G } from './params';
import { KEY_PARAMS } from './keys';

export const PAD_FINGER_L = 9001;
export const PAD_FINGER_R = 9002;

export const PAD = {
  /** Stick dead zone (radial) and response exponent. */
  deadZone: 0.15,
  curve: 2,
  /** Cursor speed at full deflection, in short sides per second. */
  speed: 1.1,
  /** Trigger below this counts as released. */
  triggerOn: 0.05,
  /** Smallest macro change worth sending. */
  macroStep: 0.01,
  /** Spark throw speed at full deflection (su/s), and straight up when the stick is centred. */
  sparkSu: 0.6,
  sparkIdleUp: 0.3,
  /** Cursors fade this long after the pad was last touched (ms). */
  idleMs: 4000,
} as const;

/** Standard-mapping button indices. */
export const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, L3: 10, R3: 11, Up: 12, Down: 13, Left: 14, Right: 15 } as const;

export interface PadButton {
  pressed: boolean;
  value: number;
}
export interface PadState {
  axes: readonly number[];
  buttons: readonly PadButton[];
}

/** The gesture recogniser's pointer API (Recognizer implements it). */
export interface FingerTarget {
  down(id: number, x: number, y: number, t: number, pressure?: number): void;
  move(id: number, x: number, y: number, t: number, pressure?: number): void;
  up(id: number, x: number, y: number, t: number): void;
  cancel(id: number, t: number): void;
}

export interface PadSink {
  intent(code: number, handle: number, a?: number, b?: number, c?: number, d?: number, e?: number, f?: number): void;
  nextHandle(): number;
  snapshot?(): Float64Array | null;
  captureBars?(): number;
  toggleDeck?(): void;
  /** Big Crunch held from the pad (the recogniser ignores new gestures meanwhile). */
  crunch?(held: boolean): void;
  /** The pad was used (wakes the corner glyphs, counts as the first touch). */
  activity?(): void;
}

/** Stick → cursor velocity in "short sides per second" (dead zone, curve). */
export function stickVelocity(ax: number, ay: number, out = { x: 0, y: 0 }): { x: number; y: number } {
  const x = Number.isFinite(ax) ? ax : 0;
  const y = Number.isFinite(ay) ? ay : 0;
  const m = Math.min(1, Math.hypot(x, y));
  if (m <= PAD.deadZone) {
    out.x = out.y = 0;
    return out;
  }
  const k = (Math.pow((m - PAD.deadZone) / (1 - PAD.deadZone), PAD.curve) * PAD.speed) / Math.max(1e-9, Math.hypot(x, y));
  out.x = x * k;
  out.y = y * k;
  return out;
}

const v = { x: 0, y: 0 };

export class GamepadMapper {
  /** Cursor positions in CSS px. */
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  /** Last time (ms) the pad did anything. */
  lastUsed = -1e9;
  private prev: boolean[] = [];
  private lastT = -1;
  private fingerL = false;
  private fingerR = false;
  private voidH = -1;
  private voidR = 0;
  private voidSent = 0;
  private voidT = 0;
  private captureT = -1;
  private captureH = 0;
  private captureFired = false;
  private crunchH = -1;
  private lastHoldPress = -1e9;
  private lastHoldWasHold = false;
  private localHold = 0;
  private readonly swell = [
    { macro: Macro.Crunch, field: SH.crunch, on: false, base: 0, sent: -1 },
    { macro: Macro.Heat, field: SH.heat, on: false, base: 0, sent: -1 },
  ];

  constructor(
    private fingers: FingerTarget,
    private sink: PadSink,
    private w: number,
    private h: number,
  ) {
    this.lx = w * 0.35;
    this.ly = h * 0.5;
    this.rx = w * 0.65;
    this.ry = h * 0.5;
  }

  setView(w: number, h: number): void {
    this.lx = Math.min(w, this.lx * (w / Math.max(1, this.w)));
    this.rx = Math.min(w, this.rx * (w / Math.max(1, this.w)));
    this.ly = Math.min(h, this.ly * (h / Math.max(1, this.h)));
    this.ry = Math.min(h, this.ry * (h / Math.max(1, this.h)));
    this.w = w;
    this.h = h;
  }

  private short(): number {
    return Math.max(1, Math.min(this.w, this.h));
  }
  private sx(px: number): number {
    return (px - this.w / 2) / this.short();
  }
  private sy(py: number): number {
    return (this.h / 2 - py) / this.short();
  }

  private pressed(p: PadState, i: number): boolean {
    const b = p.buttons[i];
    return !!b && (b.pressed || b.value > 0.5);
  }

  /** One poll. `pad` null = disconnected: every finger and held action is let go. */
  update(pad: PadState | null, t: number): void {
    if (!pad) {
      this.releaseAll(t);
      return;
    }
    const dt = this.lastT < 0 ? 0 : Math.max(0, Math.min(0.1, (t - this.lastT) / 1000));
    this.lastT = t;
    const s = this.short();
    const ax = pad.axes;
    let used = false;

    // Sticks move the two fingers (pressed or not). A held finger reports every poll, still or not, so its
    // release velocity is measured like a real finger's (22: over the last 80 ms).
    stickVelocity(ax[0] ?? 0, ax[1] ?? 0, v);
    if (v.x !== 0 || v.y !== 0) {
      used = true;
      this.lx = Math.max(0, Math.min(this.w, this.lx + v.x * s * dt));
      this.ly = Math.max(0, Math.min(this.h, this.ly + v.y * s * dt));
    }
    if (this.fingerL) this.fingers.move(PAD_FINGER_L, this.lx, this.ly, t);
    stickVelocity(ax[2] ?? 0, ax[3] ?? 0, v);
    if (v.x !== 0 || v.y !== 0) {
      used = true;
      this.rx = Math.max(0, Math.min(this.w, this.rx + v.x * s * dt));
      this.ry = Math.max(0, Math.min(this.h, this.ry + v.y * s * dt));
    }
    if (this.fingerR) this.fingers.move(PAD_FINGER_R, this.rx, this.ry, t);

    const now: boolean[] = [];
    for (let i = 0; i < 16; i++) now[i] = this.pressed(pad, i);
    const went = (i: number): boolean => now[i] && !this.prev[i];
    const left = (i: number): boolean => !now[i] && !!this.prev[i];
    for (let i = 0; i < 16; i++) if (now[i] !== !!this.prev[i]) used = true;

    // Fingers.
    const wantL = now[B.A] || now[B.LB];
    if (wantL && !this.fingerL) {
      this.fingerL = true;
      this.fingers.down(PAD_FINGER_L, this.lx, this.ly, t, 0.5);
    } else if (!wantL && this.fingerL) {
      this.fingerL = false;
      this.fingers.up(PAD_FINGER_L, this.lx, this.ly, t);
    }
    if (now[B.RB] && !this.fingerR) {
      this.fingerR = true;
      this.fingers.down(PAD_FINGER_R, this.rx, this.ry, t, 0.5);
    } else if (!now[B.RB] && this.fingerR) {
      this.fingerR = false;
      this.fingers.up(PAD_FINGER_R, this.rx, this.ry, t);
    }

    // Face buttons make matter at finger L.
    const x = this.sx(this.lx);
    const y = this.sy(this.ly);
    if (went(B.X)) {
      stickVelocity(ax[0] ?? 0, ax[1] ?? 0, v);
      const m = Math.hypot(v.x, v.y);
      const vx = m > 0 ? (v.x / m) * PAD.sparkSu * Math.min(1, m / PAD.speed) : 0;
      const vy = m > 0 ? (-v.y / m) * PAD.sparkSu * Math.min(1, m / PAD.speed) : PAD.sparkIdleUp;
      this.sink.intent(Intent.createSparks, this.sink.nextHandle(), x, y, vx, vy, KEY_PARAMS.sparkCount);
    }
    if (went(B.Y)) this.sink.intent(Intent.createPulsar, this.sink.nextHandle(), x, y, -1);
    if (went(B.B)) {
      this.voidH = this.sink.nextHandle();
      this.voidR = this.voidSent = G.voidR0;
      this.voidT = t;
      this.sink.intent(Intent.beginVoid, this.voidH, x, y, this.voidR);
    } else if (now[B.B] && this.voidH >= 0) {
      const k = Math.min(1, Math.max(0, (t - this.voidT) / G.voidGrowMs));
      this.voidR = G.voidR0 + (G.voidR1 - G.voidR0) * k;
      if (this.voidR - this.voidSent >= G.growMinSu || used) {
        this.voidSent = this.voidR;
        this.sink.intent(Intent.growVoid, this.voidH, x, y, this.voidR);
      }
    } else if (left(B.B) && this.voidH >= 0) {
      this.sink.intent(Intent.endVoid, this.voidH, x, y, this.voidR);
      this.voidH = -1;
    }

    // Triggers: Crunch and Heat swells.
    this.trigger(0, pad.buttons[B.LT]?.value ?? 0);
    this.trigger(1, pad.buttons[B.RT]?.value ?? 0);
    if ((pad.buttons[B.LT]?.value ?? 0) > PAD.triggerOn || (pad.buttons[B.RT]?.value ?? 0) > PAD.triggerOn) used = true;

    // System buttons.
    if (went(B.Start)) this.pressHold(t);
    if (went(B.Back)) {
      this.captureT = t;
      this.captureH = this.sink.nextHandle();
      this.captureFired = false;
    } else if (now[B.Back] && this.captureT >= 0 && !this.captureFired && t - this.captureT >= KEY_PARAMS.captureHoldMs) {
      this.captureFired = true;
      this.sink.intent(Intent.captureBars, this.captureH, this.sink.captureBars?.() ?? 4, 1);
    } else if (left(B.Back) && this.captureT >= 0) {
      if (!this.captureFired) this.sink.intent(Intent.captureBars, this.captureH, this.sink.captureBars?.() ?? 0, 0);
      this.captureT = -1;
    }
    if (went(B.Up)) this.sink.intent(Intent.roll, this.sink.nextHandle(), 0);
    if (went(B.Down)) {
      this.crunchH = this.sink.nextHandle();
      this.sink.intent(Intent.beginCrunch, this.crunchH);
      this.sink.crunch?.(true);
    } else if (left(B.Down) && this.crunchH >= 0) {
      this.sink.intent(Intent.releaseCrunch, this.crunchH);
      this.sink.crunch?.(false);
      this.crunchH = -1;
    }
    if (went(B.Left)) this.sink.intent(Intent.reseat, this.sink.nextHandle());
    if (went(B.Right)) this.sink.toggleDeck?.();

    this.prev = now;
    if (used) {
      this.lastUsed = t;
      this.sink.activity?.();
    }
  }

  private trigger(i: number, value: number): void {
    const sw = this.swell[i];
    const val = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    if (!sw.on && val > PAD.triggerOn) {
      const snap = this.sink.snapshot?.() ?? null;
      sw.on = true;
      sw.base = snap ? Math.max(0, Math.min(1, snap[sw.field])) : 0;
      sw.sent = -1;
    }
    if (!sw.on) return;
    if (val <= PAD.triggerOn) {
      sw.on = false;
      this.sink.intent(Intent.setMacro, this.sink.nextHandle(), sw.macro, sw.base);
      return;
    }
    const target = sw.base + (1 - sw.base) * val;
    if (Math.abs(target - sw.sent) >= PAD.macroStep) {
      sw.sent = target;
      this.sink.intent(Intent.setMacro, this.sink.nextHandle(), sw.macro, target);
    }
  }

  private pressHold(t: number): void {
    const h = this.sink.nextHandle();
    if (this.lastHoldWasHold && t - this.lastHoldPress <= KEY_PARAMS.holdDoubleMs) {
      this.sink.intent(Intent.stopAll, h);
      this.localHold = 2;
      this.lastHoldWasHold = false;
      return;
    }
    this.lastHoldPress = t;
    const snap = this.sink.snapshot?.() ?? null;
    const state = snap && snap[SH.seq] > 0 ? snap[SH.hold] | 0 : this.localHold;
    if (state === 0) {
      this.sink.intent(Intent.hold, h);
      this.localHold = 1;
      this.lastHoldWasHold = true;
    } else {
      this.sink.intent(Intent.releaseHold, h);
      this.localHold = 0;
      this.lastHoldWasHold = false;
    }
  }

  /** Let go of everything (pad unplugged, window blurred). */
  releaseAll(t: number): void {
    if (this.fingerL) this.fingers.up(PAD_FINGER_L, this.lx, this.ly, t);
    if (this.fingerR) this.fingers.up(PAD_FINGER_R, this.rx, this.ry, t);
    this.fingerL = this.fingerR = false;
    if (this.voidH >= 0) this.sink.intent(Intent.endVoid, this.voidH, this.sx(this.lx), this.sy(this.ly), this.voidR);
    this.voidH = -1;
    if (this.crunchH >= 0) {
      this.sink.intent(Intent.releaseCrunch, this.crunchH);
      this.sink.crunch?.(false);
    }
    this.crunchH = -1;
    for (let i = 0; i < 2; i++) if (this.swell[i].on) this.trigger(i, 0);
    this.captureT = -1;
    this.prev = [];
    this.lastT = -1;
  }

  /** Whether the cursors should be on screen (the pad was used recently). */
  visible(t: number): boolean {
    return t - this.lastUsed < PAD.idleMs;
  }
}

/** DOM side: polls `navigator.getGamepads()` once a pad has connected, and draws the two cursor dots. */
export class GamepadInput {
  readonly mapper: GamepadMapper;
  private connected = false;
  private dots: HTMLElement[] = [];
  private shown = false;

  constructor(fingers: FingerTarget, sink: PadSink, w: number, h: number, private host: HTMLElement | null) {
    this.mapper = new GamepadMapper(fingers, sink, w, h);
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this.onConnect);
      window.addEventListener('gamepaddisconnected', this.onDisconnect);
    }
  }

  private onConnect = (): void => {
    this.connected = true;
  };
  private onDisconnect = (): void => {
    this.connected = this.first() !== null;
    if (!this.connected) this.mapper.update(null, performance.now());
  };

  private first(): PadState | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    let pads: (Gamepad | null)[] = [];
    try {
      pads = navigator.getGamepads() as (Gamepad | null)[];
    } catch {
      return null;
    }
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /** Once per frame. */
  poll(t: number): void {
    if (!this.connected) return;
    const p = this.first();
    this.mapper.update(p, t);
    this.draw(t);
  }

  releaseAll(t: number): void {
    this.mapper.releaseAll(t);
  }

  private draw(t: number): void {
    const on = this.mapper.visible(t);
    if (!this.host) return;
    if (on && this.dots.length === 0) {
      for (let i = 0; i < 2; i++) {
        const d = document.createElement('div');
        d.setAttribute('aria-hidden', 'true');
        d.style.cssText =
          'position:absolute;left:0;top:0;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;pointer-events:none;' +
          'border:1px solid rgba(255,255,255,0.35);transition:opacity 0.6s;opacity:0;z-index:1';
        this.host.appendChild(d);
        this.dots.push(d);
      }
    }
    if (this.dots.length === 0) return;
    const m = this.mapper;
    this.dots[0].style.transform = `translate(${m.lx}px, ${m.ly}px)`;
    this.dots[1].style.transform = `translate(${m.rx}px, ${m.ry}px)`;
    if (on !== this.shown) {
      this.shown = on;
      for (const d of this.dots) d.style.opacity = on ? '1' : '0';
    }
  }

  detach(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.onConnect);
      window.removeEventListener('gamepaddisconnected', this.onDisconnect);
    }
    for (const d of this.dots) d.remove();
    this.dots = [];
  }
}
