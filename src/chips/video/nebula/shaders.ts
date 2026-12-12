/**
 * Nebula GLSL (WebGL2 / GLSL ES 3.00). Hand-written; the stable-fluids method is the textbook one
 * (Stam 1999; GPU Gems ch. 38): advect, diffuse, project, plus vorticity confinement.
 *
 * Units: velocity in su/s, positions in su (origin centre, y up), grid spacing uH in su.
 */

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

// ───────────────────────────── Fluid ─────────────────────────────

export const ADVECT_FS = `${HEAD}
uniform sampler2D uVel;
uniform sampler2D uSrc;
uniform float uDt;
uniform vec2 uWorld;
uniform float uDecay;
uniform vec4 uVoids[4];
uniform int uVoidN;
// The camera (26 N1; only while the field is open): uRemap maps this frame's uv to where that point of the world was
// in the source's layout (xy scale, zw offset); nothing comes in from outside it, and the margin band fades.
uniform int uOpen;
uniform vec4 uRemap;
uniform float uMarginUv;
uniform float uEdgeKeep;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 v = texture(uVel, vUv).xy;
  vec2 c = vUv - uDt * v / uWorld;
  vec4 s;
  if (uOpen == 1) {
    vec2 pc = c * uRemap.xy + uRemap.zw;
    float inside = step(0.0, pc.x) * step(pc.x, 1.0) * step(0.0, pc.y) * step(pc.y, 1.0);
    float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
    s = uDecay * texture(uSrc, pc) * inside * mix(uEdgeKeep, 1.0, smoothstep(0.0, uMarginUv, e));
  } else {
    s = uDecay * texture(uSrc, c);
  }
  vec2 p = (vUv - 0.5) * uWorld;
  for (int i = 0; i < 4; i++) {
    if (i >= uVoidN) break;
    float r = length(p - uVoids[i].xy);
    s *= mix(1.0, smoothstep(uVoids[i].z * 0.7, uVoids[i].z * 1.05, r), uVoids[i].w);
  }
  o = s;
}`;

export const DIVERGENCE_FS = `${HEAD}
uniform sampler2D uVel;
uniform vec2 uTexel;
uniform float uH;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 C = texture(uVel, vUv).xy;
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).y;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).y;
  // Closed box: the wall reflects the normal component.
  if (vUv.x - uTexel.x < 0.0) L = -C.x;
  if (vUv.x + uTexel.x > 1.0) R = -C.x;
  if (vUv.y - uTexel.y < 0.0) B = -C.y;
  if (vUv.y + uTexel.y > 1.0) T = -C.y;
  o = vec4(0.5 * (R - L + T - B) / uH, 0.0, 0.0, 1.0);
}`;

export const CURL_FS = `${HEAD}
uniform sampler2D uVel;
uniform vec2 uTexel;
uniform float uH;
in vec2 vUv;
out vec4 o;
void main() {
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).y;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(0.5 * ((R - L) - (T - B)) / uH, 0.0, 0.0, 1.0);
}`;

/**
 * Vorticity confinement with the curl computed inline (Session 3: the separate curl pass was merged in
 * to cut fixed per-pass cost on weak GPUs; the grid is small, so the extra fetches are cheap).
 */
export const VORTICITY_FS = `${HEAD}
uniform sampler2D uVel;
uniform vec2 uTexel;
uniform float uH;
uniform float uCurlK;
uniform float uDt;
in vec2 vUv;
out vec4 o;
float curlAt(vec2 q) {
  float L = texture(uVel, q - vec2(uTexel.x, 0.0)).y;
  float R = texture(uVel, q + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVel, q - vec2(0.0, uTexel.y)).x;
  float T = texture(uVel, q + vec2(0.0, uTexel.y)).x;
  return 0.5 * ((R - L) - (T - B)) / uH;
}
void main() {
  float L = abs(curlAt(vUv - vec2(uTexel.x, 0.0)));
  float R = abs(curlAt(vUv + vec2(uTexel.x, 0.0)));
  float B = abs(curlAt(vUv - vec2(0.0, uTexel.y)));
  float T = abs(curlAt(vUv + vec2(0.0, uTexel.y)));
  float C = curlAt(vUv);
  vec2 n = vec2(T - B, R - L);
  n /= length(n) + 1e-5;
  vec2 f = uCurlK * uH * C * vec2(n.x, -n.y);
  vec2 v = texture(uVel, vUv).xy + f * uDt;
  o = vec4(clamp(v, -6.0, 6.0), 0.0, 1.0);
}`;

