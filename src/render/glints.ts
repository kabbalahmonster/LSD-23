/**
 * Off-screen glints (26 "Picture", N1; rule 1: everything audible is visible). Drawn by the render host, so every
 * chip gets them: a small, colour-independent mark on the screen edge for each AUDIBLE object outside the view,
 * pointing at it and sized by its loudness (the Chip Report's voice amplitude, after the distance gain).
 *
 * The glints go into the chip's own picture, straight after the chip renders and BEFORE Safe Light (rule 10), so
 * Safe Light judges the final image. They're small (at most GLINT_MAX_PX CSS px), steady and slew-limited (they grow
 * over about a tenth of a second and shrink over half a second, slower with Reduced motion), so they can't flash.
 * High contrast: opaque, with a thicker dark outline and a bigger minimum size. Only while the field is open.
 *
 * GlintTracker is the DOM-free half (testable in Node, allocation-free per frame); GlintGl and drawGlints2d draw.
 */
import { SH, OF, OE, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_MAX_OBJECTS } from '../core/protocol';
import { Kind } from '../core/types';
import { wrap, glintAt, type CameraState } from '../core/camera';
import type { VoiceLookup } from '../chips/video/types';

/** Most glints drawn at once (the loudest win). */
export const GLINT_MAX = 24;
/** Inset from the screen edge, CSS px. */
export const GLINT_INSET = 14;
/** Size range (CSS px, tip to tail). */
export const GLINT_MIN_PX = 5;
export const GLINT_MAX_PX = 16;
/** Below this level a glint isn't drawn. */
export const GLINT_FLOOR = 0.004;
/** Slew time constants, s: [up, down] (Reduced motion: slower both ways). */
export const GLINT_SLEW: readonly [number, number] = [0.12, 0.5];
export const GLINT_SLEW_RM: readonly [number, number] = [0.35, 0.9];
/** Floats per output glint: x, y (CSS px, top-left origin), angle (rad, outward, y down), size (CSS px), alpha. */
export const GLINT_FLOATS = 5;

export interface GlintLook {
  reducedMotion: boolean;
  highContrast: boolean;
}

/** Glint size (CSS px) for a slewed level. */
export function glintSize(level: number, highContrast: boolean): number {
  const s = GLINT_MIN_PX + Math.min(1, Math.sqrt(Math.max(0, level) / 0.25)) * (GLINT_MAX_PX - GLINT_MIN_PX);
  return highContrast ? Math.max(7, s) : s;
}

export class GlintTracker {
  private readonly ids = new Float64Array(SNAP_MAX_OBJECTS);
  private readonly lvl = new Float64Array(SNAP_MAX_OBJECTS);
  private readonly seen = new Uint8Array(SNAP_MAX_OBJECTS);
  private readonly slot = new Map<number, number>();
  private n = 0;
  /** This frame's glints (GLINT_FLOATS each), loudest first is NOT guaranteed. */
  readonly out = new Float32Array(GLINT_MAX * GLINT_FLOATS);
  count = 0;
  private readonly tmp = { x: 0, y: 0 };

  /** Forget everything (field closed, world reset). */
  clear(): void {
    this.n = 0;
    this.count = 0;
    this.slot.clear();
  }

  /** Tracked objects (diagnostic). */
  get tracked(): number {
    return this.n;
  }

