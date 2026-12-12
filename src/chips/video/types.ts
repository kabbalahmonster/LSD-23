/**
 * The Video Socket agreement (15-hardware-bay.md, 17-video-chips.md, 21-data-model.md §Video chip).
 *
 * Every video chip receives the same inputs: the world's objects and events, the sound chip's report,
 * its palette from Working Memory, the screen's shape and the Crunch level. It returns ONE image
 * (a texture the host owns) that the host hands to Safe Light. Chips never draw to the screen, never
 * see Safe Light, and never send anything back to the Audible World (20 §2: the Visible World only
 * receives).
 *
 * Adding Glyph, Prism, Cathode…: implement `VideoChip`, register a factory in `registry.ts`. The host
 * does not change.
 */
import type { QualityProfile } from '../../render/quality';
import type { Palette } from './palette';
import type { ChipParameter } from '../../audio/socket';

export type ResolutionRule =
  /** Adaptive, up to native (Nebula). */
  | { kind: 'adaptive' }
  /** A fixed pixel count along the short side, scaled up without smoothing (Prism 224, Silt 144…). */
  | { kind: 'short-side'; pixels: number }
  /** Cells across the short side (Glyph: 23). */
  | { kind: 'cells'; cells: number };

export interface VideoTableInfo {
  /** Working Memory range it installs into ($7000–$BFFF video region, or palettes in the Shared Zone). */
  start: number;
  end: number;
  what: string;
}

export interface VideoReportMap {
  pitch: string;
  loudness: string;
  harshness: string;
  kick: string;
  overBudget: string;
}

export interface VideoChipDescriptor {
  /** VideoChipId code (src/core/types.ts). */
  id: number;
  key: string;
  name: string;
  /** Matters for Cartridge versioning. */
  revision: number;
  /** What its 23 are. */
  unitName: string;
  units: 23;
  resolutionRule: ResolutionRule;
  tables: VideoTableInfo[];
  reportMap: VideoReportMap;
  crunchMap: { low: string; high: string };
  touchGuides: boolean;
  /** Relative GPU cost (17: expectations, not measurements). */
  gpu: 'very-low' | 'low' | 'medium' | 'high';
  /**
   * Optional: the chip's own Chip panel controls (D55), one byte each in its own tables, read through its safe decoders.
   * The same shape as a sound chip's parameters; `addr` is absolute. Set in `controls.ts` (VIDEO_CHIP_CONTROLS) too, which
   * is what the panel, the Sim's edit check and Cartridges read, so the list exists without loading a chip.
   */
  controls?: ReadonlyArray<ChipParameter>;
  /** Camera capabilities (26, N1). Omitted: continuous zoom, no rotation. */
  camera?: VideoCameraCaps;
}

/** Screen shape for this frame. */
export interface ScreenInfo {
  /** Drawing buffer size in device pixels (after DPR cap and render scale). */
  pxW: number;
  pxH: number;
  /** World size in su (short side = 1). */
  worldW: number;
  worldH: number;
  /** Drawing-buffer pixels per su. */
  pxPerSu: number;
  /** CSS pixels per su (finger-sized things are specified in CSS px). */
  cssPerSu: number;
  /**
   * The camera (26, N1; additive, Session 8). The host moves the snapshot, events and touches into the view, so
   * worldW/worldH above are the VISIBLE world and every position is relative to the camera centre: a chip that
   * ignores these fields draws the view correctly. They're for what a chip does beyond that: Nebula's fluid follows
   * camX/camY, pixel chips size their pixels from zoom, floors and backdrops scroll. Absent = Home (0, 0, 1×,
   * field closed).
   */
  zoom?: number;
  /** Camera centre, world su. */
  camX?: number;
  camY?: number;
  /** Field size in su (worldW × zoom × tiles when open; the home screen when closed). */
  fieldW?: number;
  fieldH?: number;
}

