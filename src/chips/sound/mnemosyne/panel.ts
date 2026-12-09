/** What the Chip panel may edit in a Mnemosyne patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { MPF, M_PATCHES, M_PATCH_BYTES } from './layout';

const WAVES = ['Sine', 'Soft', 'Saw', 'Square', 'Hollow', 'Organ', 'Reed', 'Bright', 'Glass', 'Metal', 'Vox', 'Thin', 'Fold', 'Buzz', 'Sub', 'Spike'];

export const MNEMOSYNE_PATCH_TABLE: ChipPatchTable = {
  base: M_PATCHES,
  stride: M_PATCH_BYTES,
  fields: [
    { id: 'source', label: 'Source', group: '', offset: MPF.source, min: 0, max: 1, decode: 'enum', options: ['Kit page', 'Wave page'] },
    { id: 'waveA', label: 'Wave', group: 'Wave', offset: MPF.waveA, min: 0, max: 15, decode: 'enum', options: WAVES },
    { id: 'waveB', label: 'Wave pushed', group: 'Wave', offset: MPF.waveB, min: 0, max: 15, decode: 'enum', options: WAVES },
    { id: 'octave', label: 'Octave', group: 'Wave', offset: MPF.octave, min: 0, max: 4, decode: 'enum', options: ['-2', '-1', '0', '+1', '+2'] },
    { id: 'vib', label: 'Vibrato', group: 'Wave', offset: MPF.vibCents, min: 0, max: 60, decode: 'range' },
    { id: 'page', label: 'First page', group: 'Sample', offset: MPF.page, min: 0, max: 7, decode: 'enum', options: ['0', '1', '2', '3', '4', '5', '6', '7'] },
    { id: 'pages', label: 'Pages', group: 'Sample', offset: MPF.pages, min: 0, max: 7, decode: 'enum', options: ['1', '2', '3', '4', '5', '6', '7', '8'] },
    { id: 'loop', label: 'Loop', group: 'Sample', offset: MPF.loop, min: 0, max: 1, decode: 'enum', options: ['Off', 'On'] },
    { id: 'loopAt', label: 'Loop point', group: 'Sample', offset: MPF.loopAt, min: 0, max: 1, decode: 'range' },
    { id: 'rate', label: 'Rate', group: 'Sample', offset: MPF.rate, min: 1000, max: 24000, decode: 'exp' },
    { id: 'strike', label: 'Strike decay', group: '', offset: MPF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
    { id: 'sweep', label: 'Sweep', group: 'Sweep', offset: MPF.sweep, min: -4, max: 3.97, decode: 'signed' },
  ],
};
