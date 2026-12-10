/**
 * Who gets a key: the focused element or the world (11 key map). Kept apart from pointer.ts so it
 * can be tested without a page.
 *
 * Owner report (Session 6): Space for Big Crunch "stopped working" after a mouse click on a Strip or
 * Action Row button, or after a panel closed and handed focus back to its opener: Space pressed that
 * button instead. Now a press on the world blurs the focused control, and Space/Enter press a focused
 * control only when the keyboard put focus there (:focus-visible). Tab to a button, then Space, still
 * presses it.
 */

interface FocusEl {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  matches?(selector: string): boolean;
  blur?(): void;
}

function isTextEntry(el: FocusEl): boolean {
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
}

function isControl(el: FocusEl): boolean {
  const role = el.getAttribute('role');
  return el.tagName === 'BUTTON' || role === 'slider' || role === 'button';
}

/** Did the keyboard put focus here? A mouse- or touch-clicked button doesn't match :focus-visible. */
function keyboardFocused(el: FocusEl): boolean {
  try {
    return el.matches ? el.matches(':focus-visible') : true;
  } catch {
    return true; // no :focus-visible support: the old behaviour
  }
}

/** Should this key go to its target element instead of the world? Text fields keep every key. */
export function keyGoesToElement(t: EventTarget | null, code: string): boolean {
  const el = t as unknown as FocusEl | null;
  if (!el || !el.tagName) return false;
  if (isTextEntry(el)) return true;
  return (code === 'Space' || code === 'Enter') && isControl(el) && keyboardFocused(el);
}

/** A press on the world gives the keys back to the world: blur whatever UI element has focus. */
export function releaseUiFocus(doc: { activeElement: unknown; body: unknown } | null = typeof document !== 'undefined' ? document : null): void {
  const el = doc?.activeElement as FocusEl | null | undefined;
  if (!el || el === doc!.body || typeof el.blur !== 'function') return;
  el.blur();
}
