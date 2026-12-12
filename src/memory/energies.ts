/**
 * Stream energy recipes (27-stream-energies.md, D60) at $1020–$109F, in the laws region: one 32-byte record
 * per energy (Plasma, Fire, Lightning, Acid). Movement, trail, lifetime, interaction strengths and the sound
 * articulation, plus a patch slot per sound chip. Read only through these decoders (rule 8): every byte of
 * every field decodes to a legal value, so Corruption can garble an energy into something stranger (a Fire
 * that snaps, an Acid that rises) and healing puts it back (rule 9). The World and the Governor read the
 * same table; no chip has energy-specific code (patch and articulation are data).
 *
 * Installed with the law defaults (installLawDefaults), so every Working Memory that has laws has energies.
 */
import { decEnum, decExp, decRange, decSigned, decUnit, encExp, encRange, encSigned, encUnit } from './decode';
import { ENERGY_COUNT } from '../core/types';

export const ENERGY_BASE = 0x1020;
export const ENERGY_STRIDE = 32;
export const ENERGY_END = ENERGY_BASE + ENERGY_COUNT * ENERGY_STRIDE;
/** Sound chips with a patch byte per energy (SoundChipId order): both rows of the Bay. */
export const ENERGY_CHIPS = 14;
/** First-row chips: their patch bytes are in each 32-byte record, at EF_.patch. */
export const ENERGY_ROW_CHIPS = 7;
/**
 * The second row's patch bytes (28: sound ids 7..13), which don't fit the 32-byte records: one 7-byte row per energy
 * right after them, $10A0–$10BB, same encoding. A byte of 0 is −1 (the lead's own patch), so until a chip's
 * specialist fills its column every energy plays its lead's own patch on it.
 */
export const ENERGY_ROW2_BASE = ENERGY_END;
export const ENERGY_ROW2_END = ENERGY_ROW2_BASE + ENERGY_COUNT * ENERGY_ROW_CHIPS;
/** Address of energy `e`'s patch byte for sound chip `chip` (0..13). */
export const energyPatchAddr = (e: number, chip: number): number =>
  chip < ENERGY_ROW_CHIPS ? ENERGY_BASE + e * ENERGY_STRIDE + EF_.patch + chip : ENERGY_ROW2_BASE + e * ENERGY_ROW_CHIPS + (chip - ENERGY_ROW_CHIPS);

/** Field offsets inside one record. */
export const EF_ = {
  /** Head movement: enum 4 (0 follow the finger, 1 inertia, 2 snap per grid step, 3 lag). */
  move: 0,
  /** Head spring time (s), exp 0.02..1: Fire's inertia, Acid's lag. */
  headTau: 1,
  /** After release: speed falls by e over this many seconds, exp 0.1..8 (Fire 1 s). */
  coast: 2,
  /** Trail points: multiplier on the Laws' acceleration, (b % 251) / 100 − 1: −1..1.5 in exact hundredths (Plasma 1, Fire −0.5 rise, Lightning 0, Acid 1.5 sag). */
  trailLaw: 3,
  /** Trail points kept: 8 + (b % 57), 8..64. */
  trailPoints: 4,
  /** Cooling half-life after release (s at Heat 0.5) in exact quarter seconds: max(0.25, b / 4), 0.25..63.75 (Plasma 4 = byte 16). */
  halfLife: 5,
  /** Hard lifetime after release in bars: b % 9 (0 = none). */
  lifeBars: 6,
  /** Trail points older than this many beats fade out: b % 9 (0 = never). */
  fadeBeats: 7,
  /** Drip every this many bars: b % 5 (0 = no drips). */
  dripBars: 8,
  /** What the head does to what it touches: enum 4 (0 nothing, 1 burns, 2 arcs, 3 corrodes). */
  act: 9,
  /** Interaction strength multiplier, 0..2. */
  strength: 10,
  /** Arc reach (su), 0..0.3. */
  reach: 11,
  /** Contact reach of the head beyond its own width (su), 0..0.1. */
  contact: 12,
  /** Push / kick given to touched matter (su/s), 0..2. */
  kick: 13,
  /** Trail buoyancy (su/s² upward, whatever the Gravity law): signed byte / 256, −0.5..0.496 (0 exactly at byte 0). */
  buoy: 14,
  /** Sustain level multiplier, 0..1 (Lightning plays staccato notes instead). */
  sustainMul: 15,
  /** Harshness added to the lead, 0..1. */
  harshAdd: 16,
  /** Harshness flicker (crackle grains while moving), 0..1. */
  harshJitter: 17,
  /** Pitch bend up with speed (semitones at full speed), 0..4. */
  bendSemis: 18,
  /** Pitch/level LFO rate (Hz), exp 0.1..12. */
  lfoHz: 19,
  /** Pitch LFO depth (cents), 0..100. */
  lfoCents: 20,
  /** Fixed detune (cents), signed −128..127. */
  detune: 21,
  /** Extra harshness at birth, fading over 0.25 s (a noisy attack), 0..1. */
  attackHarsh: 22,
  /** Contact sound on the Stream's own voice, 0..1. */
  contactGain: 23,
  /** Patch slot per first-row sound chip (7 bytes, SoundChipId order): (b % 9) − 1, so −1 (the lead's own) .. 7. The second row's are at ENERGY_ROW2_BASE. */
  patch: 24,
} as const;

