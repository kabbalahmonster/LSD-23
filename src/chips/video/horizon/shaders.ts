/**
 * Horizon's shaders (hand-written WebGL2, 20 §6).
 *
 * The low-res picture (about 240 px on the short side) is drawn in four passes: the horizon band, the
 * floor's reflections (strong GPUs), the floor, then the matter (solid, then additive glow). Then a
 * small bloom with persistence, and one pass that scales it up without smoothing, dithers it to the
 * chip's colour depth and hands it to Safe Light.
 *
 * Early-3D character, on purpose (17 §Horizon):
 *   - vertex snap: every projected vertex jumps to the low-res pixel grid (or coarser, with Crunch);
 *   - no perspective correction: the floor's grid is interpolated affinely (`vAff`), so it bends
 *     and swims across each triangle;
 *   - flat shading: the floor's light is per facet (`flat`), the matter's is computed per facet on the CPU;
 *   - fog from depth hides how little can be drawn far away.
 */
import { MAX_SOURCES, MAX_LIGHTS, MAX_PULSAR_SLOTS } from './scene';

const PROJECT = `
uniform vec4 uProj;   // F/(W/2), F/(H/2), depth A, depth B
uniform vec2 uLowRes; // low-res buffer size, px
uniform float uSnap;  // vertex snap grid, px
vec4 project(vec3 p) {
  vec4 c = vec4(p.x * uProj.x, p.y * uProj.y, p.z * uProj.z + uProj.w, -p.z);
  if (c.w > 1e-4) {
    vec2 px = (c.xy / c.w * 0.5 + 0.5) * uLowRes / uSnap;
    c.xy = ((floor(px + 0.5) * uSnap / uLowRes) * 2.0 - 1.0) * c.w;
  }
  return c;
}`;

/** Matter: view-space triangles from the CPU, flat colours already lit. */
export const OBJ_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aCol;
layout(location = 2) in float aFog;
${PROJECT}
uniform float uMirror;
uniform vec3 uUp;
uniform float uCamH;
uniform float uFogD;
out vec3 vCol;
out float vFog;
void main() {
  vec3 p = aPos;
  if (uMirror > 0.5) {
    float h = dot(p, uUp) + uCamH;
    p -= 2.0 * h * uUp;
  }
  gl_Position = project(p);
  vCol = aCol;
  vFog = min(aFog + uMirror * 0.3, 1.0 - exp(-uFogD * length(p)));
}`;

export const OBJ_FS = `#version 300 es
precision mediump float;
in vec3 vCol;
in float vFog;
uniform vec3 uFogC;
uniform float uDim;
uniform float uAdd;
out vec4 o;
void main() {
  vec3 c = vCol * uDim;
  // Solid facets fade into the fog; additive light only fades (adding fog twice would haze it).
  c = uAdd > 0.5 ? c * (1.0 - vFog) : mix(c, uFogC, vFog);
  o = vec4(c, 1.0);
}`;

/**
 * The floor: a grid in SCREEN space (so ripples are sampled evenly), lifted onto the floor plane by
 * the inverse mapping, heaved by the sources, and lit per facet.
 */
export const FLOOR_VS = `#version 300 es
layout(location = 0) in vec2 aUV;
${PROJECT}
uniform vec2 uWorld;
uniform float uFloorTop;
uniform float uF;
uniform float uSinT;
uniform float uCosT;
uniform float uCamH;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uTFar;
uniform float uFogD;
uniform float uLift;
uniform vec3 uSky;
uniform vec3 uKind[8];
uniform vec3 uAccent;
uniform vec4 uSrcA[${MAX_SOURCES}];
uniform vec4 uSrcB[${MAX_SOURCES}];
uniform vec4 uSrcC[${MAX_SOURCES}];
uniform int uSrcN;
uniform vec4 uLightA[${MAX_LIGHTS}];
uniform vec4 uLightB[${MAX_LIGHTS}];
uniform int uLightN;
uniform float uCellSu;
out vec3 vAff;
flat out vec3 vLit;
out vec2 vS;
out float vFog;

vec3 kindCol(float k) {
  int i = int(k + 0.5);
  if (i < 0 || i > 7) return uAccent;
  return uKind[i];
}

