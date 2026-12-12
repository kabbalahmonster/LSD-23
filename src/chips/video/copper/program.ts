/**
 * Copper's program in Working Memory (17 §Copper: "The list of writes, a Copper List, is a table in
 * Working Memory"; 13 memory map: $7000–$BFFF video tables, damage reaches it from Slip; rule 8).
 *
 * The renderer runs this program on every line of every frame to build the per-line write list (the
 * Copper List proper, ≤ 23 writes a line, list.ts). The list itself is rebuilt in the renderer's own
 * memory, never in Working Memory: the renderer must not write memory that sound chips can read
 * (Mnemosyne and Dust can read video memory: rule 5, the Visible World never feeds back). So the bytes
 * Corruption can reach are the program's, and damage makes the list *run differently* (17 Corruption):
 * a damaged bar profile splits bars, a damaged sine table tears the plasma and the wobble, a damaged
 * line-wait entry makes a line run another line's background (bars roll and split), a damaged colour
 * register mask paints a line the wrong colour. Healing restores it from the Clean Image like any table.
 *
 * Layout (video region, owned by Video; $9000–$94FF, 1,280 bytes):
 *   +$000  2    magic 'C' 'U'
 *   +$002  1    version (1)
 *   +$004  12   bar and plasma registers (BARS below), one byte each
 *   +$010  16   bar profile: brightness across one bar's thickness, top to bottom
 *   +$020  64   sine table, one period, signed bytes (plasma and line wobble)
 *   +$060  8    write priority per Kind (who keeps their writes on a crowded line)
 *   +$068  8    bar colour register per Kind: a colour index 0..31 of the live palette (palette.ts)
 *   +$070  16   plasma ramp: 16 colour indices of the live palette
 *   +$080  1    wire mask: XOR a line's lit writes take while Tin Whisker's wire is high there (Cross-Bus, wire.ts)
 *   +$100  512  line wait: signed line slip per line slot (line & 511); 0 = run your own line
 *   +$300  512  line colour mask: XOR applied to that line's lit background writes; 0 = clean
 * Every byte value decodes to something valid, so the decoder is safe for all 256 values.
 */
import { PAL } from '../palette';
import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 0; 28 video banks): where the program sits when Copper is seated alone. */
export const COPPER_BASE = 0x9000;
export const COPPER_BYTES = 0x500;

export const CP = {
  magic: 0x000,
  version: 0x002,
  bars: 0x004,
  profile: 0x010,
  sine: 0x020,
  prio: 0x060,
  barColour: 0x068,
  plasmaRamp: 0x070,
  wireMask: 0x080,
  wait: 0x100,
  mask: 0x300,
} as const;
export const CP_PROFILE = 16;
export const CP_SINE = 64;
export const CP_LINE_SLOTS = 512;

/** The bar and plasma registers (offsets from CP.bars). */
export const BARS = {
  spacing: 0,
  perGroup: 1,
  kickJump: 2,
  noise: 3,
  bulge: 4,
  roll: 5,
  wobble: 6,
  plasmaSegs: 7,
  plasmaX: 8,
  plasmaLine: 9,
  plasmaBeat: 10,
  brightness: 11,
} as const;

/** Decoded program (what the list builder runs). */
export interface CopperProgram {
  /** Bar spacing multiplier (pitch → spacing), 0.4..2.4. */
  spacing: number;
  /** Bars either side of a group's centre bar, 1..4. */
  perGroup: number;
  /** Kick jump, lines. */
  kickJump: number;
  /** Harshness → bar noise amount 0..1. */
  noise: number;
  /** Mass bulge strength 0..1. */
  bulge: number;
  /** Crunch roll speed, lines per second at full Crunch. */
  roll: number;
  /** Line wobble amplitude, px. */
  wobble: number;
  /** Plasma segments per line, 2..16 (each costs a write). */
  plasmaSegs: number;
  /** Plasma frequencies: across a line (per su), down the lines (per su), and per beat. */
  plasmaX: number;
  plasmaLine: number;
  plasmaBeat: number;
  /** Bar brightness 0..1. */
  brightness: number;
  /** 16 floats 0..1. */
  profile: Float32Array;
  /** 64 floats −1..1. */
  sine: Float32Array;
  /** 8 floats 0.3..1 (Void and touches are fixed above these, so damage can't hide a Void's black). */
  prio: Float32Array;
  /** 8 palette colour indices 0..31. */
  barColour: Uint8Array;
  /** 16 palette colour indices 0..31. */
  plasmaRamp: Uint8Array;
  /** Tin Whisker + Copper: the colour mask (same bit layout as `mask`) a line takes while the wire is high. */
  wireMask: number;
  /** 512 signed line slips. */
  wait: Int8Array;
  /** 512 colour masks. */
  mask: Uint8Array;
  /** True if it came from Working Memory. */
  fromMemory: boolean;
  /** Bytes differing from the clean program (diagnostic). */
  damage: number;
}

