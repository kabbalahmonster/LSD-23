/**
 * The LSD-23 character ROM: 256 glyphs × 8 bytes (8×8 cells). Reusable by the UI, the Glyph video
 * chip and the Service Manual. Bit 7 of each row byte is the leftmost pixel.
 *
 * Pure data + pure functions: safe in workers and in Node tests.
 */
import { GLYPH_ART } from './glyphs';

export const GLYPH_W = 8;
export const GLYPH_H = 8;
export const GLYPH_COUNT = 256;
/** Advance for text characters (5 px letterform + 1 px gap). Graphics (0x00–0x1F) advance 8. */
export const TEXT_ADVANCE = 6;
export const LINE_HEIGHT = 9;

/** Named graphics in the low ROM. Use `String.fromCharCode(ICON.x)` inside text. */
export const ICON = {
  pip: 0x01,
  pipHollow: 0x02,
  keeper: 0x03,
  time: 0x04,
  chip: 0x05,
  laws: 0x06,
  dimensions: 0x07,
  left: 0x08,
  right: 0x09,
  up: 0x0a,
  down: 0x0b,
  capture: 0x0c,
  hold: 0x0d,
  dice: 0x0e,
  crunch: 0x0f,
  reseat: 0x10,
  panic: 0x11,
  string: 0x12,
  void: 0x13,
  noise: 0x14,
  dac: 0x15,
  speaker: 0x16,
  service: 0x17,
  check: 0x18,
  cross: 0x19,
  shade25: 0x1a,
  shade50: 0x1b,
  shade75: 0x1c,
  block: 0x1d,
} as const;

function pack(): Uint8Array {
  const rom = new Uint8Array(GLYPH_COUNT * 8);
  for (let code = 0; code < 128; code++) {
    const art = GLYPH_ART[code] ?? GLYPH_ART[0x3f] ?? [];
    for (let row = 0; row < 8; row++) {
      const line = art[row] ?? '';
      let byte = 0;
      for (let col = 0; col < 8 && col < line.length; col++) if (line[col] === '#') byte |= 0x80 >> col;
      rom[code * 8 + row] = byte;
      rom[(code + 128) * 8 + row] = ~byte & 0xff; // inverse video
    }
  }
  return rom;
}

/** The ROM itself (2,048 bytes). */
export const CHAR_ROM: Uint8Array = pack();

/** The 8 row bytes of one glyph (a view, not a copy). */
export function glyph(code: number): Uint8Array {
  const c = code & 0xff;
  return CHAR_ROM.subarray(c * 8, c * 8 + 8);
}

/** Is pixel (col,row) of glyph `code` lit? */
export function pixel(code: number, col: number, row: number): boolean {
  if (col < 0 || col > 7 || row < 0 || row > 7) return false;
  return (CHAR_ROM[(code & 0xff) * 8 + row] & (0x80 >> col)) !== 0;
}

/** Map a JS character to a ROM code (unknown → '?'). */
export function codeOf(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c < 0x100) return c;
  // A few typographic stand-ins.
  if (ch === '—' || ch === '–') return 0x2d;
  if (ch === '↔') return 0x09;
  if (ch === '←') return 0x08;
  if (ch === '→') return 0x09;
  if (ch === '↑') return 0x0a;
  if (ch === '↓') return 0x0b;
  return 0x3f;
}

export function advanceOf(code: number): number {
  return code < 0x20 || (code >= 0x80 && code < 0xa0) ? GLYPH_W : TEXT_ADVANCE;
}

/** Width of a single line in font pixels (without the trailing gap). */
export function measureText(text: string): number {
  let w = 0;
  for (const ch of text) w += advanceOf(codeOf(ch));
  return Math.max(0, w - 1);
}

/** Size in font pixels of possibly multi-line text. */
export function measureBlock(text: string): { w: number; h: number } {
  const lines = text.split('\n');
  let w = 0;
  for (const l of lines) w = Math.max(w, measureText(l));
  return { w, h: lines.length * LINE_HEIGHT - 1 };
}

/** Minimal 2D context surface used for drawing (works with Canvas and OffscreenCanvas). */
export interface PixelTarget {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
}

/**
 * Draw text with each font pixel as an `s`×`s` block of device pixels at integer coordinates, so
 * it stays crisp at any DPR. Consecutive lit pixels in a row are merged into one rect.
 */
export function drawText(ctx: PixelTarget, text: string, x: number, y: number, s: number, color: string): void {
  ctx.fillStyle = color;
  let cx = x;
  let cy = y;
  for (const ch of text) {
    if (ch === '\n') {
      cx = x;
      cy += LINE_HEIGHT * s;
      continue;
    }
    const code = codeOf(ch);
    const base = code * 8;
    for (let row = 0; row < 8; row++) {
      const byte = CHAR_ROM[base + row];
      if (byte === 0) continue;
      let col = 0;
      while (col < 8) {
        if (byte & (0x80 >> col)) {
          let run = 1;
          while (col + run < 8 && byte & (0x80 >> (col + run))) run++;
          ctx.fillRect(cx + col * s, cy + row * s, run * s, s);
          col += run;
        } else col++;
      }
    }
    cx += advanceOf(code) * s;
  }
}
