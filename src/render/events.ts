/**
 * Renderer-side event queue. The Sim writes world events and Deferred Flashes into `eventsRender`
 * ahead of time; each one fires when the AUDIBLE time reaches its `time` (so light lands with sound).
 */
import { EF, EVT_SLOT, VF, RH, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../core/protocol';
import type { SpscRing } from '../core/channels';
import type { FiredEvents, VoiceLookup } from '../chips/video/types';

export const PENDING_CAP = 2048;
/** Events further ahead than this are treated as clock trouble and fire anyway after this long. */
export const MAX_WAIT_S = 4;

export class EventQueue {
  private readonly pending = new Float64Array(PENDING_CAP * EVT_SLOT);
  /** Wall time each pending event was received (for MAX_WAIT_S). */
  private readonly received = new Float64Array(PENDING_CAP);
  private count = 0;
  readonly fired: FiredEvents = { count: 0, data: new Float64Array(PENDING_CAP * EVT_SLOT) };
  dropped = 0;

  /** Move everything from the ring into the pending list. */
  drain(ring: SpscRing, wall: number): void {
    for (;;) {
      const o = ring.peek();
      if (o < 0) break;
      if (this.count < PENDING_CAP) {
        this.pending.set(ring.data.subarray(o, o + EVT_SLOT), this.count * EVT_SLOT);
        this.received[this.count] = wall;
        this.count++;
      } else this.dropped++;
      ring.release();
    }
  }

  /** Push one record directly (fallback transport, tests). */
  push(rec: ArrayLike<number>, wall: number): void {
    if (this.count >= PENDING_CAP) {
      this.dropped++;
      return;
    }
    for (let i = 0; i < EVT_SLOT; i++) this.pending[this.count * EVT_SLOT + i] = rec[i] ?? 0;
    this.received[this.count] = wall;
    this.count++;
  }

  /**
   * Fire everything due at audible sample `now` (NaN: no audio clock — fire immediately).
   * Fired records are in `fired` (in arrival order) until the next call.
   */
  fire(now: number, wall: number): FiredEvents {
    const f = this.fired;
    f.count = 0;
    let w = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i * EVT_SLOT;
      const t = this.pending[o + EF.time];
      const due = Number.isNaN(now) || t < 0 || t <= now || wall - this.received[i] > MAX_WAIT_S;
      if (due) {
        f.data.set(this.pending.subarray(o, o + EVT_SLOT), f.count * EVT_SLOT);
        f.count++;
      } else {
        if (w !== i) {
          this.pending.copyWithin(w * EVT_SLOT, o, o + EVT_SLOT);
          this.received[w] = this.received[i];
        }
        w++;
      }
    }
    this.count = w;
    return f;
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
  }
}

/** Object id → voice record offset in the Chip Report. Rebuilt when the report changes. */
export class VoiceMap implements VoiceLookup {
  private readonly map = new Map<number, number>();
  private report: Float64Array | null = null;
  private seq = NaN;

  update(report: Float64Array | null): void {
    if (!report) {
      this.map.clear();
      this.report = null;
      return;
    }
    const seq = report[RH.seq];
    if (report === this.report && seq === this.seq) return;
    this.report = report;
    this.seq = seq;
    this.map.clear();
    const n = Math.min(REPORT_MAX_VOICES, report[RH.voiceCount] | 0);
    for (let v = 0; v < n; v++) {
      const o = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
      this.map.set(report[o + VF.id], o);
    }
  }

  get(id: number): number {
    return this.map.get(id) ?? -1;
  }
}
