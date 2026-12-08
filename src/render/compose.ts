/**
 * The host's compose pass, used only when two images meet: the Threshold dissolve between two video
 * chips, and the Déjà vu ghost laid over the live picture. One fullscreen pass; skipped entirely
 * (the chip draws straight into Safe Light's input) when neither is active.
 */
export const COMPOSE_FS = `#version 300 es
precision highp float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uG;
uniform vec2 uRes;
uniform float uMixOn;
uniform float uT;
uniform float uBlock;
uniform float uGhost;
uniform vec3 uGhostTint;
uniform vec2 uGhostOff;
out vec4 o;

float bayer4(ivec2 p) {
  int x = p.x & 3, y = p.y & 3;
  int b = ((x ^ y) & 1) * 8 + ((y & 1) * 4) + (((x ^ y) >> 1) & 1) * 2 + ((y >> 1) & 1);
  return (float(b) + 0.5) / 16.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = texture(uA, uv).rgb;
  if (uMixOn > 0.5) {
    // The band runs along the long side and follows Threshold: B grows in from the start.
    float along = uRes.x >= uRes.y ? uv.x : 1.0 - uv.y;
    float band = 0.3;
    float edge = mix(-band * 0.5, 1.0 + band * 0.5, uT);
    float m = clamp((edge - along) / band + 0.5, 0.0, 1.0);
    // A chunky ordered dither with a little grit: the two realities interleave block by block.
    vec2 cell = floor(gl_FragCoord.xy / uBlock);
    float th = mix(bayer4(ivec2(cell)), hash(cell), 0.35);
    if (m > th) c = texture(uB, uv).rgb;
  }
  if (uGhost > 0.0) {
    vec3 g = texture(uG, uv + uGhostOff).rgb;
    float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
    g = mix(g, l * uGhostTint, 0.5);
    // Light adds: the old bar shows through, never covers the live one.
    c += g * uGhost;
  }
  o = vec4(c, 1.0);
}`;
