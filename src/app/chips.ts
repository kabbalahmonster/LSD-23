/**
 * Which chips exist in this build (D18: "all available" means nothing that's built is locked).
 * Imported for its side effect by every thread that resolves chips (main, Sim Worker).
 */
import { setChipAvailable, builtChips } from '../data/dimensions';

/** The first row, and the second-row chips listed in SECOND_ROW_BUILT (src/data/dimensions). */
export const BUILT_CHIPS = builtChips;
setChipAvailable(BUILT_CHIPS);
