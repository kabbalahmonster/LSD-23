/**
 * Generic unit pool and Pressure (design/23-music-and-audio-spec.md §Pressure, rule 7).
 * Works for any chip: units are tokens (Halcyon's operators, Sparrow's cells…), voices are slots.
 *
 * Conservation: every unit is always exactly one of: free, permanent, or owned by one voice
 * (the Keeper's reservation is owned by the Keeper voice). Units are never created or destroyed.
 *
 * Stage evaluation each chip tick, on 250 ms-smoothed Free and Waiting, in the spec's order:
 *   1st Crush (4)  Waiting ≥ pool size
 *   2nd Share (3)  Waiting ≥ 1 and all non-Keeper voices at Thin
 *   3rd Abundant (1)  Free ≥ pressureFree and Waiting 0
 *   4th Thin (2)   anything else
 * Allocation-free after construction.
 */
import type { TierCosts } from './socket';
import { Tier, Pressure } from '../core/types';

export interface PoolConfig {
  units: number;
  tiers: TierCosts;
  keeperUnits: number;
  pressureFree: number;
  permanentUnits: number;
  maxVoices: number;
  tickHz: number;
  /** Max units held by Visitors in total (12-visitors.md). */
  visitorCap?: number;
  /** Ticks a voice stays suspended at Crush before rejoining the queue. */
  suspendTicks?: number;
}

export const FREE = -1;
export const PERMANENT = -2;

export class UnitPool {
  /** Units this pool currently has: its share of the 23. Everything below reads this; `owner` is sized for the most it can ever have. */
  n: number;
  readonly cfg: Required<PoolConfig>;
  /** The chip's own figures at the capacity it was built with; setUnits scales from these. */
  private readonly capacity: number;
  private readonly basePressureFree: number;
  private readonly baseKeeper: number;
  /** Unit → owner voice slot, FREE or PERMANENT. */
  readonly owner: Int16Array;
  readonly active: Uint8Array;
  /** Requested tier (Tier.*). */
  readonly want: Uint8Array;
  /** Units held (including borrowed). */
  readonly units: Uint8Array;
  readonly borrowed: Uint8Array;
  readonly keeper: Uint8Array;
  readonly visitor: Uint8Array;
  readonly sharing: Uint8Array;
  /** Pinned voices (diagnostic stress mode) are never thinned, shared or suspended. */
  readonly pinned: Uint8Array;
  /** Ticks of suspension left (Crush). */
  readonly suspended: Uint16Array;
  /** Loudness of each voice (0..1), written by the chip each voice tick. */
  readonly loud: Float32Array;
  readonly priority: Float32Array;
  readonly age: Float64Array;
  readonly waitSince: Float64Array;
  readonly lastGrant: Float64Array;

  stage: number = Pressure.Abundant;
  /** Raw values from the last tick. */
  pool = 0;
  free = 0;
  waiting = 0;
  /** Waiting that isn't for units (Mnemosyne: voices with no read head). Set by the chip, counted in `waiting`. */
  extraWaiting = 0;
  smFree = 0;
  smWaiting = 0;
  tickCount = 0;
  private stamp = 0;
  private readonly alpha: number;
  private lastSuspend = -1000;
  private readonly tierList: Int32Array; // ascending unit costs of Thin, Medium, Full

  constructor(cfg: PoolConfig) {
    this.cfg = { visitorCap: 7, suspendTicks: Math.round(cfg.tickHz), ...cfg };
    this.n = cfg.units;
    this.capacity = cfg.units;
    this.basePressureFree = cfg.pressureFree;
    this.baseKeeper = cfg.keeperUnits;
    this.owner = new Int16Array(cfg.units).fill(FREE);
    const perm = Math.min(cfg.permanentUnits, cfg.units);
    for (let u = 0; u < perm; u++) this.owner[u] = PERMANENT;
    const m = cfg.maxVoices;
    this.active = new Uint8Array(m);
    this.want = new Uint8Array(m);
    this.units = new Uint8Array(m);
    this.borrowed = new Uint8Array(m);
    this.keeper = new Uint8Array(m);
    this.visitor = new Uint8Array(m);
    this.sharing = new Uint8Array(m);
    this.pinned = new Uint8Array(m);
    this.suspended = new Uint16Array(m);
    this.loud = new Float32Array(m);
    this.priority = new Float32Array(m);
    this.age = new Float64Array(m);
    this.waitSince = new Float64Array(m);
    this.lastGrant = new Float64Array(m);
    this.alpha = 1 - Math.exp(-1 / (0.25 * cfg.tickHz));
    this.tierList = Int32Array.from([cfg.tiers.thin, cfg.tiers.medium, cfg.tiers.full]);
    this.free = this.countFree();
    this.smFree = this.free;
    this.pool = this.n - perm;
  }

