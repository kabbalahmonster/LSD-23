/**
 * Dust's kits and role recipes, as data (design/16 §Dust, §Role recipes; 23 §Kit recipes).
 * `installDust` writes them into a ROM image: tables, seed waves and patches in the chip's patch half, recipes
 * as Tick Program bytes in the half's program slots. Nothing here runs on the audio thread.
 *
 * Tuning notes (reasoning, not listening; every number is a starting value for checkpoint H15):
 *  - The kick is the chip's one hard job (16: "needs another way to hold the Keeper's beat"). It's a dense burst of
 *    low sine grains that all start on the voice's own phase, so they add up instead of blurring, falling in pitch
 *    tick by tick. It reads a seed wave in the chip's own tables, so it can't go quiet because a memory region is
 *    empty; and while it plays, clouds drop out of its way (header duck). One generator can still do it: tapered
 *    grains one after another, on the same phase, are a falling tone.
 *  - Density control against mush: `overlap` caps how many grains a cloud stacks, `hpHz` keeps clouds out of the low
 *    end, and the chip's level follows how many grains are sounding.
 *  - History grains are never transposed by the note (`histOct` is octaves only): what's in the ring is already in key.
 *  - Memory grains play one span as one cycle of the note, so the machine's insides come out pitched.
 *  - The master trim is make-up gain. Windows, per-grain overlap gain and the level-follower all take level away, and
 *    on a sparse Style the bus's loudness trim is already at its +10 dB limit, so nothing downstream gives it back.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  D_HEADER, D_ROLEMAP, D_SOURCES, D_SOURCE_BYTES, D_TIMBRE, D_TIMBRE_BYTES, D_WINDOWS, D_WINDOW_BYTES, D_WAVES, D_WAVE_BYTES, D_PATCHES, D_PATCH_BYTES,
  DHH, SOURCES_DEFAULT, TIMBRE_DEFAULT, Src, encodeDustPatch, type DustPatch,
} from './layout';

const SMOOTH = 0;
const TAPERED = 1;
const STRUCK = 2;
const HARD = 3;

const P = (o: Partial<DustPatch> & Pick<DustPatch, 'src' | 'lenMs' | 'density'>): DustPatch => ({
  src2: Src.Gravel, srcMix: 0, fallback: 0, lenSpeed: 0.4, winLo: SMOOTH, winHi: TAPERED, winAt: 0.7, densSpeed: 0.3, densHeat: 0.3, overlap: 3,
  scatter: 0, octScatter: 0, panSpread: 0, sync: 1, scan: 0.02, jitter: 0, trim: 0.5, octave: 0, track: 1, fixedHz: 220, sweep: 0, sweepTicks: 0, strikeDecay: 0.6,
  thinClick: 0, crunchClick: 1, burst: 0, burstMs: 4, hpHz: 20, histOct: 0, ...o,
});

/** Default kit, "Silica". Index = Role. */
export const KIT_DEFAULT: DustPatch[] = [
  // Kick: a dense burst of low sine grains on one phase. Keeper's beat: nothing here is left to chance.
  P({ src: Src.Sine, src2: Src.Rasp, lenMs: 24, density: 150, lenSpeed: 0, winLo: TAPERED, winHi: HARD, winAt: 0.9, densSpeed: 0, densHeat: 0, overlap: 3, trim: 0.95, fixedHz: 55, crunchClick: 0.22, burst: 2, burstMs: 3, strikeDecay: 0.7 }),
  // Snare: a rasp blip, then a noisy burst of gravel grains scattered wide.
  P({ src: Src.Rasp, src2: Src.Gravel, fallback: 2, lenMs: 15, density: 230, overlap: 4, scatter: 520, panSpread: 0.25, sync: 0, trim: 0.8, fixedHz: 190, hpHz: 170, burst: 2, burstMs: 2, winLo: TAPERED, winHi: STRUCK, crunchClick: 0.7 }),
  // Hat: one short grain per hit: mostly gravel, sometimes the patch tables, so no two Sparks quite match.
  P({ src: Src.Gravel, src2: Src.Patches, srcMix: 0.3, fallback: 3, lenMs: 9, density: 0, lenSpeed: 0.3, winLo: STRUCK, winHi: STRUCK, overlap: 2, scatter: 420, panSpread: 0.15, sync: 0, trim: 0.6, fixedHz: 5000, track: 0.3, hpHz: 2600, crunchClick: 0.6 }),
  // Tom: a shorter, higher kick.
  P({ src: Src.Sine, src2: Src.Rasp, lenMs: 30, density: 95, lenSpeed: 0, winLo: TAPERED, winHi: HARD, winAt: 0.9, trim: 0.85, fixedHz: 110, crunchClick: 0.3, burst: 1, burstMs: 3, strikeDecay: 0.4 }),
  // Clang: the Law constants, read hard and short: the machine's own numbers, struck.
  P({ src: Src.Laws, src2: Src.Rasp, fallback: 2, lenMs: 13, density: 130, winLo: STRUCK, winHi: HARD, winAt: 0.5, overlap: 3, scatter: 120, panSpread: 0.3, sync: 0.3, trim: 0.5, fixedHz: 600, track: 0.7, hpHz: 380, crunchClick: 0.8 }),
  // Bass: slow, overlapping low grains on one phase.
  P({ src: Src.Sine, src2: Src.Rasp, srcMix: 0.12, lenMs: 72, density: 38, lenSpeed: 0.5, winLo: TAPERED, winHi: TAPERED, overlap: 3, trim: 0.62, fixedHz: 55, strikeDecay: 1.2, crunchClick: 0.55 }),
  // Lead: a cloud at one pitch: glass, narrow scatter, with a share of what's just been played.
  P({ src: Src.Glass, src2: Src.History, srcMix: 0.2, fallback: 1, lenMs: 34, density: 75, overlap: 4, scatter: 9, panSpread: 0.28, sync: 0.8, trim: 0.5, strikeDecay: 3, hpHz: 140, thinClick: 0.75 }),
  // Pad: the shimmer: long smooth grains out of audio history, an octave scattered here and there.
  P({ src: Src.History, src2: Src.Glass, srcMix: 0.25, fallback: 1, lenMs: 96, density: 32, lenSpeed: 0.3, densHeat: 0.5, overlap: 4, scatter: 13, octScatter: 0.12, panSpread: 0.8, sync: 0.2, scan: 0.05, jitter: 0.5, trim: 0.46, strikeDecay: 6, hpHz: 170, thinClick: 1 }),
  // Pluck: a quick fall of struck grains.
  P({ src: Src.Rasp, src2: Src.Glass, srcMix: 0.2, fallback: 2, lenMs: 20, density: 62, winLo: STRUCK, winHi: STRUCK, overlap: 2, sync: 1, panSpread: 0.1, trim: 0.58, strikeDecay: 1.6, hpHz: 90, thinClick: 0.3, burst: 1, burstMs: 5 }),
  // Bell: glass grains ringing out, with the odd octave.
  P({ src: Src.Glass, src2: Src.Dac, srcMix: 0.1, fallback: 1, lenMs: 42, density: 42, lenSpeed: 0.2, overlap: 3, scatter: 5, octScatter: 0.1, panSpread: 0.4, sync: 0.7, trim: 0.55, hpHz: 220, thinClick: 0.6, burst: 1, burstMs: 6 }),
];

