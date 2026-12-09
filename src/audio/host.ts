/**
 * Main-thread side of the Sound Socket: creates the AudioContext and the 'lsd-socket' worklet,
 * keeps the audible-time sync in the clock block, pumps the postMessage fallback, and records.
 *
 *   const engine = await createAudioEngine(channels, wm.toInit());
 *   canvas.addEventListener('pointerdown', () => engine.resume(), { once: true });
 *
 * Throws AudioFault (FAULT 0x05: NO AUDIO BUS) when AudioWorklet is missing.
 */
import processorUrl from './worklet/processor.ts?worker&url';
import { toInits, type Channels } from '../app/channels';
import type { MemoryInit } from '../memory/working-memory';
import { CK, CKF, CLOCK_F64 } from '../core/protocol';
import { wavHeader, wavPartsFromInt16 } from './wav';

export class AudioFault extends Error {
  readonly code: number;
  constructor(code = 0x05, message = 'FAULT 0x05: NO AUDIO BUS') {
    super(message);
    this.name = 'AudioFault';
    this.code = code;
  }
}

export interface AudioEngineOptions {
  /** Phone speaker voicing at start. Default: on for a coarse pointer. */
  phoneMode?: boolean;
  /** First-run master volume (default 0.7). */
  volume?: number;
  seed?: number;
  /** This installation's silicon seed (Marrow's filter curve): per device, from localStorage, never in a Cartridge. */
  silicon?: number;
  /** Audible-time sync period (ms). */
  syncMs?: number;
  /** Fallback transport pump period (ms). */
  pumpMs?: number;
  /** Called with the WAV if a recording hits the 23-minute cap and stops itself. */
  onRecordingCapped?: (wav: Blob) => void;
  /** Use an existing (possibly still suspended) AudioContext, e.g. created early to learn the sample rate. */
  context?: AudioContext;
}

export interface AudioEngine {
  readonly context: AudioContext;
  readonly node: AudioWorkletNode;
  readonly sampleRate: number;
  /** true = SharedArrayBuffer transport; false = postMessage fallback. */
  readonly shared: boolean;
  /**
   * Fallback only: hand this port to the Sim Worker; it posts { t: 'notes', d } (drainOutgoing of
   * its Note ring) and { t: 'mem', offset, bytes } (Working Memory changes), and receives reports.
   */
  readonly simPort: MessagePort;
  /** Call inside the first touch handler (autoplay policy). */
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
  /** Output latency (base + output) in frames. */
  outputLatencyFrames(): number;
  /** Fallback: push pending Touch/Note records to the worklet now (call right after a touch). */
  flush(): void;
  /** Fallback: send a Working Memory change to the worklet's local copy. */
  postMemory(offset: number, bytes: Uint8Array): void;
  startRecording(): void;
  /** Stops and returns a 16-bit WAV of what came out of the limiter. Capped at 23 minutes. */
  stopRecording(): Promise<Blob>;
  readonly recording: boolean;
}

const REC_CAP_S = 23 * 60;

