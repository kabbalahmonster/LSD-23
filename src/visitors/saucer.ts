/**
 * The Saucer (12): a maintenance daemon (18) whose mind is a Lévy flight plus chance. It hovers,
 * then darts in sudden right angles with heavy-tailed jump lengths. Now and then it scans an
 * object for one bar with its beam, abducts it (Intent.abductObject), holds it 1–4 bars, and puts
 * it back somewhere else (Intent.returnObject) with an altered patch that heals.
 *
 * Sound (src/governor/visitors.ts): a gliding FM theremin on a Medium lead claim; the beam is a
 * rising sweep (`vaux` = sweep progress while Scanning).
 * Response: grab the abductee back (the director handles it), or fling the Saucer away.
 */
import { Flag, Kind } from '../core/types';
import { Intent } from '../core/protocol';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

const SCAN_LIFT = 0.07;

export class Saucer extends VisitorBase {
  /** First visit: passes through once and abducts nothing. */
  readonly passThrough: boolean;
  /** Matter it is carrying (−1). */
  abductee = -1;
  private hoverUntil = 0;
  private lastAxis = 0;
  private scanTarget = -1;
  private scanStart = 0;
  private scanLen = 0;
  /** Heading for a scan target; becomes Scanning on arrival. */
  private approaching = -1;
  private carryUntil = 0;
  private pendingAbductAt = -1;
  private returning = false;
  /** Tests: the next abduction picks this object. */
  preferTarget = -1;
  private readonly tmp = { x: 0, y: 0 };

  constructor(host: VisitorHost, source: number, body: Body, seed: number, passThrough = false) {
    super(host, Visitor.Saucer, source, body, seed, passThrough ? [VT.firstVisitStayBars, VT.firstVisitStayBars] : VT.saucerStay);
    this.passThrough = passThrough;
    body.radius = VT.saucerRadius;
  }

  private beatS(): number {
    return this.tr.samplesPerBeat / this.tr.sampleRate;
  }

  private now(s: StepInfo): number {
    return s.t1;
  }

  protected override arrived(): void {
    if (this.leaving) return;
    if (this.returning) {
      this.returning = false;
      this.letGo(this.lastT);
    }
    if (this.approaching >= 0) {
      this.scanTarget = this.approaching;
      this.approaching = -1;
      this.scanStart = this.lastT;
      this.scanLen = VT.scanBars * this.tr.samplesPerBar;
      this.setState(VState.Scanning);
      this.body.vtarget = this.scanTarget;
      return;
    }
    this.hover(this.lastT);
  }

  private lastT = 0;

  private hover(t: number): void {
    const m = this.mood;
    const beats = this.rng.range(VT.hoverBeats[0], VT.hoverBeats[1]) * (1 - 0.4 * m);
    this.hoverUntil = t + beats * this.tr.samplesPerBeat;
    this.setState(this.abductee >= 0 ? VState.Carrying : VState.Hovering);
    this.body.trappable = true;
    this.body.vaux = 0;
    this.body.vtarget = this.abductee;
  }

  protected override think(s: StepInfo): void {
    const t = this.now(s);
    this.lastT = t;
    const b = this.body;
    if (this.state === VState.Arriving) return;
    if (this.state === VState.Scanning) {
      const target = this.validTarget(this.scanTarget);
      if (!target || s.calm) {
        this.abortScan(t);
        return;
      }
      // Follow the target with the beam on it.
      this.bx = target.x;
      this.by = this.clampInside(target.y + SCAN_LIFT, this.host.world.h / 2);
      const u = (t - this.scanStart) / Math.max(1, this.scanLen);
      b.vaux = u < 0 ? 0 : u > 1 ? 1 : u;
      if (u >= 1) {
        this.send(Intent.abductObject, t, [b.id, target.id, target.x, target.y]);
        this.pendingAbductAt = t;
        this.scanTarget = -1;
        b.vaux = 0;
        this.hover(t);
      }
      return;
    }
    // A refused abduction (the object went away first) just carries on.
    if (this.pendingAbductAt >= 0 && this.abductee < 0 && t - this.pendingAbductAt > 0.25 * this.tr.sampleRate) this.pendingAbductAt = -1;
    if (this.moving) return;
    if (t < this.hoverUntil) return;
    this.decide(s, t);
  }

