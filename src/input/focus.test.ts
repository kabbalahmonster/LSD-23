/** Owner report: Space for Big Crunch stopped working once a UI button had focus. */
import { describe, it, expect } from 'vitest';
import { keyGoesToElement, releaseUiFocus } from './focus';

const el = (tagName: string, o: { role?: string; focusVisible?: boolean; editable?: boolean } = {}) => {
  let blurred = 0;
  return {
    tagName,
    isContentEditable: !!o.editable,
    getAttribute: (n: string) => (n === 'role' ? (o.role ?? null) : null),
    matches: (sel: string) => (sel === ':focus-visible' ? !!o.focusVisible : false),
    blur: () => void blurred++,
    get blurred() {
      return blurred;
    },
  };
};
const t = (x: unknown) => x as EventTarget;

describe('who gets Space', () => {
  it('a mouse-clicked button (not :focus-visible) lets Space through to the world (Big Crunch)', () => {
    expect(keyGoesToElement(t(el('BUTTON')), 'Space')).toBe(false);
    expect(keyGoesToElement(t(el('DIV', { role: 'slider' })), 'Space')).toBe(false);
  });

  it('Tab to a button, then Space: the button gets it (keyboard users keep their focus behaviour)', () => {
    expect(keyGoesToElement(t(el('BUTTON', { focusVisible: true })), 'Space')).toBe(true);
    expect(keyGoesToElement(t(el('DIV', { role: 'button', focusVisible: true })), 'Enter')).toBe(true);
    // Letter keys on a focused button still reach the world.
    expect(keyGoesToElement(t(el('BUTTON', { focusVisible: true })), 'KeyA')).toBe(false);
  });

  it('text fields keep every key', () => {
    expect(keyGoesToElement(t(el('INPUT')), 'Space')).toBe(true);
    expect(keyGoesToElement(t(el('DIV', { editable: true })), 'KeyA')).toBe(true);
    expect(keyGoesToElement(null, 'Space')).toBe(false);
  });

  it('a press on the world blurs the focused UI control, and leaves the page body alone', () => {
    const button = el('BUTTON', { focusVisible: true });
    const body = el('BODY');
    releaseUiFocus({ activeElement: button, body });
    expect(button.blurred).toBe(1);
    releaseUiFocus({ activeElement: body, body });
    expect(body.blurred).toBe(0);
    releaseUiFocus(null);
  });
});
