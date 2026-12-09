/**
 * The Saucer's alteration (12 "altered patch bytes, which then heal"; 13 "held in a scratch slot until
 * healed"): real damage to Working Memory. The abductee is moved to a patch slot whose bytes are then
 * flipped, in every kit of the chip in socket A, and pinned so that healing leaves them alone until
 * the alteration is due to fade (rule 9: never the Clean Image, always heals, never saved).
 *
 * The slots are the three roles least likely to be sounding as anything else's own voice. A chip with
 * no entry here (none is built yet) gets the slot change without the bytes.
 */
import { Role, SoundChipId } from '../core/types';
import { PATCH_A } from '../memory/map';
import type { WorkingMemory } from '../memory/working-memory';
import { H_PATCHES, KITS, OP_BYTES, OPF, PATCH_BYTES, PF } from '../chips/sound/halcyon/layout';
import { S_KITS, S_PATCHES, S_PATCH_BYTES } from '../chips/sound/sparrow/layout';
import type { Rng } from '../world/rng';

/** Patch slot (src/audio/ids.ts PATCH_SLOT_LABELS) and the role whose patch it selects. */
export const ALTER_SLOTS: ReadonlyArray<{ slot: number; role: number }> = [
  { slot: 7, role: Role.Tom },
  { slot: 5, role: Role.Clang },
  { slot: 3, role: Role.Pad },
];

interface PatchMap {
  base: number;
  bytes: number;
  kits: number;
  /** Timbre fields only: nothing here can silence a patch or move its envelope. */
  fields: readonly number[];
}

const opField = (op: number, f: number): number => PF.ops + op * OP_BYTES + f;

const PATCH_MAPS = new Map<number, PatchMap>([
  [SoundChipId.Halcyon, { base: H_PATCHES, bytes: PATCH_BYTES, kits: KITS, fields: [PF.fb, PF.drive, PF.lfoCents, PF.noiseCut, opField(1, OPF.coarse), opField(2, OPF.coarse)] }],
  // Sparrow: dutyLo, dutyHi, sweep, vibCents, stackCents (see its layout's patch fields).
  [SoundChipId.Sparrow, { base: S_PATCHES, bytes: S_PATCH_BYTES, kits: S_KITS, fields: [0, 1, 9, 10, 12] }],
]);

/** Choose an alteration slot other than `prev`. */
export function pickAlterSlot(rng: Rng, prev: number): { slot: number; role: number } {
  const c = ALTER_SLOTS.filter((s) => s.slot !== prev);
  return c[Math.min(c.length - 1, Math.floor(rng.next() * c.length))];
}

/**
 * Damage the patch of `role` until sample time `until`. Each byte becomes its Clean Image value with
 * one high bit flipped, so it always really differs. Returns the addresses (empty for an unmapped chip).
 */
export function alterPatch(wm: WorkingMemory, chip: number, role: number, rng: Rng, until: number): number[] {
  const map = PATCH_MAPS.get(chip);
  const clean = wm.clean;
  if (!map || !clean) return [];
  const out: number[] = [];
  for (const field of map.fields) {
    const bit = 1 << (3 + Math.floor(rng.next() * 5));
    for (let kit = 0; kit < map.kits; kit++) {
      const a = PATCH_A + map.base + (kit * 10 + role) * map.bytes + field;
      wm.writeDamage(a, clean[a] ^ bit);
      wm.pins.set(a, Math.max(until, wm.pins.get(a) ?? 0));
      out.push(a);
    }
  }
  return out;
}
