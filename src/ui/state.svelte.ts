/**
 * Reactive UI state (Svelte 5 runes). Written by bridge.ts from the snapshot / Chip Report, read
 * by the components. The UI never touches audio or physics: it sends Intents through `ui.send`.
 */
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { HoverInfo } from '../input/keys';

export const PIP_COUNT = 23;

export interface Pip {
  /** 0xRRGGBB of the owner's matter kind, or −1 when free. */
  hue: number;
  /** Owner's matter kind, or −1. */
  kind: number;
  keeper: boolean;
  sharing: boolean;
  sounding: boolean;
  visitor: boolean;
  chipB: boolean;
}

export type PanelId = 'time' | 'chip' | 'laws' | 'dims';
export type FaultKind = 'audio' | 'cartridge' | 'video';

const pip = (): Pip => ({ hue: -1, kind: -1, keeper: false, sharing: false, sounding: false, visitor: false, chipB: false });

export const ui = $state({
  /** First touch has happened: chrome may appear. Before it, only the breathing point. */
  started: false,
  glyphsReady: false,
  /** Last activity (performance.now ms) for glyph fade. */
  activityAt: 0,
  deckOpen: false,
  /** Live pull-down progress 0..1 while dragging the Strip (−1 when not dragging). */
  deckPull: -1,
  panel: null as PanelId | null,
  settingsOpen: false,
  fault: null as FaultKind | null,
  faultDetail: '',
  xray: false,
  portrait: false,
  /** Landscape with little height (phones on their side): side-by-side layouts. */
  short: false,
  reducedMotion: false,

  pips: Array.from({ length: PIP_COUNT }, pip),
  noise: pip(),
  dac: pip(),
  pressure: 1,
  kick: 0,
  load: 0,
  chipA: 0,
  sampleRate: 48000,

  macros: [0.33, 0.35, 0.5, 0, 0] as number[],
  laws: { gravity: 0, gravityStrength: 1, edges: 0, reflections: 2, viscosity: 0.1, elasticity: 0.6, timeMul: 1, interference: 0 },
  time: { bpm: 120, swing: 50, key: 0, scale: 0, beatsPerBar: 4, beat: 0 },
  hold: 0,
  crunchPhase: 0,
  dimension: 1,
  oneFingerArm: 0,
  /** Muted kind groups (Operator Strip). */
  mutes: [false, false, false, false, false, false, false, false] as boolean[],
  roleLevels: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] as number[],
  roleMutes: [false, false, false, false, false, false, false, false, false, false] as boolean[],
  captureBars: 4,
  hover: null as HoverInfo | null,
  settings: { ...DEFAULT_SETTINGS } as Settings,
  hapticsAvailable: false,
});

/** Functions the bridge installs (kept out of $state). */
export const actions = {
  send: (_code: number, ..._payload: number[]): void => {},
  arm: (_kind: 0 | 1 | 2): void => {},
  crunchHeld: (_held: boolean): void => {},
  setSettings: (_s: Partial<Settings>): void => {},
};

export function wake(): void {
  ui.activityAt = typeof performance !== 'undefined' ? performance.now() : 0;
}
