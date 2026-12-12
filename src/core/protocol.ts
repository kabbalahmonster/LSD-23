/**
 * Binary record layouts for every cross-thread channel (design/20-system-spec.md §2, 21-data-model.md).
 * All channels carry Float64 records so sample times stay exact.
 *
 * OWNERSHIP: cross-module contract. Append new codes/fields; never renumber.
 */

// ───────────────────────────── Intents (Main → Sim) ─────────────────────────────
/** Intent record: 16 × f64. */
export const INTENT_SLOT = 16;
/** Field offsets common to every Intent. */
export const IF = {
  type: 0,
  /** Sample time the Intent was made (audio clock). −1 = "as soon as possible". */
  time: 1,
  /** Source: 0 player, 1..23 Ghost, 100+ Visitor (see Source). */
  source: 2,
  /** Gesture handle: groups begin/grow/end Intents of one gesture (per source, wraps). */
  handle: 3,
  /** Payload starts here: p0..p11 = fields 4..15. */
  p0: 4,
} as const;

/**
 * Intent codes and their payload (p0.. = IF.p0 + n). Positions in su.
 * Comments list payload fields in order.
 */
export const Intent = {
  createPulse: 1, // x, y, strength
  createSparks: 2, // x, y, vx, vy, count
  beginMass: 3, // x, y, radius
  growMass: 4, // x, y, radius
  releaseMass: 5, // x, y, radius, vx, vy (su/s), parkNoSnap(0/1)
  beginStream: 6, // x, y, energy (Energy code, 27; 0 / missing = Plasma — additive, Session 7)
  extendStream: 7, // x, y
  endStream: 8, // x, y
  createPulsar: 9, // x, y, rateIndex (−1 = default)
  createString: 10, // x1, y1, x2, y2
  beginVoid: 11, // x, y, radius
  growVoid: 12, // x, y, radius
  endVoid: 13, // x, y, radius
  strikeObject: 14, // objectId, strength
  moveObject: 15, // objectId, x, y, part (0 whole, 1 end A, 2 end B)
  releaseObject: 16, // objectId, x, y, vx, vy, noSnap(0/1)
  setObjectValue: 17, // objectId, field, value  (field: 0 rate index, 1 rate trim, 2 mass radius, 3 tension, 4 flag set, 5 flag clear, 6 timbre/patch slot 0..7, 7 Pulsar 16-step fire mask)
  deleteObject: 18, // objectId, vx, vy (fling velocity, for farewell)
  beginCrunch: 19,
  releaseCrunch: 20,
  hold: 21, // (double-press is a second hold within 400 ms → full stop)
  releaseHold: 22,
  panic: 23,
  reseat: 24,
  setMacro: 25, // macroId, value (0..1)
  setLaw: 26, // lawId, value
  setLevel: 27, // roleOrGhost (0..9 role, 100+n ghost n), level 0..1
  setMute: 28, // roleOrGhost / kind group (200+kind), muted 0/1
  abductObject: 29, // visitorId, objectId, x, y
  returnObject: 30, // visitorId, objectId, x, y
  installChip: 31, // socket (0 sound A, 1 sound B, 2 video), chipId, socket 1 only: optional split (units on socket A, 1..22)
  loadDimension: 32, // slot (1..23)
  setThresholdPair: 33, // slotA, slotB
  roll: 34, // scope: 0 all, 1 scale, 2 kit, 3 laws, 4 chip, 5 undo the last roll
  captureBars: 35, // bars (Capture length), mode (0 past/Always-On, 1 arm next, 2 cancel)
  /** Moving a Stream provisional/visual-only: not sent; recogniser draws it locally. */
  cancelGesture: 36, // handle
  /** Direct "contact": a touch happened at (x, y) — for the `contact` event and the 24th pip. */
  contact: 37, // x, y, down(1)/up(0), pointerId
  setTempo: 38, // bpm
  setSwing: 39, // swing %
  setKey: 40, // key 0..11, scale index
  undoOracle: 41,
  setSetting: 42, // settingId, value  (non-Cartridge settings that the Sim needs, e.g. reduced motion)
  dialPulsar: 43, // objectId, steps (+/-)
  stopAll: 44, // full stop (double Hold)
  oneFingerArm: 45, // 1 String, 2 Void
  /** A control made a small in-key chip sound (06 "controls that sound"): degree (signed), strength 0..1, pan. Costs no player units. */
  uiBlip: 46,
  /** Restore non-matter Cartridge state (laws, macros, tempo, key, levels, mutes, dimension slot). Fields come via the 'restoreState' worker message; this Intent is reserved. */
  restoreState: 47,
  /** Chip panel Stress button: 1 held (damage at stage 3's rate whatever the Strangeness), 0 released. */
  stress: 48,
  /** Dimensions panel Visitor cast: visitorType (0..8, order of 12-visitors.md), enabled 0/1. */
  setVisitorEnabled: 49,
  /** Flight Plan edit: index, slot (1..23, 0 = delete step), bars. */
  setFlightPlanStep: 50,
  /** Flight Plan transport: 0 stop, 1 play once, 2 play looping, 3 clear. */
  flightPlanControl: 51,
  /** Pin a chip across Dimension changes: socket (0/1 sound, 2 video), pinned 0/1. */
  pinChip: 52,
  /** Kit select for the installed sound chip: kit index 0..2. */
  setKit: 53,
  /** Ghost control: ghostId, op (0 mute, 1 unmute, 2 delete), value. */
  ghostControl: 54, // ghost id 1..23, op (0 mute, 1 unmute, 2 delete, 3 level=value)
  /** Chip panel edit, a legitimate Working Memory write: address (a sound chip's own tables only), byte. */
  chipEdit: 55,
  /**
   * Inspector on a Visitor: body id, op (0 toggle pin, 1 new seed). A pinned Visitor shows Flag.Immortal and doesn't leave by itself.
   * Surveyor markers (player only): op 2 grab (step), op 3 drop (step, x, y su), op 4 cancel (step). Session 6, additive.
   */
  visitorControl: 56,
  /** Stream energy (27, D60): objectId (a Stream), energy (Energy code). Inspector ENERGY item. Additive, Session 7. */
  setEnergy: 57,
  /**
   * Navigable space (26, D58, N1): the field's tiles per side, 1 (closed, today's world) or FIELD_TILES (open).
   * Sent by the main thread when the player first navigates, or when a Cartridge with an open field loads. The
   * World's bounds become tiles × the home screen, centred on it; matter isn't moved. Additive, Session 8.
   */
  setField: 58,
} as const;
export type IntentCode = (typeof Intent)[keyof typeof Intent];