/** Viscous diffusion, one Jacobi iteration: x = (x0 + a Σneighbours) / (1 + 4a). */
export const DIFFUSE_FS = `${HEAD}
uniform sampler2D uX;
uniform sampler2D uX0;
uniform vec2 uTexel;
uniform float uA;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 s = texture(uX, vUv - vec2(uTexel.x, 0.0)).xy + texture(uX, vUv + vec2(uTexel.x, 0.0)).xy
         + texture(uX, vUv - vec2(0.0, uTexel.y)).xy + texture(uX, vUv + vec2(0.0, uTexel.y)).xy;
  o = vec4((texture(uX0, vUv).xy + uA * s) / (1.0 + 4.0 * uA), 0.0, 1.0);
}`;

export const PRESSURE_FS = `${HEAD}
uniform sampler2D uP;
uniform sampler2D uDiv;
uniform vec2 uTexel;
uniform float uH;
// Warm start: the first iteration scales last frame's pressure (was a separate scale pass).
uniform float uK;
in vec2 vUv;
out vec4 o;
void main() {
  float L = texture(uP, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uP, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  float d = texture(uDiv, vUv).x;
  o = vec4(0.25 * (uK * (L + R + B + T) - uH * uH * d), 0.0, 0.0, 1.0);
}`;

export const GRADIENT_FS = `${HEAD}
uniform sampler2D uP;
uniform sampler2D uVel;
uniform vec2 uTexel;
uniform float uH;
in vec2 vUv;
out vec4 o;
void main() {
  float L = texture(uP, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uP, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  vec2 v = texture(uVel, vUv).xy - 0.5 * vec2(R - L, T - B) / uH;
  o = vec4(v, 0.0, 1.0);
}`;

export const SCALE_FS = `${HEAD}
uniform sampler2D uSrc;
uniform float uK;
in vec2 vUv;
out vec4 o;
void main() { o = texture(uSrc, vUv) * uK; }`;

/**
 * Field-wide forces on the velocity: the kick's speaker-cone shove, bass agitation, the Bang's
 * shockwave, Void pull, Crunch gather.
 */
export const FORCES_FS = `${HEAD}
uniform sampler2D uVel;
uniform vec2 uWorld;
uniform float uDt;
uniform float uTime;
uniform vec4 uKick;     // origin xy, strength (su/s per s), unused
uniform float uBass;    // agitation strength
uniform vec4 uBang;     // origin xy, radius, strength
uniform vec4 uVoids[4]; // xy, core, pull
uniform int uVoidN;
uniform float uGather;  // Crunch: pull toward centre
uniform float uDamp;    // per-step velocity keep (viscosity law)
uniform sampler2D uDye; // Corruption: colour leaks into velocity
uniform float uGlitch;
uniform vec4 uPanic;    // panic sweep: origin xy, radius, strength
// The camera (26 N1; only while the field is open): the velocity follows it (uRemap: this frame's uv → last frame's),
// and the Crunch gathers toward the world's centre (uHome, view su), not the screen's.
uniform int uOpen;
uniform vec4 uRemap;
uniform vec2 uHome;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 p = (vUv - 0.5) * uWorld;
  vec2 v;
  if (uOpen == 1) {
    vec2 pc = vUv * uRemap.xy + uRemap.zw;
    float inside = step(0.0, pc.x) * step(pc.x, 1.0) * step(0.0, pc.y) * step(pc.y, 1.0);
    v = texture(uVel, pc).xy * uDamp * inside;
  } else {
    v = texture(uVel, vUv).xy * uDamp;
  }
  vec2 d = p - uKick.xy;
  float r = length(d) + 1e-4;
  v += (d / r) * uKick.z * exp(-r * 1.6) * smoothstep(0.0, 0.05, r) * uDt;
  float t = uTime;
  vec2 n = vec2(sin(p.y * 6.3 + t * 1.3) + sin(p.y * 2.9 - t * 0.7 + p.x * 2.1),
                cos(p.x * 5.7 - t * 1.1) + cos(p.x * 2.3 + t * 0.9 - p.y * 1.7));
  v += n * uBass * uDt;
  vec2 db = p - uBang.xy;
  float rb = length(db) + 1e-4;
  v += (db / rb) * uBang.w * exp(-pow((rb - uBang.z) / 0.09, 2.0)) * uDt;
  for (int i = 0; i < 4; i++) {
    if (i >= uVoidN) break;
    vec2 dv = uVoids[i].xy - p;
    float rv = length(dv) + 1e-3;
    float pull = uVoids[i].w;
    v += (dv / rv) * 0.02 / (rv * rv + 0.01) * smoothstep(pull, pull * 0.5, rv) * uDt;
  }
  if (uOpen == 1) v += -(p - uHome) * uGather * uDt;
  else v += -p * uGather * uDt;
  vec2 dp = p - uPanic.xy;
  float rp = length(dp) + 1e-4;
  v += (dp / rp) * uPanic.w * 3.0 * exp(-pow((rp - uPanic.z) / 0.08, 2.0)) * uDt;
  if (uGlitch > 0.0) {
    vec3 dc = texture(uDye, vUv).rgb;
    v += vec2(dc.r - dc.b, dc.g - dc.r) * uGlitch * 1.5 * uDt;
  }
  o = vec4(v, 0.0, 1.0);
}`;

