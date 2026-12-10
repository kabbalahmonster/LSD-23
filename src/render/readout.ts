/**
 * One line of the renderer's state for people, not tests: the quality level, the resolution it draws
 * at (canvas pixels, and canvas pixels per CSS pixel), and whether the GPU pacer has been skipping frames.
 * For the Service Menu (or `__lsd.renderer.stats()`).
 *   "VIDEO Q1 824x1830 2.00PX/CSS 60FPS 9MS SKIP 0"
 */
import type { RenderStats } from './core';

export function videoReadout(s: RenderStats | null | undefined): string {
  if (!s || s.mode === 'none') return 'VIDEO --';
  const q = s.mode === '2d' ? '2D' : `Q${s.quality}${s.qualityAuto ? '' : ' FIXED'}`;
  const density = s.cssW > 0 ? (s.width / s.cssW).toFixed(2) : '?';
  return `VIDEO ${q} ${s.width}x${s.height} ${density}PX/CSS ${Math.round(s.fps)}FPS ${Math.round(s.frameMs)}MS SKIP ${s.skippedFrames}`;
}
