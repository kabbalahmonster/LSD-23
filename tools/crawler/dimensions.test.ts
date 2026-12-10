/**
 * Dimension defaults, live (14 "Dimension catalogue"): each of the 23 loaded through the real Governor, unpinned, so its
 * chips really are installed through the ring and the host, then played for 8 bars. The table is written out from 14,
 * not read from the data under test. Every video chip is built (Session 5); one that ever goes missing falls back to Nebula.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, type RunHook } from './harness';
import { SoundChipId as S, VideoChipId as V } from '../../src/core/types';
import { hasVideoChip } from '../../src/chips/video/registry';
import type { SoundChip } from '../../src/audio/socket';
import { CEILING } from './harness';

const H = S.Halcyon;
const P = S.Sparrow;
const M = S.Mnemosyne;
const R = S.Marrow;
const CATALOGUE: ReadonlyArray<[slot: number, name: string, sound: readonly number[], video: number]> = [
  [1, 'Coin Slot', [P], V.Silt],
  [2, 'Arcade Cathedral', [H, P], V.Prism],
  [3, 'Row Zero', [M], V.Copper],
  [4, 'Neon Tomorrow', [R], V.Horizon],
  [5, 'Nursery', [H], V.Nebula],
  [6, 'Accretion', [H], V.Cathode],
  [7, 'Squelch Orbit', [R], V.Cathode],
  [8, 'Event Horizon', [H], V.Nebula],
  [9, 'Chrome Signal', [S.Psalm], V.Cathode],
  [10, 'Bounce Cellar', [M], V.Prism],
  [11, 'Skip Protocol', [S.Psalm], V.Nebula],
  [12, 'Deep Pressure', [R], V.Nebula],
  [13, 'Slow Collapse', [M], V.Horizon],
  [14, 'Battle Circle', [M], V.Glyph],
  [15, 'Dust Crate', [M], V.Silt],
  [16, 'Cartridge Burn', [S.TinWhisker], V.Copper],
  [17, 'No Permission', [S.TinWhisker], V.Silt],
  [18, 'Iron Gallop', [H], V.Prism],
  [19, 'Bad Sector', [S.Dust], V.Glyph],
  [20, 'Echo Chamber', [R], V.Nebula],
  [21, 'Endless Road', [R], V.Horizon],
  [22, 'Slow Phase', [H], V.Cathode],
  [23, 'Deep Field', [S.Dust], V.Nebula],
];

const BARS = 8;
const load = (slot: number) => new Harness({ slot, chip: S.Halcyon, pinChip: false, log: false });

describe('the 23 Dimensions, loaded and played through the real Governor', () => {
  for (const [slot, name, sound, video] of CATALOGUE) {
    it(`${String(slot).padStart(2, '0')} ${name}`, () => {
      const h = load(slot);
      const want = hasVideoChip(video) ? video : V.Nebula;
      const seat = h.gov.soundChips;
      expect(seat.soundA).toBe(sound[0]);
      expect(seat.soundB).toBe(sound[1] ?? -1);
      expect(seat.video).toBe(want);
      const r = h.run(standardScript(BARS), BARS);
      expect(r.exceptions).toEqual([]);
      expect(r.conservationFailures).toBe(0);
      expect(r.nonFinite).toBe(0);
      expect(r.peak).toBeLessThanOrEqual(CEILING + 1e-6);
      expect(r.lufs).toBeGreaterThan(-50);
      // What's really in the sockets once it has played, not only what the Governor asked for.
      const host = h.renderer.host;
      expect((host.chip as SoundChip).desc.id).toBe(sound[0]);
      if (sound[1] === undefined) expect(host.chipB).toBeFalsy();
      else expect((host.chipB as SoundChip).desc.id).toBe(sound[1]);
    }, 300000);
  }

  it('02 Arcade Cathedral really plays both chips: each holds voices, and the two share exactly 23', () => {
    const h = load(2);
    const most = [0, 0];
    const hooks: RunHook[] = [];
    for (let beat = 1; beat < BARS * 4; beat++) {
      hooks.push({
        beat,
        fn: (x) => {
          const a = x.renderer.host.chip as unknown as { voiceCount(): number };
          const b = x.renderer.host.chipB as unknown as { voiceCount(): number };
          most[0] = Math.max(most[0], a.voiceCount());
          most[1] = Math.max(most[1], b.voiceCount());
        },
      });
    }
    const r = h.run(standardScript(BARS), BARS, 0, hooks);
    expect(r.conservationFailures).toBe(0);
    expect(most[0]).toBeGreaterThan(0);
    expect(most[1]).toBeGreaterThan(0);
    const host = h.renderer.host;
    const pool = (c: unknown) => (c as { pool: { n: number } }).pool.n;
    expect(pool(host.chip) + pool(host.chipB)).toBe(23);
  }, 300000);
});
