/**
 * Prism's output pass: the 224-line indexed picture → the screen, scaled up without smoothing (17 "Building the
 * chips"). One fullscreen pass: colour RAM lookup, shadow and highlight, a faint scanline between picture rows, a
 * soft glow from neighbouring pixels (wider on strong GPUs), a whisper of aperture grille at level 0, and the
 * clipping colour split at the screen edges. Black in, black out: nothing here adds light of its own.
 */
export const PRISM_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uIdx;  // W × H (R8): bits 0..5 colour, bit 6 shadow, bit 7 highlight; row 0 = top
uniform sampler2D uPal;  // 64 × 1 RGBA8: the colour RAM
uniform vec2 uRes;       // target px
uniform vec2 uSrc;       // picture px
uniform vec2 uOff;       // picture's top-left in target px (top-down)
uniform float uScale;    // target px per picture px
uniform float uScan;
uniform float uGlow;
uniform int uTaps;       // 0, 4 or 12 glow taps
uniform float uSplit;    // picture px
uniform float uMask;
out vec4 o;

vec3 px(ivec2 i) {
  if (i.x < 0 || i.y < 0 || i.x >= int(uSrc.x) || i.y >= int(uSrc.y)) return vec3(0.0);
  int v = int(texelFetch(uIdx, i, 0).r * 255.0 + 0.5);
  vec3 c = texelFetch(uPal, ivec2(v & 63, 0), 0).rgb;
  if ((v & 64) != 0) c *= 0.5;
  if ((v & 128) != 0) c += (1.0 - c) * 0.35;
  return c;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 q = (p - uOff) / uScale;
  ivec2 i = ivec2(floor(q));
  vec3 col = px(i);
  if (uSplit > 0.0) {
    float e = uRes.x * 0.22;
    if (p.x < e || p.x > uRes.x - e) {
      int s = int(uSplit + 0.5) * (p.x < e ? 1 : -1);
      col.r = px(i + ivec2(s, 0)).r;
      col.b = px(i - ivec2(s, 0)).b;
    }
  }
  if (uTaps > 0) {
    vec3 g = px(i + ivec2(1, 0)) + px(i - ivec2(1, 0)) + px(i + ivec2(0, 1)) + px(i - ivec2(0, 1));
    if (uTaps > 4) {
      g = g * 1.0 + 0.7 * (px(i + ivec2(1, 1)) + px(i + ivec2(-1, 1)) + px(i + ivec2(1, -1)) + px(i + ivec2(-1, -1)));
      g += 0.45 * (px(i + ivec2(2, 0)) + px(i - ivec2(2, 0)) + px(i + ivec2(0, 2)) + px(i - ivec2(0, 2)));
      g *= 1.0 / 2.6;
    }
    col += g * uGlow * 0.25;
  }
  // A faint dark seam between picture rows: a 224-line tube.
  float fy = abs(fract(q.y) - 0.5) * 2.0;
  col *= 1.0 - uScan * smoothstep(0.55, 1.0, fy);
  if (uMask > 0.0) {
    int m = int(p.x) % 3;
    vec3 tri = m == 0 ? vec3(1.0, 0.86, 0.86) : m == 1 ? vec3(0.86, 1.0, 0.86) : vec3(0.86, 0.86, 1.0);
    col *= mix(vec3(1.0), tri, uMask);
  }
  o = vec4(col, 1.0);
}`;
