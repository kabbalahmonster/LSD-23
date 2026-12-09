/**
 * Hot-swap tails and table ownership, and kits over the real Governor → host path:
 * the outgoing chip plays out on a private snapshot, the incoming chip's tables reach live Working Memory on
 * the swap's own sample, and neither chip reads the other's.
 */
import { describe, it, expect } from 'vitest';
import { OfflineRenderer } from './offline';
import { installLawDefaults } from '../memory/tables';
import { installHalcyon } from '../chips/sound/halcyon/kit';
import { installSparrow } from '../chips/sound/sparrow/kit';
import { Intent, Op } from '../core/protocol';
import { Role, SoundChipId, Tier } from '../core/types';
import { PATCH_A } from '../memory/map';
import { Harness, ScriptBuilder } from '../../tools/crawler/harness';
import { soundChipRanges } from '../chips/sound';

const SR = 48000;
const rom = (id: number) => {
  const b = new Uint8Array(0x10000);
  (id === SoundChipId.Sparrow ? installSparrow : installHalcyon)(b, 0);
  return b;
};
const same = (mem: Uint8Array, img: Uint8Array) => soundChipRanges(0).every(([a, b]) => mem.subarray(a, b).every((v, i) => v === img[a + i]));

function renderer() {
  return new OfflineRenderer({ sampleRate: SR, seed: 23, installers: [installLawDefaults, (r) => installHalcyon(r, 0)] });
}
/** A pad held, then released just before the swap: only the old chip's release can sound after it. */
function padThenSwap(r: OfflineRenderer, at: number) {
  const w = r.writer;
  w.claim(0, 3, Tier.Full, 0, Role.Pad, false, false);
  w.sustain(0, 3, 330, 0.6, 0.1, 0);
  w.strike(0, 3, Role.Pad, 330, 0.8, 0, false);
  w.release(at - 1, 3);
  w.system(at, Op.installChip, -1, 0, SoundChipId.Sparrow, 23, 440);
}
/** Pad-bus peak per quantum over `s` seconds of rendering. */
function padPeaks(r: OfflineRenderer, s: number): number[] {
  const out: number[] = [];
  const L = new Float32Array(128);
  const R = new Float32Array(128);
  for (let q = 0; q < (s * SR) / 128; q++) {
    r.writer.feed(r.host.frame + 128 * 2);
    r.host.processQuantum(L, R, 128);
    const b = r.host.bus.roleBufs[Role.Pad * 2];
    let p = 0;
    for (let i = 0; i < 128; i++) p = Math.max(p, Math.abs(b[i]));
    out.push(p);
  }
  return out;
}

describe('hot-swap tails', () => {
  const at = SR;
  it('the old chip finishes its release after the downbeat, then goes silent and gets Working Memory back', () => {
    const r = renderer();
    padThenSwap(r, at);
    const old = r.host.chip as unknown as { mem: Uint8Array; voiceCount(): number };
    const peaks = padPeaks(r, 1 + 1);
    expect(r.host.swaps).toBe(1);
    const q0 = Math.ceil(at / 128) + 1;
    const after = peaks.slice(q0);
    const lastSound = after.reduce((l, p, i) => (p > 1e-4 ? i : l), -1);
    expect(lastSound * (128 / SR)).toBeGreaterThan(0.05); // it rings on past the swap…
    expect(lastSound * (128 / SR)).toBeLessThanOrEqual(0.6); // …within the bound
    expect(old.mem).toBe(r.wm.mem);
    expect(old.voiceCount()).toBe(0);
  });

  it('during the tail each chip reads its own tables; the new ones land in live memory on the swap', () => {
    const r = renderer();
    padThenSwap(r, at);
    const old = r.host.chip as unknown as { mem: Uint8Array; tm: { mem: Uint8Array } };
    expect(same(r.wm.mem, rom(SoundChipId.Halcyon))).toBe(true);
    padPeaks(r, 1 - 0.01);
    expect(r.host.swaps).toBe(0);
    expect(old.mem).toBe(r.wm.mem); // not touched before the swap
    expect(same(r.wm.mem, rom(SoundChipId.Halcyon))).toBe(true);
    padPeaks(r, 0.05);
    expect(r.host.swaps).toBe(1);
    expect(same(r.wm.mem, rom(SoundChipId.Sparrow))).toBe(true);
    const neu = r.host.chip as unknown as { mem: Uint8Array };
    expect(neu.mem).toBe(r.wm.mem);
    expect(old.mem).not.toBe(r.wm.mem);
    expect(old.tm.mem).toBe(old.mem);
    expect(same(old.mem, rom(SoundChipId.Halcyon))).toBe(true);
    expect(old.mem[PATCH_A]).toBe(rom(SoundChipId.Halcyon)[PATCH_A]);
  });

  it('a reset, or a second swap, ends the tail at once and swapping back works', () => {
    const r = renderer();
    padThenSwap(r, at);
    const old = r.host.chip as unknown as { mem: Uint8Array };
    padPeaks(r, 1.05);
    r.host.applyNow(Op.reset, -1);
    expect(old.mem).toBe(r.wm.mem);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Halcyon, 23);
    expect(r.host.chip).toBe(old);
    expect(same(r.wm.mem, rom(SoundChipId.Halcyon))).toBe(true);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Halcyon, 23);
    expect(r.host.chip).toBe(old);
    expect(old.mem).toBe(r.wm.mem);
  });
});

describe('kits reach the chip: the real Governor → ring → host path', () => {
  const run = (chip: number, kit: number) => {
    const b = new ScriptBuilder();
    b.tap(0, 0.1, 0.05);
    b.pulsar(0.25, 0, 0);
    if (kit) b.intent(0.5, Intent.setKit, [kit]);
    const h = new Harness({ slot: 6, chip, log: false });
    const r = h.run(b.build(), 3, 0);
    return { host: h.renderer.host, left: r.left };
  };
  for (const [name, chip] of [['Halcyon', SoundChipId.Halcyon], ['Sparrow', SoundChipId.Sparrow]] as const) {
    it(`${name}: a kit change arrives and alters the rendered audio`, () => {
      const a = run(chip, 0);
      const b = run(chip, 2);
      expect(a.host.kit).toBe(0);
      expect(b.host.kit).toBe(2);
      let diff = 0;
      for (let i = 0; i < a.left.length; i++) diff += Math.abs(a.left[i] - b.left[i]);
      expect(diff / a.left.length).toBeGreaterThan(1e-3);
    }, 60_000);
  }
});

describe('Slow Epoch bus filter', () => {
  it('Op.busTone darkens the mix and open is the identity', () => {
    const r = renderer();
    const w = r.writer;
    w.claim(0, 1, Tier.Full, 0, Role.Hat, false, false);
    const noise = () => {
      const b = r.host.bus;
      b.begin(128);
      for (let i = 0; i < 128; i++) b.roleBufs[Role.Bell * 2][i] = b.roleBufs[Role.Bell * 2 + 1][i] = i % 2 ? 0.3 : -0.3; // Nyquist
      b.process(128, 0, null, 0);
      return Math.max(...b.mixL.subarray(0, 128).map(Math.abs));
    };
    const open = noise();
    r.host.applyNow(Op.busTone, -1, 2500, 0.01);
    for (let i = 0; i < 40; i++) noise();
    expect(noise()).toBeLessThan(open * 0.3);
    r.host.applyNow(Op.busTone, -1, 20000, 0.01);
    for (let i = 0; i < 40; i++) noise();
    expect(noise()).toBeGreaterThan(open * 0.8);
  });
});
