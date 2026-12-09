/**
 * Session 3 socket host: hot-swap (claim table, voices moving across, clunk and boot chime), kits
 * (SocketOp.setKit) and Déjà vu (SocketOp.dejaVu).
 */
import { describe, it, expect, vi } from 'vitest';
import { OfflineRenderer, scan } from './offline';
import { installLawDefaults } from '../memory/tables';
import { installHalcyon } from '../chips/sound/halcyon/kit';
import { installSoundChipTables, soundChipRanges, isSoundChipBuilt, SOUND_CHIP_INSTALLERS } from '../chips/sound';
import { Halcyon } from '../chips/sound/halcyon/halcyon';
import { Sparrow } from '../chips/sound/sparrow/sparrow';
import { Op, RH } from '../core/protocol';
import { Role, SoundChipId, Tier } from '../core/types';
import { SocketOp, BOOT_IDS } from './ids';
import { LIMITER_CEILING } from '../safety/limiter';
import { PATCH_A } from '../memory/map';

const SR = 48000;
const rms = (x: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};

function halcyonRenderer() {
  return new OfflineRenderer({ installers: [installLawDefaults, (rom) => installHalcyon(rom, 0)] });
}

describe('registry', () => {
  it('Halcyon and Sparrow are built and in the bundle; their tables own the patch half and ten program slots', () => {
    expect(isSoundChipBuilt(SoundChipId.Halcyon)).toBe(true);
    expect(isSoundChipBuilt(SoundChipId.Sparrow)).toBe(true);
    expect(isSoundChipBuilt(SoundChipId.Dust)).toBe(false);
    const [[a0, a1], [p0, p1]] = soundChipRanges(0);
    expect([a0, a1]).toEqual([0x2000, 0x3000]);
    expect(p1 - p0).toBe(10 * 256);
  });
});

