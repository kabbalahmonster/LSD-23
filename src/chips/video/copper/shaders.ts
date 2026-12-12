/**
 * Copper's shaders.
 *
 *  1. LIST: runs the Copper List into a small image, one fragment per low-res pixel: on line l, the
 *     colour is the last write whose x is at or left of the pixel (the line starts black).
 *  2. TRAIL (quality 0–2): light lingers on the void like phosphor, for as long as the sound decays
 *     (07 §Background). Subtracts a floor every frame, so it always reaches true black.
 *  3. PRESENT: scales the image up without smoothing, centred so a position always means the same
 *     place; shapes each line like a beam (dark gaps between lines when they're tall enough), adds a
 *     soft glow at high quality and the RGB split at the edges when the mix clips (04).
 * Black stays black through every pass: nothing here adds light where the list wrote none.
 */

export const COPPER_LIST_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform sampler2D uCol;   // 24 × lines, RGBA8: write colours
uniform usampler2D uPos;  // 24 × lines, R16UI: write x (pixel); texel 23 = write count
uniform int uLines;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int line = uLines - 1 - p.y;
  int cnt = int(texelFetch(uPos, ivec2(23, line), 0).r);
  vec3 c = vec3(0.0);
  for (int k = 0; k < 23; k++) {
    if (k >= cnt) break;
    int x = int(texelFetch(uPos, ivec2(k, line), 0).r);
    if (x > p.x) break;
    c = texelFetch(uCol, ivec2(k, line), 0).rgb;
  }
  o = vec4(c, 1.0);
}`;

export const COPPER_TRAIL_FS = `#version 300 es
precision highp float;
uniform sampler2D uCur;
uniform sampler2D uPrev;
uniform float uKeep;
uniform ivec2 uShift;  // the camera's step in whole low-res pixels (y up): the old light moves with the world
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 cur = texelFetch(uCur, p, 0).rgb;
  ivec2 q = p + uShift;
  ivec2 size = textureSize(uPrev, 0);
  vec3 old = (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) ? vec3(0.0) : texelFetch(uPrev, q, 0).rgb;
  vec3 prev = max(old * uKeep - vec3(2.0 / 255.0), vec3(0.0));
  o = vec4(max(cur, prev), 1.0);
}`;

/**
 * The glow's tap offsets (low-res pixels) for `taps` taps: a ring at 1.6 and 3.2 px alternately,
 * squashed vertically. Static per quality level, so computed once instead of per pixel on the GPU.
 */
export function glowTaps(taps: number, out = new Float32Array(24)): Float32Array {
  out.fill(0);
  for (let k = 0; k < Math.min(12, taps); k++) {
    const a = (k * 6.2831853) / taps + 0.3;
    const r = (k & 1) === 0 ? 1.6 : 3.2;
    out[k * 2] = Math.cos(a) * r;
    out[k * 2 + 1] = Math.sin(a) * 0.6 * r;
  }
  return out;
}

export const COPPER_PRESENT_FS = `#version 300 es
precision highp float;
uniform sampler2D uImg;   // low-res picture (linear filter for the glow; crisp reads use texelFetch)
uniform vec2 uRes;        // target size
uniform vec2 uGrid;       // low-res size (pixels × lines)
uniform float uPx;        // target pixels per low-res pixel
uniform float uScan;      // 0..1 beam shaping
uniform float uGlow;      // 0..1
uniform int uGlowTaps;    // 0, 6 or 12
uniform vec2 uTaps[12];   // glow tap offsets in low-res pixels (glowTaps() on the CPU, once per level)
uniform float uSplit;     // 0..1 clipping split
out vec4 o;

vec3 crisp(vec2 q) {
  ivec2 c = ivec2(floor(q));
  if (c.x < 0 || c.y < 0 || c.x >= int(uGrid.x) || c.y >= int(uGrid.y)) return vec3(0.0);
  return texelFetch(uImg, c, 0).rgb;
}

void main() {
  vec2 g0 = (uRes - uGrid * uPx) * 0.5;
  vec2 q = (gl_FragCoord.xy - g0) / uPx;
  vec3 c = crisp(q);
  if (uSplit > 0.01) {
    // Master clipping → RGB split, strongest at the screen's edges.
    float e = abs(q.x / uGrid.x - 0.5) * 2.0;
    float d = uSplit * e * e * 2.5;
    c.r = crisp(q + vec2(d, 0.0)).r;
    c.b = crisp(q - vec2(d, 0.0)).b;
  }
  // Beam shape across each line: bright centre, darker edges. Lit pixels only.
  float fy = fract(q.y);
  c *= 1.0 - uScan * (1.0 - smoothstep(0.0, 0.32, fy) * smoothstep(1.0, 0.68, fy)) * 0.55;
  if (uGlowTaps > 0) {
    vec3 g = vec3(0.0);
    vec2 inv = 1.0 / uGrid;
    for (int k = 0; k < 12; k++) {
      if (k >= uGlowTaps) break;
      g += texture(uImg, (q + uTaps[k]) * inv).rgb;
    }
    c += g / float(uGlowTaps) * uGlow;
  }
  o = vec4(c, 1.0);
}`;
