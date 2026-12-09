/**
 * Mnemosyne's kits and role recipes, as data (design/16 §Mnemosyne, §Role recipes; 23 §Kit recipes).
 * `installMnemosyne` writes tables and recipes into a ROM image. `renderKitImage` makes the chip's own drums, once,
 * when the chip is built: no sample library, ever. Nothing here runs on the audio thread after init.
 *
 * Tuning notes (ear-reasoning; every number is a starting value for checkpoint H15):
 *  - Eight kit pages (2,048 bytes): kick 0–2, snare 3–4, hat 5, clang 6, one single-cycle wave 7.
 *  - Kick, 8 kHz: a falling sweep that settles into cycles of exactly 146 samples (55 Hz), so a loop on the tail can
 *    ring on for as long as the recipe wants without any more memory.
 *  - "Break" renders all eight drum hits as one performance on one timeline, tails running into the next hit, so a
 *    role's pages are chops of a single loop.
 *  - Recognisable at Thin: drums read the kit and need no pages at all. A pitched role at Thin has one page: one fixed
 *    single-cycle wave, keeping its pitch contour and its length.
 */
import { Role } from '../../../core/types';
import { programAddr, programSlotFor, PATCH_A, PATCH_B, DAC_PAGE } from '../../../memory/map';
import { encExp, encRange, encUnit } from '../../../memory/decode';
import { assemble, type Asm } from '../../../memory/tick-machine';
import {
  M_HEADER, M_ROLEMAP, M_INTERVALS, M_ARPS, M_TIMBRE, M_PATCHES, M_PATCH_BYTES, M_WAVES, M_WAVE_BYTES, M_TIMBRE_BYTES, M_ARP_STEPS, MHH, KIT_PAGES,
  INTERVALS_DEFAULT, ARPS_DEFAULT, TIMBRE_DEFAULT, encodeMnemosynePatch, type MnemosynePatch,
} from './layout';

export const KIT_NAMES = ['Tracker', 'Break', 'Crate'] as const;
const W = { sine: 0, soft: 1, saw: 2, square: 3, hollow: 4, organ: 5, reed: 6, bright: 7, glass: 8, metal: 9, vox: 10, thin: 11, fold: 12, buzz: 13, sub: 14, spike: 15 };

/** Wave recipes: eight harmonics, then pulse mix and fold. All data, all reachable by Corruption. */
const h = (a: number[], pulse = 0, fold = 0): number[] => [...a, pulse, fold, 0, 0];
export const WAVES: number[][] = [
  h([255, 0, 0, 0, 0, 0, 0, 0]), // sine
  h([255, 60, 20, 0, 0, 0, 0, 0]), // soft
  h([255, 128, 85, 64, 51, 42, 36, 32]), // saw
  h([255, 0, 85, 0, 51, 0, 36, 0]), // square
  h([120, 0, 255, 0, 90, 0, 40, 0]), // hollow
  h([255, 180, 0, 120, 0, 60, 0, 90]), // organ
  h([140, 255, 180, 90, 120, 40, 20, 10]), // reed
  h([120, 150, 200, 255, 200, 150, 120, 90]), // bright
  h([255, 0, 0, 100, 0, 0, 0, 180]), // glass
  h([40, 0, 200, 0, 0, 255, 30, 170], 0, 40), // metal
  h([200, 255, 60, 30, 180, 90, 20, 10]), // vox
  h([60, 40, 30, 20, 15, 10, 5, 5], 150), // thin: a narrow pulse-like edge
  h([255, 0, 40, 0, 0, 0, 0, 0], 0, 170), // fold
  h([255, 255, 255, 255, 255, 255, 255, 255]), // buzz
  h([255, 30, 0, 0, 0, 0, 0, 0], 0, 20), // sub
  h([100, 100, 100, 100, 100, 100, 100, 100], 60, 90), // spike
];

const KITP = (o: Partial<MnemosynePatch> & Pick<MnemosynePatch, 'page' | 'pages' | 'rate' | 'rootHz'>): MnemosynePatch => ({
  source: 0, loop: 0, loopAt: 0, track: 1, waveA: 0, waveB: 0, chop: 1, strikeDecay: 0.6, trim: 1, sweep: 0, sweepTicks: 0, vibCents: 0, octave: 0, ...o,
});
const WAVE = (waveA: number, waveB: number, o: Partial<MnemosynePatch> = {}): MnemosynePatch => ({
  source: 1, page: 0, pages: 1, loop: 1, loopAt: 0, rate: 8000, rootHz: 220, track: 1, waveA, waveB, chop: 1, strikeDecay: 1, trim: 0.6, sweep: 0, sweepTicks: 0, vibCents: 0, octave: 0, ...o,
});

