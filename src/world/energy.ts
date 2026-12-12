/**
 * Stream energies in the Audible World (27-stream-energies.md, D60): how each energy moves a Stream's head,
 * what its head (and Lightning's arcs, Acid's pools) does to whatever it touches, and the bounded effects
 * (pools, drops, arcs) the video chips draw. Everything reads the energy recipe table in Working Memory
 * (src/memory/energies.ts) through safe decoders, every step (rule 8): the behaviour follows the recipe's
 * fields, never the energy's name, so a garbled table makes a stranger energy and heals back (rule 9).
 *
 * Rules kept:
 *  - Never during a Hold (the World doesn't step) or the Big Crunch (interactions and pools stand still).
 *  - Never damages a Pulsar. A Panic clears pools, drops and arcs.
 *  - Units are conserved: matter destroyed here dies through the World's normal death path (kill / annihilate),
 *    so the Governor's objectDied releases its units. Pools, drops and arcs are not matter.
 *  - Lightning: chains of at most MAX_HOPS hops, at most ARCS_PER_STEP strikes per grid step across all
 *    Lightning Streams, on the grid below Feral and free at Feral.
 *
 * Event conventions: World strike b = 4 is an energy contact on the touched object (other = the Stream), and
 * b = 5 a Lightning segment on the Stream itself. Evt.energy: id = touched object (−1 pool), other = Stream,
 * a = EnergyAct, b = act-specific (ground: first DAC page).
 */
import { Evt, EnergyAct, FX, FX_ARCS, FX_DROPS, FX_POOLS, SNAP_FX_BASE } from '../core/protocol';
import { Energy, Flag, Kind } from '../core/types';
import { clamp } from '../core/units';
import { Act, Move, newEnergyTable, readEnergies, type EnergyRecipe } from '../memory/energies';
import type { Body } from './body';
import { T } from './tuning';
import type { World } from './world';

/** Arcs stay drawn this long (s): at least 3 frames even at 20 fps; the video chips ramp them in and out. */
export const ARC_SHOW_S = 0.15;
export const MAX_HOPS = 3;
export const ARCS_PER_STEP = 3;
/** Acid pools: fixed circles (27). */
export const POOL_R = 0.03;
export const POOL_BARS = 2;
/** A drop falls at most this long before it pools where it is. */
export const DROP_MAX_S = 0.8;
/** Fire on a Mass: +1 semitone per this many seconds of contact, up to +5; ignites after FIRE_IGNITE_S. */
export const FIRE_SEMI_S = 0.5;
export const FIRE_MAX_SEMIS = 5;
export const FIRE_IGNITE_S = 1.5;
/** Fire burns through a String after this much contact. */
export const FIRE_STRING_S = 0.5;
/** Acid: radius lost per beat of contact (su); String tension lost per beat; Void growth per beat. */
export const ACID_RADIUS_PER_BEAT = 0.01;
export const ACID_TENSION_PER_BEAT = 0.05;
export const ACID_VOID_PER_BEAT = 0.005;
/** Fire in a Void: the head's width shrinks by e this often (s); it's swallowed under STREAM_MIN_WIDTH. */
export const FIRE_VOID_SHRINK_S = 0.3;
export const STREAM_MIN_WIDTH = 0.003;
/** Strength of contact sounds on the touched object. */
const S_CONTACT = 0.6;
const S_TICK = 0.35;
const S_IGNITE = 0.85;

const hyp = (x: number, y: number): number => Math.sqrt(x * x + y * y);

/** Distance from (px, py) to segment a→b; the nearest point goes in `out`. */
function segNearest(px: number, py: number, ax: number, ay: number, bx: number, by: number, out: { x: number; y: number }): number {
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let u = L2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  out.x = ax + u * dx;
  out.y = ay + u * dy;
  return hyp(px - out.x, py - out.y);
}

export class EnergyField {
  /** The four recipes, decoded from Working Memory each step. */
  readonly table: EnergyRecipe[] = newEnergyTable();

