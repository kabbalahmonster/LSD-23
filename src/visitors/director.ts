/**
 * The Visitor director (12 §Strangeness, §Arrivals; 22 step 3 "Update Visitors").
 *
 * Runs inside the Sim Worker, once per step at step 3 (World.onVisitors). It decides who arrives
 * (a roll every 8 bars at the Strangeness band's chance, up to its maximum, from the Style's
 * likely list and the per-type enable flags), keeps the Visitors' 7-unit share, carries the
 * Saucer's abductees, heals the patches they come back with, and routes the player's touches on
 * Visitors (startle, drag, fling, feed, trap).
 *
 * Visitors act only through Intents (source = Source.VisitorBase + n), queued like any other
 * Intent. The Intents that are the Visitors' own (abductObject, returnObject) and player Intents
 * aimed at a Visitor body are handled here (SimCore.route → `intercept`).
 *
 * Deterministic: every choice comes from seeded RNGs (default seed 23).
 */
import { Evt, IF, INTENT_SLOT, Intent, SH } from '../core/protocol';
import type { WorldEvent } from '../core/sim-contract';
import { Flag, Kind, LIMITS, Source, SoundChipId } from '../core/types';
import { STYLE_A } from '../memory/map';
import { SR, decVisitors } from '../governor/tables';
import { ALL_VISITORS_MASK } from '../governor/vocab';
import { VISITOR_TIER, VISITOR_UNIT_CAP, tierUnits } from '../governor/classify';
import { Rng } from '../world/rng';
import type { World } from '../world/world';
import type { Body } from '../world/body';
import type { WorkingMemory } from '../memory/working-memory';
import { alterPatch, pickAlterSlot } from './alter';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { Saucer } from './saucer';
import { Surveyor } from './surveyor';
import { IMPLEMENTED_MASK, VT, Visitor, bandOf } from './types';

/**
 * Snapshot header slot for "the first Saucer has been" (0/1), so the app can keep it in settings.
 * Requested as `SH.firstSaucerDone = 58` (protocol.ts has no name for it yet).
 */
export const SNAP_FIRST_SAUCER_DONE = 58;

export interface DirectorOptions {
  world: World;
  /** Working Memory (the Style's likely-Visitors mask). */
  mem: Uint8Array;
  /** Working Memory itself, for the Saucer's altered patch bytes (without it, only the slot changes). */
  wm?: WorkingMemory;
  seed?: number;
  /** Queue an Intent (SimCore.intent). */
  push: (code: number, time: number, payload: number[], source: number) => void;
  /** Sound chip in socket A (tier costs), default Halcyon. */
  chipA?: () => number;
  /** Persisted: the first-visit Saucer has already been. */
  firstSaucerDone?: boolean;
  /** Persisted: seconds of total play so far. */
  playedS?: number;
}

interface Abduction {
  saucer: Saucer;
  prevPatch: number;
}
interface Heal {
  id: number;
  slot: number;
  prev: number;
  at: number;
  source: number;
  /** The altered bytes in Working Memory (empty if the chip has no patch map). */
  addrs: number[];
}

const DIED_SWALLOWED = 2; // world.ts DiedBy.swallowed
const DIED_DELETED = 3; // world.ts DiedBy.deleted

export class VisitorDirector implements VisitorHost {
  readonly world: World;
  readonly visitors: VisitorBase[] = [];
  /** Per-type enable flags (bit = Visitor type), Dimensions panel. */
  enabledMask = ALL_VISITORS_MASK;
  firstSaucerDone: boolean;
  playedS: number;

  private readonly mem: Uint8Array;
  private readonly wm: WorkingMemory | undefined;
  private wasAlone = true;
  private readonly seed: number;
  private readonly rng: Rng;
  private readonly push: DirectorOptions['push'];
  private readonly chipA: () => number;
  private readonly abductions = new Map<number, Abduction>();
  private readonly heals: Heal[] = [];
  /** Last player touch per object (sample time), for "left alone". */
  private readonly lastTouch = new Map<number, number>();
  private nextN = 0;
  private lastBar = -1;
  private pendingType = -1;
  private contactX = 0;
  private contactY = 0;
  private readonly info: StepInfo = { t0: 0, t1: 0, dt: 0, bar: 0, newBar: false, calm: false };
  private readonly rec = new Float64Array(INTENT_SLOT);