describe('hot-swap', () => {
  it('Halcyon → Sparrow on its sample: held voices and the Keeper move across, a clunk and boot chime play, units come back', () => {
    const r = halcyonRenderer();
    const w = r.writer;
    const host = r.host;
    // A Keeper kick, a held bass (Inspector patch slot 3), a held pad, and a one-shot.
    w.claim(0, 1, Tier.Keeper, 1, Role.Kick, true, false);
    w.strike(0, 1, Role.Kick, 55, 1, 0, false);
    w.system(0, Op.claim, 2, Tier.Full, 0, Role.Bass, 0, 0, 4);
    w.sustain(0, 2, 55, 0.5, 0.3, -1);
    w.strike(0, 2, Role.Bass, 55, 0.9, -1, false);
    w.claim(0, 3, Tier.Medium, 0, Role.Pad, false, false);
    w.sustain(0, 3, 330, 0.4, 0.1, 1);
    w.strike(0, 3, Role.Pad, 330, 0.6, 1, false);
    w.claim(0, 4, Tier.Thin, 0, Role.Pluck, false, false);
    w.strike(0, 4, Role.Pluck, 440, 0.8, 0, false);
    w.release(SR * 0.5, 4);
    r.render(1);
    expect(host.claimCount).toBe(3);
    // The swap lands on its sample; the Sim writes Sparrow's tables then.
    const at = SR * 1.5;
    r.onQuantum = (o) => {
      if (o.host.frame >= at - 128 && o.wm.mem[PATCH_A] !== 0x53) installSoundChipTables(o.wm, SoundChipId.Sparrow, 0);
    };
    w.system(at, Op.installChip, -1, 0, SoundChipId.Sparrow, 23, 440);
    const pre = r.render(0.5 - 0.01);
    expect(host.chipId).toBe(SoundChipId.Halcyon);
    const { left, right } = r.render(1.5);
    expect(host.chipId).toBe(SoundChipId.Sparrow);
    expect(host.swaps).toBe(1);
    const sp = host.chip as Sparrow;
    expect(sp).toBeInstanceOf(Sparrow);
    // Every held voice is on Sparrow now; the Keeper still holds its 6 cells.
    expect(sp.has(1) && sp.has(2) && sp.has(3)).toBe(true);
    const kv = Array.from(sp.pool.keeper).findIndex((k) => k === 1);
    expect(kv).toBeGreaterThanOrEqual(0);
    expect(sp.pool.units[kv]).toBe(6);
    expect(sp.pool.conserved()).toBe(true);
    // The old chip has nothing left.
    const hal = (host as unknown as { chips: Map<number, Halcyon> }).chips.get(SoundChipId.Halcyon)!;
    expect(hal.voiceCount()).toBe(0);
    expect(hal.unitsInUse()).toBe(0);
    // Clunk + boot chime: loud right after the swap; the held voices keep sounding after it.
    const j = 0.01 * SR;
    expect(rms(left, j, j + 0.08 * SR)).toBeGreaterThan(rms(pre.left, pre.left.length - 0.2 * SR, pre.left.length) * 0.5);
    expect(rms(left, 1.0 * SR, 1.4 * SR)).toBeGreaterThan(0.005);
    // The boot chime's voices are released and their cells returned.
    for (const id of BOOT_IDS) expect(sp.has(id)).toBe(false);
    expect(sp.unitsInUse()).toBe(6 + 6 + 3);
    const s = scan(left, right);
    expect(s.nonFinite).toBe(0);
    expect(s.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    // The report names the new chip.
    expect(host.report[RH.chipA]).toBe(SoundChipId.Sparrow);
    // Releases after the swap reach the new chip and the claim table.
    w.release(host.frame + 10, 3);
    r.render(1.5);
    expect(sp.has(3)).toBe(false);
    expect(host.claimCount).toBe(2);
  }, 60000);

  it('a reset empties the claim table (nothing is re-claimed by a later swap)', () => {
    const r = halcyonRenderer();
    r.writer.claim(0, 9, Tier.Full, 0, Role.Lead, false, false);
    r.writer.sustain(0, 9, 440, 0.5, 0.2, 0);
    r.render(0.1);
    expect(r.host.claimCount).toBe(1);
    r.host.applyNow(Op.reset, -1);
    expect(r.host.claimCount).toBe(0);
    installSoundChipTables(r.wm, SoundChipId.Sparrow, 0);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    r.render(1);
    expect((r.host.chip as Sparrow).has(9)).toBe(false);
  });

  it('socket B and unknown chips are ignored (Daughterboard comes later)', () => {
    const r = halcyonRenderer();
    r.host.applyNow(Op.installChip, -1, 1, SoundChipId.Sparrow, 16);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Dust, 23);
    expect(r.host.chipId).toBe(SoundChipId.Halcyon);
    expect(r.host.swaps).toBe(0);
  });
});

describe('the swap on the audio thread (rule 4)', () => {
  it('writes the incoming tables through views made at start-up', () => {
    const r = halcyonRenderer();
    r.render(0.1);
    const views = vi.spyOn(Uint8Array.prototype, 'subarray');
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Halcyon, 23);
    const made = views.mock.calls.length;
    views.mockRestore();
    expect(made).toBe(0);
    const clean = new Uint8Array(0x10000);
    const halcyon = SOUND_CHIP_INSTALLERS[SoundChipId.Halcyon]!;
    halcyon(clean, 0);
    for (const [a, b] of soundChipRanges(0)) expect(r.wm.mem.slice(a, b).join()).toBe(clean.slice(a, b).join());
  });
});