/** Default kit, "Tracker". Index = Role. */
export const KIT_DEFAULT: MnemosynePatch[] = [
  // Kick: pre-rendered, a little repitched by the note, the 55 Hz tail looping until the recipe fades it.
  KITP({ page: 0, pages: 3, rate: 8000, rootHz: 55, track: 0.35, loop: 1, loopAt: 0.81, trim: 1.1 }),
  // Snare: pre-rendered, chopped by the recipe (four slices).
  KITP({ page: 3, pages: 2, rate: 9000, rootHz: 190, track: 0.25, chop: 4, trim: 0.95 }),
  // Hat: one short page, looping under a fast fade.
  KITP({ page: 5, pages: 1, rate: 11025, rootHz: 5000, track: 0.2, loop: 1, trim: 0.55 }),
  // Tom: the kick's own pages, an octave up: the classic repitched sample.
  KITP({ page: 0, pages: 3, rate: 8000, rootHz: 55, track: 0.8, loop: 1, loopAt: 0.81, trim: 0.9 }),
  // Clang: one looping inharmonic page, pitched.
  KITP({ page: 6, pages: 1, rate: 11025, rootHz: 600, track: 0.7, loop: 1, trim: 0.55 }),
  // Bass: a single-cycle page, more frames as it can afford them.
  WAVE(W.sub, W.reed, { strikeDecay: 1.2, trim: 0.75 }),
  // Lead: single-cycle pages, swept by harshness and by the recipe.
  WAVE(W.soft, W.bright, { strikeDecay: 3, trim: 0.5, vibCents: 7 }),
  // Pad: hollow to vox, slowly swept.
  WAVE(W.hollow, W.vox, { strikeDecay: 6, trim: 0.42, vibCents: 9 }),
  WAVE(W.saw, W.soft, { strikeDecay: 1.6, trim: 0.55 }),
  WAVE(W.glass, W.sine, { strikeDecay: 0.6, trim: 0.5, vibCents: 3 }),
];

type Tweak = (p: MnemosynePatch, role: number) => MnemosynePatch;

/** "Break": one drum performance on one timeline, chopped by page; squarer, more aggressive waves. */
const breakKit: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { loop: 0, loopAt: 0, rate: 9000, trim: 1.15 });
  if (role === Role.Snare) Object.assign(q, { rate: 9500, chop: 6, trim: 1 });
  if (role === Role.Hat) Object.assign(q, { loop: 0, rate: 9000, trim: 0.75 });
  if (role === Role.Tom) Object.assign(q, { page: 2, pages: 2, loop: 0, loopAt: 0, rootHz: 110, trim: 0.9 });
  if (role === Role.Clang) Object.assign(q, { loop: 0, rate: 9000, trim: 0.7 });
  if (role === Role.Bass) Object.assign(q, { waveA: W.square, waveB: W.fold });
  if (role === Role.Lead) Object.assign(q, { waveA: W.saw, waveB: W.spike });
  if (role === Role.Pad) Object.assign(q, { waveA: W.organ, waveB: W.saw });
  if (role === Role.Bell) Object.assign(q, { waveA: W.metal, waveB: W.glass });
  return q;
};

/** "Crate": slow and dusty: everything read back at the bottom of its rate, round waves, pitched down a little. */
const crate: Tweak = (p, role) => {
  const q = { ...p };
  if (role === Role.Kick) Object.assign(q, { rate: 7600, trim: 1.2 });
  if (role === Role.Snare) Object.assign(q, { rate: 7000, chop: 3, trim: 1.05 });
  if (role === Role.Hat) Object.assign(q, { rate: 8000, trim: 0.7 });
  if (role === Role.Tom) Object.assign(q, { rate: 7000 });
  if (role === Role.Clang) Object.assign(q, { rate: 8000, rootHz: 500 });
  if (role === Role.Bass) Object.assign(q, { waveA: W.sine, waveB: W.soft, trim: 0.85 });
  if (role === Role.Lead) Object.assign(q, { waveA: W.vox, waveB: W.reed, vibCents: 14 });
  if (role === Role.Pad) Object.assign(q, { waveA: W.soft, waveB: W.hollow, octave: -1 });
  if (role === Role.Pluck) Object.assign(q, { waveA: W.reed, waveB: W.soft });
  return q;
};

export const KITS_DATA: MnemosynePatch[][] = [KIT_DEFAULT, KIT_DEFAULT.map(breakKit), KIT_DEFAULT.map(crate)];

// ───────────── The chip's own drums (init only) ─────────────