  constructor(o: DirectorOptions) {
    this.world = o.world;
    this.mem = o.mem;
    this.wm = o.wm;
    this.seed = (o.seed ?? 23) >>> 0;
    this.rng = new Rng((this.seed ^ 0x5a17) >>> 0);
    this.push = o.push;
    this.chipA = o.chipA ?? (() => SoundChipId.Halcyon);
    this.firstSaucerDone = o.firstSaucerDone ?? false;
    this.playedS = o.playedS ?? 0;
  }

  get count(): number {
    return this.visitors.length;
  }

  /** Units the Visitors present hold (by tier, on the chip in socket A). */
  unitsInUse(): number {
    let u = 0;
    for (const v of this.visitors) u += this.unitsOf(v.type);
    return u;
  }

  private unitsOf(type: number): number {
    const c = this.chipA();
    return tierUnits(Number.isFinite(c) && c >= 0 ? c : 0, VISITOR_TIER[type] ?? 0);
  }

  // ───────────────────────── VisitorHost ─────────────────────────

  send(source: number, code: number, time: number, payload: readonly number[]): void {
    this.push(code, time, payload as number[], source);
  }

  carrier(id: number): number {
    const a = this.abductions.get(id);
    return a ? a.saucer.body.id : -1;
  }

  lonelyMass(time: number): number {
    const span = VT.lonelyBars * this.world.transport.samplesPerBar;
    let best: Body | undefined;
    this.world.forEach((m) => {
      if (m.kind !== Kind.Mass || m.radius < VT.bigMass || m.owner >= Source.VisitorBase) return;
      if (m.flags & (Flag.Held | Flag.Temporary | Flag.Dying)) return;
      const last = Math.max(m.birthTime, this.lastTouch.get(m.id) ?? -Infinity);
      if (time - last < span) return;
      if (!best || m.radius > best.radius) best = m as Body;
    });
    return best ? (best as Body).id : -1;
  }

  // ───────────────────────── Step 3 ─────────────────────────

  step(t0: number, t1: number): void {
    const w = this.world;
    const tr = w.transport;
    const s = this.info;
    s.t0 = t0;
    s.t1 = t1;
    s.dt = (t1 - t0) / tr.sampleRate;
    s.bar = Math.floor(tr.beatAt(t1) / tr.beatsPerBar);
    s.newBar = s.bar !== this.lastBar;
    s.calm = w.crunchPhase !== 0;
    this.lastBar = s.bar;
    this.playedS += s.dt;

    // Turned down to Alone: no Visitors, no Corruption (12). The first-visit Saucer passes regardless.
    const alone = bandOf(w.macros.strangeness).maxVisitors === 0;
    const goneAlone = alone && !this.wasAlone;
    this.wasAlone = alone;
    if (goneAlone) for (const v of this.visitors) if (!(v instanceof Saucer && v.passThrough)) v.leave();

    if (s.newBar) {
      const band = bandOf(w.macros.strangeness);
      this.overBand(band.maxVisitors);
      if (band.maxVisitors === 0) this.pendingType = -1;
      else if (s.bar > 0 && s.bar % VT.arrivalEveryBars === 0) this.rollArrival(t1);
      if (this.pendingType >= 0 && !s.calm) {
        const max = Math.min(band.maxVisitors, LIMITS.visitors);
        // The 7-unit share: new arrivals wait until it fits.
        if (this.visitors.length < max && this.unitsInUse() + this.unitsOf(this.pendingType) <= VISITOR_UNIT_CAP) {
          if (this.spawn(this.pendingType, t1)) this.pendingType = -1;
        }
      }
    }
    // First visit: one Saucer passes through after 5 minutes of play, whatever the Strangeness.
    if (!this.firstSaucerDone && this.playedS >= VT.firstVisitS && !s.calm && this.enabledMask & (1 << Visitor.Saucer)) {
      if (this.visitors.length < LIMITS.visitors && this.unitsInUse() + this.unitsOf(Visitor.Saucer) <= VISITOR_UNIT_CAP) {
        if (this.spawn(Visitor.Saucer, t1, true)) this.firstSaucerDone = true;
      }
    }

    for (const v of this.visitors) {
      const b = v.body;
      if (w.get(b.id) !== b || b.gone) {
        v.done = true; // cleared, swallowed or swept away
        continue;
      }
      v.update(s);
    }
    this.carry();
    this.feeding(t1);
    this.healing(t1, goneAlone);

    // Departures.
    for (let i = this.visitors.length - 1; i >= 0; i--) {
      const v = this.visitors[i];
      if (!v.done) continue;
      this.visitors.splice(i, 1);
      for (const [id, a] of this.abductions) if (a.saucer === v) this.release(id, a.saucer.body.x, a.saucer.body.y, false, t1);
      const b = v.body;
      if (!b.gone && w.get(b.id) === b) w.kill(b, t1, DIED_DELETED, 0);
      w.events.push(Evt.visitorLeave, t1, b.id, -1, b.x, b.y, v.trapped ? 1 : 0, Kind.Visitor, v.type, v.trapped ? 1 : 0);
    }
  }

