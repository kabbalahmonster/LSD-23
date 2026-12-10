/**
 * Datasheet memory maps (D54): where each sound chip keeps its tables inside its patch half, read straight from the
 * chip's own layout constants, so a sheet moves when a layout does. Names are the sheet's; every offset and length is
 * the chip's. Video chips need no table here: their ranges come from their descriptors and VIDEO_MEMORY.
 */
import { ROLE_COUNT, SoundChipId } from '../../core/types';
import * as H from '../../chips/sound/halcyon/layout';
import * as SP from '../../chips/sound/sparrow/layout';
import * as TW from '../../chips/sound/tinwhisker/layout';
import * as MN from '../../chips/sound/mnemosyne/layout';
import * as MR from '../../chips/sound/marrow/layout';
import * as PS from '../../chips/sound/psalm/layout';
import * as DU from '../../chips/sound/dust/layout';
import { KITS_DATA as PSALM_KITS } from '../../chips/sound/psalm/kit';

/** Dust's seed waves fill the gap up to its patches (4 × 256 today). */
const DUST_WAVES = (DU.D_PATCHES - DU.D_WAVES) / DU.D_WAVE_BYTES;

/** One table inside a patch half: offset from the half's base, length in bytes. */
export interface HalfRegion {
  off: number;
  len: number;
  name: string;
}

/** A chip's header always runs up to its role map. */
const header = (rolemap: number): HalfRegion => ({ off: 0, len: rolemap, name: 'Header' });
const roleMap = (off: number): HalfRegion => ({ off, len: ROLE_COUNT, name: 'Role to patch map' });
const patches = (off: number, kits: number, bytes: number): HalfRegion => ({ off, len: kits * ROLE_COUNT * bytes, name: `Patches, ${kits} kits × ${ROLE_COUNT} roles × ${bytes}` });
const timbres = (off: number, n: number, bytes: number): HalfRegion => ({ off, len: n * bytes, name: `Timbre table, ${n} × ${bytes}` });