  /**
   * One frame: `world` is the interpolated snapshot in WORLD su (before the view), `cam` the camera, `cssW/cssH` the
   * screen in CSS px. Returns the number of glints to draw (in `out`).
   */
  update(world: Float64Array, hasWorld: boolean, report: Float64Array | null, voices: VoiceLookup, cam: CameraState, cssW: number, cssH: number, dt: number, look: GlintLook): number {
    this.count = 0;
    if (cam.tiles <= 1) {
      if (this.n > 0) this.clear();
      return 0;
    }
    const [tUp, tDown] = look.reducedMotion ? GLINT_SLEW_RM : GLINT_SLEW;
    const kUp = 1 - Math.exp(-Math.max(0, dt) / tUp);
    const kDown = 1 - Math.exp(-Math.max(0, dt) / tDown);
    const short = Math.max(1, Math.min(cssW, cssH));
    const s = short * cam.zoom; // CSS px per world su
    const halfW = cssW / 2;
    const halfH = cssH / 2;
    this.seen.fill(0, 0, this.n);
    const count = hasWorld ? Math.min(SNAP_MAX_OBJECTS, world[SH.objectCount] | 0) : 0;
    for (let i = 0; i < count; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = world[o + OF.kind] | 0;
      if (kind === Kind.Pulse) continue; // a wavefront isn't a place
      const id = world[o + OF.id];
      const vo = report ? voices.get(id) : -1;
      const amp = vo >= 0 && report ? Math.max(0, Math.min(1, report[vo + VF.amp])) : 0;
      let k = this.slot.get(id);
      if (k === undefined) {
        if (amp <= GLINT_FLOOR || this.n >= SNAP_MAX_OBJECTS) continue;
        k = this.n++;
        this.ids[k] = id;
        this.lvl[k] = 0;
        this.slot.set(id, k);
      }
      this.seen[k] = 1;
      // Where it is, the short way round, in CSS px (y down). A String glints from its middle.
      let wx = world[o + OF.x];
      let wy = world[o + OF.y];
      if (kind === Kind.String) {
        wx += wrap(world[o + OE.string.x2] - wx, cam.fieldW) / 2;
        wy += wrap(world[o + OE.string.y2] - wy, cam.fieldH) / 2;
      }
      const vx = wrap(wx - cam.x, cam.fieldW);
      const vy = wrap(wy - cam.y, cam.fieldH);
      const px = halfW + vx * s;
      const py = halfH - vy * s;
      const r = Math.max(0, world[o + OF.radius]) * s;
      const off = px < -r || px > cssW + r || py < -r || py > cssH + r;
      // On screen the object speaks for itself: the glint fades away (so it never pops back in at full size).
      const target = off ? amp : 0;
      const prev = this.lvl[k];
      const lv = prev + (target - prev) * (target > prev ? kUp : kDown);
      this.lvl[k] = lv;
      if (!off || lv < GLINT_FLOOR) continue;
      const g = glintAt(px, py, cssW, cssH, GLINT_INSET);
      if (!g) continue;
      this.emit(g.x, g.y, g.angle, glintSize(lv, look.highContrast), Math.min(1, lv / 0.02), lv);
    }
    // Objects gone from the world: forget them (no glint for something that isn't there).
    for (let k = this.n - 1; k >= 0; k--) {
      if (this.seen[k]) continue;
      this.slot.delete(this.ids[k]);
      const last = --this.n;
      if (k !== last) {
        this.ids[k] = this.ids[last];
        this.lvl[k] = this.lvl[last];
        this.seen[k] = this.seen[last];
        this.slot.set(this.ids[k], k);
      }
    }
    return this.count;
  }

  private emit(x: number, y: number, angle: number, size: number, alpha: number, level: number): void {
    let k = this.count;
    if (k >= GLINT_MAX) {
      // Full: the quietest one drawn so far makes room (sizes order the same way as levels).
      let q = 0;
      for (let i = 1; i < GLINT_MAX; i++) if (this.out[i * GLINT_FLOATS + 3] < this.out[q * GLINT_FLOATS + 3]) q = i;
      if (this.out[q * GLINT_FLOATS + 3] >= size) return;
      k = q;
    } else this.count++;
    const o = k * GLINT_FLOATS;
    this.out[o] = x;
    this.out[o + 1] = y;
    this.out[o + 2] = angle;
    this.out[o + 3] = size;
    this.out[o + 4] = alpha;
    void level;
  }
}

