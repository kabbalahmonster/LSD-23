/**
 * Lock-free channels (20-system-spec.md §2). Real-time safe: no allocation on push/pop/read/write.
 *
 * With cross-origin isolation, every channel lives in a SharedArrayBuffer and both ends see it.
 * Without it, the SAME classes run on a plain ArrayBuffer on each side, and the producer side
 * ships new data with `drainOutgoing()` → postMessage → `ingest()` on the consumer side.
 * (The fallback path allocates when posting; that cost lives on the producer's thread, and the
 * audio thread only ingests into preallocated memory.)
 */

export const hasSharedMemory = (): boolean =>
  typeof SharedArrayBuffer !== 'undefined' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;

function makeBuffer(bytes: number, shared: boolean): ArrayBuffer | SharedArrayBuffer {
  return shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes);
}

/** Serializable description used to rebuild a channel on another thread. */
export interface RingInit {
  kind: 'ring';
  buffer: ArrayBuffer | SharedArrayBuffer;
  capacity: number;
  slot: number;
  shared: boolean;
}

/**
 * Single-producer single-consumer ring of fixed-size Float64 records.
 * Control words: [0] read index, [1] write index (monotonic, wrap via mask), [2] dropped count.
 */
export class SpscRing {
  readonly capacity: number;
  readonly slot: number;
  readonly shared: boolean;
  readonly buffer: ArrayBuffer | SharedArrayBuffer;
  private readonly ctl: Int32Array;
  /** Record data. Producers write into `data` at the offset returned by `beginWrite`. */
  readonly data: Float64Array;
  private readonly mask: number;

  constructor(capacityPow2: number, slot: number, shared = hasSharedMemory(), buffer?: ArrayBuffer | SharedArrayBuffer) {
    if ((capacityPow2 & (capacityPow2 - 1)) !== 0) throw new Error('capacity must be a power of two');
    this.capacity = capacityPow2;
    this.slot = slot;
    this.shared = shared;
    const ctlBytes = 16;
    this.buffer = buffer ?? makeBuffer(ctlBytes + capacityPow2 * slot * 8, shared);
    this.ctl = new Int32Array(this.buffer, 0, 4);
    this.data = new Float64Array(this.buffer, ctlBytes, capacityPow2 * slot);
    this.mask = capacityPow2 - 1;
  }

  static from(init: RingInit): SpscRing {
    return new SpscRing(init.capacity, init.slot, init.shared, init.shared ? init.buffer : undefined);
  }

  toInit(): RingInit {
    return { kind: 'ring', buffer: this.buffer, capacity: this.capacity, slot: this.slot, shared: this.shared };
  }

  private load(i: number): number {
    return this.shared ? Atomics.load(this.ctl, i) : this.ctl[i];
  }
  private store(i: number, v: number): void {
    if (this.shared) Atomics.store(this.ctl, i, v);
    else this.ctl[i] = v;
  }

  /** Number of records waiting. */
  size(): number {
    return (this.load(1) - this.load(0)) | 0;
  }

  /**
   * Reserve the next slot. Returns the Float64 offset into `data`, or −1 if full (record dropped).
   * Call `commitWrite()` after filling it.
   */
  beginWrite(): number {
    const w = this.load(1);
    const r = this.load(0);
    if (((w - r) | 0) >= this.capacity) {
      this.ctl[2]++;
      return -1;
    }
    return (w & this.mask) * this.slot;
  }

  commitWrite(): void {
    this.store(1, (this.load(1) + 1) | 0);
  }

  /** Convenience push (allocation-free if `rec` is preallocated). Returns false if full. */
  push(rec: ArrayLike<number>): boolean {
    const off = this.beginWrite();
    if (off < 0) return false;
    const n = Math.min(rec.length, this.slot);
    for (let i = 0; i < n; i++) this.data[off + i] = rec[i];
    for (let i = n; i < this.slot; i++) this.data[off + i] = 0;
    this.commitWrite();
    return true;
  }

  /** Offset of the oldest unread record, or −1 if empty. Call `release()` when done with it. */
  peek(): number {
    const r = this.load(0);
    if (r === this.load(1)) return -1;
    return (r & this.mask) * this.slot;
  }

  release(): void {
    this.store(0, (this.load(0) + 1) | 0);
  }

  dropped(): number {
    return this.ctl[2];
  }

  // ── postMessage fallback ──
  private sentW = 0;

  /**
   * Producer side (fallback only): copy records written since the last call and mark them consumed
   * locally. Returns null if nothing new. The consumer passes the result to `ingest`.
   */
  drainOutgoing(): Float64Array | null {
    if (this.shared) return null;
    const w = this.ctl[1];
    const n = (w - this.sentW) | 0;
    if (n <= 0) return null;
    const out = new Float64Array(n * this.slot);
    for (let k = 0; k < n; k++) {
      const off = ((this.sentW + k) & this.mask) * this.slot;
      out.set(this.data.subarray(off, off + this.slot), k * this.slot);
    }
    this.sentW = w;
    this.ctl[0] = w; // local ring is just a staging area in fallback mode
    return out;
  }

  /** Consumer side (fallback only): append records received by postMessage. */
  ingest(records: Float64Array): void {
    const n = (records.length / this.slot) | 0;
    for (let k = 0; k < n; k++) {
      const off = this.beginWrite();
      if (off < 0) return;
      for (let i = 0; i < this.slot; i++) this.data[off + i] = records[k * this.slot + i];
      this.commitWrite();
    }
  }
}