  private decide(s: StepInfo, t: number): void {
    if (this.abductee >= 0) {
      if (t >= this.carryUntil && !s.calm) return this.goReturn(t);
      return this.dart(t);
    }
    if (!this.passThrough && !s.calm && this.pendingAbductAt < 0 && this.rng.next() < VT.abductBase + VT.abductMood * this.mood) {
      const target = this.pickTarget(t);
      if (target) {
        this.approaching = target.id;
        this.setState(VState.Darting);
        this.body.trappable = false;
        const x = this.clampInside(target.x, this.host.world.w / 2);
        const y = this.clampInside(target.y + SCAN_LIFT, this.host.world.h / 2);
        const d = Math.abs(x - this.bx) + Math.abs(y - this.by);
        this.moveTo(x, y, VT.dartBaseS + d * VT.dartPerSuS, true);
        return;
      }
    }
    this.dart(t);
  }

  /** One Lévy jump along the axis at right angles to the last. */
  private dart(t: number): void {
    const w = this.host.world;
    const axis = 1 - this.lastAxis;
    this.lastAxis = axis;
    const u = Math.max(1e-6, this.rng.next());
    const len = Math.min(VT.levyMax, VT.levyMin * Math.pow(u, -1 / VT.levyAlpha));
    let sign = this.rng.next() < 0.5 ? -1 : 1;
    const half = axis === 0 ? w.w / 2 : w.h / 2;
    const cur = axis === 0 ? this.bx : this.by;
    const lim = Math.max(0, half - VT.inset);
    if (Math.abs(cur + sign * len) > lim) sign = -sign;
    let to = this.clampInside(cur + sign * len, half);
    const x = axis === 0 ? to : this.bx;
    const y = axis === 0 ? this.by : to;
    if (this.nearVoid(x, y, this.body.radius + 0.03)) {
      to = cur; // don't hover into a trap: wait instead
      this.hover(t);
      return;
    }
    const d = Math.abs(to - cur);
    if (d < 1e-3) {
      this.hover(t);
      return;
    }
    this.setState(VState.Darting);
    this.body.trappable = false;
    this.moveTo(x, y, VT.dartBaseS + d * VT.dartPerSuS);
  }

  private validTarget(id: number): Body | undefined {
    if (id < 0) return undefined;
    const m = this.host.world.get(id);
    if (!m || m.gone || m.kind !== Kind.Mass) return undefined;
    if (m.flags & (Flag.Held | Flag.Temporary | Flag.Dying)) return undefined;
    if (m.owner >= 100) return undefined;
    if (this.host.carrier(id) >= 0) return undefined;
    return m;
  }

  private pickTarget(t: number): Body | undefined {
    const pref = this.validTarget(this.preferTarget);
    if (pref) {
      this.preferTarget = -1;
      return pref;
    }
    const lonely = this.validTarget(this.host.lonelyMass(t));
    if (lonely) return lonely;
    let n = 0;
    this.host.world.forEach((m) => {
      if (this.validTarget(m.id)) n++;
    });
    if (!n) return undefined;
    let k = Math.floor(this.rng.next() * n);
    let found: Body | undefined;
    this.host.world.forEach((m) => {
      if (found || !this.validTarget(m.id)) return;
      if (k-- === 0) found = m as Body;
    });
    return found;
  }

  private abortScan(t: number): void {
    this.scanTarget = -1;
    this.approaching = -1;
    this.body.vaux = 0;
    this.hover(t);
  }

  /** The director confirmed the abduction. */
  onAbducted(id: number, time: number): void {
    this.abductee = id;
    this.pendingAbductAt = -1;
    const bars = Math.round(this.rng.range(VT.holdBars[0], VT.holdBars[1] + 0.999));
    this.carryUntil = time + bars * this.tr.samplesPerBar;
    this.body.vtarget = id;
    this.setState(VState.Carrying);
  }

