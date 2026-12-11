/**
 * Lab N0 (throwaway): the off-screen glints go into the chip's picture, before Safe Light (rule 10), so Safe Light
 * judges the final image. The glints are drawn on a 2D canvas that is never shown; after each chip draws its
 * frame, that canvas is laid over the chip's target. In N1 the host does this (26 "Off-screen glints").
 */

/** What the lab needs of a video chip: it draws into a target. */
export interface RendersInto<T> {
  render(frame: unknown, target: T): void;
}

const WRAPPED = Symbol('glints');

/**
 * Wrap a chip's `render` so `after(target)` runs straight after the chip has drawn into that target (and so before
 * anything the render core does next, Safe Light last). Wrapping twice does nothing.
 */
export function drawAfterChip<T>(chip: RendersInto<T>, after: (target: T) => void): boolean {
  const c = chip as RendersInto<T> & { [WRAPPED]?: true };
  if (c[WRAPPED]) return false;
  const render = chip.render.bind(chip);
  c.render = (frame, target) => {
    render(frame, target);
    after(target);
  };
  c[WRAPPED] = true;
  return true;
}

const VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
// The canvas is top-down; GL targets are bottom-up.
const FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 o;
void main() { o = texture(uTex, vec2(vUv.x, 1.0 - vUv.y)); }`;

/** Lays the glint canvas over a chip's target (premultiplied "over"). */
export class GlintLayer {
  private prog: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly source: HTMLCanvasElement,
  ) {}

  private init(): boolean {
    const gl = this.gl;
    if (this.prog) return true;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return false;
    this.prog = p;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.vao = gl.createVertexArray();
    return true;
  }

  /** Draw over `target` (call only with something on the canvas). Leaves the GL state as the render core expects. */
  drawOver(target: { fbo: WebGLFramebuffer | null; width: number; height: number }): void {
    const gl = this.gl;
    if (gl.isContextLost() || !this.init()) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(this.prog);
    gl.uniform1i(gl.getUniformLocation(this.prog!, 'uTex'), 0);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}
