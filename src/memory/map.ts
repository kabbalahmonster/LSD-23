/**
 * The Working Memory map (design/13-corruption.md, image 14-memory-map.svg). 64 KB.
 * Region owners lay out their own tables inside their region and document them in their module.
 *
 * OWNERSHIP: cross-module contract. Region bounds are fixed by the design.
 */

export const MEM_SIZE = 0x10000;

export interface Region {
  name: string;
  start: number;
  /** Exclusive end. */
  end: number;
  /** Healing restores this region from the Clean Image. */
  heals: boolean;
}

export const R = {
  /** System header: fault display values, the chip's tick divider. */
  header: { name: 'header', start: 0x0000, end: 0x0100, heals: true },
  /** Active Style's rule table (A at $0100, Threshold partner B at $0880). */
  style: { name: 'style', start: 0x0100, end: 0x1000, heals: true },
  /** Law constants; Governor grid, swing, scale and Tide tables. */
  laws: { name: 'laws', start: 0x1000, end: 0x2000, heals: true },
  /** Sound chip patches and parameters. With two chips each gets half ($2000 A, $3000 B). */
  patches: { name: 'patches', start: 0x2000, end: 0x4000, heals: true },
  /** Tick Programs: 32 slots × 256 bytes. */
  programs: { name: 'programs', start: 0x4000, end: 0x6000, heals: true },
  /** The Shared Zone: palettes. Differences from the Clean Image here offset timbre. */
  shared: { name: 'shared', start: 0x6000, end: 0x7000, heals: true },
  /** Video chip tables: character ROM, tiles, Copper List. */
  video: { name: 'video', start: 0x7000, end: 0xc000, heals: true },
  /** DAC memory: 23 pages × 256 bytes (live data — exempt from healing). */
  dac: { name: 'dac', start: 0xc000, end: 0xd700, heals: false },
  /** Scratch for chip and Visitor state (live — exempt from healing). */
  scratch: { name: 'scratch', start: 0xd700, end: 0x10000, heals: false },
} as const satisfies Record<string, Region>;

export const REGIONS: Region[] = Object.values(R);

// ── Header layout ($0000) ──
export const HDR = {
  /** Magic "L23" + format version. */
  magic: 0x0000, // 4 bytes
  /** Tick divider byte: chips divide/multiply their tick by decodeTickDivider(this). Clock Slip target. */
  tickDivider: 0x0010,
  /** Fault display values (two bytes, shown as FAULT 0xNN). */
  faultA: 0x0018,
  faultB: 0x0019,
  /** Number of sound chips installed (1 or 2) and units given to chip A. */
  chipCount: 0x0020,
  splitA: 0x0021,
  /** Video Corruption knobs. */
  videoGlitch: 0x0030,
  /** Current Corruption stage 0..5 (5 = Fake Crash). The tick machine treats ≥ 4 as Mutiny. Written by the Sim. */
  corruptionStage: 0x0011,
} as const;

// ── Style slots ──
export const STYLE_A = 0x0100;
export const STYLE_B = 0x0880;
export const STYLE_BYTES = 0x0780;

// ── Patch halves ──
export const PATCH_A = 0x2000;
export const PATCH_B = 0x3000;
export const PATCH_HALF = 0x1000;

// ── Tick Programs ──
export const PROGRAM_BASE = 0x4000;
export const PROGRAM_SLOT_BYTES = 256;
export const PROGRAM_SLOTS = 32;
/** One program per role per chip half: slots 0..9 chip A roles, 10..19 chip B roles, 20..31 macros. */
export const programSlotFor = (chipHalf: 0 | 1, role: number): number => chipHalf * 10 + role;
export const MACRO_SLOT_BASE = 20;
/** Address of a program slot. */
export const programAddr = (slot: number): number => PROGRAM_BASE + (slot & 31) * PROGRAM_SLOT_BYTES;

// ── Shared Zone (palettes) ──
/** 32 palettes × 32 colours × RGB (3 bytes) = 3 KB at $6000. Palette 0 = live palette for the active Dimension. */
export const PALETTE_BASE = 0x6000;
export const PALETTE_COLOURS = 32;
export const PALETTE_BYTES = PALETTE_COLOURS * 3;

// ── DAC ──
export const DAC_BASE = 0xc000;
export const DAC_PAGE = 256;
export const DAC_PAGES = 23;
export const dacPageAddr = (page: number): number => DAC_BASE + (((page % DAC_PAGES) + DAC_PAGES) % DAC_PAGES) * DAC_PAGE;

/**
 * Scratch layout (live, never healed).
 *  $D700–$D71F  Shared Zone delta summary: 32 signed bytes, written by the Sim ~4×/s = (Working − Clean)
 *               averaged over each palette's bytes, for chips to apply as a timbre offset (13 §One memory map).
 */
export const SCRATCH_SHARED_DELTA = 0xd700;
export const SCRATCH_SHARED_DELTA_BYTES = 32;

export function regionOf(addr: number): Region {
  const a = addr & 0xffff;
  for (const r of REGIONS) if (a >= r.start && a < r.end) return r;
  return R.scratch;
}