// ─────────────────────────── Socket requests (Sim → Audio) ───────────────────────────
/** Note-ring record: 12 × f64. */
export const REQ_SLOT = 12;
export const RF = {
  op: 0,
  /** Exact sample time it should take effect. Late requests play immediately. */
  time: 1,
  id: 2,
  /** Fields a..i = 3..11 */
  a: 3,
} as const;

/** Socket agreement ops (21-data-model.md) plus socket-level system ops. */
export const Op = {
  claim: 1, // id, tier, priority, role, keeper(0/1), owner (0 player, 1 visitor), patch slot (0..7, −1 role default)
  strike: 2, // id, role, pitchHz, strength 0..1, pan −1..1, echo 0/1, decayMul, attackSoft 0..1
  sustain: 3, // id, pitchHz, level 0..1, harshness 0..1, pan, glide (s)
  couple: 4, // idA, idB, depth 0..1, durationS
  release: 5, // id
  setLevel: 6, // (id unused) roleBus, level 0..1, muted 0/1
  // —— socket-level (not chip) ops ——
  setCrunch: 20, // value 0..1
  setVolume: 21, // value 0..1 (master volume from settings)
  setSpeakerVoicing: 22, // mode 0 off, 1 on
  duck: 23, // role (−1 = all non-kick), dB (≤ 0), timeS (ramp)
  kickPump: 24, // (reserved: bus already pumps from kick role energy)
  installChip: 25, // socket (0/1), chipId, splitUnits (units for socket 0 when 2 chips), boot-chime root Hz (optional)
  holdAll: 26, // 1 freeze (decays still run), 0 resume
  fadeAll: 27, // seconds (full stop / panic); a negative value cancels a fade in progress
  captureVoid: 28, // voidId, role bus to capture, page start, page count
  playDac: 29, // id, page start, page count, rate Hz, level (on a live id: plays through that voice)
  reset: 30, // full chip reset (Reseat)
  wake: 31, // Wake Chord: rootHz, chord type (0 major, 1 minor), level
  tickBrightness: 32, // value 0..255 (Contact Tick shaping supplied by chip descriptor; override)
  setTempoInfo: 33, // bpm, beatsPerBar (lets tick-locked chip effects follow tempo)
  stress: 34, // 1 on (all 23 units active), 0 off — diagnostic stress mode
  setPaletteDelta: 35, // reserved for Shared Zone timbre offset refresh
  setKit: 36, // socket (0/1), kit index 0..2
  dejaVu: 37, // bar length in samples (≤ 0 = one bar), level — replay the last bar of sound for one bar
  busTone: 38, // master low-pass cutoff Hz (≥ 20000 = open), glide seconds (Slow Epoch filter drift)
  bangHold: 39, // seconds: the Auto-Engineer's voice-count gain may rise but not fall for this long (the Bang lands at full size); the limiter still follows
} as const;
export type OpCode = (typeof Op)[keyof typeof Op];

