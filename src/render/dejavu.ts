/**
 * Déjà vu light (13 §Five stages: "The last bar of sound replays, with the matching light, then the
 * world carries on as if nothing happened"; protocol Evt.dejaVu, SH.dejaVuTime).
 *
 * The renderer keeps the last bar (and a bit) of what it showed: the world at the audible time,
 * sampled into a preallocated ring of Float32 snapshots, plus the events that fired. On Evt.dejaVu at
 * time T (a = bar length in samples) it replays, for one bar, the world as it was one bar earlier,
 * drawn by a second instance of the installed chip and laid over the live picture, slightly ghosted.
 *
 * Allocation-free after construction. ~2.7 MB (Float32) for 128 slots.
 */
import { SH, SNAP_SIZE, EVT_SLOT, EF } from '../core/protocol';
import { lerpSnapshot } from './snapshots';

export const DEJAVU_SLOTS = 128;
const EVT_CAP = 768;

export class DejaVuRing {
  private readonly slots: Float32Array[] = [];
  private readonly times = new Float64Array(DEJAVU_SLOTS);
  private head = -1;
  private count = 0;
  private lastT = -Infinity;
  private readonly a = new Float64Array(SNAP_SIZE);
  private readonly b = new Float64Array(SNAP_SIZE);
  private readonly ev = new Float64Array(EVT_CAP * EVT_SLOT);
  private evHead = 0;
  private evCount = 0;
  /** Replay window: [start, start + len) in samples; len 0 = idle. */
  start = 0;
  len = 0;
  private lastGhostT = -Infinity;
  /** Fired events for the ghost this frame (FiredEvents layout). */
  readonly fired = { count: 0, data: new Float64Array(64 * EVT_SLOT) };

  constructor() {
    for (let i = 0; i < DEJAVU_SLOTS; i++) this.slots.push(new Float32Array(SNAP_SIZE));
  }

  /** Bar length in samples from a snapshot. */
  static barSamples(snap: Float64Array): number {
    const bpm = snap[SH.bpm] > 0 ? snap[SH.bpm] : 120;
    const bpb = snap[SH.beatsPerBar] > 0 ? snap[SH.beatsPerBar] : 4;
    const sr = snap[SH.sampleRate] > 0 ? snap[SH.sampleRate] : 48000;
    return (60 / bpm) * bpb * sr;
  }

  /** Record the shown world at audible sample `t` (call every frame; it thins itself to the ring). */
  record(snap: Float64Array, t: number): void {
    if (!Number.isFinite(t)) return;
    if (t < this.lastT) this.reset();
    // Cover 1.25 bars with the slots we have (never more often than every frame).
    const gap = (DejaVuRing.barSamples(snap) * 1.25) / DEJAVU_SLOTS;
    if (t - this.lastT < gap) return;
    this.lastT = t;
    this.head = (this.head + 1) % DEJAVU_SLOTS;
    const s = this.slots[this.head];
    const used = Math.min(SNAP_SIZE, snap.length);
    for (let i = 0; i < used; i++) s[i] = snap[i];
    this.times[this.head] = t;
    if (this.count < DEJAVU_SLOTS) this.count++;
  }

  /** Record events as they fire (their own times). */
  recordEvents(data: Float64Array, count: number): void {
    for (let k = 0; k < count; k++) {
      const o = this.evHead * EVT_SLOT;
      for (let j = 0; j < EVT_SLOT; j++) this.ev[o + j] = data[k * EVT_SLOT + j];
      this.evHead = (this.evHead + 1) % EVT_CAP;
      if (this.evCount < EVT_CAP) this.evCount++;
    }
  }

  reset(): void {
    this.head = -1;
    this.count = 0;
    this.lastT = -Infinity;
    this.evCount = 0;
    this.len = 0;
  }

  /** Oldest and newest recorded times (−1 if empty). */
  span(): [number, number] {
    if (this.count === 0) return [-1, -1];
    const oldest = (this.head - this.count + 1 + DEJAVU_SLOTS) % DEJAVU_SLOTS;
    return [this.times[oldest], this.times[this.head]];
  }

  /** Begin a replay at sample `start` for `len` samples. */
  trigger(start: number, len: number): void {
    this.start = start;
    this.len = len > 0 ? len : 0;
    this.lastGhostT = -Infinity;
  }

  /** 0..1 strength of the ghost at audible time t (fades in and out), 0 when idle. */
  strength(t: number): number {
    if (!(this.len > 0) || !Number.isFinite(t)) return 0;
    const u = (t - this.start) / this.len;
    if (u < 0) return 0;
    if (u >= 1) {
      this.len = 0;
      return 0;
    }
    return Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.18);
  }

  /**
   * The world one bar ago (relative to t) into `out`, and the ghost's fired events into `fired`.
   * Returns false if the ring doesn't reach back that far.
   */
  ghostAt(t: number, out: Float64Array): boolean {
    const g = t - this.len;
    this.fired.count = 0;
    if (this.count === 0) return false;
    // Find the newest slot with time ≤ g.
    let k = -1;
    for (let j = 0; j < this.count; j++) {
      const idx = (this.head - j + DEJAVU_SLOTS) % DEJAVU_SLOTS;
      if (this.times[idx] <= g) {
        k = idx;
        break;
      }
    }
    if (k < 0) return false;
    const next = (k + 1) % DEJAVU_SLOTS;
    const sa = this.slots[k];
    for (let i = 0; i < SNAP_SIZE; i++) this.a[i] = sa[i];
    this.a[SH.time] = this.times[k];
    if (k !== this.head) {
      const sb = this.slots[next];
      for (let i = 0; i < SNAP_SIZE; i++) this.b[i] = sb[i];
      const ta = this.times[k];
      const tb = this.times[next];
      this.b[SH.time] = tb;
      lerpSnapshot(this.a, this.b, tb > ta ? Math.min(1, (g - ta) / (tb - ta)) : 1, out);
    } else out.set(this.a);
    out[SH.time] = g;
    // Events from the bar before, as the ghost reaches them.
    const from = this.lastGhostT === -Infinity ? g - 1 : this.lastGhostT;
    this.lastGhostT = g;
    const cap = this.fired.data.length / EVT_SLOT;
    for (let j = 0; j < this.evCount && this.fired.count < cap; j++) {
      const o = ((this.evHead - this.evCount + j + EVT_CAP) % EVT_CAP) * EVT_SLOT;
      const et = this.ev[o + EF.time];
      if (et > from && et <= g) {
        const d = this.fired.count * EVT_SLOT;
        for (let q = 0; q < EVT_SLOT; q++) this.fired.data[d + q] = this.ev[o + q];
        this.fired.count++;
      }
    }
    return true;
  }
}
