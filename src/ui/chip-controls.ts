/**
 * Chip panel controls as data (06, 15 "own unique parameters", 21 `parameters`): everything the panel
 * shows for a chip comes from its descriptor and its ROM tables, so a new chip just works. Pure.
 */
import type { ChipParameter, SoundChipDescriptor } from '../audio/socket';
import { SOUND_CHIP_DESCS, SOUND_CHIP_INSTALLERS } from '../chips/sound';
import { decEnum, decExp, decRange, decSigned } from '../memory/decode';
import { CODE_START } from '../memory/tick-machine';
import { MEM_SIZE, PATCH_A, PATCH_HALF, PROGRAM_SLOT_BYTES, programAddr, programSlotFor } from '../memory/map';
import { addrOf, keyOf } from '../memory/chip-edits';
import { Kind } from '../core/types';
import { PATCH_NAMES } from './inspector';

export type ByteField = Pick<ChipParameter, 'decode' | 'min' | 'max' | 'options' | 'bytes'>;

export const chipDesc = (id: number): SoundChipDescriptor | undefined => SOUND_CHIP_DESCS[id];

/** The panel's list: the kit has its own selector, which lands on the beat through the Governor. */
/** Which seated chip voices this object (15 "Routing by kind"): with two chips, Pulses, other Pulsars, Sparks and Visitors go to the second. */
export function chipForObject(kind: number, anchor: boolean, chipA: number, chipB: number): number {
  if (chipB < 0 || anchor) return chipA;
  return kind === Kind.Pulse || kind === Kind.Pulsar || kind === Kind.Spark || kind === Kind.Visitor ? chipB : chipA;
}

/** Patch names for the Inspector and PATCH BY KIND, 'OWN' first: the chip's own, or generic ones if it gives none. */
export function patchNamesOf(id: number): readonly string[] {
  const names = SOUND_CHIP_DESCS[id]?.patchNames;
  return names ? ['OWN', ...names] : PATCH_NAMES;
}

export const panelParameters = (d: SoundChipDescriptor): ChipParameter[] => d.parameters.filter((p) => p.id !== 'kit');

/** A descriptor names socket A's address; the same field lives in socket B's half at the same offset. */
export const paramAddr = (p: ChipParameter, half: 0 | 1): number => p.addr + half * PATCH_HALF;

/** Address of a patch field for this kit and role. */
export function patchAddr(d: SoundChipDescriptor, offset: number, half: 0 | 1, kit: number, role: number): number {
  const t = d.patchTable;
  return PATCH_A + half * PATCH_HALF + (t ? t.base + (kit * 10 + role) * t.stride : 0) + offset;
}

// ── Bytes and control positions ──

/** A slider's position 0..1 is the byte itself, so the chip's own decoder gives the curve. */
export function bytePos(f: Pick<ByteField, 'decode'>, b: number): number {
  return f.decode === 'signed' ? (decSigned(b) + 128) / 255 : (b & 255) / 255;
}
export function posByte(f: Pick<ByteField, 'decode'>, pos: number): number {
  const p = Number.isFinite(pos) ? Math.max(0, Math.min(1, pos)) : 0;
  const v = Math.round(p * 255);
  return f.decode === 'signed' ? (v - 128) & 255 : v;
}

/** Which option a byte selects, by the rule the field declares. */
export function optionOf(f: ByteField, b: number): number {
  const n = f.options?.length ?? 0;
  if (!f.bytes) return decEnum(b, n);
  let best = 0;
  for (let i = 0; i < f.bytes.length; i++) if (f.bytes[i] <= (b & 255)) best = i;
  return best;
}
export const optionByte = (f: ByteField, i: number): number => f.bytes?.[i] ?? i;

