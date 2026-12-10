/**
 * One line of the renderer's state for people, not tests: the quality level, the resolution it draws
 * at, and whether the GPU pacer has been skipping frames. For the Service Menu (or `__lsd.renderer`).
 *   "VIDEO Q1 75% 824x1830 60FPS 9MS SKIP 0"
 */
import type { RenderStats } from './core';

export function videoReadout(s: RenderStats | null | undefined): string {
  if (!s || s.mode === 'none') return 'VIDEO --';
  const q = s.mode === '2d' ? '2D' : `Q${s.quality}${s.qualityAuto ? '' : ' FIXED'}`;
  const pct = `${Math.round((s.renderScale ?? 1) * 100)}%`;
  return `VIDEO ${q} ${pct} ${s.width}x${s.height} ${Math.round(s.fps)}FPS ${Math.round(s.frameMs)}MS SKIP ${s.skippedFrames}`;
}