type Tweak = (p: DustPatch, role: number) => DustPatch;

/** "Insides": every grain above the kick reads the machine: programs, Style tables, palettes, video memory. */
const insides: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { src2: Src.Header });
  if (role === Role.Snare) Object.assign(q, { src: Src.Scratch, src2: Src.Gravel, fallback: 3 });
  if (role === Role.Hat) Object.assign(q, { src: Src.Patches, src2: Src.Programs, srcMix: 0.5 });
  if (role === Role.Tom) Object.assign(q, { src2: Src.Laws });
  if (role === Role.Clang) Object.assign(q, { src: Src.Style, src2: Src.Laws });
  if (role === Role.Bass) Object.assign(q, { src2: Src.Programs, srcMix: 0.45, winLo: SMOOTH });
  if (role === Role.Lead) Object.assign(q, { src: Src.Style, src2: Src.Programs, srcMix: 0.1, scan: 0.08, fallback: 1 });
  if (role === Role.Pad) Object.assign(q, { src: Src.Programs, src2: Src.History, srcMix: 0.2, scan: 0.1 });
  if (role === Role.Pluck) Object.assign(q, { src: Src.Palette, src2: Src.Rasp });
  if (role === Role.Bell) Object.assign(q, { src: Src.Video, src2: Src.Glyphs, srcMix: 0.5, scan: 0.04 });
  return q;
};

