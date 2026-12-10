/**
 * The Mimic (12): a cache that stores what you do and serves back a stale copy (18). Its mind is a
 * first-order Markov chain over (scale degree, length) built from the player's notes: taps and
 * direct strikes, degree = round(y / 0.1) as the Governor hears it, length in sixteenths to the
 * next note. After a bar of player silence it answers in the player's style, starting where the
 * player's last phrase started, as many notes as that phrase had. Each answer gets a little more
 * wrong: the error rate starts at 5% and rises 5% per reply, to 30%. What it learned fades over 32
 * bars: ignore it and it forgets, then loses interest and goes.
 *
 * Sound: it strikes its own body (its Medium lead claim) at the height of each degree, so the
 * Governor plays its notes through the Style and Leash like any lead. It takes the patch of the
 * last thing it heard. In Attract Mode, with nobody playing, it listens to everything else.
 */
import { Evt, Intent } from '../core/protocol';
import type { WorldEvent } from '../core/sim-contract';
import { Flag, Kind, Source } from '../core/types';
import type { Body } from '../world/body';
import { VisitorBase, type StepInfo, type VisitorHost } from './base';
import { VState, VT, Visitor } from './types';

const CAP = 64;
const RING_TAP = 4;

export interface MimicNote {
  t: number;
  deg: number;
  /** Sixteenths to the next note (1..8). */
  len: number;
}

/** First-order chain over (degree, length): successors of a state, weighted. */
export class MarkovChain {
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly w: number[] = [];
  clear(): void {
    this.from.length = this.to.length = this.w.length = 0;
  }
  add(a: number, b: number, weight: number): void {
    if (!(weight > 0)) return;
    for (let i = 0; i < this.from.length; i++) {
      if (this.from[i] === a && this.to[i] === b) {
        this.w[i] += weight;
        return;
      }
    }
    this.from.push(a);
    this.to.push(b);
    this.w.push(weight);
  }
  get size(): number {
    return this.from.length;
  }
  /** A successor of `a` (by weight), or any state by weight if `a` has none; −1 if empty. */
  next(a: number, u: number): number {
    let tot = 0;
    for (let i = 0; i < this.from.length; i++) if (this.from[i] === a) tot += this.w[i];
    const any = tot <= 0;
    if (any) for (let i = 0; i < this.w.length; i++) tot += this.w[i];
    if (tot <= 0) return -1;
    let k = u * tot;
    for (let i = 0; i < this.from.length; i++) {
      if (!any && this.from[i] !== a) continue;
      k -= this.w[i];
      if (k <= 0) return any ? this.from[i] : this.to[i];
    }
    return any ? this.from[this.from.length - 1] : this.to[this.to.length - 1];
  }
}

/** State code for (degree, length): degrees −16..15, lengths 1..8. */
export const stateOf = (deg: number, len: number): number => (Math.max(-16, Math.min(15, Math.round(deg))) + 16) * 16 + Math.max(1, Math.min(8, Math.round(len)));
export const degOf = (s: number): number => Math.floor(s / 16) - 16;
export const lenOf = (s: number): number => s % 16;

export class Mimic extends VisitorBase {
  readonly notes: MimicNote[] = [];
  replies = 0;
  errorRate: number = VT.errorStart;
  /** The reply in progress: sound times and degrees. */
  readonly reply: { t: number; deg: number; x: number }[] = [];
  private lastNoteT = -Infinity;
  private answered = -Infinity;
  private patch = -1;
  private readonly chain = new MarkovChain();

  constructor(host: VisitorHost, source: number, body: Body, seed: number) {
    super(host, Visitor.Mimic, source, body, seed, VT.mimicStay);
    body.radius = VT.mimicRadius;
  }

  protected override arrived(): void {
    if (this.leaving) return;
    this.setState(this.reply.length ? VState.Answering : VState.Listening);
    this.body.trappable = true;
  }

  private sixteenth(): number {
    return this.tr.samplesPerBeat / 4;
  }

  private maxDeg(): number {
    return Math.max(1, Math.floor((this.host.world.h / 2 - VT.inset) / VT.degreeSu));
  }

  /** Hear one note. */
  hear(t: number, y: number, patch: number): void {
    const last = this.notes[this.notes.length - 1];
    const six = this.sixteenth();
    if (last && t - last.t < six * 0.5) return; // a chord or a double hit: one note
    const md = this.maxDeg();
    const deg = Math.max(-md, Math.min(md, Math.round((Number.isFinite(y) ? y : 0) / VT.degreeSu)));
    if (last) last.len = Math.max(1, Math.min(8, Math.round((t - last.t) / six)));
    this.notes.push({ t, deg, len: 2 });
    if (this.notes.length > CAP) this.notes.shift();
    this.lastNoteT = t;
    if (patch >= 0) this.patch = patch;
  }

  override onWorld(e: WorldEvent): void {
    if (this.leaving) return;
    const m = this.host.world.get(e.id);
    if (!m || m.owner === this.source || m.kind === Kind.Visitor) return;
    // A tap's ring (not its reflections: those are echoes, not notes).
    const tap = e.type === Evt.objectBorn && m.kind === Kind.Pulse && e.a === RING_TAP && !(m.flags & Flag.Echo);
    const struck = e.type === Evt.strike && m.kind !== Kind.Pulsar;
    if (!tap && !struck) return;
    if (this.host.attract) {
      this.hear(e.time, e.y, m.patchOverride);
      return;
    }
    // The player's own notes: their taps, and what they strike directly.
    if (m.owner !== Source.Player) return;
    if (tap || e.b === 1) this.hear(e.time, e.y, m.patchOverride);
  }

