/**
 * Master ROM installer registry (lead-owned). The Sim Worker builds Working Memory from this list.
 * Specialists export their installers; the lead registers them here during integration.
 */
import type { RomInstaller } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';

export const ROM_INSTALLERS: RomInstaller[] = [installLawDefaults];
