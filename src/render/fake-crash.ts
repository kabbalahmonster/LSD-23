/**
 * The Fake Crash picture (13 §Five stages, stage 5): "the picture locks up into garbage tiles … touches still
 * work, punching holes in the garbage". Drawn by the render core over the chip's image and BEFORE Safe Light,
 * so Safe Light filters it like anything else (rule 10). Lives outside every chip: any video chip can crash.
 *
 * - When: the snapshot's SH.stagedUntil (written by the Corruption engine while the crash holds the Sim's time,
 *   read at the audible time like the rest of the snapshot) is later than the audible sample.
 * - What: a static mosaic of 8 × 8 tiles whose bit rows are real Working Memory bytes (the machine, seen for a
 *   moment), coloured from the live palette, dimmed, in horizontal runs like a dead console's VRAM. Built once per
 *   crash, from a seed, so it never animates: nothing flickers, and it can't strobe.
 * - Holes: each active touch shows the live world through a soft-edged circle that grows while held.
 * - Safety: low brightness (CRASH_MAX_LEVEL), static, one change in and one out per crash (at most one crash in
 *   23 bars). With reduced motion the garbage fades in and out over CRASH_FADE_REDUCED_S instead of cutting.
 *   Safe Light still follows and still has the last word.
 *
 * The 2D fallback composites the same image into its RGBA buffer (`paintRGBA`) before its own Safe Light.
 */
import { SH, TS } from '../core/protocol';
import { Program, FULLSCREEN_VS } from './gl';
import type { Palette } from '../chips/video/palette';
import type { TouchView } from '../chips/video/types';

/** Cells across the short side (the Glyph grid: a cell is 1/23 su). */
export const CRASH_CELLS_SHORT = 23;
/** Brightest a garbage pixel may be, 0..1 per channel (kept well under a flash). */
export const CRASH_MAX_LEVEL = 0.5;
/** Share of tiles left black. */
export const CRASH_BLANK = 0.3;
/** Hole radius (su) at the press, at full growth, and the growth time (s). */
export const HOLE_R0 = 0.06;
export const HOLE_R1 = 0.15;
export const HOLE_GROW_S = 0.8;
/** Reduced motion: fade the garbage in and out over this long instead of cutting (s). */
export const CRASH_FADE_REDUCED_S = 0.3;
/** Most holes drawn (the touch-state frame holds 10). */
export const MAX_HOLES = 10;

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * Build the garbage mosaic: (cols × 8) × (rows × 8) RGBA, row 0 at the top. Tile bit rows come from `mem`
 * (anywhere from $2000 to $BFFF: patches, programs, palettes, video tables); colours from the palette's ramp and
 * kinds. Deterministic in (mem, seed, cols, rows).
 */
export function buildCrashImage(mem: Uint8Array | null, palette: Palette | null, seed: number, cols: number, rows: number, out?: Uint8Array): Uint8Array {
  const w = cols * 8;
  const h = rows * 8;
  const img = out && out.length === w * h * 4 ? out : new Uint8Array(w * h * 4);
  img.fill(0);
  const s = seed >>> 0;
  const col = (k: number, rgb: Float32Array | null, i: number, dflt: number): number => (rgb && rgb.length > i * 3 + k ? rgb[i * 3 + k] : dflt);
  for (let cy = 0; cy < rows; cy++) {
    // Horizontal runs: one tile repeated across a stretch of the row, as a dead console's VRAM often looks.
    const runLen = 1 + (hash(s, cy, 7) % 9);
    for (let cx = 0; cx < cols; cx++) {
      const run = Math.floor(cx / runLen);
      const th = hash(s, cy * 131 + run, 11);
      if ((th % 1000) / 1000 < CRASH_BLANK) continue;
      const addr = 0x2000 + ((th >>> 8) % 0xa000) & ~7;
      const ci = th % 16;
      const useKind = (th >>> 4) & 1;
      const rgb = useKind ? (palette ? palette.kinds : null) : palette ? palette.ramp : null;
      const idx = useKind ? ci % 8 : ci;
      const lvl = CRASH_MAX_LEVEL * (0.45 + 0.55 * (((th >>> 20) & 255) / 255));
      const r = Math.min(1, col(0, rgb, idx, 0.6)) * lvl;
      const g = Math.min(1, col(1, rgb, idx, 0.5)) * lvl;
      const b = Math.min(1, col(2, rgb, idx, 0.7)) * lvl;
      // The background of a lit tile: a faint version of its colour.
      const br = r * 0.15;
      const bg = g * 0.15;
      const bb = b * 0.15;
      for (let py = 0; py < 8; py++) {
        let bits = mem ? mem[(addr + py) & 0xffff] : hash(s, cx, cy * 8 + py) & 255;
        if (bits === 0 && mem) bits = hash(s, addr, py) & 255; // all-zero tables would read as blank: the machine still shows something
        const row = (cy * 8 + py) * w;
        for (let px = 0; px < 8; px++) {
          const on = (bits >> (7 - px)) & 1;
          const o = (row + cx * 8 + px) * 4;
          img[o] = Math.round((on ? r : br) * 255);
          img[o + 1] = Math.round((on ? g : bg) * 255);
          img[o + 2] = Math.round((on ? b : bb) * 255);
          img[o + 3] = 255;
        }
      }
    }
  }
  return img;
}

