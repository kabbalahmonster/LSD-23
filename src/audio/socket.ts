/**
 * The Sound Socket agreement (design/15-hardware-bay.md, 21-data-model.md).
 * Every sound chip implements `SoundChip`. The socket host (worklet, or offline renderer) decodes
 * Note-ring requests and calls these methods at the exact sample, by splitting render ranges.
 *
 * Real-time rules for implementations (rule 4): no allocation, no locks, no waiting inside any
 * method below after `init`. Preallocate everything in the constructor/init.
 *
 * OWNERSHIP: cross-module contract. Extend by adding optional members.
 */
import type { Role, Tier } from '../core/types';

export interface TierCosts {
  thin: number;
  medium: number;
  full: number;
  keeper: number;
}

export interface ChipParameter {
  id: string;
  label: string;
  /** Byte address in Working Memory (absolute) that holds it. */
  addr: number;
  min: number;
  max: number;
  /** 'range' | 'exp' | 'enum' | 'signed' (two's complement, min..max across −128..127) decoding of the byte. */
  decode: 'range' | 'exp' | 'enum' | 'signed';
  options?: string[];
  /** The byte to write for each option, when the chip's read isn't simply `byte % options.length`. */
  bytes?: number[];
}

/** One field of a patch, for the Chip panel. Everything but `addr` means what it does in ChipParameter. */
export interface ChipPatchField extends Omit<ChipParameter, 'addr'> {
  /** Offset inside one patch. */
  offset: number;
  /** Fields sharing a group are shown together ('' = the patch as a whole). */
  group: string;
}

/** Where a chip keeps its patches and what can be edited in them (03: "algorithm, ratios, envelope"). */
export interface ChipPatchTable {
  /** Offset of the first patch from the start of the patch half. Patches are kit × 10 roles. */
  base: number;
  stride: number;
  fields: ReadonlyArray<ChipPatchField>;
}

export interface SoundChipDescriptor {
  id: number; // SoundChipId
  key: string; // 'halcyon'
  name: string; // 'Halcyon'
  revision: number;
  unitName: string; // 'operator'
  tickRate: number; // Hz
  tiers: TierCosts;
  keeperUnits: number;
  pressureFree: number;
  permanentUnits: number;
  singleWire: boolean;
  aux: ReadonlyArray<'noise' | 'dac'>;
  kits: ReadonlyArray<string>; // default + 2 variants
  parameters: ReadonlyArray<ChipParameter>;
  /** Optional: the patch fields the Chip panel may edit. */
  patchTable?: ChipPatchTable;
  /** Byte (0..255) shaping the Contact Tick for this chip. */
  tickBrightness: number;
  /** One line each: what low/high Crunch mean on this chip (for the Chip panel). */
  crunchMap: { low: string; high: string };
  /** Which method answers the universal laws (15-hardware-bay.md): free text for the panel / X-Ray. */
  laws: { coupling: string; thinning: string; sharing: string; echo: string };
}

export interface ChipContext {
  sampleRate: number;
  /** Working Memory bytes (shared or local copy). Chips read their tables only through safe decoders. */
  mem: Uint8Array;
  /** Poked bitmap (mark bytes changed by POKE). */
  poked: Uint8Array;
  /** Start of this chip's patch half ($2000 or $3000). */
  patchBase: number;
  /** 0 or 1: which half of the program slots / patch table this chip uses. */
  half: 0 | 1;
  /** Units this chip owns (23, or its Daughterboard share). */
  units: number;
  /** Global unit index offset for report pips (0, or socket A's share). */
  unitOffset: number;
  seed: number;
}

/**
 * Per-role stereo buffers the chip ADDS into for one render range.
 * bufs[role * 2] = left, bufs[role * 2 + 1] = right, each `QUANTUM` long; render writes [start, end).
 */
export type RoleBuffers = Float32Array[];

/** Live settings the host passes on every render call (decoded once per quantum). */
export interface ChipFrame {
  crunch: number; // 0..1
  /** Bass voices with subAllowed keep < 120 Hz (Auto-Engineer: one sub at a time). Host sets per voice id via allowSub(). */
  bpm: number;
  beatsPerBar: number;
}

export interface SoundChip {
  readonly desc: SoundChipDescriptor;

  /** Called once (not real-time). Preallocate here. */
  init(ctx: ChipContext): void;

  // ── Socket requests ──
  claim(id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean): void;
  strike(id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul: number, attackSoft: number): void;
  sustain(id: number, pitchHz: number, level: number, harshness: number, pan: number, glide: number): void;
  couple(idA: number, idB: number, depth: number, durationS: number): void;
  release(id: number): void;

  /** Host → chip: whether this voice may keep sub-120 Hz content (Auto-Engineer). */
  allowSub(id: number, allowed: boolean): void;
  /** Diagnostic stress mode: all units active. */
  setStress(on: boolean): void;
  /** Freeze/resume (Hold): voices keep sounding, envelopes keep decaying, no new tick-program jumps needed. */
  setHold(on: boolean): void;

  /**
   * Render [start, end) frames of the current quantum, ADDING into role buffers.
   * Chips run their own tick counter in samples and execute Tick Programs on tick boundaries.
   */
  render(out: RoleBuffers, start: number, end: number, frame: ChipFrame): void;

  /**
   * Chip output stage (stage 5 of the master bus): Crunch-related bit reduction / distortion.
   * Applied in place to the chip's summed stereo output for [start, end).
   */
  outputStage(l: Float32Array, r: Float32Array, start: number, end: number, crunch: number): void;

  /** Write unit ownership, Pressure stage and per-voice data into a Chip Report frame (see protocol RH/VF). */
  writeReport(report: Float64Array, voiceBase: number, maxVoices: number): number;

  /** Kill everything immediately and return all units (Reseat / chip reset / non-finite guard). */
  reset(): void;

  /**
   * Optional: read tables from `mem` instead of the Working Memory it was given at init() (same layout). A hot-swap
   * uses it to let the outgoing chip play out its release on a private snapshot. A chip without it is cut at the swap.
   */
  setTables?(mem: Uint8Array): void;

  /** Optional: select kit 0..2 (default + 2 variants). */
  setKit?(kit: number): void;

  /** Optional: switch a voice's patch slot (Inspector timbre; 0..7 = BRASS GLASS SLAP WARM PLUCK METAL TICK DRUM). */
  setPatch?(id: number, slot: number): void;
  /** Optional: play DAC pages (rim leak-back, Crush cover). On a live id it plays through that voice. */
  playDac?(id: number, pageStart: number, pageCount: number, rateHz: number, level: number): void;

  /** Optional: capture a role bus into DAC pages (Void rim memory). */
  captureInto?(pageStart: number, pageCount: number, role: Role): void;
}

/** Factory registry type: chips are constructed in the worklet by key. */
export type SoundChipFactory = () => SoundChip;