  // ───────────── helpers ─────────────

  cost(tier: number): number {
    switch (tier) {
      case Tier.Thin:
        return this.cfg.tiers.thin;
      case Tier.Medium:
        return this.cfg.tiers.medium;
      case Tier.Full:
        return this.cfg.tiers.full;
      case Tier.Keeper:
        return this.cfg.keeperUnits;
      default:
        return 0;
    }
  }

  /** Highest tier whose cost fits `units` (Tier.None if none). */
  tierOf(units: number): number {
    if (units >= this.cfg.tiers.full) return Tier.Full;
    if (units >= this.cfg.tiers.medium) return Tier.Medium;
    if (units >= this.cfg.tiers.thin) return Tier.Thin;
    return Tier.None;
  }

  /** Largest tier cost ≤ limit (0 if none). */
  private fitCost(limit: number): number {
    const t = this.tierList;
    for (let i = t.length - 1; i >= 0; i--) if (t[i] <= limit) return t[i];
    return 0;
  }

  countFree(): number {
    let f = 0;
    for (let u = 0; u < this.n; u++) if (this.owner[u] === FREE) f++;
    return f;
  }

  keeperReserved(): number {
    let k = 0;
    for (let u = 0; u < this.n; u++) {
      const o = this.owner[u];
      if (o >= 0 && this.keeper[o]) k++;
    }
    return k;
  }

  visitorUnits(): number {
    let k = 0;
    for (let u = 0; u < this.n; u++) {
      const o = this.owner[u];
      if (o >= 0 && this.visitor[o]) k++;
    }
    return k;
  }

  /** held + reserved + free + permanent === units. */
  conserved(): boolean {
    let held = 0;
    let free = 0;
    let perm = 0;
    for (let u = 0; u < this.n; u++) {
      const o = this.owner[u];
      if (o === FREE) free++;
      else if (o === PERMANENT) perm++;
      else if (o >= 0 && o < this.active.length && this.active[o]) held++;
      else return false;
    }
    let sum = 0;
    for (let v = 0; v < this.active.length; v++) sum += this.units[v];
    return held + free + perm === this.n && sum === held;
  }

  private take(v: number, k: number): number {
    let got = 0;
    for (let u = 0; u < this.n && got < k; u++) {
      if (this.owner[u] === FREE) {
        this.owner[u] = v;
        got++;
      }
    }
    this.units[v] += got;
    if (got > 0) this.lastGrant[v] = ++this.stamp;
    return got;
  }

  private give(v: number, k: number): void {
    let left = k;
    for (let u = this.n - 1; u >= 0 && left > 0; u--) {
      if (this.owner[u] === v) {
        this.owner[u] = FREE;
        left--;
      }
    }
    this.units[v] -= k - left;
    if (this.borrowed[v] > this.units[v]) this.borrowed[v] = this.units[v];
    if (this.units[v] === 0) this.waitSince[v] = ++this.stamp;
  }

  private transfer(from: number, to: number, k: number): void {
    let left = k;
    for (let u = this.n - 1; u >= 0 && left > 0; u--) {
      if (this.owner[u] === from) {
        this.owner[u] = to;
        left--;
      }
    }
    const moved = k - left;
    this.units[from] -= moved;
    if (this.borrowed[from] > this.units[from]) this.borrowed[from] = this.units[from];
    this.units[to] += moved;
    this.lastGrant[to] = ++this.stamp;
    if (this.units[from] === 0) this.waitSince[from] = this.stamp;
  }

  private isWaiting(v: number): boolean {
    return this.active[v] === 1 && this.want[v] !== Tier.None && this.units[v] === 0 && this.suspended[v] === 0 && this.keeper[v] === 0;
  }

  private visitorRoom(v: number): number {
    if (!this.visitor[v]) return 1 << 20;
    return Math.max(0, this.cfg.visitorCap - this.visitorUnits());
  }

  // ───────────── requests ─────────────