// Height (su on screen) of the floor under screen point s; adds the sources' light and darkness.
float heave(vec2 s, bool lit, inout vec3 L, inout float dark) {
  float h = uLift;
  for (int i = 0; i < ${MAX_SOURCES}; i++) {
    if (i >= uSrcN) break;
    vec4 A = uSrcA[i];
    vec4 B = uSrcB[i];
    float d = length(s - A.xy);
    int type = int(B.z + 0.5);
    if (type == 0) {
      float x = (d - A.z) / A.w;
      float b = exp(-x * x);
      h += B.x * b;
      if (lit) L += kindCol(B.w) * (B.y * b);
    } else if (type == 1) {
      vec4 C = uSrcC[i];
      float env = exp(-d / max(1e-3, C.x));
      float w = cos(6.2831853 * d / max(1e-3, C.z) - C.y);
      h += B.x * env * w;
      if (lit) L += kindCol(B.w) * (B.y * env * max(0.0, w));
    } else if (type == 2) {
      float q = d / max(1e-3, A.z);
      float b = exp(-q * q);
      h -= B.x * b;
      if (lit) {
        dark = max(dark, b * 0.92);
        float x = (d - A.z * 0.9) / A.w;
        L += kindCol(B.w) * (B.y * exp(-x * x));
      }
    } else {
      if (lit) {
        float q = d / max(1e-3, A.z);
        float x = (d - A.z) / A.w;
        L += uAccent * (B.y * (0.35 * exp(-q * q * 3.0) + 0.5 * exp(-x * x)));
      }
    }
  }
  return h;
}

vec3 floorPoint(vec2 s, float h) {
  float den = max(1e-4, uF * uSinT - s.y * uCosT);
  float t = min(uCamH / den, uTFar);
  return vec3(s * t, -uF * t) + uUp * (h * t * 1.2);
}

void main() {
  float W2 = uWorld.x * 0.5;
  float H2 = uWorld.y * 0.5;
  vec2 s = vec2(mix(-W2 - 0.03, W2 + 0.03, aUV.x), mix(-H2 - 0.04, uFloorTop, aUV.y));
  vec3 L = vec3(0.0);
  float dark = 0.0;
  float h = heave(s, true, L, dark);
  vec3 P = floorPoint(s, h);
  // Flat shading: this facet's slope, from the heave a cell away.
  float e = uCellSu;
  vec3 L2 = vec3(0.0);
  float d2 = 0.0;
  vec3 Px = floorPoint(s + vec2(e, 0.0), heave(s + vec2(e, 0.0), false, L2, d2));
  vec3 Py = floorPoint(s + vec2(0.0, e), heave(s + vec2(0.0, e), false, L2, d2));
  vec3 n = normalize(cross(Px - P, Py - P));
  if (dot(n, uUp) < 0.0) n = -n;
  // A low light from behind the camera: slopes that face you catch it.
  vec3 Ld = normalize(uUp * 0.55 - uFwd * 0.83);
  vec3 lit = uSky * max(0.0, dot(n, Ld)) * 1.4 + L;
  vec3 P0 = floorPoint(s, 0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightN) break;
    vec4 A = uLightA[i];
    vec3 dv = P0 - A.xyz;
    lit += uLightB[i].rgb * exp(-dot(dv, dv) / (A.w * A.w));
  }
  vLit = lit * (1.0 - dark);
  vec4 c = project(P);
  gl_Position = c;
  // No perspective correction: interpolate floor coordinates affinely in screen space.
  vAff = vec3(P0.x, dot(P0, uFwd), 1.0) * c.w;
  vS = s;
  float t = min(uCamH / max(1e-4, uF * uSinT - s.y * uCosT), uTFar);
  vFog = max(1.0 - exp(-uFogD * length(P)), smoothstep(uTFar * 0.3, uTFar, t));
}`;

export const FLOOR_FS = `#version 300 es
precision highp float;
in vec3 vAff;
flat in vec3 vLit;
in vec2 vS;
in float vFog;
uniform vec3 uGrid;
uniform vec3 uFogC;
uniform float uCell;
uniform vec4 uPulsar[${MAX_PULSAR_SLOTS}];
uniform vec2 uCellHalf; // each entry's cell across the field's seam (screen su); 0, 0 = no clip (closed)
uniform int uPulsarN;
uniform float uSpacing;
uniform float uBeatInBar;
uniform float uBpb;
uniform vec3 uPulsarCol;
uniform float uPxSu;
uniform float uReveal;
uniform vec4 uGridCam;  // the camera: grid = floor × (x, y) + (z, w); exactly (1, 1, 0, 0) at Home
out vec4 o;
void main() {
  if (vS.y > uReveal) discard;
  vec2 XZ = (vAff.xy / vAff.z * uGridCam.xy + uGridCam.zw) / uCell;
  vec2 g = abs(fract(XZ + 0.5) - 0.5);
  vec2 fw = max(fwidth(XZ), vec2(1e-4));
  vec2 l = 1.0 - smoothstep(fw * 0.6, fw * 1.4, g);
  float line = max(l.x, l.y);
  vec3 c = vLit * (0.45 + 0.85 * line) + uGrid * line;
  // Beat Rings: faint circles on the floor, centred under each Pulsar (distance is time).
  for (int i = 0; i < ${MAX_PULSAR_SLOTS}; i++) {
    if (i >= uPulsarN) break;
    vec4 p = uPulsar[i];
    // A copy across the seam keeps to its own cell, where it's the nearest copy (26 N1).
    if (uCellHalf.x > 0.0 && (abs(vS.x - p.x) > uCellHalf.x || abs(vS.y - p.y) > uCellHalf.y)) continue;
    float k = length(vS - p.xy) / uSpacing;
    float n = floor(k + 0.5);
    if (n < 0.5 || n > 40.0) continue;
    float dist = abs(k - n) * uSpacing;
    float nb = mod(n, uBpb);
    float near = max(0.0, 1.0 - abs(mod(uBeatInBar + 1e-4, uBpb) - nb) * 1.5);
    float bar = nb < 0.5 ? 1.6 : 1.0;
    float a = p.z * (p.w > 0.5 ? 0.22 : 0.13) * bar * (1.0 + near * 0.6) / (1.0 + n * 0.22);
    c += uPulsarCol * a * (1.0 - smoothstep(uPxSu * 0.4, uPxSu * 1.2, dist));
  }
  o = vec4(mix(c, uFogC, vFog), 1.0);
}`;

/** The horizon band: fog where the floor runs out, and the glow just above the horizon. */
export const SKY_FS = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform vec2 uWorld;
uniform float uHorizon;
uniform float uFloorTop;
uniform vec3 uFogC;
out vec4 o;
void main() {
  float y = (vUv.y - 0.5) * uWorld.y;
  if (y < uFloorTop) discard;
  float a = y - uHorizon;
  float k = a < 0.0 ? 1.0 : exp(-a / 0.035) * 0.8 + exp(-a / 0.2) * 0.2;
  o = vec4(uFogC * k, 1.0);
}`;