// ─────────────────────────── Contact Ticks (Main → Audio) ───────────────────────────
/** Touch-ring record: 4 × f64. */
export const TOUCH_SLOT = 4;
export const TF = { strength: 0, pan: 1, kind: 2 /* 0 down, 1 refused (dull tick), 2 up */, reserved: 3 } as const;

// ─────────────────────────── Touch state (Main → Render) ───────────────────────────
export const TOUCH_STATE_MAX = 10;
/** Header 4, then 8 per pointer. */
export const TOUCH_STATE_SIZE = 4 + TOUCH_STATE_MAX * 8;
export const TS = {
  seq: 0,
  count: 1,
  perfMs: 2,
  base: 4,
  stride: 8,
  // per pointer offsets:
  id: 0,
  x: 1, // su
  y: 2, // su
  downMs: 3, // performance time of press
  state: 4, // 0 pending, 1 moving, 2 charging, 3 two-finger, 4 dragging object, 5 dial, 6 crunch
  pressure: 5,
  radius: 6, // provisional radius (Mass charge) in su
  targetId: 7, // grabbed object id or −1
} as const;

// ─────────────────────────── Flash / world event ring (Sim → Render, Sim → Main) ───────────────────────────
/** Event record: 10 × f64. */
export const EVT_SLOT = 10;
export const EF = { type: 0, time: 1, x: 2, y: 3, strength: 4, id: 5, role: 6, kind: 7, a: 8, b: 9 } as const;
export const Evt = {
  strike: 1, // id struck, strength, role; a = pulse id; b = echo
  pulsarFire: 2, // id pulsar, a = step, b = 1 kick, 2 snare, 3 both, 0 plain ring
  collision: 3, // id A, a = id B, strength = normalised impulse
  edgeHit: 4, // id, a = edge (0 L,1 R,2 B,3 T), strength
  fuse: 5, // id result, a = id absorbed
  split: 6, // id A, a = id B
  swallow: 7, // id swallowed, a = void id
  crunchStart: 8,
  bang: 9,
  objectBorn: 10, // id, kind
  objectDied: 11, // id, kind
  contact: 12, // x, y
  /** Deferred Flash: the sound of an event lands at `time`. Renderer flashes then. id, role, strength. */
  flash: 13,
  kickShove: 14, // x, y origin, strength (su/s)
  moteReturn: 15, // id (object units left), a = units count
  refused: 16, // population limit refusal: x, y, kind
  holdChanged: 17, // a = 0 running, 1 hold, 2 stopped
  panicSweep: 18, // x, y = centre
  dimensionLoaded: 19, // a = slot
  ghostCaptured: 20, // a = ghost id (0 nothing in the window, −1 all 23 taken), b = bars
  haptic: 21, // a = pattern ms
  pressureStage: 22, // a = stage
  boot: 23, // a = chip id (boot chime/screen on chip swap or reseat)
  fault: 24, // a = code (fault display)
  /** Déjà vu: the last bar replays (sound and light) from `time` for one bar. a = bar length in samples. */
  dejaVu: 25,
  visitorArrive: 26, // id, a = visitor type
  visitorLeave: 27, // id, a = visitor type
  corruptionStage: 28, // a = stage 0..5
  /** Corruption hit a byte: a = address, b = new byte (X-Ray glow; sampled, not every byte). */
  damage: 29,
  ghostEnded: 30, // a = ghost id (deleted)
  flightStep: 31, // a = step index, b = slot
  chipSwapped: 32, // a = socket, b = chip id (lands on a downbeat with a clunk + boot chime)
  abduct: 33, // id visitor, a = object id
  returned: 34, // id visitor, a = object id
  /**
   * Stream energy action (27, D60; additive, Session 7): id = the touched object (−1 for a pool), kind = its kind,
   * a = EnergyAct code, b = the Stream's id. On the WorldEvent: other = the Stream's id, b = act-specific (ground: DAC page).
   */
  energy: 35,
} as const;

