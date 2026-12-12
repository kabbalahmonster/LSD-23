/**
 * Audio render tests (24): "Golden renders: changes to a chip's output are flagged, so that they're
 * deliberate." src/audio/render.test.ts holds Halcyon's; this holds one for every sound chip, on the
 * same 4-second kit loop through the real socket host, bus and limiter.
 *
 * A changed hash means the chip's sound changed. If that was meant, rerun with UPDATE_GOLDEN=1 and say
 * so in the build log; if not, it's a regression. Hashes are per machine (float maths), like the rest of
 * the determinism tests.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfflineRenderer, hashRender, scan } from '../../src/audio/offline';
import { newLoopState, scheduleLoop } from '../../src/audio/kit-loop';
import { installersFor } from '../../tools/crawler/harness';
import { isSoundChipBuilt } from '../../src/chips/sound';
import { LIMITER_CEILING } from '../../src/safety/limiter';
import { SoundChipId, SOUND_CHIP_KEYS } from '../../src/core/types';
import '../../src/app/chips';

const SR = 48000;
const FILE = join(dirname(fileURLToPath(import.meta.url)), 'golden-chips.json');

describe('golden renders, every sound chip (24 §Audio render tests)', () => {
  const golden: Record<string, string> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
  let dirty = false;
  // Every built chip, both rows (28): a second-row chip gets its golden render the first time it's registered.
  const built = Object.values(SoundChipId).filter(isSoundChipBuilt);
  for (const chip of built) {
    const key = `${SOUND_CHIP_KEYS[chip]}-kit-loop-4s`;
    it(`${SOUND_CHIP_KEYS[chip]}: output matches its golden render`, () => {
      const run = () => {
        const r = new OfflineRenderer({ installers: installersFor(chip), host: { chipId: chip } });
        scheduleLoop(r.writer, newLoopState(0), SR, r.at(4));
        return r.render(4);
      };
      const { left, right } = run();
      const sc = scan(left, right);
      expect(sc.nonFinite).toBe(0);
      expect(sc.peak).toBeGreaterThan(0.01); // it sounds
      expect(sc.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
      const h = hashRender(left, right);
      const again = run();
      expect(hashRender(again.left, again.right), 'two renders in a row agree').toBe(h);
      if (!golden[key] || process.env.UPDATE_GOLDEN === '1') {
        golden[key] = h;
        dirty = true;
        writeFileSync(FILE, JSON.stringify(golden, null, 2) + '\n');
      }
      expect(h, `${SOUND_CHIP_KEYS[chip]} output changed: if deliberate, rerun with UPDATE_GOLDEN=1`).toBe(golden[key]);
    }, 60_000);
  }
  it('every chip’s render is its own (no chip silently fell back to Halcyon)', () => {
    const hashes = built.map((c) => golden[`${SOUND_CHIP_KEYS[c]}-kit-loop-4s`]);
    expect(new Set(hashes).size).toBe(hashes.length);
    void dirty;
  });
});
