/**
 * Which chips exist in this build (D18: "all available" means nothing that's built is locked).
 * Imported for its side effect by every thread that resolves chips (main, Sim Worker).
 */
import { setChipAvailable, session4Chips } from '../data/dimensions';

export const BUILT_CHIPS = session4Chips;
setChipAvailable(BUILT_CHIPS);
