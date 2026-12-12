/**
 * Master ROM installer registry (lead-owned). The Sim Worker builds Working Memory from this list.
 * Order matters: later installers may overwrite defaults written by earlier ones.
 *
 * Video chips' tables aren't here: they're installed on seat, into one of two video banks (28, D61), from the Master
 * ROM's video tables in src/chips/video/tables.ts (memory/video-seat.ts). The video region starts empty.
 */
import type { RomInstaller } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { romInstallers as governorInstallers } from '../governor/rom';
import { installHalcyon } from '../chips/sound';
import { installPalettes } from '../chips/video/palette';

export const ROM_INSTALLERS: RomInstaller[] = [installLawDefaults, ...governorInstallers(), (rom) => installHalcyon(rom, 0), installPalettes];
