/**
 * Halcyon's tables in its patch half of Working Memory ($2000 for socket A, $3000 for socket B).
 * Every field is one byte read through a safe decoder (rule 8), so Corruption can reach any of it.
 *
 *  +$000  header (32 bytes)          chip-wide settings, also read by the output stage
 *  +$020  role → patch map (10)      the "voice-to-patch index table" Address Slip targets
 *  +$030  timbre table (16 × 4)      what TIMBRE n selects: tone mix, patch, inharmonic warp
 *  +$080  patches (3 kits × 10 roles × 64 bytes)
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encSigned, encUnit } from '../../../memory/decode';

export const H_HEADER = 0x000;
export const H_ROLEMAP = 0x020;
export const H_TIMBRE = 0x030;
export const H_PATCHES = 0x080;
export const PATCH_BYTES = 64;
export const KITS = 3;
export const TIMBRES = 16;
export const TIMBRE_BYTES = 4;

/** Header fields (offsets from the half's base). */
export const HH = {
  magic: 0,
  version: 1,
  kit: 2, // enum 3
  tickMode: 3, // < 128 → 60 Hz, ≥ 128 → 50 Hz ("PAL")
  oneShotHold: 4, // ticks before a one-shot holding program is auto-released
  echoLevel: 5, // unit: echo amplitude (−12 dB ≈ 0.25)
  lfoRate: 6, // exp 0.5..12 Hz
  ladder: 7, // 0..1.5 quantiser steps of near-zero offset
  bitsClean: 8, // range 2..16 bits at Crunch 0 (BITS_RANGE)
  bitsMid: 9, // bits at Crunch 0.3 (the default fingerprint)
  bitsCrushed: 10, // bits at Crunch 1
  lofiClean: 11, // exp 2..20 kHz low-pass at Crunch 0
  lofiCrushed: 12, // exp 1..20 kHz at Crunch 1
  srReduce: 13, // range 1..12: sample-hold factor at Crunch 1
  hardPanAt: 14, // unit: Crunch above which pan snaps to L/C/R
  trim: 15, // range 0..2 master trim
  coupleWarp: 16, // unit: inharmonic detune on collision coupling
  stressLevel: 17, // unit: sustain level of stress voices
} as const;

/** Patch fields (offsets inside a 64-byte patch). Ops at 16 + op × 8. */
export const PF = {
  alg: 0, // enum 8
  fb: 1, // unit² × 3.2 rad
  thinFb: 2, // feedback when only the carrier remains
  harshSens: 3, // unit
  velBright: 4, // unit
  noiseMode: 5, // enum 4: 0 low-pass, 1 band-pass, 2 high-pass, 3 periodic (pitched)
  noiseCut: 6, // exp 60..16000 Hz
  noiseQ: 7, // exp 0.5..12
  strikeDecay: 8, // exp 0.03..8 s (held voices: strike envelope back down to the sustain level)
  trim: 9, // range 0..2
  drive: 10, // range 1..6
  lfoCents: 11, // range 0..60
  track: 12, // unit: how much the requested pitch is tracked (0 → fixed)
  fixedHz: 13, // exp 20..4000
  noiseTrim: 14, // range 0..2
  pitchSmooth: 15, // exp 0.5..50 ms
  ops: 16,
} as const;
export const OPF = { coarse: 0, fine: 1, level: 2, attack: 3, decay: 4, sustain: 5, release: 6, loop: 7 } as const;
export const OP_BYTES = 8;

/** All three bit-depth bytes decode on this range. */
export const BITS_RANGE = [2, 16] as const;

export const RATIO_COARSE = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;

/** Algorithms: [modulator masks for op1..op4 (bit j = op j+1 modulates it)], carrier mask. Op 4 is always outermost. */
export const ALG_NAMES = ['series', 'two-into-one', 'paired', 'parallel', 'branch', 'spread', 'stack', 'pair+2'] as const;
export const ALG_MOD: ReadonlyArray<readonly [number, number, number, number]> = [
  [0b0010, 0b0100, 0b1000, 0], // 0 series: 4→3→2→1
  [0b0110, 0b1000, 0, 0], // 1 two-into-one: 2→1, 3→1, 4→2
  [0b0010, 0, 0b1000, 0], // 2 paired: 2→1, 4→3
  [0, 0, 0, 0], // 3 parallel: all carriers
  [0b0010, 0b1100, 0, 0], // 4 branch: 3→2, 4→2, 2→1
  [0b1000, 0b1000, 0b1000, 0], // 5 spread: 4→1,2,3
  [0b1010, 0b0100, 0, 0], // 6 stack: 3→2→1 and 4→1
  [0b0010, 0, 0, 0], // 7 pair+2: 2→1, plus 3 and 4 as sines
];
export const ALG_CAR = [0b0001, 0b0001, 0b0101, 0b1111, 0b0001, 0b0111, 0b0001, 0b1101] as const;

