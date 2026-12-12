/**
 * Silt's one shader: the LCD panel. Reads the crystal (RG8: R = 0..3 × 85, G = Visitor) and paints it
 * at ~144 pixels along the short side, centred, without smoothing:
 *   - the crystal's level picks a colour between the tint's shades (in-between levels are the smear);
 *   - Visitor pixels take mint shades (07: Visitors are always mint);
 *   - the pixel grid: a dark gap round each LCD pixel when they're big enough (quality 0–3);
 *   - a faint backlight bleed round lit pixels (quality 0–1);
 *   - worse contrast at high Crunch;
 *   - master clipping → crosstalk: lit pixels ghost along their row at the screen's edges (Silt's RGB split);
 *   - the finger pressing the glass: a bloom and a ring of disturbed crystal, drawn here, so a touch
 *     shows on the very next frame (rule 2), never waiting for the refresh.
 * Unlit crystal is black: nothing here adds light to an empty pixel except the finger.
 */

export const SILT_FS = `#version 300 es
precision highp float;
uniform sampler2D uLcd;     // w × h, RG8, top row first
uniform vec2 uRes;
uniform vec2 uGrid;
uniform float uPx;          // target pixels per LCD pixel
uniform vec2 uShift;        // camera (26, N1): the grid's offset from centred, px (GL, bottom-up; 0 at Home)
uniform vec3 uShade[3];     // tint shades 1..3
uniform vec3 uMint[3];
uniform float uGap;         // 0..1 pixel grid
uniform int uGlowTaps;      // 0, 4 or 8
uniform float uGlow;
uniform float uContrast;    // 1 = full, lower = washed out
uniform float uSplit;       // clipping crosstalk 0..1
uniform vec4 uTouch[10];    // x, y (LCD px, top-down), charge radius (LCD px), 1
uniform int uTouchN;
out vec4 o;

vec3 colourOf(float d, bool mint) {
  if (d <= 0.004) return vec3(0.0);
  vec3 c1 = mint ? uMint[0] : uShade[0];
  vec3 c2 = mint ? uMint[1] : uShade[1];
  vec3 c3 = mint ? uMint[2] : uShade[2];
  vec3 c = d < 1.0 ? c1 * d : d < 2.0 ? mix(c1, c2, d - 1.0) : mix(c2, c3, min(1.0, d - 2.0));
  // Worse contrast: the lit shades drift towards the middle one (black stays black).
  return mix(c2 * min(1.0, d), c, uContrast);
}

vec4 cell(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= int(uGrid.x) || c.y >= int(uGrid.y)) return vec4(0.0);
  vec2 t = texelFetch(uLcd, c, 0).rg;
  return vec4(colourOf(t.r * 3.0, t.g > 0.5), t.r);
}

void main() {
  vec2 g0 = (uRes - uGrid * uPx) * 0.5 + uShift;
  vec2 q = (gl_FragCoord.xy - g0) / uPx;
  // Top-down LCD coordinates (row 0 is the top row).
  vec2 qt = vec2(q.x, uGrid.y - q.y);
  ivec2 c = ivec2(floor(qt));
  vec4 v = cell(c);
  vec3 col = v.rgb;
  if (uSplit > 0.01) {
    float e = abs(qt.x / uGrid.x - 0.5) * 2.0;
    int d = int(uSplit * e * e * 4.0 + 0.5);
    if (d > 0) col = max(col, max(cell(c + ivec2(d, 0)).rgb, cell(c - ivec2(d, 0)).rgb) * 0.6);
  }
  if (uGap > 0.0) {
    vec2 f = fract(qt);
    float edge = step(f.x, 1.0 / uPx) + step(f.y, 1.0 / uPx);
    col *= 1.0 - uGap * min(1.0, edge) * 0.5;
  }
  if (uGlowTaps > 0) {
    vec3 g = vec3(0.0);
    for (int k = 0; k < 8; k++) {
      if (k >= uGlowTaps) break;
      ivec2 off = k == 0 ? ivec2(1, 0) : k == 1 ? ivec2(-1, 0) : k == 2 ? ivec2(0, 1) : k == 3 ? ivec2(0, -1) : k == 4 ? ivec2(1, 1) : k == 5 ? ivec2(-1, -1) : k == 6 ? ivec2(1, -1) : ivec2(-1, 1);
      g += cell(c + off).rgb;
    }
    col += g / float(uGlowTaps) * uGlow;
  }
  // The finger on the glass: pixelated, like the crystal it disturbs.
  vec2 pc = vec2(c) + 0.5;
  for (int k = 0; k < 10; k++) {
    if (k >= uTouchN) break;
    vec4 t = uTouch[k];
    float d = length(pc - t.xy);
    float bloom = exp(-(d * d) / 14.0) * 0.55;
    float ringR = 7.0;
    float ring = exp(-pow((d - ringR) / 1.2, 2.0)) * 0.35;
    float charge = t.z > 1.0 ? exp(-pow((d - t.z) / 0.9, 2.0)) * 0.5 : 0.0;
    col += uShade[2] * bloom + uShade[1] * (ring + charge);
  }
  o = vec4(col, 1.0);
}`;
