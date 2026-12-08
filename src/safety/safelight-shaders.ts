/**
 * Safe Light GLSL. Mirrors safelight-math.ts line by line (the CPU port is the tested reference).
 * SAFETY ISOLATION: imports only from ./safelight-math.
 */
import {
  SL_COLS,
  SL_ROWS,
  LUM_DELTA,
  DARK_MAX,
  RED_DELTA,
  AGE_MAX,
  WINDOW_S,
  MAX_STEP,
  LIMIT_TAU_S,
  ENGAGE_UP_PER_S,
  ENGAGE_DOWN_PER_S,
} from './safelight-math';

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

export const SL_FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** 32 × 18 analysis: average linear colour of each cell from a 4 × 4 tap grid → (lum, redness). */
export const SL_ANALYSE_FS = `${HEAD}
uniform sampler2D uImg;
out vec4 o;
vec3 lin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 size = vec2(${f(SL_COLS)}, ${f(SL_ROWS)});
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 uv = (cell + (vec2(float(i), float(j)) + 0.5) / 4.0) / size;
      acc += lin(clamp(texture(uImg, uv).rgb, 0.0, 1.0));
    }
  }
  acc /= 16.0;
  float L = dot(acc, vec3(0.2126, 0.7152, 0.0722));
  float s = acc.r + acc.g + acc.b;
  float red = (s > 1e-6 && acc.r / s >= 0.8) ? max(0.0, acc.r - acc.g - acc.b) : 0.0;
  o = vec4(L, red, 0.0, 1.0);
}`;

/**
 * State update (MRT). S0 = (lumExt, lumDir, redExt, redDir); S1 = ages 0..3; S2 = ages 4..5, count, flashing.
 */
export const SL_STATE_FS = `${HEAD}
uniform sampler2D uA;   // analysis
uniform sampler2D uS0;
uniform sampler2D uS1;
uniform sampler2D uS2;
uniform float uDt;
uniform float uNeed;    // transitions needed (2 × flashes limit)
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;

vec3 track(float ext, float dir, float v, float delta, bool darkCheck) {
  float t = 0.0;
  if (dir >= 0.0) {
    if (v > ext) ext = v;
    else if (ext - v >= delta && (!darkCheck || v < ${f(DARK_MAX)})) { t = 1.0; dir = -1.0; ext = v; }
  } else {
    if (v < ext) ext = v;
    else if (v - ext >= delta && (!darkCheck || ext < ${f(DARK_MAX)})) { t = 1.0; dir = 1.0; ext = v; }
  }
  return vec3(ext, dir, t);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 a = texelFetch(uA, p, 0).xy;
  vec4 s0 = texelFetch(uS0, p, 0);
  vec4 s1 = min(texelFetch(uS1, p, 0) + uDt, vec4(${f(AGE_MAX)}));
  vec4 s2 = texelFetch(uS2, p, 0);
  vec2 ages45 = min(s2.xy + uDt, vec2(${f(AGE_MAX)}));
  vec3 L = track(s0.x, s0.y, a.x, ${f(LUM_DELTA)}, true);
  vec3 R = track(s0.z, s0.w, a.y, ${f(RED_DELTA)}, false);
  float t = max(L.z, R.z);
  if (t > 0.0) {
    ages45 = vec2(s1.w, ages45.x);
    s1 = vec4(0.0, s1.x, s1.y, s1.z);
  }
  float n = dot(step(s1, vec4(${f(WINDOW_S)})), vec4(1.0)) + dot(step(ages45, vec2(${f(WINDOW_S)})), vec2(1.0));
  o0 = vec4(L.x, L.y, R.x, R.y);
  o1 = s1;
  o2 = vec4(ages45, n, n >= uNeed ? 1.0 : 0.0);
}`;

/** 1 × 1 reduction: fraction of flashing cells → engagement (ramps up fast, releases slowly). */
export const SL_REDUCE_FS = `${HEAD}
uniform sampler2D uS2;
uniform sampler2D uPrev;
uniform float uDt;
uniform float uArea;
uniform float uEnabled;
out vec4 o;
void main() {
  float sum = 0.0;
  for (int y = 0; y < ${SL_ROWS}; y++)
    for (int x = 0; x < ${SL_COLS}; x++) sum += texelFetch(uS2, ivec2(x, y), 0).w;
  float frac = sum / ${f(SL_COLS * SL_ROWS)};
  float e = texelFetch(uPrev, ivec2(0), 0).y;
  bool on = uEnabled > 0.5 && frac > uArea;
  e = on ? min(1.0, e + uDt * ${f(ENGAGE_UP_PER_S)}) : max(0.0, e - uDt * ${f(ENGAGE_DOWN_PER_S)});
  if (uEnabled < 0.5) e = 0.0;
  o = vec4(frac, e, 0.0, 1.0);
}`;

/** Final pass: out = prev + (cur − prev) × w, so luminance change per frame stays small while limiting. */
export const SL_FINAL_FS = `${HEAD}
uniform sampler2D uCur;
uniform sampler2D uPrevOut;
uniform sampler2D uReduce;
uniform float uDt;
uniform float uMinStep;  // 1/255 for 8-bit outputs (no stuck pixels), 0 for float
uniform float uEngageOverride; // ≥ 0: CPU-supplied engagement (8-bit fallback)
in vec2 vUv;
out vec4 o;
float lum(vec3 c) {
  vec3 l = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
  return dot(l, vec3(0.2126, 0.7152, 0.0722));
}
void main() {
  vec3 cur = clamp(texture(uCur, vUv).rgb, 0.0, 1.0);
  float e = uEngageOverride >= 0.0 ? uEngageOverride : texelFetch(uReduce, ivec2(0), 0).y;
  if (e <= 0.0) { o = vec4(cur, 1.0); return; }
  vec3 prev = texture(uPrevOut, vUv).rgb;
  float d = abs(lum(cur) - lum(prev));
  float alpha = 1.0 - exp(-max(0.0, uDt) / ${f(LIMIT_TAU_S)});
  float k = min(alpha, d > 1e-6 ? ${f(MAX_STEP)} / d : 1.0);
  float w = 1.0 + (k - 1.0) * e;
  vec3 delta = (cur - prev) * w;
  if (uMinStep > 0.0) delta = sign(delta) * max(abs(delta), vec3(uMinStep) * step(vec3(1e-4), abs(cur - prev)));
  delta = clamp(delta, -abs(cur - prev), abs(cur - prev));
  o = vec4(prev + delta, 1.0);
}`;
