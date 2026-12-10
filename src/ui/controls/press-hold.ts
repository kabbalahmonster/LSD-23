/**
 * Press-and-hold keys (Stress, Big Crunch) in a panel that scrolls. A held press must feel instant
 * (Rule 2), but a swipe that happens to start on the key must scroll the panel and never press it.
 *
 * Firing at once and taking it back on a swipe isn't clean here: Big Crunch's release is what schedules
 * the Bang, so a cancelled Crunch would still Bang on the next downbeat. So, for a touch only:
 *
 * - The key goes down on screen the instant the finger lands (the finger is never late).
 * - If nothing around the key can scroll, the action commits at once, as a mouse press does.
 * - Otherwise the action commits after the finger has stayed within LOCK_PX for COMMIT_MS (or on a lift
 *   inside that window: a quick tap is a tap). Moving LOCK_PX first, or the browser's pointercancel (it
 *   started scrolling), drops the press without the action ever having fired.
 * - Once committed, the gesture is the key's: the caller blocks touchmove so the browser can't turn a
 *   drifting thumb into a scroll and cut the hold short.
 *
 * Mouse, pen and keyboard commit at once. The control declares `touch-action: pan-x pan-y`.
 */
import { LOCK_PX, type PointerLike } from './axis-drag';

/**
 * How long a still finger waits before a press commits in a scrollable panel. A swipe passes LOCK_PX well inside
 * this; the key itself has already gone down on screen, and both actions it guards (Stress, Big Crunch) build up
 * gradually, so the wait isn't felt as lateness.
 */
export const COMMIT_MS = 100;

export interface PressHoldHandlers {
  /** Visual press: the key goes down. Always at once. */
  down(): void;
  /** The action starts (onpress). */
  commit(): void;
  /** The action ends (onrelease). Only after commit. `tap`: ended by a lift, not a cancel. */
  release(tap: boolean): void;
  /** Visual release without the action ever having started (a swipe took it). */
  drop(): void;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(t: unknown): void;
}
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

type Phase = 'pending' | 'held';

export class PressHold {
  private s: { id: number; phase: Phase; x: number; y: number; timer: unknown } | null = null;

  constructor(
    private readonly h: PressHoldHandlers,
    private readonly timers: Timers = realTimers,
    private readonly lock = LOCK_PX,
    private readonly commitMs = COMMIT_MS,
  ) {}

  /** True once the action has fired and the touch belongs to the key. */
  get held(): boolean {
    return this.s?.phase === 'held';
  }
  get active(): boolean {
    return this.s !== null;
  }

  /** `canScroll`: whether a panel around the key could scroll now (decides whether a touch waits). */
  down(e: PointerLike, canScroll: boolean): boolean {
    if (this.s) return false;
    const waits = e.pointerType === 'touch' && canScroll;
    this.s = { id: e.pointerId, phase: 'pending', x: e.clientX, y: e.clientY, timer: null };
    this.h.down();
    if (!waits) this.fire();
    else this.s.timer = this.timers.set(() => this.fire(), this.commitMs);
    return true;
  }

  move(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId || s.phase !== 'pending') return;
    if (Math.max(Math.abs(e.clientX - s.x), Math.abs(e.clientY - s.y)) >= this.lock) this.abort();
  }

  up(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId) return;
    // A lift inside the window is a quick tap: the action still happens, briefly.
    if (s.phase === 'pending') this.fire();
    this.finish(true);
  }

  cancel(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId) return;
    if (s.phase === 'pending') this.abort();
    else this.finish(false);
  }

  private fire(): void {
    const s = this.s;
    if (!s || s.phase !== 'pending') return;
    if (s.timer !== null) this.timers.clear(s.timer);
    s.timer = null;
    s.phase = 'held';
    this.h.commit();
  }

  private abort(): void {
    const s = this.s;
    if (!s) return;
    if (s.timer !== null) this.timers.clear(s.timer);
    this.s = null;
    this.h.drop();
  }

  private finish(tap: boolean): void {
    this.s = null;
    this.h.release(tap);
  }
}

/** Could a panel around this element scroll right now? (Overflowing, with overflow auto or scroll.) */
export function scrollableAround(el: Element | null): boolean {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const y = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1;
    const x = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1;
    if (x || y) return true;
  }
  return false;
}

/** Svelte action: once the press has committed, stop the browser turning the rest of the touch into a scroll. */
export function holdTouch(node: HTMLElement, ph: PressHold): { destroy(): void } {
  const stop = (e: TouchEvent): void => {
    if (ph.held && e.cancelable) e.preventDefault();
  };
  node.addEventListener('touchmove', stop, { passive: false });
  return { destroy: () => node.removeEventListener('touchmove', stop) };
}
