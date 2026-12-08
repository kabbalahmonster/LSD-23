/**
 * Gesture numbers from 22-input-and-physics-spec.md. Starting values: tune, then update the spec.
 * Boundaries: a value AT the limit counts as inside it ("within 180 ms" includes 180).
 */
export const G = {
  /** Tap: lift within this many ms … */
  tapMs: 180,
  /** … having moved less than this. Moving this far or more enters Moving. */
  movePx: 12,
  doubleTapMs: 300,
  doubleTapPx: 40,
  /** Moving: lifted within this many ms at ≥ flickPxPerS is a Flick. */
  flickMs: 250,
  flickPxPerS: 800,
  /** Charging starts once a still press outlasts tapMs. */
  massR0: 0.02,
  massR1: 0.14,
  massGrowMs: 1500,
  /** Release under this parks, at or over it throws. */
  throwPxPerS: 300,
  /** Throw velocity scale (su per px). */
  throwSuPerPx: 0.002,
  twoFingerMs: 120,
  /** Pinch: distance shrinks by this fraction or more. */
  pinchShrink: 0.3,
  voidR0: 0.02,
  voidR1: 0.1,
  /** Shrink fraction at which the pinched Void reaches full size. */
  pinchFull: 0.8,
  /** Minimum starting finger distance for a pinch to count (px). */
  pinchMinPx: 24,
  threeFingerMs: 150,
  crunchHoldMs: 300,
  velocityWindowMs: 80,
  hitPadPx: 20,
  hitPadCrowdedPx: 8,
  crowdedCount: 12,
  pulsarCoreSu: 0.025,
  visitorDefaultSu: 0.03,
  stringHitPx: 20,
  stringEndFrac: 0.2,
  dialBandPx: 40,
  dialStepDeg: 45,
  inspectMs: 500,
  deletePxPerS: 1200,
  /** "Heading off-screen": the fling would leave the screen within this time. */
  deleteExitMs: 500,
  /** One-Finger / key Void growth time to full size. */
  voidGrowMs: 1200,
  /** Throttle for grow/extend Intents (px or su change). */
  extendMinPx: 3,
  growMinSu: 0.002,
} as const;
