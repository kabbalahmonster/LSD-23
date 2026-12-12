/**
 * Cathode's passes (17 "Building the chips": additive lines as thin quads, over a fading phosphor buffer).
 *   decay   the phosphor fades: E × keep − ε (ε returns the void to true black, even in 8-bit buffers). While the
 *           camera moves, the old light is read from where its piece of the world was last frame, so the afterglow
 *           travels with the world instead of smearing across the screen (26, N1).
 *   line    one instanced quad per struck segment: a Gaussian beam across it, half-strength end caps (joints don't
 *           bead), and a brighter dot where a stroke starts (the beam dwells there)
 *   down    a 2× box downsample, for the bloom chain
 *   out     tone: 1 − e^(−kE) of each phosphor's colour, hot cores burning white, the bloom, and the clipping
 *           misconvergence at the screen edges. Black in, black out.
 * Constants mirror cathode/phosphor.ts (the CPU reference), so the two agree.
 */
import { TONE_K, WHITE_FROM, WHITE_TO, WHITE_MAX } from './phosphor';

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

export const DECAY_FS = `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform float uKeep;
uniform float uEps;
uniform float uMove;   // 1 while the camera moves: the old light is carried with the world
uniform float uK;      // last zoom / this zoom
uniform vec2 uShift;   // the camera's step, target px at last frame's zoom
uniform vec2 uRes;
out vec4 o;
void main() {
  vec4 e;
  if (uMove > 0.5) {
    // Where this pixel's piece of the world was on the tube last frame (phosphor.ts reprojectSource).
    vec2 c = uRes * 0.5;
    vec2 q = c + (gl_FragCoord.xy - c) * uK + uShift;
    e = (q.x < 0.0 || q.y < 0.0 || q.x > uRes.x || q.y > uRes.y) ? vec4(0.0) : texture(uPrev, q / uRes);
  } else {
    e = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0);
  }
  o = max(e * uKeep - vec4(uEps), vec4(0.0));
}`;

export const LINE_VS = `#version 300 es
layout(location = 0) in vec4 aSeg;   // a.xy, b.xy in target px (y up)
layout(location = 1) in vec4 aAttr;  // intensity, phosphor channel, dwell, unused
uniform vec2 uRes;
uniform float uSig;
out vec2 vP;
flat out vec4 vSeg;
flat out vec4 vAttr;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 a = aSeg.xy;
  vec2 b = aSeg.zw;
  vec2 d = b - a;
  float L = length(d);
  vec2 dir = L > 1e-4 ? d / L : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float R = uSig * 3.2 + 1.0;
  vec2 p = mix(a - dir * R, b + dir * R, c.x) + n * R * (c.y * 2.0 - 1.0);
  vP = p;
  vSeg = aSeg;
  vAttr = aAttr;
  gl_Position = vec4(p / uRes * 2.0 - 1.0, 0.0, 1.0);
}`;

export const LINE_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec4 vSeg;
flat in vec4 vAttr;
uniform float uSig;
uniform float uStore;
out vec4 o;
void main() {
  vec2 a = vSeg.xy;
  vec2 d = vSeg.zw - a;
  float L2 = dot(d, d);
  vec2 pa = vP - a;
  float tr = L2 > 1e-6 ? dot(pa, d) / L2 : 0.0;
  vec2 q = pa - d * clamp(tr, 0.0, 1.0);
  float s2 = uSig * uSig;
  float e = exp(-dot(q, q) / s2) * ((tr < 0.0 || tr > 1.0) ? 0.5 : 1.0);
  if (vAttr.z > 0.5) e += 0.6 * exp(-dot(pa, pa) / (s2 * 2.6));
  e *= vAttr.x * uStore;
  int ch = int(vAttr.y + 0.5);
  o = vec4(ch == 0 ? e : 0.0, ch == 1 ? e : 0.0, ch == 2 ? e : 0.0, 0.0);
}`;

export const DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
uniform vec2 uDst;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec2 t = uSrcTexel;
  o = 0.25 * (texture(uSrc, uv + vec2(-t.x, -t.y)) + texture(uSrc, uv + vec2(t.x, -t.y)) + texture(uSrc, uv + vec2(-t.x, t.y)) + texture(uSrc, uv + vec2(t.x, t.y)));
}`;

export const OUT_FS = `#version 300 es
precision highp float;
uniform sampler2D uPh;
uniform sampler2D uB0;
uniform sampler2D uB1;
uniform sampler2D uB2;
uniform sampler2D uB3;
uniform int uLevels;
uniform float uDecode;
uniform float uBloom;
uniform vec2 uRes;
uniform vec3 uPA;
uniform vec3 uPB;
uniform vec3 uPM;
uniform float uSplit;
out vec4 o;

vec3 energy(vec2 p) {
  ivec2 i = clamp(ivec2(p), ivec2(0), ivec2(uRes) - 1);
  vec3 e = texelFetch(uPh, i, 0).rgb * uDecode;
  vec2 uv = p / uRes;
  vec3 b = vec3(0.0);
  if (uLevels > 0) b += texture(uB0, uv).rgb * 0.55;
  if (uLevels > 1) b += texture(uB1, uv).rgb * 0.45;
  if (uLevels > 2) b += texture(uB2, uv).rgb * 0.38;
  if (uLevels > 3) b += texture(uB3, uv).rgb * 0.32;
  return e + b * uDecode * uBloom;
}

vec3 tone(vec3 e) {
  vec3 fr = 1.0 - exp(-${f(TONE_K)} * e);
  vec3 c = uPA * fr.x + uPB * fr.y + uPM * fr.z;
  float s = e.x + e.y + e.z;
  float t = clamp((s - ${f(WHITE_FROM)}) / (${f(WHITE_TO)} - ${f(WHITE_FROM)}), 0.0, 1.0);
  float w = t * t * (3.0 - 2.0 * t) * ${f(WHITE_MAX)};
  c += (min(vec3(1.0), c * 1.4 + 0.25) - c) * w;
  return min(c, vec3(1.0));
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec3 col = tone(energy(p));
  if (uSplit > 0.0) {
    float edge = uRes.x * 0.22;
    if (p.x < edge || p.x > uRes.x - edge) {
      float s = uSplit * (p.x < edge ? 1.0 : -1.0);
      col.r = tone(energy(p + vec2(s, 0.0))).r;
      col.b = tone(energy(p - vec2(s, 0.0))).b;
    }
  }
  o = vec4(col, 1.0);
}`;
