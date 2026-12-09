/** What the Chip panel may edit in a Sparrow patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { SPF, S_PATCHES, S_PATCH_BYTES } from './layout';

const DUTIES = ['12.5', '25', '50', '75'];

export const SPARROW_PATCH_TABLE: ChipPatchTable = {
  base: S_PATCHES,
  stride: S_PATCH_BYTES,
  fields: [
    { id: 'dutyLo', label: 'Duty', group: '', offset: SPF.dutyLo, min: 0, max: 3, decode: 'enum', options: DUTIES },
    { id: 'dutyHi', label: 'Duty pushed', group: '', offset: SPF.dutyHi, min: 0, max: 3, decode: 'enum', options: DUTIES },
    { id: 'octave', label: 'Octave', group: '', offset: SPF.octave, min: 0, max: 4, decode: 'enum', options: ['-2', '-1', '0', '+1', '+2'] },
    { id: 'strike', label: 'Strike decay', group: '', offset: SPF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
    { id: 'vib', label: 'Vibrato', group: '', offset: SPF.vibCents, min: 0, max: 60, decode: 'range' },
    { id: 'sweep', label: 'Sweep', group: 'Sweep', offset: SPF.sweep, min: -4, max: 3.97, decode: 'signed' },
    {
      id: 'sweepTicks',
      label: 'Sweep ticks',
      group: 'Sweep',
      offset: SPF.sweepTicks,
      min: 0,
      max: 63,
      decode: 'enum',
      options: Array.from({ length: 64 }, (_, i) => (i === 0 ? 'Free' : String(i))),
    },
    { id: 'noise', label: 'Noise', group: 'Noise', offset: SPF.noise, min: 0, max: 2, decode: 'enum', options: ['None', 'Long', 'Short'] },
    { id: 'noiseHz', label: 'Noise clock', group: 'Noise', offset: SPF.noiseHz, min: 30, max: 48000, decode: 'exp' },
    { id: 'noiseBed', label: 'Noise bed', group: 'Noise', offset: SPF.noiseBed, min: 0, max: 1, decode: 'range' },
  ],
};