/** Instanced Gaussian splats (dye or velocity), additive. */
export const SPLAT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iPos;  // x, y, radius, aniso (≥1 stretches along iDir)
layout(location = 2) in vec4 iVal;  // dye rgb + 0, or velocity xy
layout(location = 3) in vec2 iDir;
uniform vec2 uWorld;
uniform vec2 uOff;  // camera (26 N1): dye splats land in last frame's layout, offset by the camera's motion
out vec2 vQ;
out vec4 vVal;
void main() {
  vec2 dir = length(iDir) > 1e-5 ? normalize(iDir) : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float r = iPos.z;
  vec2 q = aCorner * 2.6;
  vec2 w = iPos.xy + dir * q.x * r * iPos.w + perp * q.y * r;
  vQ = q;
  vVal = iVal;
  gl_Position = vec4((w + uOff) / (uWorld * 0.5), 0.0, 1.0);
}`;

export const SPLAT_FS = `${HEAD}
in vec2 vQ;
in vec4 vVal;
out vec4 o;
void main() {
  float g = exp(-dot(vQ, vQ));
  o = vec4(vVal.rgb * g, 1.0);
}`;

// ───────────────────────────── Light (shapes) ─────────────────────────────

/** Shape codes (scene.ts mirrors these). */
export const SHAPE = {
  dot: 0,
  ring: 1,
  seg: 2,
  string: 3,
  mass: 4,
  pulsar: 6,
  visitor: 7,
  ripple: 8,
  beatRing: 9,
  touch: 10,
} as const;

export const ANNULUS_SEGMENTS = 96;

export const SHAPE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aV;    // quad: corner (−1..1); annulus: (angle 0..1, inner 0 / outer 1)
layout(location = 1) in vec4 i0;    // cx, cy, ext, shape
layout(location = 2) in vec4 i1;    // r, g, b, intensity
layout(location = 3) in vec4 i2;    // p0..p3
layout(location = 4) in vec4 i3;    // p4..p7
uniform vec2 uWorld;
uniform int uAnnulus;
uniform float uPx;
out vec2 vP;
flat out vec4 v0;
flat out vec4 v1;
flat out vec4 v2;
flat out vec4 v3;
void main() {
  int shape = int(i0.w + 0.5);
  vec2 c = i0.xy;
  vec2 w;
  if (uAnnulus == 1) {
    float rIn;
    float rOut;
    if (shape == 1) {
      float t = max(i2.y, uPx);
      float spread = t * 4.0 + abs(i2.z) + i3.y + 2.0 * uPx;
      rOut = i2.x + spread;
      rIn = max(0.0, i2.x - spread - i2.w * i3.x);
    } else {
      rOut = i2.x + 6.0 * uPx;
      rIn = max(0.0, i2.x - 6.0 * uPx);
    }
    float a = aV.x * 6.2831853;
    // Grow the polygon slightly so the true circle is inside it.
    float k = 1.0 / cos(3.14159265 / float(${ANNULUS_SEGMENTS}));
    w = c + vec2(cos(a), sin(a)) * mix(rIn, rOut * k, aV.y);
  } else if (shape == 2 || shape == 3) {
    vec2 b = i2.xy;
    vec2 ax = b - c;
    float len = length(ax);
    vec2 dir = len > 1e-6 ? ax / len : vec2(1.0, 0.0);
    vec2 perp = vec2(-dir.y, dir.x);
    float e = i0.z;
    vec2 mid = (c + b) * 0.5;
    w = mid + dir * aV.x * (len * 0.5 + e) + perp * aV.y * e;
  } else {
    w = c + aV * i0.z;
  }
  vP = w;
  v0 = i0;
  v1 = i1;
  v2 = i2;
  v3 = i3;
  gl_Position = vec4(w / (uWorld * 0.5), 0.0, 1.0);
}`;

