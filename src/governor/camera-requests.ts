/**
 * The listener is the camera (26 "Sound", N1). Socket requests pass through here after the Governor: Strikes and
 * Sustains get a pan relative to the camera and a distance gain, from the sounding body's position in the World.
 * Everything else passes straight through. The Governor's own logic (density, Leash, Keeper) never sees the camera.
 *
 * Grown from the N0 lab's CameraRequests (experiments/N-camera/sim-worker.ts), with three changes:
 *  - An exact identity while the field is closed and the camera at Home (the same arguments, untouched), so every
 *    golden render and today's sound are bit-for-bit unchanged.
 *  - Bodiless voices (UI blips, the Wake Chord, the Bang's hits: anything with no body in the World) keep the
 *    Governor's pan and level. They belong to the player's screen, not to a place in the field, so they're never
 *    faded by distance (the lab placed them at Home, which would fade a UI blip while the player looks elsewhere).
 *  - Held voices are kept in a reused pool (no allocation per Sustain once a voice is known).
 *
 * Level path: a Strike's distance gain scales its strength (as in the lab); a Sustain's scales its level. Strength is
 * the only per-voice level a Strike carries (role-bus levels are shared by every voice of a role), so it's the
 * honest path; it also makes far strikes a touch softer in timbre on chips that brighten with strength, which suits
 * distance. Beyond earshot (gain 0) a Strike is dropped: still simulated, its unit still claimed, just silent.
 */
import type { RequestWriter } from '../core/sim-contract';
import type { Role, Tier } from '../core/types';
import { HOME_CAMERA, atHome, placeSound, type CameraState } from '../core/camera';

interface Held {
  hz: number;
  level: number;
  harsh: number;
  pan: number;
  glide: number | undefined;
}

/** Where a voice's body is in the World (world su), or undefined for a bodiless voice. */
export type VoicePosition = (id: number) => { x: number; y: number } | undefined;

export class CameraRequests implements RequestWriter {
  /** The camera as last decoded (readCamera writes into it). Starts at Home with the field closed. */
  readonly cam: CameraState = { ...HOME_CAMERA };
  private held = new Map<number, Held>();
  private spare: Held[] = [];
  private out: [number, number] = [0, 1];
  /** Last camera the held voices were placed for (so a refresh only happens when it really moved). */
  private lastX = 0;
  private lastY = 0;
  private lastZoom = 1;
  private lastTiles = 1;

  constructor(
    private inner: RequestWriter,
    private pos: VoicePosition,
  ) {}

  /** True when nothing is placed: the field is closed and the camera at Home (today's world exactly). */
  get identity(): boolean {
    return this.cam.tiles <= 1 && atHome(this.cam);
  }

  /** Pan and gain for a body at (x, y); writes `out`. */
  private place(x: number, y: number): [number, number] {
    return placeSound(x, y, this.cam, this.out);
  }

  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket?: number): void {
    this.inner.claim(time, id, tier, priority, role, keeper, visitor, socket);
  }

  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul?: number, attackSoft?: number): void {
    const b = this.identity ? undefined : this.pos(id);
    if (!b) {
      this.inner.strike(time, id, role, pitchHz, strength, pan, echo, decayMul, attackSoft);
      return;
    }
    const [p, g] = this.place(b.x, b.y);
    if (g <= 0) return; // beyond earshot
    this.inner.strike(time, id, role, pitchHz, strength * g, p, echo, decayMul, attackSoft);
  }

  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide?: number): void {
    const b = this.pos(id);
    if (b) this.remember(id, pitchHz, level, harshness, pan, glide);
    if (!b || this.identity) {
      this.inner.sustain(time, id, pitchHz, level, harshness, pan, glide);
      return;
    }
    const [p, g] = this.place(b.x, b.y);
    this.inner.sustain(time, id, pitchHz, level * g, harshness, p, glide);
  }

  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void {
    this.inner.couple(time, idA, idB, depth, durationS);
  }

  release(time: number, id: number): void {
    this.forget(id);
    this.inner.release(time, id);
  }

  setLevel(time: number, roleBus: number, level: number, muted: boolean): void {
    this.inner.setLevel(time, roleBus, level, muted);
  }

  system(time: number, op: number, id: number, ...fields: number[]): void {
    this.inner.system(time, op, id, ...fields);
  }

  /** Voices held now (tests, diagnostics). */
  get heldCount(): number {
    return this.held.size;
  }

  /** Did the camera move since the held voices were last placed? */
  get moved(): boolean {
    const c = this.cam;
    return c.x !== this.lastX || c.y !== this.lastY || c.zoom !== this.lastZoom || c.tiles !== this.lastTiles;
  }

  /**
   * The camera moved: held voices follow it (re-pan, re-gain) at `time`. Back at Home with the field closed, they get
   * the Governor's own values again. Voices whose body has gone are forgotten.
   */
  refresh(time: number): void {
    const c = this.cam;
    this.lastX = c.x;
    this.lastY = c.y;
    this.lastZoom = c.zoom;
    this.lastTiles = c.tiles;
    const id0 = this.identity;
    for (const [id, h] of this.held) {
      const b = this.pos(id);
      if (!b) {
        this.forget(id);
        continue;
      }
      if (id0) {
        this.inner.sustain(time, id, h.hz, h.level, h.harsh, h.pan, h.glide);
        continue;
      }
      const [p, g] = this.place(b.x, b.y);
      this.inner.sustain(time, id, h.hz, h.level * g, h.harsh, p, h.glide);
    }
  }

  private remember(id: number, hz: number, level: number, harsh: number, pan: number, glide: number | undefined): void {
    let h = this.held.get(id);
    if (!h) {
      h = this.spare.pop() ?? { hz: 0, level: 0, harsh: 0, pan: 0, glide: undefined };
      this.held.set(id, h);
    }
    h.hz = hz;
    h.level = level;
    h.harsh = harsh;
    h.pan = pan;
    h.glide = glide;
  }

  private forget(id: number): void {
    const h = this.held.get(id);
    if (!h) return;
    this.held.delete(id);
    this.spare.push(h);
  }
}
