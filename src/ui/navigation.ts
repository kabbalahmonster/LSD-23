/**
 * Navigable space in the interface (26, N1): the MAP key's art, and the zooms each video chip settles on.
 */
import type { VideoChipDescriptor } from '../chips/video/types';
import { NEBULA_DESCRIPTOR } from '../chips/video/nebula';
import { PRISM_DESCRIPTOR } from '../chips/video/prism';
import { CATHODE_DESCRIPTOR } from '../chips/video/cathode';
import { GLYPH_DESCRIPTOR } from '../chips/video/glyph';
import { COPPER_DESCRIPTOR } from '../chips/video/copper';
import { HORIZON_DESCRIPTOR } from '../chips/video/horizon';
import { SILT_DESCRIPTOR } from '../chips/video/silt';

/** MAP key: four arrows out from a point (pan in any direction). 7 × 7, like the other Action Row art. */
export const MAP_ICON: readonly string[] = ['...#...', '..###..', '...#...', '##.#.##', '...#...', '..###..', '...#...'];

const DESCRIPTORS = new Map<number, VideoChipDescriptor>(
  [NEBULA_DESCRIPTOR, PRISM_DESCRIPTOR, CATHODE_DESCRIPTOR, GLYPH_DESCRIPTOR, COPPER_DESCRIPTOR, HORIZON_DESCRIPTOR, SILT_DESCRIPTOR].map((d) => [d.id, d]),
);

/**
 * The zooms the installed video chip settles on when the player lets go (its descriptor's camera caps), or null
 * for continuous zoom with the gentle 1× snap. Unknown chips: continuous (they fall back to Nebula anyway).
 */
export function zoomStepsFor(videoId: number): readonly number[] | null {
  const steps = DESCRIPTORS.get(videoId)?.camera?.zoomSteps;
  return steps && steps.length ? steps : null;
}