const IMG = KIT_PAGES * DAC_PAGE;
const toByte = (s: number): number => {
  const c = s > 1 ? 1 : s < -1 ? -1 : s;
  return (Math.round(c * 127) + 128) & 255;
};

/** A small repeatable noise source: no Math.random, so every machine has the same kit. */
function noiser(seed: number): () => number {
  let x = seed | 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x | 0) / 2147483648;
  };
}

/** Add a kick at `at`, in a buffer running at `sr`. Ends on whole cycles of 146 samples at 8 kHz. */
function addKick(b: Float32Array, at: number, len: number, sr: number, gain: number): void {
  const sweepEnd = Math.floor(len * 0.81);
  // The sweep's phase is laid out backwards from sample sweepEnd, so it lands exactly on the tail's phase 0.
  const tail = 146 * (sr / 8000);
  const hz = (i: number) => (i < sweepEnd ? (sr / tail) * Math.pow(170 / (sr / tail), Math.pow(1 - i / sweepEnd, 2)) : sr / tail);
  let ph = 0;
  for (let i = sweepEnd - 1; i >= 0; i--) ph -= hz(i) / sr;
  for (let i = 0; i < len && at + i < b.length; i++) {
    const env = i < sweepEnd ? 1 : 0.8;
    const click = i < 12 ? (1 - i / 12) * 0.55 : 0;
    const shaped = i < sweepEnd ? 0.8 + 0.2 * (1 - i / sweepEnd) : 1;
    b[at + i] += gain * (Math.sin(2 * Math.PI * ph) * env * shaped + click);
    ph += hz(i) / sr;
  }
}

function addSnare(b: Float32Array, at: number, len: number, sr: number, gain: number, noise: () => number, toneHz = 190): void {
  let ph = 0;
  let lp = 0;
  for (let i = 0; i < len && at + i < b.length; i++) {
    const t = i / len;
    const n = noise();
    lp += (n - lp) * 0.65;
    const tone = Math.sin(2 * Math.PI * ph) * Math.exp(-t * 7) * 0.7;
    b[at + i] += gain * (tone + lp * Math.exp(-t * 3.2) * 0.95);
    ph += toneHz / sr;
  }
}

function addHat(b: Float32Array, at: number, len: number, gain: number, noise: () => number, fall: number): void {
  let prev = 0;
  for (let i = 0; i < len && at + i < b.length; i++) {
    const n = noise();
    b[at + i] += gain * (n - prev) * 0.75 * Math.exp((-i / len) * fall);
    prev = n;
  }
}

function addClang(b: Float32Array, at: number, len: number, gain: number): void {
  // Cycles that fit `len` exactly, so the page loops cleanly: an inharmonic stack of squares.
  const cycles = [11, 17, 26, 39];
  for (let i = 0; i < len && at + i < b.length; i++) {
    let s = 0;
    for (let k = 0; k < cycles.length; k++) s += Math.sin((2 * Math.PI * cycles[k] * i) / len) >= 0 ? 1 : -1;
    b[at + i] += gain * s * 0.25;
  }
}

function addWave(b: Float32Array, at: number): void {
  // The kit's own single-cycle page: a soft saw.
  for (let i = 0; i < DAC_PAGE; i++) {
    let s = 0;
    for (let k = 1; k <= 6; k++) s += Math.sin((2 * Math.PI * k * i) / DAC_PAGE) / k;
    b[at + i] = s * 0.6;
  }
}

/**
 * Pre-render one kit into eight pages of 8-bit bytes. Init only (it allocates). The result is what the chip writes
 * into its first eight DAC pages, and heals them back to.
 */
