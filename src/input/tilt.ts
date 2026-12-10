/**
 * Device tilt as gravity (02 "Later inputs": the phone becomes a snow globe; 22 §Laws, Gravity: Tilt).
 *
 * Tilt is a Law input, not a gesture: while the Gravity law is Tilt, the direction of real gravity, projected
 * onto the screen, is sent to the World as `Intent.setSetting(SettingId.tilt, x, y)`. The World uses it in place
 * of Down: `a = (x, y) × 0.5 su/s² × strength`. Flat on a table it's nearly zero (a snow globe at rest); upright
 * it's Down. Rotating the screen is accounted for, so "down" is always the real floor.
 *
 * - Capabilities, never devices (11): it's live only once a `deviceorientation` event arrives with real angles.
 *   No sensor (most desktops), or permission refused: the World keeps its default, plain Down, and the Laws
 *   panel says the sensor isn't fitted. Nothing else depends on it.
 * - iOS asks permission: `DeviceOrientationEvent.requestPermission()` must run inside a user gesture. `request()`
 *   is called from the Laws panel's Tilt button (a tap); `activation()` retries on the next tap on the void when
 *   the Law came from a Cartridge or the Dice instead.
 * - Smoothed (time constant TILT.smoothS) and throttled (at most TILT.maxHz, only on a real change), so the Intent
 *   ring stays quiet. Ghosts never record it: it isn't a gesture.
 *
 * The pure part (`screenGravity`, `TiltFilter`) is testable without a DOM.
 */
import { Intent } from '../core/protocol';
import { SettingId } from '../core/types';

export const TILT = {
  /** Low-pass time constant (s). */
  smoothS: 0.12,
  /** Most updates per second sent to the World. */
  maxHz: 30,
  /** Smallest change (in g, either axis) worth sending. */
  minDelta: 0.01,
  /** No real event within this long of starting: the sensor isn't fitted (ms). */
  absentMs: 1500,
} as const;

/**
 * Real gravity in screen coordinates (x right, y up, in g, length ≤ 1) from DeviceOrientation β and γ (degrees)
 * and the screen's orientation angle (0, 90, 180, 270; `screen.orientation.angle`).
 * Device frame: x right, y up the screen, z out of it; R = Rz(α)·Rx(β)·Ry(γ) (W3C), so gravity in device
 * coordinates is (cos β sin γ, −sin β, −cos β cos γ). The screen is the device rotated by the orientation angle.
 */
export function screenGravity(betaDeg: number, gammaDeg: number, angleDeg = 0, out = { x: 0, y: -1 }): { x: number; y: number } {
  const b = (betaDeg * Math.PI) / 180;
  const g = (gammaDeg * Math.PI) / 180;
  const dx = Math.cos(b) * Math.sin(g);
  const dy = -Math.sin(b);
  const a = ((((angleDeg % 360) + 360) % 360) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  // The screen is the device turned `a` counter-clockwise, so a device vector reads, on screen, rotated by +a.
  let x = dx * c - dy * s;
  let y = dx * s + dy * c;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    x = 0;
    y = -1;
  }
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  out.x = Math.abs(x) < 1e-9 ? 0 : x;
  out.y = Math.abs(y) < 1e-9 ? 0 : y;
  return out;
}

/** Smoothing and throttling between sensor events and Intents. */
export class TiltFilter {
  x = 0;
  y = -1;
  private sentX = NaN;
  private sentY = NaN;
  private lastT = -1;
  private lastSent = -1e9;
  private readonly g = { x: 0, y: -1 };

  /** One sensor reading at time `t` (ms). Returns true when (x, y) should be sent now. */
  push(beta: number, gamma: number, angle: number, t: number): boolean {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return false;
    screenGravity(beta, gamma, angle, this.g);
    if (this.lastT < 0) {
      this.x = this.g.x;
      this.y = this.g.y;
    } else {
      const dt = Math.max(0, Math.min(0.25, (t - this.lastT) / 1000));
      const k = 1 - Math.exp(-dt / TILT.smoothS);
      this.x += (this.g.x - this.x) * k;
      this.y += (this.g.y - this.y) * k;
    }
    this.lastT = t;
    if (t - this.lastSent < 1000 / TILT.maxHz) return false;
    if (Math.abs(this.x - this.sentX) < TILT.minDelta && Math.abs(this.y - this.sentY) < TILT.minDelta) return false;
    this.sentX = this.x;
    this.sentY = this.y;
    this.lastSent = t;
    return true;
  }

  reset(): void {
    this.lastT = -1;
    this.sentX = this.sentY = NaN;
    this.lastSent = -1e9;
  }
}

