/**
 * Opening and closing the datasheet browser (D54). The browser itself (Datasheet.svelte, the sheet builder and every
 * chip's layout) is loaded on first use, so none of it is in the first-load bundle; the service worker precaches the
 * chunk like any other, so it opens offline. Opening never touches the world or the audio: it's a sheet over the
 * world, and closing removes it at once.
 */
import { mount, unmount } from 'svelte';
import type { ChipKind } from '../bay';

let current: { comp: Record<string, unknown>; host: HTMLElement } | null = null;
let opener: HTMLElement | null = null;
let loading = 0;

export const datasheetOpen = (): boolean => current !== null;

/**
 * The sheet is the topmost layer, so Escape closes it first wherever focus is (in a panel behind it, on the world).
 * Capture phase on window: it runs before the panels' and UIRoot's Escape handlers, which never see this key.
 */
function escape(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !current) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  closeDatasheet();
}

/** Open the browser at one chip's sheet. `from` gets focus back when it closes. */
export async function openDatasheet(kind: ChipKind, id: number, from?: HTMLElement | null): Promise<void> {
  const ticket = ++loading;
  opener = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const { default: Datasheet } = await import('./Datasheet.svelte');
  if (ticket !== loading) return;
  closeDatasheet(false);
  const host = document.createElement('div');
  host.className = 'lsd-datasheet-host';
  // Inside the UI layer, so the player's glyph size and contrast settings reach it.
  (document.querySelector('.ui') ?? document.body).appendChild(host);
  window.addEventListener('keydown', escape, true);
  current = { comp: mount(Datasheet, { target: host, props: { kind, id, onclose: () => closeDatasheet() } }), host };
}

/** Close at once. Focus goes back to whatever opened it. */
export function closeDatasheet(refocus = true): void {
  if (!current) return;
  const { comp, host } = current;
  current = null;
  window.removeEventListener('keydown', escape, true);
  void unmount(comp);
  host.remove();
  if (refocus && opener?.isConnected) opener.focus({ preventScroll: true });
}