  // Pools: fixed slots (a body's inPools bit k = slot k).
  readonly poolAlive = new Uint8Array(FX_POOLS);
  readonly poolX = new Float64Array(FX_POOLS);
  readonly poolY = new Float64Array(FX_POOLS);
  readonly poolBorn = new Float64Array(FX_POOLS);
  readonly poolOwner = new Float64Array(FX_POOLS);
  // Drops (falling toward where they pool).
  readonly dropAlive = new Uint8Array(FX_DROPS);
  readonly dropX = new Float64Array(FX_DROPS);
  readonly dropY = new Float64Array(FX_DROPS);
  readonly dropVy = new Float64Array(FX_DROPS);
  readonly dropBorn = new Float64Array(FX_DROPS);
  readonly dropOwner = new Float64Array(FX_DROPS);
  // Arcs: a ring of the latest FX_ARCS, drawn while younger than ARC_SHOW_S.
  readonly arcX0 = new Float64Array(FX_ARCS);
  readonly arcY0 = new Float64Array(FX_ARCS);
  readonly arcX1 = new Float64Array(FX_ARCS);
  readonly arcY1 = new Float64Array(FX_ARCS);
  readonly arcT = new Float64Array(FX_ARCS).fill(-1e18);
  readonly arcS = new Float64Array(FX_ARCS);
  private arcNext = 0;
  /** Arc strikes spent in the current grid step (all Lightning Streams together). */
  private arcStepIdx = -1;
  private arcBudget = ARCS_PER_STEP;
  /** Total arc strikes ever made (tests). */
  arcsMade = 0;
  private near = { x: 0, y: 0 };
  private visited: number[] = [];

  constructor(private readonly w: World) {}

  read(mem: Uint8Array): void {
    readEnergies(mem, this.table);
  }

  recipe(b: Body): EnergyRecipe {
    return this.table[b.energy & 3];
  }

  /** Panic: a clean slate. Also before a Cartridge restore. */
  clear(): void {
    this.poolAlive.fill(0);
    this.dropAlive.fill(0);
    this.arcT.fill(-1e18);
    this.arcStepIdx = -1;
    this.arcBudget = ARCS_PER_STEP;
    for (const b of this.w.allBodies()) b.inPools = 0;
  }

  poolCount(): number {
    let n = 0;
    for (let i = 0; i < FX_POOLS; i++) n += this.poolAlive[i];
    return n;
  }

  /** Fire and Acid destroy slower at Locked (27 open question 2: × 0.5). */
  private destroyMul(): number {
    return this.w.hooks.captureBand() >= 0.06 - 1e-9 ? 0.5 : 1;
  }

  private feral(): boolean {
    return !this.w.hooks.parkingEnabled();
  }

  // ───────────────────────────── Movement (step 2.5: after forces, before integration) ─────────────────────────────

