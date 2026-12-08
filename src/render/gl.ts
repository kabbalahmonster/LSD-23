/**
 * Small hand-written WebGL2 helpers (no scene graph; 20 §6). Shared by video chips.
 */

export type TargetFormat = 'rgba8' | 'rgba16f' | 'rg16f' | 'r16f';

export interface GlCaps {
  floatTargets: boolean;
  floatLinear: boolean;
  timerQuery: unknown | null;
  renderer: string;
  vendor: string;
  maxTextureSize: number;
}

export function detectCaps(gl: WebGL2RenderingContext): GlCaps {
  const cbf = gl.getExtension('EXT_color_buffer_float');
  const cbhf = cbf ? null : gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_float_linear');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  let renderer = '';
  let vendor = '';
  try {
    renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    vendor = String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
  } catch {
    /* privacy-restricted */
  }
  return {
    floatTargets: !!(cbf || cbhf),
    floatLinear: true, // half-float textures are always filterable in WebGL2
    timerQuery: gl.getExtension('EXT_disjoint_timer_query_webgl2'),
    renderer,
    vendor,
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
  };
}

/** Fullscreen triangle from gl_VertexID; `vUv` 0..1. */
export const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export class Program {
  readonly prog: WebGLProgram;
  private readonly locs = new Map<string, WebGLUniformLocation | null>();
  constructor(
    private gl: WebGL2RenderingContext,
    vs: string,
    fs: string,
    readonly name: string,
    attribs?: Record<string, number>,
  ) {
    const p = gl.createProgram()!;
    const v = compile(gl, gl.VERTEX_SHADER, vs, name);
    const f = compile(gl, gl.FRAGMENT_SHADER, fs, name);
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    if (attribs) for (const k in attribs) gl.bindAttribLocation(p, attribs[k], k);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`[${name}] link: ${gl.getProgramInfoLog(p)}`);
    }
    gl.deleteShader(v);
    gl.deleteShader(f);
    this.prog = p;
  }
  use(): this {
    this.gl.useProgram(this.prog);
    return this;
  }
  u(name: string): WebGLUniformLocation | null {
    let l = this.locs.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.prog, name);
      this.locs.set(name, l);
    }
    return l;
  }
  f1(n: string, a: number): this {
    this.gl.uniform1f(this.u(n), a);
    return this;
  }
  f2(n: string, a: number, b: number): this {
    this.gl.uniform2f(this.u(n), a, b);
    return this;
  }
  f3(n: string, a: number, b: number, c: number): this {
    this.gl.uniform3f(this.u(n), a, b, c);
    return this;
  }
  f4(n: string, a: number, b: number, c: number, d: number): this {
    this.gl.uniform4f(this.u(n), a, b, c, d);
    return this;
  }
  i1(n: string, a: number): this {
    this.gl.uniform1i(this.u(n), a);
    return this;
  }
  /** Bind a texture to unit `unit` and point sampler `n` at it. */
  tex(n: string, unit: number, t: WebGLTexture | null): this {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(this.u(n), unit);
    return this;
  }
  dispose(): void {
    this.gl.deleteProgram(this.prog);
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, name: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(s);
    const lines = src
      .split('\n')
      .map((l, i) => `${i + 1}: ${l}`)
      .join('\n');
    throw new Error(`[${name}] ${type === gl.VERTEX_SHADER ? 'vs' : 'fs'} compile: ${log}\n${lines}`);
  }
  return s;
}

function formatInfo(gl: WebGL2RenderingContext, f: TargetFormat, floatOk: boolean): [number, number, number] {
  if (!floatOk || f === 'rgba8') return [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
  if (f === 'rgba16f') return [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
  if (f === 'rg16f') return [gl.RG16F, gl.RG, gl.HALF_FLOAT];
  return [gl.R16F, gl.RED, gl.HALF_FLOAT];
}

export class Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  constructor(
    private gl: WebGL2RenderingContext,
    public width: number,
    public height: number,
    readonly format: TargetFormat,
    readonly floatOk: boolean,
    readonly filter: 'linear' | 'nearest' = 'linear',
  ) {
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
    this.alloc();
  }
  private alloc(): void {
    const gl = this.gl;
    const [ifmt, fmt, type] = formatInfo(gl, this.format, this.floatOk);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const flt = this.filter === 'linear' ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, this.width, this.height, 0, fmt, type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  resize(w: number, h: number): boolean {
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    if (w === this.width && h === this.height) return false;
    this.width = w;
    this.height = h;
    this.alloc();
    return true;
  }
  bind(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }
  clear(r = 0, g = 0, b = 0, a = 0): void {
    const gl = this.gl;
    this.bind();
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  dispose(): void {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

/** Ping-pong pair. `read` is the current state; draw into `write`, then `swap()`. */
export class DoubleTarget {
  read: Target;
  write: Target;
  constructor(gl: WebGL2RenderingContext, w: number, h: number, format: TargetFormat, floatOk: boolean, filter: 'linear' | 'nearest' = 'linear') {
    this.read = new Target(gl, w, h, format, floatOk, filter);
    this.write = new Target(gl, w, h, format, floatOk, filter);
  }
  swap(): void {
    const t = this.read;
    this.read = this.write;
    this.write = t;
  }
  resize(w: number, h: number): boolean {
    const a = this.read.resize(w, h);
    this.write.resize(w, h);
    return a;
  }
  get width(): number {
    return this.read.width;
  }
  get height(): number {
    return this.read.height;
  }
  dispose(): void {
    this.read.dispose();
    this.write.dispose();
  }
}

/** Draw the fullscreen triangle (an empty VAO must be bound). */
export function drawFullscreen(gl: WebGL2RenderingContext): void {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