/** Bloom: bright pass, downsampled (four bilinear taps cover a 4 × 4 block). */
export const BRIGHT_FS = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThr;
out vec4 o;
void main() {
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture(uSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture(uSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb
         + texture(uSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  o = vec4(max(c - uThr, 0.0) / (1.0 - uThr), 1.0);
}`;

/** Bloom: blur, with persistence (the light lingers by the audio decay). */
export const BLUR_FS = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uKeep;
uniform float uMove;  // 1 while the camera moves: last frame's glow is read from where its world was
uniform float uK;     // last zoom / this zoom
uniform vec2 uShift;  // the camera's step, in uv at last frame's zoom
out vec4 o;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 0.25;
  c += (texture(uSrc, vUv + vec2(uTexel.x * 1.5, 0.0)).rgb + texture(uSrc, vUv - vec2(uTexel.x * 1.5, 0.0)).rgb
      + texture(uSrc, vUv + vec2(0.0, uTexel.y * 1.5)).rgb + texture(uSrc, vUv - vec2(0.0, uTexel.y * 1.5)).rgb) * 0.125;
  c += (texture(uSrc, vUv + uTexel * 1.5).rgb + texture(uSrc, vUv - uTexel * 1.5).rgb
      + texture(uSrc, vUv + uTexel * vec2(1.5, -1.5)).rgb + texture(uSrc, vUv + uTexel * vec2(-1.5, 1.5)).rgb) * 0.0625;
  vec2 pv = uMove > 0.5 ? 0.5 + (vUv - 0.5) * uK + uShift : vUv;
  vec3 prev = (pv.x < 0.0 || pv.y < 0.0 || pv.x > 1.0 || pv.y > 1.0) ? vec3(0.0) : texture(uPrev, pv).rgb;
  o = vec4(max(c, prev * uKeep), 1.0);
}`;

/** Up to the screen: no smoothing, ordered dither to the chip's colour depth, then Safe Light. */
export const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uLow;
uniform sampler2D uBloom;
uniform vec2 uLowRes;
uniform float uBloomK;
uniform float uLevels;
uniform float uInvert;
uniform float uSplit;
out vec4 o;
float bayer4(ivec2 p) {
  const float M[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (M[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16.0;
}
void main() {
  ivec2 lim = ivec2(uLowRes) - 1;
  ivec2 ip = clamp(ivec2(floor(vUv * uLowRes)), ivec2(0), lim);
  vec3 c = texelFetch(uLow, ip, 0).rgb;
  if (uSplit > 0.001) {
    // Master clipping: an RGB split that grows toward the edges.
    int dx = int(floor(uSplit * length(vUv - 0.5) * 6.0 + 0.5));
    c.r = texelFetch(uLow, clamp(ip + ivec2(dx, 0), ivec2(0), lim), 0).r;
    c.b = texelFetch(uLow, clamp(ip - ivec2(dx, 0), ivec2(0), lim), 0).b;
  }
  c += texture(uBloom, vUv).rgb * uBloomK;
  c = floor(clamp(c, 0.0, 1.0) * uLevels + bayer4(ip) * 0.999) / uLevels;
  c = mix(c, 1.0 - c, uInvert);
  o = vec4(c, 1.0);
}`;
