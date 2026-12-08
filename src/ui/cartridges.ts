/**
 * Cartridge bay logic for the Dimensions panel: the saved library (IndexedDB), share links, `.lsd23`
 * files and WAV export downloads. Storage and the browser are injected so this is unit-testable.
 * Every Cartridge read (file, storage) goes through the validating parsers in storage/cartridge.
 */
import { parseCartridge, cartridgeFile, encodeShareFragment, catalogueNumber, CartridgeError, MAX_CARTRIDGE_BYTES, type Cartridge } from '../storage/cartridge';
import * as db from '../storage/db';

export interface CartStore {
  saveCartridge(key: string, c: Cartridge): Promise<boolean>;
  loadCartridge(key: string): Promise<Cartridge | null>;
  listCartridges(): Promise<string[]>;
  deleteCartridge(key: string): Promise<void>;
}
export const defaultStore: CartStore = db;

export interface LibraryEntry {
  key: string;
  cart: Cartridge;
}

export const LIBRARY_MAX = 64;
export const TITLE_MAX = 32;
const KEY_PREFIX = 'cart-';
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');

/** Plain-text title: trimmed, control characters stripped, capped; empty → catalogue number. */
export function cleanTitle(t: string, fallback: string): string {
  const s = String(t ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  return s || fallback;
}

/** Stamp title and catalogue onto a Cartridge (the catalogue number comes from its seed). */
export function labelled(c: Cartridge, title: string): Cartridge {
  const catalogue = c.label.catalogue || catalogueNumber(c.seed);
  return { ...c, label: { title: cleanTitle(title, catalogue), catalogue } };
}

/** Newest first. Unreadable entries are skipped (storage is untrusted too). */
export async function listLibrary(store: CartStore = defaultStore): Promise<LibraryEntry[]> {
  const keys = (await store.listCartridges()).filter((k) => k.startsWith(KEY_PREFIX)).sort().reverse().slice(0, LIBRARY_MAX);
  const out: LibraryEntry[] = [];
  for (const key of keys) {
    const cart = await store.loadCartridge(key);
    if (cart) out.push({ key, cart });
  }
  return out;
}

export async function saveToLibrary(c: Cartridge, store: CartStore = defaultStore, now = Date.now()): Promise<string | null> {
  const key = KEY_PREFIX + now.toString(36).padStart(9, '0');
  return (await store.saveCartridge(key, c)) ? key : null;
}

export function fileName(c: Cartridge, ext: string): string {
  const base = (c.label.title || c.label.catalogue || 'cartridge').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'cartridge';
  return `${base}.${ext}`;
}

export interface ShareEnv {
  /** Page URL without fragment. */
  base: string;
  share?: (d: { title?: string; text?: string; url?: string }) => Promise<void>;
  copy?: (text: string) => Promise<void>;
  download: (blob: Blob, name: string) => void;
}

export type ShareResult = 'shared' | 'copied' | 'file' | 'cancelled' | 'failed';

/**
 * Share: a link (`#c=…`) through the Web Share API, else copied to the clipboard. A Cartridge too
 * big for a link falls back to a `.lsd23` file download.
 */
export async function shareCartridge(c: Cartridge, env: ShareEnv): Promise<{ result: ShareResult; url?: string }> {
  let frag: string | null = null;
  try {
    frag = await encodeShareFragment(c);
  } catch {
    frag = null;
  }
  if (!frag) return { result: toFile(c, env) ? 'file' : 'failed' };
  const url = `${env.base}#${frag}`;
  if (env.share) {
    try {
      await env.share({ title: c.label.title || 'LSD-23 Cartridge', text: c.label.catalogue, url });
      return { result: 'shared', url };
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return { result: 'cancelled', url };
      // fall through to copy
    }
  }
  if (env.copy) {
    try {
      await env.copy(url);
      return { result: 'copied', url };
    } catch {
      /* fall back to a file */
    }
  }
  return { result: toFile(c, env) ? 'file' : 'failed', url };
}

function toFile(c: Cartridge, env: ShareEnv): boolean {
  try {
    env.download(cartridgeFile(c), fileName(c, 'lsd23'));
    return true;
  } catch {
    return false;
  }
}

/** Read a `.lsd23` file. Throws CartridgeError (→ CARTRIDGE READ ERROR) on anything wrong. */
export async function readCartridgeFile(f: Blob): Promise<Cartridge> {
  if (f.size > MAX_CARTRIDGE_BYTES) throw new CartridgeError('cartridge too large');
  let text: string;
  try {
    text = await f.text();
  } catch {
    throw new CartridgeError('unreadable');
  }
  return parseCartridge(text);
}

/** Browser download of a Blob (no-op without a DOM). */
export function downloadBlob(blob: Blob, name: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** The browser's share/copy, where present. Web Share is used on touch devices only. */
export function browserShareEnv(): ShareEnv {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return {
    base: typeof location !== 'undefined' ? location.href.split('#')[0] : '',
    share: nav?.share && coarse ? (d) => nav.share(d) : undefined,
    copy: nav?.clipboard?.writeText ? (t) => nav.clipboard.writeText(t) : undefined,
    download: downloadBlob,
  };
}

export function wavName(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `lsd23-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.wav`;
}
