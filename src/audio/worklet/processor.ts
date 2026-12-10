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
 * Recording (post-limiter, pre-volume, src/audio/recorder.ts): with shared memory, every quantum goes into the
 * preallocated PcmRing passed as `processorOptions.record`, which the main thread drains; start/stop is a handshake
 * in the ring, so the audio thread never posts while recording (rule 4). Without shared memory, a pool of
 * preallocated 16-bit buffers is filled and transferred ({ t: 'rec', buf, frames }) and returned ({ t: 'recBuf' });
 * the message object and transfer list are reused, but the clone inside postMessage still allocates (fallback only).
 * Dropped frames are counted, never hidden: { t: 'recDone', dropped }.
 *
 * Load timer: `performance.now()` when the scope exposes it, else `Date.now()` (see socket-host).
 */
import { SpscRing, TripleBuffer, SharedBlock, PcmRing, type PcmRingInit } from '../../core/channels';
import { RecordTap } from '../recorder';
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
  /** Shared-memory recording ring (absent without cross-origin isolation). */
  record?: PcmRingInit;
}

const FALLBACK_POST_QUANTA = 18; // ≈ 20 Hz at 48 kHz

class LsdSocketProcessor extends AudioWorkletProcessor {
  private readonly host: SocketHost;
  private readonly ch: HostChannels;
  private readonly mem: Uint8Array;
  private readonly shared: boolean;
  private simPort: MessagePort | null = null;
  private readonly spareR = new Float32Array(128);
  private postCountdown = FALLBACK_POST_QUANTA;
  private readonly rec: RecordTap;
  /** Fallback: reused message and transfer list (postMessage still clones them). */
  private readonly recMsg: { t: 'rec'; buf: Int16Array | null; frames: number } = { t: 'rec', buf: null, frames: 0 };
  private readonly recXfer: ArrayBuffer[] = [new ArrayBuffer(0)];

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
    const ring = po.record && po.record.shared ? PcmRing.from(po.record) : null;
    this.rec = new RecordTap(ring, ring ? null : (buf, frames) => {
      this.recMsg.buf = buf;
      this.recMsg.frames = frames;
      this.recXfer[0] = buf.buffer as ArrayBuffer;
      this.port.postMessage(this.recMsg, this.recXfer);
      this.recMsg.buf = null;
    });
    this.host.tap = (l, r, n) => this.rec.tap(l, r, n);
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
      // Fallback transport only (with shared memory the ring's handshake does this).
      case 'recStart':
        this.rec.start();
        return;
      case 'recStop': {
        const dropped = this.rec.stop();
        this.port.postMessage({ t: 'recDone', dropped });
        return;
      }
      case 'recBuf':
        this.rec.giveBack(m.buf as Int16Array);
        return;
      default:
        return;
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
