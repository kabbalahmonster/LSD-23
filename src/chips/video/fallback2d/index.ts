/**
 * Canvas 2D renderer for browsers without WebGL2 (20 §3). Simple and tasteful: the same shapes as
 * Nebula (it reuses Nebula's scene builder), drawn with 2D primitives, with phosphor trails and the
 * same Safe Light logic in JavaScript (24: "Canvas 2D fallback: applies the same logic in JavaScript").
 *
 * Draws into an offscreen scene canvas, analyses it BEFORE showing it, then composites it onto the
 * visible canvas with the Safe Light blend weight (globalAlpha over the previous output).
 */
import { SafeLightCpu } from '../../../safety/safelight-cpu';
import { SL_COLS, SL_ROWS } from '../../../safety/safelight-math';
import type { QualityProfile } from '../../../render/quality';
import type { VideoFrame, VideoChipStats } from '../types';
import { NebulaScene, INST_FLOATS, PARTICLE_FLOATS } from '../nebula/scene';
import { SHAPE } from '../nebula/shaders';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const rgb = (r: number, g: number, b: number, a: number) =>
  `rgba(${Math.min(255, Math.round(r * 255))},${Math.min(255, Math.round(g * 255))},${Math.min(255, Math.round(b * 255))},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

export class Fallback2D {
  private out: Ctx2D;
  private sceneC: OffscreenCanvas | HTMLCanvasElement;
  private sc: Ctx2D;
  private tiny: OffscreenCanvas | HTMLCanvasElement;
  private tc: Ctx2D;
  private scene = new NebulaScene(1024);
  private safe = new SafeLightCpu();
  private w = 1;
  private h = 1;
  private worldW = 1;
  private worldH = 1;
  private k = 1;
  private lum = new Float32Array(SL_COLS * SL_ROWS);
  private red = new Float32Array(SL_COLS * SL_ROWS);

  constructor(ctx: Ctx2D) {
    this.out = ctx;
    this.sceneC = makeCanvas(1, 1);
    this.sc = this.sceneC.getContext('2d') as Ctx2D;
    this.tiny = makeCanvas(SL_COLS, SL_ROWS);
    this.tc = this.tiny.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx2D;
    this.scene.particles.scale = 0.2;
  }

  setSettings(s: { safeLight: boolean; reducedMotion: boolean }): void {
    this.safe.setSettings({ enabled: s.safeLight, reducedMotion: s.reducedMotion });
  }

  setQuality(q: QualityProfile): void {
    this.scene.particles.scale = q.particles > 0 ? 0.2 : 0;
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    const s = Math.min(w, h);
    this.worldW = w / s;
    this.worldH = h / s;
    this.k = s;
    this.sceneC.width = w;
    this.sceneC.height = h;
    this.sc.fillStyle = '#000';
    this.sc.fillRect(0, 0, w, h);
  }

  stats(): VideoChipStats {
    return { unitsUsed: this.scene.injectorsUsed, sharing: this.scene.sharing };
  }

  /** Diagnostic: cells of the last analysed scene (in) and of the visible output (out). */
  debugCells(inLum: Float32Array, inRed: Float32Array, outLum: Float32Array, outRed: Float32Array): void {
    inLum.set(this.lum);
    inRed.set(this.red);
    this.tc.drawImage((this.out as CanvasRenderingContext2D).canvas as CanvasImageSource, 0, 0, SL_COLS, SL_ROWS);
    this.cellsFromTiny(outLum, outRed);
  }

  private cellsFromTiny(lum: Float32Array, red: Float32Array): void {
    const img = this.tc.getImageData(0, 0, SL_COLS, SL_ROWS);
    const lin = (v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    for (let i = 0; i < SL_COLS * SL_ROWS; i++) {
      const R = lin(img.data[i * 4]);
      const G = lin(img.data[i * 4 + 1]);
      const B = lin(img.data[i * 4 + 2]);
      lum[i] = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      const s = R + G + B;
      red[i] = s > 1e-6 && R / s >= 0.8 ? Math.max(0, R - G - B) : 0;
    }
  }

  safeLightState(): [number, number] {
    return [this.safe.analyser.fraction, this.safe.engage];
  }

  private X(x: number): number {
    return this.w / 2 + x * this.k;
  }
  private Y(y: number): number {
    return this.h / 2 - y * this.k;
  }

  render(f: VideoFrame): void {
    if (this.w !== f.screen.pxW || this.h !== f.screen.pxH) this.resize(f.screen.pxW, f.screen.pxH);
    this.scene.build(f);
    const g = this.scene.g;
    const c = this.sc;
    // Phosphor: fade the previous scene instead of clearing it.
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.fillStyle = `rgba(0,0,0,${(1 - g.phosphorKeep * 0.97).toFixed(3)})`;
    c.fillRect(0, 0, this.w, this.h);
    c.globalCompositeOperation = 'lighter';
    const L = this.scene.rings;
    for (let i = 0; i < L.count; i++) this.shape(L.data, i * INST_FLOATS);
    const Q = this.scene.quads;
    for (let i = 0; i < Q.count; i++) this.shape(Q.data, i * INST_FLOATS);
    this.particles(f.wall);
    // Voids: true black with an ultraviolet rim.
    c.globalCompositeOperation = 'source-over';
    const kc = f.palette.kinds;
    for (let i = 0; i < g.voidCount; i++) {
      const x = this.X(g.voids[i * 4]);
      const y = this.Y(g.voids[i * 4 + 1]);
      const r = g.voids[i * 4 + 2] * this.k;
      c.fillStyle = '#000';
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = rgb(kc[18], kc[19], kc[20], 0.8 + g.voidRim[i * 4] * 0.2);
      c.lineWidth = Math.max(1.5, r * 0.06);
      c.beginPath();
      for (let a = 0; a <= 48; a++) {
        const t = (a / 48) * Math.PI * 2;
        const wob = 1.04 + Math.sin(t * 5 + f.wall * 1.7) * 0.012;
        const px = x + Math.cos(t) * r * wob;
        const py = y + Math.sin(t) * r * wob;
        if (a === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.stroke();
    }

    // Safe Light: analyse the scene before it is shown, then blend onto the previous output.
    this.tc.drawImage(this.sceneC as CanvasImageSource, 0, 0, SL_COLS, SL_ROWS);
    this.cellsFromTiny(this.lum, this.red);
    this.safe.analyseCells(this.lum, this.red, f.dt);
    const wgt = this.safe.uniformWeight(f.dt);
    const o = this.out;
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = Math.max(0.004, Math.min(1, wgt));
    o.drawImage(this.sceneC as CanvasImageSource, 0, 0);
    // Tint the void with presence (silence stays black).
    const t = f.palette.tint;
    if (g.presence > 0.01 && wgt >= 1) {
      o.globalCompositeOperation = 'lighter';
      o.globalAlpha = 1;
      o.fillStyle = rgb(t[0] * g.presence, t[1] * g.presence, t[2] * g.presence, 1);
      o.fillRect(0, 0, this.w, this.h);
    }
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'source-over';
  }

  private particles(wall: number): void {
    const P = this.scene.particles;
    const d = P.data;
    const c = this.sc;
    for (let i = 0; i < P.cap; i++) {
      const o = i * PARTICLE_FLOATS;
      const age = wall - d[o + 4];
      if (age < 0 || age > d[o + 5]) continue;
      const drag = Math.max(0.01, d[o + 11]);
      const k = (1 - Math.exp(-drag * age)) / drag;
      const x = this.X(d[o] + d[o + 2] * k);
      const y = this.Y(d[o + 1] + d[o + 3] * k);
      const fade = Math.pow(1 - age / d[o + 5], 1.6);
      const s = Math.max(1.5, d[o + 6] * this.k);
      c.fillStyle = rgb(d[o + 8], d[o + 9], d[o + 10], fade);
      c.fillRect(x - s / 2, y - s / 2, s, s);
    }
    P.clean();
  }

  private glowDot(x: number, y: number, r: number, R: number, G: number, B: number, I: number): void {
    const c = this.sc;
    const rr = Math.max(1, r);
    const gr = c.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, rgb(R * I, G * I, B * I, 1));
    gr.addColorStop(0.35, rgb(R * I * 0.45, G * I * 0.45, B * I * 0.45, 1));
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gr;
    c.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }

  private shape(d: Float32Array, o: number): void {
    const c = this.sc;
    const shape = d[o + 3] | 0;
    const x = this.X(d[o]);
    const y = this.Y(d[o + 1]);
    const k = this.k;
    const R = d[o + 4];
    const G = d[o + 5];
    const B = d[o + 6];
    const I = Math.min(2, d[o + 7]);
    if (I < 0.003) return;
    switch (shape) {
      case SHAPE.dot:
      case SHAPE.touch:
        this.glowDot(x, y, Math.max(2, d[o + 8] * k * 3.2), R, G, B, I);
        break;
      case SHAPE.ring:
      case SHAPE.beatRing: {
        c.strokeStyle = rgb(R * I, G * I, B * I, 1);
        c.lineWidth = Math.max(1, (shape === SHAPE.ring ? d[o + 9] * 2 : 0.0015) * k);
        if (shape === SHAPE.beatRing) {
          c.strokeStyle = rgb(R, G, B, d[o + 9] * 1.5);
          c.setLineDash([1.5, Math.max(4, 0.018 * k - 1.5)]);
        }
        c.beginPath();
        c.arc(x, y, Math.max(0.5, d[o + 8] * k), 0, Math.PI * 2);
        c.stroke();
        c.setLineDash([]);
        break;
      }
      case SHAPE.seg: {
        c.strokeStyle = rgb(R * I, G * I, B * I, 1);
        c.lineCap = 'round';
        c.lineWidth = Math.max(1, d[o + 10] * k * 2);
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(this.X(d[o + 8]), this.Y(d[o + 9]));
        c.stroke();
        break;
      }
      case SHAPE.string: {
        const x2 = this.X(d[o + 8]);
        const y2 = this.Y(d[o + 9]);
        const amp = d[o + 11] * k * Math.cos(d[o + 12]);
        const dx = x2 - x;
        const dy = y2 - y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        c.strokeStyle = rgb(R * I, G * I, B * I, 1);
        c.lineWidth = Math.max(1, d[o + 10] * k * 2);
        c.beginPath();
        for (let s = 0; s <= 24; s++) {
          const u = s / 24;
          const off = amp * Math.sin(Math.PI * u);
          const px = x + dx * u - nx * off;
          const py = y + dy * u - ny * off;
          if (s === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.stroke();
        break;
      }
      case SHAPE.mass: {
        const r = d[o + 8] * k;
        const gr = c.createRadialGradient(x, y, 0, x, y, r * 1.5);
        gr.addColorStop(0, rgb(1, 0.96, 0.88, Math.min(1, 0.5 + d[o + 9])));
        gr.addColorStop(0.3, rgb(R * I, G * I, B * I, 1));
        gr.addColorStop(0.66, rgb(R * 0.6, G * 0.6, B * 0.6, 1));
        gr.addColorStop(0.7, rgb(R * 0.15, G * 0.15, B * 0.15, 1));
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr;
        c.fillRect(x - r * 1.5, y - r * 1.5, r * 3, r * 3);
        break;
      }
      case SHAPE.pulsar: {
        const r = d[o + 8] * k;
        const br = d[o + 9];
        this.glowDot(x, y, r * (2 + br), R, G, B, I * (1 + br));
        c.strokeStyle = rgb(R * I, G * I, B * I, 0.8);
        c.lineWidth = 1;
        const s = r * (2.5 + 2 * br);
        c.beginPath();
        c.moveTo(x - s, y - s);
        c.lineTo(x + s, y + s);
        c.moveTo(x - s, y + s);
        c.lineTo(x + s, y - s);
        c.stroke();
        break;
      }
      case SHAPE.visitor: {
        const s = d[o + 8] * k;
        const rot = d[o + 9];
        c.save();
        c.translate(x, y);
        c.rotate(-rot);
        c.strokeStyle = rgb(R * I, G * I, B * I, 1);
        c.lineWidth = Math.max(1.2, s * 0.15);
        c.beginPath();
        c.moveTo(s, 0);
        c.lineTo(0, s * 0.7);
        c.lineTo(-s, 0);
        c.lineTo(0, -s * 0.7);
        c.closePath();
        c.stroke();
        c.restore();
        break;
      }
      case SHAPE.ripple: {
        const lam = d[o + 8] * k;
        const ext = d[o + 10] * k;
        const ph = d[o + 9] * k;
        c.lineWidth = 1;
        for (let r = ph % lam; r < ext; r += lam) {
          if (r < 1) continue;
          c.strokeStyle = rgb(R, G, B, I * (1 - r / ext) * 0.6);
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.stroke();
        }
        break;
      }
      default:
        break;
    }
  }
}