export const SHAPE_FS = `${HEAD}
in vec2 vP;
flat in vec4 v0;
flat in vec4 v1;
flat in vec4 v2;
flat in vec4 v3;
uniform float uPx;    // one drawing-buffer pixel in su
uniform float uTime;
uniform vec4 uVoids[4];
uniform int uVoidN;
uniform vec4 uInterf[4]; // interference pairs: source xy, partner xy
uniform float uSpacing;  // ring spacing (su)
uniform vec2 uCell;      // camera (26 N1): a wavefront copy is drawn only in its own cell, |p − c| ≤ uCell (0: off)
out vec4 o;

float glow(float d, float w) { return exp(-(d * d) / (w * w)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec3 fringe3(float d, float w, float f) {
  return vec3(glow(d - f, w), glow(d, w), glow(d + f, w));
}

void main() {
  int shape = int(v0.w + 0.5);
  vec2 c = v0.xy;
  float ext = v0.z;
  vec3 col = v1.rgb;
  float I = v1.a;
  vec2 d2 = vP - c;
  float d = length(d2);
  vec3 outc = vec3(0.0);

  if (shape == 0) {
    // DOT: soft core + halo. p0 core radius, p1 halo amount.
    float r = max(v2.x, uPx * 0.8);
    float g = glow(d, r) + v2.y * 0.3 * (r * r) / (d * d + r * r);
    outc = col * g * smoothstep(ext, ext * 0.55, d);
  } else if (shape == 1) {
    // RING (Pulse): p0 radius, p1 thickness, p2 fringe, p3 ghosts, p4 ghost gap, p5 double-line gap, p6 striking.
    float R = v2.x;
    float t = max(v2.y, uPx * 0.9);
    float f = v2.z;
    float dr = d - R;
    vec3 ring;
    if (v3.y > 0.0) {
      float g2 = v3.y;
      ring = f > 0.0 ? (fringe3(dr - g2, t, f) + fringe3(dr + g2, t, f)) * 0.7 : vec3(glow(dr - g2, t) + glow(dr + g2, t)) * 0.7;
    } else {
      ring = f > 0.0 ? fringe3(dr, t, f) : vec3(glow(dr, t));
    }
    ring += 0.1 * vec3(glow(dr + t * 1.5, t * 5.0));
    // Striking rings: a faint trailing wake inside, so they read as travelling outward.
    ring += v3.z * 0.07 * vec3(smoothstep(-0.05, 0.0, dr) * step(dr, 0.0));
    float ghosts = v2.w;
    float gap = v3.x;
    for (int k = 1; k <= 3; k++) {
      if (float(k) > ghosts) break;
      ring += pow(0.42, float(k)) * vec3(glow(dr + float(k) * gap, t * 1.4));
    }
    outc = col * ring;
  } else if (shape == 2) {
    // SEGMENT (Spark streak, Stream ribbon): A = c, B = p0p1, p2 width, p3 halo, p4 taper.
    vec2 a = c;
    vec2 b = v2.xy;
    vec2 pa = vP - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
    float dd = length(pa - ba * h);
    float w = max(v2.z * (1.0 - v3.x * h * 0.7), uPx * 0.9);
    float g = glow(dd, w) + v2.w * 0.3 * glow(dd, w * 4.0);
    outc = col * g * (1.0 - v3.x * h);
  } else if (shape == 3) {
    // STRING: A = c, B = p0p1, p2 width, p3 amplitude, p4 phase, p5 mode, p6 fringe.
    vec2 a = c;
    vec2 b = v2.xy;
    vec2 ax = b - a;
    float len = max(length(ax), 1e-5);
    vec2 dir = ax / len;
    vec2 perp = vec2(-dir.y, dir.x);
    vec2 q = vP - a;
    float u = dot(q, dir) / len;
    float v = dot(q, perp);
    float w = max(v2.z, uPx * 0.9);
    float uc = clamp(u, 0.0, 1.0);
    float env = v2.w * sin(3.14159265 * uc * max(v3.y, 1.0));
    float y = env * cos(v3.x);
    float along = (u < 0.0 ? -u : (u > 1.0 ? u - 1.0 : 0.0)) * len;
    float dl = length(vec2(along, v - y));
    vec3 line = v3.z > 0.0 ? fringe3(dl, w, v3.z) : vec3(glow(dl, w));
    // Motion envelope: the blur of a fast vibration shows its standing wave.
    float inside = step(abs(v), abs(env) + w) * step(0.0, u) * step(u, 1.0);
    line += 0.16 * inside * vec3(glow(max(0.0, abs(v) - abs(env)), w * 2.0) + 0.35);
    // Pins at both ends.
    line += 0.9 * vec3(glow(length(vP - a), w * 2.2) + glow(length(vP - b), w * 2.2));
    outc = col * line * smoothstep(ext * 1.2, 0.0, abs(v) * 0.6 + along);
  } else if (shape == 4) {
    // MASS: p0 radius, p1 heat 0..1, p2 spin/time, p3 fringe. A heavy round body: dark-ish surface
    // with slow turbulence, a hot core, a bright limb, and a soft corona.
    float r = max(v2.x, uPx * 2.0);
    float x = d / r;
    float heat = v2.y;
    float body = smoothstep(1.0, 0.94, x);
    vec2 sp = d2 / r;
    float n = noise(sp * 2.6 + vec2(v2.z, -v2.z * 0.7)) * 0.6 + noise(sp * 6.0 - v2.z * 1.3) * 0.4;
    float shade = 0.18 + 0.32 * sqrt(max(0.0, 1.0 - x * x)) + n * 0.28;
    vec3 hot = mix(col, vec3(1.0, 0.95, 0.85), 0.35 + 0.5 * heat);
    vec3 c3 = col * body * shade;
    c3 += hot * exp(-x * x * 10.0) * (0.35 + 0.9 * heat);
    vec3 limb = v2.w > 0.0 ? fringe3(x - 0.98, 0.045, v2.w * 0.05) : vec3(glow(x - 0.98, 0.045));
    c3 += mix(col, vec3(1.0), 0.25) * limb * 0.7;
    c3 += col * 0.22 / (1.0 + (x - 1.0) * (x - 1.0) * 30.0) * step(1.0, x) * smoothstep(ext, ext * 0.6, d);
    outc = c3;
  } else if (shape == 6) {
    // PULSAR: p0 radius, p1 breath 0..1, p2 rotation, p3 anchor.
    float r = v2.x;
    float br = v2.y;
    float cs = cos(v2.z);
    float sn = sin(v2.z);
    vec2 q = vec2(cs * d2.x - sn * d2.y, sn * d2.x + cs * d2.y);
    vec3 hot = mix(col, vec3(1.0, 0.95, 0.85), 0.6);
    vec3 c3 = hot * glow(d, r * (0.42 + 0.18 * br)) * (1.4 + 1.6 * br);
    c3 += col * glow(d, r * 1.8) * (0.35 + 0.5 * br);
    float spikes = exp(-abs(q.x) / (r * 0.07)) * exp(-abs(q.y) / (r * (2.2 + 2.5 * br)))
                 + exp(-abs(q.y) / (r * 0.07)) * exp(-abs(q.x) / (r * (2.2 + 2.5 * br)));
    c3 += col * spikes * (0.5 + 0.6 * br);
    c3 += col * glow(d - r * (1.05 + 0.2 * br), max(r * 0.07, uPx)) * (0.5 + v2.w * 0.4);
    outc = c3 * smoothstep(ext, ext * 0.6, d);
  } else if (shape == 7) {
    // VISITOR: p0 size, p1 rotation, p2 time. A hollow diamond with a satellite.
    float s = v2.x;
    float cs = cos(v2.y);
    float sn = sin(v2.y);
    vec2 q = vec2(cs * d2.x - sn * d2.y, sn * d2.x + cs * d2.y);
    float dd = (abs(q.x) + abs(q.y) * 1.4) - s;
    vec3 c3 = col * (glow(dd, max(s * 0.1, uPx)) * 1.3 + 0.25 * glow(dd, s * 0.5));
    c3 += col * glow(d, s * 0.18) * 1.2;
    float a = v2.z * 3.7;
    vec2 sat = vec2(cos(a), sin(a * 1.3)) * s * 1.9;
    c3 += col * glow(length(d2 - sat), s * 0.14) * 1.1;
    outc = c3 * smoothstep(ext, ext * 0.6, d);
  } else if (shape == 8) {
    // RIPPLE (pitch → wavelength): p0 wavelength, p1 phase offset (su), p2 extent, p3 fringe.
    float lam = max(v2.x, uPx * 3.0);
    float ph = (d - v2.y) / lam;
    float crest = pow(0.5 + 0.5 * cos(6.2831853 * ph), 8.0);
    float env = smoothstep(v2.z, v2.z * 0.15, d) * smoothstep(0.0, lam * 0.6, d);
    vec3 c3 = v2.w > 0.0
      ? vec3(pow(0.5 + 0.5 * cos(6.2831853 * (ph - v2.w)), 8.0), crest, pow(0.5 + 0.5 * cos(6.2831853 * (ph + v2.w)), 8.0))
      : vec3(crest);
    outc = col * c3 * env;
  } else if (shape == 9) {
    // BEAT RING: p0 radius, p1 alpha, p2 dash count, p3 rotation. Dotted, so it never reads as a Pulse.
    float dr = d - v2.x;
    float a = atan(d2.y, d2.x);
    float dots = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(a * v2.z + v2.w));
    float g = glow(dr, max(uPx * 1.1, 0.0012));
    outc = col * g * (0.25 + 0.75 * dots) * v2.y;
  } else if (shape == 10) {
    // TOUCH: p0 radius, p1 charge radius, p2 press age.
    float r = v2.x;
    vec3 warm = mix(col, vec3(1.0), 0.5);
    vec3 c3 = warm * glow(d, r * 0.45) * 1.2 + col * glow(d, r * 1.6) * 0.45;
    if (v2.y > 0.0) c3 += col * glow(d - v2.y, max(uPx * 1.2, 0.0025)) * 1.1;
    c3 += col * glow(d - r * (1.0 + v2.z * 3.0), r * 0.15) * exp(-v2.z * 6.0) * 0.8;
    outc = c3 * smoothstep(ext, ext * 0.6, d);
  }
  // Interference (22): rings of paired Pulsars show dark nodes and bright antinodes, |cos(π Δd / spacing)|.
  if ((shape == 1 || shape == 9) && v3.w > 0.5) {
    vec4 P = uInterf[clamp(int(v3.w + 0.5) - 1, 0, 3)];
    float fi = abs(cos(3.14159265 * (length(vP - P.xy) - length(vP - P.zw)) / max(uSpacing, 1e-3)));
    outc *= 0.08 + 1.05 * fi * fi;
  }
  // Voids are true black: nothing drawn crisp over them either.
  for (int i = 0; i < 4; i++) {
    if (i >= uVoidN) break;
    float rv = length(vP - uVoids[i].xy);
    outc *= smoothstep(uVoids[i].z * 0.9, uVoids[i].z * 1.02, rv);
  }
  // Across the seam: where another copy of this wavefront is nearer, that copy draws it (no crossing rings).
  if (uCell.x > 0.0 && (shape == 1 || shape == 9) && (abs(d2.x) > uCell.x || abs(d2.y) > uCell.y)) outc = vec3(0.0);
  o = vec4(outc * I, 1.0);
}`;

