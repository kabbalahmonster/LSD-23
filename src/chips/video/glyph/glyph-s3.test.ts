/**
 * Session 3 Glyph: the character ROM in Working Memory, words under Corruption, Crush, the glitch knob,
 * the blink, and the shared cell layer the GPU chip uploads.
 */
import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, REPORT_SIZE, EVT_SLOT, EF, SH } from '../../../core/protocol';
import { Kind } from '../../../core/types';
import { FakeScene, type FakeSceneOptions } from '../../../render/fake-scene';
import { VoiceMap } from '../../../render/events';
import { profileFor } from '../../../render/quality';
import { MEM_SIZE, HDR } from '../../../memory/map';
import { CHAR_ROM } from '../../../ui/font/charrom';
import { newPalette, readPalette, installPalettes } from '../palette';
import type { VideoFrame } from '../types';
import { GlyphCells } from './cells';
import { GP, CH } from './raster';
import { installGlyphRom, readGlyphRom, romDamage, GLYPH_ROM_BASE, GLYPH_ROM_BYTES } from './rom';
import { GLYPH_WORDS, FNORD, WORD_RATE, PsalmMutter } from './words';
import { CROSS_TEXT_BASE, CROSS_TEXT_BYTES, MUTTER_CONSONANTS, MUTTER_VOWELS, PHONEME_TEXT, PHONEME_VOWELS, phonemeFragment } from '../../../data/cross-bus';
import { GlyphPixels } from './canvas2d';
import { GLYPH_DESCRIPTOR } from './index';
import { createVideoChip, hasVideoChip } from '../registry';
import { VideoChipId } from '../../../core/types';

const SR = 48000;

class Rig {
  scene: FakeScene;
  snap = new Float64Array(SNAP_SIZE);
  rep = new Float64Array(REPORT_SIZE);
  voices = new VoiceMap();
  fired = new Float64Array(EVT_SLOT * 512);
  palette = newPalette();
  t: number;
  wall = 0;
  constructor(opts: Partial<FakeSceneOptions> = {}, t0 = 6.2) {
    this.scene = new FakeScene({ worldW: 16 / 9, worldH: 1, ...opts });
    this.t = t0 * SR;
  }
  next(extra: Partial<VideoFrame> = {}, dt = 1 / 60): VideoFrame {
    const t0 = this.t;
    this.t += dt * SR;
    this.wall += dt;
    this.scene.writeSnapshot(this.t, this.snap);
    this.scene.writeReport(this.t, this.rep);
    this.voices.update(this.rep);
    let n = 0;
    this.scene.events(t0, this.t, (type, time, x, y, strength, id, role, kind, a, b) => {
      if (n >= 512) return;
      const o = n++ * EVT_SLOT;
      const d = this.fired;
      d[o + EF.type] = type;
      d[o + EF.time] = time;
      d[o + EF.x] = x;
      d[o + EF.y] = y;
      d[o + EF.strength] = strength;
      d[o + EF.id] = id;
      d[o + EF.role] = role;
      d[o + EF.kind] = kind;
      d[o + EF.a] = a;
      d[o + EF.b] = b;
    });
    return {
      sample: this.t,
      time: this.t / SR,
      sampleRate: SR,
      dt,
      wall: this.wall,
      hasWorld: true,
      snap: this.snap,
      report: this.rep,
      voices: this.voices,
      fired: { count: n, data: this.fired },
      touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
      firstTouch: { active: false, x: 0, y: 0, age: 0 },
      touched: true,
      palette: this.palette,
      screen: { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720 },
      crunch: 0.3,
      quality: profileFor(1),
      safeLight: true,
      reducedMotion: false,
      memory: null,
      ...extra,
    };
  }
}

function memWithRom(): Uint8Array {
  const m = new Uint8Array(MEM_SIZE);
  installGlyphRom(m);
  installPalettes(m);
  return m;
}