export interface TripleInit {
  kind: 'triple';
  buffer: ArrayBuffer | SharedArrayBuffer;
  size: number;
  shared: boolean;
}

/**
 * Triple buffer of Float64 frames: writer never blocks, reader always gets the latest complete frame.
 * Control: [0] = middle index | DIRTY bit.
 */
export class TripleBuffer {
  readonly size: number;
  readonly shared: boolean;
  readonly buffer: ArrayBuffer | SharedArrayBuffer;
  private readonly ctl: Int32Array;
  private readonly frames: Float64Array[];
  private back = 1;
  private front = 2;
  private static readonly DIRTY = 4;

  constructor(size: number, shared = hasSharedMemory(), buffer?: ArrayBuffer | SharedArrayBuffer) {
    this.size = size;
    this.shared = shared;
    this.buffer = buffer ?? makeBuffer(16 + 3 * size * 8, shared);
    this.ctl = new Int32Array(this.buffer, 0, 4);
    this.frames = [0, 1, 2].map((i) => new Float64Array(this.buffer, 16 + i * size * 8, size));
    // middle starts at 0
  }

  static from(init: TripleInit): TripleBuffer {
    return new TripleBuffer(init.size, init.shared, init.shared ? init.buffer : undefined);
  }

  toInit(): TripleInit {
    return { kind: 'triple', buffer: this.buffer, size: this.size, shared: this.shared };
  }

  /** The frame the writer may fill now. */
  writeFrame(): Float64Array {
    return this.frames[this.back];
  }

  /** Publish the write frame; returns the new write frame. */
  publish(): Float64Array {
    if (this.shared) {
      const prev = Atomics.exchange(this.ctl, 0, this.back | TripleBuffer.DIRTY);
      this.back = prev & 3;
    } else {
      const prev = this.ctl[0];
      this.ctl[0] = this.back | TripleBuffer.DIRTY;
      this.back = prev & 3;
    }
    return this.frames[this.back];
  }

  /** The latest published frame (stable until the next `read`). `fresh` tells whether it changed. */
  read(): Float64Array {
    const c = this.shared ? Atomics.load(this.ctl, 0) : this.ctl[0];
    if (c & TripleBuffer.DIRTY) {
      const prev = this.shared ? Atomics.exchange(this.ctl, 0, this.front) : this.ctl[0];
      if (!this.shared) this.ctl[0] = this.front;
      this.front = prev & 3;
      this.fresh = true;
    } else this.fresh = false;
    return this.frames[this.front];
  }

  fresh = false;

  // ── postMessage fallback ──
  /** Writer side (fallback): copy of the latest published frame, or null. */
  drainOutgoing(): Float64Array | null {
    if (this.shared) return null;
    const c = this.ctl[0];
    if (!(c & TripleBuffer.DIRTY)) return null;
    this.ctl[0] = c & 3;
    return this.frames[c & 3].slice();
  }

  /** Reader side (fallback): accept a frame received by postMessage. */
  ingest(frame: Float64Array): void {
    this.frames[this.back].set(frame.subarray(0, this.size));
    this.publish();
  }
}

/** A small shared Int32 + Float64 block (the clock). */
export interface BlockInit {
  kind: 'block';
  i32: ArrayBuffer | SharedArrayBuffer;
  f64: ArrayBuffer | SharedArrayBuffer;
  shared: boolean;
}

export class SharedBlock {
  readonly i32: Int32Array;
  readonly f64: Float64Array;
  readonly shared: boolean;
  constructor(nI32: number, nF64: number, shared = hasSharedMemory(), init?: BlockInit) {
    this.shared = shared;
    this.i32 = new Int32Array(init?.i32 ?? makeBuffer(nI32 * 4, shared));
    this.f64 = new Float64Array(init?.f64 ?? makeBuffer(nF64 * 8, shared));
  }
  static from(init: BlockInit): SharedBlock {
    return new SharedBlock(0, 0, init.shared, init);
  }
  toInit(): BlockInit {
    return { kind: 'block', i32: this.i32.buffer, f64: this.f64.buffer, shared: this.shared };
  }
  load(i: number): number {
    return this.shared ? Atomics.load(this.i32, i) : this.i32[i];
  }
  store(i: number, v: number): void {
    if (this.shared) Atomics.store(this.i32, i, v);
    else this.i32[i] = v;
  }
  /** Seqlock write of the f64 block (single writer). `seqSlot` is an i32 index. */
  writeF64(seqSlot: number, values: ArrayLike<number>): void {
    const s = this.load(seqSlot);
    this.store(seqSlot, s + 1);
    for (let i = 0; i < values.length; i++) this.f64[i] = values[i];
    this.store(seqSlot, s + 2);
  }
  /** Seqlock read into `out`; returns false if it couldn't get a consistent copy. */
  readF64(seqSlot: number, out: Float64Array | number[]): boolean {
    for (let tries = 0; tries < 4; tries++) {
      const a = this.load(seqSlot);
      if (a & 1) continue;
      for (let i = 0; i < out.length; i++) out[i] = this.f64[i];
      if (this.load(seqSlot) === a) return true;
    }
    return false;
  }
}
