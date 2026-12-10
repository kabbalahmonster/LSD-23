/**
 * World starting values (22-input-and-physics-spec.md). Every number here is a starting value:
 * tune by ear, eye and finger, then update 22 and the build log. Spec-given values are marked (22);
 * the rest were chosen where the spec is silent.
 */
export const T = {
  /** Release speed below which a Mass parks: 300 px/s × 0.002 su/px (22). */
  parkSpeed: 0.6,
  /** Mass gravity softening: minimum distance (22). */
  soften: 0.02,
  /** Mass radius range while charging (22). */
  massMinR: 0.02,
  massMaxR: 0.14,
  /** Fused Masses may grow past a charged one, up to this. */
  fuseMaxR: 0.2,
  /** Void: pull reaches radius × 3 (22); core = radius × voidCore; pull accel = voidK × r² / d². */
  voidPullMul: 3,
  voidCore: 0.3,
  voidK: 6,
  voidMaxR: 0.1,
  voidMinR: 0.02,
  /** Void duck reaches radius × 4, up to 12 dB at the core (22). */
  voidDuckMul: 4,
  voidDuckDb: 12,
  /** DAC pages per Void (22: 6) and pages per swallow. */
  rimPages: 6,
  rimPagesPerSwallow: 2,
  /**
   * Viscosity 1 → velocity damping rate in 1/s. Was 3: at House's 0.35 a throw lost 65 % of its speed
   * each second and stopped within a couple of seconds. 0.6 (owner, 2026-12-10: "it should continue in
   * motion"): at 0.35 a throw keeps over 80 % per second; Ambient's 0.9 still settles.
   */
  viscosityK: 0.6,
  /** Sparks. */
  sparkRadius: 0.006,
  sparkAudiblePerFlick: 3, // (22)
  sparkSpread: 0.35, // radians either side
  sparkSpeedJitter: 0.3,
  /** Ring capture spring time constant (s). */
  captureTau: 0.06,
  /** Collisions (22). */
  impulseNorm: 0.03,
  knockLoose: 0.6,
  fuseSpeed: 0.1,
  splitSpeed: 1.5,
  splitMinR: 0.05,
  splitA: 0.7,
  /**
   * Annihilation (owner, 2026-12-10): a Mass–Mass impact at relative speed ≥ annihilateSpeed su/s
   * (× annihilateLocked at Locked, × annihilateFeral at Feral) destroys the smaller Mass; both die when
   * the bigger is within annihilateBothRatio of the smaller's mass and the speed is ≥ annihilateBothMul ×
   * the threshold. The wreck throws up to annihilateSparks audible Sparks at annihilateSparkSpeed × the
   * impact speed (only into free population room).
   */
  annihilateSpeed: 2.5,
  annihilateLocked: 1.3,
  annihilateFeral: 0.7,
  annihilateBothRatio: 1.5,
  annihilateBothMul: 1.4,
  annihilateSparks: 3,
  annihilateSparkSpeed: 0.35,
  /** Reflect walls give back at least this much speed (Elasticity still sets Mass–Mass restitution). */
  edgeRestitution: 0.85,
  /** Pulses (22). */
  reflectGain: 0.6,
  pulseMaxBars: 4,
  pulseMinStrength: 0.05,
  pulseFarStrength: 0.2,
  /** Pulsar core radius (22). */
  pulsarCore: 0.025,
  /** Cooling half-lives at Heat 0.5 in seconds (22), String after 16 bars without a pluck (silent → 8 s). */
  hlSpark: 0.5,
  hlStream: 4,
  hlMass: 30,
  hlString: 8,
  hlVoid: 60,
  stringPluckBars: 16,
  strikeWarm: 0.2,
  deathTemp: 0.05,
  /** Strike glow decay (s). */
  glowTau: 0.15,
  /** Kick shove: ≤ 0.1 su/s (23), falling as 1 / (1 + (d / shoveFalloff)²). */
  shoveMax: 0.1,
  shoveFalloff: 0.3,
  /** Big Crunch. Free matter: accel (a0 + a1·t) × (0.5 + Crunch macro) toward centre, plus damping. */
  crunchA0: 0.6,
  crunchA1: 1.2,
  crunchDamp: 1.5,
  /** Fixed matter: position = home × (1 − mix), mix → crunchMixMax with time constant crunchMixTau. */
  crunchMixMax: 0.95,
  crunchMixTau: 1.2,
  /**
   * The Bang (owner, 2026-12-10: "collision and explosion"). Free matter is thrown outward at
   * bangSpeed × (0.5 + Crunch macro) su/s, then a drag of bangDrag 1/s runs for the bar, so it bursts
   * about speed / drag su and settles. Fixed matter (parked, Pulsars, Strings, Voids) springs from where
   * it was back home over the bar: e(k) = exp(−ζk)·cos(ωk), ω = π / (2 × bangHomeAt), ζ = bangZeta0 −
   * bangZetaCrunch × Crunch, faded to exactly home over the bar's last quarter, so it overshoots
   * outward past home and rings back.
   */
  bangSpeed: 4,
  bangDrag: 2,
  bangHomeAt: 0.2,
  bangZeta0: 3,
  bangZetaCrunch: 1.5,
  /** While crunching, contacts closing slower than this (su/s) are resolved silently (a resting pile doesn't buzz). */
  crunchContactMin: 0.08,
  /** Beat steering (22). */
  steerLookahead: 0.12,
  steerWindow: 0.04,
  steerMax: 0.05,
  /** Orbit tuning (22): ≤ 2 % speed per bar; parent gravity within ±50 %. */
  orbitRatePerBar: 0.02,
  orbitGMin: 0.5,
  orbitGMax: 1.5,
  orbitLockLog2: 0.01,
  /** String vibration decay τ = a + b × elasticity (s); visual vibration rate (Hz). */
  stringTauA: 0.3,
  stringTauB: 2.7,
  stringVisHz: 12,
  /** Panic sweep speed from the centre (su/s); fade after dying (s). */
  panicSpeed: 1.5,
  fadeS: 0.3,
  /** Hold double-press window (s). */
  holdDouble: 0.4,
  /** Streams: minimum point spacing (su) and drift damping (1/s). */
  streamMinStep: 0.008,
  streamDamp: 1,
  streamWidth: 0.012,
  /** How far before a step an Intent's contact time may be honoured in events (s). */
  maxLateS: 0.25,
  /** First-touch Pulse suppresses a duplicate createPulse within this window (s) and distance (su). */
  firstPulseDedupeS: 0.5,
  firstPulseDedupeSu: 0.05,
  /** Safety: no velocity (input or integrated) exceeds this, in su/s. */
  maxSpeed: 20,
  /** Rim memory leaks back for this many bars after the last swallow (22), then empties. */
  rimLeakBars: 2,
  /** Self-demonstrating Laws (06): test Spark inset from the top (su), velocity (su/s), min gap (s). */
  lawDemoInset: 0.04,
  lawDemoVx: 0.25,
  lawDemoVy: 0.15,
  lawDemoMinS: 0.4,
  /** Soft edge hit strength when a moving wall pushes matter in. */
  resizeHit: 0.1,
} as const;