// ───────────── decoders ─────────────
export const dRatio = (coarse: number, fine: number): number => {
  const r = RATIO_COARSE[coarse & 15] + decSigned(fine) / 128;
  return r < 0.0625 ? 0.0625 : r;
};
export const dLevel = (b: number): number => {
  const u = decUnit(b);
  return u * u;
};
export const dAttackTicks = (b: number): number => (b & 255) * 0.5;
export const dDecayS = (b: number): number => decExp(b, 0.01, 30);
export const dReleaseS = (b: number): number => decExp(b, 0.01, 10);
export const dFb = (b: number): number => {
  const u = decUnit(b);
  return u * u * 3.2;
};
export { decEnum, decExp, decRange, decUnit };

// ───────────── descriptions (ROM building) ─────────────
export interface OpDesc {
  ratio: number;
  /** 0..1 (squared on decode): carrier amplitude or modulation index / 8 rad. */
  level: number;
  /** Attack in ticks (0..127). */
  a: number;
  /** Decay time to −60 dB, seconds. */
  d: number;
  /** Sustain 0..1. */
  s: number;
  /** Release time to −60 dB, seconds. */
  r: number;
  /** 0 none, 1 repeat, 2 alternate. */
  loop?: number;
}
export interface PatchDesc {
  alg: number;
  fb: number;
  thinFb: number;
  harshSens: number;
  velBright: number;
  noiseMode: number;
  noiseCut: number;
  noiseQ: number;
  strikeDecay: number;
  trim: number;
  drive: number;
  lfoCents: number;
  track: number;
  fixedHz: number;
  noiseTrim: number;
  pitchSmoothMs: number;
  ops: [OpDesc, OpDesc, OpDesc, OpDesc];
}

function encRatio(r: number): [number, number] {
  let best = 1;
  let bestErr = Infinity;
  for (let c = 0; c < 16; c++) {
    const f = Math.round((r - RATIO_COARSE[c]) * 128);
    if (f < -128 || f > 127) continue;
    const err = Math.abs(RATIO_COARSE[c] + f / 128 - r) + Math.abs(f) * 1e-6;
    if (err < bestErr) {
      bestErr = err;
      best = c;
    }
  }
  return [best, encSigned(Math.round((r - RATIO_COARSE[best]) * 128))];
}

const encLevel = (l: number): number => Math.round(Math.sqrt(Math.max(0, Math.min(1, l))) * 255);
const encFb = (f: number): number => Math.round(Math.sqrt(Math.max(0, Math.min(1, f))) * 255);

/** Encode a patch into 64 bytes at `addr` of `rom`. fb/thinFb in the description are 0..1 (squared × 3.2 rad). */
export function encodePatch(rom: Uint8Array, addr: number, p: PatchDesc): void {
  rom[addr + PF.alg] = p.alg & 7;
  rom[addr + PF.fb] = encFb(p.fb);
  rom[addr + PF.thinFb] = encFb(p.thinFb);
  rom[addr + PF.harshSens] = encUnit(p.harshSens);
  rom[addr + PF.velBright] = encUnit(p.velBright);
  rom[addr + PF.noiseMode] = p.noiseMode & 3;
  rom[addr + PF.noiseCut] = encExp(p.noiseCut, 60, 16000);
  rom[addr + PF.noiseQ] = encExp(p.noiseQ, 0.5, 12);
  rom[addr + PF.strikeDecay] = encExp(p.strikeDecay, 0.03, 8);
  rom[addr + PF.trim] = encRange(p.trim, 0, 2);
  rom[addr + PF.drive] = encRange(p.drive, 1, 6);
  rom[addr + PF.lfoCents] = encRange(p.lfoCents, 0, 60);
  rom[addr + PF.track] = encUnit(p.track);
  rom[addr + PF.fixedHz] = encExp(p.fixedHz, 20, 4000);
  rom[addr + PF.noiseTrim] = encRange(p.noiseTrim, 0, 2);
  rom[addr + PF.pitchSmooth] = encExp(p.pitchSmoothMs, 0.5, 50);
  for (let k = 0; k < 4; k++) {
    const o = p.ops[k];
    const b = addr + PF.ops + k * OP_BYTES;
    const [c, f] = encRatio(o.ratio);
    rom[b + OPF.coarse] = c;
    rom[b + OPF.fine] = f;
    rom[b + OPF.level] = encLevel(o.level);
    rom[b + OPF.attack] = Math.max(0, Math.min(255, Math.round(o.a * 2)));
    rom[b + OPF.decay] = encExp(o.d, 0.01, 30);
    rom[b + OPF.sustain] = encUnit(o.s);
    rom[b + OPF.release] = encExp(o.r, 0.01, 10);
    rom[b + OPF.loop] = (o.loop ?? 0) % 3;
  }
}
