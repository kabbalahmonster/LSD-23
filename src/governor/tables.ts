/**
 * Governor tables in Working Memory (rule 8; 13-corruption.md memory map).
 * Everything musical is a byte, read through the safe decoders below every time it is used,
 * so Corruption of $0100–$0FFF (Rot) and $1100–$1FFF (Governor Fault) really changes the music.
 * Every decoder is total: all 256 values of every byte decode to something legal.
 *
 * ─────────────────────────── Live music tables: $1100–$11CF (rest of $11D0–$1FFF reserved) ───────────────────────────
 *  $1100  grid          enum 6 → grid divisions per beat [4, 2, 3, 6, 8, 1] (4 = 1/16)
 *  $1101  swing         50 + (b % 21) → 50..70 %
 *  $1102  beatsPerBar   2 + (b % 6) → 2..7
 *  $1103  bpm           b < 200: 20 + b (20..219, 1 BPM steps, every Style exact); b ≥ 200: 220 + 2(b − 200) (220..330)
 *  $1104  key           b % 12 (pitch class, C = 0)
 *  $1105  scale         b % 9 → index into the scale table below
 *  $1106  tideBars      b % 33 → 0..32 bars per Tide step (0 = no chord changes)
 *  $1107  progLen       1 + (b % 8) → 1..8 chords
 *  $1108  prog[8]       chord byte: bits 0-3 root offset (% 12, semitones above key); bit 4 minor; bit 5 seventh;
 *                       bit 6 major seventh; bit 7 diminished
 *  $1110  pattern[4]    16-step anchor pattern, 2 bits per step (step s: byte s>>2, bits (s&3)*2): 0 rest, 1 K, 2 S, 3 X
 *  $1114  taboos[2]     Taboo bitmask, little-endian, 15 bits (see vocab.ts Taboo)
 *  $1116  maxVoices     1 + (b % 8) → n for maxVoices(n)
 *  $1118  density[10]   per role (Role order): 1 + (b & 15) events per beat, before the Leash multiplier
 *  $1130  scales[9×13]  per scale: [len, iv0..iv11]: len = 1 + (b % 12), interval = 1 + (b & 3) semitones.
 *                       The scale's period ("octave") is the sum of its intervals (12 when healthy).
 *  $11B0  leash[4×8]    curve points at Leash 0, 0.33, 0.66, 1.0, 8 bytes each, interpolated linearly:
 *                       +0 quantize q (unit) · +1 1/density multiplier (unit; 0 = off) · +2 pitch pull (unit)
 *                       · +3 ring alpha (unit) · +4 capture band (0..0.1 su) · +5 Taboo probability (unit)
 *                       · +6 Keeper strength (unit) · +7 reserved
 *
 * ─────────────────────────── Style rule table: STYLE_A $0100 / STYLE_B $0880 (68 bytes used of 0x780) ───────────────────────────
 *  +00 identity (b % 23)   +01 family (b % 5)   +02 bpm   +03 swing   +04 beatsPerBar   +05 grid   +06 key   +07 scale
 *  +08 tideBars   +09 progLen   +0A prog[8]   +12 pattern[4]   +16 taboos[2]   +18 maxVoices
 *  +19 density[10]  (0 low nibble = "23 default", else b & 15)
 *  +24 laws[13]   same encodings and order as $1000–$100C (memory/tables.ts L), so encodeLaws/readLaws apply
 *  +34 macros[5]  same encodings and order as $1010–$1014 (Leash, Crunch, Heat, Threshold, Strangeness)
 *  +3A epoch (b % 4)   +3B visitors[2] (9-bit mask)   +3C (cont.)   +3D maxCorruption (b % 6)
 *  +3E healDiv: healing multiplier = 1 / (1 + (b & 15))   +3F soundA (b % 14)   +40 soundB (b % 16: 0..6 row one,
 *  7 none, 8..14 row two (id + 1), 15 none)   +41 video (b % 14)   +42 splitA 1 + (b % 22)   +43 kit (b % 3)
 *  (The second row, 28: soundB keeps 7 as "none" so every first-row byte decodes as it always has.)
 * Fields with the same meaning as the live table use the same byte encoding.
 */