describe('Glyph character ROM in Working Memory ($7000)', () => {
  it('installGlyphRom writes the 2 KB ROM at $7000 inside the video region', () => {
    const m = memWithRom();
    expect(GLYPH_ROM_BASE).toBe(0x7000);
    expect(GLYPH_ROM_BYTES).toBe(2048);
    expect(Array.from(m.subarray(0x7000, 0x7800))).toEqual(Array.from(CHAR_ROM));
    expect(GLYPH_DESCRIPTOR.tables[0].start).toBe(0x7000);
  });

  it('reads the live ROM, falls back to the built-in one when blank or absent', () => {
    const out = new Uint8Array(2048);
    readGlyphRom(null, out);
    expect(romDamage(out)).toBe(0);
    const blank = new Uint8Array(MEM_SIZE);
    readGlyphRom(blank, out);
    expect(romDamage(out)).toBe(0);
    const m = memWithRom();
    m[0x7000 + 0x41 * 8 + 3] ^= 0xff; // damage 'A'
    expect(readGlyphRom(m, out)).toBe(true);
    expect(romDamage(out)).toBe(1);
    expect(readGlyphRom(m, out)).toBe(false); // unchanged → no re-upload
  });

  it('Corruption of the ROM really decays the symbols on screen (read every frame), and healing restores them', () => {
    const rig = new Rig();
    const m = memWithRom();
    const px = new GlyphPixels();
    px.setSettings({ safeLight: false, reducedMotion: false });
    for (let i = 0; i < 30; i++) px.frame(rig.next({ memory: m }));
    const clean = px.cur.slice();
    // Flip every bit of the '#' and '.' glyphs (kick rings and trails are everywhere).
    for (const code of [CH.hash, CH.dot]) for (let r = 0; r < 8; r++) m[0x7000 + code * 8 + r] ^= 0x5a;
    px.frame(rig.next({ memory: m }));
    expect(px.gc.rom[CH.hash * 8]).toBe(CHAR_ROM[CH.hash * 8] ^ 0x5a);
    let diff = 0;
    for (let i = 0; i < clean.length; i += 4) if (Math.abs(clean[i] - px.cur[i]) > 30) diff++;
    expect(diff).toBeGreaterThan(200);
    // Heal (the Clean Image puts the bytes back): the ROM is clean again on the next frame.
    installGlyphRom(m);
    px.frame(rig.next({ memory: m }));
    expect(romDamage(px.gc.rom)).toBe(0);
  });

  it('palette damage in the Shared Zone ($6000) changes Glyph colours at once', () => {
    const rig = new Rig();
    const m = memWithRom();
    const C = new GlyphCells();
    const f = rig.next({ memory: m });
    readPalette(m, f.palette);
    C.update(f);
    const before = C.raster.pal[GP.accent * 3];
    m[0x6000 + 1 * 3] ^= 0x80; // palette 0, colour 1 (accent) red byte
    const f2 = rig.next({ memory: m });
    readPalette(m, f2.palette);
    C.update(f2);
    expect(C.raster.pal[GP.accent * 3]).not.toBeCloseTo(before, 3);
  });
});

describe('Glyph words under Corruption', () => {
  it('never shows a word on clean memory', () => {
    const rig = new Rig();
    const C = new GlyphCells();
    for (let i = 0; i < 20 * 20; i++) C.update(rig.next({}, 1 / 20));
    expect(C.words.shown).toBe(0);
  }, 60_000);

  it('words surface at the stage rate, spelled into the cells, then crumble away', () => {
    const rig = new Rig({ corruptionStage: 3 });
    const C = new GlyphCells();
    let seen = 0;
    for (let i = 0; i < 20 * 90; i++) {
      C.update(rig.next({}, 1 / 20));
      if (C.words.list.some((w) => w.active)) seen++;
    }
    // ~1 per 9 s at stage 3 → about 10 in 90 s.
    expect(C.words.shown).toBeGreaterThan(3);
    expect(C.words.shown).toBeLessThan(25);
    expect(seen).toBeGreaterThan(20);
    expect(WORD_RATE[0]).toBe(0);
    // Every word fits a portrait grid (23 columns) and is in the ROM's letters.
    for (const w of GLYPH_WORDS) expect(w.length).toBeLessThanOrEqual(21);
  }, 60_000);

  it('a spawned word is written into the final cells (and FNORD only flashes)', () => {
    const rig = new Rig({ corruptionStage: 2 });
    const C = new GlyphCells();
    C.update(rig.next());
    expect(C.words.spawn(C, rig.wall, 'HELLO')).toBe(true);
    for (let i = 0; i < 12; i++) C.update(rig.next());
    const w = C.words.list.find((x) => x.active)!;
    const row = Array.from(C.code.subarray(w.r * C.raster.cols + w.c, w.r * C.raster.cols + w.c + 5));
    expect(String.fromCharCode(...row)).toBe('HELLO');
    for (let i = 0; i < 4 * 60; i++) C.update(rig.next());
    expect(w.active).toBe(false);
    C.words.spawn(C, rig.wall, FNORD);
    const f = C.words.list.find((x) => x.active)!;
    expect(f.fnord).toBe(true);
    expect(f.life).toBeLessThan(0.5);
  });
});

