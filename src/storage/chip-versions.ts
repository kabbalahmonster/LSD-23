/**
 * Chip versioning (21 "Versioning"): a Cartridge records each chip and its revision. If that one isn't here it uses the
 * nearest and says so in X-Ray view. Nothing else about a load changes; the note is the machine's, in its own terse voice.
 *
 * Today every chip has one revision, so "the nearest" is the one that's fitted, or the fallback chip when it isn't built.
 */
import { SOUND_CHIP_DESCS } from '../chips/sound';
import { SoundChipId, SOUND_CHIP_KEYS, VIDEO_CHIP_KEYS, VideoChipId } from '../core/types';

/** Video chips' revisions, for the Sim Worker (which doesn't load video code). A test keeps this in step with their descriptors. */
export const VIDEO_REVISIONS: Partial<Record<number, number>> = { [VideoChipId.Nebula]: 1, [VideoChipId.Prism]: 1, [VideoChipId.Cathode]: 1, [VideoChipId.Glyph]: 1, [VideoChipId.Copper]: 1, [VideoChipId.Horizon]: 1, [VideoChipId.Silt]: 1 };

export type RevisionOf = (kind: 'sound' | 'video', id: number) => number | null;

export interface ChipsRecord {
  sound: ReadonlyArray<{ id: number; revision: number }>;
  video: { id: number; revision: number };
}

const nameOf = (kind: 'sound' | 'video', id: number): string => ((kind === 'sound' ? SOUND_CHIP_KEYS : VIDEO_CHIP_KEYS)[id] ?? `chip ${id}`).toUpperCase();

/** One line per chip that isn't what the Cartridge asked for. `revisionOf` answers null for a chip that isn't built. */
export function chipVersionNotes(chips: ChipsRecord, revisionOf: RevisionOf): string[] {
  const out: string[] = [];
  const check = (socket: string, kind: 'sound' | 'video', id: number, revision: number, fallback: number): void => {
    const have = revisionOf(kind, id);
    if (have === null) {
      if (fallback < 0) out.push(`${socket}: ${nameOf(kind, id)} R${revision} NOT FITTED. LEFT EMPTY`);
      else out.push(`${socket}: ${nameOf(kind, id)} R${revision} NOT FITTED. USING ${nameOf(kind, fallback)} R${revisionOf(kind, fallback) ?? 1}`);
    } else if (have !== revision) out.push(`${socket}: ${nameOf(kind, id)} R${revision} NOT FITTED. USING R${have}`);
  };
  chips.sound.forEach((c, i) => check(i === 0 ? 'SOUND A' : 'SOUND B', 'sound', c.id, c.revision, i === 0 ? SoundChipId.Halcyon : -1));
  check('VIDEO', 'video', chips.video.id, chips.video.revision, VideoChipId.Nebula);
  return out;
}

/** The revision of a chip on this build, to write in a Cartridge. */
export const soundRevision = (id: number): number => SOUND_CHIP_DESCS[id]?.revision ?? 1;
export const videoRevision = (id: number): number => VIDEO_REVISIONS[id] ?? 1;
