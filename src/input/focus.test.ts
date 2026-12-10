/** Owner report: Space for Big Crunch stopped working once a UI button had focus. */
import { describe, it, expect, beforeEach } from 'vitest';
import { keyGoesToElement, releaseUiFocus, focusTracker } from './focus';

const el = (tagName: string, o: { role?: string; editable?: boolean } = {}) => {
  let blurred = 0;
  return {
    tagName,
    isContentEditable: !!o.editable,
    getAttribute: (n: string) => (n === 'role' ? (o.role ?? null) : null),
    blur: () => void blurred++,
    get blurred() {
      return blurred;
    },
  };
};
const t = (x: unknown) => x as EventTarget;

describe('who gets Space', () => {
  beforeEach(() => focusTracker.reset(true));

  it('a button the mouse focused lets Space through to the world (Big Crunch)', () => {
    const b = el('BUTTON');
    focusTracker.pointer();
    focusTracker.focusIn(t(b));
    expect(keyGoesToElement(t(b), 'Space')).toBe(false);
    const s = el('DIV', { role: 'slider' });
    focusTracker.focusIn(t(s));
    expect(keyGoesToElement(t(s), 'Space')).toBe(false);
  });

  it('a panel closed with the mouse, or with Escape after a mouse open, hands focus back as a pointer focus', () => {
    const opener = el('BUTTON');
    focusTracker.pointer(); // clicked the opener
    focusTracker.key('Escape'); // closed with Escape
    focusTracker.focusIn(t(opener)); // focus restored to the opener
    expect(keyGoesToElement(t(opener), 'Space')).toBe(false);
  });

  it('Tab to a button, then Space: the button gets it (keyboard users keep their focus behaviour)', () => {
    const b = el('BUTTON');
    focusTracker.pointer();
    focusTracker.key('Tab');
    focusTracker.focusIn(t(b));
    expect(keyGoesToElement(t(b), 'Space')).toBe(true);
    expect(keyGoesToElement(t(b), 'Enter')).toBe(true);
    // Letter keys on a focused button still reach the world.
    expect(keyGoesToElement(t(b), 'KeyA')).toBe(false);
    // A keyboard-opened panel closed with Escape gives focus back the keyboard way.
    const opener = el('BUTTON');
    focusTracker.key('Escape');
    focusTracker.focusIn(t(opener));
    expect(keyGoesToElement(t(opener), 'Space')).toBe(true);
  });

  it('text fields keep every key; with no tracker installed, controls keep Space (the old behaviour)', () => {
    expect(keyGoesToElement(t(el('INPUT')), 'Space')).toBe(true);
    expect(keyGoesToElement(t(el('DIV', { editable: true })), 'KeyA')).toBe(true);
    expect(keyGoesToElement(null, 'Space')).toBe(false);
    focusTracker.reset(false);
    expect(keyGoesToElement(t(el('BUTTON')), 'Space')).toBe(true);
  });

  it('a press on the world blurs the focused UI control, and leaves the page body alone', () => {
    const button = el('BUTTON');
    const body = el('BODY');
    releaseUiFocus({ activeElement: button, body });
    expect(button.blurred).toBe(1);
    releaseUiFocus({ activeElement: body, body });
    expect(body.blurred).toBe(0);
    releaseUiFocus(null);
  });
});