  /** Strangeness turned down below the head count: the longest-staying leave, one per bar. */
  private overBand(max: number): void {
    if (max <= 0) return;
    let here = 0;
    for (const v of this.visitors) if (!v.leaving) here++;
    if (here <= max) return;
    for (const v of this.visitors) {
      if (v.leaving || v.stays || (v instanceof Saucer && v.passThrough)) continue;
      v.leave();
      return;
    }
  }

  private rollArrival(t: number): void {
    const band = bandOf(this.world.macros.strangeness);
    const lonely = this.lonelyMass(t) >= 0 && (this.enabledMask & (1 << Visitor.Saucer)) !== 0;
    const p = band.arrival + (lonely ? VT.lonelyBonus : 0);
    if (this.rng.next() >= p) return;
    this.pendingType = this.pickType(lonely);
  }

  /** From the Style's likely list (equal weights) ∩ enabled ∩ built; a lonely big Mass calls a Saucer. */
  pickType(lonely: boolean): number {
    const likely = decVisitors(this.mem[STYLE_A + SR.visitors], this.mem[STYLE_A + SR.visitors + 1]);
    let cand = likely & this.enabledMask & IMPLEMENTED_MASK;
    // Phase 3: only the Saucer and Surveyor exist, so a Style whose cast isn't built yet gets them.
    if (!cand) cand = this.enabledMask & IMPLEMENTED_MASK;
    if (!cand) return -1;
    if (lonely && cand & (1 << Visitor.Saucer)) return Visitor.Saucer;
    let n = 0;
    for (let t = 0; t < 9; t++) if (cand & (1 << t)) n++;
    let k = Math.floor(this.rng.next() * n);
    for (let t = 0; t < 9; t++) if (cand & (1 << t) && k-- === 0) return t;
    return -1;
  }

  /** Bring a Visitor in from off-screen now. Returns it, or null if the type isn't built. */
  spawn(type: number, time: number, passThrough = false): VisitorBase | null {
    if (!(IMPLEMENTED_MASK & (1 << type))) return null;
    const w = this.world;
    const n = this.nextN++;
    const source = Source.VisitorBase + (n % 900);
    const side = Math.floor(this.rng.next() * 4);
    const hw = w.w / 2 + VT.offscreen;
    const hh = w.h / 2 + VT.offscreen;
    const u = this.rng.range(-0.35, 0.35);
    let x = passThrough ? -hw : side === 0 ? -hw : side === 1 ? hw : u * w.w;
    let y = passThrough ? u * w.h : side === 2 ? -hh : side === 3 ? hh : u * w.h;
    if (!Number.isFinite(x) || !Number.isFinite(y)) x = y = 0;
    const body = w.createVisitor(x, y, source, type, time);
    const seed = (Math.imul(this.seed, 7919) + Math.imul(n + 1, 104729)) >>> 0;
    const v = type === Visitor.Saucer ? new Saucer(this, source, body, seed, passThrough) : new Surveyor(this, source, body, seed);
    v.enter();
    this.visitors.push(v);
    w.events.push(Evt.visitorArrive, time, body.id, -1, x, y, 1, Kind.Visitor, type, passThrough ? 1 : 0);
    return v;
  }

