/**
 * Dust's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8): Corruption can reach all of it, and
 * every one of the 256 values of every byte decodes to something legal.
 *
 *  +$000  header (32 bytes)            chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)
 *  +$030  source table (16 × 5)        what a grain can read: seed wave, audio history, DAC pages, any memory
 *  +$080  timbre table (16 × 4)        what TIMBRE n selects: source, window, density and length multipliers
 *  +$100  window tables (4 × 64)       smooth, tapered, percussive, hard-edged
 *  +$200  seed waves (4 × 256)         sine, glass, rasp, gravel: the chip's own single cycles, as 8-bit values
 *  +$600  patches (3 kits × 10 roles × 32 bytes)
 *
 * A source's address is two bytes that may hold anything: the reader masks every address to the 64 KB map,
 * so no value can read out of bounds, and nothing a grain reads is ever written back.
 */
import { decEnum, decExp, decRange, decUnit, encExp, encRange, encUnit } from '../../../memory/decode';

export const D_HEADER = 0x000;
export const D_ROLEMAP = 0x020;
export const D_SOURCES = 0x030;
export const D_SOURCE_BYTES = 5;
export const D_SOURCE_COUNT = 16;
export const D_TIMBRE = 0x080;
export const D_TIMBRES = 16;
export const D_TIMBRE_BYTES = 4;
export const D_WINDOWS = 0x100;
export const D_WINDOW_BYTES = 64;
export const D_WINDOW_COUNT = 4;
export const D_WAVES = 0x200;
export const D_WAVE_BYTES = 256;
export const D_PATCHES = 0x600;
export const D_PATCH_BYTES = 32;
export const D_KITS = 3;

/** Header fields (offsets from the half's base). */
export const DHH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3 (added to the socket's setKit selection)
  oneShotHold: 3, // ticks before a one-shot holding program is auto-released
  echoLevel: 4, // unit: each older replayed grain is this much fainter
  echoGap: 5, // 1 + (b & 15) ticks between replayed grains
  density: 6, // exp 0.25..4: multiplies every cloud's grains per second
  length: 7, // exp 0.25..4: multiplies every grain's length
  scatter: 8, // range 0..2: multiplies pitch and pan scatter
  reads: 9, // enum 16: the source the Memory control leans on
  memory: 10, // unit: share of grains (never a kick's) that read that source instead
  freezeAt: 11, // unit: Viscosity at or above this holds every grain source in place
  trim: 12, // range 0..2 master trim
  bitsClean: 13, // range 4..16 output bits at Crunch 0
  bitsCrushed: 14, // range 4..16 output bits at Crunch 1
  dcHz: 15, // exp 5..200: output high-pass
  stressLevel: 17, // unit: level of stress voices
  mergeGens: 18, // 0..3 (b & 3): spare generators a fused cloud borrows
  swapDepth: 19, // unit: coupling depth above which a collision swaps grain sources
  blipLevel: 20, // unit: UI blip level
  duckDepth: 21, // unit: how far clouds drop out of a kick's way
  duckMs: 22, // exp 10..300 ms: how long they stay out of it
  histFresh: 23, // unit: share of history grains that read the voice's seed wave, so a cloud can't starve on itself
} as const;

/** Patch fields (offsets inside a 32-byte patch). */
export const DPF = {
  src: 0, // enum 16: the voice's source
  src2: 1, // enum 16: the other source (NOISE, srcMix and same-source collisions reach for it)
  srcMix: 2, // unit: share of grains reading src2 whatever the program says
  fallback: 3, // enum 4: the seed wave a grain reads when its source has nothing in it
  lenMs: 4, // exp 5..100
  lenSpeed: 5, // unit: how much speed (harshness) shortens grains
  winLo: 6, // enum 4
  winHi: 7, // enum 4
  winAt: 8, // unit: harshness at which winHi takes over
  density: 9, // 0 = strike only (a Spark is one grain); otherwise exp 1..400 grains per second
  densSpeed: 10, // unit: speed raises density, up to ×4
  densHeat: 11, // unit: Heat raises density, up to ×3
  overlap: 12, // 1 + (b & 7): most grains a cloud lets overlap, whatever its generators (density control)
  scatter: 13, // range 0..1200 cents of pitch scatter
  octScatter: 14, // unit: share of grains an octave up or down (stays in key)
  panSpread: 15, // unit
  sync: 16, // unit: 1 = every grain starts on the voice's phase (coherent, pitched); 0 = anywhere
  scan: 17, // unit: how fast the read head wanders the source
  jitter: 18, // unit: how far a grain starts from the read head
  trim: 19, // range 0..2
  octave: 20, // enum 5 − 2
  track: 21, // unit: how much the requested pitch is tracked (0 → fixed)
  fixedHz: 22, // exp 20..4000
  sweep: 23, // signed: extra pitch sweep, n/32 semitones per tick
  sweepTicks: 24, // 0..63 (b & 63)
  strikeDecay: 25, // exp 0.03..8 s: held voices fall from the strike back to the sustain level
  thinClick: 26, // unit: how far a one-generator voice falls apart into separate clicks
  crunchClick: 27, // unit: how far Crunch shortens grains into clicks
  burst: 28, // 0..7 (b & 7): extra grains fired right after a strike
  burstMs: 29, // range 1..30 ms between them
  hpHz: 30, // exp 20..3000: high-pass on each grain, so clouds leave the low end to the kick and bass
  histOct: 31, // enum 3 − 1: octave a history grain plays at (history is never transposed by the note: it stays in key)
} as const;