describe('Glyph cells: Crush, glitch, blink', () => {
  it('Pressure 4 turns symbols into blocks and colours onto the ramp', () => {
    const rig = new Rig({ pressure: 4 });
    const C = new GlyphCells();
    for (let i = 0; i < 60; i++) C.update(rig.next());
    const allowed = new Set<number>([CH.space, CH.block, CH.shade25, CH.shade50, CH.shade75]);
    for (let i = 0; i < C.code.length; i++) if (C.inkI[i] > 0.07) expect(allowed.has(C.code[i])).toBe(true);
    for (let i = 0; i < C.ink.length; i++) if (C.inkI[i] > 0.07 && C.ink[i] !== GP.black) expect(C.ink[i]).toBeGreaterThanOrEqual(GP.ramp);
  });

  it('the videoGlitch byte puts wrong symbols in lit cells; zero leaves the raster untouched', () => {
    const rig = new Rig();
    const m = memWithRom();
    const C = new GlyphCells();
    C.update(rig.next({ memory: m }));
    let same = 0;
    for (let i = 0; i < C.code.length; i++) if (C.code[i] === C.raster.code[i]) same++;
    expect(same).toBe(C.code.length);
    m[HDR.videoGlitch] = 255;
    let wrong = 0;
    for (let k = 0; k < 10; k++) {
      C.update(rig.next({ memory: m }));
      for (let i = 0; i < C.code.length; i++) if (C.code[i] !== C.raster.code[i]) wrong++;
    }
    expect(wrong).toBeGreaterThan(5);
  });

  it('the attribute blink is slow (at most one toggle per two beats) and beat-caused', () => {
    const rig = new Rig();
    const C = new GlyphCells();
    let toggles = 0;
    let last = -1;
    for (let i = 0; i < 60 * 10; i++) {
      C.update(rig.next());
      const b = C.raster.g.blink;
      if (last >= 0 && b !== last) toggles++;
      last = b;
    }
    // 124 BPM: a toggle every 2 beats = 1.03 toggles/s → ~10 in 10 s (≤ 3 flashes/s by far).
    expect(toggles).toBeGreaterThan(6);
    expect(toggles).toBeLessThan(14);
    void Kind;
  });
});

describe('Glyph registration', () => {
  it('is a registered video chip with all five report columns filled in', () => {
    expect(hasVideoChip(VideoChipId.Glyph)).toBe(true);
    const c = createVideoChip(VideoChipId.Glyph);
    expect(c.descriptor.key).toBe('glyph');
    expect(c.descriptor.units).toBe(23);
    expect(c.bootSeconds).toBeGreaterThan(0.5);
    expect(typeof c.renderBoot).toBe('function');
    for (const k of ['pitch', 'loudness', 'harshness', 'kick', 'overBudget'] as const) expect(c.descriptor.reportMap[k].length).toBeGreaterThan(4);
    void SH;
  });
});

describe('Déjà vu on the Canvas 2D path', () => {
  const lit = (b: Uint8ClampedArray) => {
    let s = 0;
    for (let i = 0; i < b.length; i += 4) s += b[i] + b[i + 1] + b[i + 2];
    return s;
  };

  it('lays the bar before over the live picture, before Safe Light, and only while it is on', () => {
    const live = new Rig();
    const ghost = new Rig();
    const P = new GlyphPixels();
    P.setSettings({ safeLight: true, reducedMotion: false });
    // The ghost's world is busy; the live one is the same scene a moment later.
    for (let i = 0; i < 90; i++) ghost.next();
    let f = live.next();
    for (let i = 0; i < 90; i++) f = live.next();
    P.frame(f);
    const before = lit(P.cur);
    P.setGhost(ghost.next(), 1);
    P.frame(live.next());
    const withGhost = lit(P.cur);
    expect(withGhost).toBeGreaterThan(before);
    // The ghost is single use: nothing set, nothing added (and nothing stale).
    P.frame(live.next());
    expect(lit(P.cur)).toBeLessThan(withGhost);
  });
});

describe('Corruption reaches the picture through HDR.videoGlitch', () => {
  it('every stage from 2 up holds the byte within the Leash; Locked and stage 1 leave it clean', async () => {
    const { VIDEO_GLITCH } = await import('../../../memory/corruption');
    expect(VIDEO_GLITCH[0]).toBe(0);
    expect(VIDEO_GLITCH[1]).toBe(0);
    for (let s = 2; s < 6; s++) expect(VIDEO_GLITCH[s]).toBeGreaterThan(VIDEO_GLITCH[s - 1] - 1);
    for (let s = 0; s < 6; s++) expect(VIDEO_GLITCH[s]).toBeLessThanOrEqual(255);
  });

  it('the byte each stage holds makes Glyph show wrong symbols, more at higher stages', async () => {
    const { VIDEO_GLITCH } = await import('../../../memory/corruption');
    const wrongAt = (byte: number) => {
      const rig = new Rig();
      const m = memWithRom();
      m[HDR.videoGlitch] = byte;
      const C = new GlyphCells();
      let wrong = 0;
      for (let k = 0; k < 120; k++) {
        C.update(rig.next({ memory: m }));
        for (let i = 0; i < C.code.length; i++) if (C.code[i] !== C.raster.code[i]) wrong++;
      }
      return wrong;
    };
    expect(wrongAt(VIDEO_GLITCH[1])).toBe(0);
    const s2 = wrongAt(VIDEO_GLITCH[2]);
    const s4 = wrongAt(VIDEO_GLITCH[4]);
    expect(s2).toBeGreaterThan(0);
    expect(s4).toBeGreaterThan(s2);
  });
});

