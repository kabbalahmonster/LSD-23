/**
 * The 'lsd-socket' AudioWorkletProcessor: runs the SocketHost on the audio thread.
 *
 * Construction (not real-time) receives `processorOptions`:
 *   { channels: ChannelInits, memory: MemoryInit, seed?, silicon?, phoneMode?, volume? }
 * With shared memory, every channel and Working Memory are the main thread's SharedArrayBuffers.
 * Without it (postMessage fallback), the processor keeps local rings and a local copy of Working
 * Memory and ingests what the other threads post:
 *   { t: 'notes' | 'touch', d: Float64Array }   → ring.ingest (preallocated, no allocation)
 *   { t: 'mem', offset, bytes: Uint8Array }     → Working Memory changes
 *   { t: 'simPort', port }                      → a direct MessagePort from the Sim Worker
 * and posts { t: 'report', d } and { t: 'clock', frame, quanta } back (≈ 20 Hz). Those posts clone,
 * which allocates — the documented cost of fallback mode only; the shared path never posts.
 *
 * Recording (post-limiter, pre-volume): a pool of preallocated interleaved buffers is filled and
 * transferred to the main thread ({ t: 'rec', buf }), which returns them ({ t: 'recBuf', buf }).
 * Transfers detach rather than copy; if the pool runs dry, frames are dropped and counted.
 *
 * Load timer: `performance.now()` when the scope exposes it, else `Date.now()` (see socket-host).
 */
import { SpscRing, TripleBuffer, SharedBlock } from '../../core/channels';
import type { ChannelInits } from '../../app/channels';
import type { MemoryInit } from '../../memory/working-memory';
import { SocketHost, type HostChannels } from '../socket-host';
import { CK } from '../../core/protocol';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

interface ProcessorOptions {
  channels: ChannelInits;
  memory: MemoryInit;
  seed?: number;
  silicon?: number;
  phoneMode?: boolean;
  volume?: number;
}

const REC_FRAMES = 4096;
const REC_POOL = 12;
const FALLBACK_POST_QUANTA = 18; // ≈ 20 Hz at 48 kHz

class LsdSocketProcessor extends AudioWorkletProcessor {
  private readonly host: SocketHost;
  private readonly ch: HostChannels;
  private readonly mem: Uint8Array;
  private readonly shared: boolean;
  private simPort: MessagePort | null = null;
  private readonly spareR = new Float32Array(128);
  private postCountdown = FALLBACK_POST_QUANTA;
  // recording
  private recording = false;
  private readonly recPool: Float32Array[] = [];
  private recBuf: Float32Array | null = null;
  private recPos = 0;
  private recDropped = 0;

  constructor(options: { processorOptions: ProcessorOptions }) {
    super(options);
    const po = options.processorOptions;
    const ci = po.channels;
    this.shared = ci.shared;
    this.ch = {
      shared: ci.shared,
      notes: SpscRing.from(ci.notes),
      touch: SpscRing.from(ci.touch),
      reportSim: TripleBuffer.from(ci.reportSim),
      reportMain: TripleBuffer.from(ci.reportMain),
      reportRender: TripleBuffer.from(ci.reportRender),
      clock: SharedBlock.from(ci.clock),
    };
    // In fallback mode MemoryInit carries copies, which become this thread's local Working Memory.
    this.mem = new Uint8Array(po.memory.mem);
    const poked = new Uint8Array(po.memory.poked);
    const perf = (globalThis as { performance?: { now?: () => number } }).performance;
    const now = perf && typeof perf.now === 'function' ? () => perf.now!() : () => Date.now();
    this.host = new SocketHost({
      sampleRate,
      channels: this.ch,
      mem: this.mem,
      poked,
      now,
      seed: po.seed ?? 23,
      silicon: po.silicon,
      phoneMode: po.phoneMode ?? false,
      volume: po.volume ?? 0.7,
    });
    for (let i = 0; i < REC_POOL; i++) this.recPool.push(new Float32Array(REC_FRAMES * 2));
    this.host.tap = (l, r, n) => this.recordTap(l, r, n);
    this.port.onmessage = (e: MessageEvent) => this.onMessage(e.data);
    this.ch.clock.store(CK.running, 1);
  }

  private onMessage(m: { t: string; [k: string]: unknown }): void {
    switch (m.t) {
      case 'notes':
        this.ch.notes.ingest(m.d as Float64Array);
        return;
      case 'touch':
        this.ch.touch.ingest(m.d as Float64Array);
        return;
      case 'mem': {
        const bytes = m.bytes as Uint8Array;
        const off = (m.offset as number) | 0;
        if (off >= 0 && off + bytes.length <= this.mem.length) this.mem.set(bytes, off);
        return;
      }
      case 'simPort':
        this.simPort = m.port as MessagePort;
        this.simPort.onmessage = (e: MessageEvent) => this.onMessage(e.data);
        return;
      case 'recStart':
        this.recording = true;
        this.recPos = 0;
        this.recDropped = 0;
        return;
      case 'recStop':
        this.recording = false;
        if (this.recBuf && this.recPos > 0) this.port.postMessage({ t: 'rec', buf: this.recBuf, frames: this.recPos }, [this.recBuf.buffer]);
        this.recBuf = null;
        this.recPos = 0;
        this.port.postMessage({ t: 'recDone', dropped: this.recDropped });
        return;
      case 'recBuf': {
        const b = m.buf as Float32Array;
        if (b && b.length === REC_FRAMES * 2) this.recPool.push(b);
        return;
      }
      default:
        return;
    }
  }

  private recordTap(l: Float32Array, r: Float32Array, n: number): void {
    if (!this.recording) return;
    for (let i = 0; i < n; i++) {
      if (!this.recBuf) {
        this.recBuf = this.recPool.pop() ?? null;
        this.recPos = 0;
        if (!this.recBuf) {
          this.recDropped += n - i;
          return;
        }
      }
      const b = this.recBuf;
      b[this.recPos * 2] = l[i];
      b[this.recPos * 2 + 1] = r[i];
      if (++this.recPos === REC_FRAMES) {
        this.port.postMessage({ t: 'rec', buf: b, frames: REC_FRAMES }, [b.buffer]);
        this.recBuf = null;
      }
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const L = out[0];
    const R = out.length > 1 ? out[1] : this.spareR;
    this.host.processQuantum(L, R, L.length);
    if (!this.shared && --this.postCountdown <= 0) {
      this.postCountdown = FALLBACK_POST_QUANTA;
      const rep = this.ch.reportMain.drainOutgoing();
      if (rep) this.port.postMessage({ t: 'report', d: rep }, [rep.buffer]);
      const rs = this.ch.reportSim.drainOutgoing();
      if (rs && this.simPort) this.simPort.postMessage({ t: 'report', d: rs }, [rs.buffer]);
      this.ch.reportRender.drainOutgoing();
      this.port.postMessage({ t: 'clock', frame: this.host.frame, quanta: this.host.quanta });
    }
    return true;
  }
}

registerProcessor('lsd-socket', LsdSocketProcessor);
