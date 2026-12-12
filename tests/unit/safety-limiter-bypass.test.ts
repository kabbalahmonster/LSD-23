/**
 * Safety test (24 §Safety tests, "Limiter bypass"; rule 10), on every sound chip, not only Halcyon.
 *
 * src/audio/render.test.ts covers Halcyon with fuzzed memory and malicious programs; the per-chip
 * suites check the chip's own output. This file closes the gap for the whole set: each of the seven
 * chips, seated alone through the real socket host (chip → bus → limiter → volume), gets
 *   - total garbage in every byte a chip or the host reads (header incl. the stage byte at Mutiny and a
 *     near-audio-rate tick divider, patches, programs, shared zone, video, DAC pages),
 *   - malicious Tick Programs in every slot (max level, endless loops, POKE storms),
 *   - hostile request fields (NaN, ±Infinity, 1e30) on every op the host accepts,
 *   - a storm of Contact Ticks at absurd strength,
 * and the output must stay finite and at or under the −1 dBFS ceiling, sample by sample, from the first.
 * A Daughterboard run (two chips, both halves garbage) closes the two-socket path.
 */
import { describe, it, expect } from 'vitest';
import { OfflineRenderer, scan } from '../../src/audio/offline';
import { installersFor } from '../../tools/crawler/harness';
import { LIMITER_CEILING } from '../../src/safety/limiter';
import { Op } from '../../src/core/protocol';
import { SocketOp } from '../../src/audio/ids';
import { HDR, PROGRAM_BASE, PROGRAM_SLOTS, PROGRAM_SLOT_BYTES } from '../../src/memory/map';
import { Role, ROLE_COUNT, SoundChipId, SOUND_CHIP_KEYS, Tier } from '../../src/core/types';
import '../../src/app/chips';
import { isSoundChipBuilt } from '../../src/chips/sound';

const SR = 48000;
/** Every built sound chip, both rows (28): a second-row chip joins this test the moment it's registered. */
const CHIPS = Object.values(SoundChipId).filter(isSoundChipBuilt);
const NASTY = [NaN, Infinity, -Infinity, 1e30, -1e30, 0, -1, 1e9];

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Fill every chip- and host-visible byte with garbage, then plant hostile programs. */
function poison(o: OfflineRenderer, r: () => number, stage: number): void {
  const m = o.wm;
  for (let a = 0x0012; a < 0xd700; a++) m.writeDamage(a, Math.floor(r() * 256));
  m.writeDamage(HDR.tickDivider, 255);
  m.writeDamage(HDR.corruptionStage, stage);
  // Malicious programs: LEVEL 255 / PITCH 255 / endless JMP 0 / POKE storms, in every slot.
  const prog = [3, 255, 6, 255, 7, 255, 1, 127, 2, 127, 4, 127, 0xd, 0, 0xb, 255, 9, 0xf8, 0xd, 0];
  for (let slot = 0; slot < PROGRAM_SLOTS; slot++) {
    const b = PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES;
    if (r() < 0.6) for (let i = 0; i < prog.length; i++) m.writeDamage(b + 2 + i, prog[i]);
  }
}

/** Every op, with hostile fields, spread over the first `secs` seconds. */
function hostile(o: OfflineRenderer, r: () => number, secs: number): void {
  const w = o.writer;
  const t = () => Math.floor(r() * secs * SR);
  const n = () => NASTY[Math.floor(r() * NASTY.length)];
  let id = 1;
  for (let k = 0; k < 6; k++) {
    for (let role = 0; role < ROLE_COUNT; role++) {
      const at = Math.round((k * 0.35 + role * 0.02) * SR);
      w.claim(at, id, Tier.Full, 1, role as Role, role === Role.Kick, k % 3 === 2);
      w.sustain(at, id, 55 * (1 + role), 1, 1, r() * 2 - 1, 0);
      w.strike(at, id, role as Role, 30 + r() * 8000, 1, r() * 2 - 1, r() < 0.5, 4, 0);
      id++;
    }
  }
  // Hostile versions of every chip op.
  for (let i = 0; i < 60; i++) {
    const vid = 1 + Math.floor(r() * id);
    w.claim(t(), vid, n() as Tier, n(), n() as Role, r() < 0.5, r() < 0.5, n());
    w.strike(t(), vid, n() as Role, n(), n(), n(), r() < 0.5, n(), n());
    w.sustain(t(), vid, n(), n(), n(), n(), n());
    w.couple(t(), vid, 1 + Math.floor(r() * id), n(), n());
    w.setLevel(t(), Math.floor(r() * 12) - 1, n(), r() < 0.2);
    if (r() < 0.2) w.release(t(), vid);
  }
  // Hostile socket ops (never Op.reset or installChip with a sane id: we want the garbage to stay seated).
  const sys: Array<[number, number]> = [
    [Op.setCrunch, 1], [Op.setVolume, 1], [Op.duck, 3], [Op.holdAll, 1], [Op.wake, 3], [Op.tickBrightness, 1],
    [Op.setTempoInfo, 2], [Op.stress, 1], [Op.busTone, 2], [Op.playDac, 4], [Op.captureVoid, 4],
    [SocketOp.dejaVu, 2], [SocketOp.fakeCrash, 3], [SocketOp.setKit, 2], [SocketOp.chipByte, 2], [SocketOp.crossBus, 4],
  ];
  for (let i = 0; i < 80; i++) {
    const [op, nf] = sys[Math.floor(r() * sys.length)];
    const f = Array.from({ length: nf }, n);
    if (op === Op.holdAll) f[0] = r() < 0.5 ? 1 : 0; // a hold left on would only silence it
    w.system(t(), op, Math.floor(r() * id), ...f);
  }
  w.system(Math.round(0.1 * SR), Op.setVolume, -1, 1e30); // clamped to 1
  w.system(Math.round(0.1 * SR), Op.duck, -1, -1, 60, 0); // a +60 dB "duck"
  w.system(Math.round(0.2 * SR), Op.stress, -1, 1);
  w.system(Math.round(0.3 * SR), Op.setCrunch, -1, 1);
}