  private byBody(id: number): VisitorBase | undefined {
    for (const v of this.visitors) if (v.body.id === id) return v;
    return undefined;
  }

  // ───────────────────────── Abductions ─────────────────────────

  /** Abductees hang under their Saucer, physically held (gravity and collisions don't move them). */
  private carry(): void {
    for (const [id, a] of this.abductions) {
      const m = this.world.get(id);
      if (!m || m.gone) {
        this.abductions.delete(id);
        a.saucer.onReleased(false);
        continue;
      }
      const sb = a.saucer.body;
      m.x = sb.x;
      m.y = sb.y - VT.carryDrop;
      m.vx = 0;
      m.vy = 0;
      m.flags = (m.flags | Flag.Held) & ~Flag.Parked;
    }
  }

  private abduct(saucerBody: number, id: number, source: number, time: number): void {
    const v = this.byBody(saucerBody);
    if (!(v instanceof Saucer) || v.source !== source || v.leaving || v.passThrough || v.abductee >= 0) return;
    const m = this.world.get(id);
    if (!m || m.gone || m.kind !== Kind.Mass || m.owner >= Source.VisitorBase) return;
    if (m.flags & (Flag.Held | Flag.Temporary | Flag.Dying) || this.abductions.has(id)) return;
    // Taken again before it healed: the original patch is what it heals back to.
    let prevPatch = m.patchOverride;
    for (const h of this.heals) if (h.id === id && h.slot === m.patchOverride) prevPatch = h.prev;
    this.abductions.set(id, { saucer: v, prevPatch });
    m.abductedBy = v.body.id;
    m.flags = (m.flags | Flag.Held) & ~Flag.Parked;
    m.vx = m.vy = 0;
    v.onAbducted(id, time);
    this.world.events.push(Evt.abduct, time, v.body.id, id, m.x, m.y, 1, Kind.Visitor, id, 0);
  }

  /**
   * Put an abductee down at (x, y): it's let go as if by a finger (parks or floats free). With
   * `alter`, it comes back on a patch slot whose bytes are damaged in Working Memory; both heal after
   * `VT.healBars`.
   */
  private release(id: number, x: number, y: number, alter: boolean, time: number): void {
    const a = this.abductions.get(id);
    if (!a) return;
    this.abductions.delete(id);
    const w = this.world;
    const m = w.get(id);
    a.saucer.onReleased(false);
    if (!m || m.gone) return;
    const hw = w.w / 2 - m.radius;
    const hh = w.h / 2 - m.radius;
    m.x = Number.isFinite(x) ? Math.max(-hw, Math.min(hw, x)) : 0;
    m.y = Number.isFinite(y) ? Math.max(-hh, Math.min(hh, y)) : 0;
    m.px = m.x;
    m.py = m.y;
    m.vx = m.vy = 0;
    m.abductedBy = -1;
    m.flags &= ~Flag.Held;
    const r = this.rec;
    r.fill(0);
    r[IF.type] = Intent.releaseObject;
    r[IF.time] = time;
    r[IF.source] = a.saucer.source;
    r[IF.p0] = id;
    r[IF.p0 + 1] = m.x;
    r[IF.p0 + 2] = m.y;
    w.applyIntent(Intent.releaseObject, r, 0, time);
    if (alter) {
      const prev = a.prevPatch;
      const { slot, role } = pickAlterSlot(a.saucer.rng, prev);
      const at = time + VT.healBars * w.transport.samplesPerBar;
      const addrs = this.wm ? alterPatch(this.wm, this.chipA(), role, a.saucer.rng, at) : [];
      this.send(a.saucer.source, Intent.setObjectValue, time, [id, 6, slot]);
      for (let i = this.heals.length - 1; i >= 0; i--) if (this.heals[i].id === id) this.heals.splice(i, 1);
      m.flags |= Flag.Corrupted;
      m.patchHealsTo = prev;
      this.heals.push({ id, slot, prev, at, source: a.saucer.source, addrs });
    }
    w.events.push(Evt.returned, time, a.saucer.body.id, id, m.x, m.y, 1, Kind.Visitor, id, alter ? 0 : 2);
  }