  /** Claim units for voice slot `v`. Returns units granted now (0 = waiting). */
  claim(v: number, tier: number, priority: number, keeper: boolean, visitor: boolean): number {
    if (this.active[v]) return this.retier(v, tier);
    this.active[v] = 1;
    this.want[v] = keeper ? Tier.Keeper : tier;
    this.units[v] = 0;
    this.borrowed[v] = 0;
    this.keeper[v] = keeper ? 1 : 0;
    this.visitor[v] = visitor ? 1 : 0;
    this.sharing[v] = 0;
    this.pinned[v] = 0;
    this.suspended[v] = 0;
    this.loud[v] = 0;
    this.priority[v] = priority;
    this.age[v] = ++this.stamp;
    this.waitSince[v] = this.stamp;
    if (keeper) {
      this.reserveKeeper(v);
      return this.units[v];
    }
    if (this.want[v] === Tier.None) return 0;
    return this.grantBest(v, this.cost(this.want[v]));
  }

  /**
   * Keeper semantics (23 §Leash values, Keeper strength). priority ≥ 1: full Keeper, never taken.
   * priority < 1: half Keeper (Drift) — at Crush it yields all but a Thin share of its reservation to the
   * queue (the kick stays a kick, thinner), and takes it back once Crush ends. It is never suspended or
   * time-shared. keeper=false turns a Keeper into an ordinary voice at `tier` (Feral, or a former anchor).
   */
  setKeeper(v: number, keeper: boolean, tier: number, priority: number): number {
    if (!this.active[v]) return 0;
    this.priority[v] = priority;
    if (keeper && !this.keeper[v]) {
      this.keeper[v] = 1;
      this.want[v] = Tier.Keeper;
      this.sharing[v] = 0;
      this.suspended[v] = 0;
      this.reserveKeeper(v);
    } else if (!keeper && this.keeper[v]) {
      this.keeper[v] = 0;
      this.want[v] = tier;
      const c = this.cost(tier);
      const own = this.units[v] - this.borrowed[v];
      if (own > c) this.give(v, own - c);
    } else if (!keeper) return this.retier(v, tier);
    return this.units[v];
  }

