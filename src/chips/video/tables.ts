/**
 * The Master ROM's video tables (28 "Working Memory: video", D61): every video chip's tables, installed into a video
 * bank only when the chip is seated (memory/video-seat.ts). Pure registry: a new video chip with tables adds a row.
 *
 * `home` is the chip's home address: where its tables sit in its home bank (the first row keeps the addresses it
 * always had, so a Cartridge's video edits and the datasheets read the same). Seated in the other bank, the same
 * tables sit at the same offset there. Each chip's tables must fit one 10 KB bank from that offset.
 * Nebula keeps no tables in the video region (its fluid is on the GPU; rule 5), so it has no row.
 */
import { VideoChipId } from '../../core/types';
import { installGlyphRom, GLYPH_ROM_BASE, GLYPH_ROM_BYTES } from './glyph/rom';
import { installPrismRom, PRISM_ATLAS_BASE, PRISM_ATLAS_BYTES } from './prism/patterns';
import { installCathodeRom, CATHODE_ROM_BASE, CATHODE_ROM_BYTES } from './cathode/rom';
import { installCopperProgram, COPPER_BASE, COPPER_BYTES } from './copper/program';
import { installHorizonRom, HORIZON_ROM_BASE, HORIZON_ROM_BYTES } from './horizon/mesh';
import { installSiltTable, SILT_BASE, SILT_BYTES } from './silt/table';

export interface VideoTables {
  /** Home address (in its home bank). */
  home: number;
  bytes: number;
  /** Writes the factory tables at `at` (home, or the same offset in the other bank) and claims that bank. */
  install: (rom: Uint8Array, at: number) => void;
}

export const VIDEO_TABLES: Readonly<Partial<Record<number, VideoTables>>> = {
  [VideoChipId.Glyph]: { home: GLYPH_ROM_BASE, bytes: GLYPH_ROM_BYTES, install: installGlyphRom },
  [VideoChipId.Prism]: { home: PRISM_ATLAS_BASE, bytes: PRISM_ATLAS_BYTES, install: installPrismRom },
  [VideoChipId.Cathode]: { home: CATHODE_ROM_BASE, bytes: CATHODE_ROM_BYTES, install: installCathodeRom },
  [VideoChipId.Copper]: { home: COPPER_BASE, bytes: COPPER_BYTES, install: installCopperProgram },
  [VideoChipId.Horizon]: { home: HORIZON_ROM_BASE, bytes: HORIZON_ROM_BYTES, install: installHorizonRom },
  [VideoChipId.Silt]: { home: SILT_BASE, bytes: SILT_BYTES, install: installSiltTable },
};
