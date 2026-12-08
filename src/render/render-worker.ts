/// <reference lib="webworker" />
/**
 * The Render Worker (20 §2: Video Socket runs here when OffscreenCanvas is available).
 * Same RenderCore as the main-thread path.
 */
import { RenderCore } from './core';
import type { ToWorker, FromWorker } from './messages';

let core: RenderCore | null = null;
const post = (m: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init':
        core = new RenderCore(m.canvas, m.inits, {
          cssW: m.cssW,
          cssH: m.cssH,
          dpr: m.dpr,
          settings: m.settings,
          quality: m.quality,
          chip: m.chip,
          force2d: m.force2d,
          onStats: (stats) => post({ type: 'stats', stats }),
        });
        core.start();
        post({ type: 'ready', stats: core.stats() });
        break;
      case 'memory':
        core?.setMemory(m.init);
        break;
      case 'resize':
        core?.resize(m.cssW, m.cssH, m.dpr);
        break;
      case 'settings':
        core?.setSettings(m.settings);
        break;
      case 'quality':
        core?.setQuality(m.level);
        break;
      case 'chip':
        core?.setChip(m.id);
        break;
      case 'ingest':
        core?.ingest(m.channel, m.data);
        break;
      case 'record':
        core?.record(m.frames, (data) => post({ type: 'record', data }));
        break;
      case 'debug':
        core?.enableSafeLightDebug(m.safeLight);
        break;
      case 'dispose':
        core?.dispose();
        core = null;
        self.close();
        break;
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.stack ?? err) });
  }
};
