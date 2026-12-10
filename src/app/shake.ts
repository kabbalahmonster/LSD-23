/**
 * Shake to Reseat (13 "Reseat the cartridge"; ticket #0207). Opt-in, from the SERVICE MENU. Three firm shakes
 * within a second perform the same Reseat as the Reseat key and R: `Intent.reseat`, landing on the next downbeat.
 *
 * - **What counts.** A *jolt* is the phone's own acceleration (gravity removed) passing SHAKE.jolt. It re-arms only
 *   once the acceleration falls back under SHAKE.rearm. A *shake* is a jolt in the opposite direction to the one
 *   before it (dot product of the two directions under SHAKE.reverse). Three shakes (four alternating jolts) with
 *   the first and last no more than SHAKE.windowMs apart, and no gap longer than SHAKE.maxGapMs, is a Reseat.
 *   A jolt in the same direction as the last starts the count again, which is what walking, running, a bus and a
 *   drum on the table mostly produce: repeated knocks one way, not a back-and-forth. After a Reseat it rests for
 *   SHAKE.cooldownMs, so one long shake is one Reseat.
 * - **Never before the first touch** (rule 12): main only asks for the sensor after it. iOS asks permission, which
 *   needs a tap: the SERVICE MENU toggle is one, and on later visits the next tap on the void asks.
 * - **Gravity: Tilt is a snow globe,** and shaking it is the point, so shakes are ignored while that law is on.
 *   A hidden page ignores them too.
 * - **Capabilities, never devices** (11): no sensor (most desktops) or permission refused, and nothing changes. The
 *   Reseat key and R are the way, as they always were. The SERVICE MENU note says which.
 *
 * The pure part (`ShakeDetector`) is testable without a DOM.
 */

export const SHAKE = {
  /**
   * A jolt: the phone's own acceleration at or above this (m/s², about 1.3 g). Walking stays under it.
   * TUNED (owner, 2026-12-10): 20 (2 g) never fired on the owner's phone; phones low-pass their readings.
   */
  jolt: 13,
  /** Re-armed once the acceleration falls back under this (m/s²). */
  rearm: 6,
  /** Opposite directions: unit vectors whose dot product is under this. */
  reverse: -0.3,
  /** Shakes (direction reversals) needed: three alternating jolts (TUNED, owner: was 3). */
  shakes: 2,
  /** First jolt to last, at most (ms). */
  windowMs: 1200,
  /** Longest gap between two jolts of one shake (ms). */
  maxGapMs: 500,
  /** Two jolts closer than this are one (ms). */
  minGapMs: 60,
  /** Rest after a Reseat (ms). */
  cooldownMs: 3000,
  /** Gravity estimate's time constant when the sensor only gives acceleration including gravity (s). */
  gravityS: 0.25,
  /** No real reading this long after starting: the sensor isn't fitted (ms). */
  absentMs: 1500,
} as const;

/** Counts shakes. `push` returns true on the sample that completes a Reseat gesture. */
export class ShakeDetector {
  private armed = true;
  /** Times of the jolts in the current run, and the last jolt's direction. */
  private run: number[] = [];
  private dx = 0;
  private dy = 0;
  private dz = 0;
  private restUntil = -Infinity;
  private gx = NaN;
  private gy = NaN;
  private gz = NaN;
  private lastT = NaN;

  /** One reading of the phone's own acceleration (m/s², gravity removed) at time `t` (ms). */
  push(x: number, y: number, z: number, t: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(t)) return false;
    const m = Math.hypot(x, y, z);
    if (!this.armed) {
      // Re-arm when the reading falls back, or at once when a hard reading points the other way: a fast shake can
      // swing through the low part between samples (60 Hz), and phones low-pass their readings.
      const flipped = m >= SHAKE.jolt && this.run.length > 0 && (x * this.dx + y * this.dy + z * this.dz) / m < SHAKE.reverse;
      if (m < SHAKE.rearm) this.armed = true;
      if (!flipped) return false;
      this.armed = true;
    }
    if (m < SHAKE.jolt) return false;
    this.armed = false;
    if (t < this.restUntil) return false;
    const ux = x / m, uy = y / m, uz = z / m;
    const last = this.run.length ? this.run[this.run.length - 1] : -Infinity;
    if (t - last < SHAKE.minGapMs) return false; // the same jolt, still ringing
    const reversed = this.run.length > 0 && ux * this.dx + uy * this.dy + uz * this.dz < SHAKE.reverse;
    if (!reversed || t - last > SHAKE.maxGapMs) this.run = [];
    this.run.push(t);
    while (this.run.length && t - this.run[0] > SHAKE.windowMs) this.run.shift();
    this.dx = ux;
    this.dy = uy;
    this.dz = uz;
    if (this.run.length >= SHAKE.shakes + 1) {
      this.run = [];
      this.restUntil = t + SHAKE.cooldownMs;
      return true;
    }
    return false;
  }

  /**
   * A reading that includes gravity (sensors without `acceleration`): gravity is tracked with a slow low-pass and
   * taken off. Less exact, so a little more motion is needed, never less.
   */
  pushWithGravity(x: number, y: number, z: number, t: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(t)) return false;
    if (!Number.isFinite(this.gx)) {
      this.gx = x;
      this.gy = y;
      this.gz = z;
      this.lastT = t;
      return false;
    }
    const dt = Math.max(0, Math.min(0.25, (t - this.lastT) / 1000));
    this.lastT = t;
    const k = 1 - Math.exp(-dt / SHAKE.gravityS);
    this.gx += (x - this.gx) * k;
    this.gy += (y - this.gy) * k;
    this.gz += (z - this.gz) * k;
    return this.push(x - this.gx, y - this.gy, z - this.gz, t);
  }

  reset(): void {
    this.armed = true;
    this.run = [];
    this.gx = this.gy = this.gz = this.lastT = NaN;
  }
}