import { decRange, decUnit, encRange, encUnit } from '../memory/decode';
import { L, LAWS_BASE, encodeLaws, encodeMacros, readLaws, readMacros, newLaws, newMacros, type LawsView, type MacrosView } from '../memory/tables';
import { STYLE_A, STYLE_B } from '../memory/map';
import type { RomInstaller } from '../memory/working-memory';
import { ROLE_NAMES, ROLE_COUNT, CHIP_ID_COUNT } from '../core/types';
import { SCALE_INTERVALS, SCALE_NAMES, SCALE_COUNT, scaleIndex, tabooMask, Visitor, ALL_VISITORS_MASK } from './vocab';
import type { StyleDef } from '../data/styles/types';

// ─────────────────────────── Addresses ───────────────────────────
export const GOV_BASE = 0x1100;
export const G = {
  grid: 0x1100,
  swing: 0x1101,
  beatsPerBar: 0x1102,
  bpm: 0x1103,
  key: 0x1104,
  scale: 0x1105,
  tideBars: 0x1106,
  progLen: 0x1107,
  prog: 0x1108,
  pattern: 0x1110,
  taboos: 0x1114,
  maxVoices: 0x1116,
  density: 0x1118,
  scales: 0x1130,
  leash: 0x11b0,
} as const;
export const GOV_END = 0x11d0;
export const PROG_MAX = 8;
export const SCALE_SLOT = 13;
export const LEASH_POINT = 8;
export const LEASH_POINTS = [0, 0.33, 0.66, 1] as const;
export const LP = { q: 0, densInv: 1, pull: 2, ring: 3, band: 4, tabooP: 5, keeper: 6 } as const;

export const SR = {
  id: 0x00,
  family: 0x01,
  bpm: 0x02,
  swing: 0x03,
  beatsPerBar: 0x04,
  grid: 0x05,
  key: 0x06,
  scale: 0x07,
  tideBars: 0x08,
  progLen: 0x09,
  prog: 0x0a,
  pattern: 0x12,
  taboos: 0x16,
  maxVoices: 0x18,
  density: 0x19,
  laws: 0x24,
  macros: 0x34,
  epoch: 0x3a,
  visitors: 0x3b,
  maxCorruption: 0x3d,
  healDiv: 0x3e,
  soundA: 0x3f,
  soundB: 0x40,
  video: 0x41,
  splitA: 0x42,
  kit: 0x43,
} as const;
export const STYLE_RECORD_BYTES = 0x44;

