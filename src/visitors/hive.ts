/**
 * The Hive (12): the substrate's own cellular logic, briefly visible (18). Its mind is a cellular
 * automaton: it colonises the first three Beat Rings of the anchor Pulsar as 16 cells each, and
 * each ring steps by Rule 110 once a bar (twice from Heat 0.5, four times from 0.8). A sweep goes
 * round once a bar; live cells tick as it crosses them, so the rings are a self-evolving step
 * pattern. It seeds the inner ring from the anchor pattern's kicks and the middle one from its
 * snares; a ring that dies is reseeded.
 *
 * Sound: on each step with a live cell it strikes its own body (its Medium hat claim) from that
 * cell, the inner ring loudest. Tap a cell to add or kill it; raise Heat to speed it up.
 *
 * No Pulsar on screen: it is its own centre. It sits on its spot (where it landed, or where it was
 * last dropped) with the rings round itself, and the snapshot's e3 is its own id, so every video
 * chip draws the cells round its body with no special case.
 */
import { Kind } from '../core/types';
import { ringSpacing } from '../core/units';
import { G, readStep } from '../governor/tables';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { markerAngle } from './surveyor';
import { STEPS, popcount } from './euclid';
import { VState, VT, Visitor } from './types';

const FULL = (1 << STEPS) - 1;
const RING_GAIN = [0.6, 0.45, 0.32];

/** One Rule 110 generation on a circular 16-cell ring (left neighbour = step − 1). */
export function rule110(cells: number): number {
  let out = 0;
  for (let i = 0; i < STEPS; i++) {
    const l = (cells >> ((i + STEPS - 1) % STEPS)) & 1;
    const c = (cells >> i) & 1;
    const r = (cells >> ((i + 1) % STEPS)) & 1;
    if ((110 >> ((l << 2) | (c << 1) | r)) & 1) out |= 1 << i;
  }
  return out & FULL;
}

/** Three 16-bit rings in one exact f64 (ring r step s = bit 16r + s), for the snapshot. */
export function packCells(c: readonly number[]): number {
  return (c[0] & FULL) + (c[1] & FULL) * 65536 + (c[2] & FULL) * 4294967296;
}
export function unpackCells(v: number, out: number[] = [0, 0, 0]): number[] {
  const x = Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  out[0] = x % 65536;
  out[1] = Math.floor(x / 65536) % 65536;
  out[2] = Math.floor(x / 4294967296) % 65536;
  return out;
}