export const SrcKind = { Seed: 0, History: 1, Dac: 2, Memory: 3 } as const;

/** The grain sources. Names are the Chip panel's. */
export const SOURCE_NAMES = ['Sine', 'Glass', 'Rasp', 'Gravel', 'History', 'DAC', 'Programs', 'Style', 'Laws', 'Patches', 'Palette', 'Glyphs', 'Video', 'DAC 2', 'Scratch', 'Header'] as const;
export const Src = { Sine: 0, Glass: 1, Rasp: 2, Gravel: 3, History: 4, Dac: 5, Programs: 6, Style: 7, Laws: 8, Patches: 9, Palette: 10, Glyphs: 11, Video: 12, Dac2: 13, Scratch: 14, Header: 15 } as const;
/**
 * Source table: [kind, address high, address low, span, wander].
 * Seed: address low & 3 is the wave. DAC: address low % 23 is the first page. Memory: the 16-bit address.
 * Span 16 << (b & 7) bytes are one cycle of the note. Wander 256 << (b & 7) bytes is how far the read head roams.
 */
export const SOURCES_DEFAULT: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [SrcKind.Seed, 0, 0, 4, 0],
  [SrcKind.Seed, 0, 1, 4, 0],
  [SrcKind.Seed, 0, 2, 4, 0],
  [SrcKind.Seed, 0, 3, 4, 0],
  [SrcKind.History, 0, 0, 4, 0],
  [SrcKind.Dac, 0, 0, 4, 4],
  [SrcKind.Memory, 0x40, 0x00, 4, 4], // Tick Programs (the role slots, not the empty macro ones)
  [SrcKind.Memory, 0x01, 0x00, 4, 3], // the Style's rule table
  [SrcKind.Memory, 0x10, 0x00, 3, 1], // Law constants
  [SrcKind.Memory, 0x20, 0x00, 4, 3], // patches
  [SrcKind.Memory, 0x60, 0x00, 4, 3], // palettes
  [SrcKind.Memory, 0x70, 0x00, 4, 5], // the video chip's character tables
  [SrcKind.Memory, 0x90, 0x00, 4, 6], // the rest of video memory
  [SrcKind.Dac, 0, 12, 4, 3],
  [SrcKind.Memory, 0xd7, 0x00, 3, 4], // scratch: chip and Visitor state, live
  [SrcKind.Memory, 0x00, 0x00, 3, 0], // the system header
];

/** Timbre table: [source (≥ 16 = patch's own), window (≥ 4 = patch's own), density ×2^((b−128)/64), length ×2^((b−128)/64)]. */
export const TIMBRE_DEFAULT: ReadonlyArray<readonly [number, number, number, number]> = [
  [255, 255, 128, 128], // 0 own patch
  [Src.Gravel, 255, 128, 128], // 1 gravel: the snare's flip
  [255, 2, 128, 96], // 2 percussive and shorter
  [255, 3, 128, 128], // 3 hard edges
  [Src.Glass, 255, 128, 128], // 4 glass
  [Src.Rasp, 255, 128, 128], // 5 rasp
  [Src.Sine, 255, 128, 128], // 6 sine
  [255, 255, 192, 96], // 7 denser and shorter
  [255, 255, 64, 160], // 8 sparser and longer
  [Src.History, 255, 128, 128], // 9 history
  [Src.Programs, 255, 128, 128], // 10 the programs
  [Src.Patches, 255, 128, 128], // 11 the patches
  [Src.Scratch, 255, 128, 96], // 12 scratch
  [Src.Video, 255, 128, 128], // 13 video memory
  [Src.Dac, 255, 128, 128], // 14 DAC pages
  [Src.Gravel, 3, 192, 64], // 15 grit: short, hard, dense
];