export const HALF_REGIONS: Readonly<Record<number, readonly HalfRegion[]>> = {
  [SoundChipId.Halcyon]: [header(H.H_ROLEMAP), roleMap(H.H_ROLEMAP), timbres(H.H_TIMBRE, H.TIMBRES, H.TIMBRE_BYTES), patches(H.H_PATCHES, H.KITS, H.PATCH_BYTES)],
  [SoundChipId.Sparrow]: [
    header(SP.S_ROLEMAP),
    roleMap(SP.S_ROLEMAP),
    { off: SP.S_DUTY, len: SP.DUTY_DEFAULT.length, name: `Duty table, ${SP.DUTY_DEFAULT.length}` },
    { off: SP.S_INTERVALS, len: SP.INTERVALS_DEFAULT.length, name: `Interval table, ${SP.INTERVALS_DEFAULT.length}` },
    { off: SP.S_ARPS, len: SP.S_ARP_SHAPES * SP.S_ARP_STEPS, name: `Arpeggio table, ${SP.S_ARP_SHAPES} × ${SP.S_ARP_STEPS}` },
    timbres(SP.S_TIMBRE, SP.S_TIMBRES, SP.S_TIMBRE_BYTES),
    patches(SP.S_PATCHES, SP.S_KITS, SP.S_PATCH_BYTES),
  ],
  [SoundChipId.TinWhisker]: [
    header(TW.W_ROLEMAP),
    roleMap(TW.W_ROLEMAP),
    { off: TW.W_WIDTHS, len: TW.WIDTHS_DEFAULT.length, name: `Width table, ${TW.WIDTHS_DEFAULT.length}` },
    { off: TW.W_INTERVALS, len: TW.INTERVALS_DEFAULT.length, name: `Interval table, ${TW.INTERVALS_DEFAULT.length}` },
    { off: TW.W_ARPS, len: TW.W_ARP_SHAPES * TW.W_ARP_STEPS, name: `Arpeggio table, ${TW.W_ARP_SHAPES} × ${TW.W_ARP_STEPS}` },
    timbres(TW.W_TIMBRE, TW.W_TIMBRES, TW.W_TIMBRE_BYTES),
    patches(TW.W_PATCHES, TW.W_KITS, TW.W_PATCH_BYTES),
  ],
  [SoundChipId.Mnemosyne]: [
    header(MN.M_ROLEMAP),
    roleMap(MN.M_ROLEMAP),
    { off: MN.M_INTERVALS, len: MN.INTERVALS_DEFAULT.length, name: `Interval table, ${MN.INTERVALS_DEFAULT.length}` },
    { off: MN.M_ARPS, len: MN.ARPS_DEFAULT.length * MN.M_ARP_STEPS, name: `Arpeggio table, ${MN.ARPS_DEFAULT.length} × ${MN.M_ARP_STEPS}` },
    timbres(MN.M_TIMBRE, MN.M_TIMBRES, MN.M_TIMBRE_BYTES),
    patches(MN.M_PATCHES, MN.M_KITS, MN.M_PATCH_BYTES),
    { off: MN.M_WAVES, len: MN.M_WAVE_COUNT * MN.M_WAVE_BYTES, name: `Wave recipes, ${MN.M_WAVE_COUNT} × ${MN.M_WAVE_BYTES}` },
  ],
  [SoundChipId.Marrow]: [
    header(MR.M_ROLEMAP),
    roleMap(MR.M_ROLEMAP),
    { off: MR.M_WAVES, len: MR.WAVES_DEFAULT.length, name: `Wave table, ${MR.WAVES_DEFAULT.length}` },
    timbres(MR.M_TIMBRE, MR.M_TIMBRES, MR.M_TIMBRE_BYTES),
    patches(MR.M_PATCHES, MR.M_KITS, MR.M_PATCH_BYTES),
  ],
  [SoundChipId.Psalm]: [
    header(PS.S_ROLEMAP),
    roleMap(PS.S_ROLEMAP),
    { off: PS.S_LADDER, len: PS.LADDER_LEN, name: `Vowel ladder, ${PS.LADDER_LEN}` },
    { off: PS.S_ROWS, len: PS.S_ROW_COUNT * PS.S_ROW_STEPS, name: `Mutter rows, ${PS.S_ROW_COUNT} × ${PS.S_ROW_STEPS}` },
    timbres(PS.S_TIMBRE, PS.S_TIMBRES, PS.S_TIMBRE_BYTES),
    { off: PS.S_FRAMES, len: PS.PHONEMES * PS.S_FRAME_BYTES, name: `Phoneme ROM, ${PS.PHONEMES} × ${PS.S_FRAME_BYTES}` },
    patches(PS.S_PATCHES, PSALM_KITS.length, PS.S_PATCH_BYTES),
  ],
  [SoundChipId.Dust]: [
    header(DU.D_ROLEMAP),
    roleMap(DU.D_ROLEMAP),
    { off: DU.D_SOURCES, len: DU.D_SOURCE_COUNT * DU.D_SOURCE_BYTES, name: `Source table, ${DU.D_SOURCE_COUNT} × ${DU.D_SOURCE_BYTES}` },
    timbres(DU.D_TIMBRE, DU.D_TIMBRES, DU.D_TIMBRE_BYTES),
    { off: DU.D_WINDOWS, len: DU.D_WINDOW_COUNT * DU.D_WINDOW_BYTES, name: `Window tables, ${DU.D_WINDOW_COUNT} × ${DU.D_WINDOW_BYTES}` },
    { off: DU.D_WAVES, len: DUST_WAVES * DU.D_WAVE_BYTES, name: `Seed waves, ${DUST_WAVES} × ${DU.D_WAVE_BYTES}` },
    patches(DU.D_PATCHES, DU.D_KITS, DU.D_PATCH_BYTES),
  ],
};