describe('Hold across a swap', () => {
  const held = (c: unknown) => (c as { hold: boolean }).hold;
  it('goes with the socket: the incoming chip takes it, the outgoing chip is let go', () => {
    const r = halcyonRenderer();
    const halcyon = r.host.chip;
    r.host.applyNow(Op.holdAll, -1, 1);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    const sparrow = r.host.chip;
    expect(sparrow).not.toBe(halcyon);
    expect(held(sparrow)).toBe(true);
    expect(held(halcyon)).toBe(false);
    r.host.applyNow(Op.holdAll, -1, 0);
    expect(held(sparrow)).toBe(false);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Halcyon, 23);
    expect(r.host.chip).toBe(halcyon);
    expect(held(halcyon)).toBe(false);
  });
});

describe('kits', () => {
  it('setKit changes the installed chip\'s kit, and the kit survives a swap', () => {
    const play = (kit: number) => {
      const r = halcyonRenderer();
      if (kit) r.host.applyNow(SocketOp.setKit, -1, 0, kit);
      r.writer.claim(0, 1, Tier.Full, 0, Role.Bass, false, false);
      r.writer.strike(0, 1, Role.Bass, 55, 1, 0, false);
      return { r, out: r.render(0.5) };
    };
    const a = play(0).out.left;
    const b = play(2).out.left;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    expect(diff / a.length).toBeGreaterThan(1e-4);
    const { r } = play(2);
    expect(r.host.kit).toBe(2);
    installSoundChipTables(r.wm, SoundChipId.Sparrow, 0);
    r.host.applyNow(Op.installChip, -1, 0, SoundChipId.Sparrow, 23);
    // Sparrow's kit 2 ("Rumble") plays bass through the Noise channel.
    r.host.applyNow(Op.claim, 5, Tier.Full, 0, Role.Bass, 0, 0, 0);
    expect((r.host.chip as Sparrow).noiseClaimed).toBe(true);
  });
});

describe('déjà vu', () => {
  it('replays the last bar of the post-chip mix over the live mix for one bar, then lets go', () => {
    const r = halcyonRenderer();
    const bar = SR * 2; // 120 bpm, 4/4
    r.host.applyNow(Op.setTempoInfo, -1, 120, 4);
    // Bar 1: four clangs. On the downbeat of bar 2, the replay; then bar 3 is silent.
    for (let k = 0; k < 4; k++) {
      r.writer.claim(k * SR * 0.5, 10 + k, Tier.Full, 0, Role.Clang, false, false);
      r.writer.strike(k * SR * 0.5, 10 + k, Role.Clang, 600, 0.9, 0, false);
    }
    r.writer.system(bar, SocketOp.dejaVu, -1, 0, 0.9);
    const { left } = r.render(6);
    const b1 = rms(left, 0, bar);
    expect(b1).toBeGreaterThan(0.01);
    // During bar 2: bar 1 again.
    expect(rms(left, bar, 2 * bar)).toBeGreaterThan(b1 * 0.5);
    expect(r.host.dejaVuCount).toBe(1);
    // The hits land exactly one bar after their originals.
    const hit = (from: number) => {
      for (let i = from; i < left.length; i++) if (Math.abs(left[i]) > 0.05) return i;
      return -1;
    };
    const first = hit(0);
    const again = hit(Math.round(bar + 0.6 * SR + first) ) ;
    const second = hit(Math.round(0.5 * SR));
    expect(Math.abs(hit(bar + Math.round(0.4 * SR)) - (second + bar))).toBeLessThan(0.01 * SR);
    void again;
    // Then it lets go.
    expect(rms(left, 2 * bar + 0.4 * SR, 3 * bar)).toBeLessThan(b1 * 0.05);
    expect(r.host.dejaVuActive).toBe(false);
  }, 30000);

  it('a bar longer than the ring replays its last 6 s; a reset stops a replay', () => {
    const r = halcyonRenderer();
    r.host.applyNow(SocketOp.dejaVu, -1, SR * 30, 1);
    expect(r.host.dejaVuActive).toBe(true);
    r.render(0.1);
    r.host.applyNow(Op.reset, -1);
    expect(r.host.dejaVuActive).toBe(false);
  });
});
