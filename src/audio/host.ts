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
import { PcmRing } from '../core/channels';
import { RecordSink, REC_RING_FRAMES, REC_WANT, REC_ON, REC_CHUNK_FRAMES, isRecBlock } from './recorder';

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
  /** Recording ring drain period (ms), shared-memory transport. */
  recDrainMs?: number;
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
  /**
   * Frames the last finished recording lost because the machine couldn't keep up (0 normally). Never hidden: the
   * WAV is still saved, and the UI reports the gap. Valid once `stopRecording` has resolved.
   */
  readonly recordingDropped: number;
}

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
  // Audio export ring (shared memory only; the fallback transfers buffers instead).
  const recRing = channels.shared ? new PcmRing(REC_RING_FRAMES, true) : null;
  const node = new AudioWorkletNode(context, 'lsd-socket', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: {
      channels: toInits(channels),
      memory: mem,
      seed: opts.seed ?? 23,
      silicon: opts.silicon,
      phoneMode: opts.phoneMode ?? coarse,
      volume: opts.volume ?? 0.7,
      record: recRing?.toInit(),
    },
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

  // ── Recording (src/audio/recorder.ts) ──
  const sink = new RecordSink(sr);
  let recording = false;
  let recDropped = 0;
  let recSession = 0;
  /** Fallback: accept chunks until the worklet confirms the stop (its last partial buffer arrives before that). */
  let accepting = false;
  let recResolve: ((b: Blob) => void) | null = null;
  let drainTimer: ReturnType<typeof setInterval> | 0 = 0;
  const capped = () => {
    if (recording) void engine.stopRecording().then((b) => opts.onRecordingCapped?.(b));
  };
  const drain = () => {
    if (recRing && sink.drain(recRing)) capped();
  };
  const finish = (dropped: number) => {
    recDropped = dropped;
    const blob = sink.finish();
    const res = recResolve;
    recResolve = null;
    res?.(blob);
  };
  /** Shared: wait (off the audio thread) until the worklet has seen the stop, then take the rest. */
  const stopShared = (t0: number) => {
    const ring = recRing!;
    const idle = ring.aux(REC_ON) === 0 || context.state !== 'running' || performance.now() - t0 > 1000;
    drain();
    if (!idle) {
      setTimeout(() => stopShared(t0), 5);
      return;
    }
    if (drainTimer) clearInterval(drainTimer);
    drainTimer = 0;
    drain();
    finish(ring.dropped());
  };

  /** Fallback transport: a filled 16-bit block. Copied, and the original view transferred straight back to the pool. */
  const recBlock = (buf: Int16Array, frames: number) => {
    if (accepting && !sink.capped && sink.push(buf.slice(0, frames * 2), frames)) capped();
    // The view itself, bare: the worklet takes it back into its pool as it is, without making one of its own (rule 4).
    if (buf.length === REC_CHUNK_FRAMES * 2) node.port.postMessage(buf, [buf.buffer]);
  };
  node.port.onmessage = (e: MessageEvent) => {
    if (isRecBlock(e.data)) return recBlock(new Int16Array(e.data), REC_CHUNK_FRAMES);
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
      case 'rec': // the partial last block, with the stop
        recBlock(m.buf as Int16Array, m.frames as number);
        return;
      case 'recDone':
        accepting = false;
        finish((m.dropped as number) | 0);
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
      if (drainTimer) clearInterval(drainTimer);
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
      if (recording || recResolve) return;
      recording = true;
      recDropped = 0;
      sink.finish();
      if (recRing) {
        // The worklet is idle here (the last stop waited for it), so the consumer may reset the ring.
        recRing.resetConsumer();
        recSession = (recSession % 0x7ffffffe) + 1;
        recRing.setAux(REC_WANT, recSession);
        drainTimer = setInterval(drain, opts.recDrainMs ?? 50);
      } else {
        accepting = true;
        node.port.postMessage({ t: 'recStart' });
      }
    },
    stopRecording() {
      return new Promise<Blob>((resolve) => {
        if (!recording) {
          if (recResolve) {
            // A stop is already on its way: chain onto it.
            const prev = recResolve;
            recResolve = (b) => {
              prev(b);
              resolve(b);
            };
          } else resolve(sink.finish());
          return;
        }
        recording = false;
        recResolve = resolve;
        if (recRing) {
          recRing.setAux(REC_WANT, 0);
          stopShared(performance.now());
        } else node.port.postMessage({ t: 'recStop' });
      });
    },
    get recording() {
      return recording;
    },
    get recordingDropped() {
      return recDropped;
    },
  };
  writeSync();
  return engine;
}
