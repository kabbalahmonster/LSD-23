/**
 * Ring-backed implementations of RequestWriter and FlashWriter, plus decoders for the consumer side.
 * Offline renders can implement RequestWriter directly against a chip instead.
 */
import { Op, REQ_SLOT, RF, EVT_SLOT, EF, Evt } from './protocol';
import type { RequestWriter, FlashWriter } from './sim-contract';
import type { Role, Tier } from './types';
import type { SpscRing } from './channels';

export class RingRequestWriter implements RequestWriter {
  constructor(private ring: SpscRing) {}
  /** Count of requests dropped because the ring was full. */
  dropped = 0;

  private put(op: number, time: number, id: number, f0 = 0, f1 = 0, f2 = 0, f3 = 0, f4 = 0, f5 = 0, f6 = 0, f7 = 0, f8 = 0): void {
    const o = this.ring.beginWrite();
    if (o < 0) {
      this.dropped++;
      return;
    }
    const d = this.ring.data;
    d[o + RF.op] = op;
    d[o + RF.time] = time;
    d[o + RF.id] = id;
    const a = o + RF.a;
    d[a] = f0;
    d[a + 1] = f1;
    d[a + 2] = f2;
    d[a + 3] = f3;
    d[a + 4] = f4;
    d[a + 5] = f5;
    d[a + 6] = f6;
    d[a + 7] = f7;
    d[a + 8] = f8;
    this.ring.commitWrite();
  }

  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket = 0): void {
    this.put(Op.claim, time, id, tier, priority, role, keeper ? 1 : 0, visitor ? 1 : 0, 0, socket);
  }
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul = 1, attackSoft = 0): void {
    this.put(Op.strike, time, id, role, pitchHz, strength, pan, echo ? 1 : 0, decayMul, attackSoft);
  }
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide = 0): void {
    this.put(Op.sustain, time, id, pitchHz, level, harshness, pan, glide);
  }
  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void {
    this.put(Op.couple, time, idA, idB, depth, durationS);
  }
  release(time: number, id: number): void {
    this.put(Op.release, time, id);
  }
  setLevel(time: number, roleBus: number, level: number, muted: boolean): void {
    this.put(Op.setLevel, time, -1, roleBus, level, muted ? 1 : 0);
  }
  system(time: number, op: number, id: number, ...f: number[]): void {
    this.put(op, time, id, f[0] ?? 0, f[1] ?? 0, f[2] ?? 0, f[3] ?? 0, f[4] ?? 0, f[5] ?? 0, f[6] ?? 0, f[7] ?? 0, f[8] ?? 0);
  }
}

/** Writes the same event into one or more event rings (renderer, main). */
export class RingFlashWriter implements FlashWriter {
  constructor(private rings: SpscRing[]) {}
  event(type: number, time: number, x: number, y: number, strength: number, id: number, a: number, b: number, role = -1, kind = -1): void {
    for (const ring of this.rings) {
      const o = ring.beginWrite();
      if (o < 0) continue;
      const d = ring.data;
      d[o + EF.type] = type;
      d[o + EF.time] = time;
      d[o + EF.x] = x;
      d[o + EF.y] = y;
      d[o + EF.strength] = strength;
      d[o + EF.id] = id;
      d[o + EF.role] = role;
      d[o + EF.kind] = kind;
      d[o + EF.a] = a;
      d[o + EF.b] = b;
      ring.commitWrite();
    }
  }
  flash(time: number, id: number, role: Role, strength: number, x: number, y: number): void {
    this.event(Evt.flash, time, x, y, strength, id, 0, 0, role);
  }
}

export const REQ_RECORD = REQ_SLOT;
export const EVT_RECORD = EVT_SLOT;