function renderChecked(o: OfflineRenderer, secs: number, touches: () => number): { peak: number; nonFinite: number; energy: number } {
  let peak = 0;
  let nonFinite = 0;
  let energy = 0;
  const step = 0.1;
  for (let s = 0; s < secs; s += step) {
    for (let k = 0; k < 4; k++) o.touch(touches() * 1e6 - 5e5, touches() * 20 - 10, Math.floor(touches() * 3));
    o.touch(NaN, Infinity, 0);
    const { left, right } = o.render(step);
    const sc = scan(left, right);
    if (sc.peak > peak) peak = sc.peak;
    nonFinite += sc.nonFinite;
    for (let i = 0; i < left.length; i++) if (Number.isFinite(left[i])) energy += left[i] * left[i];
  }
  return { peak, nonFinite, energy };
}

describe('limiter bypass: every sound chip (24 §Safety tests, rule 10)', () => {
  for (const chip of CHIPS) {
    for (const stage of [4, 5]) {
      it(`${SOUND_CHIP_KEYS[chip]}: total garbage, malicious programs, hostile fields, stage ${stage}: finite and under −1 dBFS`, () => {
        for (const seed of [1, 2]) {
          const o = new OfflineRenderer({ seed, sampleRate: SR, installers: installersFor(chip), host: { chipId: chip } });
          const r = lcg(seed * 7919 + chip * 104729 + stage);
          poison(o, r, stage);
          hostile(o, r, 2.5);
          const res = renderChecked(o, 3, r);
          expect(res.nonFinite, `${SOUND_CHIP_KEYS[chip]} seed ${seed}`).toBe(0);
          expect(res.peak, `${SOUND_CHIP_KEYS[chip]} seed ${seed}`).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
        }
      }, 120_000);
    }
  }

  it('the limiter is really in the path: the same hostile run is loud (it was limited, not silenced)', () => {
    const o = new OfflineRenderer({ seed: 3, sampleRate: SR });
    const r = lcg(31337);
    hostile(o, r, 1.5);
    const res = renderChecked(o, 2, r);
    expect(res.nonFinite).toBe(0);
    expect(res.peak).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    expect(res.peak).toBeGreaterThan(0.3); // something got to the ceiling, and was held there
    expect(o.host.limiter.peak).toBeGreaterThan(0); // the host's limiter saw it
  }, 60_000);

  it('Daughterboard: two chips, both halves garbage, a hostile split: finite and under −1 dBFS', () => {
    for (const [a, b] of [[SoundChipId.Halcyon, SoundChipId.Dust], [SoundChipId.Psalm, SoundChipId.TinWhisker], [SoundChipId.Marrow, SoundChipId.Mnemosyne]]) {
      const o = new OfflineRenderer({ seed: a * 7 + b, sampleRate: SR, installers: installersFor(a), host: { chipId: a } });
      o.writer.system(0, Op.installChip, -1, 1, b, 12);
      const r = lcg(a * 1000 + b);
      o.render(0.05);
      poison(o, r, 4);
      hostile(o, r, 2.5);
      for (let i = 0; i < 10; i++) o.writer.system(Math.floor(r() * 2.5 * SR), SocketOp.setSplit, -1, NASTY[i % NASTY.length]);
      const res = renderChecked(o, 3, r);
      expect(res.nonFinite, `${SOUND_CHIP_KEYS[a]}+${SOUND_CHIP_KEYS[b]}`).toBe(0);
      expect(res.peak, `${SOUND_CHIP_KEYS[a]}+${SOUND_CHIP_KEYS[b]}`).toBeLessThanOrEqual(LIMITER_CEILING + 1e-6);
    }
  }, 120_000);
});
