/** The rollback slot (ticket #0184): a shared link stashes the autosave; swapping it back is one clean transaction. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateCartridge, type Cartridge } from './cartridge';
import { BPM_MAX } from '../governor/tables';
import { AUTOSAVE_KEY, ROLLBACK_KEY, loadCartridge, peekRollback, saveCartridge, stashAutosaveForRollback, swapRollback } from './db';

/** Enough IndexedDB for db.ts, with all-or-nothing commits: `refuse` aborts the next transactions at commit. */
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
    const pending: Array<() => void> = [];
    let scheduled = false;
    const finish = () => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        if (idb.refuse) return (t.onabort as () => void)?.();
        for (const w of pending) w();
        (t.oncomplete as () => void)?.();
      });
    };
    const request = (result: () => unknown, write?: () => void) => {
      const r: Record<string, unknown> = {};
      if (write) pending.push(write);
      queueMicrotask(() => {
        r.result = result();
        (r.onsuccess as () => void)?.();
        finish();
      });
      return r;
    };
    t.objectStore = () => ({
      put: (v: unknown, k: IDBValidKey) => request(() => k, () => void idb.data.set(k, v)),
      delete: (k: IDBValidKey) => request(() => undefined, () => void idb.data.delete(k)),
      get: (k: IDBValidKey) => request(() => idb.data.get(k)),
    });
    return t;
  },
};
vi.stubGlobal('indexedDB', idb);

const cart = (bpm: number): Cartridge => validateCartridge({ format: 1, tempo: { bpm, swing: 50 } });
const bpmAt = async (key: string) => (await loadCartridge(key))?.tempo.bpm;

beforeEach(() => {
  idb.data.clear();
  idb.refuse = false;
});

describe('the rollback slot', () => {
  it('is empty until a link stashes the autosave', async () => {
    expect(await peekRollback()).toBeNull();
    await saveCartridge(AUTOSAVE_KEY, cart(90));
    await stashAutosaveForRollback();
    expect((await peekRollback())?.tempo.bpm).toBe(90);
  });

  it('swaps back: the old universe becomes the autosave, and the one being left goes into the slot', async () => {
    await saveCartridge(ROLLBACK_KEY, cart(90)); // before the link
    await saveCartridge(AUTOSAVE_KEY, cart(140)); // the link's session, autosaved
    const back = await swapRollback(cart(141)); // the session as it is now
    expect(back?.tempo.bpm).toBe(90);
    expect(await bpmAt(AUTOSAVE_KEY)).toBe(90);
    expect(await bpmAt(ROLLBACK_KEY)).toBe(141);
    // and it can be swapped again
    expect((await swapRollback(cart(91)))?.tempo.bpm).toBe(141);
    expect(await bpmAt(AUTOSAVE_KEY)).toBe(141);
    expect(await bpmAt(ROLLBACK_KEY)).toBe(91);
  });

  it('empties the slot when there is no session to keep', async () => {
    await saveCartridge(ROLLBACK_KEY, cart(90));
    expect((await swapRollback(null))?.tempo.bpm).toBe(90);
    expect(await peekRollback()).toBeNull();
    expect(await bpmAt(AUTOSAVE_KEY)).toBe(90);
  });

  it('does nothing with an empty or unreadable slot', async () => {
    await saveCartridge(AUTOSAVE_KEY, cart(140));
    expect(await swapRollback(cart(141))).toBeNull();
    idb.data.set(ROLLBACK_KEY, '{"format":1, broken');
    expect(await swapRollback(cart(141))).toBeNull();
    expect(await bpmAt(AUTOSAVE_KEY)).toBe(140);
  });

  it('changes nothing when the write is refused', async () => {
    await saveCartridge(ROLLBACK_KEY, cart(90));
    await saveCartridge(AUTOSAVE_KEY, cart(140));
    idb.refuse = true;
    expect(await swapRollback(cart(141))).toBeNull();
    idb.refuse = false;
    expect(await bpmAt(AUTOSAVE_KEY)).toBe(140);
    expect(await bpmAt(ROLLBACK_KEY)).toBe(90);
  });

  it('re-validates what it reads: a tampered slot comes back clamped, never raw', async () => {
    idb.data.set(ROLLBACK_KEY, JSON.stringify({ format: 1, tempo: { bpm: 1e9, swing: 50 } }));
    const back = await swapRollback(null);
    expect(back?.tempo.bpm).toBe(BPM_MAX); // clamped to the slider's top (330 since Session 7), never 9999
  });
});