export async function createAudioEngine(channels: Channels, mem: MemoryInit, opts: AudioEngineOptions = {}): Promise<AudioEngine> {
  const AC: typeof AudioContext | undefined = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if ((!AC && !opts.context) || typeof AudioWorkletNode === 'undefined') throw new AudioFault();
  const context = opts.context ?? new AC!({ latencyHint: 'interactive' });
  if (!context.audioWorklet) {
    void context.close();
    throw new AudioFault();
  }
  try {
    await context.audioWorklet.addModule(processorUrl);
  } catch (e) {
    void context.close();
    throw new AudioFault(0x05, `FAULT 0x05: NO AUDIO BUS (${(e as Error).message ?? e})`);
  }
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const node = new AudioWorkletNode(context, 'lsd-socket', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { channels: toInits(channels), memory: mem, seed: opts.seed ?? 23, silicon: opts.silicon, phoneMode: opts.phoneMode ?? coarse, volume: opts.volume ?? 0.7 },
  });
  node.connect(context.destination);
  const sr = context.sampleRate;
  const shared = channels.shared;
  const clock = channels.clock;

  // A direct port for the Sim Worker (fallback transport).
  const mc = new MessageChannel();
  node.port.postMessage({ t: 'simPort', port: mc.port2 }, [mc.port2]);

  // ── Audible-time sync (seqlock into the clock f64 block) ──
  const sync = new Float64Array(CLOCK_F64);
  const latencyFrames = () => ((context.baseLatency || 0) + ((context as AudioContext & { outputLatency?: number }).outputLatency || 0)) * sr;
  const writeSync = () => {
    let ctxTime = 0;
    let perfTime = 0;
    const ts = typeof context.getOutputTimestamp === 'function' ? context.getOutputTimestamp() : null;
    if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0) {
      ctxTime = ts.contextTime;
      perfTime = ts.performanceTime;
    } else {
      ctxTime = Math.max(0, context.currentTime - latencyFrames() / sr);
      perfTime = performance.now();
    }
    sync[CKF.perfMs] = performance.timeOrigin + perfTime;
    sync[CKF.audibleFrame] = ctxTime * sr;
    sync[CKF.latencyFrames] = latencyFrames();
    sync[CKF.sampleRate] = sr;
    clock.writeF64(CK.seq, sync);
    clock.store(CK.running, context.state === 'running' ? 1 : 0);
  };
  const syncTimer = setInterval(writeSync, opts.syncMs ?? 16);
  context.addEventListener('statechange', writeSync);

  // ── Fallback transport ──
  const flush = () => {
    if (shared) return;
    const n = channels.notes.drainOutgoing();
    if (n) node.port.postMessage({ t: 'notes', d: n }, [n.buffer]);
    const t = channels.touch.drainOutgoing();
    if (t) node.port.postMessage({ t: 'touch', d: t }, [t.buffer]);
  };
  const pumpTimer = shared ? 0 : setInterval(flush, opts.pumpMs ?? 4);

  // ── Messages from the worklet ──
  let recChunks: Int16Array[] = [];
  /** Finished ~8 MB pieces, already folded into Blobs (the browser may keep them off the JS heap). */
  let recBlobs: Blob[] = [];
  let recChunkFrames = 0;
  let recFrames = 0;
  const REC_FOLD_FRAMES = 2 * 1024 * 1024; // 8 MB of stereo Int16
  let recording = false;
  /** Accept chunks until the worklet confirms the stop (its last partial buffer arrives after). */
  let accepting = false;
  let recResolve: ((b: Blob) => void) | null = null;
  const finishRecording = () => {
    // Int16 chunks go straight into the Blob (no Float32 copy, no full-size WAV buffer).
    const parts = wavPartsFromInt16(recChunks, recChunkFrames, sr);
    const header = wavHeader(recFrames, sr);
    const blob = new Blob([header, ...recBlobs, ...(parts.slice(1) as BlobPart[])] as BlobPart[], { type: 'audio/wav' });
    recChunks = [];
    recBlobs = [];
    recChunkFrames = 0;
    recFrames = 0;
    return blob;
  };
  node.port.onmessage = (e: MessageEvent) => {
    const m = e.data as { t: string; [k: string]: unknown };
    switch (m.t) {
      case 'report': {
        const d = m.d as Float64Array;
        channels.reportMain.ingest(d);
        channels.reportRender.ingest(d);
        return;
      }
      case 'clock':
        clock.store(CK.frame, (m.frame as number) | 0);
        clock.store(CK.quanta, (m.quanta as number) | 0);
        return;
      case 'rec': {
        const buf = m.buf as Float32Array;
        const frames = m.frames as number;
        if (accepting && recFrames < REC_CAP_S * sr) {
          const take = Math.min(frames, REC_CAP_S * sr - recFrames);
          const c = new Int16Array(take * 2);
          for (let i = 0; i < take * 2; i++) c[i] = Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767);
          recChunks.push(c);
          recFrames += take;
          recChunkFrames += take;
          if (recChunkFrames >= REC_FOLD_FRAMES) {
            recBlobs.push(new Blob(wavPartsFromInt16(recChunks, recChunkFrames, sr).slice(1) as BlobPart[]));
            recChunks = [];
            recChunkFrames = 0;
          }
          if (recFrames >= REC_CAP_S * sr && recording) void engine.stopRecording().then((b) => opts.onRecordingCapped?.(b));
        }
        if (buf.length === 4096 * 2) node.port.postMessage({ t: 'recBuf', buf }, [buf.buffer]);
        return;
      }
      case 'recDone':
        accepting = false;
        if (recResolve) {
          const res = recResolve;
          recResolve = null;
          res(finishRecording());
        }
        return;
      default:
        return;
    }
  };

  const engine: AudioEngine = {
    context,
    node,
    sampleRate: sr,
    shared,
    simPort: mc.port1,
    async resume() {
      if (context.state !== 'running') await context.resume();
      writeSync();
    },
    async suspend() {
      await context.suspend();
      writeSync();
    },
    async close() {
      clearInterval(syncTimer);
      if (pumpTimer) clearInterval(pumpTimer);
      clock.store(CK.running, 0);
      node.disconnect();
      await context.close();
    },
    outputLatencyFrames: latencyFrames,
    flush,
    postMemory(offset: number, bytes: Uint8Array) {
      if (shared) return;
      node.port.postMessage({ t: 'mem', offset, bytes });
    },
    startRecording() {
      if (recording) return;
      recording = true;
      accepting = true;
      recChunks = [];
      recBlobs = [];
      recChunkFrames = 0;
      recFrames = 0;
      node.port.postMessage({ t: 'recStart' });
    },
    stopRecording() {
      return new Promise<Blob>((resolve) => {
        if (!recording) {
          resolve(finishRecording());
          return;
        }
        recording = false;
        recResolve = resolve;
        node.port.postMessage({ t: 'recStop' });
      });
    },
    get recording() {
      return recording;
    },
  };
  writeSync();
  return engine;
}
