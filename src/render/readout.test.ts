import { describe, it, expect } from 'vitest';
import { videoReadout } from './readout';
import type { RenderStats } from './core';

const base: RenderStats = {
  mode: 'webgl2', fps: 59.6, frameMs: 8.6, cpuMs: 3, gpuMs: 0, quality: 3, qualityAuto: true, width: 412, height: 915,
  injectors: 0, sharing: 0, pendingEvents: 0, safeLightFraction: 0, safeLightEngage: 0, renderer: '', contextLost: false,
  fenceMs: 30, skippedFrames: 12, renderScale: 0.5,
};

describe('video readout (Service Menu line)', () => {
  it('names the level, the render scale and size, and the skipped frames', () => {
    expect(videoReadout(base)).toBe('VIDEO Q3 50% 412x915 60FPS 9MS SKIP 12');
    expect(videoReadout({ ...base, qualityAuto: false })).toContain('Q3 FIXED');
    expect(videoReadout({ ...base, mode: '2d', renderScale: 1 })).toContain('VIDEO 2D 100%');
    expect(videoReadout(null)).toBe('VIDEO --');
  });
});
