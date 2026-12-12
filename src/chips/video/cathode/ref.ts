/**
 * The CPU reference tube: the same phosphor maths as Cathode's GPU passes (decay, Gaussian beam, dwell dots, tone),
 * at a small size and without the bloom. Tests and the Node contact sheet use it to see the picture and to put it
 * through the flash analyser. Not used at run time.
 */
import type { VideoFrame } from '../types';
import { CathodeBeam } from './beam';
import { phosphorColours, tone, DECAY_EPS, reprojection, type Reprojection } from './phosphor';

export class CathodeRef {
  readonly E: Float32Array;
  readonly rgba: Uint8Array;
  private ph = new Float32Array(9);
  private col = new Float32Array(3);
  constructor(
    readonly W: number,
    readonly H: number,
  ) {
    this.E = new Float32Array(W * H * 3);
    this.rgba = new Uint8Array(W * H * 4);
  }

  private E2: Float32Array | null = null;
  private readonly rp: Reprojection = { move: false, cut: false, k: 1, sx: 0, sy: 0 };

  /** Decay the phosphor, strike this frame's segments, tone to RGBA. */
  frame(beam: CathodeBeam, f: VideoFrame): void {
    const { W, H, E } = this;
    const rp = reprojection(beam.track, Math.min(W, H), this.rp);
    if (rp.move) this.carry(rp);
    const keep = rp.cut ? 0 : Math.exp((-Math.max(0, f.dt) * beam.decayMul) / Math.max(0.01, beam.tau));
    for (let i = 0; i < E.length; i++) {
      const v = E[i] * keep - DECAY_EPS;
      E[i] = v > 0 ? v : 0;
    }
    const S = Math.min(W, H);
    const sig = Math.max(0.8, S / 700) * beam.widthMul;
    const em = beam.emit;
    for (let k = 0; k < beam.ne; k++) {
      const o = k * 8;
      const ax = W / 2 + em[o] * S;
      const ay = H / 2 - em[o + 1] * S;
      const bx = W / 2 + em[o + 2] * S;
      const by = H / 2 - em[o + 3] * S;
      const I = em[o + 4];
      const ch = em[o + 5] | 0;
      const dwell = em[o + 6];
      const R = sig * 3;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - R));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + R));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - R));
      const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by) + R));
      const dx = bx - ax;
      const dy = by - ay;
      const L2 = dx * dx + dy * dy;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5 - ax;
          const py = y + 0.5 - ay;
          const tr = L2 > 1e-9 ? (px * dx + py * dy) / L2 : 0;
          const t = Math.max(0, Math.min(1, tr));
          const qx = px - dx * t;
          const qy = py - dy * t;
          const d2 = (qx * qx + qy * qy) / (sig * sig);
          // Each end cap is half-strength, so two segments meeting at a joint add up to one line, not a bead.
          let e = I * Math.exp(-d2) * (tr < 0 || tr > 1 ? 0.5 : 1);
          if (dwell > 0) e += I * 0.6 * Math.exp(-(px * px + py * py) / (sig * sig * 2.6));
          if (e > 1e-4) E[(y * W + x) * 3 + ch] += e;
        }
      }
    }
    phosphorColours(beam.rom.phosphor, f.palette.accent, this.ph);
    const c = this.col;
    for (let i = 0; i < W * H; i++) {
      tone(E[i * 3], E[i * 3 + 1], E[i * 3 + 2], this.ph, c, 0);
      this.rgba[i * 4] = Math.round(c[0] * 255);
      this.rgba[i * 4 + 1] = Math.round(c[1] * 255);
      this.rgba[i * 4 + 2] = Math.round(c[2] * 255);
      this.rgba[i * 4 + 3] = 255;
    }
  }

  /** The GPU decay pass's camera read (shaders.ts DECAY_FS), bilinear, black outside. Rows here run downwards. */
  private carry(rp: Reprojection): void {
    const { W, H, E } = this;
    if (!this.E2 || this.E2.length !== E.length) this.E2 = new Float32Array(E.length);
    const src = this.E2;
    src.set(E);
    const cx = W / 2;
    const cy = H / 2;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Pixel centre, y up as on the GPU, then back to rows.
        const qx = cx + (x + 0.5 - cx) * rp.k + rp.sx;
        const qyUp = cy + (H - y - 0.5 - cy) * rp.k + rp.sy;
        const o = (y * W + x) * 3;
        if (qx < 0 || qyUp < 0 || qx > W || qyUp > H) {
          E[o] = E[o + 1] = E[o + 2] = 0;
          continue;
        }
        const qy = H - qyUp;
        const fx = qx - 0.5;
        const fy = qy - 0.5;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const xa = Math.max(0, Math.min(W - 1, x0));
        const xb = Math.max(0, Math.min(W - 1, x0 + 1));
        const ya = Math.max(0, Math.min(H - 1, y0));
        const yb = Math.max(0, Math.min(H - 1, y0 + 1));
        for (let ch = 0; ch < 3; ch++) {
          const a = src[(ya * W + xa) * 3 + ch] * (1 - tx) + src[(ya * W + xb) * 3 + ch] * tx;
          const b = src[(yb * W + xa) * 3 + ch] * (1 - tx) + src[(yb * W + xb) * 3 + ch] * tx;
          E[o + ch] = a * (1 - ty) + b * ty;
        }
      }
    }
  }
}