  /** The abductee is back (returned, grabbed back, or gone). */
  onReleased(reclaimed: boolean): void {
    this.abductee = -1;
    this.returning = false;
    this.body.vtarget = -1;
    if (reclaimed) {
      // Grabbed back: it sulks a little and darts off.
      this.body.mood = Math.max(0, this.body.mood - 0.1);
      this.hoverUntil = 0;
      if (this.state === VState.Carrying || this.state === VState.Returning) this.setState(VState.Hovering);
    }
  }

  /** Fly somewhere else (far enough from the pickup) along a right angle, then let go. */
  private goReturn(t: number): void {
    const w = this.host.world;
    const p = this.tmp;
    let best = -1;
    let bx = 0;
    let by = 0;
    for (let i = 0; i < 6; i++) {
      this.randomPoint(p, 0.75);
      if (this.nearVoid(p.x, p.y, 0.05)) continue;
      const d = Math.hypot(p.x - this.bx, p.y - this.by);
      if (d > best) {
        best = d;
        bx = p.x;
        by = p.y;
      }
      if (d >= VT.returnMinDist) break;
    }
    if (best < 0) {
      bx = -this.bx * 0.5;
      by = -this.by * 0.5;
    }
    this.returning = true;
    this.setState(VState.Returning);
    this.body.trappable = false;
    const d = Math.abs(bx - this.bx) + Math.abs(by - this.by);
    this.moveTo(this.clampInside(bx, w.w / 2), this.clampInside(by, w.h / 2), VT.dartBaseS + d * VT.dartPerSuS * 1.5, true);
    void t;
  }

  /** Put the abductee down here (Intent.returnObject). */
  private letGo(t: number): void {
    if (this.abductee < 0) return;
    this.send(Intent.returnObject, t, [this.body.id, this.abductee, this.bx, this.by - VT.carryDrop]);
  }

  protected override onStartle(x: number, y: number, time: number): void {
    // Most change course: a right-angle dart away from the touch.
    if (this.state === VState.Scanning || this.approaching >= 0) this.abortScan(time);
    const dx = this.bx - x;
    const dy = this.by - y;
    const w = this.host.world;
    const len = 0.2 + 0.15 * this.rng.next();
    let tx = this.bx;
    let ty = this.by;
    if (Math.abs(dx) >= Math.abs(dy)) {
      tx = this.clampInside(this.bx + (dx >= 0 ? len : -len), w.w / 2);
      this.lastAxis = 0;
    } else {
      ty = this.clampInside(this.by + (dy >= 0 ? len : -len), w.h / 2);
      this.lastAxis = 1;
    }
    this.returning = false;
    this.setState(VState.Startled);
    this.body.trappable = false;
    this.moveTo(tx, ty, VT.dartBaseS + len * VT.dartPerSuS * 0.6);
  }

  protected override onGrabbed(): void {
    this.scanTarget = -1;
    this.approaching = -1;
    this.returning = false;
    this.body.vaux = 0;
  }

  protected override onDropped(time: number): void {
    this.hover(time);
    this.hoverUntil = time; // startled: decide at once
  }

  protected override onFed(time: number): void {
    this.hoverUntil = Math.min(this.hoverUntil, time);
  }

  protected override onLeave(): void {
    this.scanTarget = -1;
    this.approaching = -1;
    this.body.vaux = 0;
    // Nothing is lost: whatever it carries goes back down where it is (unaltered).
    if (this.abductee >= 0) this.letGo(this.lastT);
  }

  protected override wantLeave(s: StepInfo): void {
    // Finish a carry first: it puts the abductee back, then goes.
    if (this.abductee >= 0 && !this.returning) {
      this.carryUntil = 0;
      if (!this.moving) this.goReturn(s.t1);
      return;
    }
    if (this.returning) return;
    this.leave();
  }
}
