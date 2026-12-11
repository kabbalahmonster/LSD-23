/**
 * The Bang over the real Governor → ring → host path, on every sound chip (owner, 2026-12-10: "I want
 * collision and explosion with both visual and audio results"). The Bang must be the loudest moment of
 * the run: louder after the limiter than a normal downbeat kick, and full-spectrum (top end present).
 */
import { describe, it, expect } from 'vitest';
import { Harness, ScriptBuilder } from '../../tools/crawler/harness';
import { Evt } from '../core/protocol';
import { SoundChipId } from '../core/types';
import { SOUND_CHIPS } from '../chips/sound';
import { loudnessLufs } from './offline';

const NAMES = Object.fromEntries(Object.entries(SoundChipId).filter(([, v]) => typeof v === 'number').map(([k, v]) => [v, k]));

function script() {
  const s = new ScriptBuilder();
  s.tap(0, 0.1, 0.1);
  s.pulsar(0.5, 0, 0);
  s.mass(1, 0.25, 0.15, 0.05);
  s.mass(2, -0.2, -0.2, 0.04);
  s.mass(3, -0.15, 0.25, 0.06);
  s.sparks(3.5, 0.3, -0.3, -0.5, 0.4, 3);
  s.crunch(12, 14.5); // Bang on the downbeat of beat 16
  return s.build();
}

/** Energy above ~4 kHz (one-pole high-pass difference), as a share of the total, over a window. */
function topShare(x: Float32Array, a: number, b: number): number {
  let lo = 0, top = 0, all = 0;
  for (let i = a; i < b; i++) {
    lo += 0.4 * (x[i] - lo);
    const h = x[i] - lo;
    top += h * h;
    all += x[i] * x[i];
  }
  return all > 0 ? top / all : 0;
}

describe.each(Object.keys(SOUND_CHIPS).map(Number))('the Bang on sound chip %i', (chip) => {
  it(`${NAMES[chip]}: loud and full-spectrum after the limiter, louder than a downbeat`, () => {
    const h = new Harness({ slot: 5, chip, keepAudio: true, log: false });
    const r = h.run(script(), 6, 1);
    const sr = h.sr;
    const bang = (r.eventTimes.get(Evt.bang) ?? [])[0];
    expect(bang).toBeGreaterThan(0);
    const spb = r.core.transport.samplesPerBar;
    const w = Math.round(0.25 * sr);
    const b0 = Math.round(bang);
    const bangLufs = loudnessLufs(r.left, r.right, sr, b0, b0 + w);
    // Reference: the two downbeats before the Crunch.
    const refs = [b0 - 2 * spb, b0 - 3 * spb].map((t) => loudnessLufs(r.left, r.right, sr, Math.round(t), Math.round(t) + w));
    const ref = Math.max(...refs);
    let peak = 0;
    for (let i = b0; i < b0 + w; i++) peak = Math.max(peak, Math.abs(r.left[i]), Math.abs(r.right[i]));
    const top = topShare(r.left, b0, b0 + w);
    const w2 = Math.round(0.5 * sr);
    const bang500 = loudnessLufs(r.left, r.right, sr, b0, b0 + w2);
    const ref500 = Math.max(...[b0 - 2 * spb, b0 - 3 * spb].map((t) => loudnessLufs(r.left, r.right, sr, Math.round(t), Math.round(t) + w2)));
    // The beat before (the end of the Crunch, ducked under the buzz): the Bang lands into space.
    const pre = loudnessLufs(r.left, r.right, sr, Math.round(b0 - spb / 4), Math.round(b0 - spb / 4) + w);
    console.log(`[bang] ${NAMES[chip]}: 250 ms ${bangLufs.toFixed(1)} LUFS vs downbeat ${ref.toFixed(1)}; 500 ms ${bang500.toFixed(1)} vs ${ref500.toFixed(1)}; beat before ${pre.toFixed(1)}; peak ${peak.toFixed(2)}; top ${(top * 100).toFixed(1)} %`);
    expect(r.nonFinite).toBe(0);
    // Clearly bigger than a normal downbeat after the limiter, on every chip (2026-12-11: 250 ms +2.0 to +14.7 LU,
    // 500 ms +1.6 to +10.8; Dust +2.1 / +2.1 since its level-follower lets go for the Bang, socket `bang`).
    expect(bang500).toBeGreaterThan(ref500 + 1);
    expect(bangLufs).toBeGreaterThan(ref + 1.5);
    expect(bangLufs).toBeGreaterThan(pre + 4); // and a jump out of the Crunch
    expect(peak).toBeGreaterThan(0.5);
    expect(top).toBeGreaterThan(0.02); // full-spectrum: real top end
  }, 60_000);
});
