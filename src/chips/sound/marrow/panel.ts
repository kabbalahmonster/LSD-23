/** What the Chip panel may edit in a Marrow patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { MPF, M_PATCHES, M_PATCH_BYTES, WAVE_NAMES } from './layout';

const WAVES = [...WAVE_NAMES];

export const MARROW_PATCH_TABLE: ChipPatchTable = {
  base: M_PATCHES,
  stride: M_PATCH_BYTES,
  fields: [
    { id: 'wave', label: 'Wave', group: '', offset: MPF.wave, min: 0, max: 7, decode: 'enum', options: WAVES },
    { id: 'waveHi', label: 'Wave pushed', group: '', offset: MPF.waveHi, min: 0, max: 7, decode: 'enum', options: WAVES },
    { id: 'pw', label: 'Pulse width', group: '', offset: MPF.pw, min: 0.02, max: 0.98, decode: 'range' },
    { id: 'pwm', label: 'Width wobble', group: '', offset: MPF.pwm, min: 0, max: 1, decode: 'range' },
    { id: 'octave', label: 'Octave', group: '', offset: MPF.octave, min: 0, max: 4, decode: 'enum', options: ['-2', '-1', '0', '+1', '+2'] },
    { id: 'detune', label: 'Detune', group: '', offset: MPF.detune, min: 0, max: 40, decode: 'range' },
    { id: 'route', label: 'Through', group: 'Filter', offset: MPF.route, min: 0, max: 3, decode: 'enum', options: ['Past it', 'Low', 'Band', 'High'] },
    { id: 'cut', label: 'Asks for', group: 'Filter', offset: MPF.cut, min: 20, max: 16000, decode: 'exp' },
    { id: 'res', label: 'Resonance', group: 'Filter', offset: MPF.res, min: 0, max: 1, decode: 'range' },
    { id: 'grip', label: 'Grip', group: 'Filter', offset: MPF.grip, min: 0.05, max: 8, decode: 'exp' },
    { id: 'env', label: 'Throw', group: 'Filter', offset: MPF.env, min: 0, max: 8, decode: 'range' },
    { id: 'envDecay', label: 'Fall', group: 'Filter', offset: MPF.envDecay, min: 0.01, max: 4, decode: 'exp' },
    { id: 'ping', label: 'Ping', group: 'Filter', offset: MPF.ping, min: 0, max: 1, decode: 'range' },
    { id: 'strike', label: 'Strike decay', group: '', offset: MPF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
  ],
};
