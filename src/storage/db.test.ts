/** The parked session: what a page on its way out leaves for the next boot. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateCartridge, type Cartridge } from './cartridge';
import { AUTOSAVE_KEY, loadCartridge, parkSession, saveCartridge, unparkSession } from './db';

/** Enough IndexedDB for db.ts. `refuse` makes the next commits abort, as a full disk does: after the request looked fine. */
const idb = {
  data: new Map<IDBValidKey, unknown>(),
  refuse: false,
  open() {
    const req: Record<string, unknown> = { result: { objectStoreNames: { contains: () => true }, transaction: () => this.transaction() } };
    queueMicrotask(() => (req.onsuccess as () => void)());
    return req;
  },
  transaction() {
    const t: Record<string, unknown> = {};
    const finish = () => queueMicrotask(() => (idb.refuse ? (t.onabort as () => void)?.() : (t.oncomplete as () => void)?.()));
    const request = (result: () => unknown) => {
      const r: Record<string, unknown> = {};
      queueMicrotask(() => {
        r.result = result();
        (r.onsuccess as () => void)?.();
        finish();
      });
      return r;
    };
    t.objectStore = () => ({
      put: (v: unknown, k: IDBValidKey) =>
        request(() => {
          if (!idb.refuse) idb.data.set(k, v);
          return k;
        }),
      get: (k: IDBValidKey) => request(() => idb.data.get(k)),
    });
    return t;
  },
};
vi.stubGlobal('indexedDB', idb);

const stored = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
});

const cart = (bpm: number): Cartridge => validateCartridge({ format: 1, tempo: { bpm, swing: 50 } });
const autosaved = async () => (await loadCartridge(AUTOSAVE_KEY))?.tempo.bpm;

beforeEach(() => {
  idb.data.clear();
  idb.refuse = false;
  stored.clear();
});

describe('saving', () => {
  it('reports a write refused at commit', async () => {
    idb.refuse = true;
    expect(await saveCartridge(AUTOSAVE_KEY, cart(100))).toBe(false);
  });
});

describe('the parked session', () => {
  it('moves into the autosave slot on the next boot and is gone', async () => {
    parkSession(cart(111), Date.now());
    await unparkSession();
    expect(await autosaved()).toBe(111);
    expect(stored.size).toBe(0);
  });

  it('stays parked when the database refuses it, and gets there on a later boot', async () => {
    parkSession(cart(111), Date.now());
    idb.refuse = true;
    await unparkSession();
    expect(stored.size).toBeGreaterThan(0);
    idb.refuse = false;
    await unparkSession();
    expect(await autosaved()).toBe(111);
    expect(stored.size).toBe(0);
  });

  it('never overwrites a newer autosave', async () => {
    parkSession(cart(111), Date.now() - 60_000);
    await saveCartridge(AUTOSAVE_KEY, cart(122));
    await unparkSession();
    expect(await autosaved()).toBe(122);
    expect(stored.size).toBe(0);
  });

  it('beats an older autosave', async () => {
    await saveCartridge(AUTOSAVE_KEY, cart(122));
    parkSession(cart(111), Date.now() + 60_000);
    await unparkSession();
    expect(await autosaved()).toBe(111);
  });

  it('an autosave from before timestamps loses to a parked session, as it always did', async () => {
    await saveCartridge(AUTOSAVE_KEY, cart(122));
    idb.data.delete('__autosave_at__');
    parkSession(cart(111), Date.now() - 60_000);
    await unparkSession();
    expect(await autosaved()).toBe(111);
  });

  it('a parked session from before timestamps still comes back, unless the autosave is newer', async () => {
    stored.set('lsd23.parked.v1', JSON.stringify(cart(111)));
    await unparkSession();
    expect(await autosaved()).toBe(111);
    stored.set('lsd23.parked.v1', JSON.stringify(cart(133)));
    await saveCartridge(AUTOSAVE_KEY, cart(122));
    await unparkSession();
    expect(await autosaved()).toBe(122);
  });

  it('an unreadable parked copy is dropped, not retried forever', async () => {
    stored.set('lsd23.parked.v1', '{not json');
    await saveCartridge(AUTOSAVE_KEY, cart(122));
    await unparkSession();
    expect(await autosaved()).toBe(122);
    expect(stored.size).toBe(0);
  });
});