/** What a Stream energy did (Evt.energy a). Additive: never renumber. */
export const EnergyAct = {
  arc: 0,
  ignite: 1,
  corrode: 2,
  pool: 3,
  heat: 4,
  burst: 5,
  dissolve: 6,
  burnThrough: 7,
  snap: 8,
  detune: 9,
  charge: 10,
  ground: 11,
  hiss: 12,
  boil: 13,
  merge: 14,
  flee: 15,
  boost: 16,
} as const;

// ─────────────────────────── World snapshot (Sim → Render & Main) ───────────────────────────
export const SNAP_HEADER = 64;
export const OBJ_STRIDE = 16;
export const SNAP_MAX_OBJECTS = 256;
export const SNAP_MAX_STREAM_POINTS = 8 * 64;
/** Offset of the stream point section (x, y pairs). */
export const SNAP_POINTS_BASE = SNAP_HEADER + SNAP_MAX_OBJECTS * OBJ_STRIDE;
/**
 * Stream-energy effects section (27, D60; additive, Session 7), after the stream points. Not matter: bounded
 * pools, drops and Lightning arcs, for the video chips. Times are sample times: age = SH.time − time.
 *   +0 pool count, +1 drop count, +2 arc count, +3 reserved
 *   pools  at FX.pools, FX_POOLS × 4: x, y, radius, birth time
 *   drops  at FX.drops, FX_DROPS × 4: x, y, vy, birth time
 *   arcs   at FX.arcs,  FX_ARCS × 6:  x0, y0, x1, y1, time, strength
 */
export const SNAP_FX_BASE = SNAP_POINTS_BASE + SNAP_MAX_STREAM_POINTS * 2;
export const FX_POOLS = 8;
export const FX_DROPS = 8;
export const FX_ARCS = 12;
export const FX = { poolCount: 0, dropCount: 1, arcCount: 2, pools: 4, drops: 4 + FX_POOLS * 4, arcs: 4 + FX_POOLS * 4 + FX_DROPS * 4 } as const;
export const SNAP_FX_SIZE = FX.arcs + FX_ARCS * 6;
export const SNAP_SIZE = SNAP_FX_BASE + SNAP_FX_SIZE;

