/**
 * Stream energies in the picture (27-stream-energies.md §Picture, D60): the shapes every video chip draws for
 * Fire, Lightning and Acid, from the snapshot's energy code (OE.stream.energy) and effects section
 * (SNAP_FX_BASE: pools, drops, arcs). Shape, never colour alone: Fire is a tapered trail thick at the head with
 * rising embers; Lightning a jagged line with short branches, and thin jagged arcs to its targets; Acid a sagging
 * ribbon with drops, and pools as rippling circles. Plasma draws nothing extra (today's ribbon).
 *
 * Geometry only, in su: each chip passes a small sink that draws a line, a dot and a ring in its own style (its
 * own characters, sprites, beam or spans), so the energies read in every chip's language.
 *
 * Safe Light: Lightning must read through shape and motion, not brightness. Arcs are thin, each is drawn for
 * ARC_SHOW_S (at least 3 frames), and its intensity ramps up and down (a sine envelope from 0) instead of
 * stepping. Its branches change only when the Stream lays a new segment (on the grid), never per frame.
 * Reduced motion: Fire's embers halve; Lightning's branches and jitter are reduced; Acid's ripples are stilled.
 *
 * Pure and allocation-free: safe in the render worker and in Node tests.
 */
import { OE, SNAP_POINTS_BASE, SNAP_FX_BASE, FX, FX_ARCS, FX_DROPS, FX_POOLS, SH } from '../../core/protocol';
import { Energy, toEnergy } from '../../core/types';

/** Mirrors src/world/energy.ts ARC_SHOW_S (render code doesn't import the World). */
export const ARC_SHOW_S = 0.15;
/** Embers per Fire Stream (halved under reduced motion). */
export const EMBERS = 6;

export interface EnergySink {
  /** A thin line in su; `I` intensity (0..~1.3), `w` thickness hint in su. */
  line(x0: number, y0: number, x1: number, y1: number, I: number, w: number): void;
  /** A dot of radius `r` su. */
  dot(x: number, y: number, r: number, I: number): void;
  /** A circle outline of radius `r` su. */
  ring(x: number, y: number, r: number, I: number): void;
  /** The energy whose colour the next calls should use (Fire ember, Lightning white-blue, Acid green). Optional. */
  tone?(energy: number): void;
}

/** Suggested colours per energy (0xRRGGBB): Plasma's magenta, Fire's ember, Lightning's white-blue, Acid's green. */
export const ENERGY_TONES: readonly number[] = [0xff3fd2, 0xff7a2a, 0xbfe4ff, 0x9dff3a];

/** Deterministic 0..1 hash (no Math.random in pictures: frames must repeat). */
export function h01(a: number, b: number): number {
  let x = (Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d) >>> 0;
  x ^= x >>> 12;
  return (x >>> 0) / 4294967296;
}

/** The energy code of the Stream record at `o` (0 for anything odd). */
export function streamEnergy(s: Float64Array, o: number): number {
  return o + OE.stream.energy < s.length ? toEnergy(s[o + OE.stream.energy]) : 0;
}

const pt = (s: Float64Array, first: number, i: number, xy: 0 | 1): number => s[SNAP_POINTS_BASE + (first + i) * 2 + xy];

/**
 * The extra shape for one Stream (after the chip has drawn its own ribbon). `t` is the snapshot time in seconds
 * (sample time / rate); `I` the chip's intensity for this object. Plasma: nothing.
 */
