/**
 * Who gets a key: the focused element or the world (11 key map). Kept apart from pointer.ts so it
 * can be tested without a page.
 *
 * Owner report (Session 6): Space for Big Crunch "stopped working" after a mouse click on a Strip or
 * Action Row button, or after a panel closed and handed focus back to its opener: Space pressed that
 * button instead. Now a press on the world blurs the focused control, and Space/Enter press a focused
 * control only when the keyboard brought focus there. Tab to a button, then Space, still presses it;
 * a panel closed from the keyboard hands focus back the keyboard way.
 *
 * How focus arrived is tracked, not read from :focus-visible: the browser turns :focus-visible on as
 * soon as a key is pressed, so it can't tell at keydown time.
 */

interface FocusEl {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  blur?(): void;
}

type Origin = 'pointer' | 'keyboard';

let tracking = false;
let lastInput: Origin = 'pointer';
let origins = new WeakMap<object, Origin>();

function isTextEntry(el: FocusEl): boolean {
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
}

function isControl(el: FocusEl): boolean {
  const role = el.getAttribute('role');
  return el.tagName === 'BUTTON' || role === 'slider' || role === 'button';
}

/** Did the keyboard bring focus here? Without a tracker, assume so (the old behaviour). */
function keyboardFocused(el: FocusEl): boolean {
  if (!tracking) return true;
  return origins.get(el) === 'keyboard';
}

/** Should this key go to its target element instead of the world? Text fields keep every key. */
export function keyGoesToElement(t: EventTarget | null, code: string): boolean {
  const el = t as unknown as FocusEl | null;
  if (!el || !el.tagName) return false;
  if (isTextEntry(el)) return true;
  return (code === 'Space' || code === 'Enter') && isControl(el) && keyboardFocused(el);
}

/** Record the last kind of input (pointer or key) and, on each focus change, which one brought it. */
export const focusTracker = {
  pointer(): void {
    lastInput = 'pointer';
  },
  /** Only keys that move focus count (Tab, arrows): Escape closing a mouse-opened panel leaves it a pointer focus. */
  key(code: string): void {
    if (code === 'Tab' || code.startsWith('Arrow')) lastInput = 'keyboard';
  },
  focusIn(target: EventTarget | null): void {
    if (target) origins.set(target, lastInput);
  },
  /** Install on a window (capture phase, so UI handlers can't hide events from it). Returns an uninstaller. */
  install(win: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
    const p = (): void => focusTracker.pointer();
    const k = (e: Event): void => focusTracker.key((e as KeyboardEvent).code ?? '');
    const f = (e: Event): void => focusTracker.focusIn(e.target);
    win.addEventListener('pointerdown', p, true);
    win.addEventListener('keydown', k, true);
    win.addEventListener('focusin', f, true);
    tracking = true;
    return () => {
      win.removeEventListener('pointerdown', p, true);
      win.removeEventListener('keydown', k, true);
      win.removeEventListener('focusin', f, true);
      tracking = false;
    };
  },
  /** Tests. */
  reset(on: boolean): void {
    tracking = on;
    lastInput = 'pointer';
    origins = new WeakMap();
  },
};

/** A press on the world gives the keys back to the world: blur whatever UI element has focus. */
export function releaseUiFocus(doc: { activeElement: unknown; body: unknown } | null = typeof document !== 'undefined' ? document : null): void {
  const el = doc?.activeElement as FocusEl | null | undefined;
  if (!el || el === doc!.body || typeof el.blur !== 'function') return;
  el.blur();
}
