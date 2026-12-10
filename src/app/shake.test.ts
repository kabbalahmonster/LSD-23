/** Shake to Reseat (ticket #0207): the thresholds, and the motions that must not count. */
import { describe, expect, it, vi } from 'vitest';
import { SHAKE, ShakeDetector, ShakeSensor } from './shake';

const HZ = 60;
const DT = 1000 / HZ;

/** Feed a motion: `accel(t)` gives the phone's own acceleration (m/s²) at time t (ms). Returns the Reseat times. */
function run(d: ShakeDetector, ms: number, accel: (t: number) => [number, number, number], t0 = 0): number[] {
  const hits: number[] = [];
  for (let t = t0; t < t0 + ms; t += DT) {
    const [x, y, z] = accel(t);
    if (d.push(x, y, z, t)) hits.push(t);
  }
  return hits;
}

/** Side to side at `hz` with peak acceleration `peak`. */
const sideToSide = (hz: number, peak: number) => (t: number): [number, number, number] => [peak * Math.sin((2 * Math.PI * hz * t) / 1000), 0, 0];

describe('ShakeDetector', () => {
  it('three firm shakes within a second are one Reseat', () => {
    // 2.5 Hz back and forth at 2.5 g: a jolt every 200 ms, four alternating jolts inside 1 s.
    const hits = run(new ShakeDetector(), 1000, sideToSide(2.5, 25));
    expect(hits.length).toBe(1);
    expect(hits[0]).toBeLessThan(1000);
  });

  it('a long shake is still one Reseat (cooldown)', () => {
    const hits = run(new ShakeDetector(), SHAKE.cooldownMs - 200, sideToSide(4, 30));
    expect(hits.length).toBe(1);
  });

  it('shaking again after the cooldown Reseats again', () => {
    const d = new ShakeDetector();
    expect(run(d, 1000, sideToSide(3, 25)).length).toBe(1);
    expect(run(d, SHAKE.cooldownMs, () => [0, 0, 0], 1000).length).toBe(0);
    expect(run(d, 1000, sideToSide(3, 25), 1000 + SHAKE.cooldownMs).length).toBe(1);
  });

  it('a gentle shake does nothing', () => {
    expect(run(new ShakeDetector(), 3000, sideToSide(3, SHAKE.jolt * 0.9)).length).toBe(0);
  });

  it('two shakes do nothing', () => {
    // Three alternating jolts (two reversals), then stillness.
    const d = new ShakeDetector();
    const motion = (t: number): [number, number, number] => (t < 500 ? sideToSide(3, 25)(t) : [0, 0, 0]);
    // sin at 3 Hz: peaks at ~83 ms (+), ~250 ms (−), ~417 ms (+): three jolts before 500 ms.
    expect(run(d, 3000, motion).length).toBe(0);
  });

  it('shakes slower than "within a second" do nothing', () => {
    // 0.8 Hz: jolts 625 ms apart, over the longest gap.
    expect(run(new ShakeDetector(), 5000, sideToSide(0.8, 30)).length).toBe(0);
  });

  it('repeated knocks one way (walking, running, drumming on the table) do nothing', () => {
    // Sharp one-sided impacts at running cadence (3 per second), 3 g, with a small rebound.
    const knock = (t: number): [number, number, number] => {
      const p = t % 333;
      return p < 40 ? [0, 30, 0] : p < 80 ? [0, -6, 0] : [0, 1, 0];
    };
    expect(run(new ShakeDetector(), 10_000, knock).length).toBe(0);
  });

  it('ordinary walking does nothing', () => {
    // About 2 steps a second, peaks near 1 g of own acceleration, swaying both ways.
    const walk = (t: number): [number, number, number] => [3 * Math.sin((2 * Math.PI * t) / 1000), 9 * Math.sin((2 * Math.PI * 2 * t) / 1000), 2];
    expect(run(new ShakeDetector(), 20_000, walk).length).toBe(0);
  });

  it('works on any axis', () => {
    const d = new ShakeDetector();
    expect(run(d, 1000, (t) => [0, 0, 25 * Math.sin((2 * Math.PI * 3 * t) / 1000)]).length).toBe(1);
  });

  it('ignores junk readings', () => {
    const d = new ShakeDetector();
    expect(d.push(NaN, 0, 0, 0)).toBe(false);
    expect(d.push(Infinity, 0, 0, 10)).toBe(false);
    expect(d.push(0, 0, 0, NaN)).toBe(false);
  });

  it('with gravity included, a shake still counts and holding still does not', () => {
    const d = new ShakeDetector();
    let hits = 0;
    for (let t = 0; t < 3000; t += DT) if (d.pushWithGravity(0, 9.81, 0, t)) hits++; // upright, still
    for (let t = 3000; t < 4000; t += DT) if (d.pushWithGravity(28 * Math.sin((2 * Math.PI * 3 * t) / 1000), 9.81, 0, t)) hits++;
    expect(hits).toBe(1);
    // Slowly turning the phone over is not a shake.
    const e = new ShakeDetector();
    let turns = 0;
    for (let t = 0; t < 4000; t += DT) {
      const a = (Math.PI * t) / 4000;
      if (e.pushWithGravity(9.81 * Math.sin(a), 9.81 * Math.cos(a), 0, t)) turns++;
    }
    expect(turns).toBe(0);
  });
});

describe('ShakeSensor', () => {
  it('without the API, says the sensor is not fitted and never listens', () => {
    const s = new ShakeSensor(() => undefined);
    const seen: string[] = [];
    s.subscribe((st) => seen.push(st));
    vi.stubGlobal('window', {});
    s.want(true);
    expect(s.status).toBe('absent');
    s.want(false);
    expect(s.status).toBe('off');
    vi.unstubAllGlobals();
    expect(seen).toEqual(['off', 'absent', 'off']);
  });

  it('on a browser that asks, waits for a tap before asking; refused stays refused', async () => {
    let asked = 0;
    const win = { DeviceMotionEvent: { requestPermission: () => (asked++, Promise.resolve('denied')) }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('window', win);
    const s = new ShakeSensor(() => undefined);
    s.want(true);
    expect(s.status).toBe('waiting');
    expect(asked).toBe(0); // never without a gesture
    s.activation();
    expect(asked).toBe(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(s.status).toBe('denied');
    expect(win.addEventListener).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('reseats on a shake, and not while it should be ignored', () => {
    let listener: ((e: unknown) => void) | null = null;
    vi.stubGlobal('window', { DeviceMotionEvent: function () {}, addEventListener: (_: string, f: (e: unknown) => void) => (listener = f), removeEventListener: vi.fn() });
    vi.stubGlobal('document', { hidden: false });
    let reseats = 0;
    let tilt = true;
    const s = new ShakeSensor(() => reseats++, () => tilt);
    s.want(true);
    const shake = (t0: number) => {
      for (let t = t0; t < t0 + 1000; t += DT) listener!({ acceleration: { x: 25 * Math.sin((2 * Math.PI * 3 * t) / 1000), y: 0, z: 0 }, accelerationIncludingGravity: null, timeStamp: t });
    };
    shake(0);
    expect(s.status).toBe('live');
    expect(reseats).toBe(0); // Gravity: Tilt, a snow globe
    tilt = false;
    shake(5000);
    expect(reseats).toBe(1);
    s.want(false);
    expect(s.status).toBe('off');
    vi.unstubAllGlobals();
  });
});
