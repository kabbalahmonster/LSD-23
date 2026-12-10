/**
 * The Oracle (12): the random number generator, which may not be random (18). Its mind is chance
 * operations. Rarely seen: it keeps to the edge, dim, and stays for one to three readings. Readings
 * land on bars that are multiples of 23. A bar before each it sinks low and rings one deep bell (a
 * strike on its own Thin bell claim); on the downbeat it changes one thing, chosen by chance:
 *
 *  - a Law (Intent.setLaw, as the player would): Gravity, Edges, Reflections, Viscosity,
 *    Elasticity, Time or Interference;
 *  - the Tide: one chord of the progression becomes another of the progression's chords (a lone
 *    chord moves to its fourth or fifth);
 *  - one step of the anchor pattern (never step 1).
 *
 * The bytes are written legitimately (rule 8: they're tables in Working Memory; healing keeps them).
 * Every change is recorded with the value it replaced, so UNDO (Intent.undoOracle, from its Inspector
 * or the Laws panel) puts it back, even after it has gone. It can't be stopped.
 */
import { Intent } from '../core/protocol';
import { Law } from '../core/types';
import { G, decProgLen, readStep } from '../governor/tables';
import type { Body } from '../world/body';
import { VisitorBase, type OracleChange, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

/** Kinds of reading. */
export const Reading = { Law: 0, Tide: 1, Step: 2 } as const;

export class Oracle extends VisitorBase {
  /** Readings made. */
  readings = 0;
  /** The last change (tests, X-Ray). */
  last: OracleChange | null = null;
  private home = { x: 0, y: 0 };
  /** The bell has rung: the change is due. */
  casting = false;
  /** Tests: force the next reading's kind. */
  force = -1;

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Oracle, source, body, seed, [4, 4]);
    body.radius = VT.oracleRadius;
    body.mood = 0.12;
    this.moodTarget = 0.12;
    // Stay for 1..3 readings: until just after the k-th multiple of 23 from now.
    const tr = this.tr;
    const bar = Math.floor(tr.beatAt(body.birthTime) / tr.beatsPerBar);
    let first = Math.ceil((bar + 2) / VT.oracleBars) * VT.oracleBars;
    if (first - bar < 2) first += VT.oracleBars;
    const k = VT.oracleReadings[0] + Math.floor(this.rng.next() * (VT.oracleReadings[1] - VT.oracleReadings[0] + 1));
    this.stayBars = first - bar + (k - 1) * VT.oracleBars + 1;
  }

  /** Bars until the next reading, from bar `bar`. */
  static barsTo(bar: number): number {
    const r = bar % VT.oracleBars;
    return r === 0 ? 0 : VT.oracleBars - r;
  }

  protected override arrived(): void {
    if (this.leaving) return;
    if (this.state === VState.Arriving) {
      // Keep to an edge: rarely seen.
      const w = this.host.world;
      this.home.x = this.clampInside((this.bx >= 0 ? 1 : -1) * w.w * 0.45, w.w / 2);
      this.home.y = this.clampInside(w.h * 0.42, w.h / 2);
      this.moveTo(this.home.x, this.home.y, 1.5);
      this.setState(VState.Waiting);
      this.body.trappable = true;
    }
  }

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    if (!s.newBar) return;
    this.moodTarget = Math.max(0.1, Math.min(0.3, this.moodTarget));
    const to = Oracle.barsTo(s.bar);
    this.body.vaux = to;
    const tr = this.tr;
    if (to === 2) {
      // Sink low for a deep bell, rung on the next downbeat.
      const w = this.host.world;
      this.moveTo(this.clampInside(this.bx * 0.6, w.w / 2), this.clampInside(-w.h * 0.42, w.h / 2), (tr.samplesPerBar / tr.sampleRate) * 0.9);
      if (!s.calm) this.strikeSelf(tr.sampleAtBeat((s.bar + 1) * tr.beatsPerBar), 0.8);
    } else if (to === 1) {
      this.casting = true;
      this.setState(VState.Casting);
    } else if (this.casting) {
      // On the downbeat (or as soon as it's let go, if it was held through it).
      this.casting = false;
      this.cast(s.t1, s.bar);
      this.setState(VState.Waiting);
      this.moveTo(this.home.x, this.home.y, 2);
    }
  }

  /** One change, chosen by chance. */
  private cast(t: number, bar: number): void {
    const kind = this.force >= 0 ? this.force : Math.floor(this.rng.next() * 3) % 3;
    this.force = -1;
    const c = kind === Reading.Law ? this.castLaw(t, bar) : kind === Reading.Tide ? this.castTide(bar) : this.castStep(bar);
    if (!c) return;
    this.readings++;
    this.last = c;
    this.host.recordOracle(c);
  }

  private castLaw(t: number, bar: number): OracleChange | null {
    const L = this.host.world.laws;
    const pick = Math.floor(this.rng.next() * 7) % 7;
    const other = (cur: number, n: number): number => (cur + 1 + Math.floor(this.rng.next() * (n - 1))) % n;
    const nudge = (cur: number): number => {
      const v = Math.round((cur + (this.rng.next() < 0.5 ? -0.25 : 0.25)) * 20) / 20;
      return v < 0 || v > 1 ? Math.round((cur + (cur > 0.5 ? -0.25 : 0.25)) * 20) / 20 : v;
    };
    let id: number;
    let prev: number;
    let set: number;
    switch (pick) {
      case 0:
        id = Law.Gravity;
        prev = L.gravity;
        set = other(prev, 5);
        break;
      case 1:
        id = Law.Edges;
        prev = L.edges;
        set = other(prev, 3);
        break;
      case 2:
        id = Law.Reflections;
        prev = Math.round(L.reflections);
        set = Math.max(0, Math.min(8, prev + (prev >= 8 ? -1 : prev <= 0 ? 1 : this.rng.next() < 0.5 ? -1 : 1)));
        break;
      case 3:
        id = Law.Viscosity;
        prev = L.viscosity;
        set = nudge(prev);
        break;
      case 4:
        id = Law.Elasticity;
        prev = L.elasticity;
        set = nudge(prev);
        break;
      case 5: {
        id = Law.Time;
        prev = L.timeMul;
        const opts = [0.5, 1, 2].filter((v) => Math.abs(v - prev) > 1e-3);
        set = opts[Math.floor(this.rng.next() * opts.length) % opts.length];
        break;
      }
      default:
        id = Law.Interference;
        prev = L.interference ? 1 : 0;
        set = 1 - prev;
    }
    this.send(Intent.setLaw, t, [id, set]);
    return { what: 0, id, prev, set, bar };
  }

  private castTide(bar: number): OracleChange | null {
    const mem = this.host.mem;
    const n = decProgLen(mem[G.progLen]);
    const i = Math.floor(this.rng.next() * n) % n;
    const addr = G.prog + i;
    const prev = mem[addr];
    let set = prev;
    if (n >= 2) {
      // Another chord of the same progression, so it stays the Style's harmony.
      for (let k = 0; k < n && set === prev; k++) set = mem[G.prog + ((i + 1 + Math.floor(this.rng.next() * (n - 1))) % n)];
    }
    if (set === prev) set = (prev & 0xf0) | (((prev & 15) + (this.rng.next() < 0.5 ? 5 : 7)) % 12);
    this.host.writeLegit(addr, set);
    return { what: 1, id: addr, prev, set, bar };
  }

  private castStep(bar: number): OracleChange | null {
    const mem = this.host.mem;
    const s = 1 + (Math.floor(this.rng.next() * 15) % 15);
    const cur = readStep(mem, G.pattern, s);
    const opts = [0, 1, 2].filter((v) => v !== cur);
    const v = opts[Math.floor(this.rng.next() * opts.length) % opts.length];
    const addr = G.pattern + (s >> 2);
    const prev = mem[addr];
    const sh = (s & 3) * 2;
    const set = (prev & ~(3 << sh) & 255) | (v << sh);
    this.host.writeLegit(addr, set);
    return { what: 1, id: addr, prev, set, bar };
  }

  protected override wantLeave(s: StepInfo): void {
    // Never between its bell and its change.
    if (this.casting) return;
    this.leave();
    void s;
  }

  protected override onDropped(_time: number): void {
    this.setState(this.casting ? VState.Casting : VState.Waiting);
  }
}
