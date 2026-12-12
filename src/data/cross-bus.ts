/**
 * The Cross-Bus (15 "The Cross-Bus", 13's memory map): chips that share memory, even before anything is corrupted.
 * Pure data. The Governor looks up the links for what's seated and sends SocketOp.crossBus; the host hands the range
 * to the chip through `setCrossBus`. Every read goes through the same safe decoders as any other byte, stays in Working
 * Memory, and heals like it (rule 9). Nothing here is a code path for one pairing: a new row is all a new link needs.
 *
 * Built in Session 5:
 *   Halcyon + Prism     patch table overlaps Prism's palettes: a PALETTE_MIRRORS row (Prism reads it; no SocketOp)
 *   any + Cathode       stereo audio steers the beam (Scope mode: Cathode reads the Chip Report; no memory range)
 *   Tin Whisker + Copper  the one-bit line flips raster colours: Tin Whisker writes its wire into a ring in scratch,
 *                         Copper reads it, one bit a line (`write`; the wire ring below)
 * Every `write` range lives in scratch (13: live, exempt from healing), never inside a video chip's table: a table heals,
 * and the video chip never writes Working Memory at all (rule 5). Sound writes, the picture reads; nothing comes back.
 */
import { SoundChipId, VideoChipId } from '../core/types';
import { PALETTE_BASE, PALETTE_BYTES, PALETTE_COLOURS, R, VIDEO_BANKS, VIDEO_BANK_BYTES, videoAddrIn, videoBankOf } from '../memory/map';

/** Any chip of that kind. */
export const ANY = -1;

/**
 * `read`: the sound chip's voices may also read `VIDEO_MEMORY[video]`: the picture becomes a sound.
 * `write`: the sound chip writes into `range` for the video chip to read. Only the sound chip's end is in this table.
 */
export type CrossBusKind = 'read' | 'write';

export interface CrossBusRow {
  sound: number;
  video: number;
  kind: CrossBusKind;
  /** How far it reaches, 0..1: the chip's own measure (a chance per grain, per head). */
  amount: number;
  /** For `write`: the range. For `read`, the video chip's memory (VIDEO_MEMORY). */
  range?: readonly [number, number];
}

/**
 * Psalm's phoneme text (Psalm + Glyph): a small ring in scratch (13: live, exempt from healing). Byte 0 is the next write
 * position (1..255), the rest are phoneme numbers + 1 (0 = nothing yet). Psalm writes one when a phoneme starts; Glyph
 * reads them. Numbers, not characters: whatever lands in this ring, Corruption included, can only show a phoneme's letters.
 */
export const CROSS_TEXT_BASE = 0xfe00;
export const CROSS_TEXT_BYTES = 256;

/** Each of Psalm's 23 phonemes as its letters, in its ROM's order (its layout's `Ph`). Vowels come first. */
export const PHONEME_TEXT = ['OO', 'OH', 'AW', 'AH', 'UH', 'ER', 'AE', 'EH', 'IH', 'EE', 'MM', 'NN', 'F', 'SH', 'S', 'HH', 'ZZ', 'B', 'D', 'G', 'P', 'T', 'K'] as const;
export const PHONEME_VOWELS = 10;
/**
 * A muttered fragment holds one kind of sound, and enough of it: four consonants, or three vowels. So it is never a word,
 * however the phonemes fall: words need both kinds, and the letters come from the table above, with no way to spell anything else.
 */
export const MUTTER_CONSONANTS = 4;
export const MUTTER_VOWELS = 3;
/**
 * Tin Whisker's wire (Tin Whisker + Copper): a ring in scratch, just below Psalm's. The wire is sampled at CROSS_WIRE_HZ
 * (Copper's 240 lines × 60 frames), each bit the majority of the wire over that line's samples, packed 8 to a byte, oldest
 * bit in bit 0. Byte 0 is CROSS_WIRE_MAGIC while the link is open (0 once it closes), byte 1 the next byte Tin Whisker
 * will write (CROSS_WIRE_DATA..255), bytes 2-3 spare, the rest the ring. Tin Whisker keeps its own head and never reads
 * the ring back, so nothing in it can reach the sound. Copper reads it only while Tin Whisker is seated, the link's row
 * names Copper, and the head keeps moving; any byte value decodes to a bit, so Corruption can only flip lines.
 */
export const CROSS_WIRE_BASE = 0xfd00;
export const CROSS_WIRE_BYTES = 256;
export const CROSS_WIRE_DATA = 4;
export const CROSS_WIRE_MAGIC = 0x57; // 'W'
export const CROSS_WIRE_HZ = 240 * 60;

export const phonemeFragment = (phonemes: readonly number[]): string => phonemes.map((p) => PHONEME_TEXT[p]).join('.');

