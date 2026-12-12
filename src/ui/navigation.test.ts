import { describe, it, expect } from 'vitest';
import { zoomStepsFor, MAP_ICON } from './navigation';
import { VideoChipId } from '../core/types';
import { GLYPH_DESCRIPTOR } from '../chips/video/glyph';
import { NEBULA_DESCRIPTOR } from '../chips/video/nebula';

describe('navigation in the interface (26, N1)', () => {
  it("reads each video chip's zoom steps from its descriptor; continuous when it declares none or is unknown", () => {
    expect(zoomStepsFor(VideoChipId.Glyph)).toEqual(GLYPH_DESCRIPTOR.camera?.zoomSteps?.length ? GLYPH_DESCRIPTOR.camera.zoomSteps : null);
    expect(zoomStepsFor(VideoChipId.Nebula)).toEqual(NEBULA_DESCRIPTOR.camera?.zoomSteps?.length ? NEBULA_DESCRIPTOR.camera.zoomSteps : null);
    expect(zoomStepsFor(999)).toBeNull();
  });
  it('the MAP key art is 7 × 7 like the other Action Row art', () => {
    expect(MAP_ICON.length).toBe(7);
    for (const row of MAP_ICON) expect(row.length).toBe(7);
  });
});
