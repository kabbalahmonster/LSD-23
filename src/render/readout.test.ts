import { describe, it, expect } from 'vitest';
import { videoReadout } from './readout';
import type { RenderStats } from './core';

const base: RenderStats = {
  mode: 'webgl2', fps: 59.6, frameMs: 8.6, cpuMs: 3, gpuMs: 0, quality: 3, qualityAuto: true, width: 412, height: 915,
  injectors: 0, sharing: 0, pendingEvents: 0, safeLightFraction: 0, safeLightEngage: 0, renderer: '', contextLost: false,
  fenceMs: 30, skippedFrames: 12, renderScale: 0.75, cssW: 412, cssH: 915,
};

describe('video readout (Service Menu line)', () => {
  it('names the level, the canvas size and density, and the skipped frames', () => {
    expect(videoReadout(base)).toBe('VIDEO Q3 412x915 1.00PX/CSS 60FPS 9MS SKIP 12');
    expect(videoReadout({ ...base, qualityAuto: false })).toContain('Q3 FIXED');
    expect(videoReadout({ ...base, mode: '2d', renderScale: 1 })).toContain('VIDEO 2D 412x915');
    expect(videoReadout(null)).toBe('VIDEO --');
  });
});

describe('render density floor (the soft, zoomed desktop picture)', () => {
  it('never renders under 0.75 canvas px per CSS px; phones keep the ladder', async () => {
    const { effectiveScale, profileFor, MIN_CSS_DENSITY } = await import('./quality');
    for (let l = 0; l <= 4; l++) {
      const rs = profileFor(l).renderScale;
      for (const dpr of [1, 1.25, 1.5, 2, 2.6, 3]) {
        const s = effectiveScale(rs, dpr);
        expect(s * Math.min(2, dpr)).toBeGreaterThanOrEqual(MIN_CSS_DENSITY - 1e-9);
        expect(s).toBeLessThanOrEqual(1);
        expect(s).toBeGreaterThanOrEqual(rs);
      }
    }
    expect(effectiveScale(0.5, 1)).toBe(0.75); // desktop, level 3/4: was half resolution
    expect(effectiveScale(0.5, 2.6)).toBe(0.5); // phone: unchanged
  });
});
