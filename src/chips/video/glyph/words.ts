/**
 * Words surfacing in the character grid (17 §Glyph "Words appear, especially under Corruption, and
 * they might be messages. Fnord belongs here."; 18 §How the story reaches the player: never explain).
 *
 * Under Corruption a short phrase now and then takes over a run of lit cells, keeping their colours,
 * as if the matter briefly spelled something; with nothing lit nearby it surfaces faintly from the
 * dark instead. It types in, holds, and crumbles letter by letter back into whatever was there.
 * The voice is a service manual that has seen things. FNORD turns up very rarely, and only for an
 * instant. Nothing ever explains any of it.
 *
 * Clean memory (stage 0, no glitch): no words at all, so a newcomer never sees one.
 */
import type { VideoFrame } from '../types';
import { CROSS_TEXT_BASE, CROSS_TEXT_BYTES, MUTTER_CONSONANTS, MUTTER_VOWELS, PHONEME_TEXT, PHONEME_VOWELS, phonemeFragment } from '../../../data/cross-bus';
import { GP } from './raster';

/** Small deterministic RNG (mulberry32), so screenshots and tests repeat. */
export function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The small list, in the fiction's voice. Upper case: the ROM's letters. */
export const GLYPH_WORDS = [
  'HELLO',
  'STILL HERE',
  'LISTEN',
  'AGAIN',
  'NOT YET',
  'PLEASE HOLD',
  'SEE MANUAL',
  'NO USER PARTS',
  'WARRANTY VOID',
  'ALMOST',
  'MAYBE',
  'SORRY',
  'DO NOT REMOVE',
  'WHO PUT IT HERE',
  'THANK YOU',
  'LIMEN',
  'TABLE FAULT',
  'OK',
  '23',
] as const;
export const FNORD = 'FNORD';

/** Words per second by Corruption stage 0..5. */
export const WORD_RATE = [0, 1 / 40, 1 / 18, 1 / 9, 1 / 5, 1 / 4] as const;
/** Chance a new word is FNORD (stage 2 and up). */
export const FNORD_CHANCE = 1 / 60;

const MAX_WORDS = 2;
const MAX_LEN = 16;

interface Word {
  active: boolean;
  codes: Uint8Array;
  len: number;
  c: number;
  r: number;
  born: number;
  life: number;
  /** Ink hue to use where the cell is unlit (surfacing from the dark). */
  hue: number;
  /** Took over lit matter (keeps the cells' own colours). */
  inMatter: boolean;
  fnord: boolean;
  /** Per-letter crumble order. */
  crumble: Float32Array;
}

interface CellsView {
  readonly raster: { cols: number; rows: number; inkI: Float32Array };
  code: Uint8Array;
  ink: Uint8Array;
  inkI: Float32Array;
  glitch: number;
  stage: number;
}

/**
 * Psalm + Glyph (15 §The Cross-Bus): the phonemes Psalm has just started, gathered into fragments of one kind of sound.
 * It reads the ring only for phoneme numbers, so what it returns can only be their letters. Nothing moves in fallback mode,
 * where this copy of memory doesn't get the audio thread's writes, and so nothing shows.
 */
export class PsalmMutter {
  private at = -1;
  private readonly vowels: number[] = [];
  private readonly consonants: number[] = [];
  private nextAt = 0;

  /** Read what's new. A finished fragment, at most one every 0.7 s, or null. */
  read(mem: Uint8Array, wall: number): string | null {
    const head = mem[CROSS_TEXT_BASE];
    const n = CROSS_TEXT_BYTES;
    // First look: what's already there is old news.
    if (this.at < 0) {
      this.at = head;
      return null;
    }
    let done: string | null = null;
    for (let guard = 0; this.at !== head && guard < n; guard++) {
      if (this.at < 1 || this.at >= n) this.at = 1;
      if (this.at === head) break;
      const b = mem[CROSS_TEXT_BASE + this.at];
      this.at = this.at + 1 < n ? this.at + 1 : 1;
      if (b === 0) continue;
      const ph = (b - 1) % PHONEME_TEXT.length;
      const vowel = ph < PHONEME_VOWELS;
      const list = vowel ? this.vowels : this.consonants;
      if (list[list.length - 1] === ph) continue;
      list.push(ph);
      if (list.length >= (vowel ? MUTTER_VOWELS : MUTTER_CONSONANTS)) {
        if (wall >= this.nextAt) {
          done = phonemeFragment(list);
          this.nextAt = wall + 0.7;
        }
        list.length = 0;
      }
    }
    return done;
  }
}