const TRI = [0.7, 0, -0.5, 0.6, -0.5, -0.6];

/**
 * The glint's triangle (CSS px), pointing outward along `angle`: tip at +0.7 size, tail corners at −0.5 size,
 * ±0.6 size. `grow` px is added all round (the outline). Writes 6 numbers into `out` at `o`.
 */
export function glintTriangle(x: number, y: number, angle: number, size: number, grow: number, out: Float32Array | number[], o: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // Centroid at (−0.1 size, 0); scale about it so the outline is even.
  const k = (size + grow * 2.2) / size;
  const cx = -0.1 * size;
  for (let i = 0; i < 3; i++) {
    const lx = cx + (TRI[i * 2] * size - cx) * k;
    const ly = TRI[i * 2 + 1] * size * k;
    out[o + i * 2] = x + lx * c - ly * s;
    out[o + i * 2 + 1] = y + lx * s + ly * c;
  }
}

/** Outline and fill colours (premultiplied later): white-ish fill, near-black outline. */
const FILL = [0.96, 0.94, 0.9];
const LINE = [0, 0, 0];
const outlinePx = (hc: boolean) => (hc ? 3 : 2);
const fillAlpha = (hc: boolean) => (hc ? 1 : 0.85);

const TRI2D = new Float32Array(6);