describe('Psalm + Glyph: phonemes appear as text, never as a word', () => {
  const write = (mem: Uint8Array, ph: number) => {
    const p = mem[CROSS_TEXT_BASE] || 1;
    mem[CROSS_TEXT_BASE + p] = ph + 1;
    mem[CROSS_TEXT_BASE] = p + 1 < CROSS_TEXT_BYTES ? p + 1 : 1;
  };
  const CONSONANTS = PHONEME_TEXT.map((_, i) => i).slice(PHONEME_VOWELS);
  const VOWELS = PHONEME_TEXT.map((_, i) => i).slice(0, PHONEME_VOWELS);

  it('fragments have one kind of sound, four consonants or three vowels, and fire at most once every 0.7 s', () => {
    const mem = new Uint8Array(MEM_SIZE);
    const m = new PsalmMutter();
    expect(m.read(mem, 0)).toBe(null);
    for (const p of [21, 0, 22, 1, 17]) write(mem, p);
    expect(m.read(mem, 1)).toBe(null);
    write(mem, 2);
    expect(m.read(mem, 1)).toBe('OO.OH.AW');
    for (const p of [18, 3, 4, 5]) write(mem, p);
    expect(m.read(mem, 1.1), 'too soon: dropped').toBe(null);
    for (const p of [18, 21, 22, 20]) write(mem, p);
    expect(m.read(mem, 2)).toBe('D.T.K.P');
  });

  it('starts by ignoring what is already there, and says nothing when nothing moves', () => {
    const mem = new Uint8Array(MEM_SIZE);
    for (let i = 0; i < 20; i++) write(mem, 21 + (i % 2));
    const m = new PsalmMutter();
    for (let t = 0; t < 20; t++) expect(m.read(mem, t)).toBe(null);
  });

  it('every byte the ring can hold decodes to a phoneme or nothing', () => {
    let x = 99;
    for (let trial = 0; trial < 2000; trial++) {
      const mem = new Uint8Array(MEM_SIZE);
      const m = new PsalmMutter();
      m.read(mem, 0);
      for (let i = 0; i < CROSS_TEXT_BYTES; i++) mem[CROSS_TEXT_BASE + i] = (x = (x * 1664525 + 1013904223) >>> 0) >>> 24;
      const t = m.read(mem, 10);
      if (t === null) continue;
      for (const tok of t.split('.')) expect(PHONEME_TEXT).toContain(tok);
    }
  });

  it('no fragment that can exist is a word, a listed word, a hidden name or the operator', () => {
    const forbidden = [...GLYPH_WORDS, FNORD, 'FT5', 'FIELD', 'TECHNICIAN', 'LIMEN', 'OPERATOR', '24', 'YOU'];
    const check = (list: number[]) => {
      const s = phonemeFragment(list);
      expect(s.includes('.')).toBe(true);
      const bare = s.replaceAll('.', '');
      for (const w of forbidden) if (bare.includes(w.replaceAll(' ', ''))) throw new Error(`${s} spells ${w}`);
      return bare;
    };
    let n = 0;
    for (const a of CONSONANTS) for (const b of CONSONANTS) for (const c of CONSONANTS) for (const d of CONSONANTS) {
      // Words have vowels; none of these has one.
      if (/[AEIOU]/.test(check([a, b, c, d]))) throw new Error('a vowel in a consonant fragment');
      n++;
    }
    for (const a of VOWELS) for (const b of VOWELS) for (const c of VOWELS) {
      // Words have consonants; these are digraphs of vowel sounds only, three of them.
      const s = phonemeFragment([a, b, c]);
      for (const tok of s.split('.')) expect(tok.length).toBe(2);
      check([a, b, c]);
      n++;
    }
    expect(n).toBe(CONSONANTS.length ** MUTTER_CONSONANTS + VOWELS.length ** MUTTER_VOWELS);
  }, 120000);

  it('the table is Psalm’s, in Psalm’s order', async () => {
    const { Ph } = await import('../../sound/psalm/layout');
    for (const [name, i] of Object.entries(Ph)) expect(PHONEME_TEXT[i as number].replace(/(.)\1/, '$1$1')).toBe(name);
    expect(PHONEME_TEXT.length).toBe(23);
  });
});