  /** Half Keepers yield to Crush; everyone gets their reservation back after. */
  private keeperPressure(): void {
    const need = this.cfg.keeperUnits;
    const thin = this.cfg.tiers.thin;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || !this.keeper[v]) continue;
      const own = this.units[v] - this.borrowed[v];
      if (this.stage === Pressure.Crush && this.priority[v] < 1) {
        if (this.borrowed[v] > 0) this.returnBorrowed(v);
        if (this.units[v] > thin) {
          this.give(v, this.units[v] - thin);
          this.serveWaiting(false);
        }
      } else if (own < need) {
        if (this.priority[v] >= 1) this.reserveKeeper(v);
        // Hysteresis: a yielded half Keeper takes its share back only once sharing is over.
        else if (this.stage <= Pressure.Thin) this.take(v, Math.min(need - own, this.countFree()));
      }
    }
  }

  /** Change a voice's requested tier (e.g. a Mass grew past 0.09 su). */
  retier(v: number, tier: number): number {
    if (!this.active[v]) return 0;
    if (this.keeper[v]) return this.units[v];
    this.want[v] = tier;
    const c = this.cost(tier);
    const own = this.units[v] - this.borrowed[v];
    if (own > c) this.give(v, own - c);
    else if (own < c && this.stage === Pressure.Abundant && this.free > 0) {
      const room = Math.min(this.countFree(), this.visitorRoom(v));
      const target = this.fitCost(Math.min(c, own + room));
      if (target > own) this.take(v, target - own);
    }
    return this.units[v];
  }

  private grantBest(v: number, desired: number): number {
    const free = this.countFree();
    const limit = Math.min(desired, free, this.visitorRoom(v));
    const g = this.fitCost(limit);
    if (g > 0) return this.take(v, g);
    return 0;
  }

  private reserveKeeper(v: number): void {
    const need = this.cfg.keeperUnits;
    let guard = 64;
    while (this.countFree() < need - (this.units[v] - this.borrowed[v]) && guard-- > 0) {
      // Thin the quietest (Visitors first); once everyone is Thin, take a whole voice's units.
      const t = this.pickThinVictim();
      if (t >= 0) this.thinOne(t);
      else {
        const q = this.pickQuietest(true);
        if (q < 0) break;
        this.give(q, this.units[q]);
      }
    }
    this.take(v, Math.min(Math.max(0, need - (this.units[v] - this.borrowed[v])), this.countFree()));
  }

  /** Release every unit of voice `v` (including borrowed ones) and free the slot. */
  release(v: number): void {
    if (!this.active[v]) return;
    this.give(v, this.units[v]);
    for (let u = 0; u < this.n; u++) if (this.owner[u] === v) this.owner[u] = FREE;
    this.active[v] = 0;
    this.units[v] = 0;
    this.borrowed[v] = 0;
    this.keeper[v] = 0;
    this.visitor[v] = 0;
    this.sharing[v] = 0;
    this.pinned[v] = 0;
    this.suspended[v] = 0;
    this.want[v] = 0;
    this.loud[v] = 0;
  }

  /** Borrow up to `k` free units for a recipe (only when Abundant). Returns units borrowed. */
  borrow(v: number, k: number): number {
    if (!this.active[v] || k <= 0) return 0;
    if (this.stage !== Pressure.Abundant && !this.keeper[v]) return 0;
    const got = this.take(v, Math.min(k, this.countFree(), this.visitorRoom(v)));
    this.borrowed[v] += got;
    return got;
  }

  /** Borrow regardless of stage (one unit for the anchor's X snare, or an echo). */
  borrowAny(v: number, k: number): number {
    if (!this.active[v] || k <= 0) return 0;
    const got = this.take(v, Math.min(k, this.countFree(), this.visitorRoom(v)));
    this.borrowed[v] += got;
    return got;
  }

  returnBorrowed(v: number): void {
    const b = this.borrowed[v];
    if (b > 0) this.give(v, b);
    this.borrowed[v] = 0;
  }

  // ───────────── Pressure ─────────────

  private thinOne(v: number): boolean {
    if (this.borrowed[v] > 0) {
      this.returnBorrowed(v);
      return true;
    }
    const u = this.units[v];
    const t = this.tierList;
    let lower = 0;
    for (let i = t.length - 1; i >= 0; i--) {
      if (t[i] < u) {
        lower = t[i];
        break;
      }
    }
    if (lower <= 0 || lower >= u) return false;
    this.give(v, u - lower);
    return true;
  }

  /** Visitors first, then the player's quietest voice above Thin. Never the Keeper. */
  private pickThinVictim(): number {
    let best = -1;
    let bestScore = Infinity;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || this.keeper[v] || this.pinned[v]) continue;
      if (this.units[v] <= this.cfg.tiers.thin && this.borrowed[v] === 0) continue;
      const score = (this.visitor[v] ? -10 : 0) + this.loud[v] + this.priority[v] * 0.01;
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  /** Quietest non-Keeper voice holding units (oldest breaks ties). */
  private pickQuietest(holding: boolean): number {
    let best = -1;
    let bestScore = Infinity;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || this.keeper[v] || this.pinned[v]) continue;
      if (holding && this.units[v] === 0) continue;
      const score = (this.visitor[v] ? -10 : 0) + this.loud[v] + this.age[v] * 1e-9;
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  private oldestWaiting(): number {
    let best = -1;
    let bestScore = Infinity;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.isWaiting(v)) continue;
      if (this.visitor[v] && this.visitorRoom(v) < this.cfg.tiers.thin) continue;
      const score = this.waitSince[v] - this.priority[v] * 1e6;
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  private allNonKeeperThin(): boolean {
    for (let v = 0; v < this.active.length; v++) {
      if (this.active[v] && !this.keeper[v] && !this.pinned[v] && this.units[v] > this.cfg.tiers.thin) return false;
    }
    return true;
  }

  private serveWaiting(full: boolean): void {
    let guard = this.active.length;
    while (guard-- > 0) {
      const free = this.countFree();
      if (free < this.cfg.tiers.thin) return;
      const v = this.oldestWaiting();
      if (v < 0) return;
      if (full) this.grantBest(v, this.cost(this.want[v]));
      else this.grantBest(v, this.cfg.tiers.thin);
      if (this.units[v] === 0) return;
    }
  }

  /** Count raw pool, free, waiting. */
  measure(): void {
    const perm = Math.min(this.cfg.permanentUnits, this.n);
    this.pool = this.n - perm - this.keeperReserved();
    this.free = this.countFree();
    let w = 0;
    for (let v = 0; v < this.active.length; v++) if (this.isWaiting(v)) w += this.cfg.tiers.thin;
    this.waiting = w + this.extraWaiting;
  }

  /** One chip tick of Pressure. */
  tick(): void {
    this.tickCount++;
    // Suspension timers: back in the queue when they run out.
    for (let v = 0; v < this.active.length; v++) {
      if (this.suspended[v] > 0 && --this.suspended[v] === 0) this.waitSince[v] = ++this.stamp;
    }
    this.measure();
    const a = this.alpha;
    this.smFree += (this.free - this.smFree) * a;
    this.smWaiting += (this.waiting - this.smWaiting) * a;

    const sW = this.smWaiting;
    const sF = this.smFree;
    const pool = Math.max(1, this.pool);
    if (sW >= pool) this.stage = Pressure.Crush;
    else if (sW >= 0.5 && this.allNonKeeperThin()) this.stage = Pressure.Share;
    else if (sF >= this.cfg.pressureFree - 1e-6 && sW < 0.5) this.stage = Pressure.Abundant;
    else this.stage = Pressure.Thin;

    this.keeperPressure();
    // Serve the queue with whatever is free.
    this.serveWaiting(this.stage === Pressure.Abundant);

    if (this.stage === Pressure.Thin) {
      this.measure();
      if (this.waiting > 0 || this.free === 0) {
        const t = this.pickThinVictim();
        if (t >= 0 && this.thinOne(t)) this.serveWaiting(false);
      }
    } else if (this.stage === Pressure.Share || this.stage === Pressure.Crush) {
      this.rotate();
      if (this.stage === Pressure.Crush && this.tickCount - this.lastSuspend >= 4) this.suspendOne();
    }

    // Sharing flags: everyone in the rotation while sharing.
    const sharingNow = this.stage >= Pressure.Share;
    for (let v = 0; v < this.active.length; v++) this.sharing[v] = sharingNow && this.active[v] && !this.keeper[v] && !this.pinned[v] ? 1 : 0;

    // Recovery: loudest thinned voice regains one tier, at most once per tick.
    if (sF >= this.cfg.pressureFree - 1e-6 && this.extraWaiting === 0) this.recoverOne();
    this.measure();
  }

  /** Share: units move on by one voice per tick, round-robin. */
  private rotate(): void {
    const to = this.oldestWaiting();
    if (to < 0) return;
    if (this.countFree() >= this.cfg.tiers.thin) {
      this.grantBest(to, this.cfg.tiers.thin);
      return;
    }
    // Donor: the non-Keeper voice that has held its units longest.
    let from = -1;
    let oldest = Infinity;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || this.keeper[v] || this.pinned[v] || this.units[v] === 0 || v === to) continue;
      if (this.lastGrant[v] < oldest) {
        oldest = this.lastGrant[v];
        from = v;
      }
    }
    if (from < 0) return;
    if (this.visitor[to] && !this.visitor[from] && this.visitorRoom(to) < this.cfg.tiers.thin) return;
    this.transfer(from, to, Math.min(this.units[from], this.cfg.tiers.thin));
  }

  /** Crush: suspend the oldest, quietest sounding voice; its units go to the queue. */
  private suspendOne(): void {
    let best = -1;
    let bestScore = Infinity;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || this.keeper[v] || this.pinned[v] || this.units[v] === 0) continue;
      // Older and quieter → lower score.
      const score = this.loud[v] * 4 + this.age[v] / (this.stamp + 1);
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
    if (best < 0) return;
    this.give(best, this.units[best]);
    this.suspended[best] = this.cfg.suspendTicks;
    this.lastSuspend = this.tickCount;
    this.serveWaiting(false);
  }

  private recoverOne(): void {
    let best = -1;
    let bestLoud = -1;
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || this.keeper[v] || this.units[v] === 0) continue;
      const own = this.units[v] - this.borrowed[v];
      if (own >= this.cost(this.want[v])) continue;
      if (this.loud[v] > bestLoud) {
        bestLoud = this.loud[v];
        best = v;
      }
    }
    if (best < 0) return;
    const own = this.units[best] - this.borrowed[best];
    const t = this.tierList;
    let next = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] > own) {
        next = t[i];
        break;
      }
    }
    const c = Math.min(next, this.cost(this.want[best]));
    const need = c - own;
    if (need > 0 && need <= this.countFree() && need <= this.visitorRoom(best)) this.take(best, need);
  }

  /**
   * Daughterboard and Threshold migration (15, rule 7): this chip's share of the 23 becomes `k`. Allocation-free.
   * pressureFree and the Keeper's reservation scale with the share. Shrinking takes the units back the way Pressure
   * would (borrowed, then Visitors, then the quietest thinned a tier, then a whole voice, which then waits) and never
   * from the Keeper while it can keep what the share holds. A claim above what the share holds has the highest tier that fits.
   */
  setUnits(units: number): void {
    const k = Math.max(0, Math.min(this.capacity, Math.round(units) || 0));
    if (k === this.n) return;
    const cfg = this.cfg;
    cfg.keeperUnits = Math.min(this.baseKeeper, k);
    cfg.pressureFree = Math.max(1, Math.round((this.basePressureFree * k) / this.capacity));
    if (k > this.n) {
      const perm = Math.min(cfg.permanentUnits, this.capacity);
      for (let u = this.n; u < k; u++) this.owner[u] = u < perm ? PERMANENT : FREE;
      this.n = k;
      this.measure();
      return;
    }
    // How many units must come back before the rest fit below k (a permanent unit past k simply goes with the share).
    let held = 0;
    for (let u = 0; u < this.n; u++) if (this.owner[u] !== FREE && !(this.owner[u] === PERMANENT && u >= k)) held++;
    let guard = this.active.length * 4;
    while (held > k && guard-- > 0) {
      const before = this.countFree();
      const t = this.pickThinVictim();
      if (t < 0 || !this.thinOne(t)) {
        const q = this.pickQuietest(true);
        if (q >= 0) this.give(q, this.units[q]);
        else {
          // Only Keepers are left, on a share smaller than their reservation: they keep what fits.
          let v = -1;
          for (let i = 0; i < this.active.length && v < 0; i++) if (this.active[i] && this.units[i] > 0) v = i;
          if (v < 0) break;
          this.give(v, 1);
        }
      }
      held -= this.countFree() - before;
    }
    // Everything still held moves below k; the free units left above k go with the share.
    let low = 0;
    for (let u = k; u < this.n; u++) {
      const o = this.owner[u];
      if (o !== FREE && o !== PERMANENT) {
        while (low < k && this.owner[low] !== FREE) low++;
        if (low < k) this.owner[low] = o;
        else if (o >= 0) this.units[o]--; // can't happen once held ≤ k; kept so the books always balance
      }
      this.owner[u] = FREE;
    }
    this.n = k;
    this.measure();
    if (this.smFree > this.free) this.smFree = this.free;
  }

  /**
   * For a chip whose fixed cost depends on its share (Marrow's filter is fitted only if the share holds it): set what
   * is permanent, the Keeper's reservation and pressureFree. Call after setUnits, which scales the last two its generic
   * way. Allocation-free. Units for a new permanent part come back the way Pressure takes them.
   */
  setBudget(permanent: number, keeperUnits: number, pressureFree: number): void {
    const cfg = this.cfg;
    const p = Math.max(0, Math.min(this.n, permanent));
    cfg.keeperUnits = keeperUnits;
    cfg.pressureFree = pressureFree;
    cfg.permanentUnits = p;
    for (let u = 0; u < this.n; u++) if (this.owner[u] === PERMANENT && u >= p) this.owner[u] = FREE;
    // A Keeper holding more than its new reservation gives the rest back.
    for (let v = 0; v < this.active.length; v++) {
      if (!this.active[v] || !this.keeper[v]) continue;
      const own = this.units[v] - this.borrowed[v];
      if (own > keeperUnits) this.give(v, own - keeperUnits);
    }
    // The permanent part sits on the lowest units: whoever is there moves up, once enough have been freed.
    let need = 0;
    for (let u = 0; u < p; u++) if (this.owner[u] !== PERMANENT) need++;
    let guard = this.active.length * 4;
    while (this.countFree() < need && guard-- > 0) {
      const t = this.pickThinVictim();
      if (t >= 0 && this.thinOne(t)) continue;
      const q = this.pickQuietest(true);
      if (q >= 0) this.give(q, this.units[q]);
      else {
        let v = -1;
        for (let i = 0; i < this.active.length && v < 0; i++) if (this.active[i] && this.units[i] > 0) v = i;
        if (v < 0) break;
        this.give(v, 1);
      }
    }
    let high = p;
    for (let u = 0; u < p; u++) {
      const o = this.owner[u];
      if (o === PERMANENT) continue;
      if (o !== FREE) {
        while (high < this.n && this.owner[high] !== FREE) high++;
        if (high < this.n) this.owner[high] = o;
      }
      this.owner[u] = PERMANENT;
    }
    this.measure();
    if (this.smFree > this.free) this.smFree = this.free;
  }

  /** Return everything (reset). Permanent units stay permanent. */
  reset(): void {
    for (let v = 0; v < this.active.length; v++) this.release(v);
    for (let u = 0; u < this.n; u++) if (this.owner[u] !== PERMANENT) this.owner[u] = FREE;
    this.stage = Pressure.Abundant;
    this.measure();
    this.smFree = this.free;
    this.smWaiting = 0;
  }
}
