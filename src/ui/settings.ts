/**
 * Player settings (20 §9: localStorage with try/catch; defaults apply if unavailable).
 * Not part of a Cartridge, so no Cartridge, Dimension or Dice can ever change them.
 *
 * Safe Light: turning it off needs an explicit, informed confirmation in the Settings sheet, and
 * the "off" choice is never persisted: every load starts with Safe Light on.
 */

export interface Settings {
  /** Master volume 0..1 (first run 70%, 23 "First-run master volume"). */
  volume: number;
  safeLight: boolean;
  /** null = follow the OS preference. */
  reducedMotion: boolean | null;
  haptics: boolean;
  speakerVoicing: boolean;
  /** Glyph/label scale 1..2. */
  glyphScale: number;
  highContrast: boolean;
  oneFinger: boolean;
  /** Workbench layout on wide landscape screens (11): panels dock around the void and stay open. */
  workbench: boolean;
  /** Seen the world before (skips the 45 s glyph delay). */
  visited: boolean;
  /** MIDI in (11): off by default; turning it on asks the browser for MIDI access. */
  midi: boolean;
  /** Shake to Reseat (13, ticket #0207): off by default; three firm shakes within a second Reseat. */
  shakeReseat: boolean;
  /** What a shake does (owner, 2026-12-10): 0 Reseat (13's default), 1 Panic. */
  shakeAction: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  volume: 0.7,
  safeLight: true,
  reducedMotion: null,
  haptics: true,
  speakerVoicing: true,
  glyphScale: 1,
  highContrast: false,
  oneFinger: false,
  workbench: true,
  visited: false,
  midi: false,
  shakeReseat: false,
  shakeAction: 0,
});

export { SettingId } from '../core/types';

export const SETTINGS_KEY = 'lsd23.settings.v1';

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** Validate untrusted stored data into a complete Settings object. */
export function sanitize(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    volume: num(r.volume, 0, 1, d.volume),
    safeLight: true, // never restored as off
    reducedMotion: r.reducedMotion === null || r.reducedMotion === undefined ? null : bool(r.reducedMotion, false),
    haptics: bool(r.haptics, d.haptics),
    speakerVoicing: bool(r.speakerVoicing, d.speakerVoicing),
    glyphScale: num(r.glyphScale, 1, 2, d.glyphScale),
    highContrast: bool(r.highContrast, d.highContrast),
    oneFinger: bool(r.oneFinger, d.oneFinger),
    workbench: bool(r.workbench, d.workbench),
    visited: bool(r.visited, d.visited),
    midi: bool(r.midi, d.midi),
    shakeReseat: bool(r.shakeReseat, d.shakeReseat),
    shakeAction: r.shakeAction === 1 ? 1 : 0,
  };
}

export function loadSettings(storage: StorageLike | null = defaultStorage()): Settings {
  try {
    const s = storage?.getItem(SETTINGS_KEY);
    return sanitize(s ? JSON.parse(s) : null);
  } catch {
    return sanitize(null);
  }
}

export function saveSettings(s: Settings, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    const { safeLight: _omit, ...rest } = s;
    void _omit;
    storage.setItem(SETTINGS_KEY, JSON.stringify(rest));
    return true;
  } catch {
    return false;
  }
}

/** Effective reduced motion: explicit setting, else the OS preference. */
export function effectiveReducedMotion(s: Settings): boolean {
  if (s.reducedMotion !== null) return s.reducedMotion;
  try {
    return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** CSS variables the UI root applies for the accessibility settings (glyph size, contrast). */
export function styleVars(s: Settings): string {
  const g = Math.min(2, Math.max(1, Number.isFinite(s.glyphScale) ? s.glyphScale : 1));
  return `--glyph-scale:${g};--contrast:${s.highContrast ? 1 : 0}`;
}