export const Move = { Follow: 0, Inertia: 1, Snap: 2, Lag: 3 } as const;
export const Act = { None: 0, Burn: 1, Arc: 2, Corrode: 3 } as const;

/** One decoded energy recipe. */
export interface EnergyRecipe {
  move: number;
  headTau: number;
  coast: number;
  trailLaw: number;
  trailPoints: number;
  halfLife: number;
  lifeBars: number;
  fadeBeats: number;
  dripBars: number;
  act: number;
  strength: number;
  reach: number;
  contact: number;
  kick: number;
  buoy: number;
  sustainMul: number;
  harshAdd: number;
  harshJitter: number;
  bendSemis: number;
  lfoHz: number;
  lfoCents: number;
  detune: number;
  attackHarsh: number;
  contactGain: number;
  /** Patch slot per sound chip (−1 = the lead's own). */
  patch: number[];
}

export function newEnergyRecipe(): EnergyRecipe {
  return {
    move: 0, headTau: 0.15, coast: 1, trailLaw: 1, trailPoints: 64, halfLife: 4, lifeBars: 0, fadeBeats: 0, dripBars: 0, act: 0,
    strength: 1, reach: 0.15, contact: 0.02, kick: 0, buoy: 0, sustainMul: 1, harshAdd: 0, harshJitter: 0, bendSemis: 0,
    lfoHz: 1, lfoCents: 0, detune: 0, attackHarsh: 0, contactGain: 0.5, patch: new Array(ENERGY_CHIPS).fill(-1),
  };
}

/** Allocation-free table view: four recipes, decoded in place. */
export function newEnergyTable(): EnergyRecipe[] {
  return Array.from({ length: ENERGY_COUNT }, newEnergyRecipe);
}

/** Decode one recipe (energy code is wrapped into range; total for any bytes). */
export function readEnergy(mem: Uint8Array, energy: number, out: EnergyRecipe): EnergyRecipe {
  const e = ((Math.round(Number.isFinite(energy) ? energy : 0) % ENERGY_COUNT) + ENERGY_COUNT) % ENERGY_COUNT;
  const b = ENERGY_BASE + e * ENERGY_STRIDE;
  const r = (o: number): number => mem[b + o] & 255;
  out.move = decEnum(r(EF_.move), 4);
  out.headTau = decExp(r(EF_.headTau), 0.02, 1);
  out.coast = decExp(r(EF_.coast), 0.1, 8);
  // Exact steps where Plasma must equal today's Stream bit for bit: trail law 1, half-life 4 s, no buoyancy.
  out.trailLaw = (r(EF_.trailLaw) % 251) / 100 - 1;
  out.trailPoints = 8 + (r(EF_.trailPoints) % 57);
  out.halfLife = Math.max(0.25, r(EF_.halfLife) / 4);
  out.lifeBars = r(EF_.lifeBars) % 9;
  out.fadeBeats = r(EF_.fadeBeats) % 9;
  out.dripBars = r(EF_.dripBars) % 5;
  out.act = decEnum(r(EF_.act), 4);
  out.strength = decRange(r(EF_.strength), 0, 2);
  out.reach = decRange(r(EF_.reach), 0, 0.3);
  out.contact = decRange(r(EF_.contact), 0, 0.1);
  out.kick = decRange(r(EF_.kick), 0, 2);
  out.buoy = decSigned(r(EF_.buoy)) / 256;
  out.sustainMul = decUnit(r(EF_.sustainMul));
  out.harshAdd = decUnit(r(EF_.harshAdd));
  out.harshJitter = decUnit(r(EF_.harshJitter));
  out.bendSemis = decRange(r(EF_.bendSemis), 0, 4);
  out.lfoHz = decExp(r(EF_.lfoHz), 0.1, 12);
  out.lfoCents = decRange(r(EF_.lfoCents), 0, 100);
  out.detune = decSigned(r(EF_.detune));
  out.attackHarsh = decUnit(r(EF_.attackHarsh));
  out.contactGain = decUnit(r(EF_.contactGain));
  for (let c = 0; c < ENERGY_CHIPS; c++) out.patch[c] = ((mem[energyPatchAddr(e, c)] & 255) % 9) - 1;
  return out;
}

