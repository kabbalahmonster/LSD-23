/** Host ↔ Render Worker messages (rare, non-real-time setup; the frame data flows through channels). */
import type { ChannelInits } from '../app/channels';
import type { MemoryInit } from '../memory/working-memory';
import type { RenderSettings, RenderStats, FlashRecording } from './core';

export type ToWorker =
  | {
      type: 'init';
      canvas: OffscreenCanvas;
      inits: ChannelInits;
      cssW: number;
      cssH: number;
      dpr: number;
      settings: RenderSettings;
      quality: number | 'auto';
      chip?: number;
      force2d?: boolean;
    }
  | { type: 'memory'; init: MemoryInit }
  | { type: 'resize'; cssW: number; cssH: number; dpr: number }
  | { type: 'settings'; settings: Partial<RenderSettings> }
  | { type: 'quality'; level: number | 'auto' }
  | { type: 'chip'; id: number }
  | { type: 'ingest'; channel: keyof ChannelInits; data: Float64Array | { i32: Int32Array; f64: Float64Array } }
  | { type: 'debug'; safeLight: boolean }
  | { type: 'record'; frames: number }
  | { type: 'dispose' };

export type FromWorker = { type: 'ready'; stats: RenderStats } | { type: 'stats'; stats: RenderStats } | { type: 'error'; message: string }
  | { type: 'record'; data: FlashRecording };