export class Hive extends VisitorBase {
  readonly cells = [0, 0, 0];
  /** The Pulsar it colonises (−1: its own spot; the snapshot then carries its own id). */
  centre = -1;
  cx = 0;
  cy = 0;
  generations = 0;
  private dead = [0, 0, 0];
  private lastStep = -1;
  private seeded = false;
  private spotX = 0;
  private spotY = 0;

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Hive, source, body, seed, VT.hiveStay);
    body.radius = VT.hiveRadius;
  }

  /** Radius of ring r (0..2): the r+1th Beat Ring. */
  ringR(r: number): number {
    const tr = this.tr;
    return ringSpacing(tr.beatsPerBar, this.host.world.laws.timeMul) * (r + 1);
  }

  /** Where cell (r, s) is now. */
  cellPos(r: number, s: number, out: { x: number; y: number }): void {
    const a = markerAngle(s);
    const R = this.ringR(r);
    out.x = this.cx + Math.cos(a) * R;
    out.y = this.cy + Math.sin(a) * R;
  }

  private findCentre(): void {
    const w = this.host.world;
    let p = w.get(w.anchorId());
    if (!p || p.gone || p.kind !== Kind.Pulsar) {
      p = undefined;
      w.forEach((m) => {
        if (!p && m.kind === Kind.Pulsar && m.owner < 100) p = m as Body;
      });
    }
    if (p) {
      this.centre = p.id;
      this.cx = p.x;
      this.cy = p.y;
    } else {
      this.centre = -1;
      this.cx = this.spotX;
      this.cy = this.spotY;
    }
  }

  private seed(): void {
    const mem = this.host.mem;
    let k = 0;
    let sn = 0;
    for (let s = 0; s < STEPS; s++) {
      const v = readStep(mem, G.pattern, s);
      if (v & 1) k |= 1 << s;
      if (v & 2) sn |= 1 << s;
    }
    this.cells[0] = k || this.randomCells(3);
    this.cells[1] = sn || this.randomCells(2);
    this.cells[2] = this.randomCells(3);
    this.seeded = true;
  }

  private randomCells(n: number): number {
    let m = 0;
    for (let i = 0; i < n; i++) m |= 1 << Math.floor(this.rng.next() * STEPS);
    return m;
  }

  /** Step the rings one generation (dead rings come back after a while). */
  evolve(): void {
    this.generations++;
    for (let r = 0; r < 3; r++) {
      const c = rule110(this.cells[r]);
      if (c === 0) {
        if (++this.dead[r] >= VT.reseedAfter) {
          this.cells[r] = this.randomCells(2);
          this.dead[r] = 0;
        } else this.cells[r] = 0;
      } else {
        this.dead[r] = 0;
        this.cells[r] = c;
      }
    }
  }

  /** Generations per bar by Heat. */
  perBar(): number {
    const h = this.host.world.macros.heat;
    return h >= VT.heatFour ? 4 : h >= VT.heatTwo ? 2 : 1;
  }

  protected override arrived(): void {
    if (this.leaving) return;
    if (!this.seeded) {
      this.spotX = this.bx;
      this.spotY = this.by;
      this.seed();
    }
    this.setState(VState.Colonising);
    this.body.trappable = true;
  }

  private readonly tmp = { x: 0, y: 0 };

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    if (!this.seeded) this.arrived();
    this.findCentre();
    const t = s.t1;
    const tr = this.tr;
    const bpb = tr.beatsPerBar;
    const beat = tr.beatAt(t);
    const bar = Math.floor(beat / bpb);
    const inBar = beat - bar * bpb;
    const step = Math.floor((inBar / bpb) * STEPS + 1e-6) % STEPS;
    if (step !== this.lastStep) {
      this.lastStep = step;
      // Look one step ahead: evolve if a generation falls there, then tick its live cells.
      const next = (step + 1) % STEPS;
      const nextBar = next === 0 ? bar + 1 : bar;
      const every = STEPS / this.perBar();
      if (next % every === 0) this.evolve();
      const at = tr.sampleAtBeat(nextBar * bpb + (next / STEPS) * bpb);
      let inner = -1;
      let live = 0;
      for (let r = 2; r >= 0; r--) {
        if ((this.cells[r] >> next) & 1) {
          inner = r;
          live++;
        }
      }
      const dur = Math.max(0.02, ((at - t) / tr.sampleRate) * 0.8);
      if (inner >= 0 && !s.calm) this.strikeSelf(at, Math.min(0.85, RING_GAIN[inner] + 0.1 * (live - 1)) * (0.75 + 0.25 * this.mood));
      if (this.centre < 0) {
        // Its own centre: stay on the spot so the rings drawn round the body are where the cells are.
        this.tmp.x = this.spotX;
        this.tmp.y = this.spotY;
      } else this.cellPos(inner >= 0 ? inner : 1, next, this.tmp);
      if (this.tmp.x !== this.bx || this.tmp.y !== this.by) this.moveTo(this.tmp.x, this.tmp.y, dur);
    }
    this.body.vtarget = this.centre >= 0 ? this.centre : this.body.id;
    this.body.vaux = packCells(this.cells);
    this.body.vaux2 = step;
  }

  /** A tap on a cell adds or kills it. */
  override onTouch(x: number, y: number, _time: number): boolean {
    if (this.leaving || !this.seeded) return false;
    for (let r = 0; r < 3; r++) {
      for (let s = 0; s < STEPS; s++) {
        this.cellPos(r, s, this.tmp);
        if (Math.hypot(this.tmp.x - x, this.tmp.y - y) <= VT.cellTapSu) {
          this.cells[r] ^= 1 << s;
          this.dead[r] = 0;
          this.body.vaux = packCells(this.cells);
          return true;
        }
      }
    }
    return false;
  }

  /** Dropped with no Pulsar about: its spot (its centre) is where it was put down. */
  protected override onDropped(time: number): void {
    super.onDropped(time);
    this.spotX = this.bx;
    this.spotY = this.by;
  }

  protected override onFed(): void {
    const r = Math.floor(this.rng.next() * 3) % 3;
    this.cells[r] |= 1 << Math.floor(this.rng.next() * STEPS);
  }

  /** Live cells in all three rings. */
  get population(): number {
    return popcount(this.cells[0]) + popcount(this.cells[1]) + popcount(this.cells[2]);
  }
}
