/** What the Chip panel may edit in a Psalm patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { PPF, S_PATCHES, S_PATCH_BYTES } from './layout';

/** The phoneme ROM's default order, as the panel names it (Corruption can make these labels lie). */
export const PHONEME_NAMES = ['oo', 'oh', 'aw', 'ah', 'uh', 'er', 'ae', 'eh', 'ih', 'ee', 'mm', 'nn', 'f', 'sh', 's', 'h', 'z', 'b', 'd', 'g', 'p', 't', 'k'];

export const PSALM_PATCH_TABLE: ChipPatchTable = {
  base: S_PATCHES,
  stride: S_PATCH_BYTES,
  fields: [
    { id: 'ph0', label: 'Phoneme', group: 'Phonemes', offset: PPF.ph0, min: 0, max: 22, decode: 'enum', options: PHONEME_NAMES },
    { id: 'ph1', label: 'Onset', group: 'Phonemes', offset: PPF.ph1, min: 0, max: 22, decode: 'enum', options: PHONEME_NAMES },
    { id: 'ph2', label: 'Tail', group: 'Phonemes', offset: PPF.ph2, min: 0, max: 22, decode: 'enum', options: PHONEME_NAMES },
    { id: 'sing', label: 'Height sings', group: '', offset: PPF.sing, min: 0, max: 1, decode: 'range' },
    { id: 'mutter', label: 'Mutter', group: '', offset: PPF.mutter, min: 0, max: 2, decode: 'enum', options: ['Never', 'Collisions', 'Always'] },
    { id: 'reso', label: 'Bandwidth', group: '', offset: PPF.reso, min: 0.25, max: 4, decode: 'exp' },
    { id: 'breath', label: 'Breath', group: '', offset: PPF.breath, min: 0, max: 1, decode: 'range' },
    { id: 'fTrack', label: 'Formant follows note', group: '', offset: PPF.fTrack, min: 0, max: 1, decode: 'range' },
    { id: 'octave', label: 'Octave', group: '', offset: PPF.octave, min: 0, max: 4, decode: 'enum', options: ['-2', '-1', '0', '+1', '+2'] },
    { id: 'strike', label: 'Strike decay', group: '', offset: PPF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
    { id: 'vib', label: 'Vibrato', group: '', offset: PPF.vibCents, min: 0, max: 60, decode: 'range' },
  ],
};