export const CROSS_BUS: readonly CrossBusRow[] = [
  { sound: SoundChipId.Mnemosyne, video: ANY, kind: 'read', amount: 0.5 },
  { sound: SoundChipId.Dust, video: ANY, kind: 'read', amount: 0.12 },
  { sound: SoundChipId.Psalm, video: VideoChipId.Glyph, kind: 'write', amount: 1, range: [CROSS_TEXT_BASE, CROSS_TEXT_BASE + CROSS_TEXT_BYTES] },
  { sound: SoundChipId.TinWhisker, video: VideoChipId.Copper, kind: 'write', amount: 1, range: [CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES] },
];

/**
 * Where each video chip's picture lives in Working Memory, at its HOME address: where its tables sit in its home bank
 * (28, D61: the video region holds only the seated chip(s), in two 10 KB banks, `VIDEO_BANKS`). A chip seated alone is
 * always in its home bank; in a Threshold crossing whose two chips share a home bank, the second sits at the same
 * offset in the other bank (`videoMemoryIn`). Nebula's fluid is on the GPU and holds no tables (rule 5), so what a
 * sound chip can read of it is its palettes. Add a row per video chip as it's built; until then the whole region.
 * Every table range must fit inside one bank from its offset (src/app/video-rom-ranges.test.ts).
 */
export const VIDEO_MEMORY: Partial<Record<number, readonly [number, number]>> = {
  [VideoChipId.Nebula]: [PALETTE_BASE, PALETTE_BASE + PALETTE_COLOURS * PALETTE_BYTES],
  [VideoChipId.Glyph]: [0x7000, 0x7800],
  /** Prism's pattern atlas (src/chips/video/prism/patterns.ts). */
  [VideoChipId.Prism]: [0x7800, 0x8800],
  /** Cathode's vector ROM: registers, shape table, stroke font (src/chips/video/cathode/rom.ts). */
  [VideoChipId.Cathode]: [0x8800, 0x9000],
  /** Copper's program: registers, bar profile, sine, kind table, line waits, colour masks (copper/program.ts). */
  [VideoChipId.Copper]: [0x9000, 0x9500],
  /** Horizon's mesh table: 6 templates × 23 facets (horizon/mesh.ts). */
  [VideoChipId.Horizon]: [0xb000, 0xb4e0],
  /** Silt's tints, dither patterns and row drivers (silt/table.ts). */
  [VideoChipId.Silt]: [0xb800, 0xba00],
};

export { VIDEO_BANKS, VIDEO_BANK_BYTES };

/** True if this chip's VIDEO_MEMORY row is tables in a video bank (Nebula's palettes aren't). */
export const hasVideoTables = (id: number): boolean => {
  const r = VIDEO_MEMORY[id];
  return !!r && r[0] >= R.video.start && r[1] <= R.video.end;
};

/** The home bank of a chip with tables, or −1. */
export const videoHomeBank = (id: number): -1 | 0 | 1 => (hasVideoTables(id) ? videoBankOf(VIDEO_MEMORY[id]![0]) : -1);

/** Chip `id`'s table range when it sits in `bank` (the same offset as at home), or null for a chip with no tables. */
export function videoMemoryIn(id: number, bank: 0 | 1): readonly [number, number] | null {
  if (!hasVideoTables(id)) return null;
  const [s, e] = VIDEO_MEMORY[id]!;
  const at = videoAddrIn(s, bank);
  return [at, at + (e - s)];
}

/**
 * A video chip whose colour RAM mirrors a sound chip's table (incomplete address decoding: the colour words see the
 * patch bytes). The video chip reads these rows itself: the sound chip does nothing different, so no SocketOp.
 * `offset`/`bytes`: the mirrored range inside the sound chip's patch half. Damage there (bytes differing from that
 * chip's factory table) lands on the video chip's colours.
 */
export interface PaletteMirror {
  sound: number;
  video: number;
  offset: number;
  bytes: number;
  /** A byte that marks the table as installed (offset in the patch half, value): no table, no mirror. */
  magic: readonly [number, number];
}

export const PALETTE_MIRRORS: readonly PaletteMirror[] = [
  /** Halcyon's patches (3 kits × 10 roles × 64 bytes at +$080) over Prism's 64 colour words. */
  { sound: SoundChipId.Halcyon, video: VideoChipId.Prism, offset: 0x080, bytes: 3 * 10 * 64, magic: [0x000, 0x48] },
];

export interface CrossBusLink {
  start: number;
  end: number;
  amount: number;
  kind: CrossBusKind;
}

/** The link a sound chip has with this video chip, or null. The most specific row wins: a named video chip over ANY. */
export function crossBusFor(sound: number, video: number): CrossBusLink | null {
  let row: CrossBusRow | null = null;
  for (const r of CROSS_BUS) {
    if (r.sound !== sound && r.sound !== ANY) continue;
    if (r.video === video) {
      row = r;
      break;
    }
    if (r.video === ANY && !row) row = r;
  }
  if (!row) return null;
  const range = row.range ?? VIDEO_MEMORY[video] ?? ([R.video.start, R.video.end] as const);
  return { start: range[0], end: range[1], amount: row.amount, kind: row.kind };
}