  protected override think(s: StepInfo): void {
    if (this.state === VState.Arriving && this.moving) return;
    const t = s.t1;
    const bar = this.tr.samplesPerBar;
    if (s.newBar) {
      // Forget: notes older than 32 bars are gone.
      while (this.notes.length && t - this.notes[0].t > VT.forgetBars * bar) this.notes.shift();
      if (t - this.lastNoteT > VT.boredBars * bar) this.moodTarget = Math.max(0, this.moodTarget - 0.1);
    }
    this.body.vaux = this.notes.length;
    this.body.vaux2 = this.errorRate;
    // Playing the reply: be at each note's height before it sounds.
    while (this.reply.length && this.reply[0].t < t) this.reply.shift();
    if (this.reply.length) {
      this.setState(VState.Answering);
      const n = this.reply[0];
      const y = Math.max(-this.maxDeg(), Math.min(this.maxDeg(), n.deg)) * VT.degreeSu;
      if (!this.moving && (Math.abs(this.by - y) > 1e-3 || Math.abs(this.bx - n.x) > 1e-3)) {
        const dur = Math.max(0.03, Math.min(0.12, ((n.t - t) / this.tr.sampleRate) * 0.7));
        this.moveTo(n.x, y, dur);
      }
      return;
    }
    if (this.state === VState.Answering) this.setState(VState.Listening);
    if (s.calm) return;
    // Answer after a bar of silence, if there's a phrase to answer.
    if (this.lastNoteT > this.answered && t - this.lastNoteT >= VT.silenceBars * bar) {
      let recent = 0;
      for (const n of this.notes) if (t - n.t <= VT.listenBars * bar) recent++;
      this.answered = this.lastNoteT;
      if (recent >= VT.phraseMin) this.answer(t);
    }
  }

  /** Build the chain (fading with age) and play a phrase back, a little wrong. */
  private answer(t: number): void {
    const bar = this.tr.samplesPerBar;
    const ch = this.chain;
    ch.clear();
    for (let i = 0; i + 1 < this.notes.length; i++) {
      const a = this.notes[i];
      const b = this.notes[i + 1];
      const age = (t - b.t) / bar;
      ch.add(stateOf(a.deg, a.len), stateOf(b.deg, b.len), Math.max(0, 1 - age / VT.forgetBars));
    }
    // The player's last phrase: since the last gap of a bar or more.
    let start = this.notes.length - 1;
    while (start > 0 && this.notes[start].t - this.notes[start - 1].t < bar && this.notes.length - start < VT.phraseMax) start--;
    const count = Math.max(VT.phraseMin, Math.min(VT.phraseMax, this.notes.length - start));
    let st = stateOf(this.notes[start].deg, this.notes[start].len);
    const six = this.sixteenth();
    const tr = this.tr;
    // From the next beat.
    let at = tr.sampleAtBeat(Math.floor(tr.beatAt(t)) + 1);
    const end = at + 2 * bar;
    const md = this.maxDeg();
    const w = this.host.world;
    // Its notes walk across the screen as it plays, away from the nearer wall.
    const dir = this.bx > 0 ? -1 : 1;
    this.reply.length = 0;
    for (let i = 0; i < count && at < end; i++) {
      let deg = degOf(st);
      let len = lenOf(st);
      // Slightly wrong, more so with each reply.
      if (this.rng.next() < this.errorRate) {
        if (this.rng.next() < 0.6) deg += (this.rng.next() < 0.5 ? -1 : 1) * (this.rng.next() < 0.7 ? 1 : 2);
        else len = this.rng.next() < 0.5 ? Math.max(1, len >> 1) : Math.min(8, len * 2);
      }
      deg = Math.max(-md, Math.min(md, deg));
      this.reply.push({ t: at, deg, x: this.clampInside(this.bx + dir * 0.035 * i, w.w / 2) });
      this.strikeSelf(at, 0.45 + 0.35 * this.mood);
      at += len * six;
      const nx = ch.next(st, this.rng.next());
      if (nx < 0) break;
      st = nx;
    }
    if (this.patch >= 0 && this.patch !== this.body.patchOverride) this.send(Intent.setObjectValue, t, [this.body.id, 6, this.patch]);
    this.replies++;
    this.errorRate = Math.min(VT.errorMax, VT.errorStart + VT.errorStep * this.replies);
    // Playing with it keeps it here.
    this.stayBars += 1;
    this.moodTarget = Math.min(1, this.moodTarget + 0.1);
    this.setState(VState.Answering);
  }

  protected override onStartle(_x: number, _y: number, _time: number): void {
    // Jumps sideways; a reply carries on from there.
    const w = this.host.world;
    const dx = this.rng.next() < 0.5 ? -0.15 : 0.15;
    for (const n of this.reply) n.x = this.clampInside(n.x + dx, w.w / 2);
    this.moveTo(this.clampInside(this.bx + dx, w.w / 2), this.by, 0.12);
  }

  protected override onDropped(_time: number): void {
    this.setState(this.reply.length ? VState.Answering : VState.Listening);
  }

  protected override onFed(): void {
    // More active: it answers sooner (the next bar).
    this.answered = Math.min(this.answered, this.lastNoteT - 1);
  }
}
