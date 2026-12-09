/**
 * The silicon seed (design/20 §Storage, 21): per device, set once, kept in localStorage and never in a Cartridge.
 * Main thread only. The worklet gets the number through createAudioEngine's `silicon` option.
 */
export const SILICON_KEY = 'lsd23.marrow.silicon';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * This installation's seed: the stored one, or a new one stored now. If storage is unavailable, a random seed for this
 * session (a private window gets a different chip each time, which is what it asked for). A stored value that isn't a
 * whole 32-bit number is replaced.
 */
export function loadSiliconSeed(store: Store | null = globalThis.localStorage ?? null, random: () => number = Math.random): number {
  const fresh = (Math.floor(random() * 0xffffffff) + 1) >>> 0;
  try {
    if (!store) return fresh;
    const raw = store.getItem(SILICON_KEY);
    const n = raw === null ? NaN : Number(raw);
    if (Number.isInteger(n) && n > 0 && n <= 0xffffffff) return n;
    store.setItem(SILICON_KEY, String(fresh));
  } catch {
    // Blocked storage: this session's chip is still a chip.
  }
  return fresh;
}
