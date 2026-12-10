/**
 * The Surveyor (12): a memory mapper (18) whose mind is Euclidean rhythm. It plants one temporary
 * Pulsar (Intent.createPulsar, so it's Flag.Temporary and the player outranks it) and has it fire
 * E(k, 16), k 3..7 (Intent.setObjectValue field 7 = step mask). Markers on a ring around the
 * Pulsar light in time as decoration; the Surveyor itself hops marker to marker on each onset.
 * Every 4 bars it chooses again. Sound: the Pulsar's tuned pings on its Thin bell claim.
 *
 * Drag its markers (12): each marker is grabbable (hit-tested in input/hittest.ts, sent as
 * Intent.visitorControl ops 2 grab, 3 drop, 4 cancel). A marker dropped on the ring moves to the
 * nearest step there and stays as a placed marker; dropped off the ring it's removed, and that step
 * is kept clear. Dropping the Surveyor itself on its ring places a marker too. Its next rhythms are
 * built around the markers you placed. Snapshot: e4 step mask, e5 bits 0..15 placed markers,
 * bits 16..20 the held marker's step + 1 (0 = none held).
 */
import { Kind, PulsarRate } from '../core/types';
import { Intent } from '../core/protocol';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';
import { STEPS, aroundMarkers, popcount, markerAngle, stepAt } from './euclid';

export { markerAngle, stepAt };

/** Snapshot e5: placed markers in bits 0..15, the held marker's step + 1 from bit 16. */
export const HELD_SHIFT = 16;

