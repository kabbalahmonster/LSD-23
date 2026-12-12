/**
 * Cathode's vector ROM in Working Memory (17 §Cathode; 13 memory map: $7000–$BFFF video tables, healed from the
 * Clean Image, reached by Slip).
 *
 * Layout (video region, owned by Video), $8800–$8FFF:
 *   +$00  'C', version
 *   +$02  phosphor   enum 5: auto (from the Dimension), green, amber, white, duo (two-colour overlay)
 *   +$03  scope      enum 3: off, overlay (the sound draws itself behind the world), scope (the trace leads and the
 *                    world stays faintly drawn behind it). The world is always drawn (rule 1; owner, D57), so no byte,
 *                    damaged or not, can hide it.
 *   +$04  focus      0.7..1.6 × the beam's width
 *   +$10  shape table: 64 × 2-byte offsets (little-endian, from $8800, masked to the 2 KB block)
 *   +$90  shape data: (x, y) byte pairs
 *
 * A coordinate byte is sign and magnitude: bit 7 the sign, bits 0–5 the size (0..63, /50 of the shape's radius),
 * and bit 6 the vector generator's LONG flag (×64). The factory ROM never sets LONG: a flipped bit there sends the
 * beam far across the screen, which is Cathode's Corruption ("the beam's coordinates are damaged, so it shoots off,
 * drawing long stray lines"). An x byte of $80 lifts the pen (the next point is a move); $C0 ends the shape.
 * Every byte value decodes to something drawable, and a shape is at most 96 points, so any damage is safe.
 */
import { decEnum, decRange } from '../../../memory/decode';
import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 0; 28 video banks): where the ROM sits when Cathode is seated alone. */
export const CATHODE_ROM_BASE = 0x8800;
export const CATHODE_ROM_BYTES = 0x800;
export const CR = { magic: 0x00, version: 0x01, phosphor: 0x02, scope: 0x03, focus: 0x04, table: 0x10, data: 0x90 } as const;
export const SHAPES = 64;
export const MAX_POINTS = 96;
const PEN_UP = 0x80;
const END = 0xc0;

export const PHOSPHOR = ['auto', 'green', 'amber', 'white', 'duo'] as const;
export const SCOPE = ['off', 'overlay', 'scope'] as const;
/** In SCOPE mode the world is drawn at this fraction of its brightness behind a full-strength trace (D57). Fingers stay full. */
export const SCOPE_WORLD_DIM = 0.2;

/** Shape numbers. Font glyphs start at FONT. */
export const SH_ = { star: 0, saucer: 1, cross: 2, diamond: 3, pin: 4, chevron: 5 } as const;
export const FONT = 16;
export const FONT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.:/$?';

/** Stroke font on a 5 × 7 grid (x 0..4, y 0..6 downwards): polylines of "xy" digit pairs. */
const GLYPHS: Record<string, string> = {
  A: '06 01 10 30 41 46|03 43',
  B: '06 00 30 41 42 33 03|33 44 45 36 06',
  C: '41 30 10 01 05 16 36 45',
  D: '06 00 30 41 45 36 06',
  E: '40 00 06 46|03 33',
  F: '40 00 06|03 33',
  G: '41 30 10 01 05 16 36 45 43 23',
  H: '00 06|40 46|03 43',
  I: '10 30|20 26|16 36',
  J: '40 45 36 16 05',
  K: '00 06|40 03 46',
  L: '00 06 46',
  M: '06 00 23 40 46',
  N: '06 00 46 40',
  O: '10 30 41 45 36 16 05 01 10',
  P: '06 00 30 41 42 33 03',
  Q: '10 30 41 45 36 16 05 01 10|24 46',
  R: '06 00 30 41 42 33 03|23 46',
  S: '41 30 10 01 02 13 33 44 45 36 16 05',
  T: '00 40|20 26',
  U: '00 05 16 36 45 40',
  V: '00 26 40',
  W: '00 06 23 46 40',
  X: '00 46|40 06',
  Y: '00 23 40|23 26',
  Z: '00 40 06 46',
  '0': '10 30 41 45 36 16 05 01 10|14 32',
  '1': '11 20 26|16 36',
  '2': '01 10 30 41 42 06 46',
  '3': '01 10 30 41 42 33 13|33 44 45 36 16 05',
  '4': '30 04 44|30 36',
  '5': '40 00 02 32 43 45 36 06',
  '6': '40 20 02 05 16 36 45 44 33 03',
  '7': '00 40 26',
  '8': '10 30 41 42 33 13 02 01 10|13 04 05 16 36 45 44 33',
  '9': '43 13 02 01 10 30 41 45 36 06',
  '-': '03 43',
  '.': '25 26',
  ':': '21 22|24 25',
  '/': '06 40',
  $: '41 30 10 01 02 13 33 44 45 36 16 05|20 26',
  '?': '01 10 30 41 42 23 24|26 26',
};

