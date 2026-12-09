/**
 * Offline renderer (Node, tests, Combo Crawler): the same SocketHost the worklet runs, on local
 * (non-shared) channels and a local Working Memory, rendered faster than real time.
 *
 *   const r = new OfflineRenderer();
 *   r.writer.claim(0, 7, Tier.Keeper, 1, Role.Kick, true, false);
 *   r.writer.strike(0, 7, Role.Kick, 55, 1, 0, false);
 *   const { left, right } = r.render(2);   // seconds
 *
 * `writer` implements RequestWriter: requests are queued in time order (any order of writing is
 * fine) and fed through the real Note ring just ahead of the render position, so sample-accurate
 * splitting is exercised exactly as live.
 */
import { createChannels, type Channels } from '../app/channels';
import { WorkingMemory, type RomInstaller } from '../memory/working-memory';
import { installLawDefaults } from '../memory/tables';
import { installHalcyon } from '../chips/sound/halcyon/kit';
import { Op, REQ_SLOT, RF, TF } from '../core/protocol';
import type { RequestWriter } from '../core/sim-contract';
import type { Role, Tier } from '../core/types';
import { SocketHost, type SocketHostOptions } from './socket-host';
import { QUANTUM } from './quantum';

export interface OfflineOptions {
  sampleRate?: number;
  seed?: number;
  /** ROM installers (default: law defaults + Halcyon in half A). */
  installers?: RomInstaller[];
  phoneMode?: boolean;
  /** Master volume (default 1 offline, so renders measure the limiter output directly). */
  volume?: number;
  now?: () => number;
  host?: Partial<SocketHostOptions>;
}

/** Queues requests in time order and feeds them to the host's Note ring as rendering advances. */
export class QueuedRequestWriter implements RequestWriter {
  private readonly q: Float64Array[] = [];
  private head = 0;
  constructor(private readonly ring: Channels['notes']) {}

  private put(op: number, time: number, id: number, f: ArrayLike<number>): void {
    const r = new Float64Array(REQ_SLOT);
    r[RF.op] = op;
    r[RF.time] = time;
    r[RF.id] = id;
    for (let i = 0; i < f.length && i < 9; i++) r[RF.a + i] = f[i];
    // Insert keeping time order (stable).
    let i = this.q.length;
    while (i > this.head && this.q[i - 1][RF.time] > time) i--;
    this.q.splice(i, 0, r);
  }

  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket = 0): void {
    this.put(Op.claim, time, id, [tier, priority, role, keeper ? 1 : 0, visitor ? 1 : 0, 0, socket]);
  }
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul = 1, attackSoft = 0): void {
    this.put(Op.strike, time, id, [role, pitchHz, strength, pan, echo ? 1 : 0, decayMul, attackSoft]);
  }
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide = 0): void {
    this.put(Op.sustain, time, id, [pitchHz, level, harshness, pan, glide]);
  }
  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void {
    this.put(Op.couple, time, idA, [idB, depth, durationS]);
  }
  release(time: number, id: number): void {
    this.put(Op.release, time, id, []);
  }
  setLevel(time: number, roleBus: number, level: number, muted: boolean): void {
    this.put(Op.setLevel, time, -1, [roleBus, level, muted ? 1 : 0]);
  }
  system(time: number, op: number, id: number, ...fields: number[]): void {
    this.put(op, time, id, fields);
  }

  /** Move every queued request due before `until` into the ring. */
  feed(until: number): void {
    while (this.head < this.q.length && this.q[this.head][RF.time] < until) {
      if (!this.ring.push(this.q[this.head])) return;
      this.head++;
    }
    if (this.head > 4096) {
      this.q.splice(0, this.head);
      this.head = 0;
    }
  }

  get pending(): number {
    return this.q.length - this.head;
  }
}

export class OfflineRenderer {
  readonly sampleRate: number;
  readonly wm: WorkingMemory;
  readonly channels: Channels;
  readonly host: SocketHost;
  readonly writer: QueuedRequestWriter;
  private readonly ql = new Float32Array(QUANTUM);
  private readonly qr = new Float32Array(QUANTUM);
  /** Called after every quantum (scripts, meters). */
  onQuantum: ((r: OfflineRenderer) => void) | null = null;

