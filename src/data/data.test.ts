import { describe, it, expect, afterEach } from 'vitest';
import { STYLES, styleBySlug } from './styles';
import { DIMENSIONS, START_SLOT, dimensionBySlot, resolveChips, session3Chips, setChipAvailable } from './dimensions';
import { Epoch, TABOO_NAMES, Family } from '../governor/vocab';
import { SoundChipId, VideoChipId, Gravity, Edges } from '../core/types';

afterEach(() => setChipAvailable(null));

describe('Styles', () => {
  it('there are 23, with ids 0..22 and every field filled', () => {
    expect(STYLES).toHaveLength(23);
    STYLES.forEach((s, i) => {
      expect(s.id).toBe(i);
      expect(s.anchorPattern).toMatch(/^[KSX.]{16}$/);
      expect(s.beatsPerBar).toBe(4);
      expect(s.gridPerBeat).toBe(4);
      for (const t of s.taboos) expect(TABOO_NAMES).toContain(t);
      expect(s.visitors.length).toBeGreaterThan(0);
      expect(s.maxCorruption).toBeGreaterThanOrEqual(1);
    });
  });
  it('epoch type by family', () => {
    const by = (slug: string) => styleBySlug(slug)!.epoch;
    expect(by('gabber')).toBe(Epoch.None);
    expect(by('ambient')).toBe(Epoch.Slow);
    expect(by('techno')).toBe(Epoch.Slow);
    expect(by('chiptune')).toBe(Epoch.Layered);
    expect(by('house')).toBe(Epoch.Layered);
    expect(by('trance')).toBe(Epoch.Drop);
    expect(by('jungle')).toBe(Epoch.Drop);
    for (const s of STYLES) if (s.family === Family.Extreme) expect(s.epoch).toBe(Epoch.None);
  });
  it('spot values from 14', () => {
    const h = styleBySlug('house')!;
    expect([h.bpm, h.swing, h.key, h.scale, h.progression, h.tideBars]).toEqual([124, 56, 9, 'dorian', 'i7 IV7', 8]);
    expect(h.laws).toMatchObject({ gravity: Gravity.Well, gravityStrength: 0.2, edges: Edges.Reflect, reflections: 1, viscosity: 0.35 });
    expect(styleBySlug('glitch-idm')!.healMul).toBe(0.25);
    expect(styleBySlug('ambient')!.healMul).toBe(0.1);
    expect(styleBySlug('glitch-idm')!.visitors).toHaveLength(9);
    expect(styleBySlug('chiptune')!.maxVoices).toBe(4);
    expect(styleBySlug('16-bit-fm')!.chips).toEqual({ soundA: SoundChipId.Halcyon, soundB: SoundChipId.Sparrow, video: VideoChipId.Prism, splitA: 16 });
    expect(styleBySlug('krautrock')!.laws.gravity).toBe(Gravity.Wind);
  });
});

describe('Dimensions', () => {
  it('23 slots, opening in 05 Nursery (House)', () => {
    expect(DIMENSIONS).toHaveLength(23);
    expect(START_SLOT).toBe(5);
    const n = dimensionBySlot(5);
    expect(n.name).toBe('Nursery');
    expect(STYLES[n.styleId].slug).toBe('house');
    expect(n.palette).toEqual({ tint: 0x0c0810, accent: 0xffb36b });
    expect(dimensionBySlot(23).name).toBe('Deep Field');
    expect(dimensionBySlot(24).slot).toBe(1);
  });
  it('unbuilt chips fall back to Halcyon + Nebula', () => {
    expect(resolveChips(dimensionBySlot(2).chips)).toEqual({ soundA: SoundChipId.Halcyon, soundB: -1, video: VideoChipId.Nebula, splitA: 23 });
    expect(resolveChips(dimensionBySlot(1).chips).soundA).toBe(SoundChipId.Halcyon);
    setChipAvailable(() => true);
    expect(resolveChips(dimensionBySlot(2).chips)).toEqual(dimensionBySlot(2).chips);
  });
  it('Session 3 chips: Sparrow and Glyph resolve; the rest still fall back', () => {
    setChipAvailable(session3Chips);
    expect(resolveChips(dimensionBySlot(1).chips)).toEqual({ soundA: SoundChipId.Sparrow, soundB: -1, video: VideoChipId.Nebula, splitA: 23 }); // Silt unbuilt
    expect(resolveChips(dimensionBySlot(2).chips)).toEqual({ soundA: SoundChipId.Halcyon, soundB: SoundChipId.Sparrow, video: VideoChipId.Nebula, splitA: 16 });
    expect(resolveChips(dimensionBySlot(14).chips).video).toBe(VideoChipId.Glyph); // Footwork
  });
});