/** Decorative particles: analytic motion from birth state, no readback, no transform feedback. */
export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aA; // x, y, vx, vy
layout(location = 1) in vec4 aB; // birth, life, size (su), seed
layout(location = 2) in vec4 aC; // r, g, b, drag
uniform vec2 uWorld;
uniform float uTime;
uniform float uPxPerSu;
// The camera (26 N1): particles are born in world su; drawn relative to the camera, the short way round the field
// (uField = 0 while the field is closed: positions as they are).
uniform vec2 uCam;
uniform vec2 uField;
out vec3 vC;
void main() {
  float age = uTime - aB.x;
  if (age < 0.0 || age > aB.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vC = vec3(0.0);
    return;
  }
  float drag = max(aC.w, 0.01);
  vec2 p = aA.xy + aA.zw * (1.0 - exp(-drag * age)) / drag;
  float s = aB.w * 61.0;
  p += vec2(sin(s + age * 2.7), cos(s * 1.3 + age * 2.1)) * 0.012 * age;
  if (uField.x > 0.0) {
    p -= uCam;
    p = mod(p + uField * 0.5, uField) - uField * 0.5;
  }
  float u = age / aB.y;
  float fade = pow(1.0 - u, 1.6) * min(1.0, age * 40.0);
  float px = aB.z * uPxPerSu;
  gl_PointSize = clamp(px * (1.0 + u), 1.5, 24.0);
  vC = aC.rgb * fade * min(1.0, px / 1.5);
  gl_Position = vec4(p / (uWorld * 0.5), 0.0, 1.0);
}`;

export const PARTICLE_FS = `${HEAD}
in vec3 vC;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = exp(-dot(q, q) * 16.0);
  o = vec4(vC * a, 1.0);
}`;

// ───────────────────────────── Composite ─────────────────────────────

/**
 * The scene: dye + phosphor light, warped (kick pump, bass wobble, Bang shockwave, Void lensing),
 * Voids cut to true black with an ultraviolet rim.
 */
export const SCENE_FS = `${HEAD}
uniform sampler2D uDye;
uniform sampler2D uPhos;
uniform sampler2D uVel;
uniform vec2 uWorld;
uniform float uTime;
uniform float uDyeGain;
uniform float uPump;
uniform float uWobble;
uniform vec4 uBang;     // origin xy, radius, amplitude
uniform vec4 uVoids[4]; // xy, core, pull
uniform vec4 uVoidRim[4]; // rim fill, presence, -, -
uniform int uVoidN;
uniform vec3 uVoidColour;
uniform float uGlitch;
uniform vec2 uFluid;    // the fluid's extent, su (26 N1: the view plus a margin while the field is open; else uWorld)
in vec2 vUv;
out vec4 o;
float glow(float d, float w) { return exp(-(d * d) / (w * w)); }
void main() {
  vec2 p = (vUv - 0.5) * uWorld;
  p *= 1.0 - uPump;
  p += vec2(sin(p.y * 3.1 + uTime * 2.3), cos(p.x * 2.6 - uTime * 1.9)) * uWobble;
  vec2 db = p - uBang.xy;
  float rb = length(db) + 1e-4;
  p -= (db / rb) * exp(-pow((rb - uBang.z) / 0.07, 2.0)) * uBang.w;
  float mask = 1.0;
  vec3 rim = vec3(0.0);
  vec2 q = p;
  for (int i = 0; i < 4; i++) {
    if (i >= uVoidN) break;
    vec2 dv = p - uVoids[i].xy;
    float rv = length(dv) + 1e-5;
    float core = uVoids[i].z;
    float pull = uVoids[i].w;
    float pres = uVoidRim[i].y;
    // Lensing: sample further out, so the surroundings bend around the hole.
    float k = 0.55 * core * core / (rv * rv) * smoothstep(pull, core, rv) * pres;
    q += dv * k;
    mask *= mix(1.0, smoothstep(core * 0.9, core * 1.02, rv), pres);
    float a = atan(dv.y, dv.x);
    float fill = uVoidRim[i].x;
    float wob = (sin(a * 5.0 + uTime * 1.7) * 0.0009 + sin(a * 13.0 - uTime * 2.9) * 0.0005 + sin(a * 2.0 + uTime * 0.6) * 0.0012) * (0.6 + fill);
    float dr = rv - core * 1.04 - wob;
    // Rim memory: six pages round the rim, filling clockwise from the top as the Void captures sound.
    float ang = atan(dv.x, dv.y);
    if (ang < 0.0) ang += 6.2831853;
    float pg = ang / 6.2831853 * 6.0;
    float lit = step(floor(pg) + 0.5, floor(fill * 6.0 + 0.5));
    float gap = smoothstep(0.0, 0.05, fract(pg)) * smoothstep(1.0, 0.95, fract(pg));
    float pageK = mix(0.5, 1.7, lit) * mix(0.35, 1.0, gap);
    rim += uVoidColour * pres * (glow(dr, 0.0035 + lit * 0.004) * (0.9 + 0.6 * fill) * pageK + glow(dr, 0.03) * (0.18 + 0.3 * fill));
  }
  vec2 uv = q / uWorld + 0.5;
  vec2 fuv = q / uFluid + 0.5;
  vec3 c = texture(uDye, fuv).rgb * uDyeGain + texture(uPhos, uv).rgb;
  if (uGlitch > 0.0) {
    // Corruption: velocity leaks into colour, as false-colour flow (bounded, so it never whites out).
    vec2 fv = texture(uVel, fuv).xy;
    vec3 lk = vec3(abs(fv.x), abs(fv.y), abs(fv.x - fv.y)) * 3.0;
    c += lk / (1.0 + lk) * uGlitch * 0.45;
  }
  c = c * mask + rim;
  o = vec4(max(c, 0.0), 1.0);
}`;

export const BLOOM_PRE_FS = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThreshold;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 c = texture(uSrc, vUv).rgb * 4.0 + texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture(uSrc, vUv + vec2(h.x, -h.y)).rgb
         + texture(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture(uSrc, vUv + vec2(h.x, h.y)).rgb;
  c /= 8.0;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold * 0.5, 0.0, uThreshold);
  soft = soft * soft / (4.0 * uThreshold + 1e-4);
  float w = max(soft, br - uThreshold) / max(br, 1e-4);
  o = vec4(min(c * w, vec3(40.0)), 1.0);
}`;