/** Default register bytes (decoded values in the comments). */
const DEFAULT_BARS = [
  /* spacing    */ 102, // 1.0
  /* perGroup   */ 2, // 3 either side
  /* kickJump   */ 112, // 7 lines
  /* noise      */ 190, // 0.75
  /* bulge      */ 150, // 0.59
  /* roll       */ 96, // 36 lines/s
  /* wobble     */ 80, // 5 px
  /* plasmaSegs */ 6, // 8 segments
  /* plasmaX    */ 48, // 3 per su
  /* plasmaLine */ 40, // 2.5 per su
  /* plasmaBeat */ 64, // a quarter period per beat
  /* brightness */ 205, // 0.75
];

/** The classic Copper bar: dark edges, a bright core, a soft fall-off on the lower edge. */
const DEFAULT_PROFILE = [30, 70, 120, 170, 215, 245, 255, 250, 235, 205, 165, 120, 80, 45, 20, 6];

/** Write priority per Kind: Pulse, Spark, Mass, Stream, Pulsar, String, Void (unused), Visitor. */
const DEFAULT_PRIO = [150, 110, 190, 170, 230, 175, 255, 220];

/**
 * The wire's colour flip: the top bit of blue (the mask's low two bits are blue's top two). Blue carries the least of
 * a colour's luminance, so a line the wire crosses changes hue far more than brightness, which keeps a wire that
 * changes every frame from reading as a strobe. Damage here picks other bits, and Safe Light still follows.
 */
export const CLEAN_WIRE_MASK = 0x02;

/** Build the clean program bytes (1,280). */
export function cleanCopperProgram(): Uint8Array {
  const b = new Uint8Array(COPPER_BYTES);
  b[CP.magic] = 0x43; // 'C'
  b[CP.magic + 1] = 0x55; // 'U'
  b[CP.version] = 1;
  for (let i = 0; i < DEFAULT_BARS.length; i++) b[CP.bars + i] = DEFAULT_BARS[i];
  for (let i = 0; i < CP_PROFILE; i++) b[CP.profile + i] = DEFAULT_PROFILE[i];
  for (let i = 0; i < CP_SINE; i++) b[CP.sine + i] = Math.round(Math.sin((i / CP_SINE) * Math.PI * 2) * 127) & 0xff;
  for (let k = 0; k < 8; k++) b[CP.prio + k] = DEFAULT_PRIO[k];
  for (let k = 0; k < 8; k++) b[CP.barColour + k] = PAL.kinds + k;
  for (let i = 0; i < 16; i++) b[CP.plasmaRamp + i] = PAL.ramp + i;
  b[CP.wireMask] = CLEAN_WIRE_MASK;
  // Line wait and colour mask: all zero (every line runs its own list, in its own colours).
  return b;
}

const CLEAN = cleanCopperProgram();

/** Table installer (src/chips/video/tables.ts): copies the clean program to `at` (its home, $9000) and claims that bank. */
export function installCopperProgram(rom: Uint8Array, at: number = COPPER_BASE): void {
  rom.set(CLEAN, at);
  claimVideoBank(rom, VideoChipId.Copper, at);
}

