/**
 * Press-and-hold keys in scrolling panels (Session 6): a swipe that starts on Stress or Big Crunch scrolls
 * and never fires them; a held press still goes down at once and commits within COMMIT_MS.
 */
import { describe, it, expect } from 'vitest';
import { PressHold, COMMIT_MS, type Timers } from './press-hold';
import { LOCK_PX, type PointerLike } from './axis-drag';

function rig() {
  const log: string[] = [];
  let pending: (() => void) | null = null;
  const timers: Timers = {
    set: (fn) => ((pending = fn), 1),
    clear: () => (pending = null),
  };
  const ph = new PressHold(
    {
      down: () => log.push('down'),
      commit: () => log.push('commit'),
      release: (tap) => log.push(tap ? 'release' : 'release-cancel'),
      drop: () => log.push('drop'),
    },
    timers,
  );
  const elapse = (): void => {
    const f = pending;
    pending = null;
    f?.();
  };
  return { log, ph, elapse, timerSet: () => pending !== null };
}
const P = (x: number, y: number, pointerType = 'touch', pointerId = 1): PointerLike => ({ pointerId, pointerType, clientX: x, clientY: y });

describe('PressHold', () => {
  it('a touch in a scrollable panel goes down at once and commits after the window', () => {
    const { log, ph, elapse } = rig();
    ph.down(P(10, 10), true);
    expect(log).toEqual(['down']);
    ph.move(P(12, 13)); // a little wobble, under the lock
    elapse();
    expect(log).toEqual(['down', 'commit']);
    expect(ph.held).toBe(true);
    ph.move(P(10, 60)); // drifting after commit doesn't cancel
    ph.up(P(10, 60));
    expect(log).toEqual(['down', 'commit', 'release']);
    expect(COMMIT_MS).toBeLessThanOrEqual(100);
  });

  it('a vertical swipe starting on the key never fires it', () => {
    const { log, ph, timerSet } = rig();
    ph.down(P(10, 100), true);
    ph.move(P(10, 100 - LOCK_PX));
    expect(log).toEqual(['down', 'drop']);
    expect(timerSet()).toBe(false);
    ph.up(P(10, 20));
    expect(log).toEqual(['down', 'drop']);
  });

  it("the browser's pointercancel before commit drops the press", () => {
    const { log, ph, elapse } = rig();
    ph.down(P(10, 100), true);
    ph.cancel(P(10, 96));
    elapse();
    expect(log).toEqual(['down', 'drop']);
  });

  it('a quick tap inside the window still presses and releases', () => {
    const { log, ph } = rig();
    ph.down(P(10, 10), true);
    ph.up(P(10, 10));
    expect(log).toEqual(['down', 'commit', 'release']);
  });

  it('commits at once when nothing can scroll, and for mouse and pen', () => {
    for (const [type, scroll] of [
      ['touch', false],
      ['mouse', true],
      ['pen', true],
    ] as const) {
      const { log, ph } = rig();
      ph.down(P(0, 0, type), scroll);
      expect(log).toEqual(['down', 'commit']);
      ph.move(P(0, 50, type));
      ph.up(P(0, 50, type));
      expect(log).toEqual(['down', 'commit', 'release']);
    }
  });

  it('a cancel after commit ends the action as a cancel', () => {
    const { log, ph, elapse } = rig();
    ph.down(P(0, 0), true);
    elapse();
    ph.cancel(P(0, 0));
    expect(log).toEqual(['down', 'commit', 'release-cancel']);
  });

  it('ignores a second finger', () => {
    const { log, ph } = rig();
    ph.down(P(0, 0, 'touch', 1), false);
    expect(ph.down(P(5, 5, 'touch', 2), false)).toBe(false);
    ph.up(P(5, 5, 'touch', 2));
    expect(log).toEqual(['down', 'commit']);
  });
});
