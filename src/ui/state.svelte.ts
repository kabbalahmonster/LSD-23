/**
 * Reactive UI state (Svelte 5 runes). Written by bridge.ts from the snapshot / Chip Report, read
 * by the components. The UI never touches audio or physics: it sends Intents through `ui.send`.
 */
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { HoverInfo } from '../input/keys';
import type { InspectTarget } from './inspector';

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
  /** Socket B sound chip (−1 empty) and the video chip (SH.soundB, SH.video). */
  chipB: -1,
  video: 0,
  sampleRate: 48000,

  macros: [0.33, 0.35, 0.5, 0, 0] as number[],
  laws: { gravity: 0, gravityStrength: 1, edges: 0, reflections: 2, viscosity: 0.1, elasticity: 0.6, timeMul: 1, interference: 0 },
  time: { bpm: 120, swing: 50, key: 0, scale: 0, beatsPerBar: 4, beat: 0, tideRoot: 0 },
  /** Capture: 0 idle, 1 armed, 2 recording (SH.capture). */
  capture: 0,
  ghostCount: 0,
  /** Chip Report extras for the Chip panel. */
  freeUnits: 23,
  voiceCount: 0,
  peakLoad: 0,
  /** The Inspector ring: the object it's open on (live), and where on screen (CSS px). */
  inspect: null as (InspectTarget & { px: number; py: number }) | null,
  /** A PWA install prompt is waiting (beforeinstallprompt fired). */
  installable: false,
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
  /** Controls that sound: a control at position 0..1 and screen pan −1..1 (rate-limited, quantised). */
  blip: (_key: unknown, _pos: number, _pan: number, _opts?: { steps?: number; strength?: number; force?: boolean }): void => {},
  /** Open / close the Inspector on an object (px position of the finger). */
  inspect: (_id: number, _kind: number, _xPx: number, _yPx: number): void => {},
  closeInspector: (): void => {},
  /** Show the browser's install prompt (only when ui.installable). */
  install: (): void => {},
};

export function wake(): void {
  ui.activityAt = typeof performance !== 'undefined' ? performance.now() : 0;
}