  /**
   * Every alteration fades: the bytes are unpinned at `at` (Working Memory's healer restores them) and
   * the slot goes back. Reseat clears the pins, so it ends the alteration at once; so does `now`.
   */
  private healing(t: number, now: boolean): void {
    for (let i = this.heals.length - 1; i >= 0; i--) {
      const h = this.heals[i];
      const reseated = h.addrs.length > 0 && this.wm !== undefined && !this.wm.pins.has(h.addrs[0]);
      if (h.at > t && !reseated && !now) continue;
      this.heals.splice(i, 1);
      if (now && this.wm) for (const a of h.addrs) this.wm.pins.delete(a);
      const m = this.world.get(h.id);
      if (!m || m.gone) continue;
      m.flags &= ~Flag.Corrupted;
      if (m.patchOverride === h.slot) this.send(h.source, Intent.setObjectValue, t, [h.id, 6, h.prev]);
    }
  }

  /** Throwing matter at a Visitor feeds it. */
  private feeding(t: number): void {
    if (!this.visitors.length) return;
    const v2 = VT.feedSpeed * VT.feedSpeed;
    for (const v of this.visitors) {
      if (v.leaving) continue;
      const vb = v.body;
      this.world.forEach((m) => {
        if (m.owner === v.source || m.flags & (Flag.Held | Flag.Parked | Flag.Temporary)) return;
        if (m.kind !== Kind.Mass && !(m.kind === Kind.Spark && m.flags & Flag.Audible)) return;
        if (m.vx * m.vx + m.vy * m.vy < v2) return;
        const r = vb.radius + m.radius + 0.01;
        const dx = m.x - vb.x;
        const dy = m.y - vb.y;
        if (dx * dx + dy * dy <= r * r) v.feed(t);
      });
    }
  }

  // ───────────────────────── Intents and events ─────────────────────────