/** Draw the tracker's glints on a 2D context whose pixels are `scale` × CSS px (the Canvas 2D fallback). */
export function drawGlints2d(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, t: GlintTracker, scale: number, highContrast: boolean): void {
  if (t.count === 0) return;
  const tri = TRI2D;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < t.count; i++) {
    const o = i * GLINT_FLOATS;
    const a = t.out[o + 4];
    for (let pass = 0; pass < 2; pass++) {
      glintTriangle(t.out[o], t.out[o + 1], t.out[o + 2], t.out[o + 3], pass === 0 ? outlinePx(highContrast) : 0, tri, 0);
      ctx.beginPath();
      ctx.moveTo(tri[0], tri[1]);
      ctx.lineTo(tri[2], tri[3]);
      ctx.lineTo(tri[4], tri[5]);
      ctx.closePath();
      const c = pass === 0 ? LINE : FILL;
      ctx.globalAlpha = a * (pass === 0 ? 0.9 : fillAlpha(highContrast));
      ctx.fillStyle = `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
      ctx.fill();
    }
  }
  ctx.restore();
}

const VS = `#version 300 es
layout(location = 0) in vec2 aP;   // CSS px, top-left origin
layout(location = 1) in vec4 aC;   // premultiplied colour
uniform vec2 uCss;
out vec4 vC;
void main() {
  vC = aC;
  gl_Position = vec4(aP.x / uCss.x * 2.0 - 1.0, 1.0 - aP.y / uCss.y * 2.0, 0.0, 1.0);
}`;
const FS = `#version 300 es
precision mediump float;
in vec4 vC;
out vec4 o;
void main() { o = vC; }`;

/** 2 triangles (outline, fill) × 3 vertices × (2 position + 4 colour). */
const VERT_FLOATS = 6;
const PER_GLINT = 2 * 3 * VERT_FLOATS;

/** Draws the tracker's glints into a chip's target (WebGL2), premultiplied "over". */
export class GlintGl {
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buf: WebGLBuffer | null = null;
  private uCss: WebGLUniformLocation | null = null;
  private readonly verts = new Float32Array(GLINT_MAX * PER_GLINT);
  private readonly tri = new Float32Array(6);

  constructor(private readonly gl: WebGL2RenderingContext) {}

  private init(): boolean {
    if (this.prog) return true;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    const vs = sh(gl.VERTEX_SHADER, VS);
    const fs = sh(gl.FRAGMENT_SHADER, FS);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error('[render] glint program', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return false;
    }
    this.prog = p;
    this.uCss = gl.getUniformLocation(p, 'uCss');
    this.buf = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, VERT_FLOATS * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, VERT_FLOATS * 4, 8);
    gl.bindVertexArray(null);
    return true;
  }

  /** Draw over `target` (CSS size cssW × cssH maps onto its whole pixel area). Leaves blending off, no VAO bound. */
  draw(t: GlintTracker, target: { fbo: WebGLFramebuffer | null; width: number; height: number }, cssW: number, cssH: number, highContrast: boolean): void {
    if (t.count === 0) return;
    const gl = this.gl;
    if (gl.isContextLost() || !this.init()) return;
    const v = this.verts;
    let w = 0;
    for (let i = 0; i < t.count; i++) {
      const o = i * GLINT_FLOATS;
      const a = t.out[o + 4];
      for (let pass = 0; pass < 2; pass++) {
        glintTriangle(t.out[o], t.out[o + 1], t.out[o + 2], t.out[o + 3], pass === 0 ? outlinePx(highContrast) : 0, this.tri, 0);
        const c = pass === 0 ? LINE : FILL;
        const al = a * (pass === 0 ? 0.9 : fillAlpha(highContrast));
        for (let k = 0; k < 3; k++) {
          v[w++] = this.tri[k * 2];
          v[w++] = this.tri[k * 2 + 1];
          v[w++] = c[0] * al;
          v[w++] = c[1] * al;
          v[w++] = c[2] * al;
          v[w++] = al;
        }
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(this.prog);
    gl.uniform2f(this.uCss, cssW, cssH);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, v, 0, w);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, w / VERT_FLOATS);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /** The context was lost: forget handles. */
  lost(): void {
    this.prog = null;
    this.vao = null;
    this.buf = null;
  }

  dispose(): void {
    const gl = this.gl;
    if (this.prog) gl.deleteProgram(this.prog);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.buf) gl.deleteBuffer(this.buf);
    this.lost();
  }
}

/**
 * Paint the tracker's glints into an RGBA buffer (sRGB bytes, `scale` px per CSS px), "over", outline then fill.
 * The CPU twin of GlintGl / drawGlints2d, for tests that judge the protected picture without a GPU or a canvas.
 */
export function paintGlintsRGBA(t: GlintTracker, rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, scale: number, highContrast: boolean): void {
  const tri = TRI2D;
  for (let i = 0; i < t.count; i++) {
    const o = i * GLINT_FLOATS;
    const a = t.out[o + 4];
    for (let pass = 0; pass < 2; pass++) {
      glintTriangle(t.out[o] * scale, t.out[o + 1] * scale, t.out[o + 2], t.out[o + 3] * scale, (pass === 0 ? outlinePx(highContrast) : 0) * scale, tri, 0);
      const c = pass === 0 ? LINE : FILL;
      const al = a * (pass === 0 ? 0.9 : fillAlpha(highContrast));
      const x0 = Math.max(0, Math.floor(Math.min(tri[0], tri[2], tri[4])));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(tri[0], tri[2], tri[4])));
      const y0 = Math.max(0, Math.floor(Math.min(tri[1], tri[3], tri[5])));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(tri[1], tri[3], tri[5])));
      const edge = (ax: number, ay: number, bx: number, by: number, px: number, py: number) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      const area = edge(tri[0], tri[1], tri[2], tri[3], tri[4], tri[5]);
      if (area === 0) continue;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          const e0 = edge(tri[0], tri[1], tri[2], tri[3], px, py) / area;
          const e1 = edge(tri[2], tri[3], tri[4], tri[5], px, py) / area;
          const e2 = edge(tri[4], tri[5], tri[0], tri[1], px, py) / area;
          if (e0 < 0 || e1 < 0 || e2 < 0) continue;
          const k = (y * w + x) * 4;
          for (let ch = 0; ch < 3; ch++) rgba[k + ch] = Math.round(rgba[k + ch] * (1 - al) + c[ch] * 255 * al);
        }
    }
  }
}
