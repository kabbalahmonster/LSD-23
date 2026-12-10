/**
 * Law constants and Macros at $1000–$10FF: shared by the World (physics) and the Governor.
 * Read only through these decoders (rule 8). Law Leak corrupts these bytes; healing restores them.
 * Governor tables (grid, swing, scales, Tides) live at $1100–$1FFF, laid out in src/governor/tables.ts.
 * Stream energy recipes live at $1020–$109F (src/memory/energies.ts).
 */
import { decEnum, decRange, decUnit, encRange, encUnit } from './decode';
import { Gravity, Edges } from '../core/types';
import { installEnergyDefaults } from './energies';

export const LAWS_BASE = 0x1000;
export const L = {
  gravity: LAWS_BASE + 0, // enum 5: None, Down, Well, Wind, Tilt
  gravityStrength: LAWS_BASE + 1, // 0..2 (Down: multiple of −0.5 su/s²; Well: su/s² at screen edge)
  edges: LAWS_BASE + 2, // enum 3: Reflect, Wrap, Absorb
  reflections: LAWS_BASE + 3, // 0..8
  viscosity: LAWS_BASE + 4, // 0..1
  elasticity: LAWS_BASE + 5, // 0..1
  time: LAWS_BASE + 6, // enum 3: Half, Normal, Double
  interference: LAWS_BASE + 7, // bit 0
  massG: LAWS_BASE + 8, // 0..10, default 5
  lightTrim: LAWS_BASE + 9, // 2^((b−128)/128): 0.5..~2, byte 128 = exactly 1
  windStrength: LAWS_BASE + 10, // 0..0.4 su/s², default 0.1
  windAngle: LAWS_BASE + 11, // 0..2π, default 0 (to the right)
  restitutionFloor: LAWS_BASE + 12, // 0..0.5 — minimum restitution
  park: LAWS_BASE + 13, // bit 0: 1 PARK on (slow Masses park), 0 off (every Mass is free); default PARK_DEFAULT
  // Macros
  leash: LAWS_BASE + 0x10,
  crunch: LAWS_BASE + 0x11,
  heat: LAWS_BASE + 0x12,
  threshold: LAWS_BASE + 0x13,
  strangeness: LAWS_BASE + 0x14,
} as const;

const TIME_VALUES = [0.5, 1, 2] as const;

/** PARK law default for the Clean Image and every Style (owner, 2026-12-10: off, so things move from the start). */
export const PARK_DEFAULT = false;

export interface LawsView {
  gravity: Gravity;
  gravityStrength: number;
  edges: Edges;
  reflections: number;
  viscosity: number;
  elasticity: number;
  timeMul: number;
  interference: boolean;
  massG: number;
  lightTrim: number;
  windStrength: number;
  windAngle: number;
  restitutionFloor: number;
  /** PARK law: slow-released Masses park (true), or nothing parks (false). */
  park: boolean;
}

export interface MacrosView {
  leash: number;
  crunch: number;
  heat: number;
  threshold: number;
  strangeness: number;
}

/** Decode laws into `out` (allocation-free). */
export function readLaws(mem: Uint8Array, out: LawsView): LawsView {
  out.gravity = decEnum(mem[L.gravity], 5) as Gravity;
  out.gravityStrength = decRange(mem[L.gravityStrength], 0, 2);
  out.edges = decEnum(mem[L.edges], 3) as Edges;
  out.reflections = decEnum(mem[L.reflections], 9);
  out.viscosity = decUnit(mem[L.viscosity]);
  out.elasticity = decUnit(mem[L.elasticity]);
  out.timeMul = TIME_VALUES[decEnum(mem[L.time], 3)];
  out.interference = (mem[L.interference] & 1) === 1;
  out.massG = decRange(mem[L.massG], 0, 10);
  out.lightTrim = Math.pow(2, ((mem[L.lightTrim] & 255) - 128) / 128); // byte 128 = exactly 1×; 0 = 0.5×, 255 ≈ 1.99×
  out.windStrength = decRange(mem[L.windStrength], 0, 0.4);
  out.windAngle = decRange(mem[L.windAngle], 0, Math.PI * 2);
  out.restitutionFloor = decRange(mem[L.restitutionFloor], 0, 0.5);
  out.park = (mem[L.park] & 1) === 1;
  return out;
}

