/**
 * Common Visitor behaviour (12 §How Visitors behave): sense → decide (seeded chance) → act through
 * Intents. Mood rises and falls, a stay is counted in bars, and it arrives from off-screen and
 * leaves the same way. Subclasses supply the mind (`think`).
 *
 * Motion is in real seconds (Visitors aren't matter: the Time law doesn't slow them), written
 * straight into the Visitor's own body; it never moves anyone else's matter except through Intents
 * (and the abductee the director carries for it).
 */
import { Rng } from '../world/rng';
import type { Body } from '../world/body';
import type { World } from '../world/world';
import type { Transport } from '../core/transport';
import type { WorldEvent } from '../core/sim-contract';
import { Flag, Kind } from '../core/types';
import { Intent } from '../core/protocol';
import { VState, VT, Visitor } from './types';

/** The player's finger, as the director last saw it (any player Intent with a position). */
export interface Finger {
  x: number;
  y: number;
  /** A finger is on the screen. */
  down: boolean;
  /** Sample time it was last seen (−Infinity never). */
  t: number;
}

/** One change the Oracle made, kept so it can be undone (12 §Starting parameters). */
export interface OracleChange {
  /** 0 Law (id = Law id, values in setLaw units), 1 Working Memory byte (id = address). */
  what: 0 | 1;
  id: number;
  prev: number;
  set: number;
  /** Bar it was made in. */
  bar: number;
}

export interface VisitorHost {
  readonly world: World;
  /** Working Memory bytes (Governor tables, Style rule table). */
  readonly mem: Uint8Array;
  /** Attract Mode is running (12): nobody is playing. */
  readonly attract: boolean;
  /** The player's finger. */
  finger(): Finger;
  /** The Oracle made a change: keep it for UNDO. */
  recordOracle(c: OracleChange): void;
  /** Write a Working Memory byte legitimately (the Oracle's Tide and pattern changes; healing keeps it). */
  writeLegit(addr: number, byte: number): void;
  /**
   * Parasite: infect `id` (its patch moves to a scratch slot whose bytes are damaged in Working Memory,
   * rule 9), held until `until` (sample time). Calling it again extends the hold. Returns false if it can't.
   */
  infect(id: number, source: number, rng: Rng, until: number, time: number): boolean;
  /** Queue an Intent from `source` at sample `time` (applied when due, like any player Intent). */
  send(source: number, code: number, time: number, payload: readonly number[]): void;
  /** Id of the Visitor body carrying `id`, or −1. */
  carrier(id: number): number;
  /** A big Mass nobody has touched for a while (−1 none): Saucers like those. */
  lonelyMass(time: number): number;
}

