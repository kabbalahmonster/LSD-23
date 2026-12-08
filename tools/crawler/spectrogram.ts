/**
 * Spectrogram contact sheets for the Combo Crawler (24 §The Combo Crawler: "a contact sheet of
 * spectrograms"). No dependencies: a radix-2 FFT, a log-frequency spectrogram, a 3×5 pixel font for
 * tile labels, and a minimal PNG writer on `node:zlib`. Tooling only (allocation is fine).
 */
import { deflateSync } from 'node:zlib';

// ───────────────────────────── PNG ─────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encode an RGB image (w × h × 3 bytes) as PNG. */
export function encodePng(w: number, h: number, rgb: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ───────────────────────────── FFT and spectrogram ─────────────────────────────

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

export interface Spectrogram {
  w: number;
  h: number;
  /** 0..1 per pixel, row 0 = highest frequency. */
  v: Float32Array;
}

/** Log-frequency spectrogram (40 Hz … 16 kHz), dB mapped −90…−6 dBFS onto 0..1. */
export function spectrogram(left: Float32Array, right: Float32Array, sr: number, w = 240, h = 96, n = 1024): Spectrogram {
  const len = left.length;
  const v = new Float32Array(w * h);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const hop = Math.max(1, Math.floor((len - n) / w));
  const fLo = 40;
  const fHi = Math.min(16000, sr / 2);
  const mag = new Float64Array(n / 2);
  for (let x = 0; x < w; x++) {
    const o = x * hop;
    for (let i = 0; i < n; i++) {
      const s = o + i < len ? (left[o + i] + right[o + i]) * 0.5 : 0;
      re[i] = s * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(re[k], im[k]) / (n / 4);
    for (let y = 0; y < h; y++) {
      const f0 = fLo * Math.pow(fHi / fLo, (h - 1 - y) / h);
      const f1 = fLo * Math.pow(fHi / fLo, (h - y) / h);
      let k0 = Math.floor((f0 * n) / sr);
      let k1 = Math.ceil((f1 * n) / sr);
      if (k1 <= k0) k1 = k0 + 1;
      if (k0 < 1) k0 = 1;
      let m = 0;
      for (let k = k0; k < k1 && k < n / 2; k++) if (mag[k] > m) m = mag[k];
      const db = m > 1e-9 ? 20 * Math.log10(m) : -120;
      const t = (db + 90) / 84;
      v[y * w + x] = t < 0 ? 0 : t > 1 ? 1 : t;
    }
  }
  return { w, h, v };
}

/** Void-dark to ultraviolet to magenta to amber to white (the app's own light). */
function colour(t: number): [number, number, number] {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 0],
    [0.3, 40, 10, 90],
    [0.55, 170, 30, 160],
    [0.78, 255, 140, 40],
    [1, 255, 250, 220],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [a, ar, ag, ab] = stops[i - 1];
      const [b, br, bg, bb] = stops[i];
      const u = (t - a) / (b - a);
      return [ar + (br - ar) * u, ag + (bg - ag) * u, ab + (bb - ab) * u];
    }
  }
  return [255, 250, 220];
}

// ───────────────────────────── tiny font ─────────────────────────────

/** 3×5 glyphs, rows top to bottom, 3 bits each (MSB left). */
const FONT: Record<string, number[]> = {
  '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7], '3': [7, 1, 7, 1, 7], '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7], '6': [7, 4, 7, 5, 7], '7': [7, 1, 1, 1, 1], '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 7],
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [7, 4, 4, 4, 7], D: [6, 5, 5, 5, 6], E: [7, 4, 6, 4, 7], F: [7, 4, 6, 4, 4],
  G: [7, 4, 5, 5, 7], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 7], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [7, 5, 5, 5, 7], P: [7, 5, 7, 4, 4], Q: [7, 5, 5, 7, 1], R: [6, 5, 6, 5, 5],
  S: [7, 4, 7, 1, 7], T: [7, 2, 2, 2, 2], U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2], Z: [7, 1, 2, 4, 7], ' ': [0, 0, 0, 0, 0], '-': [0, 0, 7, 0, 0], '/': [1, 1, 2, 4, 4], '.': [0, 0, 0, 0, 2],
};

class Canvas {
  readonly rgb: Uint8Array;
  constructor(readonly w: number, readonly h: number) {
    this.rgb = new Uint8Array(w * h * 3);
  }
  px(x: number, y: number, c: readonly [number, number, number]): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const o = (y * this.w + x) * 3;
    this.rgb[o] = c[0];
    this.rgb[o + 1] = c[1];
    this.rgb[o + 2] = c[2];
  }
  rect(x: number, y: number, w: number, h: number, c: readonly [number, number, number]): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c);
  }
  text(x: number, y: number, s: string, c: readonly [number, number, number], scale = 1): void {
    let cx = x;
    for (const ch of s.toUpperCase()) {
      const g = FONT[ch] ?? FONT[' '];
      for (let r = 0; r < 5; r++) for (let b = 0; b < 3; b++) if (g[r] & (4 >> b)) this.rect(cx + b * scale, y + r * scale, scale, scale, c);
      cx += 4 * scale;
    }
  }
}

export interface Tile {
  label: string;
  spec: Spectrogram;
  failed?: boolean;
}

/** Lay tiles out in a grid with a title strip; failed tiles get a red frame. */
export function contactSheet(title: string, tiles: Tile[], cols = 4): Uint8Array {
  const tw = tiles[0]?.spec.w ?? 240;
  const th = tiles[0]?.spec.h ?? 96;
  const pad = 6;
  const lab = 9;
  const head = 18;
  const rows = Math.max(1, Math.ceil(tiles.length / cols));
  const W = pad + cols * (tw + pad);
  const H = head + rows * (th + lab + pad) + pad;
  const cv = new Canvas(W, H);
  cv.rect(0, 0, W, H, [10, 10, 14]);
  cv.text(pad, 5, title, [220, 220, 230], 2);
  tiles.forEach((t, i) => {
    const x0 = pad + (i % cols) * (tw + pad);
    const y0 = head + Math.floor(i / cols) * (th + lab + pad);
    cv.text(x0, y0, t.label, t.failed ? [255, 80, 80] : [170, 170, 190]);
    const y1 = y0 + lab;
    if (t.failed) cv.rect(x0 - 2, y1 - 2, tw + 4, th + 4, [200, 30, 30]);
    for (let y = 0; y < t.spec.h; y++) for (let x = 0; x < t.spec.w; x++) cv.px(x0 + x, y1 + y, colour(t.spec.v[y * t.spec.w + x]));
  });
  return encodePng(W, H, cv.rgb);
}