export function renderKitImage(kit: number): Uint8Array {
  const b = new Float32Array(IMG);
  const p = DAC_PAGE;
  if (kit === 1) {
    // Break: one take on one timeline: kick, hat, kick, snare, hat, ghost, every tail running under the next hit.
    const noise = noiser(0x51ab);
    addKick(b, 0, 3 * p, 8000, 0.95);
    addHat(b, Math.floor(1.5 * p), Math.floor(0.5 * p), 0.4, noise, 5);
    addKick(b, 2 * p, p + p / 2, 8000, 0.5);
    addSnare(b, 3 * p, 2 * p, 9500, 0.95, noise, 210);
    addHat(b, 5 * p, p, 0.8, noise, 3.5);
    addSnare(b, 6 * p, p, 9000, 0.5, noise, 330);
    addHat(b, Math.floor(6.5 * p), Math.floor(0.5 * p), 0.35, noise, 6);
    // A small room glues the take together, before the bytes are made.
    let lp = 0;
    for (let i = 0; i < 7 * p; i++) {
      const d = i >= 37 ? b[i - 37] * 0.22 : 0;
      lp += (b[i] + d - lp) * 0.7;
      b[i] = lp * 1.1;
    }
    addWave(b, 7 * p);
  } else {
    const noise = noiser(kit === 2 ? 0x2b1d : 0x7e23);
    addKick(b, 0, 3 * p, 8000, 0.98);
    addSnare(b, 3 * p, 2 * p, kit === 2 ? 8000 : 9000, 0.98, noise, kit === 2 ? 160 : 190);
    addHat(b, 5 * p, p, kit === 2 ? 0.75 : 0.95, noise, kit === 2 ? 2.5 : 1.2);
    addClang(b, 6 * p, p, kit === 2 ? 0.7 : 0.9);
    addWave(b, 7 * p);
    if (kit === 2) {
      // Crate: a soft top and a little dust, as if it had been sitting in a box.
      const dust = noiser(0x1dd5);
      let lp = 0;
      for (let i = 0; i < 7 * p; i++) {
        lp += (b[i] - lp) * 0.55;
        b[i] = Math.tanh(lp * 1.4) * 0.9 + (i < 6 * p && i % 97 === 0 ? dust() * 0.1 : 0);
      }
    }
  }
  const out = new Uint8Array(IMG);
  for (let i = 0; i < IMG; i++) out[i] = toByte(b[i]);
  return out;
}

let images: Uint8Array[] | null = null;

/** All three kits, rendered once per thread: the chip is built once per socket, and the bytes are read-only. Init only. */
export function kitImages(): Uint8Array[] {
  if (!images) images = [renderKitImage(0), renderKitImage(1), renderKitImage(2)];
  return images;
}

// ───────────── Role recipes (Tick Programs, at 50 Hz) ─────────────

export interface Recipe {
  code: Asm[];
  release?: Asm[];
  hold?: number;
}

