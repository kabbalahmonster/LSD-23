/**
 * IndexedDB storage for saved Cartridges and the session autosave (20-system-spec.md §9).
 * Autosave: every 23 seconds and when hidden, in Cartridge format. A shared link takes priority over the
 * autosave, which is kept in one rollback slot. Every read is re-validated (storage is untrusted too).
 */
import { parseCartridge, serializeCartridge, type Cartridge } from './cartridge';

const DB_NAME = 'lsd23';
const DB_VERSION = 1;
const STORE = 'cartridges';
export const AUTOSAVE_KEY = '__autosave__';
export const ROLLBACK_KEY = '__rollback__';
/** When the autosave slot was last written (ms), in the same transaction: a parked session has to be newer to replace it. */
const AUTOSAVE_AT_KEY = '__autosave_at__';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return open().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(STORE, mode);
          t.onabort = () => resolve(null); // quota: the write is refused at commit, after the request looked fine
          const r = fn(t.objectStore(STORE));
          t.oncomplete = () => resolve(r.result); // so nothing is reported done before the commit
          r.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function saveCartridge(key: string, c: Cartridge): Promise<boolean> {
  const res = await tx('readwrite', (s) => {
    const text = serializeCartridge(c); // too big throws, before anything is written
    if (key === AUTOSAVE_KEY) s.put(Date.now(), AUTOSAVE_AT_KEY);
    return s.put(text, key);
  });
  return res !== null;
}

export async function loadCartridge(key: string): Promise<Cartridge | null> {
  const raw = await tx<unknown>('readonly', (s) => s.get(key));
  if (typeof raw !== 'string') return null;
  try {
    return parseCartridge(raw);
  } catch {
    return null;
  }
}

export async function listCartridges(): Promise<string[]> {
  const keys = await tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
  return (keys ?? []).map(String).filter((k) => !k.startsWith('__'));
}

export async function deleteCartridge(key: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(key));
}

// A page on its way out can't count on IndexedDB: its open transactions are aborted with the document. So the
// session goes down the only synchronous way there is, and moves back into the database on the next boot.
const PARKED_KEY = 'lsd23.parked.v1';
const PARKED_AT_KEY = 'lsd23.parked.at.v1';

/** `at`: when this copy was taken (ms), which can be well before the page went away. */
export function parkSession(c: Cartridge, at: number): void {
  try {
    localStorage.setItem(PARKED_KEY, serializeCartridge(c));
    localStorage.setItem(PARKED_AT_KEY, String(at));
  } catch {
    /* no storage, or too big: the last autosave stands */
  }
}

function dropParked(): void {
  localStorage.removeItem(PARKED_KEY);
  localStorage.removeItem(PARKED_AT_KEY);
}

/**
 * Move a parked session into the autosave slot, unless the autosave is newer. It stays parked until the database
 * has it. An autosave with no time is from an older build, and a parked copy with no time counts as very old.
 */
export async function unparkSession(): Promise<void> {
  try {
    const raw = localStorage.getItem(PARKED_KEY);
    if (raw === null) return;
    let parked: Cartridge;
    try {
      parked = parseCartridge(raw);
    } catch {
      dropParked(); // unreadable now means unreadable always
      return;
    }
    const at = Number(localStorage.getItem(PARKED_AT_KEY)) || 0;
    const saved = await tx<unknown>('readonly', (s) => s.get(AUTOSAVE_AT_KEY));
    if (typeof saved === 'number' && saved > at) dropParked();
    else if (await saveCartridge(AUTOSAVE_KEY, parked)) dropParked();
  } catch {
    /* no storage: the last autosave stands */
  }
}

/** When a shared link opens, keep the current autosave in the rollback slot. */
export async function stashAutosaveForRollback(): Promise<void> {
  const cur = await loadCartridge(AUTOSAVE_KEY);
  if (cur) await saveCartridge(ROLLBACK_KEY, cur);
}

/** What's in the rollback slot (re-validated, like every read), or null. */
export function peekRollback(): Promise<Cartridge | null> {
  return loadCartridge(ROLLBACK_KEY);
}

/**
 * Swap the rollback slot back in (ticket #0184): the slot's Cartridge becomes the autosave, and `current` (the
 * session being left, built from the Clean Image so damage is never saved) takes its place in the slot, so the swap
 * can itself be undone. Both writes are one transaction: either both land or neither does. With no `current`, the
 * slot is emptied. Resolves the Cartridge now in the autosave, or null if the slot was empty, unreadable, or the
 * write was refused (then nothing has changed).
 */
export async function swapRollback(current: Cartridge | null): Promise<Cartridge | null> {
  const back = await peekRollback();
  if (!back) return null;
  let out: string;
  let keep: string | null;
  try {
    out = serializeCartridge(back);
    keep = current ? serializeCartridge(current) : null; // too big throws, before anything is written
  } catch {
    return null;
  }
  const res = await tx('readwrite', (s) => {
    s.put(Date.now(), AUTOSAVE_AT_KEY);
    if (keep === null) s.delete(ROLLBACK_KEY);
    else s.put(keep, ROLLBACK_KEY);
    return s.put(out, AUTOSAVE_KEY);
  });
  return res === null ? null : back;
}
