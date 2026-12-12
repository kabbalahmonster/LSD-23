/**
 * Glyph GPU shader: one fullscreen pass paints the whole cell grid from three tiny textures
 * (cells, row shifts, the character ROM). Crisp 8 × 8 symbols scaled up without smoothing, a faint
 * per-pixel scanline, a soft glow from the 3 × 3 neighbouring cells, and the clipping RGB split.
 */
export const GLYPH_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uCells; // cols × rows: r code, g ink<<4|paper, b inkI/2, a paperI*2
uniform sampler2D uRows;  // rows × 1: r = shift (glyph px) + 128
uniform sampler2D uRom;   // 9 × 256 (R8): x 0..7 row bytes, x 8 = lit pixels
uniform vec3 uPal[16];
uniform vec2 uRes;
uniform vec2 uGrid;
uniform float uCellPx;
uniform vec2 uShift;      // camera (26, N1): the grid's offset from centred, px top-down (0 at Home)
uniform float uPaperTint;
uniform int uBlinkHue;
uniform float uGlow;
uniform float uSplit;
uniform float uScan;
out vec4 o;

float inkLevel(float I) {
  if (I < 0.07) return 0.0;
  if (I < 0.2) return 0.16;
  if (I < 0.4) return 0.34;
  if (I < 0.65) return 0.6;
  if (I < 0.88) return 0.82;
  return 1.0;
}

int byteAt(sampler2D t, ivec2 p) { return int(texelFetch(t, p, 0).r * 255.0 + 0.5); }

vec3 inkColour(int ih, float inkI) {
  float lv = inkLevel(min(1.0, inkI));
  float hot = clamp(inkI - 1.0, 0.0, 1.0) * 0.7;
  return (uPal[ih] * (1.0 - hot) + hot * vec3(1.0, 0.96, 0.9)) * lv;
}

// Colour at a top-down pixel position; also returns the cell's ink glow contribution.
vec3 shade(vec2 p, out vec2 qOut, out ivec2 cellOut) {
  vec2 g0 = (uRes - uGrid * uCellPx) * 0.5 + uShift;
  vec2 q = (p - g0) / uCellPx;
  int r = int(floor(q.y));
  cellOut = ivec2(-99);
  qOut = q;
  if (r < 0 || r >= int(uGrid.y)) return vec3(0.0);
  float shift = (texelFetch(uRows, ivec2(r, 0), 0).r * 255.0 - 128.0) / 8.0;
  q.x -= shift;
  qOut = q;
  int c = int(floor(q.x));
  if (c < 0 || c >= int(uGrid.x)) return vec3(0.0);
  cellOut = ivec2(c, r);
  vec4 cd = texelFetch(uCells, ivec2(c, r), 0);
  int code = int(cd.r * 255.0 + 0.5);
  int attr = int(cd.g * 255.0 + 0.5);
  int ih = attr >> 4;
  int ph = attr & 15;
  float inkI = cd.b * 2.0;
  float pI = min(0.5, cd.a * 0.5);
  vec2 f = fract(q) * 8.0;
  ivec2 gp = ivec2(floor(f));
  int bits = byteAt(uRom, ivec2(gp.y, code));
  bool on = ((bits >> (7 - gp.x)) & 1) == 1;
  float lv = inkLevel(min(1.0, inkI));
  vec3 ink = inkColour(ih, inkI);
  vec3 paper = pI > 0.02 ? uPal[ph] * pI : uPal[1] * uPaperTint;
  bool showInk = lv > 0.0 && code != 32;
  // Punctuation (dot, comma, quote, backtick: the Swarm's silent boids, a Visitor's orbiting dot) never blinks: dozens of tiny marks
  // turning into solid cells would be a flash, not an attribute.
  bool punct = code == 46 || code == 44 || code == 39 || code == 96;
  if (ih == uBlinkHue && showInk && !punct) {
    // The slow attribute blink: inverse video.
    paper = ink * 0.6;
    ink = vec3(0.0);
    showInk = true;
  }
  vec3 col = (showInk && on) ? ink : paper;
  // A faint scanline inside each glyph pixel row: text mode on a tube.
  col *= 1.0 - uScan * smoothstep(0.6, 1.0, fract(f.y));
  return col;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 q;
  ivec2 cell;
  vec3 col = shade(p, q, cell);
  // Clipping: RGB split at the screen edges (red pulled outward, blue inward).
  if (uSplit > 0.0) {
    float e = uRes.x * 0.22;
    if (p.x < e || p.x > uRes.x - e) {
      float sp = uSplit * uCellPx / 8.0 * (p.x < e ? 1.0 : -1.0);
      vec2 q2; ivec2 c2;
      col.r = shade(p + vec2(sp, 0.0), q2, c2).r;
      col.b = shade(p - vec2(sp, 0.0), q2, c2).b;
    }
  }
  // Soft glow from the neighbouring cells' ink (weighted by how many pixels the symbol lights).
  if (uGlow > 0.0 && cell.x > -99) {
    vec3 gsum = vec3(0.0);
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        ivec2 n = cell + ivec2(dx, dy);
        if (n.x < 0 || n.y < 0 || n.x >= int(uGrid.x) || n.y >= int(uGrid.y)) continue;
        vec4 cd = texelFetch(uCells, n, 0);
        int code = int(cd.r * 255.0 + 0.5);
        if (code == 32) continue;
        int ih = int(cd.g * 255.0 + 0.5) >> 4;
        float cov = float(byteAt(uRom, ivec2(8, code))) / 64.0;
        vec2 d = q - (vec2(n) + 0.5);
        gsum += inkColour(ih, cd.b * 2.0) * cov * exp(-dot(d, d) * 1.6);
      }
    }
    col += gsum * uGlow;
  }
  o = vec4(col, 1.0);
}`;
