/**
 * Tiny motion physics for UI controls: everything moves because something pushed it
 * (07 "Motion"). One shared rAF loop drives all animations.
 */

export class Spring {
  x: number;
  v = 0;
  target: number;
  constructor(
    x: number,
    public k = 260,
    public c = 22,
  ) {
    this.x = x;
    this.target = x;
  }
  step(dt: number): void {
    // Semi-implicit Euler, sub-stepped for stability at low frame rates.
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.k * (this.target - this.x) - this.c * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
  }
  settled(eps = 1e-3): boolean {
    return Math.abs(this.target - this.x) < eps && Math.abs(this.v) < eps * 10;
  }
  snap(x = this.target): void {
    this.x = this.target = x;
    this.v = 0;
  }
}

type FrameFn = (dt: number, now: number) => boolean | void;
const subs = new Set<FrameFn>();
let raf = 0;
let last = 0;

function loop(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  for (const f of [...subs]) if (f(dt, now) === false) subs.delete(f);
  raf = subs.size ? requestAnimationFrame(loop) : 0;
}

/** Run `fn` every frame until it returns false or the returned stop() is called. */
export function onFrame(fn: FrameFn): () => void {
  subs.add(fn);
  if (!raf && typeof requestAnimationFrame !== 'undefined') {
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
  return () => subs.delete(fn);
}

export const hex = (rgb: number, a = 1): string =>
  a >= 1 ? '#' + rgb.toString(16).padStart(6, '0') : `rgba(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255},${a})`;
