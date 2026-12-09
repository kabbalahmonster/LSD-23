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
  /** Another origin other devices can reach this machine on, when the page is on a loopback address. */
  lanOrigin?: () => Promise<string | null>;
  share?: (d: { title?: string; text?: string; url?: string }) => Promise<void>;
  copy?: (text: string) => Promise<void>;
  download: (blob: Blob, name: string) => void;
}

/**
 * - shared / copied: on its way. `reach` says how far the link can travel.
 * - manual: nothing could reach the clipboard; the caller shows `url` for copying by hand.
 * - local: the only address known is this machine's own (localhost). The link is shown, not silently handed out.
 * - file: too big for a link, saved as a `.lsd23` file.
 */
export type ShareResult = 'shared' | 'copied' | 'manual' | 'local' | 'file' | 'cancelled' | 'failed';

/** How far an address travels: this machine, this network, or anywhere. */
export type Reach = 'local' | 'network' | 'public';

export function reachOf(url: string): Reach {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'public';
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\./.test(host) || host === '0.0.0.0') return 'local';
  if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.local') || !host.includes('.')) return 'network';
  return 'public';
}

/** The same page on another origin. */
export function rebase(base: string, origin: string): string {
  try {
    const u = new URL(base);
    return origin + u.pathname + u.search;
  } catch {
    return base;
  }
}

/**
 * Share: a link (`#c=…`) through the Web Share API, else copied to the clipboard. A Cartridge too big for a
 * link falls back to a `.lsd23` file download. A link from a loopback address moves to the LAN origin when
 * that's known; if not, it's returned as 'local' rather than handed out as if it would work elsewhere.
 */
export async function shareCartridge(c: Cartridge, env: ShareEnv): Promise<{ result: ShareResult; url?: string; reach?: Reach }> {
  let frag: string | null = null;
  try {
    frag = await encodeShareFragment(c);
  } catch {
    frag = null;
  }
  if (!frag) return { result: toFile(c, env) ? 'file' : 'failed' };
  let base = env.base;
  if (reachOf(base) === 'local' && env.lanOrigin) {
    const origin = await env.lanOrigin().catch(() => null);
    if (origin) base = rebase(base, origin);
  }
  const url = `${base}#${frag}`;
  const reach = reachOf(base);
  if (reach === 'local') return { result: 'local', url, reach };
  if (env.share) {
    try {
      await env.share({ title: c.label.title || 'LSD-23 Cartridge', text: c.label.catalogue, url });
      return { result: 'shared', url, reach };
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return { result: 'cancelled', url, reach };
      // fall through to copy
    }
  }
  if (env.copy) {
    try {
      await env.copy(url);
      return { result: 'copied', url, reach };
    } catch {
      /* fall through: the caller shows the link */
    }
  }
  return { result: 'manual', url, reach };
}

/** Save a Cartridge as a `.lsd23` file. False if it can't be built. */
export function saveFile(c: Cartridge, env: Pick<ShareEnv, 'download'> = { download: downloadBlob }): boolean {
  return toFile(c, env);
}

function toFile(c: Cartridge, env: Pick<ShareEnv, 'download'>): boolean {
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

/** Clipboard without the async API (insecure contexts, or the API refused). False if the browser refused too. */
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const prev = document.activeElement as HTMLElement | null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.readOnly = true;
  ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  prev?.focus?.({ preventScroll: true });
  return ok;
}

/** The LAN origin the dev and preview servers report (tools/lan-plugin.ts). Only they answer; a deployed host never asks. */
export async function fetchLanOrigin(): Promise<string | null> {
  if (typeof fetch === 'undefined' || typeof location === 'undefined') return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 800);
  try {
    const r = await fetch('/__lan', { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { addresses?: unknown };
    const a = Array.isArray(j.addresses) ? j.addresses.find((x) => typeof x === 'string' && /^[0-9a-f.:]+$/i.test(x)) : null;
    return a ? `${location.protocol}//${a as string}${location.port ? `:${location.port}` : ''}` : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** The browser's share/copy, where present. Web Share is used on touch devices only. */
export function browserShareEnv(): ShareEnv {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return {
    base: typeof location !== 'undefined' ? location.href.split('#')[0] : '',
    lanOrigin: fetchLanOrigin,
    share: nav?.share && coarse ? (d) => nav.share(d) : undefined,
    copy: async (t) => {
      try {
        if (!nav?.clipboard?.writeText) throw new Error('no clipboard');
        await nav.clipboard.writeText(t);
      } catch {
        if (!legacyCopy(t)) throw new Error('copy refused');
      }
    },
    download: downloadBlob,
  };
}

export function wavName(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `lsd23-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.wav`;
}