/** What a video chip can do with the camera (26 "Chips declare what they support"). Data, not code paths. */
export interface VideoCameraCaps {
  /** Zooms the chip settles on when the player lets go (pixel chips: PIXEL_ZOOM_STEPS). Omitted: continuous. */
  zoomSteps?: readonly number[];
  /** Can draw a rotated view (N2). Default false. */
  rotate?: boolean;
}

/** Events whose (audible) time was reached this frame: EVT_SLOT records, protocol layout (EF). */
export interface FiredEvents {
  count: number;
  data: Float64Array<ArrayBufferLike>;
}

/** Finger positions this frame (Touch state layout, TS). */
export interface TouchView {
  count: number;
  /** The touch-state frame: header + TS.stride per pointer. */
  data: Float64Array<ArrayBufferLike>;
  /** Performance-absolute ms now (for press ages). */
  nowMs: number;
}

/** Lookup from object id → voice record offset in the report (or −1). */
export interface VoiceLookup {
  get(id: number): number;
}

/** Everything a chip gets for one frame. Read-only for chips. */
export interface VideoFrame {
  /** Audible sample time now (NaN before audio exists) and the same in seconds. */
  sample: number;
  time: number;
  sampleRate: number;
  /** Seconds since the last frame (wall clock, clamped): only for decoration that isn't world state. */
  dt: number;
  /** Seconds since the renderer started (wall clock). */
  wall: number;
  /** True once a snapshot has arrived. */
  hasWorld: boolean;
  /** The world at the audible time (interpolated). Protocol layout: SH header, OF/OE objects, points. */
  snap: Float64Array;
  /** Latest Chip Report (RH / VF layout), or null before audio. */
  report: Float64Array | null;
  voices: VoiceLookup;
  fired: FiredEvents;
  touches: TouchView;
  /** First-touch ripple (render-local, before audio or the Sim are ready). */
  firstTouch: { active: boolean; x: number; y: number; age: number };
  /** True once anyone has touched (otherwise: the breathing point). */
  touched: boolean;
  palette: Palette;
  screen: ScreenInfo;
  /** Crunch 0..1 (from the snapshot, else the default). */
  crunch: number;
  quality: QualityProfile;
  /** Safe Light on: the chip should already prefer blooms over white-outs (Safe Light still enforces). */
  safeLight: boolean;
  reducedMotion: boolean;
  /** Working Memory bytes (null until the Sim posts memory). */
  memory: Uint8Array | null;
}

/** What the host gives a chip at init. */
export interface VideoChipContext {
  gl: WebGL2RenderingContext;
  /** RGBA16F (or 32F) colour targets are renderable and blendable. */
  floatTargets: boolean;
  /** Float textures can be linearly filtered. */
  floatLinear: boolean;
}

/** The image a chip renders into (owned by the host). */
export interface VideoTarget {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

export interface VideoChipStats {
  /** Units in use of 23 (Nebula: fluid injectors). */
  unitsUsed: number;
  /** Objects that wanted a unit but had to share. */
  sharing: number;
  [k: string]: number;
}

export interface VideoChip {
  readonly descriptor: VideoChipDescriptor;
  /** Create GL resources. Called again after a context restore. */
  init(ctx: VideoChipContext, quality: QualityProfile): void;
  /** Quality level changed (render-size changes arrive through `resize`). */
  setQuality(quality: QualityProfile): void;
  /** Output image size changed (device px). */
  resize(width: number, height: number): void;
  /** Draw the whole image for this frame into `target`. */
  render(frame: VideoFrame, target: VideoTarget): void;
  stats(): VideoChipStats;
  /**
   * Optional boot screen in the chip's own style (chip swap, Reseat, context restore), `u` = 0..1 of
   * the way through. Without one the host draws its generic boot screen. Safe Light still follows.
   */
  renderBoot?(frame: VideoFrame, target: VideoTarget, u: number): void;
  /** Boot screen length in seconds (default 0.6). */
  readonly bootSeconds?: number;
  /** The context was lost: forget GL handles without deleting them. */
  lost(): void;
  dispose(): void;
}

export type VideoChipFactory = () => VideoChip;