/** "Frost": long smooth grains and wide clouds; everything leans on history. The kick keeps its shape. */
const frost: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { lenMs: 30, density: 120, crunchClick: 0.2 });
  if (role === Role.Snare) Object.assign(q, { lenMs: 24, density: 170, scatter: 700, panSpread: 0.5 });
  if (role === Role.Hat) Object.assign(q, { src: Src.Glass, src2: Src.Gravel, srcMix: 0.5, lenMs: 14, winLo: SMOOTH, winHi: TAPERED, track: 0.6, hpHz: 1800 });
  if (role === Role.Bass) Object.assign(q, { lenMs: 96, density: 30, winLo: SMOOTH });
  if (role === Role.Lead) Object.assign(q, { src2: Src.History, srcMix: 0.45, lenMs: 60, density: 50, scatter: 14, panSpread: 0.6, sync: 0.4, histOct: 1 });
  if (role === Role.Pad) Object.assign(q, { srcMix: 0.1, lenMs: 100, density: 28, scatter: 20, octScatter: 0.22, panSpread: 1, jitter: 0.9, scan: 0.02, histOct: -1 });
  if (role === Role.Pluck) Object.assign(q, { src: Src.Glass, lenMs: 34, winLo: TAPERED, winHi: STRUCK });
  if (role === Role.Bell) Object.assign(q, { src2: Src.History, srcMix: 0.3, lenMs: 70, density: 30, octScatter: 0.25, panSpread: 0.8, sync: 0.4, histOct: 1 });
  return q;
};

export const KITS_DATA: DustPatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(insides), KIT_DEFAULT.map(frost)];
export const KIT_NAMES = ['Silica', 'Insides', 'Frost'] as const;

// ───────────── Role recipes (Tick Programs, at 60 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // One tick of hard-edged grains high up (the click), then the burst falls 4 st/tick to the note, tapered, and fades.
  code: [
    ['PITCH', 36], ['LEVEL', 255], ['HARSH', 255], ['WAIT', 0],
    ['PITCH', 24], ['SLIDE', -16], ['HARSH', 60], ['WAIT', 5],
    ['SLIDE', 0], ['PITCH', 0], ['FADE', -24], ['WAIT', 10], ['END', 0],
  ],
};
RECIPES[Role.Snare] = {
  // A rasp blip a fifth up for 2 ticks, then gravel alone, fading.
  code: [
    ['PITCH', 7], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 1],
    ['TIMBRE', 1], ['PITCH', 0], ['NOISE', 255], ['FADE', -30], ['WAIT', 2],
    ['FADE', -14], ['WAIT', 12], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // The strike fires its one grain at full level; the program just lets the voice go quiet again.
  code: [['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['FADE', -85], ['WAIT', 3], ['END', 0]],
};
RECIPES[Role.Tom] = {
  code: [
    ['PITCH', 12], ['LEVEL', 255], ['HARSH', 240], ['WAIT', 0],
    ['SLIDE', -6], ['HARSH', 60], ['WAIT', 7],
    ['SLIDE', 0], ['FADE', -16], ['WAIT', 16], ['END', 0],
  ],
};
RECIPES[Role.Clang] = {
  // Struck memory grains, harsh, fading; a burst of grit at the top.
  code: [['TIMBRE', 2], ['LEVEL', 255], ['HARSH', 255], ['NOISE', 60], ['FADE', -16], ['WAIT', 15], ['END', 0]],
};
RECIPES[Role.Bass] = {
  // Harder window for 2 ticks, then the slow overlap. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 230], ['WAIT', 1], ['HARSH', 60], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // Dense and short for 4 ticks (the attack), then the steady cloud, with a delayed stepped vibrato.
  code: [
    ['LEVEL', 255], ['HARSH', 150], ['TIMBRE', 7], ['WAIT', 3],
    ['TIMBRE', 0], ['HARSH', 100], ['WAIT', 25],
    ['SLIDE', -1], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', 2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['SLIDE', -2], ['WAIT', 0], ['SLIDE', 0], ['WAIT', 3],
    ['JUMP', -9],
  ],
  hold: 4,
  release: [['SLIDE', 0], ['FADE', -20], ['WAIT', 14], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow rise; sparser and longer at first, then the full cloud. Held until Release.
  code: [
    ['LEVEL', 60], ['HARSH', 30], ['TIMBRE', 8], ['FADE', 5], ['WAIT', 38], ['FADE', 0], ['LEVEL', 255], ['TIMBRE', 0],
    ['WAIT', 255], ['JUMP', -2],
  ],
  hold: 7,
  release: [['FADE', -5], ['WAIT', 55], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['HARSH', 60], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // Dense glass for 8 ticks, then thinning out as it rings.
  code: [['TIMBRE', 7], ['LEVEL', 255], ['HARSH', 90], ['FADE', -10], ['WAIT', 7], ['TIMBRE', 0], ['WAIT', 1], ['TIMBRE', 8], ['FADE', -4], ['WAIT', 36], ['END', 0]],
};

// ───────────── Seed tables (made here, by arithmetic) ─────────────

const toByte = (x: number): number => Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * x)));

function writeWindows(rom: Uint8Array, at: number): void {
  const n = D_WINDOW_BYTES;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    // Smooth: Hann, zero at both ends.
    rom[at + 0 * n + i] = Math.round(255 * (0.5 - 0.5 * Math.cos(2 * Math.PI * x)));
    // Tapered: flat with short raised-cosine ends.
    const e = Math.min(x, 1 - x) / 0.12;
    rom[at + 1 * n + i] = Math.round(255 * (e >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * e)));
    // Struck: instant rise, exponential fall.
    rom[at + 2 * n + i] = i === 0 ? 128 : Math.round(255 * Math.exp(-4.5 * x) * (1 - x));
    // Hard-edged: all or nothing.
    rom[at + 3 * n + i] = 255;
  }
}

