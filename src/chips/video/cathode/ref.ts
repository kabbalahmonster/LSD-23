/**
 * The CPU reference tube: the same phosphor maths as Cathode's GPU passes (decay, Gaussian beam, dwell dots, tone),
 * at a small size and without the bloom. Tests and the Node contact sheet use it to see the picture and to put it
 * through the flash analyser. Not used at run time.
 */
import type { VideoFrame } from '../types';
import { CathodeBeam } from './beam';
import { phosphorColours, tone, DECAY_EPS } from './phosphor';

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

  /** Decay the phosphor, strike this frame's segments, tone to RGBA. */
  frame(beam: CathodeBeam, f: VideoFrame): void {
    const { W, H, E } = this;
    const keep = Math.exp((-Math.max(0, f.dt) * beam.decayMul) / Math.max(0.01, beam.tau));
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
}
