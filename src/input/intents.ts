/**
 * Writes Intents into the `intents` ring (layout IF) and Contact Ticks into the `touch` ring
 * (layout TF). One instance per page: pointer, keys and UI all share it, so the rings keep a
 * single producer (the main thread).
 *
 * Navigable space (26, N1; rule 2): with a `camera` set, every Intent's screen-su payload is moved into world su
 * through it (src/core/view.ts intentToWorld) here, on the main thread, before it leaves. Senders keep speaking
 * screen su. While the field is closed the camera is Home and nothing is touched (exact identity).
 */
import { IF, INTENT_SLOT, TF, CK, Intent } from '../core/protocol';
import { Source } from '../core/types';
import type { SpscRing, SharedBlock } from '../core/channels';
import { panFromX } from '../core/units';
import type { CameraState } from '../core/camera';
import { intentToWorld } from '../core/view';

export class IntentWriter {
  /** Records dropped because a ring was full. */
  dropped = 0;
  /**
   * The energy new Streams get (27: ENERGY key, V). Every beginStream from this page (touch, keys, gamepad, MIDI)
   * goes through `write`, which stamps it into p2 unless the sender gave one.
   */
  streamEnergy = 0;
  /** The live camera (26, N1): payloads leave in world su. Null (labs, tests): screen su = world su, as before. */
  camera: CameraState | null = null;
  private handle = 0;
  private camPayload = [0, 0, 0, 0, 0, 0];

  constructor(
    private intents: SpscRing,
    private touch: SpscRing | null,
    private clock: SharedBlock | null,
  ) {}

  /** Audio frame now, or −1 before audio runs ("as soon as possible"). */
  now(): number {
    if (!this.clock) return -1;
    const f = this.clock.load(CK.frame);
    return f > 0 ? f : -1;
  }

  nextHandle = (): number => {
    this.handle = (this.handle + 1) & 0xfffff;
    if (this.handle === 0) this.handle = 1;
    return this.handle;
  };

  /** Push one Intent. Payload p0..p11. */
  send(code: number, handle: number, ...payload: number[]): boolean {
    return this.write(code, handle, payload[0] ?? 0, payload[1] ?? 0, payload[2] ?? 0, payload[3] ?? 0, payload[4] ?? 0, payload[5] ?? 0);
  }

  /** Allocation-free push of up to six payload fields. */
  write(code: number, handle: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0): boolean {
    const o = this.intents.beginWrite();
    if (o < 0) {
      this.dropped++;
      return false;
    }
    const r = this.intents.data;
    r[o + IF.type] = code;
    r[o + IF.time] = this.now();
    r[o + IF.source] = Source.Player;
    r[o + IF.handle] = handle;
    const p = o + IF.p0;
    if (code === Intent.beginStream && c === 0) c = this.streamEnergy;
    const cam = this.camera;
    if (cam && cam.tiles > 1) {
      const q = this.camPayload;
      q[0] = a;
      q[1] = b;
      q[2] = c;
      q[3] = d;
      q[4] = e;
      q[5] = f;
      intentToWorld(code, q, cam);
      a = q[0];
      b = q[1];
      c = q[2];
      d = q[3];
      e = q[4];
      f = q[5];
    }
    r[p] = a;
    r[p + 1] = b;
    r[p + 2] = c;
    r[p + 3] = d;
    r[p + 4] = e;
    r[p + 5] = f;
    for (let i = IF.p0 + 6; i < INTENT_SLOT; i++) r[o + i] = 0;
    this.intents.commitWrite();
    return true;
  }

  /**
   * Contact Tick straight to the audio thread (bypasses the Sim). `kind`: 0 down, 1 refused, 2 up.
   * Pan from the su x position and world size.
   */
  tick(strength: number, xSu: number, worldW: number, worldH: number, kind = 0): boolean {
    if (!this.touch) return false;
    const o = this.touch.beginWrite();
    if (o < 0) {
      this.dropped++;
      return false;
    }
    const r = this.touch.data;
    r[o + TF.strength] = strength;
    r[o + TF.pan] = panFromX(xSu, worldW, worldH);
    r[o + TF.kind] = kind;
    r[o + TF.reserved] = 0;
    this.touch.commitWrite();
    return true;
  }
}