// ─────────────────────────── Byte decoders (total over 0..255) ───────────────────────────
const GRID_VALUES = [4, 2, 3, 6, 8, 1] as const;
export const decGrid = (b: number): number => GRID_VALUES[(b & 255) % 6];
export const encGrid = (g: number): number => Math.max(0, GRID_VALUES.indexOf(g as 4));
export const decSwing = (b: number): number => 50 + ((b & 255) % 21);
export const encSwing = (s: number): number => clampInt(Math.round(s) - 50, 0, 20);
export const decBeatsPerBar = (b: number): number => 2 + ((b & 255) % 6);
export const encBeatsPerBar = (n: number): number => clampInt(Math.round(n) - 2, 0, 5);
/** Speed of light (owner, Session 7): 20 to 330 BPM. One-BPM steps up to 219, where every Style lives; two-BPM steps above. */
export const BPM_MIN = 20;
export const BPM_MAX = 330;
export const decBpm = (b: number): number => {
  const v = b & 255;
  return v < 200 ? 20 + v : 220 + (v - 200) * 2;
};
export const encBpm = (bpm: number): number => {
  const r = Math.round(bpm);
  return r <= 219 ? clampInt(r - 20, 0, 199) : clampInt(200 + Math.round((r - 220) / 2), 200, 255);
};
export const decKey = (b: number): number => (b & 255) % 12;
export const decScale = (b: number): number => (b & 255) % SCALE_COUNT;
export const decTideBars = (b: number): number => (b & 255) % 33;
export const encTideBars = (n: number): number => clampInt(Math.round(n), 0, 32);
export const decProgLen = (b: number): number => 1 + ((b & 255) % PROG_MAX);
export const decMaxVoices = (b: number): number => 1 + ((b & 255) % 8);
export const encMaxVoices = (n: number): number => clampInt(Math.round(n) - 1, 0, 7);
export const decDensity = (b: number): number => 1 + (b & 15);
export const encDensity = (n: number): number => clampInt(Math.round(n) - 1, 0, 15);
export const decScaleLen = (b: number): number => 1 + ((b & 255) % 12);
export const decInterval = (b: number): number => 1 + (b & 3);
export const decTaboos = (lo: number, hi: number): number => ((lo & 255) | ((hi & 255) << 8)) & 0x7fff;
export const decBand = (b: number): number => decRange(b, 0, 0.1);
export const decEpoch = (b: number): number => (b & 255) % 4;
export const decFamily = (b: number): number => (b & 255) % 5;
export const decStyleId = (b: number): number => (b & 255) % 23;
export const decMaxCorruption = (b: number): number => (b & 255) % 6;
export const decHealMul = (b: number): number => 1 / (1 + (b & 15));
export const encHealMul = (m: number): number => clampInt(Math.round(1 / Math.max(1 / 16, Math.min(1, m))) - 1, 0, 15);
export const decSoundChip = (b: number): number => (b & 255) % CHIP_ID_COUNT;
/** Sound B: 7 (and 15) is "none", so a first-row byte reads as it always has; 8..14 are the second row, id + 1. */
export const decSoundChipB = (b: number): number => {
  const v = (b & 255) % 16;
  return v === 7 || v === 15 ? -1 : v > 7 ? v - 1 : v;
};
export const encSoundChipB = (id: number): number => (id < 0 || id >= CHIP_ID_COUNT ? 7 : id >= 7 ? id + 1 : id);
export const decVideoChip = (b: number): number => (b & 255) % CHIP_ID_COUNT;
export const decSplit = (b: number): number => 1 + ((b & 255) % 22);
export const decKit = (b: number): number => (b & 255) % 3;
export const decVisitors = (lo: number, hi: number): number => ((lo & 255) | ((hi & 255) << 8)) & ALL_VISITORS_MASK;

/** Default density limits per role (23 §Density limits): kick snare hat tom clang bass lead pad pluck bell. */
export const DEFAULT_DENSITY = [2, 2, 4, 2, 2, 2, 4, 1, 4, 3] as const;

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v | 0;
}

// ─────────────────────────── Chords and progressions ───────────────────────────
export const CHORD_MINOR = 16;
export const CHORD_SEVENTH = 32;
export const CHORD_MAJ7 = 64;
export const CHORD_DIM = 128;
export const chordRoot = (b: number): number => (b & 15) % 12;

const NUMERALS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];
const MAJOR_DEGREES = [0, 2, 4, 5, 7, 9, 11];
const MINOR_DEGREES = [0, 2, 3, 5, 7, 8, 10];

/**
 * Compile a progression of Roman numerals into chord bytes (23 §Tides):
 * if the first numeral is lowercase, all are measured from the natural minor, otherwise from the major.
 * `b` lowers (and `#` raises) a semitone. Case picks the triad. `7` adds a minor 7th; `maj7` (or `M7`) a major 7th;
 * `o`/`°` makes it diminished.
 */