export function drawStreamEnergy(s: Float64Array, o: number, t: number, I: number, reducedMotion: boolean, sink: EnergySink): void {
  const e = streamEnergy(s, o);
  if (e === Energy.Plasma) return;
  const first = s[o + OE.stream.first] | 0;
  const count = Math.min(64, s[o + OE.stream.count] | 0);
  if (count < 1 || SNAP_POINTS_BASE + (first + count) * 2 > s.length) return;
  const width = Math.max(0.004, s[o + OE.stream.width] || 0.012);
  const id = s[o] | 0;
  const hx = pt(s, first, count - 1, 0);
  const hy = pt(s, first, count - 1, 1);
  sink.tone?.(e);
  if (e === Energy.Fire) {
    // A fireball: thick at the head, tapering down the tail.
    const n = Math.min(10, count);
    for (let k = 0; k < n; k++) {
      const i = count - 1 - k;
      const u = 1 - k / n;
      sink.dot(pt(s, first, i, 0), pt(s, first, i, 1), width * (0.6 + 2.6 * u * u), I * (0.35 + 0.65 * u));
    }
    // Rising embers (decorative, caused by the audible Stream): each rises from a point on the tail and fades.
    const embers = reducedMotion ? EMBERS / 2 : EMBERS;
    for (let m = 0; m < embers; m++) {
      const period = 0.7 + 0.5 * h01(id, m);
      const ph = (t / period + h01(id + 7, m)) % 1;
      const cycle = Math.floor(t / period + h01(id + 7, m));
      const i = Math.floor(h01(id + cycle, m + 31) * count);
      const x = pt(s, first, Math.min(count - 1, i), 0) + (h01(cycle, m + id) - 0.5) * width * 3 + Math.sin(ph * 6 + m) * width * 0.8;
      const y = pt(s, first, Math.min(count - 1, i), 1) + ph * 0.06;
      sink.dot(x, y, width * 0.35, I * 0.7 * Math.sin(Math.PI * ph));
    }
    return;
  }
  if (e === Energy.Lightning) {
    // Short branches off the jagged trail. They change only when a new segment is laid (OE.stream.energyTime).
    const seg = s[o + OE.stream.energyTime] | 0;
    const every = reducedMotion ? 4 : 2;
    const len = reducedMotion ? 0.018 : 0.03;
    for (let i = 1; i < count - 1; i += every) {
      const ax = pt(s, first, i - 1, 0);
      const ay = pt(s, first, i - 1, 1);
      const bx = pt(s, first, i, 0);
      const by = pt(s, first, i, 1);
      const d = Math.hypot(bx - ax, by - ay);
      if (d < 1e-6) continue;
      const side = h01(id + seg, i) < 0.5 ? -1 : 1;
      const ang = Math.atan2(by - ay, bx - ax) + side * (0.5 + 0.5 * h01(id, i + seg));
      const l = len * (0.6 + 0.6 * h01(seg, i + id));
      const mx = bx + Math.cos(ang) * l * 0.55 + (reducedMotion ? 0 : (h01(i, seg) - 0.5) * l * 0.4);
      const my = by + Math.sin(ang) * l * 0.55;
      sink.line(bx, by, mx, my, I * 0.6, width * 0.25);
      sink.line(mx, my, bx + Math.cos(ang + side * 0.35) * l, by + Math.sin(ang + side * 0.35) * l, I * 0.4, width * 0.2);
    }
    sink.dot(hx, hy, width * 0.9, I * 0.9);
    return;
  }
  // Acid: drops hang from the sagging ribbon and swell before they fall.
  const step = 6;
  for (let i = step >> 1; i < count; i += step) {
    const x = pt(s, first, i, 0);
    const y = pt(s, first, i, 1);
    const ph = reducedMotion ? 0.5 : (t * 0.6 + h01(id, i)) % 1;
    const hang = width * (1 + 2.2 * ph);
    sink.line(x, y, x, y - hang, I * 0.55, width * 0.35);
    sink.dot(x, y - hang, width * (0.45 + 0.35 * ph), I * 0.8);
  }
}

/** The effects section: Acid pools and drops, Lightning arcs. Once per frame, after the objects. */
export function drawEnergyFx(s: Float64Array, sampleRate: number, I: number, reducedMotion: boolean, sink: EnergySink): void {
  const b = SNAP_FX_BASE;
  if (b + FX.arcs + FX_ARCS * 6 > s.length) return;
  const sr = sampleRate > 0 ? sampleRate : 48000;
  const now = s[SH.time];
  const tS = now / sr;
  const np = Math.min(FX_POOLS, s[b + FX.poolCount] | 0);
  const nd = Math.min(FX_DROPS, s[b + FX.dropCount] | 0);
  const na = Math.min(FX_ARCS, s[b + FX.arcCount] | 0);
  if (np + nd + na === 0) return;
  if (np + nd > 0) sink.tone?.(Energy.Acid);
  for (let k = 0; k < np; k++) {
    const p = b + FX.pools + k * 4;
    const x = s[p];
    const y = s[p + 1];
    const r = s[p + 2] || 0.03;
    const age = Math.max(0, (now - s[p + 3]) / sr);
    const fadeIn = Math.min(1, age / 0.15);
    sink.dot(x, y, r * 0.8, I * 0.25 * fadeIn);
    if (reducedMotion) sink.ring(x, y, r, I * 0.6 * fadeIn);
    else {
      // Rippling: two rings walking outward.
      for (let q = 0; q < 2; q++) {
        const ph = (tS * 0.8 + q * 0.5 + x * 3) % 1;
        sink.ring(x, y, r * (0.45 + 0.6 * ph), I * 0.6 * fadeIn * (1 - ph * 0.7));
      }
    }
  }
  for (let k = 0; k < nd; k++) {
    const p = b + FX.drops + k * 4;
    sink.dot(s[p], s[p + 1], 0.006, I * 0.85);
    sink.line(s[p], s[p + 1], s[p], s[p + 1] + 0.012, I * 0.4, 0.003);
  }
  if (na > 0) sink.tone?.(Energy.Lightning);
  for (let k = 0; k < na; k++) {
    const p = b + FX.arcs + k * 6;
    const age = (now - s[p + 4]) / sr;
    const a = age / ARC_SHOW_S;
    if (!(a >= 0 && a < 1)) continue;
    // Ramped, never stepped: a sine envelope from 0, peak mid-life, back to 0.
    const env = Math.sin(Math.PI * a);
    const Ia = I * Math.min(1, s[p + 5] || 1) * env;
    const x0 = s[p];
    const y0 = s[p + 1];
    const x1 = s[p + 2];
    const y1 = s[p + 3];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    const nx = -dy / d;
    const ny = dx / d;
    const seed = s[p + 4] | 0;
    const parts = reducedMotion ? 2 : 4;
    const jag = d * (reducedMotion ? 0.06 : 0.14);
    let px = x0;
    let py = y0;
    for (let q = 1; q <= parts; q++) {
      const u = q / parts;
      const off = q === parts ? 0 : (h01(seed, q + k) - 0.5) * 2 * jag;
      const qx = x0 + dx * u + nx * off;
      const qy = y0 + dy * u + ny * off;
      sink.line(px, py, qx, qy, Ia, 0.002);
      px = qx;
      py = qy;
    }
  }
}