/** Decode all four recipes into `out` (allocation-free). */
export function readEnergies(mem: Uint8Array, out: EnergyRecipe[]): EnergyRecipe[] {
  for (let e = 0; e < ENERGY_COUNT; e++) readEnergy(mem, e, out[e]);
  return out;
}

/** Encode one recipe (ROM building). Values are clamped by the encoders. */
export function encodeEnergy(energy: number, v: Partial<EnergyRecipe>, write: (addr: number, byte: number) => void): void {
  const e = energy % ENERGY_COUNT;
  const b = ENERGY_BASE + e * ENERGY_STRIDE;
  const w = (o: number, byte: number) => write(b + o, byte & 255);
  if (v.move !== undefined) w(EF_.move, v.move);
  if (v.headTau !== undefined) w(EF_.headTau, encExp(v.headTau, 0.02, 1));
  if (v.coast !== undefined) w(EF_.coast, encExp(v.coast, 0.1, 8));
  if (v.trailLaw !== undefined) w(EF_.trailLaw, Math.max(0, Math.min(250, Math.round((v.trailLaw + 1) * 100))));
  if (v.trailPoints !== undefined) w(EF_.trailPoints, Math.max(0, Math.min(56, Math.round(v.trailPoints) - 8)));
  if (v.halfLife !== undefined) w(EF_.halfLife, Math.max(1, Math.min(255, Math.round(v.halfLife * 4))));
  if (v.lifeBars !== undefined) w(EF_.lifeBars, Math.max(0, Math.min(8, Math.round(v.lifeBars))));
  if (v.fadeBeats !== undefined) w(EF_.fadeBeats, Math.max(0, Math.min(8, Math.round(v.fadeBeats))));
  if (v.dripBars !== undefined) w(EF_.dripBars, Math.max(0, Math.min(4, Math.round(v.dripBars))));
  if (v.act !== undefined) w(EF_.act, v.act);
  if (v.strength !== undefined) w(EF_.strength, encRange(v.strength, 0, 2));
  if (v.reach !== undefined) w(EF_.reach, encRange(v.reach, 0, 0.3));
  if (v.contact !== undefined) w(EF_.contact, encRange(v.contact, 0, 0.1));
  if (v.kick !== undefined) w(EF_.kick, encRange(v.kick, 0, 2));
  if (v.buoy !== undefined) w(EF_.buoy, encSigned(v.buoy * 256));
  if (v.sustainMul !== undefined) w(EF_.sustainMul, encUnit(v.sustainMul));
  if (v.harshAdd !== undefined) w(EF_.harshAdd, encUnit(v.harshAdd));
  if (v.harshJitter !== undefined) w(EF_.harshJitter, encUnit(v.harshJitter));
  if (v.bendSemis !== undefined) w(EF_.bendSemis, encRange(v.bendSemis, 0, 4));
  if (v.lfoHz !== undefined) w(EF_.lfoHz, encExp(v.lfoHz, 0.1, 12));
  if (v.lfoCents !== undefined) w(EF_.lfoCents, encRange(v.lfoCents, 0, 100));
  if (v.detune !== undefined) w(EF_.detune, encSigned(v.detune));
  if (v.attackHarsh !== undefined) w(EF_.attackHarsh, encUnit(v.attackHarsh));
  if (v.contactGain !== undefined) w(EF_.contactGain, encUnit(v.contactGain));
  if (v.patch) for (let c = 0; c < ENERGY_CHIPS; c++) write(energyPatchAddr(e, c), Math.max(0, Math.min(8, Math.round(v.patch[c] ?? -1) + 1)));
}