export const RECIPES: Recipe[] = [];
RECIPES[Role.Kick] = {
  // The page plays out, its tail looping, then fades.
  code: [['LEVEL', 255], ['HARSH', 255], ['WAIT', 5], ['FADE', -26], ['WAIT', 9], ['END', 0]],
};
RECIPES[Role.Snare] = {
  // Chopped: the head jumps back through the slices while the level falls.
  code: [
    ['TIMBRE', 1], ['LEVEL', 255], ['HARSH', 200], ['WAIT', 1],
    ['TIMBRE', 2], ['WAIT', 0], ['TIMBRE', 4], ['FADE', -30], ['WAIT', 0],
    ['TIMBRE', 3], ['WAIT', 0], ['TIMBRE', 4], ['WAIT', 0],
    ['TIMBRE', 3], ['WAIT', 1], ['END', 0],
  ],
};
RECIPES[Role.Hat] = {
  // One page, full for a tick, gone in three.
  code: [['LEVEL', 255], ['HARSH', 200], ['WAIT', 0], ['FADE', -85], ['WAIT', 3], ['END', 0]],
};
RECIPES[Role.Tom] = {
  // The repitched kick: up a fourth, sliding down to the note.
  code: [['PITCH', 7], ['LEVEL', 255], ['HARSH', 200], ['SLIDE', -6], ['WAIT', 4], ['SLIDE', 0], ['PITCH', 0], ['FADE', -18], ['WAIT', 13], ['END', 0]],
};
RECIPES[Role.Clang] = {
  code: [['LEVEL', 255], ['HARSH', 255], ['FADE', -14], ['WAIT', 17], ['END', 0]],
};
RECIPES[Role.Bass] = {
  // The last frame bites for two ticks, then the first. LEVEL holds until Release.
  code: [['LEVEL', 255], ['HARSH', 255], ['WAIT', 1], ['HARSH', 60], ['FADE', 0], ['LEVEL', 255], ['WAIT', 255], ['JUMP', -2]],
  hold: 3,
  release: [['FADE', -14], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Lead] = {
  // Octave flick, then a page sweep walking down the frames and back.
  code: [
    ['LEVEL', 255], ['HARSH', 255], ['TIMBRE', 5], ['WAIT', 3], ['TIMBRE', 0],
    ['HARSH', 190], ['WAIT', 3], ['HARSH', 120], ['WAIT', 3], ['HARSH', 60], ['WAIT', 11],
    ['HARSH', 120], ['WAIT', 7], ['HARSH', 190], ['WAIT', 7], ['HARSH', 120], ['WAIT', 7], ['HARSH', 60], ['WAIT', 7],
    ['JUMP', -8],
  ],
  hold: 5,
  release: [['FADE', -20], ['WAIT', 14], ['END', 0]],
};
RECIPES[Role.Pad] = {
  // Slow rise, then the slowest sweep through the frames, held until Release.
  code: [
    ['LEVEL', 60], ['HARSH', 0], ['FADE', 4], ['WAIT', 48], ['FADE', 0], ['LEVEL', 255],
    ['HARSH', 90], ['WAIT', 23], ['HARSH', 180], ['WAIT', 23], ['HARSH', 255], ['WAIT', 23], ['HARSH', 180], ['WAIT', 23], ['HARSH', 90], ['WAIT', 23], ['HARSH', 0], ['WAIT', 23],
    ['JUMP', -12],
  ],
  hold: 6,
  release: [['FADE', -5], ['WAIT', 50], ['END', 0]],
};
RECIPES[Role.Pluck] = {
  code: [['LEVEL', 255], ['HARSH', 255], ['WAIT', 0], ['HARSH', 60], ['FADE', -13], ['WAIT', 20], ['END', 0]],
};
RECIPES[Role.Bell] = {
  // Sparkle arpeggio for six ticks, then the plain tone ringing out.
  code: [['TIMBRE', 6], ['LEVEL', 255], ['HARSH', 90], ['FADE', -10], ['WAIT', 5], ['TIMBRE', 0], ['WAIT', 1], ['FADE', -4], ['WAIT', 36], ['END', 0]],
};

/** Write Mnemosyne's header, tables, kits and recipes into a ROM image. */
export function installMnemosyne(rom: Uint8Array, half: 0 | 1 = 0): void {
  const base = half === 0 ? PATCH_A : PATCH_B;
  const a = base + M_HEADER;
  rom[a + MHH.magic] = 0x4d; // 'M'
  rom[a + MHH.version] = 1;
  rom[a + MHH.kit] = 0;
  rom[a + MHH.tickMode] = 0;
  rom[a + MHH.oneShotHold] = 40;
  rom[a + MHH.echoLevel] = encUnit(0.45);
  rom[a + MHH.echoDelay] = 2;
  rom[a + MHH.arpRate] = 0;
  rom[a + MHH.bitsClean] = encRange(8, 4, 8);
  rom[a + MHH.bitsCrushed] = encRange(4, 4, 8);
  rom[a + MHH.rateClean] = encExp(48000, 2000, 48000);
  rom[a + MHH.rateCrushed] = encExp(5000, 2000, 48000);
  rom[a + MHH.trim] = encRange(1, 0, 2);
  rom[a + MHH.outBits] = encRange(14, 4, 16);
  rom[a + MHH.dcHz] = encExp(18, 5, 200);
  rom[a + MHH.lfoRate] = encExp(5.5, 0.5, 12);
  rom[a + MHH.stressLevel] = encUnit(0.2);
  rom[a + MHH.interp] = 0;
  rom[a + MHH.writeRate] = encExp(48, 4, 256);
  rom[a + MHH.tearTicks] = 10;
  rom[a + MHH.spliceDepth] = encUnit(0.15);
  rom[a + MHH.capHold] = encRange(6, 0, 16);
  rom[a + MHH.jumpChance] = encUnit(0.25);
  rom[a + MHH.blipLevel] = encUnit(0.6);
  for (let r = 0; r < 10; r++) rom[base + M_ROLEMAP + r] = r;
  for (let i = 0; i < 8; i++) rom[base + M_INTERVALS + i] = INTERVALS_DEFAULT[i];
  for (let s = 0; s < ARPS_DEFAULT.length; s++) for (let i = 0; i < M_ARP_STEPS; i++) rom[base + M_ARPS + s * M_ARP_STEPS + i] = ARPS_DEFAULT[s][i];
  for (let t = 0; t < TIMBRE_DEFAULT.length; t++) for (let k = 0; k < M_TIMBRE_BYTES; k++) rom[base + M_TIMBRE + t * M_TIMBRE_BYTES + k] = TIMBRE_DEFAULT[t][k];
  for (let kit = 0; kit < KITS_DATA.length; kit++) {
    for (let r = 0; r < 10; r++) encodeMnemosynePatch(rom, base + M_PATCHES + (kit * 10 + r) * M_PATCH_BYTES, KITS_DATA[kit][r]);
  }
  for (let w = 0; w < WAVES.length; w++) for (let k = 0; k < M_WAVE_BYTES; k++) rom[base + M_WAVES + w * M_WAVE_BYTES + k] = WAVES[w][k];
  for (let r = 0; r < 10; r++) {
    const rec = RECIPES[r];
    rom.set(assemble(rec.code, rec.release ?? [], rec.hold ?? -1), programAddr(programSlotFor(half, r)));
  }
}