export function readMacros(mem: Uint8Array, out: MacrosView): MacrosView {
  out.leash = decUnit(mem[L.leash]);
  out.crunch = decUnit(mem[L.crunch]);
  out.heat = decUnit(mem[L.heat]);
  out.threshold = decUnit(mem[L.threshold]);
  out.strangeness = decUnit(mem[L.strangeness]);
  return out;
}

export const newLaws = (): LawsView => ({
  gravity: Gravity.None,
  gravityStrength: 0,
  edges: Edges.Reflect,
  reflections: 0,
  viscosity: 0,
  elasticity: 0.5,
  timeMul: 1,
  interference: false,
  massG: 5,
  lightTrim: 1,
  windStrength: 0.1,
  windAngle: 0,
  restitutionFloor: 0,
  park: PARK_DEFAULT,
});
export const newMacros = (): MacrosView => ({ leash: 0.33, crunch: 0.3, heat: 0.5, threshold: 0, strangeness: 0 });

/** Encode a full laws record into bytes (ROM building or legitimate edits via `write`). */
export function encodeLaws(l: Partial<LawsView>, write: (addr: number, byte: number) => void): void {
  if (l.gravity !== undefined) write(L.gravity, l.gravity);
  if (l.gravityStrength !== undefined) write(L.gravityStrength, encRange(l.gravityStrength, 0, 2));
  if (l.edges !== undefined) write(L.edges, l.edges);
  if (l.reflections !== undefined) write(L.reflections, Math.max(0, Math.min(8, Math.round(l.reflections))));
  if (l.viscosity !== undefined) write(L.viscosity, encUnit(l.viscosity));
  if (l.elasticity !== undefined) write(L.elasticity, encUnit(l.elasticity));
  if (l.timeMul !== undefined) write(L.time, l.timeMul <= 0.75 ? 0 : l.timeMul >= 1.5 ? 2 : 1);
  if (l.interference !== undefined) write(L.interference, l.interference ? 1 : 0);
  if (l.massG !== undefined) write(L.massG, encRange(l.massG, 0, 10));
  if (l.lightTrim !== undefined) write(L.lightTrim, Math.max(0, Math.min(255, Math.round(128 + 128 * Math.log2(l.lightTrim > 0 ? l.lightTrim : 1)))));
  if (l.windStrength !== undefined) write(L.windStrength, encRange(l.windStrength, 0, 0.4));
  if (l.windAngle !== undefined) write(L.windAngle, encRange(l.windAngle, 0, Math.PI * 2));
  if (l.restitutionFloor !== undefined) write(L.restitutionFloor, encRange(l.restitutionFloor, 0, 0.5));
  if (l.park !== undefined) write(L.park, l.park ? 1 : 0);
}

export function encodeMacros(m: Partial<MacrosView>, write: (addr: number, byte: number) => void): void {
  if (m.leash !== undefined) write(L.leash, encUnit(m.leash));
  if (m.crunch !== undefined) write(L.crunch, encUnit(m.crunch));
  if (m.heat !== undefined) write(L.heat, encUnit(m.heat));
  if (m.threshold !== undefined) write(L.threshold, encUnit(m.threshold));
  if (m.strangeness !== undefined) write(L.strangeness, encUnit(m.strangeness));
}

/** ROM installer for default laws and macros (Nursery-ish neutral defaults; Styles overwrite). */
export function installLawDefaults(rom: Uint8Array): void {
  const w = (a: number, b: number) => (rom[a] = b & 255);
  encodeLaws(newLaws(), w);
  encodeMacros(newMacros(), w);
  // Stream energy recipes ($1020–$109F, 27): law constants for the Stream's kinds of matter.
  installEnergyDefaults(rom);
}