export function newCopperProgram(): CopperProgram {
  const p: CopperProgram = {
    spacing: 1,
    perGroup: 3,
    kickJump: 7,
    noise: 0.75,
    bulge: 0.6,
    roll: 36,
    wobble: 5,
    plasmaSegs: 8,
    plasmaX: 3,
    plasmaLine: 2.5,
    plasmaBeat: 0.25,
    brightness: 0.6,
    profile: new Float32Array(CP_PROFILE),
    sine: new Float32Array(CP_SINE),
    prio: new Float32Array(8),
    barColour: new Uint8Array(8),
    plasmaRamp: new Uint8Array(16),
    wireMask: CLEAN_WIRE_MASK,
    wait: new Int8Array(CP_LINE_SLOTS),
    mask: new Uint8Array(CP_LINE_SLOTS),
    fromMemory: false,
    damage: 0,
  };
  decode(CLEAN, 0, p);
  return p;
}

/** True if the program region holds anything (nothing installed = all zero; damage never blanks it). */
function installed(mem: Uint8Array, at: number): boolean {
  for (let i = at; i < at + 0x100; i += 3) if (mem[i] !== 0) return true;
  return false;
}

/**
 * Decode the live program from Working Memory into `p` (the built-in clean program before memory
 * exists or while the region is blank). Safe for any bytes. Allocation-free.
 */
export function readCopperProgram(mem: Uint8Array | null, p: CopperProgram): void {
  const at = videoTableAt(mem, VideoChipId.Copper, COPPER_BASE);
  if (mem && at >= 0 && mem.length >= at + COPPER_BYTES && installed(mem, at)) {
    decode(mem, at, p);
    p.fromMemory = true;
    let d = 0;
    for (let i = 0; i < COPPER_BYTES; i++) if (mem[at + i] !== CLEAN[i]) d++;
    p.damage = d;
  } else {
    decode(CLEAN, 0, p);
    p.fromMemory = false;
    p.damage = 0;
  }
}

function decode(m: Uint8Array, o: number, p: CopperProgram): void {
  const r = (k: number) => m[o + CP.bars + k];
  p.spacing = 0.4 + (r(BARS.spacing) / 255) * 2.0;
  p.perGroup = 1 + (r(BARS.perGroup) % 4);
  p.kickJump = r(BARS.kickJump) / 16;
  p.noise = r(BARS.noise) / 255;
  p.bulge = r(BARS.bulge) / 255;
  p.roll = (r(BARS.roll) / 255) * 96;
  p.wobble = (r(BARS.wobble) / 255) * 16;
  p.plasmaSegs = 2 + (r(BARS.plasmaSegs) % 15);
  p.plasmaX = r(BARS.plasmaX) / 16;
  p.plasmaLine = r(BARS.plasmaLine) / 16;
  p.plasmaBeat = r(BARS.plasmaBeat) / 256;
  p.brightness = 0.15 + (r(BARS.brightness) / 255) * 0.75;
  for (let i = 0; i < CP_PROFILE; i++) p.profile[i] = m[o + CP.profile + i] / 255;
  for (let i = 0; i < CP_SINE; i++) {
    const b = m[o + CP.sine + i];
    p.sine[i] = (b > 127 ? b - 256 : b) / 127;
  }
  for (let k = 0; k < 8; k++) p.prio[k] = 0.3 + (m[o + CP.prio + k] / 255) * 0.7;
  for (let k = 0; k < 8; k++) p.barColour[k] = m[o + CP.barColour + k] & 31;
  for (let i = 0; i < 16; i++) p.plasmaRamp[i] = m[o + CP.plasmaRamp + i] & 31;
  p.wireMask = m[o + CP.wireMask];
  for (let i = 0; i < CP_LINE_SLOTS; i++) {
    const b = m[o + CP.wait + i];
    p.wait[i] = b > 127 ? b - 256 : b;
    p.mask[i] = m[o + CP.mask + i];
  }
}

/** Sine from the program's table, phase in periods (any real number). */
export function progSine(p: CopperProgram, phase: number): number {
  const u = phase - Math.floor(phase);
  const f = u * CP_SINE;
  const i = Math.floor(f);
  const a = p.sine[i & (CP_SINE - 1)];
  const b = p.sine[(i + 1) & (CP_SINE - 1)];
  return a + (b - a) * (f - i);
}

/** The bar profile at t (0..1 across the bar; 0 outside). */
export function progProfile(p: CopperProgram, t: number): number {
  if (!(t >= 0 && t < 1)) return 0;
  return p.profile[Math.min(CP_PROFILE - 1, Math.floor(t * CP_PROFILE))];
}