export const SH = {
  seq: 0,
  /** Sample time this state describes. */
  time: 1,
  /** Absolute beat at `time`. */
  beat: 2,
  bpm: 3,
  beatsPerBar: 4,
  worldW: 5,
  worldH: 6,
  timeMul: 7,
  leash: 8,
  crunch: 9,
  heat: 10,
  threshold: 11,
  strangeness: 12,
  objectCount: 13,
  pointCount: 14,
  anchorId: 15,
  /** 0 running, 1 hold, 2 stopped. */
  hold: 16,
  /** 0 none, 1 crunching, 2 released (falling to downbeat), 3 bang just happened. */
  crunchPhase: 17,
  bangTime: 18,
  dimension: 19,
  /** Sample time of bar 1 beat 0, or −1 before first touch. */
  originTime: 20,
  started: 21,
  swing: 22,
  key: 23,
  scale: 24,
  tideRoot: 25, // semitone offset of current Tide root
  gravity: 26,
  gravityStrength: 27,
  edges: 28,
  reflections: 29,
  viscosity: 30,
  elasticity: 31,
  interference: 32,
  ghostCount: 33,
  /** Capture: 0 idle, 1 armed (waiting for downbeat), 2 recording; a = bars. */
  capture: 34,
  captureBars: 35,
  firstVisit: 36,
  /** Ring capture band width in su for the current Leash. */
  captureBand: 37,
  /** Ring visibility 0..1 from the Leash. */
  ringAlpha: 38,
  sampleRate: 39,
  /** Sample time of the last kick (from Governor schedule), for field shove. */
  lastKickTime: 40,
  visitorCount: 41,
  corruptionStage: 42,
  /** Current sound chip ids (A, B or −1) and video chip id. */
  soundA: 43,
  soundB: 44,
  video: 45,
  ghostMask: 46, // bit n = ghost n active (lower 23 bits)
  oneFingerArm: 47,
  thresholdA: 48,
  thresholdB: 49,
  /** Flight Plan: current step index, or −1 when not playing. */
  flightStep: 50,
  ghostMuteMask: 51,
  kit: 52,
  /** Bit 0 sound A pinned, bit 1 sound B, bit 2 video. */
  pinned: 53,
  dejaVuTime: 54,
  visitorEnabledMask: 55,
  stress: 56,
  /** Sample time the Fake Crash (Phase 4) or other full-screen staged event ends, else 0. */
  stagedUntil: 57,
  /** 1 once the first-visit Saucer has passed (persist in settings with the director's playedS). */
  firstSaucerDone: 58,
  /** The Threshold pair's video chips, as chip id + 1 (0 = no pair, or not published). From the clean records, never live memory. */
  thresholdChipA: 59,
  thresholdChipB: 60,
  /** 1 while Attract Mode runs (Visitor director, 12). */
  attract: 61,
  /** Oracle changes that UNDO can still put back (0 = none). */
  oracleUndo: 62,
  /** PARK law: 1 on, 0 off. */
  park: 63,
} as const;

/** Per-object record (16 × f64), common part. */
export const OF = {
  id: 0,
  kind: 1,
  x: 2,
  y: 3,
  vx: 4,
  vy: 5,
  radius: 6,
  temperature: 7,
  flags: 8,
  /** 0 player, 1..23 ghost, 100+ visitor. */
  owner: 9,
  // kind-specific: e0..e5 = 10..15
  e0: 10,
  e1: 11,
  e2: 12,
  e3: 13,
  e4: 14,
  e5: 15,
} as const;

/**
 * Kind-specific meanings of e0..e5 (offsets from OF.e0).
 *  Pulse:  e0 strength, e1 source Pulsar id (−1), e2 ring kind (0 plain,1 kick,2 snare,3 both, 4 tap), e3 birth time, e4 reflections left
 *          (x, y = origin; radius = current ring radius)
 *  Spark:  e0 life remaining (s)
 *  Mass:   e0 anchor Pulsar id (−1), e1 park distance, e2 spin, e3 orbit parent id (−1), e4 units held (mirror), e5 strike glow 0..1
 *  Stream: e0 first point index in point section, e1 point count, e2 width, e3 units held,
 *          e4 energy (Energy code, 27; additive), e5 sample time of the energy's last beat (Lightning segment, Acid drip; else birth)
 *  Pulsar: e0 rate index, e1 rate trim, e2 phase 0..1 within its cycle, e3 last fire time, e4 last fire step kind (1 K, 2 S, 3 X)
 *  String: e0 x2, e1 y2, e2 tension, e3 vibration amplitude, e4 vibration phase, e5 units held
 *  Void:   e0 core radius, e1 pull radius, e2 rim fill 0..1, e3 last swallow time
 *  Visitor: e0 visitor type, e1 mood, e2 state, e3 target id
 *           (Surveyor: e4 16-step mask, e5 bits 0..15 player-placed markers, bits 16..20 held marker step + 1, 0 none)
 */