function writeWaves(rom: Uint8Array, at: number): void {
  const n = D_WAVE_BYTES;
  let lfsr = 0x5a5a;
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * i) / n;
    rom[at + 0 * n + i] = toByte(Math.sin(p));
    // Glass: a few bright partials over the fundamental.
    rom[at + 1 * n + i] = toByte((Math.sin(p) + 0.45 * Math.sin(2 * p) + 0.3 * Math.sin(4 * p) + 0.22 * Math.sin(7 * p)) / 1.5);
    // Rasp: a clipped saw-ish cycle with a kink.
    let s = 0;
    for (let h = 1; h <= 9; h++) s += Math.sin(h * p) / h;
    rom[at + 2 * n + i] = toByte(Math.max(-0.85, Math.min(0.85, s * 0.72)));
    // Gravel: a shift register's output, as 8-bit values.
    let b = 0;
    for (let k = 0; k < 8; k++) {
      const bit = ((lfsr >> 14) ^ (lfsr >> 13)) & 1;
      lfsr = ((lfsr << 1) | bit) & 0x7fff;
      b = (b << 1) | bit;
    }
    rom[at + 3 * n + i] = b;
  }
}

/** Write Dust's header, tables, kits and recipes into a ROM image. */
export function installDust(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const h = base + D_HEADER;
  rom[h + DHH.magic] = 0x44; // 'D'
  rom[h + DHH.version] = 1;
  rom[h + DHH.kit] = 0;
  rom[h + DHH.oneShotHold] = 40;
  rom[h + DHH.echoLevel] = encUnit(0.5);
  rom[h + DHH.echoGap] = 8;
  rom[h + DHH.density] = encExp(1, 0.25, 4);
  rom[h + DHH.length] = encExp(1, 0.25, 4);
  rom[h + DHH.scatter] = encRange(1, 0, 2);
  rom[h + DHH.reads] = Src.Programs;
  rom[h + DHH.memory] = 0;
  rom[h + DHH.freezeAt] = encUnit(0.98);
  rom[h + DHH.trim] = encRange(1.8, 0, 2);
  rom[h + DHH.bitsClean] = encRange(16, 4, 16);
  rom[h + DHH.bitsCrushed] = encRange(7, 4, 16);
  rom[h + DHH.dcHz] = encExp(16, 5, 200);
  rom[h + DHH.stressLevel] = encUnit(0.25);
  rom[h + DHH.mergeGens] = 2;
  rom[h + DHH.swapDepth] = encUnit(0.12);
  rom[h + DHH.blipLevel] = encUnit(0.6);
  rom[h + DHH.duckDepth] = encUnit(0.72);
  rom[h + DHH.duckMs] = encExp(110, 10, 300);
  rom[h + DHH.histFresh] = encUnit(0.3);
  for (let r = 0; r < 10; r++) rom[base + D_ROLEMAP + r] = r;
  for (let s = 0; s < SOURCES_DEFAULT.length; s++) for (let k = 0; k < D_SOURCE_BYTES; k++) rom[base + D_SOURCES + s * D_SOURCE_BYTES + k] = SOURCES_DEFAULT[s][k];
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < D_TIMBRE_BYTES; k++) rom[base + D_TIMBRE + t * D_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  writeWindows(rom, base + D_WINDOWS);
  writeWaves(rom, base + D_WAVES);
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodeDustPatch(rom, base + D_PATCHES + (kit * 10 + r) * D_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
