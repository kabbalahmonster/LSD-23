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
  GUARD_LUM,
  GUARD_RED,
  GUARD_DARK,
  GUARD_STEPS,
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

/** Redness of a mean linear colour (GLSL twin of rednessLinear). */
const RED_OF = `
float redOf(vec3 c) {
  float s = c.r + c.g + c.b;
  return (s > 1e-6 && c.r / s >= 0.8) ? max(0.0, c.r - c.g - c.b) : 0.0;
}`;

/** 32 × 18 analysis: average linear colour of each cell from a 4 × 4 tap grid → (R, G, B, lum), linear. */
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
  o = vec4(acc, dot(acc, vec3(0.2126, 0.7152, 0.0722)));
}`;

/**
 * State update (MRT). S0 = (lumExt, lumDir, redExt, redDir); S1 = ages 0..3; S2 = ages 4..5, count, flashing.
 */
export const SL_STATE_FS = `${HEAD}
uniform sampler2D uA;   // analysis (R, G, B, lum)
uniform sampler2D uS0;
uniform sampler2D uS1;
uniform sampler2D uS2;
uniform float uDt;
uniform float uNeed;    // transitions needed (2 × flashes limit)
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
${RED_OF}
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
  vec4 av = texelFetch(uA, p, 0);
  vec2 a = vec2(av.w, redOf(av.rgb));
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

/** 1 × 1: fraction of OUTPUT cells one transition (or less) from the limit (S2.z = count). */
export const SL_RISK_FS = `${HEAD}
uniform sampler2D uS2;
uniform float uNeed;    // transitions that make a cell flashing
out vec4 o;
void main() {
  float sum = 0.0;
  for (int y = 0; y < ${SL_ROWS}; y++)
    for (int x = 0; x < ${SL_COLS}; x++) sum += step(uNeed - 1.0, texelFetch(uS2, ivec2(x, y), 0).z);
  o = vec4(sum / ${f(SL_COLS * SL_ROWS)}, 0.0, 0.0, 1.0);
}`;

/**
 * Per-cell weight (GLSL twin of SafeLightCpu.plan): the engagement's low-pass on the cell's mean luminance change,
 * then the output guard: while at-risk cells cover more than uGuardArea, an at-risk cell takes the largest of
 * w, w/2, … whose predicted mean can't be a transition of the output tracker, else 0 (hold).
 */
export const SL_GUARD_FS = `${HEAD}
uniform sampler2D uCur;    // analysis of the chip image
uniform sampler2D uPrev;   // analysis of the previous output
uniform sampler2D uOS0;    // output tracker (lumExt, lumDir, redExt, redDir)
uniform sampler2D uOS2;    // (age4, age5, count, flashing)
uniform sampler2D uReduce; // (fraction, engagement)
uniform sampler2D uRisk;   // (at-risk fraction)
uniform float uDt;
uniform float uNeed;
uniform float uGuardArea;
uniform float uEnabled;
uniform float uHavePrev;
out vec4 o;
${RED_OF}
bool safe1(float ext, float dir, float v, float delta, bool darkCheck) {
  if (dir >= 0.0) return !(ext - v >= delta && (!darkCheck || v < ${f(GUARD_DARK)}));
  return !(v - ext >= delta && (!darkCheck || ext < ${f(GUARD_DARK)}));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (uEnabled < 0.5 || uHavePrev < 0.5) { o = vec4(1.0); return; }
  vec4 C = texelFetch(uCur, p, 0);
  vec4 P = texelFetch(uPrev, p, 0);
  float e = texelFetch(uReduce, ivec2(0), 0).y;
  float d = abs(C.w - P.w);
  float alpha = 1.0 - exp(-max(0.0, uDt) / ${f(LIMIT_TAU_S)});
  float k = min(alpha, d > 1e-6 ? ${f(MAX_STEP)} / d : 1.0);
  float w = 1.0 + (k - 1.0) * e;
  float risk = texelFetch(uRisk, ivec2(0), 0).x;
  if (risk > uGuardArea && texelFetch(uOS2, p, 0).z >= uNeed - 1.0) {
    vec4 s0 = texelFetch(uOS0, p, 0);
    float cand = w;
    float pick = 0.0;
    for (int i = 0; i < ${GUARD_STEPS}; i++) {
      vec3 m = P.rgb + (C.rgb - P.rgb) * cand;
      float L = dot(m, vec3(0.2126, 0.7152, 0.0722));
      if (safe1(s0.x, s0.y, L, ${f(GUARD_LUM)}, true) && safe1(s0.z, s0.w, redOf(m), ${f(GUARD_RED)}, false)) { pick = cand; break; }
      cand *= 0.5;
    }
    w = pick;
  }
  o = vec4(w, 0.0, 0.0, 1.0);
}`;

/**
 * Final pass, per cell and in linear light: out = prev + (cur − prev) × w of the pixel's cell, so every cell's mean
 * moves on the line the guard predicted. 8-bit targets always move at least one level when w > 0 (no stuck pixels).
 */
export const SL_FINAL_FS = `${HEAD}
uniform sampler2D uCur;
uniform sampler2D uPrevOut;
uniform sampler2D uW;      // 32 × 18 per-cell weights
uniform float uMinStep;    // 1/255 for 8-bit outputs, 0 for float
in vec2 vUv;
out vec4 o;
vec3 lin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 enc(vec3 l) {
  l = clamp(l, 0.0, 1.0);
  return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), l));
}
void main() {
  vec3 cur = clamp(texture(uCur, vUv).rgb, 0.0, 1.0);
  vec2 size = vec2(${f(SL_COLS)}, ${f(SL_ROWS)});
  ivec2 cell = ivec2(clamp(floor(vUv * size), vec2(0.0), size - 1.0));
  float w = texelFetch(uW, cell, 0).x;
  if (w >= 1.0) { o = vec4(cur, 1.0); return; }
  vec3 prev = clamp(texture(uPrevOut, vUv).rgb, 0.0, 1.0);
  if (w <= 0.0) { o = vec4(prev, 1.0); return; }
  vec3 c = enc(mix(lin(prev), lin(cur), w));
  if (uMinStep > 0.0) {
    vec3 full = cur - prev;
    vec3 d = c - prev;
    d = sign(full) * max(abs(d), vec3(uMinStep) * step(vec3(1e-4), abs(full)));
    c = prev + clamp(d, -abs(full), abs(full));
  }
  o = vec4(c, 1.0);
}`;
