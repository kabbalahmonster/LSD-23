/**
 * Reactive UI state (Svelte 5 runes). Written by bridge.ts from the snapshot / Chip Report, read
 * by the components. The UI never touches audio or physics: it sends Intents through `ui.send`.
 */
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { HoverInfo } from '../input/keys';
import type { InspectTarget } from './inspector';
import type { GhostRow, PlanStep } from './groove';
import type { BootText } from './bay';
import type { Cartridge } from '../storage/cartridge';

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
  /** Bare view (06): everything hidden, only the world. Touches still play it. */
  bare: false,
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
  /** Units on socket A (RH.splitA): 23 with one chip, or a Daughterboard's split. */
  splitA: 23,
  video: 0,
  sampleRate: 48000,

  macros: [0.33, 0.35, 0.5, 0, 0] as number[],
  laws: { gravity: 0, gravityStrength: 1, edges: 0, reflections: 2, viscosity: 0.1, elasticity: 0.6, timeMul: 1, interference: 0, park: 0 },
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
  /** Running as an installed app (display-mode standalone / fullscreen, or iOS home screen). */
  installed: false,
  /** The page is in fullscreen, and whether this browser can do it at all (iPhone Safari can't). */
  fullscreen: false,
  fullscreenAvailable: false,
  /** Full pause (owner, Session 7): world, clock and sound all stopped until resumed. */
  paused: false,
  hold: 0,
  crunchPhase: 0,
  dimension: 1,
  oneFingerArm: 0,
  /** Muted kind groups (Operator Strip). */
  mutes: [false, false, false, false, false, false, false, false] as boolean[],
  roleLevels: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] as number[],
  roleMutes: [false, false, false, false, false, false, false, false, false, false] as boolean[],
  captureBars: 4,

  // ── Session 3: groovebox ──
  /** Ghost list (SH.ghostMask / ghostMuteMask + ghostCaptured bars). */
  ghosts: [] as GhostRow[],
  /** Flight Plan as edited here (the Sim holds the real one), current step (SH.flightStep, −1 idle), transport 0 stop 1 once 2 loop. */
  flight: { steps: [] as PlanStep[], current: -1, mode: 0 },
  /** Threshold pair (SH.thresholdA/B; 0 = unset). */
  thresholdA: 0,
  thresholdB: 0,
  /** The Deck asked the Dimensions panel to start choosing Threshold B (one shot). */
  pickThresholdB: false,
  kit: 0,
  /** Patch slot per matter kind (−1 = own), applied by the Chip panel to every object of the kind. */
  kindPatch: [-1, -1, -1, -1, -1, -1, -1, -1] as number[],
  /** The energy new Streams get (27: ENERGY key, V): 0 Plasma, 1 Fire, 2 Lightning, 3 Acid. Saved in Cartridges. */
  energy: 0,
  /** Bit 0 sound A, bit 1 sound B, bit 2 video (SH.pinned). */
  pinned: 0,
  stress: false,
  /** A chip swap waiting for its downbeat, per socket (chip id, or −1). */
  swapPending: [-1, -1, -1] as number[],
  /** performance.now() of the last seat per socket (the clunk animation). */
  seatedAt: [0, 0, 0] as number[],
  visitorMask: 0x1ff,
  /**
   * Visitor types the cast list can name (bit per type, src/ui/visitor-seen.ts). The Saucer and the Surveyor start set, on
   * purpose: a player has to be able to keep one out before it first turns up (12). The other six read NOT YET SEEN until
   * each first arrives, then stay lit (kept per device). Fnord is never listed.
   */
  visitorSeen: 0b11,
  /** Oracle changes UNDO can still put back (snapshot slot 62). 0 hides the Laws panel's UNDO. */
  oracleUndo: 0,
  corruption: 0,
  /** Boot screen on chip swap / Reseat (never on first launch). `n` retriggers. */
  boot: null as (BootText & { n: number }) | null,
  /** Fault display lines (newest last). */
  faults: [] as { n: number; text: string; at: number }[],
  /** Dice Undo on offer until this performance.now() time. */
  undoUntil: 0,
  recording: false,
  recordStart: 0,
  /** Workbench layout is active (wide landscape + setting), and which panels are docked open. */
  workbench: false,
  docked: [] as PanelId[],
  hover: null as HoverInfo | null,
  settings: { ...DEFAULT_SETTINGS } as Settings,
  hapticsAvailable: false,
  /** MIDI in (src/input/midi.ts): off, waiting (asking, or no device yet), live, absent (no Web MIDI), denied. */
  midiStatus: 'off' as 'off' | 'waiting' | 'live' | 'absent' | 'denied',
  /** Tilt sensor (src/input/tilt.ts): off, waiting, live, absent (no sensor), denied. */
  tiltStatus: 'off' as 'off' | 'waiting' | 'live' | 'absent' | 'denied',
  /** Shake to Reseat sensor (src/app/shake.ts): off, waiting, live, absent (no sensor), denied. */
  shakeStatus: 'off' as 'off' | 'waiting' | 'live' | 'absent' | 'denied',
  /** Strongest motion reading of the last second (m/s²), shown in the Shake to Reseat note. */
  shakePeak: 0,
  /** The rollback slot (ticket #0184): the universe a shared link replaced, if one is kept. */
  rollback: null as { title: string; catalogue: string } | null,

  // ── Navigable space (26, N1) ──
  /** Map mode is lit (MAP key, M): one finger pans, a pinch zooms, a double-tap goes Home; no matter is made. */
  map: false,
  /** The field is open (the player has navigated): 3 × 3 home screens. */
  fieldOpen: false,
  /** The camera is away from Home (centre, 1×): the HOME key shows. */
  camAway: false,
  /** Camera zoom, rounded to 0.01 (the Inspector ring clears zoomed objects). */
  zoom: 1,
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
  setBare: (_on: boolean): void => {},
  /** Show the browser's install prompt (only when ui.installable). */
  install: (): void => {},
  /** Enter or leave fullscreen (needs a user gesture: call from a click). */
  fullscreen: (_on: boolean): void => {},
  /** Full pause: stop the world, the clock and the sound; resume where it left off. */
  pause: (_on: boolean): void => {},
  /** The Dice: roll a scope (0 all … 4 chip); offers Undo once, briefly. */
  roll: (_scope: number): void => {},
  undoRoll: (): void => {},
  /** Cartridges (wired by main through UIDeps). */
  saveCart: async (_title: string): Promise<Cartridge | null> => null,
  loadCart: (_c: Cartridge): void => {},
  /** Audio export. Resolves false when there is no audio engine yet. */
  record: async (_on: boolean): Promise<boolean> => false,
  patchKind: (_kind: number, _slot: number): void => {},
  /** ENERGY key / V (27): cycle the energy for new Streams, with a blip. */
  cycleEnergy: (): void => {},
  /** Set the energy for new Streams (0..3). */
  setEnergy: (_e: number): void => {},
  chipAvailable: (_kind: 'sound' | 'video', _id: number): boolean => _id === 0,
  showFault: (_kind: FaultKind, _detail?: string): void => {},
  /** Swap the rollback slot back in (wired by main). */
  rollback: (): void => {},
  /** Map mode on or off (MAP key; M on desktop). Turning it on opens the field. */
  setMap: (_on: boolean): void => {},
  /** HOME: back to the centre at 1× over half a second. */
  home: (): void => {},
};

/** Is this panel open (single corner panel, or docked on the Workbench)? */
export function panelOpen(id: PanelId): boolean {
  return ui.panel === id || (ui.workbench && ui.docked.includes(id));
}

export function wake(): void {
  ui.activityAt = typeof performance !== 'undefined' ? performance.now() : 0;
}
