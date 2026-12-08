import { describe, it, expect } from 'vitest';
import { loadSettings, saveSettings, DEFAULT_SETTINGS, SETTINGS_KEY, sanitize } from './settings';
import { CHAR_ROM, glyph, measureText, drawText, ICON, pixel } from './font/charrom';

describe('settings', () => {
  it('falls back to defaults when localStorage throws', () => {
    const throwing = {
      getItem(): string | null {
        throw new Error('SecurityError');
      },
      setItem(): void {
        throw new Error('QuotaExceeded');
      },
    };
    expect(loadSettings(throwing)).toEqual({ ...DEFAULT_SETTINGS });
    expect(saveSettings({ ...DEFAULT_SETTINGS }, throwing)).toBe(false);
    expect(loadSettings(null)).toEqual({ ...DEFAULT_SETTINGS });
  });
  it('round-trips, sanitises garbage, and never restores Safe Light off', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    saveSettings({ ...DEFAULT_SETTINGS, volume: 0.3, safeLight: false, oneFinger: true }, store);
    expect(mem.get(SETTINGS_KEY)).not.toContain('safeLight');
    const s = loadSettings(store);
    expect(s.volume).toBe(0.3);
    expect(s.oneFinger).toBe(true);
    expect(s.safeLight).toBe(true);
    mem.set(SETTINGS_KEY, '{not json');
    expect(loadSettings(store)).toEqual({ ...DEFAULT_SETTINGS });
    expect(sanitize({ volume: 9, glyphScale: 'x', haptics: 'yes', safeLight: false }).volume).toBe(1);
    expect(sanitize({ volume: NaN }).volume).toBe(0.7);
    expect(sanitize({ safeLight: false }).safeLight).toBe(true);
  });
});

describe('character ROM', () => {
  it('is 256 glyphs × 8 bytes, with inverse video in the upper half', () => {
    expect(CHAR_ROM.length).toBe(2048);
    for (let c = 0; c < 128; c++) for (let r = 0; r < 8; r++) expect(CHAR_ROM[(c + 128) * 8 + r]).toBe(~CHAR_ROM[c * 8 + r] & 0xff);
  });
  it('every printable ASCII glyph (except space) has lit pixels, and letters differ', () => {
    const seen = new Set<string>();
    for (let c = 0x21; c <= 0x7e; c++) {
      const g = glyph(c);
      expect(g.some((b) => b !== 0)).toBe(true);
      const key = Array.from(g).join(',');
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    expect(glyph(0x20).every((b) => b === 0)).toBe(true);
  });
  it('letterforms fit 5 columns; console graphics fit the cell', () => {
    for (let c = 0x20; c <= 0x7e; c++) for (const b of glyph(c)) expect(b & 0x07).toBe(0);
    expect(pixel(ICON.block, 0, 0)).toBe(true);
  });
  it('measures and draws with merged pixel runs', () => {
    expect(measureText('LSD-23')).toBe(6 * 6 - 1);
    const rects: number[][] = [];
    drawText({ fillStyle: '', fillRect: (x, y, w, h) => void rects.push([x, y, w, h]) }, 'T', 0, 0, 2, '#fff');
    expect(rects[0]).toEqual([0, 0, 10, 2]); // top bar of T is one 5-px run at scale 2
  });
});
