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
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function saveCartridge(key: string, c: Cartridge): Promise<boolean> {
  const res = await tx('readwrite', (s) => s.put(serializeCartridge(c), key));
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

export function parkSession(c: Cartridge): void {
  try {
    localStorage.setItem(PARKED_KEY, serializeCartridge(c));
  } catch {
    /* no storage, or too big: the last autosave stands */
  }
}

/** Move a parked session into the autosave slot. */
export async function unparkSession(): Promise<void> {
  try {
    const raw = localStorage.getItem(PARKED_KEY);
    if (raw === null) return;
    localStorage.removeItem(PARKED_KEY);
    await saveCartridge(AUTOSAVE_KEY, parseCartridge(raw));
  } catch {
    /* unreadable or no storage: the last autosave stands */
  }
}

/** When a shared link opens, keep the current autosave in the rollback slot. */
export async function stashAutosaveForRollback(): Promise<void> {
  const cur = await loadCartridge(AUTOSAVE_KEY);
  if (cur) await saveCartridge(ROLLBACK_KEY, cur);
}
