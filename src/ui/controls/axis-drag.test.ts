/**
 * Sliders in scrolling panels (owner's phone report, Session 5): a swipe up or down that starts on a
 * slider scrolls the panel and leaves the value alone; a sideways drag adjusts it within a few pixels.
 * Driven with simulated pointer sequences against a fake slider that does what PhysSlider does.
 */
import { describe, it, expect } from 'vitest';
import { AxisDrag, LOCK_PX, verdict, type PointerLike } from './axis-drag';

/** A 200 px slider at x 0..200: value = x / 200, set on grab and move, restored on cancel. */
function rig(axis: 'x' | 'y' = 'x', touchWaits = true) {
  const r = { value: 0.5, captured: [] as number[], grabs: 0, releases: 0, cancels: 0, before: 0.5 };
  const at = (p: PointerLike) => Math.min(1, Math.max(0, (axis === 'x' ? p.clientX : 200 - p.clientY) / 200));
  const g = new AxisDrag(
    axis,
    {
      capture: (id) => r.captured.push(id),
      grab: (p) => {
        r.grabs++;
        r.before = r.value;
        r.value = at(p);
      },
      move: (p) => (r.value = at(p)),
      release: () => r.releases++,
      cancel: () => {
        r.cancels++;
        r.value = r.before;
      },
    },
    touchWaits,
  );
  return { r, g };
}
const P = (x: number, y: number, pointerType = 'touch', pointerId = 1): PointerLike => ({ pointerId, pointerType, clientX: x, clientY: y });

describe('verdict', () => {
  it('waits inside the lock distance, then picks the dominant direction', () => {
    expect(verdict(LOCK_PX - 1, LOCK_PX - 1, 'x')).toBe('pending');
    expect(verdict(LOCK_PX, 2, 'x')).toBe('drag');
    expect(verdict(-2, -LOCK_PX, 'x')).toBe('scroll');
    expect(verdict(2, LOCK_PX, 'y')).toBe('drag');
    expect(verdict(LOCK_PX, 1, 'y')).toBe('scroll');
  });
});

describe('a touch on a horizontal slider', () => {
  it('a vertical swipe changes nothing and is never captured', () => {
    const { r, g } = rig();
    g.down(P(160, 100)); // well away from the value (0.5 = x 100)
    expect(r.value).toBe(0.5);
    expect(r.captured).toEqual([]);
    for (let y = 100; y >= 20; y -= 4) g.move(P(160 + (y % 3), y)); // a little sideways wobble
    g.up(P(161, 20));
    expect(r.value).toBe(0.5);
    expect(r.captured).toEqual([]);
    expect(r.grabs).toBe(0);
    expect(r.releases).toBe(0);
  });

  it("the browser's pointercancel (it started scrolling) changes nothing", () => {
    const { r, g } = rig();
    g.down(P(160, 100));
    g.move(P(160, 96));
    g.move(P(161, 90)); // past the lock: a scroll
    g.cancel(P(161, 90));
    expect(r.value).toBe(0.5);
    expect(r.captured).toEqual([]);
    expect(r.cancels).toBe(0);
  });

  it('a pointercancel before the direction is known changes nothing', () => {
    const { r, g } = rig();
    g.down(P(160, 100));
    g.move(P(163, 103));
    g.cancel(P(163, 103));
    expect(r.value).toBe(0.5);
    expect(r.grabs).toBe(0);
  });

  it('a horizontal drag starts within the lock distance, from where the finger landed, and is captured', () => {
    const { r, g } = rig();
    g.down(P(100, 100));
    g.move(P(104, 101));
    expect(r.grabs).toBe(0);
    g.move(P(100 + LOCK_PX, 101)); // the lock: a drag, straight away
    expect(r.captured).toEqual([1]);
    expect(r.grabs).toBe(1);
    expect(r.value).toBeCloseTo((100 + LOCK_PX) / 200);
    g.move(P(150, 112)); // once it's a drag, drifting up or down doesn't lose it
    g.move(P(180, 130));
    expect(r.value).toBeCloseTo(0.9);
    g.up(P(180, 130));
    expect(r.releases).toBe(1);
    expect(r.value).toBeCloseTo(0.9);
  });

  it('a drag the browser takes back puts the value back', () => {
    const { r, g } = rig();
    g.down(P(100, 100));
    g.move(P(140, 100));
    expect(r.value).toBeCloseTo(0.7);
    g.cancel(P(140, 100));
    expect(r.value).toBe(0.5);
  });

  it('a tap sets the value on lift, at the spot it landed', () => {
    const { r, g } = rig();
    g.down(P(40, 100));
    expect(r.value).toBe(0.5); // not on the way down: it might be the start of a scroll
    g.move(P(42, 102));
    g.up(P(42, 102));
    expect(r.value).toBeCloseTo(0.2);
    expect(r.releases).toBe(1);
    expect(r.captured).toEqual([]);
  });

  it('a second finger on the same slider is ignored while the first is on it', () => {
    const { r, g } = rig();
    g.down(P(100, 100, 'touch', 1));
    g.move(P(120, 100, 'touch', 1));
    expect(g.down(P(10, 100, 'touch', 2))).toBe(false);
    g.move(P(10, 100, 'touch', 2));
    expect(r.value).toBeCloseTo(0.6);
  });
});

describe('mouse and pen', () => {
  for (const type of ['mouse', 'pen']) {
    it(`${type}: grabs and jumps on press, as before`, () => {
      const { r, g } = rig();
      g.down(P(40, 100, type));
      expect(r.captured).toEqual([1]);
      expect(r.value).toBeCloseTo(0.2);
      g.move(P(60, 130, type)); // any direction drags
      expect(r.value).toBeCloseTo(0.3);
      g.up(P(60, 130, type));
      expect(r.releases).toBe(1);
    });
  }
});

describe('a vertical fader (its drag axis is the scroll axis)', () => {
  it('grabs a touch at once', () => {
    const { r, g } = rig('y', false);
    g.down(P(10, 40));
    expect(r.captured).toEqual([1]);
    expect(r.value).toBeCloseTo(0.8);
  });
});
