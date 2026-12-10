/**
 * Cartridge labels (06 "Each one gets a generated label art and a title", 18 "Cartridge labels").
 * Label art is derived only from the Cartridge's matter, Dimension and seed, so the same Cartridge
 * always prints the same label. `labelPlan` is pure (tested); `drawLabel` paints it on a canvas.
 */
import type { Cartridge } from '../storage/cartridge';
import { catalogueNumber } from '../storage/cartridge';
import { dimensionBySlot } from '../data/dimensions';
import { HOME_HUES, Kind } from '../core/types';

export const WARRANTY = [
  'WARRANTY VOID IF UNIVERSE IS OPENED.',
  'DO NOT STORE NEAR OTHER REALITIES.',
  'CONTENTS MAY SETTLE DURING PLAY.',
  'NOT RESPONSIBLE FOR DEJA VU.',
  'KEEP AWAY FROM EVENT HORIZONS.',
  'ONE UNIVERSE PER CARTRIDGE. MOSTLY.',
  'IF FOUND, DO NOT RETURN TO SENDER.',
  'ACCURATE AT TIME OF PRINTING.',
  'TESTED ON 22 UNITS. THE 23RD IS FINE.',
  'BEST BEFORE THE HEAT DEATH.',
  'REMOVE PROTECTIVE VOID BEFORE USE.',
  'MAY CONTAIN TRACES OF OTHER PHYSICS.',
  'NO USER-SERVICEABLE PARTS. NO INSIDE.',
  'DO NOT BLOW ON THE CONTACTS. IT HEARS.',
  'SERIAL NUMBER MAY VARY BETWEEN READINGS.',
  'OBSERVED BEHAVIOUR NOT COVERED.',
] as const;

/** Tiny deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 0x23;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable hash of the Cartridge's recipe (matter, Dimension, seed), never its title. */
export function cartHash(c: Cartridge): number {
  let h = 0x811c9dc5 ^ (c.seed >>> 0);
  const mix = (v: number): void => {
    h ^= Math.round(v * 1000) | 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  mix(c.dimension.slot);
  for (const o of c.matter) {
    mix(o.kind);
    mix(o.nx);
    mix(o.ny);
    mix(o.radius);
  }
  mix(c.ghosts.length);
  return h >>> 0;
}

/**
 * Printed on about one label in 23 instead (18 "Easter eggs", D53): Operator 24 as a line in the small print that
 * nobody has accounted for. A separate pick, so the common lines above stay where they were. Never explained.
 */
export const WARRANTY_RARE = [
  'OPERATOR 24 NOT INCLUDED.',
  'COVERS OPERATORS 1 TO 23 ONLY.',
  'FOR OPERATOR 24, SEE APPENDIX Z.',
] as const;
export const RARE_WARRANTY_ONE_IN = 23;

export function warrantyLine(c: Cartridge): string {
  const h = cartHash(c);
  const r = Math.imul(h ^ 0x18, 0x9e3779b1) >>> 0;
  if (r % RARE_WARRANTY_ONE_IN === 0) return WARRANTY_RARE[(r >>> 8) % WARRANTY_RARE.length];
  return WARRANTY[h % WARRANTY.length];
}

export function catalogueOf(c: Cartridge): string {
  return c.label.catalogue || catalogueNumber(c.seed);
}

export type LabelMark =
  | { t: 'ring'; x: number; y: number; r: number; hue: number }
  | { t: 'dot'; x: number; y: number; r: number; hue: number }
  | { t: 'line'; x: number; y: number; x2: number; y2: number; hue: number }
  | { t: 'hole'; x: number; y: number; r: number; hue: number };

export interface LabelPlan {
  tint: number;
  accent: number;
  /** Stripe pattern across the top band (1 = lit), 23 cells. */
  stripes: number[];
  /** Matter, in label space 0..1 (window below the band). */
  marks: LabelMark[];
  /** Ghost count, drawn as pale tally pips. */
  ghosts: number;
}

/** The label art as primitives. Deterministic in (matter, Dimension, seed). */
export function labelPlan(c: Cartridge): LabelPlan {
  const dim = dimensionBySlot(c.dimension.slot);
  const r = rng(cartHash(c));
  const stripes = Array.from({ length: 23 }, () => (r() < 0.42 ? 1 : 0));
  const marks: LabelMark[] = [];
  const P = (nx: number, ny: number): [number, number] => [0.5 + nx * 0.92, 0.5 - ny * 0.92];
  for (const o of c.matter.slice(0, 64)) {
    const [x, y] = P(o.nx, o.ny);
    const hue = HOME_HUES[o.kind] ?? dim.palette.accent;
    if (o.kind === Kind.Pulsar) marks.push({ t: 'ring', x, y, r: 0.05 + 0.02 * (o.rate % 3), hue });
    else if (o.kind === Kind.Mass) marks.push({ t: 'dot', x, y, r: Math.min(0.12, 0.02 + o.radius * 0.6), hue });
    else if (o.kind === Kind.String) {
      const [x2, y2] = P(o.nx2, o.ny2);
      marks.push({ t: 'line', x, y, x2, y2, hue });
    } else if (o.kind === Kind.Void) marks.push({ t: 'hole', x, y, r: Math.min(0.14, 0.03 + o.radius * 0.6), hue });
  }
  // An empty Cartridge still gets a constellation from its seed.
  if (marks.length === 0) {
    const n = 3 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) marks.push({ t: 'dot', x: 0.12 + r() * 0.76, y: 0.15 + r() * 0.7, r: 0.015 + r() * 0.03, hue: dim.palette.accent });
    marks.push({ t: 'ring', x: 0.5, y: 0.5, r: 0.06, hue: HOME_HUES[Kind.Pulsar] });
  }
  return { tint: dim.palette.tint, accent: dim.palette.accent, stripes, marks, ghosts: Math.min(23, c.ghosts.length) };
}

