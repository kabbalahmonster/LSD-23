/**
 * The Swarm (12): a particle routine running without a supervisor (18), whose mind is boids
 * flocking. 23 to 64 boids fly as one flock with cohesion, alignment and separation, drawn to the
 * player's finger, steering clear of Masses and splitting around Voids. Up to 8 of them are real,
 * audible Sparks it planted (Intent.createSparks, so they're Flag.Temporary); the rest live only in
 * its mind and in the Visible World. Its Sparks cross Strings like any Spark, so luring the flock
 * across a String plucks it.
 *
 * Sound: a granular hat cloud. On each sixteenth it may strike its own body (its Medium hat claim),
 * more often the bigger the flock and the busier its mood. Its Sparks tick on whatever they hit.
 *
 * It steers and keeps warm only its own Sparks (its own temporary matter, at step 3, before
 * integration), as a Law would; it never moves anyone else's.
 */
import { Flag, Kind } from '../core/types';
import { Intent } from '../core/protocol';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

const MAX = VT.flockMax;

interface Obstacle {
  x: number;
  y: number;
  r: number;
}

export class Swarm extends VisitorBase {
  /** Boids in the flock (23..64). */
  n: number;
  readonly fx = new Float32Array(MAX);
  readonly fy = new Float32Array(MAX);
  readonly fvx = new Float32Array(MAX);
  readonly fvy = new Float32Array(MAX);
  /** The audible Spark flying as each boid (−1 none). */
  readonly sparkOf = new Int32Array(MAX).fill(-1);
  private goalX = 0;
  private goalY = 0;
  private goalUntil = 0;
  private plantAt = -1;
  private last16 = -1;
  private readonly obs: Obstacle[] = [];
  private nObs = 0;
  private readonly tmp = { x: 0, y: 0 };

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Swarm, source, body, seed, VT.swarmStay);
    body.radius = VT.swarmRadius;
    // Arrives small and grows when fed (to 64).
    this.n = VT.flockMin + Math.floor(this.rng.next() * 18);
    for (let i = 0; i < MAX; i++) {
      const a = this.rng.next() * Math.PI * 2;
      const r = 0.01 + 0.05 * this.rng.next();
      this.fx[i] = body.x + Math.cos(a) * r;
      this.fy[i] = body.y + Math.sin(a) * r;
      this.fvx[i] = Math.cos(a) * 0.05;
      this.fvy[i] = Math.sin(a) * 0.05;
    }
  }

  /** Audible Sparks it holds now. */
  get audible(): number {
    let c = 0;
    for (let i = 0; i < this.n; i++) if (this.sparkOf[i] >= 0) c++;
    return c;
  }

  protected override arrived(): void {
    if (this.leaving) return;
    this.setState(VState.Flocking);
    this.body.trappable = true;
  }

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    if (this.state !== VState.Flocking && !this.moving) this.setState(VState.Flocking);
    const t = s.t1;
    const tr = this.tr;
    // Wander: a new goal every 1–3 bars, away from Voids.
    if (t >= this.goalUntil) {
      for (let k = 0; k < 4; k++) {
        this.randomPoint(this.tmp, 0.7);
        if (!this.nearVoid(this.tmp.x, this.tmp.y, 0.1)) break;
      }
      this.goalX = this.tmp.x;
      this.goalY = this.tmp.y;
      this.goalUntil = t + this.rng.range(1, 3) * tr.samplesPerBar;
    }
    if (s.calm) return;
    // Audible Sparks: as many as its mood asks for (1..8), planted a few at a time.
    const want = Math.max(1, Math.min(VT.audibleMax, Math.round(2 + 6 * this.mood)));
    const have = this.audible;
    if (this.plantAt >= 0 && t - this.plantAt > 0.25 * tr.sampleRate) this.plantAt = -1;
    if (have < want && this.plantAt < 0) {
      const i = this.freeBoid();
      if (i >= 0) {
        this.send(Intent.createSparks, t, [this.fx[i], this.fy[i], this.fvx[i], this.fvy[i], Math.min(3, want - have)]);
        this.plantAt = t;
      }
    }
    // The hat cloud: decide each sixteenth one ahead, so it lands on the grid.
    const k = Math.floor(tr.beatAt(t) * 4 + 1e-6);
    if (k !== this.last16) {
      this.last16 = k;
      const p = (this.n / MAX) * (VT.hatBase + VT.hatMood * this.mood);
      if (this.rng.next() < p) {
        const st = this.rng.range(VT.hatStrength[0], VT.hatStrength[1]) * (0.6 + 0.4 * (this.n / MAX));
        this.strikeSelf(tr.sampleAtBeat((k + 1) / 4), st);
      }
    }
  }

  private freeBoid(): number {
    for (let i = 0; i < this.n; i++) if (this.sparkOf[i] < 0) return i;
    return -1;
  }

  override onPlanted(id: number, kind: number): void {
    if (kind !== Kind.Spark) return;
    const i = this.freeBoid();
    if (i < 0) return;
    this.sparkOf[i] = id;
    this.plantAt = -1;
    const m = this.host.world.get(id) as Body | undefined;
    if (m) {
      // It flies as that boid from now on.
      this.fx[i] = m.x;
      this.fy[i] = m.y;
    }
  }

  override onMatterDied(id: number): void {
    for (let i = 0; i < MAX; i++) if (this.sparkOf[i] === id) this.sparkOf[i] = -1;
  }

  /** The flock flies every step (dragged, arriving and leaving too). */
  protected override always(s: StepInfo): void {
    const dt = Math.min(0.05, s.dt);
    if (!(dt > 0)) return;
    const w = this.host.world;
    // Where it's drawn: the finger (dragged, or recently touching), else its goal.
    let ax = this.goalX;
    let ay = this.goalY;
    const f = this.host.finger();
    const flocking = this.state === VState.Flocking || this.state === VState.Startled;
    if (this.dragging || !flocking) {
      ax = this.bx;
      ay = this.by;
    } else if (f.down || s.t1 - f.t < VT.fingerS * this.tr.sampleRate) {
      ax = f.x;
      ay = f.y;
    }
    this.gatherObstacles();
    const n = this.n;
    const see2 = VT.boidSee * VT.boidSee;
    const sep2 = VT.boidSep * VT.boidSep;
    const vmax = VT.boidSpeed + VT.boidSpeedMood * this.mood + (this.leaving ? 0.6 : 0);
    const hw = w.w / 2;
    const hh = w.h / 2;
    for (let i = 0; i < n; i++) {
      const x = this.fx[i];
      const y = this.fy[i];
      let cx = 0;
      let cy = 0;
      let avx = 0;
      let avy = 0;
      let sx = 0;
      let sy = 0;
      let c = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const dx = this.fx[j] - x;
        const dy = this.fy[j] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > see2) continue;
        cx += this.fx[j];
        cy += this.fy[j];
        avx += this.fvx[j];
        avy += this.fvy[j];
        c++;
        if (d2 < sep2 && d2 > 1e-12) {
          const d = Math.sqrt(d2);
          sx -= (dx / d) * (VT.boidSep - d);
          sy -= (dy / d) * (VT.boidSep - d);
        }
      }
      let ux = 0;
      let uy = 0;
      if (c > 0) {
        ux += (cx / c - x) * VT.boidCohesion + (avx / c - this.fvx[i]) * VT.boidAlign;
        uy += (cy / c - y) * VT.boidCohesion + (avy / c - this.fvy[i]) * VT.boidAlign;
        ux += sx * VT.boidSeparate * 40;
        uy += sy * VT.boidSeparate * 40;
      }
      // Lead: toward the attractor.
      const lx = ax - x;
      const ly = ay - y;
      const ld = Math.hypot(lx, ly);
      if (ld > 1e-6) {
        const pull = VT.boidLead * Math.min(1, ld / 0.15);
        ux += (lx / ld) * pull;
        uy += (ly / ld) * pull;
      }
      // Masses: steer clear. Voids: split around them (wider berth).
      for (let o = 0; o < this.nObs; o++) {
        const ob = this.obs[o];
        const dx = x - ob.x;
        const dy = y - ob.y;
        const d = Math.hypot(dx, dy);
        if (d < ob.r && d > 1e-6) {
          const k = (VT.boidAvoid * (ob.r - d)) / ob.r;
          ux += (dx / d) * k;
          uy += (dy / d) * k;
        }
      }
      // Walls (not while it's leaving: it goes off-screen).
      if (!this.leaving) {
        const m = 0.06;
        if (x < -hw + m) ux += VT.boidAvoid * 0.5;
        if (x > hw - m) ux -= VT.boidAvoid * 0.5;
        if (y < -hh + m) uy += VT.boidAvoid * 0.5;
        if (y > hh - m) uy -= VT.boidAvoid * 0.5;
      }
      let vx = this.fvx[i] + ux * dt;
      let vy = this.fvy[i] + uy * dt;
      const sp = Math.hypot(vx, vy);
      if (sp > vmax) {
        vx = (vx / sp) * vmax;
        vy = (vy / sp) * vmax;
      }
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) vx = vy = 0;
      this.fvx[i] = vx;
      this.fvy[i] = vy;
    }
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      let x = this.fx[i] + this.fvx[i] * dt;
      let y = this.fy[i] + this.fvy[i] * dt;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        x = this.bx;
        y = this.by;
      }
      this.fx[i] = x;
      this.fy[i] = y;
      mx += x;
      my += y;
    }
    mx /= Math.max(1, n);
    my /= Math.max(1, n);
    // Its audible Sparks fly as their boids, kept warm while in the flock.
    for (let i = 0; i < n; i++) {
      const id = this.sparkOf[i];
      if (id < 0) continue;
      const m = w.get(id) as Body | undefined;
      if (!m || m.gone || m.kind !== Kind.Spark || m.owner !== this.source || m.flags & Flag.Dying) {
        this.sparkOf[i] = -1;
        continue;
      }
      if (this.leaving) continue; // let go: they cool and fade like any Spark
      m.vx = this.fvx[i] + (this.fx[i] - m.x) * VT.sparkFollow;
      m.vy = this.fvy[i] + (this.fy[i] - m.y) * VT.sparkFollow;
      m.temperature = 1;
    }
    // Its body is the flock's centre while it flocks.
    if (flocking && !this.dragging && !this.moving && Number.isFinite(mx) && Number.isFinite(my)) {
      this.bx = Math.max(-hw, Math.min(hw, mx));
      this.by = Math.max(-hh, Math.min(hh, my));
    }
    this.body.vaux = n;
    this.body.vaux2 = this.audible;
  }

  private gatherObstacles(): void {
    let k = 0;
    this.host.world.forEach((m) => {
      let r = 0;
      if (m.kind === Kind.Mass) r = m.radius + 0.04;
      else if (m.kind === Kind.Void) r = m.coreRadius + 0.1;
      else return;
      if (k >= this.obs.length) this.obs.push({ x: 0, y: 0, r: 0 });
      const o = this.obs[k++];
      o.x = m.x;
      o.y = m.y;
      o.r = r;
    });
    this.nObs = k;
  }

  protected override onStartle(x: number, y: number, _time: number): void {
    // Scatter, then regroup away from the touch.
    for (let i = 0; i < this.n; i++) {
      const dx = this.fx[i] - x;
      const dy = this.fy[i] - y;
      const d = Math.hypot(dx, dy) || 1;
      this.fvx[i] += (dx / d) * 0.5 + this.rng.range(-0.2, 0.2);
      this.fvy[i] += (dy / d) * 0.5 + this.rng.range(-0.2, 0.2);
    }
    const w = this.host.world;
    this.goalX = this.clampInside(this.bx + (this.bx - x) * 3, w.w / 2);
    this.goalY = this.clampInside(this.by + (this.by - y) * 3, w.h / 2);
  }

  protected override onDropped(_time: number): void {
    this.setState(VState.Flocking);
    this.goalX = this.bx;
    this.goalY = this.by;
  }

  protected override onFed(): void {
    // Thrown matter: the flock grows (to 64), new boids at its centre.
    const to = Math.min(MAX, this.n + VT.feedBoids);
    for (let i = this.n; i < to; i++) {
      this.fx[i] = this.bx + this.rng.range(-0.02, 0.02);
      this.fy[i] = this.by + this.rng.range(-0.02, 0.02);
      this.fvx[i] = this.rng.range(-0.1, 0.1);
      this.fvy[i] = this.rng.range(-0.1, 0.1);
      this.sparkOf[i] = -1;
    }
    this.n = to;
  }

  protected override onLeave(): void {
    this.plantAt = -1;
  }
}