  /** Move every non-Plasma head by its energy's movement, laying trail points as it goes. */
  moveHeads(t0: number, t1: number, dt: number): void {
    const tr = this.w.transport;
    const bs = this.w.allBodies();
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone || b.kind !== Kind.Stream) continue;
      const r = this.recipe(b);
      const drawing = (b.flags & Flag.Drawing) !== 0;
      if (r.move === Move.Follow) continue;
      if (r.move === Move.Snap) {
        // One straight segment per grid step, landing exactly on it; between steps the head holds.
        b.hvx = b.hvy = 0;
        if (!drawing) continue;
        const g = tr.nextGrid(t0);
        if (!(g < t1)) continue;
        const dx = b.tx - b.x;
        const dy = b.ty - b.y;
        const len = hyp(dx, dy);
        if (len < T.streamMinStep) continue;
        // A zigzag: a jog off the straight line at the middle, alternating sides.
        const jog = Math.min(0.3 * len, 0.04) * b.eSide;
        b.eSide = -b.eSide;
        const mx = b.x + dx * 0.5 - (dy / len) * jog;
        const my = b.y + dy * 0.5 + (dx / len) * jog;
        this.w.layPoint(b, mx, my, g);
        const gs = tr.samplesPerBeat / tr.gridPerBeat / tr.sampleRate;
        b.vx = dx / Math.max(1e-3, gs);
        b.vy = dy / Math.max(1e-3, gs);
        b.x = b.tx;
        b.y = b.ty;
        this.w.layPoint(b, b.x, b.y, g);
        b.eTime = g;
        // One staccato note per segment, on the grid (the Governor's normal path).
        this.w.events.push(Evt.strike, g, b.id, -1, b.x, b.y, clamp(0.5 + len * 4, 0.5, 1), Kind.Stream, 0, 5);
        continue;
      }
      if (r.move === Move.Inertia) {
        if (drawing) {
          // A damped spring that overshoots and swings (ζ 0.35).
          const w0 = 2 / Math.max(0.02, r.headTau);
          const z = 0.35;
          const n = Math.max(1, Math.ceil((dt * w0) / 0.25));
          const h = dt / n;
          for (let k = 0; k < n; k++) {
            b.hvx += (w0 * w0 * (b.tx - b.x) - 2 * z * w0 * b.hvx) * h;
            b.hvy += (w0 * w0 * (b.ty - b.y) - 2 * z * w0 * b.hvy) * h;
            b.x += b.hvx * h;
            b.y += b.hvy * h;
          }
        } else {
          // Keeps flying along its last heading, slowing over `coast` seconds.
          const k = Math.exp(-dt / Math.max(0.05, r.coast));
          b.hvx *= k;
          b.hvy *= k;
          b.x += b.hvx * dt;
          b.y += b.hvy * dt;
        }
      } else {
        // Lag: syrup while drawn; falls under Gravity once let go.
        if (drawing) {
          const k = 1 - Math.exp(-dt / Math.max(0.02, r.headTau));
          const nx = b.x + (b.tx - b.x) * k;
          const ny = b.y + (b.ty - b.y) * k;
          b.hvx = dt > 0 ? (nx - b.x) / dt : 0;
          b.hvy = dt > 0 ? (ny - b.y) / dt : 0;
          b.x = nx;
          b.y = ny;
        } else {
          const a = this.w.lawAccelAt(b.x, b.y);
          b.hvx += a.x * dt;
          b.hvy += a.y * dt;
          const k = Math.exp(-dt / Math.max(0.05, r.coast * 4));
          b.hvx *= k;
          b.hvy *= k;
          b.x += b.hvx * dt;
          b.y += b.hvy * dt;
        }
      }
      const sp = hyp(b.hvx, b.hvy);
      if (!(sp <= T.maxSpeed)) {
        const k = sp > 0 && Number.isFinite(sp) ? T.maxSpeed / sp : 0;
        b.hvx = Number.isFinite(b.hvx) ? b.hvx * k : 0;
        b.hvy = Number.isFinite(b.hvy) ? b.hvy * k : 0;
      }
      if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) {
        b.x = b.tx;
        b.y = b.ty;
      }
      b.vx = b.hvx;
      b.vy = b.hvy;
      this.w.layPoint(b, b.x, b.y, t1);
    }
  }

  // ───────────────────────────── Interactions (after collisions) ─────────────────────────────

  interact(t0: number, t1: number, dtReal: number): void {
    const w = this.w;
    const tr = w.transport;
    const bs = w.allBodies();
    const crunch = w.crunchPhase !== 0;
    // Burning Masses burst at the end of their bar; heat fades when out of the fire.
    for (let i = 0; i < bs.length; i++) {
      const o = bs[i];
      if (o.gone) continue;
      if (o.heatS > 0) {
        o.heatS = Math.max(0, o.heatS - dtReal);
        if (o.kind === Kind.Mass) o.pitchSemis = Math.min(FIRE_MAX_SEMIS, Math.floor(o.heatS / FIRE_SEMI_S));
      } else if (o.pitchSemis !== 0) o.pitchSemis = 0;
      if (o.kind === Kind.Mass && o.burnUntil >= 0) {
        if (crunch) continue;
        o.temperature = 1;
        o.glow = Math.max(o.glow, 0.8);
        if (o.burnUntil < t1) {
          const at = Math.max(t0, o.burnUntil);
          o.burnUntil = -1;
          w.events.push(Evt.energy, at, o.id, -1, o.x, o.y, 1, o.kind, EnergyAct.burst, 0);
          w.annihilate(o, 1, at);
        }
      }
    }
    this.dropsAndPools(t0, t1, dtReal, crunch);
    if (crunch) return;
    // Arc moment for this step: the grid point inside it (below Feral), or the step itself (Feral).
    const g = tr.nextGrid(t0);
    const onGrid = g < t1;
    const feral = this.feral();
    const stepIdx = Math.floor(tr.beatAt(onGrid ? g : t0) * tr.gridPerBeat + 1e-6);
    if (stepIdx !== this.arcStepIdx) {
      this.arcStepIdx = stepIdx;
      this.arcBudget = ARCS_PER_STEP;
    }
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.gone || b.kind !== Kind.Stream) continue;
      const r = this.recipe(b);
      if (r.act === Act.None) continue;
      if (r.act === Act.Arc) {
        if ((onGrid || feral) && b.arcStep !== stepIdx) this.arcChain(b, r, onGrid ? g : t0, stepIdx);
        continue;
      }
      this.headContacts(b, r, t0, t1, dtReal);
    }
  }

  /** Fire and Acid heads on whatever they touch. */
  private headContacts(b: Body, r: EnergyRecipe, t0: number, t1: number, dtReal: number): void {
    const w = this.w;
    const tr = w.transport;
    const bs = w.allBodies();
    const beatS = tr.samplesPerBeat / tr.sampleRate;
    const dm = this.destroyMul();
    const reach = b.width + r.contact;
    const fire = r.act === Act.Burn;
    const s = clamp(r.strength, 0, 2);
    const t = t1;
    const perBeat = (o: Body): boolean => {
      if (t - o.eContactAt < tr.samplesPerBeat) return false;
      o.eContactAt = t;
      return true;
    };
    for (let j = 0; j < bs.length; j++) {
      const o = bs[j];
      if (o === b || o.gone || b.gone) continue;
      switch (o.kind) {
        case Kind.Mass: {
          const d = hyp(o.x - b.x, o.y - b.y);
          if (d > reach + o.radius) break;
          if (fire) {
            const first = o.heatS <= 0;
            o.heatS += 2 * dtReal * s; // net +1 per second of contact (it fades by 1 per second)
            o.temperature = 1; // cooling resets
            o.glow = Math.max(o.glow, 0.5);
            o.pitchSemis = Math.min(FIRE_MAX_SEMIS, Math.floor(o.heatS / FIRE_SEMI_S));
            if (w.isMovableBody(o)) {
              const push = r.kick * dtReal * 4;
              o.vx += b.vx * push;
              o.vy += b.vy * push;
            }
            if (first || perBeat(o)) this.contact(o, b, S_CONTACT * s, t, EnergyAct.heat);
            if (o.burnUntil < 0 && o.heatS >= FIRE_IGNITE_S / dm) {
              o.burnUntil = t + tr.samplesPerBar;
              this.contact(o, b, S_IGNITE, t, EnergyAct.ignite);
            }
          } else {
            const rate = (ACID_RADIUS_PER_BEAT / beatS) * s * dm;
            const nr = o.radius - rate * dtReal;
            if (perBeat(o)) this.contact(o, b, S_TICK * s, t, EnergyAct.corrode);
            if (nr < T.massMinR) {
              w.events.push(Evt.energy, t, o.id, b.id, o.x, o.y, 1, o.kind, EnergyAct.dissolve, b.id);
              w.annihilate(o, 0.5, t);
            } else w.setMassRadius(o, nr);
          }
          break;
        }
        case Kind.String: {
          const d = segNearest(b.x, b.y, o.x, o.y, o.x2, o.y2, this.near);
          if (d > reach) break;
          if (fire) {
            const first = o.heatS <= 0;
            o.heatS += 2 * dtReal * s;
            if (first) this.contact(o, b, 1, t, EnergyAct.burnThrough);
            if (o.heatS >= FIRE_STRING_S / dm) {
              this.contact(o, b, 1, t, EnergyAct.snap);
              w.kill(o, t, w.diedBy.burnt, T.fadeS);
            }
          } else {
            o.tension = Math.max(0, o.tension - (ACID_TENSION_PER_BEAT / beatS) * s * dm * dtReal);
            if (perBeat(o)) this.contact(o, b, S_TICK * s, t, EnergyAct.detune);
            if (o.tension <= 0) {
              this.contact(o, b, 0.8, t, EnergyAct.snap);
              w.kill(o, t, w.diedBy.dissolved, T.fadeS);
            }
          }
          break;
        }
        case Kind.Spark: {
          if (!(o.flags & Flag.Audible)) break;
          const d = hyp(o.x - b.x, o.y - b.y);
          if (d > reach + o.radius) break;
          if (fire) {
            if (o.ignited) break;
            o.ignited = true;
            o.vx *= 1.5;
            o.vy *= 1.5;
            o.halfLife = (o.halfLife > 0 ? o.halfLife : T.hlSpark) * 2;
            o.temperature = Math.max(o.temperature, 0.9);
            this.contact(o, b, S_CONTACT * s, t, EnergyAct.ignite);
          } else {
            w.events.push(Evt.energy, t, o.id, b.id, o.x, o.y, s, o.kind, EnergyAct.dissolve, b.id);
            w.kill(o, t, w.diedBy.dissolved, 0);
          }
          break;
        }
        case Kind.Void: {
          const d = hyp(o.x - b.x, o.y - b.y);
          if (d > o.radius + reach) break;
          if (fire) {
            // Swallowed with a hiss: the head shrinks, and the Void takes it once it's small enough.
            if (perBeat(o)) {
              w.events.push(Evt.energy, t, o.id, b.id, b.x, b.y, s, o.kind, EnergyAct.hiss, b.id);
              w.events.push(Evt.strike, t, b.id, o.id, b.x, b.y, r.contactGain, Kind.Stream, 0, 4);
            }
            b.width *= Math.exp(-dtReal / FIRE_VOID_SHRINK_S);
            b.radius = b.width;
            if (b.width < STREAM_MIN_WIDTH) w.swallowInto(b, o);
          } else {
            w.setVoidSize(o, o.radius + (ACID_VOID_PER_BEAT / beatS) * s * dtReal);
            if (perBeat(o)) this.contact(o, b, S_TICK * s, t, EnergyAct.corrode);
          }
          break;
        }
        case Kind.Stream: {
          if (!fire) break; // Acid + Acid merge their pools (dropsAndPools); Acid meets Fire from Fire's side
          const ro = this.recipe(o);
          if (!this.touchesTrail(b, o, reach)) break;
          if (ro.act === Act.Corrode) {
            if (!perBeat(o)) break;
            // The acid boils off: both lose half their points.
            w.events.push(Evt.energy, t, o.id, b.id, b.x, b.y, 1, o.kind, EnergyAct.boil, b.id);
            w.events.push(Evt.strike, t, b.id, o.id, b.x, b.y, r.contactGain, Kind.Stream, 0, 4);
            w.halveTrail(o);
            w.halveTrail(b);
          } else if (ro.act === Act.Arc) {
            if (!perBeat(o)) break;
            b.boostUntil = o.boostUntil = t + tr.samplesPerBeat;
            w.events.push(Evt.energy, t, o.id, b.id, b.x, b.y, 1, o.kind, EnergyAct.boost, b.id);
          } else if (ro.act === Act.Burn) {
            // Fire + Fire: the heads merge; the one not under a finger (else the younger) goes into the other.
            const bd = (b.flags & Flag.Drawing) !== 0;
            const od = (o.flags & Flag.Drawing) !== 0;
            if (bd && od) break;
            const keep = bd ? b : od ? o : b.birthTime <= o.birthTime ? b : o;
            const lose = keep === b ? o : b;
            keep.temperature = Math.max(keep.temperature, lose.temperature);
            keep.width = Math.min(T.streamWidth * 2, keep.width + lose.width * 0.5);
            keep.radius = keep.width;
            w.events.push(Evt.energy, t, lose.id, keep.id, keep.x, keep.y, 1, Kind.Stream, EnergyAct.merge, keep.id);
            w.kill(lose, t, w.diedBy.fused, T.fadeS);
          }
          break;
        }
        case Kind.Visitor: {
          if (!fire) break;
          const d = hyp(o.x - b.x, o.y - b.y);
          if (d > reach + o.radius + 0.05 || o.ignited) break;
          o.ignited = true; // told once
          w.events.push(Evt.energy, t, o.id, b.id, o.x, o.y, 1, o.kind, EnergyAct.flee, b.id);
          break;
        }
        default:
          break; // Pulsars are immune (they're the beat); Pulses aren't touched
      }
    }
    void t0;
  }

  /** Does Stream b's head touch any point of Stream o's trail? */
  private touchesTrail(b: Body, o: Body, reach: number): boolean {
    const pts = o.points;
    if (!pts) return false;
    const r = reach + o.width;
    for (let k = 0; k < o.pointCount; k++) {
      const i = (o.head - k + 64) % 64;
      if (hyp(pts[i * 2] - b.x, pts[i * 2 + 1] - b.y) <= r) return true;
    }
    return false;
  }

  /** A contact: the touched object's own strike (its voice) plus the energy's sound on the Stream's voice, and the flag. */
  private contact(o: Body, b: Body, s: number, t: number, act: number): void {
    const w = this.w;
    if (o.kind !== Kind.Void && o.kind !== Kind.Pulsar) w.strike(o, b.id, clamp(s, 0, 1), t, 0, 4, o.x, o.y);
    w.events.push(Evt.energy, t, o.id, b.id, o.x, o.y, clamp(s, 0, 1), o.kind, act, b.id);
    const r = this.recipe(b);
    if (r.contactGain > 0) w.events.push(Evt.strike, t, b.id, o.id, b.x, b.y, clamp(r.contactGain * s, 0, 1), Kind.Stream, 0, 4);
  }

  // ───────────────────────────── Lightning ─────────────────────────────

  private arcChain(b: Body, r: EnergyRecipe, time: number, stepIdx: number): void {
    const w = this.w;
    const bs = w.allBodies();
    const reach = r.reach;
    if (!(reach > 0) || this.arcBudget <= 0) return;
    let cx = b.x;
    let cy = b.y;
    const visited = this.visited;
    visited.length = 0;
    visited.push(b.id);
    const s = clamp(r.strength, 0, 1);
    for (let hop = 0; hop < MAX_HOPS && this.arcBudget > 0; hop++) {
      let best: Body | null = null;
      let bd = Infinity;
      let bx = 0;
      let by = 0;
      for (let j = 0; j < bs.length; j++) {
        const o = bs[j];
        if (o.gone || visited.indexOf(o.id) >= 0) continue;
        let d = Infinity;
        let px = o.x;
        let py = o.y;
        switch (o.kind) {
          case Kind.Mass:
            d = Math.max(0, hyp(o.x - cx, o.y - cy) - o.radius);
            break;
          case Kind.Void:
            d = Math.max(0, hyp(o.x - cx, o.y - cy) - o.radius);
            break;
          case Kind.String:
            d = segNearest(cx, cy, o.x, o.y, o.x2, o.y2, this.near);
            px = this.near.x;
            py = this.near.y;
            break;
          case Kind.Spark:
            if (o.flags & Flag.Audible) d = hyp(o.x - cx, o.y - cy);
            break;
          case Kind.Visitor:
            d = Math.max(0, hyp(o.x - cx, o.y - cy) - o.radius);
            break;
          case Kind.Pulsar:
            d = hyp(o.x - cx, o.y - cy);
            break;
          case Kind.Stream:
            if (this.recipe(o).act === Act.Arc) d = hyp(o.x - cx, o.y - cy);
            break;
        }
        if (d <= reach && d < bd) {
          bd = d;
          best = o;
          bx = px;
          by = py;
        }
      }
      if (!best) break;
      visited.push(best.id);
      this.arcBudget--;
      this.arcsMade++;
      b.arcStep = stepIdx;
      this.addArc(cx, cy, bx, by, time, s);
      w.events.push(Evt.energy, time, best.id, b.id, bx, by, s, best.kind, EnergyAct.arc, b.id);
      const o = best;
      if (o.kind === Kind.Void) {
        // Grounds: the Void's rim memory captures the zap. The chain ends here.
        const page = w.rimCaptureStart(o, 1, time);
        w.events.push(Evt.energy, time, o.id, b.id, bx, by, s, o.kind, EnergyAct.ground, page);
        break;
      }
      if (o.kind === Kind.Pulsar) {
        // Charges it: one extra striking ring on the next beat, at most once per bar.
        const bar = w.transport.barAt(time);
        if (o.chargedBar !== bar) {
          o.chargedBar = bar;
          o.extraFireAt = w.transport.nextBeat(time + 1);
          w.events.push(Evt.energy, time, o.id, b.id, o.x, o.y, s, o.kind, EnergyAct.charge, b.id);
        }
      } else if (o.kind !== Kind.Stream) {
        // A full-impulse strike, and a kick away from where the arc came from.
        w.strike(o, b.id, s, time, 0, 4, bx, by);
        if (o.kind === Kind.Mass || o.kind === Kind.Spark) {
          const dx = o.x - cx;
          const dy = o.y - cy;
          const d = hyp(dx, dy);
          if (d > 1e-6) {
            if (o.kind === Kind.Mass && o.flags & Flag.Parked && !(o.flags & Flag.Held)) w.freeBody(o, o.vx, o.vy); // knocked loose (impulse 1 ≥ 0.6)
            if (w.isMovableBody(o)) {
              o.vx += (dx / d) * r.kick;
              o.vy += (dy / d) * r.kick;
            }
          }
        }
        if (r.contactGain > 0) w.events.push(Evt.strike, time, b.id, o.id, b.x, b.y, clamp(r.contactGain * s, 0, 1), Kind.Stream, 0, 4);
      }
      cx = bx;
      cy = by;
    }
  }

  private addArc(x0: number, y0: number, x1: number, y1: number, t: number, s: number): void {
    const i = this.arcNext;
    this.arcNext = (i + 1) % FX_ARCS;
    this.arcX0[i] = x0;
    this.arcY0[i] = y0;
    this.arcX1[i] = x1;
    this.arcY1[i] = y1;
    this.arcT[i] = t;
    this.arcS[i] = s;
  }

  // ───────────────────────────── Acid: drops and pools ─────────────────────────────

  private dropsAndPools(t0: number, t1: number, dtReal: number, crunch: boolean): void {
    const w = this.w;
    const tr = w.transport;
    const bs = w.allBodies();
    const sr = tr.sampleRate;
    // The floor drops land on is the field's (the home screen's while the field is closed).
    const hh = w.fieldH / 2;
    // Drips: on the downbeat of every dripBars-th bar, the lowest trail point falls as a drop.
    const db = tr.nextDownbeat(t0, true);
    if (!crunch && db < t1) {
      const bar = tr.barAt(db + 1);
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i];
        if (b.gone || b.kind !== Kind.Stream) continue;
        const r = this.recipe(b);
        if (r.dripBars <= 0 || bar % r.dripBars !== 0 || b.pointCount < 2) continue;
        const pts = b.points!;
        let lo = b.head;
        for (let k = 0; k < b.pointCount; k++) {
          const p = (b.head - k + 64) % 64;
          if (pts[p * 2 + 1] < pts[lo * 2 + 1]) lo = p;
        }
        this.addDrop(pts[lo * 2], pts[lo * 2 + 1], db, b.id);
        b.eTime = db;
      }
    }
    // Drops fall (Gravity, or straight down if there's none pulling down) and pool where they land.
    for (let k = 0; k < FX_DROPS; k++) {
      if (!this.dropAlive[k]) continue;
      const a = w.lawAccelAt(this.dropX[k], this.dropY[k]);
      const gy = a.y < -0.1 ? a.y : -0.5;
      this.dropVy[k] += gy * dtReal;
      this.dropY[k] += this.dropVy[k] * dtReal;
      let landed = this.dropY[k] <= -hh + POOL_R || t1 - this.dropBorn[k] >= DROP_MAX_S * sr;
      if (!landed) {
        for (let i = 0; i < bs.length; i++) {
          const o = bs[i];
          if (o.gone || o.kind !== Kind.Mass) continue;
          if (hyp(o.x - this.dropX[k], o.y - this.dropY[k]) <= o.radius + POOL_R * 0.5) {
            landed = true;
            break;
          }
        }
      }
      if (landed) {
        this.dropAlive[k] = 0;
        if (!crunch) this.addPool(this.dropX[k], Math.max(-hh + POOL_R, this.dropY[k]), t1, this.dropOwner[k]);
      }
    }
    // Pools last POOL_BARS bars; Acid + Acid pools merge.
    const life = POOL_BARS * tr.samplesPerBar;
    for (let k = 0; k < FX_POOLS; k++) {
      if (!this.poolAlive[k]) continue;
      if (t1 - this.poolBorn[k] >= life) {
        this.killPool(k);
        continue;
      }
      for (let m = 0; m < FX_POOLS; m++) {
        if (m === k || !this.poolAlive[m] || this.poolOwner[m] === this.poolOwner[k]) continue;
        if (hyp(this.poolX[m] - this.poolX[k], this.poolY[m] - this.poolY[k]) < 2 * POOL_R && this.poolBorn[m] >= this.poolBorn[k]) {
          w.events.push(Evt.energy, t1, -1, this.poolOwner[k], this.poolX[k], this.poolY[k], 1, Kind.Stream, EnergyAct.merge, this.poolOwner[k]);
          this.poolX[k] = (this.poolX[k] + this.poolX[m]) / 2;
          this.poolY[k] = (this.poolY[k] + this.poolY[m]) / 2;
          this.poolBorn[k] = Math.max(this.poolBorn[k], this.poolBorn[m]);
          this.killPool(m);
        }
      }
    }
    if (crunch) return;
    // What crosses a pool is slowed (once, on the way in) and corroded while inside; Visitors keep out.
    const acid = this.table[Energy.Acid];
    const beatS = tr.samplesPerBeat / sr;
    const dm = this.destroyMul();
    const s = clamp(acid.strength, 0, 2);
    for (let i = 0; i < bs.length; i++) {
      const o = bs[i];
      if (o.gone) continue;
      if (o.kind !== Kind.Mass && o.kind !== Kind.String && o.kind !== Kind.Visitor && !(o.kind === Kind.Spark && o.flags & Flag.Audible)) {
        continue;
      }
      for (let k = 0; k < FX_POOLS; k++) {
        const bit = 1 << k;
        if (!this.poolAlive[k]) {
          o.inPools &= ~bit;
          continue;
        }
        const px = this.poolX[k];
        const py = this.poolY[k];
        let d: number;
        if (o.kind === Kind.String) d = segNearest(px, py, o.x, o.y, o.x2, o.y2, this.near);
        else d = Math.max(0, hyp(o.x - px, o.y - py) - o.radius);
        if (d > POOL_R) {
          o.inPools &= ~bit;
          continue;
        }
        if (o.kind === Kind.Visitor) {
          // Visitors avoid pools: nudged out to the rim.
          const dx = o.x - px;
          const dy = o.y - py;
          const dd = hyp(dx, dy);
          const need = POOL_R + o.radius;
          if (dd < need) {
            const ux = dd > 1e-6 ? dx / dd : 0;
            const uy = dd > 1e-6 ? dy / dd : 1;
            o.x = px + ux * need;
            o.y = py + uy * need;
          }
          continue;
        }
        if (!(o.inPools & bit)) {
          o.inPools |= bit;
          if (w.isMovableBody(o)) {
            o.vx *= 0.5;
            o.vy *= 0.5;
          }
        }
        const owner = w.get(this.poolOwner[k]);
        const src = owner && !owner.gone ? owner : null;
        if (o.kind === Kind.Spark) {
          w.events.push(Evt.energy, t1, o.id, this.poolOwner[k], o.x, o.y, s, o.kind, EnergyAct.dissolve, this.poolOwner[k]);
          w.kill(o, t1, w.diedBy.dissolved, 0);
          break;
        }
        if (o.kind === Kind.Mass) {
          const nr = o.radius - (ACID_RADIUS_PER_BEAT / beatS) * s * dm * dtReal;
          if (t1 - o.eContactAt >= tr.samplesPerBeat) {
            o.eContactAt = t1;
            w.strike(o, src ? src.id : -1, S_TICK * s, t1, 0, 4, o.x, o.y);
            w.events.push(Evt.energy, t1, o.id, this.poolOwner[k], o.x, o.y, S_TICK * s, o.kind, EnergyAct.corrode, this.poolOwner[k]);
          }
          if (nr < T.massMinR) {
            w.events.push(Evt.energy, t1, o.id, this.poolOwner[k], o.x, o.y, 1, o.kind, EnergyAct.dissolve, this.poolOwner[k]);
            w.annihilate(o, 0.5, t1);
            break;
          }
          w.setMassRadius(o, nr);
        } else if (o.kind === Kind.String) {
          o.tension = Math.max(0, o.tension - (ACID_TENSION_PER_BEAT / beatS) * s * dm * dtReal);
          if (t1 - o.eContactAt >= tr.samplesPerBeat) {
            o.eContactAt = t1;
            w.strike(o, src ? src.id : -1, S_TICK * s, t1, 0, 4, this.near.x, this.near.y);
            w.events.push(Evt.energy, t1, o.id, this.poolOwner[k], this.near.x, this.near.y, S_TICK * s, o.kind, EnergyAct.detune, this.poolOwner[k]);
          }
          if (o.tension <= 0) {
            w.kill(o, t1, w.diedBy.dissolved, T.fadeS);
            break;
          }
        }
      }
    }
  }

  private addDrop(x: number, y: number, t: number, owner: number): void {
    let k = this.dropAlive.indexOf(0);
    if (k < 0) {
      k = 0;
      for (let i = 1; i < FX_DROPS; i++) if (this.dropBorn[i] < this.dropBorn[k]) k = i;
    }
    this.dropAlive[k] = 1;
    this.dropX[k] = x;
    this.dropY[k] = y;
    this.dropVy[k] = 0;
    this.dropBorn[k] = t;
    this.dropOwner[k] = owner;
  }

  private addPool(x: number, y: number, t: number, owner: number): void {
    let k = this.poolAlive.indexOf(0);
    if (k < 0) {
      // At most FX_POOLS alive: the oldest makes room.
      k = 0;
      for (let i = 1; i < FX_POOLS; i++) if (this.poolBorn[i] < this.poolBorn[k]) k = i;
      this.killPool(k);
    }
    this.poolAlive[k] = 1;
    this.poolX[k] = clamp(x, -this.w.fieldW / 2, this.w.fieldW / 2);
    this.poolY[k] = y;
    this.poolBorn[k] = t;
    this.poolOwner[k] = owner;
    this.w.events.push(Evt.energy, t, -1, owner, x, y, 1, Kind.Stream, EnergyAct.pool, owner);
  }

  private killPool(k: number): void {
    this.poolAlive[k] = 0;
    const bit = ~(1 << k);
    for (const b of this.w.allBodies()) b.inPools &= bit;
  }

  // ───────────────────────────── Snapshot ─────────────────────────────

  /** Write the effects section (protocol.ts SNAP_FX_BASE / FX). `now` is the snapshot's sample time. */
  writeFx(f: Float64Array, now: number): void {
    if (f.length < SNAP_FX_BASE + FX.arcs + FX_ARCS * 6) return;
    const o = SNAP_FX_BASE;
    let n = 0;
    for (let k = 0; k < FX_POOLS; k++) {
      if (!this.poolAlive[k]) continue;
      const p = o + FX.pools + n * 4;
      f[p] = this.poolX[k];
      f[p + 1] = this.poolY[k];
      f[p + 2] = POOL_R;
      f[p + 3] = this.poolBorn[k];
      n++;
    }
    f[o + FX.poolCount] = n;
    n = 0;
    for (let k = 0; k < FX_DROPS; k++) {
      if (!this.dropAlive[k]) continue;
      const p = o + FX.drops + n * 4;
      f[p] = this.dropX[k];
      f[p + 1] = this.dropY[k];
      f[p + 2] = this.dropVy[k];
      f[p + 3] = this.dropBorn[k];
      n++;
    }
    f[o + FX.dropCount] = n;
    n = 0;
    const show = ARC_SHOW_S * this.w.transport.sampleRate;
    for (let k = 0; k < FX_ARCS; k++) {
      const age = now - this.arcT[k];
      if (!(age >= -this.w.transport.sampleRate * 0.05 && age < show)) continue;
      const p = o + FX.arcs + n * 6;
      f[p] = this.arcX0[k];
      f[p + 1] = this.arcY0[k];
      f[p + 2] = this.arcX1[k];
      f[p + 3] = this.arcY1[k];
      f[p + 4] = this.arcT[k];
      f[p + 5] = this.arcS[k];
      n++;
    }
    f[o + FX.arcCount] = n;
  }
}