export type ShakeStatus = 'off' | 'waiting' | 'live' | 'absent' | 'denied';

interface MotionCtor {
  requestPermission?: () => Promise<string>;
}
type Vec = { x: number | null; y: number | null; z: number | null } | null;

/** The DOM side: one devicemotion listener, live only while the setting is on and after the first touch. */
export class ShakeSensor {
  status: ShakeStatus = 'off';
  readonly detector = new ShakeDetector();
  private wanted = false;
  private listening = false;
  private granted = false;
  private absentTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<(s: ShakeStatus) => void>();

  /** `onShake`: do the Reseat. `ignore`: true while shakes mean something else (Gravity: Tilt) or shouldn't count. */
  /** `onPeak`: the strongest reading of the last second (m/s²), about 4 times a second, for the SERVICE MENU note. */
  constructor(
    private readonly onShake: () => void,
    private readonly ignore: () => boolean = () => false,
    private readonly onPeak?: (ms2: number) => void,
  ) {}
  private peak = 0;
  private peakAt = 0;
  private peakSent = 0;

  static available(): boolean {
    return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
  }

  subscribe(fn: (s: ShakeStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private set(s: ShakeStatus): void {
    if (this.status === s) return;
    this.status = s;
    for (const l of this.listeners) l(s);
  }

  private needsPermission(): boolean {
    const C = typeof window !== 'undefined' ? (window as unknown as { DeviceMotionEvent?: MotionCtor }).DeviceMotionEvent : undefined;
    return !!C && typeof C.requestPermission === 'function' && !this.granted;
  }

  /** Inside a user gesture (the SERVICE MENU toggle, a tap on the void): ask iOS if it needs asking, then listen. */
  request(): void {
    this.wanted = true;
    if (!ShakeSensor.available()) return this.set('absent');
    if (this.needsPermission()) {
      const C = (window as unknown as { DeviceMotionEvent: MotionCtor }).DeviceMotionEvent;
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

  /** The setting is (or isn't) on. Without a gesture this listens everywhere except iOS, which waits for `activation`. */
  want(on: boolean): void {
    this.wanted = on;
    if (!on) return this.stop();
    if (this.listening) return;
    if (!ShakeSensor.available()) return this.set('absent');
    if (this.needsPermission()) return this.set('waiting');
    this.listen();
  }

  /** A user activation (pointer-up on the void, a key): iOS can be asked now. */
  activation(): void {
    if (this.wanted && !this.listening && this.status === 'waiting' && this.needsPermission()) this.request();
  }

  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    this.detector.reset();
    this.set('waiting');
    window.addEventListener('devicemotion', this.onEvent);
    if (this.absentTimer) clearTimeout(this.absentTimer);
    this.absentTimer = setTimeout(() => {
      if (this.listening && this.status === 'waiting') this.set('absent');
    }, SHAKE.absentMs);
  }

  private stop(): void {
    if (this.absentTimer) clearTimeout(this.absentTimer);
    this.absentTimer = null;
    if (this.listening && typeof window !== 'undefined') window.removeEventListener('devicemotion', this.onEvent);
    this.listening = false;
    if (this.status !== 'denied') this.set('off');
  }

  private onEvent = (e: DeviceMotionEvent): void => {
    const a = e.acceleration as Vec;
    const g = e.accelerationIncludingGravity as Vec;
    const own = a && a.x !== null && a.y !== null && a.z !== null;
    const withG = g && g.x !== null && g.y !== null && g.z !== null;
    if (!own && !withG) return; // the API exists but there is no sensor behind it
    if (this.status !== 'live') this.set('live');
    if (typeof document !== 'undefined' && document.hidden) return this.detector.reset();
    if (this.ignore()) return this.detector.reset();
    const t = e.timeStamp || performance.now();
    if (this.onPeak) {
      const m = own ? Math.hypot(a!.x!, a!.y!, a!.z!) : Math.abs(Math.hypot(g!.x!, g!.y!, g!.z!) - 9.81);
      if (m >= this.peak || t - this.peakAt > 1000) {
        this.peak = m;
        this.peakAt = t;
      }
      if (t - this.peakSent > 250) {
        this.peakSent = t;
        this.onPeak(this.peak);
      }
    }
    const hit = own ? this.detector.push(a!.x!, a!.y!, a!.z!, t) : this.detector.pushWithGravity(g!.x!, g!.y!, g!.z!, t);
    if (hit) this.onShake();
  };
}
