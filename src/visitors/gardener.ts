/**
 * The Gardener (12): a process spawning child processes, forever (18). Its mind is an L-system with
 * a two-rule grammar, read by a turtle into branch segments. It plants one temporary String per bar
 * along them (Intent.createString, so they're Flag.Temporary and the player outranks them), at most
 * 8, parents before children, so a tuned structure grows. It stays until pruned or 32 bars pass.
 *
 * Sound: each bar it plays its Strings as an arpeggio in eighths (Intent.strikeObject on its own
 * Strings, which share its Medium claim), so the more branches, the busier the figure. Your rings
 * and Sparks pluck them too.
 *
 * Prune a branch (delete one of its Strings) and everything grown from it withers; prune the first
 * and it goes. Feed it (throw Sparks at it) and it grows an extra String at once.
 */
import { Kind, LIMITS } from '../core/types';
import { Intent } from '../core/protocol';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

/** The grammars it may grow by (axiom X). F draws a branch, + and − turn, [ ] branch off. */
export const GRAMMARS: readonly { X: string; F: string }[] = [
  { X: 'F[+X][-X]', F: 'F' },
  { X: 'F[+X]F[-X]', F: 'F' },
  { X: 'F[-X][+X]X', F: 'F' },
];

/** Expand the axiom `n` times with a two-rule grammar. */
export function expand(g: { X: string; F: string }, n: number, cap = 400): string {
  let s = 'X';
  for (let i = 0; i < n; i++) {
    let o = '';
    for (const c of s) {
      o += c === 'X' ? g.X : c === 'F' ? g.F : c;
      if (o.length > cap) break;
    }
    s = o;
    if (s.length > cap) break;
  }
  return s;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  parent: number;
  depth: number;
}

/**
 * Read an L-system string with a turtle from (x, y) heading `a` (rad). Lengths shrink 0.8× per
 * depth; turns are ±angle with jitter from `u` (0..1 draws). Segments in planting order: by depth,
 * then turtle order, so parents always come first.
 */
export function turtle(s: string, x: number, y: number, a: number, len: number, angle: number, jitter: number, u: () => number, max = 16): Segment[] {
  const out: Segment[] = [];
  const stack: { x: number; y: number; a: number; d: number; p: number }[] = [];
  let d = 0;
  let p = -1;
  for (const c of s) {
    if (c === 'F') {
      const l = len * Math.pow(0.8, d);
      const nx = x + Math.cos(a) * l;
      const ny = y + Math.sin(a) * l;
      out.push({ x1: x, y1: y, x2: nx, y2: ny, parent: p, depth: d });
      p = out.length - 1;
      x = nx;
      y = ny;
      if (out.length >= max * 4) break;
    } else if (c === '+') a += angle + (u() - 0.5) * 2 * jitter;
    else if (c === '-') a -= angle + (u() - 0.5) * 2 * jitter;
    else if (c === '[') {
      stack.push({ x, y, a, d, p });
      d++;
    } else if (c === ']') {
      const t = stack.pop();
      if (t) ({ x, y, a, d, p } = t);
    }
  }
  // Planting order: depth, then turtle order (stable); parents re-indexed.
  const order = out.map((_, i) => i).sort((i, j) => out[i].depth - out[j].depth || i - j);
  const where = new Map<number, number>();
  order.forEach((o, k) => where.set(o, k));
  return order.slice(0, max).map((o) => ({ ...out[o], parent: out[o].parent >= 0 ? (where.get(out[o].parent) ?? -1) : -1 }));
}