/** Dual-filter (Kawase) downsample. */
export const BLOOM_DOWN_FS = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform int uSimple;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 s = texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture(uSrc, vUv + vec2(h.x, -h.y)).rgb
         + texture(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture(uSrc, vUv + vec2(h.x, h.y)).rgb;
  if (uSimple == 1) { o = vec4(s * 0.25, 1.0); return; }
  o = vec4((texture(uSrc, vUv).rgb * 4.0 + s) / 8.0, 1.0);
}`;

/** Dual-filter upsample, added onto the level below. */
export const BLOOM_UP_FS = `${HEAD}
uniform sampler2D uSrc;
uniform sampler2D uBase;
uniform vec2 uTexel;
uniform float uScatter;
uniform int uSimple;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 s;
  if (uSimple == 1) {
    s = (texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture(uSrc, vUv + vec2(h.x, -h.y)).rgb
       + texture(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture(uSrc, vUv + vec2(h.x, h.y)).rgb) * 0.25;
  } else {
    s = texture(uSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb + texture(uSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb
      + texture(uSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb + texture(uSrc, vUv + vec2(0.0, h.y * 2.0)).rgb
      + (texture(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture(uSrc, vUv + vec2(h.x, h.y)).rgb
       + texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture(uSrc, vUv + vec2(h.x, -h.y)).rgb) * 2.0;
    s /= 12.0;
  }
  o = vec4(texture(uBase, vUv).rgb + s * uScatter, 1.0);
}`;

/**
 * Final: bloom, tone map, Bang invert, tint, and Crunch (block pixels, palette cycling, 9-bit-style
 * quantization with ordered dither, scanlines), plus the clipping RGB split at the edges.
 */
export const FINAL_FS = `${HEAD}
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform float uBloomK;
uniform float uExposure;
uniform vec3 uTint;
uniform float uPix;      // block size in px (1 = native)
uniform float uLevels;   // quantization levels per channel (≥ 255 = none)
uniform float uDither;
uniform float uScan;
uniform vec2 uCycle;     // strength, offset
uniform vec3 uRamp[16];
uniform float uSplit;
uniform float uInvert;
uniform int uSafeInvert;
uniform float uGrain;
uniform float uTime;
uniform float uBlack;    // 1 = force pure black except the scene (before first touch)
in vec2 vUv;
out vec4 o;
float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int idx = i.x + i.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[idx]) + 0.5) / 16.0;
}
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 0.0) * 43758.5453); }
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 blk = floor(fc / uPix);
  vec2 uv = uPix > 1.0 ? (blk + 0.5) * uPix / uRes : vUv;
  vec2 e = uv - 0.5;
  float s = uSplit * dot(e, e) * 0.06;
  vec3 c;
  if (s > 0.0) {
    c.r = texture(uScene, uv + e * s).r + texture(uBloom, uv + e * s).r * uBloomK;
    c.g = texture(uScene, uv).g + texture(uBloom, uv).g * uBloomK;
    c.b = texture(uScene, uv - e * s).b + texture(uBloom, uv - e * s).b * uBloomK;
  } else {
    c = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * uBloomK;
  }
  c = 1.0 - exp(-c * uExposure);
  if (uInvert > 0.0) {
    if (uSafeInvert == 1) {
      float L = lum(c);
      vec3 comp = clamp(vec3(2.0 * L) - c, 0.0, 1.0);
      c = mix(c, comp, uInvert);
    } else {
      c = mix(c, 1.0 - c, uInvert);
    }
  }
  c = c + uTint * (1.0 - c);
  if (uCycle.x > 0.0) {
    float L = lum(c);
    float f = fract(L * 0.85 + uCycle.y) * 15.0;
    vec3 rc = uRamp[int(f)];
    c = mix(c, rc * smoothstep(0.0, 0.25, L) * (0.5 + L), uCycle.x);
  }
  if (uGrain > 0.0) c += (hash(fc + fract(uTime) * 91.0) - 0.5) * uGrain * (0.3 + lum(c));
  if (uLevels < 254.0) {
    float b = bayer4(blk) - 0.5;
    c = floor(c * uLevels + 0.5 + b * uDither) / uLevels;
  }
  if (uScan > 0.0) {
    float sl = uPix >= 2.0 ? step(uPix - max(1.0, floor(uPix * 0.34)), mod(fc.y, uPix)) : mod(floor(fc.y), 2.0);
    c *= 1.0 - uScan * sl;
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/**
 * Phosphor persistence: the new light, or the old light fading — whichever is brighter.
 * (Adding onto a fading buffer would amplify steady light by 1 / (1 − keep).)
 */
export const PHOSPHOR_FS = `${HEAD}
uniform sampler2D uPrev;
uniform sampler2D uLight;
uniform float uKeep;
// The camera (26 N1): the trails stay on the world, not on the glass (uRemap: this frame's uv → last frame's).
uniform int uOpen;
uniform vec4 uRemap;
in vec2 vUv;
out vec4 o;
void main() {
  vec3 p;
  if (uOpen == 1) {
    vec2 pc = vUv * uRemap.xy + uRemap.zw;
    float inside = step(0.0, pc.x) * step(pc.x, 1.0) * step(0.0, pc.y) * step(pc.y, 1.0);
    p = texture(uPrev, pc).rgb * uKeep * inside;
  } else {
    p = texture(uPrev, vUv).rgb * uKeep;
  }
  vec3 l = texture(uLight, vUv).rgb;
  o = vec4(max(p, l), 1.0);
}`;

/** Plain copy (held frames for motion stepping). */
export const COPY_FS = `${HEAD}
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 o;
void main() { o = texture(uSrc, vUv); }`;
