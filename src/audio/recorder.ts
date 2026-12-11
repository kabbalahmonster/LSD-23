/**
 * Audio export (post-limiter, pre-volume), Session 5: rule 4 holds while recording.
 *
 * Shared memory (cross-origin isolated): the worklet writes every render quantum straight into a preallocated
 * PcmRing (src/core/channels.ts) as 16-bit frames, and the main thread drains it on a timer. The audio thread never
 * posts, allocates or waits. Start and stop are a handshake in the ring's AUX words: the main thread sets WANT to a
 * session number (0 = stop); the worklet copies it to ON at the top of its next quantum and records while ON ≠ 0.
 * Stop is complete when ON reads 0, so the last frames before it are never lost.
 *
 * Without shared memory: the worklet fills a pool of preallocated 16-bit buffers and transfers each full one to the
 * main thread, which copies it and transfers it back as the same Int16Array (so the worklet gets a view it can write
into straight away, made by the browser as it receives the message, and never builds one itself). A full block is posted as the bare ArrayBuffer (no wrapper
 * object to clone, only the transfer; its length says it's full) about three times a second (16 k frames); only the
 * partial last block, posted by the stop message outside the render call, goes as { t: 'rec', buf, frames }. The
 * transfer list is reused; what's left inside postMessage is the browser's own small bookkeeping (fallback only).
 *
 * Either way frames are never reordered, and never dropped silently: a full ring (main thread stalled for
 * ~10 s) or an empty pool (fallback) drops whole blocks and counts their frames; the count comes back with the WAV.
 */
import { PcmRing } from '../core/channels';
import { wavHeader, wavPartsFromInt16 } from './wav';

/** Ring size: 2^19 frames ≈ 10.9 s at 48 kHz (2 MB), longer than any background-tab timer throttle. */
export const REC_RING_FRAMES = 1 << 19;
/** Fallback block size and pool: 16 k frames ≈ 0.34 s at 48 kHz per post, and ≈ 4 s of slack (768 KB) in the pool. */
export const REC_CHUNK_FRAMES = 16384;
export const REC_POOL = 12;
/** Fallback: is this message from the worklet a full recording block (a bare, transferred ArrayBuffer)? */
export function isRecBlock(m: unknown): m is ArrayBuffer {
  return m instanceof ArrayBuffer && m.byteLength === REC_CHUNK_FRAMES * 4;
}
/** AUX words of the ring. */
export const REC_WANT = 0;
export const REC_ON = 1;
/** The 23-minute cap. */
export const REC_CAP_S = 23 * 60;

/**
 * Fallback: the worklet's poster for RecordTap. A full block goes as the bare buffer (transferred, nothing to clone);
 * the partial last one (from `stop`, outside the render call) as { t: 'rec', buf, frames }. The transfer list is reused.
 */
export function recPoster(port: { postMessage(m: unknown, transfer: Transferable[]): void }): (buf: Int16Array, frames: number) => void {
  const xfer: ArrayBuffer[] = [new ArrayBuffer(0)];
  return (buf, frames) => {
    xfer[0] = buf.buffer as ArrayBuffer;
    if (frames === REC_CHUNK_FRAMES) port.postMessage(xfer[0], xfer);
    else port.postMessage({ t: 'rec', buf, frames }, xfer);
  };
}

/** Audio-thread side. Construct before running; `tap` is called with every rendered block. */
export class RecordTap {
  private on = 0;
  // fallback
  private recording = false;
  private readonly pool: Int16Array[] = [];
  private buf: Int16Array | null = null;
  private pos = 0;
  /** Frames dropped in this recording (fallback; the shared ring keeps its own count). */
  dropped = 0;

  constructor(
    readonly ring: PcmRing | null,
    /** Fallback: hand a filled buffer to the main thread (transferring it). `frames` < REC_CHUNK_FRAMES only from `stop`. */
    private readonly post: ((buf: Int16Array, frames: number) => void) | null = null,
  ) {
    if (!ring) for (let i = 0; i < REC_POOL; i++) this.pool.push(new Int16Array(REC_CHUNK_FRAMES * 2));
  }