export class Gardener extends VisitorBase {
  /** The plan (planting order) and what grew: String id, −1 not yet, −2 pruned or skipped. */
  plan: Segment[] = [];
  readonly grown: number[] = [];
  private planted = 0;
  private pendingSeg = -1;
  private pendingAt = 0;
  private extra = 0;
  private started = false;
  private lastArpBar = -1;

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Gardener, source, body, seed, [VT.gardenerStayBars, VT.gardenerStayBars]);
    body.radius = VT.gardenerRadius;
  }

  /** Strings it holds now. */
  get strings(): number[] {
    return this.grown.filter((id) => id >= 0);
  }

  protected override arrived(): void {
    if (this.leaving) return;
    if (!this.plan.length) this.makePlan();
    this.setState(VState.Growing);
    this.body.trappable = true;
  }

  /** Seed the plan where it landed, heading for the open middle. */
  private makePlan(): void {
    const w = this.host.world;
    const g = GRAMMARS[Math.floor(this.rng.next() * GRAMMARS.length) % GRAMMARS.length];
    const a = Math.atan2(-this.by, -this.bx) + this.rng.range(-0.4, 0.4);
    const len = this.rng.range(VT.segment[0], VT.segment[1]);
    const segs = turtle(expand(g, 4), this.bx, this.by, a, len, VT.branchAngle, VT.branchJitter, () => this.rng.next(), 12);
    const hw = w.w / 2 - 0.03;
    const hh = w.h / 2 - 0.03;
    const inside = (x: number, y: number) => Math.abs(x) <= hw && Math.abs(y) <= hh;
    this.plan = segs;
    this.grown.length = 0;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const ok = inside(s.x2, s.y2) && !this.nearVoid(s.x2, s.y2, 0.05) && (s.parent < 0 || this.grown[s.parent] !== -2);
      this.grown.push(ok ? -1 : -2);
    }
  }

  private nextSeg(): number {
    for (let i = 0; i < this.plan.length; i++) {
      if (this.grown[i] !== -1) continue;
      const p = this.plan[i].parent;
      if (p >= 0 && this.grown[p] < 0) continue; // its parent hasn't grown (or was pruned)
      return i;
    }
    return -1;
  }

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    if (!this.plan.length) this.makePlan();
    const t = s.t1;
    const tr = this.tr;
    if (this.pendingSeg >= 0 && t - this.pendingAt > 0.5 * tr.sampleRate) {
      // Refused (the Strings are full of the player's): try again next bar.
      this.pendingSeg = -1;
    }
    if (s.calm) return;
    const grow = (s.newBar && this.started) || !this.started || this.extra > 0;
    if (grow && this.pendingSeg < 0 && this.planted < VT.maxStrings && this.room()) {
      const i = this.nextSeg();
      if (i >= 0) {
        const g = this.plan[i];
        this.send(Intent.createString, t, [g.x1, g.y1, g.x2, g.y2]);
        this.pendingSeg = i;
        this.pendingAt = t;
        this.started = true;
        if (this.extra > 0 && !s.newBar) this.extra--;
      } else if (this.planted === 0 && this.started) this.leave();
    }
    // The arpeggio: the next bar's eighths, sent a bar ahead so they land on the grid.
    if (s.newBar && s.bar !== this.lastArpBar) {
      this.lastArpBar = s.bar;
      this.arpeggio(s.bar + 1);
    }
    this.body.vtarget = this.newest();
    this.body.vaux = this.planted;
    this.body.vaux2 = this.plan.length;
  }

  /** A String fits without evicting one (it would evict its own oldest temporary: its root). */
  private room(): boolean {
    let n = 0;
    this.host.world.forEach((m) => {
      if (m.kind === Kind.String) n++;
    });
    return n < LIMITS.string;
  }

  private newest(): number {
    for (let i = this.grown.length - 1; i >= 0; i--) if (this.grown[i] >= 0) return this.grown[i];
    return -1;
  }

  /** Up and back down its Strings, in planting order: one note per String, then a turn more as it grows. */
  private arpeggio(bar: number): void {
    const ids = this.strings;
    if (!ids.length) return;
    const tr = this.tr;
    const slots = tr.beatsPerBar * 2;
    const n = Math.min(slots, ids.length + Math.floor(ids.length / 2));
    const order: number[] = [];
    for (let i = 0; i < ids.length; i++) order.push(ids[i]);
    for (let i = ids.length - 2; i > 0; i--) order.push(ids[i]);
    const b0 = bar * tr.beatsPerBar;
    const step = slots / Math.max(1, n);
    for (let k = 0; k < n; k++) {
      const at = tr.sampleAtBeat(b0 + (Math.floor(k * step) * 0.5));
      const st = this.rng.range(VT.arpStrength[0], VT.arpStrength[1]) * (0.7 + 0.3 * this.mood);
      this.send(Intent.strikeObject, at, [order[k % order.length], st]);
    }
  }

  override onPlanted(id: number, kind: number): void {
    if (kind !== Kind.String || this.pendingSeg < 0) return;
    const i = this.pendingSeg;
    this.pendingSeg = -1;
    this.grown[i] = id;
    this.planted++;
    // Sit at the new tip.
    const g = this.plan[i];
    this.moveTo(this.clampInside(g.x2, this.host.world.w / 2), this.clampInside(g.y2, this.host.world.h / 2), 0.4);
  }

  override onMatterDied(id: number): void {
    const i = this.grown.indexOf(id);
    if (i < 0) return;
    this.planted = Math.max(0, this.planted - 1);
    this.prune(i);
    if (i === 0 && !this.leaving) this.leave();
  }

  /** Branch `i` is gone: so is everything grown from it. */
  private prune(i: number): void {
    this.grown[i] = -2;
    for (let j = 0; j < this.plan.length; j++) {
      if (this.plan[j].parent !== i || this.grown[j] === -2) continue;
      const id = this.grown[j];
      this.grown[j] = -2;
      if (id >= 0) {
        this.planted = Math.max(0, this.planted - 1);
        this.send(Intent.deleteObject, -1, [id, 0, 0]);
      }
      this.prune(j);
    }
  }

  protected override onFed(): void {
    this.extra++;
  }

  protected override onStartle(): void {
    // Hops back to its root, then carries on.
    const g = this.plan[0];
    if (g) this.moveTo(g.x1, g.y1, 0.2);
  }

  protected override onDropped(_time: number): void {
    this.setState(VState.Growing);
  }

  protected override onLeave(): void {
    // Its Strings wither with it (they're its own temporary matter; the player's are never touched).
    for (let i = 0; i < this.grown.length; i++) {
      const id = this.grown[i];
      if (id >= 0) this.send(Intent.deleteObject, -1, [id, 0, 0]);
      if (id !== -2) this.grown[i] = -2;
    }
    this.planted = 0;
    this.pendingSeg = -1; // a String still on its way is taken back by the director when it lands
  }
}