/** Hole radius in su for a touch pressed `ageS` seconds ago. */
export function holeRadius(ageS: number): number {
  const k = Math.min(1, Math.max(0, ageS / HOLE_GROW_S));
  return HOLE_R0 + (HOLE_R1 - HOLE_R0) * k;
}

/** Garbage opacity for this frame: 1 while it holds, or a short fade at each end with reduced motion. */
export function crashAlpha(sample: number, start: number, end: number, sampleRate: number, reducedMotion: boolean): number {
  if (!(sample >= start && sample < end)) return 0;
  if (!reducedMotion) return 1;
  const f = CRASH_FADE_REDUCED_S * sampleRate;
  return Math.max(0, Math.min(1, (sample - start) / f, (end - sample) / f));
}

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uImg;
uniform vec2 uRes;      // target px
uniform vec2 uGrid;     // cols, rows
uniform float uShort;   // short side px
uniform float uAlpha;
uniform int uHoles;
uniform vec4 uHole[${MAX_HOLES}]; // x su, y su, r su
void main() {
  vec2 su = (vUv - 0.5) * uRes / uShort;
  vec2 cell = vec2(su.x * ${CRASH_CELLS_SHORT}.0 + uGrid.x * 0.5, uGrid.y * 0.5 - su.y * ${CRASH_CELLS_SHORT}.0);
  vec3 c = texture(uImg, cell / uGrid).rgb;
  float a = uAlpha;
  for (int i = 0; i < ${MAX_HOLES}; i++) {
    if (i >= uHoles) break;
    float d = length(su - uHole[i].xy);
    a *= smoothstep(uHole[i].z * 0.8, uHole[i].z, d);
  }
  o = vec4(c, a);
}`;

/** Per-frame Fake Crash state, shared by the GPU and 2D paths. */
export class FakeCrashLayer {
  /** Audible start and end of the crash on screen (0 = none). */
  start = 0;
  end = 0;
  cols = 0;
  rows = 0;
  img: Uint8Array = new Uint8Array(0);
  /** Holes this frame: x, y, r (su). */
  readonly holes = new Float32Array(MAX_HOLES * 3);
  /**
   * Fingers arrive in view su (26, N1: the host moves them into the camera's view); the holes are on the glass, in
   * screen su = view su × zoom. Set by the render host each frame (1 while the field is closed).
   */
  holeScale = 1;
  holeCount = 0;
  alpha = 0;
  private prog: Program | null = null;
  private tex: WebGLTexture | null = null;
  private texDirty = false;
  private gl: WebGL2RenderingContext | null = null;

  /**
   * Update from this frame's snapshot. Returns true when the garbage is on screen. `cols`/`rows` are the grid the
   * image covers (the GPU path: the whole screen; the 2D path: its own buffer's cells).
   */
  update(snap: Float64Array, hasWorld: boolean, sample: number, sampleRate: number, reducedMotion: boolean, cols: number, rows: number, mem: Uint8Array | null, palette: Palette | null, touches: TouchView | null): boolean {
    const until = hasWorld ? snap[SH.stagedUntil] : 0;
    const live = until > 0 && Number.isFinite(sample) && sample < until;
    let fresh = false;
    if (live) {
      if (this.end === 0 || !(sample < this.end)) {
        this.start = sample; // a new crash, from the audible time it was first seen
        fresh = true;
      }
      this.end = until; // a Reseat can move the end earlier; the picture stays the same
    }
    if (this.end === 0 || !(sample < this.end)) {
      this.alpha = 0;
      this.start = this.end = 0;
      this.holeCount = 0;
      return false;
    }
    const c = Math.max(1, cols | 0);
    const r = Math.max(1, rows | 0);
    if (fresh || c !== this.cols || r !== this.rows) {
      this.cols = c;
      this.rows = r;
      this.img = buildCrashImage(mem, palette, Math.floor(this.start) ^ 0x5eed, c, r, this.img);
      this.texDirty = true;
    }
    this.alpha = crashAlpha(sample, this.start, this.end, sampleRate, reducedMotion);
    this.readHoles(touches);
    return this.alpha > 0;
  }

  private readHoles(t: TouchView | null): void {
    let n = 0;
    if (t) {
      const d = t.data;
      const count = Math.min(t.count, MAX_HOLES);
      for (let i = 0; i < count; i++) {
        const o = TS.base + i * TS.stride;
        const age = (t.nowMs - d[o + TS.downMs]) / 1000;
        this.holes[n * 3] = d[o + TS.x] * this.holeScale;
        this.holes[n * 3 + 1] = d[o + TS.y] * this.holeScale;
        this.holes[n * 3 + 2] = holeRadius(Number.isFinite(age) ? age : 0);
        n++;
      }
    }
    this.holeCount = n;
  }

  // ── GPU path ──

  initGl(gl: WebGL2RenderingContext): void {
    this.gl = gl;
    this.prog = new Program(gl, FULLSCREEN_VS, FS, 'fake-crash');
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texDirty = true;
  }

  lost(): void {
    this.prog = null;
    this.tex = null;
    this.gl = null;
  }

  /** Draw over the bound target (`w` × `h` px), alpha-blended, holes cut. The caller binds the target and a VAO. */
  drawGl(w: number, h: number): void {
    const gl = this.gl;
    const p = this.prog;
    if (!gl || !p || !this.tex || this.alpha <= 0 || this.img.length === 0) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.texDirty) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.cols * 8, this.rows * 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.img);
      this.texDirty = false;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    p.use()
      .tex('uImg', 0, this.tex)
      .f2('uRes', w, h)
      .f2('uGrid', this.cols, this.rows)
      .f1('uShort', Math.max(1, Math.min(w, h)))
      .f1('uAlpha', this.alpha)
      .i1('uHoles', this.holeCount);
    for (let i = 0; i < this.holeCount; i++) p.f4(`uHole[${i}]`, this.holes[i * 3], this.holes[i * 3 + 1], this.holes[i * 3 + 2], 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  // ── 2D path ──

  /**
   * Composite into an RGBA buffer of `bw` × `bh` px covering `cols` × `rows` cells of 8 px, centred on the world
   * (the Glyph fallback's own buffer). Same image, same holes.
   */
  paintRGBA(buf: Uint8ClampedArray | Uint8Array, bw: number, bh: number): void {
    if (this.alpha <= 0 || this.img.length !== bw * bh * 4) return;
    const img = this.img;
    const a = this.alpha;
    const hc = this.holeCount;
    const hx = this.holes;
    const cellsX = bw / 8;
    const cellsY = bh / 8;
    for (let y = 0; y < bh; y++) {
      const sy = (cellsY / 2 - (y + 0.5) / 8) / CRASH_CELLS_SHORT;
      for (let x = 0; x < bw; x++) {
        const sx = ((x + 0.5) / 8 - cellsX / 2) / CRASH_CELLS_SHORT;
        let k = a;
        for (let i = 0; i < hc; i++) {
          const r = hx[i * 3 + 2];
          const d = Math.hypot(sx - hx[i * 3], sy - hx[i * 3 + 1]);
          if (d < r) k *= d < r * 0.8 ? 0 : (d - r * 0.8) / (r * 0.2);
        }
        if (k <= 0) continue;
        const o = (y * bw + x) * 4;
        buf[o] = buf[o] * (1 - k) + img[o] * k;
        buf[o + 1] = buf[o + 1] * (1 - k) + img[o + 1] * k;
        buf[o + 2] = buf[o + 2] * (1 - k) + img[o + 2] * k;
      }
    }
  }
}