export const OE = {
  pulse: { strength: 10, source: 11, ringKind: 12, birth: 13, reflectionsLeft: 14 },
  spark: { life: 10 },
  mass: { anchor: 10, parkDist: 11, spin: 12, orbitParent: 13, units: 14, glow: 15 },
  stream: { first: 10, count: 11, width: 12, units: 13, energy: 14, energyTime: 15 },
  pulsar: { rate: 10, trim: 11, phase: 12, lastFire: 13, lastStep: 14 },
  string: { x2: 10, y2: 11, tension: 12, amp: 13, phase: 14, units: 15 },
  void: { core: 10, pull: 11, rim: 12, lastSwallow: 13 },
  visitor: { type: 10, mood: 11, state: 12, target: 13 },
} as const;

// ─────────────────────────── Chip Report (Audio → Sim, Main, Render) ───────────────────────────
export const REPORT_HEADER = 32;
export const REPORT_UNITS_BASE = 32; // 23 owner ids (−1 = free)
export const REPORT_UNIT_FLAGS_BASE = 56; // 23 flag words
export const REPORT_VOICES_BASE = 80;
export const REPORT_VOICE_STRIDE = 8;
export const REPORT_MAX_VOICES = 48;
export const REPORT_SIZE = REPORT_VOICES_BASE + REPORT_MAX_VOICES * REPORT_VOICE_STRIDE;
export const RH = {
  seq: 0,
  time: 1, // sample time of this tick
  pressure: 2, // 1..4
  pool: 3,
  free: 4,
  waiting: 5,
  peak: 6, // post-limiter peak, linear
  loudness: 7, // short-term loudness estimate (LUFS-ish)
  clipping: 8, // 1 if the limiter is working hard this tick
  lastKickTime: 9, // sample time of the latest kick transient
  noiseOwner: 10, // object id or −1
  dacOwner: 11,
  chipA: 12,
  chipB: 13,
  splitA: 14, // units on socket A
  sampleRate: 15,
  /** Average render time / quantum budget over the last 1,000 quanta (0..1+). */
  load: 16,
  voiceCount: 17,
  /** 1 = SharedArrayBuffer transport, 0 = postMessage fallback. */
  shared: 18,
  gainReduction: 19, // limiter GR in dB (≥ 0)
  peakLoad: 20, // worst quantum load in the window
  stress: 21,
  underruns: 22, // detected late quanta (if measurable)
  tickRate: 23,
  bassEnergy: 24, // 0..1, low-band energy for fluid agitation
  kickLevel: 25, // 0..1 recent kick transient strength
  echoCount: 26,
} as const;
export const UnitFlag = { Keeper: 1, Sharing: 2, Sounding: 4, Visitor: 8, ChipB: 16, Permanent: 32, Suspended: 64 } as const;
export const VF = { id: 0, amp: 1, pitch: 2, harsh: 3, units: 4, sharing: 5, role: 6, tier: 7 } as const;

// ─────────────────────────── Clock block (shared) ───────────────────────────
/**
 * Int32 slots (Atomics):
 *  [0] audio frame at end of last rendered quantum (wraps after ~12 h at 48 kHz — accepted)
 *  [1] seqlock counter for the f64 sync block
 *  [2] audio running (1) / suspended (0)
 *  [3] quanta rendered (diagnostic)
 * Float64 sync block (written by Main, read by Render/Sim):
 *  [0] performance-absolute ms (timeOrigin + now) of the sync point
 *  [1] audible frame at that moment (what's coming out of the speaker)
 *  [2] output latency in frames
 *  [3] sample rate
 */
export const CLOCK_I32 = 8;
export const CLOCK_F64 = 8;
export const CK = { frame: 0, seq: 1, running: 2, quanta: 3 } as const;
export const CKF = { perfMs: 0, audibleFrame: 1, latencyFrames: 2, sampleRate: 3 } as const;