type Pt = [number, number] | null;

const ring = (n: number, r: (k: number) => number, a0 = -Math.PI / 2): Pt[] => {
  const pts: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + (k / n) * Math.PI * 2;
    pts.push([Math.cos(a) * r(k % n), Math.sin(a) * r(k % n)]);
  }
  return pts;
};

/** Object shapes in unit coordinates (radius 1); null lifts the pen. */
function objectShapes(): Pt[][] {
  return [
    // A Pulsar: an eight-pointed starburst.
    ring(16, (k) => (k % 2 === 0 ? 1 : 0.36)),
    // A Visitor: a dome over a wide rim, with a row of lights.
    [[-1, 0], [-0.55, 0.2], [0.55, 0.2], [1, 0], [0.55, -0.22], [-0.55, -0.22], [-1, 0], null, [-0.36, 0.2], [-0.24, 0.46], [0, 0.56], [0.24, 0.46], [0.36, 0.2], null, [-0.5, 0], [-0.46, 0], null, [-0.02, 0], [0.02, 0], null, [0.46, 0], [0.5, 0]],
    // A finger: a cross with its centre left open.
    [[-1, 0], [-0.34, 0], null, [0.34, 0], [1, 0], null, [0, -1], [0, -0.34], null, [0, 0.34], [0, 1]],
    // A mote: a small diamond.
    [[0, 1], [1, 0], [0, -1], [-1, 0], [0, 1]],
    // A String's pin: a square.
    [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]],
    // A Stream's head: a chevron pointing along +x.
    [[-1, 0.75], [0.7, 0], [-1, -0.75]],
  ];
}

function glyphShape(ch: string): Pt[] {
  const g = GLYPHS[ch] ?? '';
  const pts: Pt[] = [];
  g.split('|').forEach((stroke, si) => {
    if (si > 0) pts.push(null);
    for (const p of stroke.trim().split(/\s+/)) {
      if (p.length !== 2) continue;
      // Grid → units: x −24..24, y −36..36 (/50): the glyph is 0.96 wide and 1.44 tall.
      pts.push([((Number(p[0]) - 2) * 12) / 50, ((3 - Number(p[1])) * 12) / 50]);
    }
  });
  return pts;
}

const enc = (v: number): number => {
  const m = Math.min(63, Math.round(Math.abs(v) * 50));
  return (v < 0 && m > 0 ? 0x80 : 0) | m;
};

/** Table installer (src/chips/video/tables.ts): the registers, the shape table and the font at `at` (its home, $8800); claims that bank. */
export function installCathodeRom(rom: Uint8Array, at: number = CATHODE_ROM_BASE): void {
  writeVectorRom(rom, at);
  claimVideoBank(rom, VideoChipId.Cathode, at);
}