  constructor(o: OfflineOptions = {}) {
    this.sampleRate = o.sampleRate ?? 48000;
    this.wm = WorkingMemory.create(o.installers ?? [installLawDefaults, (rom) => installHalcyon(rom, 0)], false, o.seed ?? 23);
    this.channels = createChannels(false);
    this.host = new SocketHost({
      sampleRate: this.sampleRate,
      channels: this.channels,
      mem: this.wm.mem,
      poked: this.wm.poked,
      seed: o.seed ?? 23,
      volume: o.volume ?? 1,
      phoneMode: o.phoneMode ?? false,
      now: o.now,
      ...o.host,
    });
    this.writer = new QueuedRequestWriter(this.channels.notes);
  }

  /** Current render position (frames). */
  get frame(): number {
    return this.host.frame;
  }

  /** Seconds → frames. */
  at(seconds: number): number {
    return Math.round(seconds * this.sampleRate);
  }

  /** A Contact Tick (Touch ring), played on the next quantum. */
  touch(strength: number, pan: number, kind = 0): void {
    const o = this.channels.touch.beginWrite();
    if (o < 0) return;
    const d = this.channels.touch.data;
    d[o + TF.strength] = strength;
    d[o + TF.pan] = pan;
    d[o + TF.kind] = kind;
    d[o + TF.reserved] = 0;
    this.channels.touch.commitWrite();
  }

  /** Render `frames` into the given arrays at `offset`. */
  renderInto(left: Float32Array, right: Float32Array, offset: number, frames: number): void {
    let done = 0;
    while (done < frames) {
      const n = Math.min(QUANTUM, frames - done);
      this.writer.feed(this.host.frame + n);
      this.host.processQuantum(this.ql, this.qr, n);
      left.set(this.ql.subarray(0, n), offset + done);
      right.set(this.qr.subarray(0, n), offset + done);
      done += n;
      if (this.onQuantum) this.onQuantum(this);
    }
  }

  /** Render `seconds` and return the stereo output. */
  render(seconds: number): { left: Float32Array; right: Float32Array } {
    const frames = Math.round(seconds * this.sampleRate);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    this.renderInto(left, right, 0, frames);
    return { left, right };
  }
}

// ───────────── analysis helpers (tests, crawler, lab) ─────────────

/** Integrated K-weighted loudness of a stereo buffer (ungated, LUFS-ish). */
export function loudnessLufs(left: Float32Array, right: Float32Array, sampleRate: number, start = 0, end = left.length): number {
  const k = kFilter(sampleRate);
  let acc = 0;
  for (const buf of [left, right]) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, z1 = 0, z2 = 0;
    for (let i = start; i < end; i++) {
      const x = buf[i];
      const y = k[0] * x + k[1] * x1 + k[2] * x2 - k[3] * y1 - k[4] * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      const z = y - 2 * u1 + u2 - k[5] * z1 - k[6] * z2;
      u2 = u1; u1 = y; z2 = z1; z1 = z;
      acc += z * z;
    }
  }
  const ms = acc / Math.max(1, end - start);
  return ms > 1e-12 ? -0.691 + 10 * Math.log10(ms) : -120;
}

function kFilter(sr: number): number[] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  return [...s, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
}

/** Peak |sample| and whether any sample is non-finite. */
export function scan(left: Float32Array, right: Float32Array): { peak: number; nonFinite: number } {
  let peak = 0;
  let nonFinite = 0;
  for (const b of [left, right]) {
    for (let i = 0; i < b.length; i++) {
      const v = b[i];
      if (!Number.isFinite(v)) nonFinite++;
      else if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  return { peak, nonFinite };
}

/** FNV-1a hash of a render quantised to 16 bits (golden renders). */
export function hashRender(left: Float32Array, right: Float32Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < left.length; i++) {
    for (const v of [left[i], right[i]]) {
      const q = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 0xffff;
      h ^= q & 255;
      h = Math.imul(h, 0x01000193);
      h ^= q >> 8;
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export { encodeWav } from './wav';