export class GlyphWords {
  readonly list: Word[] = [];
  private rand = rng32(0x5eed23);
  /** Count of words shown since start (tests, diagnostics). */
  shown = 0;
  fnords = 0;
  private lastWall = -1;
  /** Rate multiplier (tests). */
  rateScale = 1;

  constructor() {
    for (let i = 0; i < MAX_WORDS; i++) {
      this.list.push({ active: false, codes: new Uint8Array(MAX_LEN), len: 0, c: 0, r: 0, born: 0, life: 0, hue: GP.accent, inMatter: false, fnord: false, crumble: new Float32Array(MAX_LEN) });
    }
  }

  /** Spawn a word now (tests, lab). Returns false if there was no room. */
  spawn(cells: CellsView, wall: number, text?: string): boolean {
    const w = this.list.find((x) => !x.active);
    if (!w) return false;
    const R = cells.raster;
    let t: string = text ?? (cells.stage >= 2 && this.rand() < FNORD_CHANCE ? FNORD : GLYPH_WORDS[(this.rand() * GLYPH_WORDS.length) | 0]);
    if (t.length > R.cols - 2) t = t.slice(0, Math.max(1, R.cols - 2)).trimEnd();
    const len = Math.min(MAX_LEN, t.length);
    // Find a run of lit cells long enough (a few random rows), else a dark spot.
    let found = false;
    for (let tries = 0; tries < 10 && !found; tries++) {
      const r = (this.rand() * R.rows) | 0;
      let run = 0;
      const start = (this.rand() * R.cols) | 0;
      for (let k = 0; k < R.cols; k++) {
        const c = (start + k) % R.cols;
        if (c === 0) run = 0;
        run = R.inkI[r * R.cols + c] > 0.22 ? run + 1 : 0;
        if (run >= len) {
          w.c = c - len + 1;
          w.r = r;
          found = true;
          break;
        }
      }
    }
    w.inMatter = found;
    if (!found) {
      w.c = 1 + ((this.rand() * Math.max(1, R.cols - len - 1)) | 0);
      w.r = 1 + ((this.rand() * Math.max(1, R.rows - 2)) | 0);
    }
    for (let k = 0; k < len; k++) {
      w.codes[k] = t.charCodeAt(k) & 0xff;
      w.crumble[k] = this.rand();
    }
    w.len = len;
    w.fnord = t === FNORD;
    w.born = wall;
    w.life = w.fnord ? 0.4 : 1.6 + this.rand() * 1.1;
    w.hue = this.rand() < 0.5 ? GP.accent : GP.white;
    w.active = true;
    this.shown++;
    if (w.fnord) this.fnords++;
    return true;
  }

  /** Maybe spawn, then write the active words over the finished cells. */
  apply(cells: CellsView, f: VideoFrame): void {
    const wall = f.wall;
    const dt = this.lastWall < 0 ? 0 : Math.max(0, Math.min(0.25, wall - this.lastWall));
    this.lastWall = wall;
    const rate = (WORD_RATE[cells.stage] + cells.glitch * 0.15) * this.rateScale;
    if (rate > 0 && f.touched && this.rand() < rate * dt) this.spawn(cells, wall);
    const R = cells.raster;
    for (const w of this.list) {
      if (!w.active) continue;
      const age = wall - w.born;
      if (age > w.life || w.r >= R.rows || w.c + w.len > R.cols) {
        w.active = false;
        continue;
      }
      for (let k = 0; k < w.len; k++) {
        // Types in (fast), holds, then crumbles in a scattered order.
        if (!w.fnord && age < k * 0.035) continue;
        if (age > w.life * (0.55 + 0.45 * w.crumble[k])) continue;
        if (w.codes[k] === 0x20) continue;
        const i = w.r * R.cols + w.c + k;
        cells.code[i] = w.codes[k];
        if (w.inMatter && cells.inkI[i] > 0.1) {
          cells.inkI[i] = Math.max(cells.inkI[i], 0.62);
        } else {
          cells.ink[i] = w.hue;
          cells.inkI[i] = Math.max(cells.inkI[i], w.fnord ? 0.5 : 0.36);
        }
      }
    }
  }

  clear(): void {
    for (const w of this.list) w.active = false;
  }
}
