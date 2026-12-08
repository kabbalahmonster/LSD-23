/**
 * Pooled World Event queue. Events are collected during a step (in any order), then sorted by
 * exact sample time (stable) and dispatched. Nothing allocates after warm-up.
 */
import type { WorldEvent } from '../core/sim-contract';
import type { Kind } from '../core/types';

export class EventQueue {
  private pool: WorldEvent[] = [];
  private order: WorldEvent[] = [];
  count = 0;
  /** Events dropped because the queue was full this step. */
  dropped = 0;
  constructor(private readonly capacity = 2048) {
    for (let i = 0; i < 256; i++) this.pool.push(EventQueue.blank());
  }
  private static blank(): WorldEvent {
    return { type: 0, time: 0, id: -1, other: -1, x: 0, y: 0, strength: 0, kind: 0 as Kind, a: 0, b: 0 };
  }
  push(type: number, time: number, id: number, other: number, x: number, y: number, strength: number, kind: number, a = 0, b = 0): void {
    if (this.count >= this.capacity) {
      this.dropped++;
      return;
    }
    if (this.count >= this.pool.length) this.pool.push(EventQueue.blank());
    const e = this.pool[this.count];
    e.type = type;
    e.time = time;
    e.id = id;
    e.other = other;
    e.x = x;
    e.y = y;
    e.strength = strength;
    e.kind = kind as Kind;
    e.a = a;
    e.b = b;
    this.order[this.count] = e;
    this.count++;
  }
  /** Stable insertion sort by time (events per step are few and nearly sorted). */
  sort(): void {
    const o = this.order;
    for (let i = 1; i < this.count; i++) {
      const e = o[i];
      let j = i - 1;
      while (j >= 0 && o[j].time > e.time) {
        o[j + 1] = o[j];
        j--;
      }
      o[j + 1] = e;
    }
  }
  at(i: number): WorldEvent {
    return this.order[i];
  }
  clear(): void {
    this.count = 0;
  }
}