export interface StepInfo {
  t0: number;
  t1: number;
  /** Real seconds this step. */
  dt: number;
  /** Musical bar at t1, and whether this step crossed into it. */
  bar: number;
  newBar: boolean;
  /** Crunch or similar: move, but start nothing. */
  calm: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export abstract class VisitorBase {
  readonly type: number;
  /** Intent source (Source.VisitorBase + n); also the owner of everything it plants. */
  readonly source: number;
  readonly body: Body;
  readonly rng: Rng;
  protected readonly host: VisitorHost;
  protected readonly tr: Transport;

  moodTarget: number;
  stayBars: number;
  barsHere = 0;
  /** Set once it has left (or been swallowed / cleared): the director removes it. */
  done = false;
  leaving = false;
  /** Swallowed by a Void (its sound was captured). */
  trapped = false;
  /** Came in Attract Mode: once the player's back, it finishes its stay instead of being sent off. */
  guest = false;

  // Motion: a queue of up to two legs (right angles need an L), eased.
  private legX = [0, 0];
  private legY = [0, 0];
  private legDur = [0, 0];
  private legs = 0;
  private legT = 0;
  private fromX = 0;
  private fromY = 0;
  /** Base position (before wobble / protest); the body shows base + offset. */
  protected bx = 0;
  protected by = 0;
  private wob = 0;
  protected dragging = false;
  private flingVx = 0;
  private flingVy = 0;
  private lastFeed = -1e9;
  private lastStartle = -1e12;

  constructor(host: VisitorHost, type: number, source: number, body: Body, seed: number, stay: readonly [number, number]) {
    this.host = host;
    this.type = type;
    this.source = source;
    this.body = body;
    this.tr = host.world.transport;
    this.rng = new Rng(seed);
    this.bx = body.x;
    this.by = body.y;
    body.visitorType = type;
    body.mood = 0.25 + 0.2 * this.rng.next();
    this.moodTarget = body.mood;
    this.stayBars = Math.round(this.rng.range(stay[0], stay[1] + 0.999));
    body.vstate = VState.Arriving;
    body.vtarget = -1;
    body.trappable = false;
  }

  /** Pinned by the player in the Inspector: stays until dismissed, or until Strangeness goes to Alone. */
  get stays(): boolean {
    return (this.body.flags & Flag.Immortal) !== 0;
  }
  get mood(): number {
    return this.body.mood;
  }
  get state(): number {
    return this.body.vstate;
  }
  protected setState(s: number): void {
    this.body.vstate = s;
  }

  /** Send one of the player's Intents as this Visitor. */
  protected send(code: number, time: number, payload: readonly number[]): void {
    this.host.send(this.source, code, time, payload);
  }

  // ───────────────────────── Motion ─────────────────────────

  get moving(): boolean {
    return this.legs > 0;
  }

  /** Move to (x, y) in `dur` s; `lShape` goes along x first, then y (a right angle). */
  protected moveTo(x: number, y: number, dur: number, lShape = false): void {
    this.fromX = this.bx;
    this.fromY = this.by;
    this.legT = 0;
    if (lShape && Math.abs(x - this.bx) > 1e-4 && Math.abs(y - this.by) > 1e-4) {
      const dx = Math.abs(x - this.bx);
      const dy = Math.abs(y - this.by);
      const tot = dx + dy;
      this.legX[0] = x;
      this.legY[0] = this.by;
      this.legDur[0] = Math.max(0.03, (dur * dx) / tot);
      this.legX[1] = x;
      this.legY[1] = y;
      this.legDur[1] = Math.max(0.03, (dur * dy) / tot);
      this.legs = 2;
    } else {
      this.legX[0] = x;
      this.legY[0] = y;
      this.legDur[0] = Math.max(0.03, dur);
      this.legs = 1;
    }
  }

  protected stopMoving(): void {
    this.legs = 0;
  }

  /** Inner box for hover points. */
  protected clampInside(v: number, half: number): number {
    const m = Math.max(0, half - VT.inset);
    return clamp(v, -m, m);
  }

  /** A random point inside the inner box. */
  protected randomPoint(out: { x: number; y: number }, frac = 0.8): void {
    const w = this.host.world;
    out.x = this.rng.range(-0.5, 0.5) * w.w * frac;
    out.y = this.rng.range(-0.5, 0.5) * w.h * frac;
  }

  /** Is (x, y) inside (or within `pad` of) any Void core? Visitors don't hover into a trap by themselves. */
  protected nearVoid(x: number, y: number, pad: number): boolean {
    let hit = false;
    this.host.world.forEach((m) => {
      if (m.kind === Kind.Void && Math.hypot(m.x - x, m.y - y) < m.coreRadius + pad) hit = true;
    });
    return hit;
  }

  private advanceMotion(dt: number): void {
    if (this.legs <= 0) return;
    this.legT += dt;
    const d = this.legDur[0];
    const u = clamp(this.legT / d, 0, 1);
    // Ease in-out (cubic): sudden but not teleporting.
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    this.bx = this.fromX + (this.legX[0] - this.fromX) * e;
    this.by = this.fromY + (this.legY[0] - this.fromY) * e;
    if (u >= 1) {
      this.bx = this.legX[0];
      this.by = this.legY[0];
      this.fromX = this.bx;
      this.fromY = this.by;
      this.legT = 0;
      if (this.legs === 2) {
        this.legX[0] = this.legX[1];
        this.legY[0] = this.legY[1];
        this.legDur[0] = this.legDur[1];
      }
      this.legs--;
      if (this.legs === 0) this.arrived();
    }
  }

  /** Called when a move finishes. */
  protected arrived(): void {}

  /** Beat length in real seconds. */
  protected beatS(): number {
    return this.tr.samplesPerBeat / this.tr.sampleRate;
  }

  /** Strike its own body (its claim plays it, through the Governor like any strike). */
  protected strikeSelf(time: number, strength: number): void {
    this.send(Intent.strikeObject, time, [this.body.id, strength]);
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  /** Enter from off-screen to a point inside. */
  enter(): void {
    const p = { x: 0, y: 0 };
    this.randomPoint(p, 0.6);
    const beatS = this.tr.samplesPerBeat / this.tr.sampleRate;
    this.setState(VState.Arriving);
    this.moveTo(p.x, p.y, VT.arriveBeats * beatS, this.type === Visitor.Saucer);
  }

  /** Head for the nearest edge and off the screen. */
  leave(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.onLeave();
    const w = this.host.world;
    const hw = w.w / 2 + VT.offscreen + this.body.radius;
    const hh = w.h / 2 + VT.offscreen + this.body.radius;
    const dl = this.bx + w.w / 2;
    const dr = w.w / 2 - this.bx;
    const db = this.by + w.h / 2;
    const dtp = w.h / 2 - this.by;
    const m = Math.min(dl, dr, db, dtp);
    let x = this.bx;
    let y = this.by;
    if (m === dl) x = -hw;
    else if (m === dr) x = hw;
    else if (m === db) y = -hh;
    else y = hh;
    this.setState(VState.Leaving);
    this.body.trappable = false;
    this.moveTo(x, y, VT.leaveBeats * (this.tr.samplesPerBeat / this.tr.sampleRate));
  }

  /** Subclass clean-up when it starts leaving (return abductees, remove its Pulsar). */
  protected onLeave(): void {}

  private offscreen(): boolean {
    const w = this.host.world;
    return Math.abs(this.bx) > w.w / 2 + this.body.radius || Math.abs(this.by) > w.h / 2 + this.body.radius;
  }

  // ───────────────────────── Player interactions ─────────────────────────

  /** Touch: startles it. Most change course. */
  startle(x: number, y: number, time: number): void {
    if (this.leaving || this.dragging) return;
    // One tap arrives twice (its contact, then its strike): a Surveyor would hop out and straight back.
    if (time - this.lastStartle < VT.startleCooldownS * this.tr.sampleRate) return;
    this.lastStartle = time;
    this.body.mood = clamp(this.body.mood + 0.05, 0, 1);
    this.onStartle(x, y, time);
  }
  protected onStartle(_x: number, _y: number, _time: number): void {}

  /** Drag: it follows the finger, protesting. */
  drag(x: number, y: number): void {
    if (this.leaving && this.state === VState.Flung) return;
    if (!this.dragging) {
      this.dragging = true;
      this.body.mood = clamp(this.body.mood - VT.dragMoodLoss, 0, 1);
      this.moodTarget = clamp(this.moodTarget - VT.dragMoodLoss, 0, 1);
      this.onGrabbed();
    }
    this.stopMoving();
    this.bx = x;
    this.by = y;
    this.setState(VState.Dragged);
    this.body.trappable = true;
  }
  protected onGrabbed(): void {}

  release(vx: number, vy: number, time: number): void {
    if (!this.dragging) return;
    this.dragging = false;
    if (Math.hypot(vx, vy) >= VT.flingSpeed) return this.fling(vx, vy);
    this.onDropped(time);
  }
  protected onDropped(_time: number): void {
    this.setState(VState.Hovering);
  }

  /** Fling: it leaves along the throw (and may come back another time). */
  fling(vx: number, vy: number): void {
    this.dragging = false;
    let s = Math.hypot(vx, vy);
    if (!(s > 1e-6)) {
      vx = this.bx >= 0 ? 1 : -1;
      vy = 0;
      s = 1;
    }
    const k = Math.max(s, VT.flingMinSpeed) / s;
    this.flingVx = vx * k;
    this.flingVy = vy * k;
    this.leaving = true;
    this.onLeave();
    this.stopMoving();
    this.setState(VState.Flung);
    this.body.trappable = false;
  }

  /** Thrown matter hit it: it gets more active. */
  feed(time: number): boolean {
    if (this.leaving || time - this.lastFeed < VT.feedCooldownS * this.tr.sampleRate) return false;
    this.lastFeed = time;
    this.body.mood = clamp(this.body.mood + VT.feedMood, 0, 1);
    this.moodTarget = clamp(this.moodTarget + VT.feedMood, 0, 1);
    this.stayBars += VT.feedStayBars;
    this.onFed(time);
    return true;
  }
  protected onFed(_time: number): void {}

  // ───────────────────────── Step ─────────────────────────

  update(s: StepInfo): void {
    const b = this.body;
    const px = b.x;
    const py = b.y;
    if (s.newBar) {
      this.barsHere++;
      // Mood rises and falls by itself.
      this.moodTarget = clamp(this.moodTarget + this.rng.range(-VT.moodWalk, VT.moodWalk), 0, 1);
      b.mood = clamp(b.mood + (this.moodTarget - b.mood) * VT.moodFollow, 0, 1);
      if (!this.leaving && !this.dragging && !this.stays && (this.barsHere >= this.stayBars || (this.barsHere * 2 >= this.stayBars && b.mood < VT.moodLeave))) this.wantLeave(s);
    }
    if (this.state === VState.Flung) {
      this.bx += this.flingVx * s.dt;
      this.by += this.flingVy * s.dt;
    } else if (!this.dragging) this.advanceMotion(s.dt);
    if (!this.dragging && !this.leaving) this.think(s);
    this.always(s);
    if (this.leaving && this.offscreen()) this.done = true;
    // Strange motion: a small wobble when still; protest when dragged.
    this.wob += s.dt;
    let ox = 0;
    let oy = 0;
    if (this.dragging) {
      ox = Math.sin(this.wob * 53) * VT.protestSu;
      oy = Math.cos(this.wob * 41) * VT.protestSu;
    } else if (!this.moving && this.state !== VState.Flung) {
      ox = Math.sin(this.wob * 2.3 + this.source) * VT.hoverWobbleSu;
      oy = Math.sin(this.wob * 3.7) * VT.hoverWobbleSu;
    }
    b.x = this.bx + ox;
    b.y = this.by + oy;
    if (s.dt > 0) {
      b.vx = (b.x - px) / s.dt;
      b.vy = (b.y - py) / s.dt;
    }
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) {
      // Never NaN: snap back to the centre and leave.
      this.bx = this.by = b.x = b.y = 0;
      b.vx = b.vy = 0;
      this.leave();
    }
  }

  /** Stay is over (or mood gone): subclasses may finish something first. */
  protected wantLeave(_s: StepInfo): void {
    this.leave();
  }

  /** The mind: decide and act. Called every step while present and not being dragged. */
  protected abstract think(s: StepInfo): void;

  /** Every step, dragged or leaving too (the Swarm's flock keeps flying). */
  protected always(_s: StepInfo): void {}

  // Events
  onPlanted(_id: number, _kind: number): void {}
  onMatterDied(_id: number): void {}
  /** Strikes, births and collisions in the World (the Mimic listens; the Parasite spreads). */
  onWorld(_e: WorldEvent): void {}
  /** A player's finger came down at (x, y). True if this Visitor took it as its own (the Hive's cells). */
  onTouch(_x: number, _y: number, _time: number): boolean {
    return false;
  }
  /** The director is about to remove it (left, swallowed or cleared): let go of anything it holds. */
  onGone(_time: number): void {}
}