export function compileProgression(src: string): number[] {
  const tokens = src.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [0];
  const parsed = tokens.map((t) => {
    const m = /^([b#]?)([ivIV]+)(o|°)?(maj7|M7|7)?$/.exec(t);
    if (!m) throw new Error(`bad numeral "${t}"`);
    const deg = NUMERALS.indexOf(m[2].toLowerCase());
    if (deg < 0) throw new Error(`bad numeral "${t}"`);
    return { acc: m[1], deg, lower: m[2] === m[2].toLowerCase(), dim: !!m[3], sev: m[4] };
  });
  const degrees = parsed[0].lower ? MINOR_DEGREES : MAJOR_DEGREES;
  return parsed.slice(0, PROG_MAX).map((p) => {
    let root = degrees[p.deg] + (p.acc === 'b' ? -1 : p.acc === '#' ? 1 : 0);
    root = ((root % 12) + 12) % 12;
    let b = root;
    if (p.lower) b |= CHORD_MINOR;
    if (p.dim) b |= CHORD_DIM | CHORD_MINOR;
    if (p.sev) b |= CHORD_SEVENTH;
    if (p.sev === 'maj7' || p.sev === 'M7') b |= CHORD_MAJ7;
    return b;
  });
}

/** Chord tones (semitones above the chord root, ascending) for a chord byte. Writes into `out`, returns count. */
export function chordIntervals(b: number, out: Int8Array | number[]): number {
  const minor = (b & CHORD_MINOR) !== 0;
  const dim = (b & CHORD_DIM) !== 0;
  out[0] = 0;
  out[1] = minor || dim ? 3 : 4;
  out[2] = dim ? 6 : 7;
  if ((b & CHORD_SEVENTH) !== 0) {
    out[3] = (b & CHORD_MAJ7) !== 0 ? 11 : dim ? 9 : 10;
    return 4;
  }
  return 3;
}

// ─────────────────────────── Anchor pattern ───────────────────────────
const STEP_CHARS: Record<string, number> = { '.': 0, K: 1, S: 2, X: 3 };
export function encodePattern(p: string): [number, number, number, number] {
  if (p.length !== 16) throw new Error(`pattern must be 16 steps: "${p}"`);
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let s = 0; s < 16; s++) {
    const v = STEP_CHARS[p[s]];
    if (v === undefined) throw new Error(`bad step "${p[s]}"`);
    out[s >> 2] |= v << ((s & 3) * 2);
  }
  return out;
}
/** Step value 0..3 from four pattern bytes at `addr`. */
export function readStep(mem: Uint8Array, addr: number, step: number): 0 | 1 | 2 | 3 {
  const s = step & 15;
  return ((mem[addr + (s >> 2)] >> ((s & 3) * 2)) & 3) as 0 | 1 | 2 | 3;
}
export function patternToString(mem: Uint8Array, addr: number): string {
  let s = '';
  for (let i = 0; i < 16; i++) s += '.KSX'[readStep(mem, addr, i)];
  return s;
}
export function patternHasSteps(mem: Uint8Array, addr: number): boolean {
  return (mem[addr] | mem[addr + 1] | mem[addr + 2] | mem[addr + 3]) !== 0;
}

// ─────────────────────────── Music settings (the pulse + harmony block) ───────────────────────────
/** Decoded pulse and harmony values: what the live table at $1100 holds and what Styles provide. */
export interface MusicSettings {
  grid: number;
  swing: number;
  beatsPerBar: number;
  bpm: number;
  key: number;
  scale: number;
  tideBars: number;
  /** Chord bytes (1..8). */
  prog: number[];
  /** Four pattern bytes. */
  pattern: number[];
  taboos: number;
  maxVoices: number;
  /** Per-role density limits (10). */
  density: number[];
}

export function styleMusic(s: StyleDef): MusicSettings {
  const density = DEFAULT_DENSITY.slice() as number[];
  if (s.density) for (const [k, v] of Object.entries(s.density)) density[(ROLE_NAMES as readonly string[]).indexOf(k)] = v;
  return {
    grid: s.gridPerBeat,
    swing: s.swing,
    beatsPerBar: s.beatsPerBar,
    bpm: s.bpm,
    key: s.key,
    scale: scaleIndex(s.scale),
    tideBars: s.tideBars,
    prog: compileProgression(s.progression),
    pattern: encodePattern(s.anchorPattern),
    taboos: tabooMask(s.taboos),
    maxVoices: s.maxVoices,
    density,
  };
}

type Write = (addr: number, byte: number) => void;

/** Encode a (partial) music block into the live table at $1100. */
export function encodeMusic(m: Partial<MusicSettings>, write: Write): void {
  if (m.grid !== undefined) write(G.grid, encGrid(m.grid));
  if (m.swing !== undefined) write(G.swing, encSwing(m.swing));
  if (m.beatsPerBar !== undefined) write(G.beatsPerBar, encBeatsPerBar(m.beatsPerBar));
  if (m.bpm !== undefined) write(G.bpm, encBpm(m.bpm));
  if (m.key !== undefined) write(G.key, ((Math.round(m.key) % 12) + 12) % 12);
  if (m.scale !== undefined) write(G.scale, clampInt(Math.round(m.scale), 0, SCALE_COUNT - 1));
  if (m.tideBars !== undefined) write(G.tideBars, encTideBars(m.tideBars));
  if (m.prog !== undefined) {
    const n = Math.max(1, Math.min(PROG_MAX, m.prog.length));
    write(G.progLen, n - 1);
    for (let i = 0; i < PROG_MAX; i++) write(G.prog + i, i < n ? m.prog[i] & 255 : 0);
  }
  if (m.pattern !== undefined) for (let i = 0; i < 4; i++) write(G.pattern + i, m.pattern[i] & 255);
  if (m.taboos !== undefined) {
    write(G.taboos, m.taboos & 255);
    write(G.taboos + 1, (m.taboos >> 8) & 0x7f);
  }
  if (m.maxVoices !== undefined) write(G.maxVoices, encMaxVoices(m.maxVoices));
  if (m.density !== undefined) for (let r = 0; r < ROLE_COUNT; r++) write(G.density + r, encDensity(m.density[r] ?? DEFAULT_DENSITY[r]));
}

/** Decode the live table at $1100 (allocates; for UI, Dice and tests — hot paths read single bytes). */
export function readMusic(mem: Uint8Array): MusicSettings {
  const n = decProgLen(mem[G.progLen]);
  const prog: number[] = [];
  for (let i = 0; i < n; i++) prog.push(mem[G.prog + i]);
  const density: number[] = [];
  for (let r = 0; r < ROLE_COUNT; r++) density.push(decDensity(mem[G.density + r]));
  return {
    grid: decGrid(mem[G.grid]),
    swing: decSwing(mem[G.swing]),
    beatsPerBar: decBeatsPerBar(mem[G.beatsPerBar]),
    bpm: decBpm(mem[G.bpm]),
    key: decKey(mem[G.key]),
    scale: decScale(mem[G.scale]),
    tideBars: decTideBars(mem[G.tideBars]),
    prog,
    pattern: [mem[G.pattern], mem[G.pattern + 1], mem[G.pattern + 2], mem[G.pattern + 3]],
    taboos: decTaboos(mem[G.taboos], mem[G.taboos + 1]),
    maxVoices: decMaxVoices(mem[G.maxVoices]),
    density,
  };
}

// ─────────────────────────── Scales ───────────────────────────
export const scaleAddr = (scale: number): number => G.scales + ((scale & 255) % SCALE_COUNT) * SCALE_SLOT;

export function encodeScales(write: Write): void {
  SCALE_NAMES.forEach((name, i) => {
    const iv = SCALE_INTERVALS[name];
    const a = G.scales + i * SCALE_SLOT;
    write(a, iv.length - 1);
    for (let k = 0; k < 12; k++) write(a + 1 + k, k < iv.length ? iv[k] - 1 : 0);
  });
}

// ─────────────────────────── Leash curves ───────────────────────────
interface LeashPointDef {
  q: number;
  densityMul: number; // Infinity = off
  pull: number;
  ring: number;
  band: number;
  tabooP: number;
  keeper: number;
}
/** 23 §Leash values and 22 §Parking. */
export const LEASH_DEFAULTS: readonly LeashPointDef[] = [
  { q: 1.0, densityMul: 1, pull: 1, ring: 0.4, band: 0.06, tabooP: 1, keeper: 1 },
  { q: 0.9, densityMul: 1.5, pull: 1, ring: 0.15, band: 0.03, tabooP: 1, keeper: 1 },
  { q: 0.4, densityMul: 3, pull: 0.6, ring: 0.05, band: 0.01, tabooP: 0.5, keeper: 0.5 },
  { q: 0, densityMul: Infinity, pull: 0, ring: 0, band: 0, tabooP: 0, keeper: 0 },
];

export function encodeLeashCurves(write: Write): void {
  LEASH_DEFAULTS.forEach((p, i) => {
    const a = G.leash + i * LEASH_POINT;
    write(a + LP.q, encUnit(p.q));
    write(a + LP.densInv, encUnit(Number.isFinite(p.densityMul) ? 1 / p.densityMul : 0));
    write(a + LP.pull, encUnit(p.pull));
    write(a + LP.ring, encUnit(p.ring));
    write(a + LP.band, encRange(p.band, 0, 0.1));
    write(a + LP.tabooP, encUnit(p.tabooP));
    write(a + LP.keeper, encUnit(p.keeper));
    write(a + 7, 0);
  });
}

/** Interpolated Leash curve value for field `f` (LP.*) at Leash `leash`. Always finite, in 0..1 (band 0..0.1). */
export function leashCurve(mem: Uint8Array, f: number, leash: number): number {
  const l = leash < 0 ? 0 : leash > 1 ? 1 : Number.isFinite(leash) ? leash : 0;
  let i = 0;
  while (i < 2 && l > LEASH_POINTS[i + 1]) i++;
  const x0 = LEASH_POINTS[i];
  const x1 = LEASH_POINTS[i + 1];
  const t = (l - x0) / (x1 - x0);
  const dec = f === LP.band ? decBand : decUnit;
  const a = dec(mem[G.leash + i * LEASH_POINT + f]);
  const b = dec(mem[G.leash + (i + 1) * LEASH_POINT + f]);
  return a + (b - a) * (t < 0 ? 0 : t > 1 ? 1 : t);
}

/** Density multiplier at the Leash (interpolated in 1/multiplier, so "off" is reached smoothly). Infinity = off. */
export function leashDensityMul(mem: Uint8Array, leash: number): number {
  const inv = leashCurve(mem, LP.densInv, leash);
  return inv <= 1e-6 ? Infinity : 1 / inv;
}

// ─────────────────────────── Style record ───────────────────────────
/** Decoded Style record (from $0100 or $0880). */
export interface StyleRecord extends MusicSettings {
  id: number;
  family: number;
  /** Density overrides: 0 = use 23's default. */
  densityOverride: number[];
  laws: LawsView;
  macros: MacrosView;
  epoch: number;
  visitors: number;
  maxCorruption: number;
  healMul: number;
  soundA: number;
  soundB: number;
  video: number;
  splitA: number;
  kit: number;
}

/** Encode a Style into a Style slot (STYLE_A or STYLE_B). */
export function encodeStyle(s: StyleDef, base: number, write: Write): void {
  const m = styleMusic(s);
  const w = (off: number, b: number) => write(base + off, b & 255);
  w(SR.id, s.id % 23);
  w(SR.family, s.family);
  w(SR.bpm, encBpm(m.bpm));
  w(SR.swing, encSwing(m.swing));
  w(SR.beatsPerBar, encBeatsPerBar(m.beatsPerBar));
  w(SR.grid, encGrid(m.grid));
  w(SR.key, m.key);
  w(SR.scale, m.scale);
  w(SR.tideBars, encTideBars(m.tideBars));
  w(SR.progLen, m.prog.length - 1);
  for (let i = 0; i < PROG_MAX; i++) w(SR.prog + i, i < m.prog.length ? m.prog[i] : 0);
  for (let i = 0; i < 4; i++) w(SR.pattern + i, m.pattern[i]);
  w(SR.taboos, m.taboos & 255);
  w(SR.taboos + 1, (m.taboos >> 8) & 0x7f);
  w(SR.maxVoices, encMaxVoices(m.maxVoices));
  for (let r = 0; r < ROLE_COUNT; r++) {
    const o = s.density?.[ROLE_NAMES[r]];
    w(SR.density + r, o === undefined ? 0 : clampInt(Math.round(o), 1, 15));
  }
  encodeLaws(s.laws, (addr, b) => w(SR.laws + (addr - LAWS_BASE), b));
  encodeMacros({ ...s.macros, threshold: 0 }, (addr, b) => w(SR.macros + (addr - L.leash), b));
  w(SR.epoch, s.epoch);
  let vis = 0;
  for (const v of s.visitors) vis |= 1 << Visitor[v];
  w(SR.visitors, vis & 255);
  w(SR.visitors + 1, (vis >> 8) & 255);
  w(SR.maxCorruption, clampInt(s.maxCorruption, 0, 5));
  w(SR.healDiv, encHealMul(s.healMul));
  w(SR.soundA, s.chips.soundA);
  w(SR.soundB, encSoundChipB(s.chips.soundB));
  w(SR.video, s.chips.video);
  w(SR.splitA, clampInt(s.chips.splitA, 1, 22) - 1);
  w(SR.kit, s.kit);
}

/** Scratch image used to decode the mirrored law/macro bytes with the contract's own decoders. */
const lawScratch = new Uint8Array(L.strangeness + 1);

/** Decode a Style slot. Total for any bytes. */
export function decodeStyle(mem: Uint8Array, base: number): StyleRecord {
  const r = (off: number) => mem[(base + off) & 0xffff];
  const n = decProgLen(r(SR.progLen));
  const prog: number[] = [];
  for (let i = 0; i < n; i++) prog.push(r(SR.prog + i));
  const densityOverride: number[] = [];
  const density: number[] = [];
  for (let k = 0; k < ROLE_COUNT; k++) {
    const o = r(SR.density + k) & 15;
    densityOverride.push(o);
    density.push(o === 0 ? DEFAULT_DENSITY[k] : o);
  }
  for (let i = 0; i < 13; i++) lawScratch[LAWS_BASE + i] = r(SR.laws + i);
  for (let i = 0; i < 5; i++) lawScratch[L.leash + i] = r(SR.macros + i);
  return {
    id: decStyleId(r(SR.id)),
    family: decFamily(r(SR.family)),
    grid: decGrid(r(SR.grid)),
    swing: decSwing(r(SR.swing)),
    beatsPerBar: decBeatsPerBar(r(SR.beatsPerBar)),
    bpm: decBpm(r(SR.bpm)),
    key: decKey(r(SR.key)),
    scale: decScale(r(SR.scale)),
    tideBars: decTideBars(r(SR.tideBars)),
    prog,
    pattern: [r(SR.pattern), r(SR.pattern + 1), r(SR.pattern + 2), r(SR.pattern + 3)],
    taboos: decTaboos(r(SR.taboos), r(SR.taboos + 1)),
    maxVoices: decMaxVoices(r(SR.maxVoices)),
    density,
    densityOverride,
    laws: readLaws(lawScratch, newLaws()),
    macros: readMacros(lawScratch, newMacros()),
    epoch: decEpoch(r(SR.epoch)),
    visitors: decVisitors(r(SR.visitors), r(SR.visitors + 1)),
    maxCorruption: decMaxCorruption(r(SR.maxCorruption)),
    healMul: decHealMul(r(SR.healDiv)),
    soundA: decSoundChip(r(SR.soundA)),
    soundB: decSoundChipB(r(SR.soundB)),
    video: decVideoChip(r(SR.video)),
    splitA: decSplit(r(SR.splitA)),
    kit: decKit(r(SR.kit)),
  };
}

/** Copy a decoded Style record's pulse and harmony into the live table. */
export function recordMusic(rec: StyleRecord): MusicSettings {
  return {
    grid: rec.grid,
    swing: rec.swing,
    beatsPerBar: rec.beatsPerBar,
    bpm: rec.bpm,
    key: rec.key,
    scale: rec.scale,
    tideBars: rec.tideBars,
    prog: rec.prog.slice(),
    pattern: rec.pattern.slice(),
    taboos: rec.taboos,
    maxVoices: rec.maxVoices,
    density: rec.density.slice(),
  };
}

// ─────────────────────────── ROM installers ───────────────────────────
/** Scales and Leash curves (constant tables). */
export function installGovernorConstants(rom: Uint8Array): void {
  const w: Write = (a, b) => (rom[a] = b & 255);
  encodeScales(w);
  encodeLeashCurves(w);
}

/** A Style as the active Style A, its music in the live table, and its laws and macros at $1000. */
export function styleInstaller(s: StyleDef, opts: { slotB?: StyleDef } = {}): RomInstaller {
  return (rom) => {
    const w: Write = (a, b) => (rom[a] = b & 255);
    encodeStyle(s, STYLE_A, w);
    encodeStyle(opts.slotB ?? s, STYLE_B, w);
    encodeMusic(styleMusic(s), w);
    encodeLaws(s.laws, w);
    encodeMacros(s.macros, w);
  };
}

