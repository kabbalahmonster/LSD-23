/**
 * Master ROM installer registry (lead-owned). The Sim Worker builds Working Memory from this list.
 * Order matters: later installers may overwrite defaults written by earlier ones.
 */
import type { RomInstaller } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { romInstallers as governorInstallers } from '../governor/rom';
import { installHalcyon } from '../chips/sound';
import { installPalettes } from '../chips/video/palette';
import { installGlyphRom } from '../chips/video/glyph/rom';
import { installHorizonRom } from '../chips/video/horizon/mesh';
import { installCopperProgram } from '../chips/video/copper/program';
import { installSiltTable } from '../chips/video/silt/table';
import { installPrismRom } from '../chips/video/prism/patterns';
import { installCathodeRom } from '../chips/video/cathode/rom';

export const ROM_INSTALLERS: RomInstaller[] = [installLawDefaults, ...governorInstallers(), (rom) => installHalcyon(rom, 0), installPalettes, installGlyphRom, installPrismRom, installCathodeRom, installCopperProgram, installHorizonRom, installSiltTable];