  /** Real-time: no allocation, no locks, no waiting. */
  tap(l: ArrayLike<number>, r: ArrayLike<number>, n: number): void {
    const ring = this.ring;
    if (ring) {
      const want = ring.aux(REC_WANT);
      if (want !== this.on) {
        this.on = want;
        ring.setAux(REC_ON, want);
      }
      if (this.on !== 0) ring.write(l, r, n);
      return;
    }
    if (!this.recording) return;
    for (let i = 0; i < n; i++) {
      if (!this.buf) {
        this.buf = this.pool.pop() ?? null;
        this.pos = 0;
        if (!this.buf) {
          this.dropped += n - i;
          return;
        }
      }
      const b = this.buf;
      const a = l[i];
      const c = r[i];
      b[this.pos * 2] = Math.round((a > 1 ? 1 : a < -1 ? -1 : a === a ? a : 0) * 32767);
      b[this.pos * 2 + 1] = Math.round((c > 1 ? 1 : c < -1 ? -1 : c === c ? c : 0) * 32767);
      if (++this.pos === REC_CHUNK_FRAMES) {
        this.buf = null;
        this.post?.(b, REC_CHUNK_FRAMES);
      }
    }
  }

  // ── fallback control (messages, outside the render call) ──
  start(): void {
    this.recording = true;
    this.pos = 0;
    this.dropped = 0;
  }
  /** Stop and hand over the partial last block. Returns frames dropped. */
  stop(): number {
    this.recording = false;
    if (this.buf && this.pos > 0) this.post?.(this.buf, this.pos);
    this.buf = null;
    this.pos = 0;
    return this.dropped;
  }
  /**
   * A block the main thread sent back, as the Int16Array itself (bare and transferred). Kept as it is: the audio
   * thread never makes a view of its own (rule 4). Anything else is ignored.
   */
  giveBack(b: unknown): void {
    if (b instanceof Int16Array && b.length === REC_CHUNK_FRAMES * 2 && this.pool.length < REC_POOL) this.pool.push(b);
  }
}

/** Main-thread side: collects 16-bit chunks in order, folds them into Blobs, builds the WAV. */
export class RecordSink {
  private chunks: Int16Array[] = [];
  private blobs: Blob[] = [];
  private chunkFrames = 0;
  frames = 0;
  dropped = 0;
  readonly capFrames: number;
  /** Fold every this many frames into a Blob (8 MB of stereo Int16). */
  static FOLD_FRAMES = 2 * 1024 * 1024;

  constructor(readonly sampleRate: number, capSeconds = REC_CAP_S) {
    this.capFrames = Math.floor(capSeconds * sampleRate);
  }

  get capped(): boolean {
    return this.frames >= this.capFrames;
  }

  /** Append `frames` frames of `c` (interleaved; kept, not copied, when whole). Returns true once the cap is reached. */
  push(c: Int16Array, frames: number): boolean {
    const take = Math.min(frames, this.capFrames - this.frames, c.length >> 1);
    if (take > 0) {
      this.chunks.push(take * 2 === c.length ? c : c.slice(0, take * 2));
      this.frames += take;
      this.chunkFrames += take;
      if (this.chunkFrames >= RecordSink.FOLD_FRAMES) {
        this.blobs.push(new Blob(wavPartsFromInt16(this.chunks, this.chunkFrames, this.sampleRate).slice(1) as BlobPart[]));
        this.chunks = [];
        this.chunkFrames = 0;
      }
    }
    return this.capped;
  }

  /** Copy out whatever the ring holds (in pieces of at most 64 k frames). Returns true once the cap is reached. */
  drain(ring: PcmRing): boolean {
    for (;;) {
      const n = Math.min(ring.available(), 65536);
      if (n <= 0) break;
      const c = new Int16Array(n * 2);
      const got = ring.read(c, n);
      this.push(c, got);
    }
    return this.capped;
  }

  /** The WAV so far, and a fresh start. */
  finish(): Blob {
    const parts = wavPartsFromInt16(this.chunks, this.chunkFrames, this.sampleRate);
    const blob = new Blob([wavHeader(this.frames, this.sampleRate), ...this.blobs, ...(parts.slice(1) as BlobPart[])] as BlobPart[], { type: 'audio/wav' });
    this.chunks = [];
    this.blobs = [];
    this.chunkFrames = 0;
    this.frames = 0;
    return blob;
  }
}