/**
 * The shipped recipes (27 table). Patch slots per chip (Halcyon, Sparrow, Tin Whisker, Mnemosyne, Marrow, Psalm,
 * Dust): Fire takes each chip's bright, saturated lead (BRASS, LEAD, SPIT, WAVE, PULSE, SPIT, PLUME); Lightning
 * its buzziest metallic slot (METAL, CLANG, XOR, CLANG, CLANG, KLANG, SHARD), gated to the grid; Acid its
 * filtered, resonant one (WARM, PAD, SWING, HOLLOW, ACID, HUM, HAZE). Plasma keeps the lead's own patch.
 * Starting values: tune by ear at the owner's checkpoint (E3) and record changes in the build log.
 */
export const ENERGY_DEFAULTS: ReadonlyArray<Partial<EnergyRecipe>> = [
  // Plasma: today's Stream, unchanged.
  { move: Move.Follow, headTau: 0.15, coast: 1, trailLaw: 1, trailPoints: 64, halfLife: 4, lifeBars: 0, fadeBeats: 0, dripBars: 0, act: Act.None, strength: 1, reach: 0, contact: 0, kick: 0, buoy: 0, sustainMul: 1, harshAdd: 0, harshJitter: 0, bendSemis: 0, lfoHz: 1, lfoCents: 0, detune: 0, attackHarsh: 0, contactGain: 0, patch: [-1, -1, -1, -1, -1, -1, -1] },
  // Fire: inertia, rising shortened trail, burns out fast; saturated noisy attack, bends up with speed, crackles.
  { move: Move.Inertia, headTau: 0.12, coast: 1, trailLaw: -0.5, trailPoints: 32, halfLife: 1.5, lifeBars: 0, fadeBeats: 0, dripBars: 0, act: Act.Burn, strength: 1, reach: 0, contact: 0.03, kick: 0.4, buoy: 0.15, sustainMul: 1, harshAdd: 0.35, harshJitter: 0.3, bendSemis: 2, lfoHz: 1, lfoCents: 0, detune: 0, attackHarsh: 0.9, contactGain: 0.5, patch: [0, 0, 6, 0, 0, 4, 0] },
  // Lightning: snaps per grid step, trail fades in a beat, lives a bar; buzzy, staccato, gated to the grid.
  { move: Move.Snap, headTau: 0.15, coast: 1, trailLaw: 0, trailPoints: 64, halfLife: 4, lifeBars: 1, fadeBeats: 1, dripBars: 0, act: Act.Arc, strength: 1, reach: 0.15, contact: 0, kick: 0.6, buoy: 0, sustainMul: 0.12, harshAdd: 0.6, harshJitter: 0, bendSemis: 0, lfoHz: 1, lfoCents: 0, detune: 0, attackHarsh: 0, contactGain: 0.6, patch: [5, 5, 5, 5, 5, 5, 5] },
  // Acid: lags like syrup, sags and drips every bar into pools, cools slower; resonant, bubbling, detuned.
  { move: Move.Lag, headTau: 0.15, coast: 1.5, trailLaw: 1.5, trailPoints: 64, halfLife: 6, lifeBars: 0, fadeBeats: 0, dripBars: 1, act: Act.Corrode, strength: 1, reach: 0, contact: 0.025, kick: 0, buoy: -0.1, sustainMul: 1, harshAdd: 0.1, harshJitter: 0, bendSemis: 0, lfoHz: 3.5, lfoCents: 30, detune: 8, attackHarsh: 0, contactGain: 0.4, patch: [3, 3, 3, 3, 2, 2, 3] },
];

/** ROM installer: the shipped recipes. */
export function installEnergyDefaults(rom: Uint8Array): void {
  const w = (a: number, b: number) => (rom[a] = b & 255);
  for (let e = 0; e < ENERGY_COUNT; e++) encodeEnergy(e, ENERGY_DEFAULTS[e], w);
}
