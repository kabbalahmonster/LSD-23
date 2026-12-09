/** What the Chip panel may edit in a Tin Whisker patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { WPF, W_PATCHES, W_PATCH_BYTES } from './layout';

export const TINWHISKER_PATCH_TABLE: ChipPatchTable = {
  base: W_PATCHES,
  stride: W_PATCH_BYTES,
  fields: [
    { id: 'width', label: 'Pulse width', group: '', offset: WPF.width, min: 0, max: 1, decode: 'range' },
    { id: 'widthHi', label: 'Width pushed', group: '', offset: WPF.widthHi, min: 0, max: 1, decode: 'range' },
    { id: 'pwm', label: 'Width swing', group: '', offset: WPF.pwm, min: 0, max: 1, decode: 'range' },
    { id: 'pause', label: 'Stops the music', group: '', offset: WPF.pause, min: 0, max: 15, decode: 'enum', options: Array.from({ length: 16 }, (_, i) => (i === 0 ? 'Never' : `${i} ticks`)) },
    { id: 'xor', label: 'On the wire', group: '', offset: WPF.xor, min: 0, max: 1, decode: 'enum', options: ['Takes turns', 'XOR'] },
    { id: 'octave', label: 'Octave', group: '', offset: WPF.octave, min: 0, max: 4, decode: 'enum', options: ['-2', '-1', '0', '+1', '+2'] },
    { id: 'strike', label: 'Strike decay', group: '', offset: WPF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
    { id: 'vib', label: 'Vibrato', group: '', offset: WPF.vibCents, min: 0, max: 60, decode: 'range' },
    { id: 'sweep', label: 'Sweep', group: 'Sweep', offset: WPF.sweep, min: -4, max: 3.97, decode: 'signed' },
    {
      id: 'sweepTicks',
      label: 'Sweep ticks',
      group: 'Sweep',
      offset: WPF.sweepTicks,
      min: 0,
      max: 63,
      decode: 'enum',
      options: Array.from({ length: 64 }, (_, i) => (i === 0 ? 'Free' : String(i))),
    },
    { id: 'noise', label: 'Noise', group: 'Noise', offset: WPF.noise, min: 0, max: 2, decode: 'enum', options: ['None', 'Long', 'Short'] },
    { id: 'noiseHz', label: 'Noise clock', group: 'Noise', offset: WPF.noiseHz, min: 30, max: 48000, decode: 'exp' },
    { id: 'noiseBed', label: 'Noise bed', group: 'Noise', offset: WPF.noiseBed, min: 0, max: 1, decode: 'range' },
  ],
};
