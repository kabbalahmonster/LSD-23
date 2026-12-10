/**
 * Which way is the finger going? A control that drags along one axis, sitting in a panel that scrolls
 * along the other (a horizontal slider in a panel that scrolls up and down), can't claim a touch the
 * moment it lands: a swipe to scroll the panel would grab the slider instead. So a touch waits until it
 * has moved a few pixels. Mostly along the control's axis: it's a drag, captured from then on, and it
 * starts from where the finger first landed, so nothing of the gesture is lost. Mostly across: it's a
 * scroll, the browser has it and the control never changes. A touch that lifts without moving is a tap.
 *
 * Mouse and pen don't scroll a panel by dragging, so they grab at once, as before.
 * The control must declare `touch-action: pan-y` (or pan-x) so the browser can scroll.
 */

/** How far a touch moves before its direction is decided. Small enough to feel instant (Rule 2). */
export const LOCK_PX = 8;

export type Axis = 'x' | 'y';
export type Verdict = 'pending' | 'drag' | 'scroll';

/** The direction of a movement (dx, dy) for a control that drags along `axis`. */
export function verdict(dx: number, dy: number, axis: Axis, lock = LOCK_PX): Verdict {
  const along = Math.abs(axis === 'x' ? dx : dy);
  const across = Math.abs(axis === 'x' ? dy : dx);
  if (Math.max(along, across) < lock) return 'pending';
  return along >= across ? 'drag' : 'scroll';
}

/** The parts of a PointerEvent this needs (so it can be driven by tests). */
export interface PointerLike {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
}

export interface AxisDragHandlers {
  /** Capture the pointer: the gesture is the control's now. */
  capture(pointerId: number): void;
  /** Start adjusting, from this point (where the finger first landed, for a touch). */
  grab(p: PointerLike): void;
  move(p: PointerLike): void;
  /** The drag (or tap) ended normally. */
  release(p: PointerLike): void;
  /** The browser took the gesture away mid-drag. Put things back as they were before the grab. */
  cancel(p: PointerLike): void;
}

type State = { id: number; phase: 'pending' | 'drag' | 'scroll'; start: PointerLike };

export class AxisDrag {
  private s: State | null = null;

  constructor(
    /** The control's drag axis. Can change (a Deck slider turns into a fader in landscape). */
    public axis: Axis,
    private readonly h: AxisDragHandlers,
    /** False: touch grabs at once too (a control whose drag axis is the panel's scroll axis). */
    public touchWaits = true,
    private readonly lock = LOCK_PX,
  ) {}

  /** True while a drag is in progress (used to stop the browser starting a scroll under it). */
  get dragging(): boolean {
    return this.s?.phase === 'drag';
  }

  /** A second finger while one is already on the control is ignored. Returns true if this pointer is now tracked. */
  down(e: PointerLike): boolean {
    if (this.s && this.s.phase !== 'scroll') return false;
    const start = { pointerId: e.pointerId, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY };
    if (e.pointerType === 'touch' && this.touchWaits) {
      this.s = { id: e.pointerId, phase: 'pending', start };
      return true;
    }
    this.s = { id: e.pointerId, phase: 'drag', start };
    this.h.capture(e.pointerId);
    this.h.grab(start);
    return true;
  }

  move(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId) return;
    if (s.phase === 'pending') {
      const v = verdict(e.clientX - s.start.clientX, e.clientY - s.start.clientY, this.axis, this.lock);
      if (v === 'pending') return;
      if (v === 'scroll') {
        s.phase = 'scroll';
        return;
      }
      s.phase = 'drag';
      this.h.capture(e.pointerId);
      this.h.grab(s.start);
    }
    if (s.phase === 'drag') this.h.move(e);
  }

  up(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId) return;
    this.s = null;
    if (s.phase === 'pending') {
      // A tap: the same as a mouse press-and-release at that spot.
      this.h.grab(s.start);
      this.h.release(s.start);
    } else if (s.phase === 'drag') this.h.release(e);
  }

  cancel(e: PointerLike): void {
    const s = this.s;
    if (!s || s.id !== e.pointerId) return;
    this.s = null;
    if (s.phase === 'drag') this.h.cancel(e);
  }
}

/**
 * Svelte action: once a drag has been decided, stop the browser turning the rest of the touch into a
 * scroll (touch-action alone only decides at the start). Before that, the touch is left alone.
 */
export function holdScroll(node: HTMLElement, drag: AxisDrag): { destroy(): void } {
  const stop = (e: TouchEvent): void => {
    if (drag.dragging && e.cancelable) e.preventDefault();
  };
  node.addEventListener('touchmove', stop, { passive: false });
  return { destroy: () => node.removeEventListener('touchmove', stop) };
}
