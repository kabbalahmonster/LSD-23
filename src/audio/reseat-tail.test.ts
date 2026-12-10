/**
 * A chip seated again during its own tail (15 §Hot-swap), over the real path: a Dice chip roll puts a new chip in socket B, and
 * Undo brings it back inside the 0.6 s the old chip is still ringing out.
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder } from '../../tools/crawler/harness';
import { Intent, Op } from '../core/protocol';
import { Role, SoundChipId, Tier, VideoChipId } from '../core/types';
import { DiceScope } from '../governor/dice';
import type { SoundChip } from './socket';

const H = SoundChipId.Halcyon;
const S = SoundChipId.Sparrow;
type Seen = SoundChip & { has(id: number): boolean; mem: Uint8Array };

describe('Undo inside a chip’s tail', () => {
  it('the seated chip renders once per quantum, reads live memory, and keeps its voices when the tail would have ended', () => {
    const h = new Harness({ slot: 5, pinChip: false, log: false });
    h.gov.restoreChips([{ id: H, pinned: false }, { id: S, pinned: false }], { id: VideoChipId.Nebula, pinned: false }, 16, 0);
    const host = h.renderer.host;
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    b.intent(1, Intent.roll, [DiceScope.Chip]);
    let chip: Seen | null = null;
    let rendered = 0;
    let undoneAt = -1;
    let backAt = -1;
    let frames0 = 0;
    let rendered0 = 0;
    let doubled = -1;
    let readsLive = false;
    let voice = false;
    const VOICE = 7777;
    const hooks = [];
    for (let k = 0; k < 16 * 40; k++) {
      hooks.push({
        beat: k / 16,
        fn: (x: Harness) => {
          if (!chip && host.chipB) {
            chip = host.chipB as Seen;
            const r = chip.render.bind(chip);
            chip.render = (out, start, end, f) => {
              rendered += end - start;
              r(out, start, end, f);
            };
          }
          if (undoneAt < 0 && chip && host.chipB !== chip) {
            x.core.intent(Intent.roll, -1, [DiceScope.Undo]);
            undoneAt = host.frame;
          }
          if (undoneAt >= 0 && backAt < 0 && host.chipB === chip) {
            backAt = host.frame;
            frames0 = host.frame;
            rendered0 = rendered;
            host.applyNow(Op.claim, VOICE, Tier.Medium, 0.5, Role.Pad, 0, 0, 0, 1);
            readsLive = chip!.mem === host.mem;
          }
          if (backAt >= 0 && doubled < 0 && host.frame - backAt > 0.2 * x.sr) doubled = (rendered - rendered0) / (host.frame - frames0);
          if (backAt >= 0 && host.frame - backAt > 0.8 * x.sr && host.frame - backAt < 1 * x.sr) voice = chip!.has(VOICE);
        },
      });
    }
    h.run(b.build(), 12, 0, hooks);
    expect(backAt).toBeGreaterThan(0);
    expect(backAt - undoneAt).toBeLessThan(0.6 * h.sr);
    expect(readsLive).toBe(true);
    expect(doubled).toBeCloseTo(1, 1);
    expect(voice).toBe(true);
  }, 60_000);
});