const rgba = (c: number, a: number): string => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

/** Paint the label (w × h CSS px) into a 2D context already scaled for DPR. */
export function drawLabel(ctx: CanvasRenderingContext2D, plan: LabelPlan, w: number, h: number): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  // Card stock: the Dimension's tint, lifted, with a faint print grain of scanlines.
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, rgba(plan.tint, 1));
  g.addColorStop(1, '#020306');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Top band: 23 stripes in the accent.
  const band = Math.max(4, Math.round(h * 0.16));
  const cw = w / 23;
  for (let i = 0; i < 23; i++) {
    ctx.fillStyle = rgba(plan.accent, plan.stripes[i] ? 0.85 : 0.14);
    ctx.fillRect(Math.round(i * cw), 0, Math.max(1, Math.round(cw) - 1), band);
  }
  // Window.
  const wy = band + 2;
  const wh = h - wy - 2;
  ctx.beginPath();
  ctx.rect(2, wy, w - 4, wh);
  ctx.clip();
  ctx.globalCompositeOperation = 'lighter';
  const S = Math.min(w - 4, wh);
  const X = (x: number): number => 2 + (w - 4) / 2 + (x - 0.5) * (w - 4);
  const Y = (y: number): number => wy + y * wh;
  for (const m of plan.marks) {
    if (m.t === 'line') {
      ctx.strokeStyle = rgba(m.hue, 0.85);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X(m.x), Y(m.y));
      ctx.lineTo(X(m.x2), Y(m.y2));
      ctx.stroke();
      continue;
    }
    const rr = Math.max(1.2, m.r * S);
    if (m.t === 'ring') {
      ctx.strokeStyle = rgba(m.hue, 0.8);
      ctx.lineWidth = 1;
      for (let k = 1; k <= 3; k++) {
        ctx.globalAlpha = 1 / k;
        ctx.beginPath();
        ctx.arc(X(m.x), Y(m.y), rr * k, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (m.t === 'dot') {
      const gr = ctx.createRadialGradient(X(m.x), Y(m.y), 0, X(m.x), Y(m.y), rr * 2.2);
      gr.addColorStop(0, rgba(m.hue, 0.95));
      gr.addColorStop(0.45, rgba(m.hue, 0.4));
      gr.addColorStop(1, rgba(m.hue, 0));
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(X(m.x), Y(m.y), rr * 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = rgba(m.hue, 0.7);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(X(m.x), Y(m.y), rr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  // Ghost tally, bottom right.
  for (let i = 0; i < plan.ghosts; i++) {
    ctx.fillStyle = 'rgba(255,63,210,0.7)';
    ctx.fillRect(w - 5 - i * 3, h - 5, 2, 2);
  }
  ctx.restore();
}
