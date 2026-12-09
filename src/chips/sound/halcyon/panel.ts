/** What the Chip panel may edit in a Halcyon patch (03: "algorithm, ratios, envelope"). Data only. */
import type { ChipPatchField, ChipPatchTable } from '../../../audio/socket';
import { ALG_NAMES, H_PATCHES, OPF, OP_BYTES, PATCH_BYTES, PF, RATIO_COARSE } from './layout';

const op = (n: number): ChipPatchField[] => {
  const at = PF.ops + n * OP_BYTES;
  const group = `Op ${n + 1}`;
  return [
    { id: `op${n}ratio`, label: 'Ratio', group, offset: at + OPF.coarse, min: 0, max: 15, decode: 'enum', options: RATIO_COARSE.map(String) },
    { id: `op${n}level`, label: 'Level', group, offset: at + OPF.level, min: 0, max: 1, decode: 'range' },
    { id: `op${n}attack`, label: 'Attack', group, offset: at + OPF.attack, min: 0, max: 127.5, decode: 'range' },
    { id: `op${n}decay`, label: 'Decay', group, offset: at + OPF.decay, min: 0.01, max: 30, decode: 'exp' },
    { id: `op${n}sustain`, label: 'Sustain', group, offset: at + OPF.sustain, min: 0, max: 1, decode: 'range' },
    { id: `op${n}release`, label: 'Release', group, offset: at + OPF.release, min: 0.01, max: 10, decode: 'exp' },
  ];
};

export const HALCYON_PATCH_TABLE: ChipPatchTable = {
  base: H_PATCHES,
  stride: PATCH_BYTES,
  fields: [
    { id: 'alg', label: 'Algorithm', group: '', offset: PF.alg, min: 0, max: 7, decode: 'enum', options: [...ALG_NAMES] },
    { id: 'fb', label: 'Feedback', group: '', offset: PF.fb, min: 0, max: 1, decode: 'range' },
    { id: 'drive', label: 'Drive', group: '', offset: PF.drive, min: 1, max: 6, decode: 'range' },
    { id: 'strike', label: 'Strike decay', group: '', offset: PF.strikeDecay, min: 0.03, max: 8, decode: 'exp' },
    { id: 'lfo', label: 'LFO depth', group: '', offset: PF.lfoCents, min: 0, max: 60, decode: 'range' },
    ...op(0),
    ...op(1),
    ...op(2),
    ...op(3),
  ],
};
