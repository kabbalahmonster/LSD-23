/**
 * Governor ROM installers: the constant tables (scales, Leash curves) and Nursery (slot 05) as Style A,
 * with its music in the live table and its laws and macros at $1000. Register after installLawDefaults.
 */
import type { RomInstaller } from '../memory/working-memory';
import { STYLES } from '../data/styles';
import { DIMENSIONS, START_SLOT } from '../data/dimensions';
import { installGovernorConstants, styleInstaller } from './tables';

export function romInstallers(): RomInstaller[] {
  const nursery = STYLES[DIMENSIONS[START_SLOT - 1].styleId];
  return [installGovernorConstants, styleInstaller(nursery)];
}
