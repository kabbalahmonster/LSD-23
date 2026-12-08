/**
 * Audible time on the render thread (20-system-spec.md §2 Timing, step 4; rule 3: audio is the master).
 *
 * Main writes a sync point into the clock block's Float64 seqlock (CKF): the performance-absolute ms
 * of the sync and the audible frame at that moment (what is coming out of the speaker, so it already
 * includes the output latency). The renderer extrapolates from it with its own performance clock:
 *
 *   audible(now) = audibleFrame + (now − perfMs) × sampleRate / 1000      while audio runs
 *   audible(now) = audibleFrame                                            while suspended (time stops)
 *
 * Visuals never drive time: this only reads the block.
 */
import { CK, CKF, CLOCK_F64 } from '../core/protocol';
import type { SharedBlock } from '../core/channels';

/** Pure: audible sample time from a sync block copy. NaN when there is no sync yet. */
export function audibleSampleAt(sync: ArrayLike<number>, nowAbsMs: number, running: boolean): number {
  const perf = sync[CKF.perfMs];
  const sr = sync[CKF.sampleRate];
  if (!(perf > 0) || !(sr > 0)) return NaN;
  const base = sync[CKF.audibleFrame];
  if (!running) return base;
  return base + ((nowAbsMs - perf) * sr) / 1000;
}

/** Performance-absolute now (same clock on every thread). */
export function perfAbsNow(): number {
  return performance.timeOrigin + performance.now();
}

export class AudibleClock {
  private readonly sync = new Float64Array(CLOCK_F64);
  private readonly tmp = new Float64Array(CLOCK_F64);
  private last = NaN;
  /** Sample rate from the last good sync (48 kHz until known; never assumed for timing). */
  sampleRate = 48000;
  latencyFrames = 0;
  running = false;
  /** True once a sync point has been seen. */
  valid = false;

  constructor(private block: SharedBlock | null) {}

  setBlock(block: SharedBlock): void {
    this.block = block;
  }

  /** Audible sample time now, or NaN before audio exists. Monotonic apart from real resets. */
  now(nowAbsMs = perfAbsNow()): number {
    const b = this.block;
    if (!b) return NaN;
    if (b.readF64(CK.seq, this.tmp)) this.sync.set(this.tmp);
    this.running = b.load(CK.running) === 1;
    const t = audibleSampleAt(this.sync, nowAbsMs, this.running);
    if (Number.isNaN(t)) return NaN;
    this.valid = true;
    this.sampleRate = this.sync[CKF.sampleRate];
    this.latencyFrames = this.sync[CKF.latencyFrames];
    // Small backwards steps come from re-syncs (jitter) — hold still rather than run backwards.
    // A big jump back (> 50 ms) is a real reset and is accepted.
    if (!Number.isNaN(this.last) && t < this.last && this.last - t < this.sampleRate * 0.05) return this.last;
    this.last = t;
    return t;
  }
}