export function writeVectorRom(out: Uint8Array, base: number): void {
  out.fill(0, base, base + CATHODE_ROM_BYTES);
  out[base + CR.magic] = 0x43;
  out[base + CR.version] = 1;
  out[base + CR.phosphor] = 0;
  out[base + CR.scope] = 0;
  out[base + CR.focus] = Math.round(((1 - 0.7) / 0.9) * 255);
  const shapes: Pt[][] = objectShapes();
  while (shapes.length < FONT) shapes.push([]);
  for (const ch of FONT_CHARS) shapes.push(glyphShape(ch));
  let at = CR.data;
  for (let s = 0; s < SHAPES; s++) {
    const pts = shapes[s] ?? [];
    out[base + CR.table + s * 2] = at & 255;
    out[base + CR.table + s * 2 + 1] = at >> 8;
    for (const p of pts) {
      if (at + 2 >= CATHODE_ROM_BYTES - 2) break;
      if (p === null) {
        out[base + at++] = PEN_UP;
        out[base + at++] = 0;
      } else {
        out[base + at++] = enc(p[0]);
        out[base + at++] = enc(p[1]);
      }
    }
    out[base + at++] = END;
    out[base + at++] = 0;
  }
}

const CLEAN = new Uint8Array(CATHODE_ROM_BYTES);
writeVectorRom(CLEAN, 0);
export const VECTOR_ROM_USED = (() => {
  let n = CATHODE_ROM_BYTES;
  while (n > 0 && CLEAN[n - 1] === 0) n--;
  return n;
})();

/** One coordinate byte → shape units. */
export function decCoord(b: number): number {
  const m = (b & 63) / 50;
  const v = b & 0x40 ? m * 64 : m;
  return b & 0x80 ? -v : v;
}

/** The live ROM (Working Memory, else the built-in copy before memory exists or while the block is blank). */
export class VectorRom {
  readonly bytes = new Uint8Array(CATHODE_ROM_BYTES);
  /** True when the copy differs from the clean ROM (the boot screen's self-test). */
  damaged = false;

  read(mem: Uint8Array | null): void {
    let src: Uint8Array = CLEAN;
    let o = 0;
    const at = videoTableAt(mem, VideoChipId.Cathode, CATHODE_ROM_BASE);
    if (mem && at >= 0 && mem.length >= at + CATHODE_ROM_BYTES) {
      // "Installed" = in a bank, and anything non-zero there. Corruption flips bits; it never blanks 2 KB.
      for (let i = at; i < at + CATHODE_ROM_BYTES; i += 7) {
        if (mem[i] !== 0) {
          src = mem;
          o = at;
          break;
        }
      }
    }
    let dmg = false;
    for (let i = 0; i < CATHODE_ROM_BYTES; i++) {
      const b = src[o + i];
      this.bytes[i] = b;
      if (b !== CLEAN[i]) dmg = true;
    }
    this.damaged = dmg;
  }

  get phosphor(): number {
    return decEnum(this.bytes[CR.phosphor], PHOSPHOR.length);
  }
  get scope(): number {
    return decEnum(this.bytes[CR.scope], SCOPE.length);
  }
  get focus(): number {
    return decRange(this.bytes[CR.focus], 0.7, 1.6);
  }

  /**
   * Walk shape `s`: calls `pt(x, y, penDown)` for each point in shape units. Safe for any bytes: the walk stays in the
   * 2 KB block and stops after MAX_POINTS.
   */
  shape(s: number, pt: (x: number, y: number, down: boolean) => void): void {
    const B = this.bytes;
    const t = CR.table + (s & (SHAPES - 1)) * 2;
    let a = (B[t] | (B[t + 1] << 8)) & (CATHODE_ROM_BYTES - 1);
    let down = false;
    for (let k = 0; k < MAX_POINTS; k++) {
      const bx = B[a];
      const by = B[(a + 1) & (CATHODE_ROM_BYTES - 1)];
      a = (a + 2) & (CATHODE_ROM_BYTES - 1);
      if (bx === END) return;
      if (bx === PEN_UP) {
        down = false;
        continue;
      }
      pt(decCoord(bx), decCoord(by), down);
      down = true;
    }
  }
}

/** The font's shape number for a character (−1 = a space or unknown). */
export function glyphOf(ch: string): number {
  const i = FONT_CHARS.indexOf(ch.toUpperCase());
  return i < 0 ? -1 : FONT + i;
}
