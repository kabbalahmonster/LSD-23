import { describe, it, expect } from 'vitest';
import { chipVersionNotes, VIDEO_REVISIONS, soundRevision, type RevisionOf } from './chip-versions';
import { SoundChipId, VideoChipId } from '../core/types';
import { NEBULA_DESCRIPTOR } from '../chips/video/nebula';
import { GLYPH_DESCRIPTOR } from '../chips/video/glyph';
import { HALCYON_DESC } from '../chips/sound/halcyon';

const rev: RevisionOf = (k, id) => (k === 'sound' ? (id === SoundChipId.Halcyon ? 1 : null) : id === VideoChipId.Nebula ? 1 : null);

describe('chip versioning (21)', () => {
  it('says nothing when a Cartridge gets what it asked for', () => {
    expect(chipVersionNotes({ sound: [{ id: SoundChipId.Halcyon, revision: 1 }], video: { id: VideoChipId.Nebula, revision: 1 } }, rev)).toEqual([]);
  });
  it('notes a missing chip, its fallback, and a different revision', () => {
    const n = chipVersionNotes(
      { sound: [{ id: SoundChipId.Dust, revision: 1 }, { id: SoundChipId.Marrow, revision: 1 }], video: { id: VideoChipId.Nebula, revision: 2 } },
      rev,
    );
    expect(n).toEqual(['SOUND A: DUST R1 NOT FITTED. USING HALCYON R1', 'SOUND B: MARROW R1 NOT FITTED. LEFT EMPTY', 'VIDEO: NEBULA R2 NOT FITTED. USING R1']);
  });
  it('the revisions it writes are the chips’ own', () => {
    expect(VIDEO_REVISIONS[VideoChipId.Nebula]).toBe(NEBULA_DESCRIPTOR.revision);
    expect(VIDEO_REVISIONS[VideoChipId.Glyph]).toBe(GLYPH_DESCRIPTOR.revision);
    expect(soundRevision(SoundChipId.Halcyon)).toBe(HALCYON_DESC.revision);
  });
});