  /**
   * SimCore.route calls this before the World. Returns true if the Intent was fully handled here
   * (the Visitors' own Intents, and touches aimed at a Visitor).
   */
  intercept(code: number, rec: Float64Array, off: number, time: number): boolean {
    const p = off + IF.p0;
    const source = rec[off + IF.source] | 0;
    const f = (i: number): number => (Number.isFinite(rec[p + i]) ? rec[p + i] : 0);
    switch (code) {
      case Intent.setVisitorEnabled: {
        const type = Math.round(f(0));
        if (type < 0 || type > 8) return false;
        if (f(1) > 0) this.enabledMask |= 1 << type;
        else {
          this.enabledMask &= ~(1 << type);
          for (const v of this.visitors) if (v.type === type) v.leave();
          if (this.pendingType === type) this.pendingType = -1;
        }
        return false; // the Governor / UI may mirror it too
      }
      case Intent.visitorControl: {
        const id = f(0) | 0;
        const v = this.visitors.find((x) => x.body.id === id);
        if (v && !v.leaving) {
          if ((f(1) | 0) === 1) v.rng.reseed(Math.floor(this.rng.next() * 0x100000000));
          // The first-visit Saucer is only passing through: its stay check is the only way it leaves.
          else if (!(v instanceof Saucer && v.passThrough)) v.body.flags ^= Flag.Immortal;
        }
        return true;
      }
      case Intent.abductObject:
        if (source >= Source.VisitorBase) this.abduct(f(0) | 0, f(1) | 0, source, time);
        return true;
      case Intent.returnObject: {
        if (source < Source.VisitorBase) return true;
        const id = f(1) | 0;
        const a = this.abductions.get(id);
        if (a && a.saucer.body.id === (f(0) | 0) && a.saucer.source === source) this.release(id, f(2), f(3), !a.saucer.leaving && !a.saucer.passThrough, time);
        return true;
      }
      case Intent.strikeObject:
      case Intent.moveObject:
      case Intent.releaseObject:
      case Intent.deleteObject:
      case Intent.setObjectValue:
      case Intent.dialPulsar:
        break;
      default:
        return false;
    }
    const id = f(0) | 0;
    const v = this.byBody(id);
    if (v) {
      if (source >= Source.VisitorBase) return true;
      switch (code) {
        case Intent.strikeObject:
          // A Visitor is strikeable (22): the World strikes it, and the Governor plays that as any strike.
          v.startle(this.contactX, this.contactY, time);
          return false;
        case Intent.moveObject:
          v.drag(f(1), f(2));
          break;
        case Intent.releaseObject:
          v.release(f(3), f(4), time);
          break;
        case Intent.deleteObject:
          v.fling(f(1), f(2));
          break;
      }
      return true;
    }
    if (source < Source.VisitorBase) {
      if (source === Source.Player) this.lastTouch.set(id, time);
      // Grab the abductee back: it's simply yours again (unaltered).
      const a = this.abductions.get(id);
      if (a && code !== Intent.setObjectValue && code !== Intent.dialPulsar) {
        const m = this.world.get(id);
        if (code === Intent.moveObject) {
          this.abductions.delete(id);
          if (m) m.abductedBy = -1;
          a.saucer.onReleased(true);
          if (m) this.world.events.push(Evt.returned, time, a.saucer.body.id, id, m.x, m.y, 1, Kind.Visitor, id, 1);
        } else if (m) {
          this.release(id, m.x, m.y, false, time);
          a.saucer.onReleased(true);
        }
      }
    }
    return false;
  }

  /** Every World Event (SimCore.dispatch). */
  onEvent(e: WorldEvent): void {
    switch (e.type) {
      case Evt.contact:
        if (e.a > 0) {
          this.contactX = e.x;
          this.contactY = e.y;
          for (const v of this.visitors) {
            const b = v.body;
            const d = Math.hypot(b.x - e.x, b.y - e.y);
            if (d <= b.radius + VT.startleSu) v.startle(e.x, e.y, e.time);
          }
        }
        return;
      case Evt.objectBorn: {
        const m = this.world.get(e.id);
        if (!m || m.owner < Source.VisitorBase || m.kind === Kind.Visitor) return;
        for (const v of this.visitors) if (v.source === m.owner) v.onPlanted(m.id, m.kind);
        return;
      }
      case Evt.objectDied: {
        this.lastTouch.delete(e.id);
        for (const v of this.visitors) {
          if (v.body.id === e.id) {
            v.done = true;
            if (e.a === DIED_SWALLOWED) v.trapped = true;
          } else v.onMatterDied(e.id);
        }
        return;
      }
    }
  }

  /** Snapshot header fields this module owns. */
  writeSnapshot(h: Float64Array): void {
    h[SH.visitorCount] = this.visitors.length;
    h[SH.visitorEnabledMask] = this.enabledMask;
    h[SNAP_FIRST_SAUCER_DONE] = this.firstSaucerDone ? 1 : 0;
  }

  /** Persisted settings: the lead keeps these across sessions. */
  persistent(): { firstSaucerDone: boolean; playedS: number } {
    return { firstSaucerDone: this.firstSaucerDone, playedS: Math.round(this.playedS) };
  }

  /** Test/diagnostic: the matter currently abducted. */
  abducted(): number[] {
    return [...this.abductions.keys()];
  }
}