export class Surveyor extends VisitorBase {
  /** Its planted Pulsar (−1 until born). */
  pulsar = -1;
  k = 0;
  mask = 0;
  /** Steps whose markers the player placed. */
  pinned = 0;
  /** Steps whose markers the player dragged away: kept clear where a rotation allows. */
  removed = 0;
  /** The marker step a finger holds, or −1. */
  held = -1;
  private cycleEnd = 0;
  private plantAt = -1;
  private planted = false;
  private tries = 0;
  private lastStep = -1;
  private hopStep = 0;
  private rot = 0;
  private bonusK = 0;
  private readonly tmp = { x: 0, y: 0 };

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Surveyor, source, body, seed, VT.surveyorStay);
    // Stays a whole number of 4-bar cycles.
    this.stayBars = Math.max(VT.cycleBars, Math.round(this.stayBars / VT.cycleBars) * VT.cycleBars);
    body.radius = VT.surveyorRadius;
  }

  private clear(x: number, y: number): boolean {
    let ok = true;
    this.host.world.forEach((m) => {
      if (m.kind === Kind.Pulsar && Math.hypot(m.x - x, m.y - y) < VT.plantClear) ok = false;
    });
    return ok && !this.nearVoid(x, y, VT.markerSu + 0.03);
  }

  protected override arrived(): void {
    if (this.leaving) return;
    if (!this.planted && this.plantAt < 0) {
      // Survey a clear spot first.
      if (!this.clear(this.bx, this.by) && this.tries++ < 4) {
        this.randomPoint(this.tmp, 0.6);
        this.moveTo(this.tmp.x, this.tmp.y, 0.35);
        return;
      }
      this.plantAt = 0; // plant on the next think
    }
    this.setState(VState.Surveying);
    this.body.trappable = true;
  }

  protected override think(s: StepInfo): void {
    const t = s.t1;
    const b = this.body;
    if (this.state === VState.Arriving && this.moving) return;
    if (!this.planted) {
      if (this.plantAt === 0 && !s.calm) {
        this.send(Intent.createPulsar, t, [this.bx, this.by, PulsarRate.Pattern]);
        this.plantAt = t;
      } else if (this.plantAt > 0 && t - this.plantAt > 0.5 * this.tr.sampleRate) {
        // Refused (the player's Pulsars fill the World): nowhere to work, so it goes.
        this.leave();
      }
      return;
    }
    const p = this.host.world.get(this.pulsar);
    if (!p || p.gone) {
      this.leave();
      return;
    }
    if (s.newBar && s.bar >= this.cycleEnd) this.choose(t, s.bar);
    b.vtarget = this.pulsar;
    b.vaux = this.mask;
    b.vaux2 = this.markersField();
    // Hop to the marker of each onset as it plays.
    const beat = this.tr.beatAt(t);
    const bpb = this.tr.beatsPerBar;
    const inBar = beat - Math.floor(beat / bpb) * bpb;
    const step = Math.floor((inBar / bpb) * STEPS + 1e-6) % STEPS;
    if (step !== this.lastStep) {
      this.lastStep = step;
      if ((this.mask >> step) & 1) {
        this.hopStep = step;
        const a = markerAngle(step);
        this.moveTo(p.x + Math.cos(a) * VT.markerSu, p.y + Math.sin(a) * VT.markerSu, VT.hopS);
      }
    }
    if (!this.moving) {
      // Stay on the current marker even if the player moves the Pulsar.
      const a = markerAngle(this.hopStep);
      this.bx = p.x + Math.cos(a) * VT.markerSu;
      this.by = p.y + Math.sin(a) * VT.markerSu;
    }
  }

  /** Choose E(k, 16) again (around any markers the player placed) and send it to the Pulsar. */
  private choose(t: number, bar: number): void {
    const span = VT.kMax - VT.kMin;
    const k = Math.round(VT.kMin + this.mood * span + this.rng.range(-1, 1)) + this.bonusK;
    this.k = Math.max(VT.kMin, Math.min(VT.kMax, k));
    this.bonusK = 0;
    this.rot = Math.floor(this.rng.next() * STEPS);
    this.applyMask(t);
    this.cycleEnd = bar + VT.cycleBars;
  }

  private applyMask(t: number): void {
    this.mask = aroundMarkers(this.k, this.pinned, this.rot, this.removed);
    this.body.vaux = this.mask;
    this.body.vaux2 = this.markersField();
    if (this.pulsar >= 0) this.send(Intent.setObjectValue, t, [this.pulsar, 7, this.mask]);
  }

  override onPlanted(id: number, kind: number): void {
    if (kind !== Kind.Pulsar || this.planted) return;
    this.pulsar = id;
    this.planted = true;
    this.setState(VState.Surveying);
    const t = this.host.world.transport;
    const now = Math.max(this.plantAt, 0);
    const bar = Math.floor(t.beatAt(now) / t.beatsPerBar);
    this.choose(now, bar + 1);
  }

  override onMatterDied(id: number): void {
    if (id === this.pulsar) {
      this.pulsar = -1;
      if (!this.leaving) {
        this.body.mood = Math.max(0, this.body.mood - 0.2);
        this.leave();
      }
    }
  }

  protected override onDropped(time: number): void {
    const p = this.pulsar >= 0 ? this.host.world.get(this.pulsar) : undefined;
    this.setState(VState.Surveying);
    if (!p) return;
    const d = Math.hypot(this.bx - p.x, this.by - p.y);
    if (d <= VT.markerGrabSu) {
      // A marker placed by the player: it stays, and the rhythm works around it.
      // Already holding kMax markers: nothing new is placed (drag one off the ring to make room).
      const step = stepAt(p.x, p.y, this.bx, this.by);
      if (this.place(step)) this.applyMask(time);
      this.hopStep = step;
    }
    const a = markerAngle(this.hopStep);
    this.moveTo(p.x + Math.cos(a) * VT.markerSu, p.y + Math.sin(a) * VT.markerSu, 0.25);
  }

  /** e5 for the snapshot: placed markers, plus the held step + 1 above bit 16. */
  markersField(): number {
    return this.pinned | (this.held >= 0 ? (this.held + 1) << HELD_SHIFT : 0);
  }

  /** Mark `step` as placed (if there's room). Returns true if the pattern needs re-sending. */
  private place(step: number): boolean {
    const bit = 1 << step;
    if (this.pinned & bit) return false;
    if (popcount(this.pinned) >= VT.kMax) return false;
    this.pinned |= bit;
    this.removed &= ~bit;
    this.k = Math.max(this.k, popcount(this.pinned));
    return true;
  }

  /** A finger picked up the marker on `step` (an onset or a placed marker). Returns false if there's none. */
  markerGrab(step: number): boolean {
    step |= 0;
    if (this.leaving || this.pulsar < 0 || step < 0 || step >= STEPS) return false;
    if (!(((this.mask | this.pinned) >> step) & 1)) return false;
    this.held = step;
    this.body.vaux2 = this.markersField();
    return true;
  }

  /** The finger let go without a drop (pointer cancelled): the marker stays where it was. */
  markerCancel(): void {
    this.held = -1;
    this.body.vaux2 = this.markersField();
  }

  /**
   * The held marker (from `step`) was dropped at (x, y) su. On the ring: it moves to the nearest step
   * there and stays placed. Off it: it's removed, and that step is kept clear.
   */
  markerDrop(step: number, x: number, y: number, time: number): void {
    step |= 0;
    const from = this.held >= 0 ? this.held : step;
    this.held = -1;
    const p = this.pulsar >= 0 ? this.host.world.get(this.pulsar) : undefined;
    if (!p || p.gone || this.leaving || from < 0 || from >= STEPS || !Number.isFinite(x) || !Number.isFinite(y)) {
      this.body.vaux2 = this.markersField();
      return;
    }
    const fromBit = 1 << from;
    const d = Math.hypot(x - p.x, y - p.y);
    if (Math.abs(d - VT.markerSu) <= VT.markerBandSu) {
      const to = stepAt(p.x, p.y, x, y);
      if (to !== from) {
        const had = (this.pinned & fromBit) !== 0;
        this.pinned &= ~fromBit;
        if (!this.place(to) && had) this.pinned |= fromBit; // no room: it stays put
        else if (!(this.pinned & fromBit)) this.removed |= fromBit; // the onset moved away from here
      } else this.place(to); // put back where it was (or tapped): it's placed now
    } else {
      // Off the ring: gone, one onset fewer (never under kMin), and its step kept clear.
      this.pinned &= ~fromBit;
      this.removed |= fromBit;
      this.k = Math.max(VT.kMin, popcount(this.pinned), this.k - 1);
    }
    this.applyMask(time);
  }

  protected override onStartle(_x: number, _y: number, _time: number): void {
    // Skips to the opposite marker.
    const p = this.pulsar >= 0 ? this.host.world.get(this.pulsar) : undefined;
    if (!p) return;
    this.hopStep = (this.hopStep + STEPS / 2) % STEPS;
    const a = markerAngle(this.hopStep);
    this.moveTo(p.x + Math.cos(a) * VT.markerSu, p.y + Math.sin(a) * VT.markerSu, VT.hopS * 2);
  }

  protected override onFed(): void {
    this.bonusK = 1;
  }

  protected override onLeave(): void {
    // It may remove its own temporary matter (never the player's).
    if (this.pulsar >= 0) this.send(Intent.deleteObject, -1, [this.pulsar, 0, 0]);
  }
}
