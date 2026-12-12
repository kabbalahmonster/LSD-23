/**
 * Which sound chips the Combo Crawler plays (24): pure, so it's tested without starting a crawl (run.ts does on import).
 * Combinations are every Style × every chip here, so a chip added to the sound registry (src/chips/sound) is crawled
 * from then on with no change in the crawler: 23 × 7 today, 23 × 14 = 322 once the second row (28) is all built.
 */
import { chipIdFromKey, SOUND_CHIP_KEYS } from '../../src/core/types';

/** Registered sound chips, in id order (both rows of the Bay). */
export function crawlChips(registry: Partial<Record<number, unknown>>): number[] {
  return Object.keys(registry)
    .map(Number)
    .filter((id) => Number.isInteger(id) && !!registry[id])
    .sort((a, b) => a - b);
}

/**
 * `--chips` (keys or ids, either row: `cantor`, `8`, `sparrow`) against what's registered. A chip that's catalogued
 * but not built, or a word that isn't a chip, is reported on stderr and skipped, so a typo never crawls nothing quietly.
 */
export function pickChips(args: readonly string[], registered: readonly number[], warn: (msg: string) => void = (m) => console.error(m)): number[] {
  const out: number[] = [];
  for (const a of args) {
    const id = chipIdFromKey('sound', a);
    if (id < 0) warn(`--chips: no sound chip "${a}"`);
    else if (!registered.includes(id)) warn(`--chips: ${SOUND_CHIP_KEYS[id]} isn't built yet`);
    else if (!out.includes(id)) out.push(id);
  }
  return out.sort((a, b) => a - b);
}