export type TiltStatus = 'off' | 'waiting' | 'live' | 'absent' | 'denied';

export interface TiltSink {
  intent(code: number, handle: number, a?: number, b?: number, c?: number): void;
}

type PermissionFn = () => Promise<string>;
interface OrientationCtor {
  requestPermission?: PermissionFn;
}

/** The DOM side: one per page (`tilt` below). */
export class TiltSensor {
  status: TiltStatus = 'off';
  readonly filter = new TiltFilter();
  private sink: TiltSink | null = null;
  private wanted = false;
  private listening = false;
  private granted = false;
  private startedAt = 0;
  private requestedAt = -1e9;
  private absentTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<(s: TiltStatus) => void>();

  /** Where the Intents go (pointer.ts sets the shared IntentWriter). */
  attach(sink: TiltSink | null): void {
    this.sink = sink;
  }

  /** Watch the status (the Laws panel). Returns an unsubscribe. */
  subscribe(fn: (s: TiltStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private set(s: TiltStatus): void {
    if (this.status === s) return;
    this.status = s;
    for (const l of this.listeners) l(s);
  }

  /** Whether the browser has the API at all (the Tilt option is offered only then). */
  static available(): boolean {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  private needsPermission(): boolean {
    const C = (typeof window !== 'undefined' ? (window as unknown as { DeviceOrientationEvent?: OrientationCtor }).DeviceOrientationEvent : undefined) ?? undefined;
    return !!C && typeof C.requestPermission === 'function' && !this.granted;
  }

  /**
   * Call inside a user gesture (a tap on the Tilt option): asks iOS for permission if it needs it, then listens.
   * Safe to call anywhere; does nothing harmful without a sensor.
   */
  request(): void {
    this.wanted = true;
    this.requestedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    if (!TiltSensor.available()) {
      this.set('absent');
      return;
    }
    if (this.needsPermission()) {
      const C = (window as unknown as { DeviceOrientationEvent: OrientationCtor }).DeviceOrientationEvent;
      this.set('waiting');
      C.requestPermission!()
        .then((r) => {
          if (r === 'granted') {
            this.granted = true;
            if (this.wanted) this.listen();
          } else this.set('denied');
        })
        .catch(() => this.set('denied'));
      return;
    }
    this.listen();
  }

  /** The Gravity law is (or isn't) Tilt. Starting without a gesture works everywhere except iOS, which waits for `activation`. */
  want(on: boolean): void {
    // The panel's tap runs ahead of the snapshot that carries the new law: don't undo it meanwhile.
    if (!on && typeof performance !== 'undefined' && performance.now() - this.requestedAt < 1000) return;
    if (on === this.wanted && (on ? this.listening || this.status === 'denied' || this.status === 'waiting' : !this.listening)) return;
    this.wanted = on;
    if (!on) {
      this.stop();
      return;
    }
    if (!TiltSensor.available()) {
      this.set('absent');
      return;
    }
    if (this.needsPermission()) {
      this.set('waiting'); // until the next user gesture
      return;
    }
    this.listen();
  }

  /** A user activation (pointer-up on the void, a key): iOS can be asked now. */
  activation(): void {
    if (this.wanted && !this.listening && this.status === 'waiting' && this.needsPermission()) this.request();
  }

  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    this.filter.reset();
    this.startedAt = performance.now();
    this.set('waiting');
    window.addEventListener('deviceorientation', this.onEvent);
    if (this.absentTimer) clearTimeout(this.absentTimer);
    this.absentTimer = setTimeout(() => {
      if (this.listening && this.status === 'waiting') this.set('absent');
    }, TILT.absentMs);
  }

  private stop(): void {
    if (this.absentTimer) clearTimeout(this.absentTimer);
    this.absentTimer = null;
    if (this.listening && typeof window !== 'undefined') window.removeEventListener('deviceorientation', this.onEvent);
    const was = this.listening;
    this.listening = false;
    if (this.status !== 'denied') this.set('off');
    // Back to plain Down for the next time the law is Tilt without a sensor.
    if (was) this.send(0, -1);
  }

  private onEvent = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return; // the API exists but there is no sensor behind it
    const angle = typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : ((window as unknown as { orientation?: number }).orientation ?? 0);
    if (this.status !== 'live') this.set('live');
    if (this.filter.push(e.beta, e.gamma, angle, e.timeStamp || performance.now() - this.startedAt)) this.send(this.filter.x, this.filter.y);
  };

  private send(x: number, y: number): void {
    this.sink?.intent(Intent.setSetting, 0, SettingId.tilt, x, y);
  }
}

/** The page's tilt sensor (one deviceorientation listener per page). */
export const tilt = new TiltSensor();