// ───────────── decoders ─────────────
/** Multiplier byte: 128 = 1×; ¼× at 0, about 4× at 255. */
export const dMul = (b: number): number => Math.pow(2, ((b & 255) - 128) / 64);
export const dOctave = (b: number): number => decEnum(b, 5) - 2;
export const dSpan = (b: number): number => 16 << (b & 7);
export const dWander = (b: number): number => 256 << (b & 7);
export const dDensity = (b: number): number => ((b & 255) === 0 ? 0 : decExp(b, 1, 400));
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface DustPatch {
  src: number;
  src2: number;
  srcMix: number;
  fallback: number;
  lenMs: number;
  lenSpeed: number;
  winLo: number;
  winHi: number;
  winAt: number;
  /** Grains per second; 0 = only on a strike or TRIG. */
  density: number;
  densSpeed: number;
  densHeat: number;
  overlap: number;
  scatter: number;
  octScatter: number;
  panSpread: number;
  sync: number;
  scan: number;
  jitter: number;
  trim: number;
  octave: number;
  track: number;
  fixedHz: number;
  /** Semitones per tick (±4). */
  sweep: number;
  sweepTicks: number;
  strikeDecay: number;
  thinClick: number;
  crunchClick: number;
  burst: number;
  burstMs: number;
  hpHz: number;
  histOct: number;
}

/** Encode a patch into 32 bytes at `addr` of `rom`. */
export function encodeDustPatch(rom: Uint8Array, addr: number, p: DustPatch): void {
  rom[addr + DPF.src] = p.src & 15;
  rom[addr + DPF.src2] = p.src2 & 15;
  rom[addr + DPF.srcMix] = encUnit(p.srcMix);
  rom[addr + DPF.fallback] = p.fallback & 3;
  rom[addr + DPF.lenMs] = encExp(p.lenMs, 5, 100);
  rom[addr + DPF.lenSpeed] = encUnit(p.lenSpeed);
  rom[addr + DPF.winLo] = p.winLo & 3;
  rom[addr + DPF.winHi] = p.winHi & 3;
  rom[addr + DPF.winAt] = encUnit(p.winAt);
  rom[addr + DPF.density] = p.density > 0 ? Math.max(1, encExp(p.density, 1, 400)) : 0;
  rom[addr + DPF.densSpeed] = encUnit(p.densSpeed);
  rom[addr + DPF.densHeat] = encUnit(p.densHeat);
  rom[addr + DPF.overlap] = (p.overlap - 1) & 7;
  rom[addr + DPF.scatter] = encRange(p.scatter, 0, 1200);
  rom[addr + DPF.octScatter] = encUnit(p.octScatter);
  rom[addr + DPF.panSpread] = encUnit(p.panSpread);
  rom[addr + DPF.sync] = encUnit(p.sync);
  rom[addr + DPF.scan] = encUnit(p.scan);
  rom[addr + DPF.jitter] = encUnit(p.jitter);
  rom[addr + DPF.trim] = encRange(p.trim, 0, 2);
  rom[addr + DPF.octave] = Math.max(0, Math.min(4, p.octave + 2));
  rom[addr + DPF.track] = encUnit(p.track);
  rom[addr + DPF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + DPF.sweep] = Math.round(Math.max(-128, Math.min(127, p.sweep * 32))) & 255;
  rom[addr + DPF.sweepTicks] = p.sweepTicks & 63;
  rom[addr + DPF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + DPF.thinClick] = encUnit(p.thinClick);
  rom[addr + DPF.crunchClick] = encUnit(p.crunchClick);
  rom[addr + DPF.burst] = p.burst & 7;
  rom[addr + DPF.burstMs] = encRange(p.burstMs, 1, 30);
  rom[addr + DPF.hpHz] = encExp(p.hpHz, 20, 3000);
  rom[addr + DPF.histOct] = Math.max(0, Math.min(2, p.histOct + 1));
}