/** Spoken value (screen readers). */
export function spoken(f: ByteField, b: number): string {
  if (f.decode === 'enum') return f.options?.[optionOf(f, b)] ?? String(b);
  const v = f.decode === 'exp' ? decExp(b, f.min, f.max) : f.decode === 'signed' ? f.min + ((decSigned(b) + 128) / 255) * (f.max - f.min) : decRange(b, f.min, f.max);
  return v.toFixed(Math.abs(f.max) >= 100 ? 0 : 2);
}

// ── Factory bytes: the same installers the Sim uses, never Working Memory, so damage doesn't show here ──

const factories = new Map<number, Uint8Array>();
function factory(id: number): Uint8Array | null {
  let rom = factories.get(id);
  if (!rom) {
    const install = SOUND_CHIP_INSTALLERS[id];
    if (!install) return null;
    rom = new Uint8Array(MEM_SIZE);
    install(rom, 0);
    factories.set(id, rom);
  }
  return rom;
}
/** The factory byte for a half-relative key. */
export const factoryByte = (id: number, key: number): number => factory(id)?.[addrOf(0, key)] ?? 0;

/** Player edits per chip: chip id → half-relative key → byte. */
export type PanelEdits = Record<number, Record<number, number>>;

export const byteAt = (edits: PanelEdits, id: number, addr: number): number => {
  const key = keyOf(addr);
  return edits[id]?.[key] ?? factoryByte(id, key);
};

// ── Tick macros: a role's program, read as instructions (23 §Instruction set) ──

export interface TickOp {
  name: string;
  signed: boolean;
  /** One tap of a stepper. */
  step: number;
}
export const TICK_OPS: readonly TickOp[] = [
  { name: 'Wait', signed: false, step: 1 },
  { name: 'Pitch', signed: true, step: 1 },
  { name: 'Slide', signed: true, step: 1 },
  { name: 'Level', signed: false, step: 8 },
  { name: 'Fade', signed: true, step: 2 },
  { name: 'Timbre', signed: false, step: 1 },
  { name: 'Harsh', signed: false, step: 8 },
  { name: 'Noise', signed: false, step: 8 },
  { name: 'Pan', signed: true, step: 8 },
  { name: 'Jump', signed: true, step: 1 },
  { name: 'Loop', signed: false, step: 1 },
  { name: 'Rand', signed: false, step: 8 },
  { name: 'Peek', signed: false, step: 1 },
  { name: 'Poke', signed: false, step: 1 },
  { name: 'Trig', signed: false, step: 8 },
  { name: 'End', signed: false, step: 1 },
];
export const MAX_MACRO_ROWS = 32;

export interface MacroRow {
  /** Address of the opcode; the operand is the next byte. */
  addr: number;
  op: number;
  operand: number;
  /** Runs on Release rather than on the strike. */
  release: boolean;
}

/** A role's program as rows: every instruction up to the last that isn't an empty slot. */
export function macroRows(edits: PanelEdits, id: number, half: 0 | 1, role: number): MacroRow[] {
  const base = programAddr(programSlotFor(half, role));
  const relAt = byteAt(edits, id, base);
  const rows: MacroRow[] = [];
  let last = -1;
  for (let o = CODE_START; o + 1 < PROGRAM_SLOT_BYTES && rows.length < MAX_MACRO_ROWS; o += 2) {
    const a = base + o;
    const code = byteAt(edits, id, a);
    const operand = byteAt(edits, id, a + 1);
    rows.push({ addr: a, op: code & 15, operand, release: relAt > 0 && o >= relAt });
    if (code !== 0 || operand !== 0) last = rows.length - 1;
  }
  return rows.slice(0, last + 1);
}

/** A row's operand as the machine reads it, and the byte after one tap of its stepper. */
export const operandValue = (r: MacroRow): number => (TICK_OPS[r.op].signed ? decSigned(r.operand) : r.operand);
export function operandStep(r: MacroRow, dir: 1 | -1): number {
  const op = TICK_OPS[r.op];
  const lo = op.signed ? -128 : 0;
  const hi = op.signed ? 127 : 255;
  return Math.max(lo, Math.min(hi, operandValue(r) + dir * op.step)) & 255;
}
