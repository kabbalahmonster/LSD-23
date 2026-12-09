/** What the Chip panel may edit in a Dust patch. Data only. */
import type { ChipPatchTable } from '../../../audio/socket';
import { DPF, D_PATCHES, D_PATCH_BYTES, SOURCE_NAMES } from './layout';

const WINDOWS = ['Smooth', 'Tapered', 'Struck', 'Hard'];
const SOURCES = [...SOURCE_NAMES];

export const DUST_PATCH_TABLE: ChipPatchTable = {
  base: D_PATCHES,
  stride: D_PATCH_BYTES,
  fields: [
    { id: 'src', label: 'Source', group: '', offset: DPF.src, min: 0, max: 15, decode: 'enum', options: SOURCES },
    { id: 'src2', label: 'Second source', group: '', offset: DPF.src2, min: 0, max: 15, decode: 'enum', options: SOURCES },
    { id: 'srcMix', label: 'Second share', group: '', offset: DPF.srcMix, min: 0, max: 1, decode: 'range' },
    { id: 'lenMs', label: 'Grain length', group: 'Grain', offset: DPF.lenMs, min: 5, max: 100, decode: 'exp' },
    { id: 'winLo', label: 'Window', group: 'Grain', offset: DPF.winLo, min: 0, max: 3, decode: 'enum', options: WINDOWS },
    { id: 'winHi', label: 'Window pushed', group: 'Grain', offset: DPF.winHi, min: 0, max: 3, decode: 'enum', options: WINDOWS },
    { id: 'density', label: 'Density', group: 'Cloud', offset: DPF.density, min: 1, max: 400, decode: 'exp' },
    { id: 'overlap', label: 'Overlap', group: 'Cloud', offset: DPF.overlap, min: 0, max: 7, decode: 'enum', options: ['1', '2', '3', '4', '5', '6', '7', '8'] },
    { id: 'scatter', label: 'Pitch scatter', group: 'Cloud', offset: DPF.scatter, min: 0, max: 1200, decode: 'range' },
    { id: 'panSpread', label: 'Pan scatter', group: 'Cloud', offset: DPF.panSpread, min: 0, max: 1, decode: 'range' },
    { id: 'scan', label: 'Scan', group: 'Cloud', offset: DPF.scan, min: 0, max: 1, decode: 'range' },
  ],
};
