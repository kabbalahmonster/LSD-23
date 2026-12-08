/**
 * Which chips exist in this build (D18: "all available" means nothing that's built is locked).
 * Imported for its side effect by every thread that resolves chips (main, Sim Worker).
 */
import { setChipAvailable, session3Chips } from '../data/dimensions';

export const BUILT_CHIPS = session3Chips;
setChipAvailable(BUILT_CHIPS);
