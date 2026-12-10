/**
 * The Parasite (12): a memory leak that has learned to move (18). Its mind is infection. It creeps
 * toward the hottest of the player's Masses and Strings and attaches on contact. While attached:
 *
 *  - it drains the host: one unit per 4 bars, up to 4 (the Governor re-claims the host a tier down,
 *    and its sound decays with what's gone). It holds no units of its own;
 *  - it infects the host: the host's patch moves to a scratch slot whose bytes are damaged in Working
 *    Memory (rule 9: only ever Working Memory; healed once it lets go, never saved);
 *  - what the host hits is infected too, for a while (the same damage, healing by itself);
 *  - Corruption nearby rises by one (13), while it's attached or close to the player's matter.
 *
 * It stays until it's shaken off: a host moving fast (thrown, or dragged quickly) throws it off and
 * it leaves. A host swallowed by a Void drops it right there, where the Void can trap it too. Drag
 * it off to free the host. It never deletes anything.
 */
import { Evt } from '../core/protocol';
import type { WorldEvent } from '../core/sim-contract';
import { Flag, Kind, Source } from '../core/types';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

export class Parasite extends VisitorBase {
  /** Host it's attached to (−1). */
  hostId = -1;
  drained = 0;
  private target = -1;
  private attachBar = 0;
  private seekBars = 0;
  private angle = 0;
  private lastSpread = -Infinity;
  private reTarget = 0;

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Parasite, source, body, seed, [64, 64]);
    body.radius = VT.parasiteRadius;
  }

  get attached(): boolean {
    return this.hostId >= 0;
  }

  protected override arrived(): void {
    if (this.leaving || this.attached) return;
    this.setState(VState.Seeking);
    this.body.trappable = true;
  }

  /** A host it may take: the player's (or a Ghost's) Mass or String, not held, abducted, infected or dying. */
  private canHost(m: Body | undefined): m is Body {
    if (!m || m.gone || (m.kind !== Kind.Mass && m.kind !== Kind.String)) return false;
    if (m.owner >= Source.VisitorBase || m.flags & (Flag.Held | Flag.Dying | Flag.Temporary | Flag.Corrupted)) return false;
    if (m.abductedBy >= 0 || m.drained > 0) return false;
    return true;
  }

  /** Where it clings on `m` (Strings: the middle). */
  private anchorOf(m: Body, out: { x: number; y: number }): void {
    const cx = m.kind === Kind.String ? (m.x + m.x2) / 2 : m.x;
    const cy = m.kind === Kind.String ? (m.y + m.y2) / 2 : m.y;
    const r = (m.kind === Kind.String ? 0.004 : m.radius) + this.body.radius * 0.6;
    out.x = cx + Math.cos(this.angle) * r;
    out.y = cy + Math.sin(this.angle) * r;
  }

  private readonly tmp = { x: 0, y: 0 };

  private pickTarget(): number {
    let best: Body | undefined;
    this.host.world.forEach((m) => {
      const b = m as Body;
      if (!this.canHost(b)) return;
      if (!best || b.temperature > best.temperature + 1e-9) best = b;
    });
    return best ? (best as Body).id : -1;
  }

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    const w = this.host.world;
    const bar = this.tr.samplesPerBar;
    if (this.attached) {
      const m = w.get(this.hostId) as Body | undefined;
      if (!m || m.gone) {
        this.detach(s.t1);
        return;
      }
      this.anchorOf(m, this.tmp);
      this.bx = this.tmp.x;
      this.by = this.tmp.y;
      // Shaken off: it lets go and leaves along the throw.
      const sp = Math.hypot(m.vx, m.vy);
      if (sp >= VT.shakeSpeed) {
        const vx = m.vx;
        const vy = m.vy;
        this.detach(s.t1);
        this.fling(vx * 1.2, vy * 1.2);
        return;
      }
      if (s.newBar) {
        const held = s.bar - this.attachBar;
        if (held > 0 && held % VT.drainBars === 0 && this.drained < VT.drainMax) {
          this.drained++;
          m.drained = this.drained;
        }
        // Keep the infection held a little beyond the next drain (it fades once it lets go).
        this.host.infect(m.id, this.source, this.rng, s.t1 + (VT.drainBars + 1) * bar, s.t1);
      }
      this.body.vtarget = m.id;
      this.body.vaux = this.drained;
      return;
    }
    // Seeking.
    if (s.newBar && ++this.seekBars >= VT.parasiteSeekBars) {
      this.leave();
      return;
    }
    if (s.t1 >= this.reTarget || !this.canHost(w.get(this.target) as Body | undefined)) {
      this.target = this.pickTarget();
      this.reTarget = s.t1 + bar;
    }
    this.body.vtarget = this.target;
    this.body.vaux = 0;
    const m = w.get(this.target) as Body | undefined;
    if (!this.canHost(m) || this.moving) return;
    this.anchorOf(m, this.tmp);
    const dx = this.tmp.x - this.bx;
    const dy = this.tmp.y - this.by;
    const d = Math.hypot(dx, dy);
    const reach = this.body.radius + 0.012;
    if (d <= reach) {
      if (!s.calm) this.attach(m, s);
      return;
    }
    const step = Math.min(d, (VT.parasiteCreep + 0.04 * this.mood) * s.dt);
    this.bx += (dx / d) * step;
    this.by += (dy / d) * step;
  }

  private attach(m: Body, s: StepInfo): void {
    if (!this.host.infect(m.id, this.source, this.rng, s.t1 + (VT.drainBars + 1) * this.tr.samplesPerBar, s.t1)) return;
    this.hostId = m.id;
    this.attachBar = s.bar;
    this.drained = 0;
    this.stayBars = Infinity; // until shaken off
    this.setState(VState.Attached);
    this.body.trappable = false;
    this.angle = Math.atan2(this.by - m.y, this.bx - m.x);
  }

  /** Let go of the host: its units come back; the infection fades on its own. */
  detach(_time: number): void {
    if (this.hostId < 0) return;
    const m = this.host.world.get(this.hostId) as Body | undefined;
    if (m && !m.gone) m.drained = 0;
    this.hostId = -1;
    this.drained = 0;
    this.seekBars = 0;
    this.stayBars = this.barsHere + VT.parasiteSeekBars;
    if (!this.leaving) this.setState(VState.Seeking);
    this.body.trappable = true;
    this.body.vtarget = -1;
    this.body.vaux = 0;
  }

  override onWorld(e: WorldEvent): void {
    // What the host touches is infected too, for a while.
    if (e.type !== Evt.collision || this.hostId < 0) return;
    const other = e.id === this.hostId ? e.other : e.other === this.hostId ? e.id : -1;
    if (other < 0) return;
    const bar = this.tr.samplesPerBar;
    if (e.time - this.lastSpread < VT.spreadBars * bar) return;
    const m = this.host.world.get(other) as Body | undefined;
    if (!this.canHost(m) || m.kind !== Kind.Mass) return;
    if (this.host.infect(m.id, this.source, this.rng, e.time + VT.healBars * bar, e.time)) this.lastSpread = e.time;
  }

  override onMatterDied(id: number): void {
    if (id !== this.hostId) return;
    // Swallowed or gone: it drops off right there (a Void may well take it next).
    this.detach(0);
  }

  protected override onGrabbed(): void {
    this.detach(0); // dragged off its host
  }

  protected override onDropped(_time: number): void {
    this.setState(VState.Seeking);
    this.target = -1;
    this.reTarget = 0;
  }

  protected override onStartle(): void {
    // It clings; a loose one flinches and looks elsewhere.
    if (!this.attached) this.reTarget = 0;
  }

  protected override onLeave(): void {
    this.detach(0);
  }

  override onGone(time: number): void {
    this.detach(time);
  }

  protected override wantLeave(s: StepInfo): void {
    if (this.attached) return;
    this.leave();
    void s;
  }
}
