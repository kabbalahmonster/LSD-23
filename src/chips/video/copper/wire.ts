/**
 * Tin Whisker + Copper (15 §The Cross-Bus: "the one-bit audio line flips raster colours").
 *
 * Tin Whisker taps its wire into a ring in scratch, one bit per line (src/data/cross-bus.ts). Each frame Copper lays the
 * newest bits down the screen, oldest at the top, like a beam that drew the last frame's worth of the wire, and every
 * line where the wire was high has its lit writes XORed with the program's wire mask. The 23 writes don't change: the
 * same registers are written, in other colours. Black stays black, so silence and Voids are untouched.
 *
 * One way only: Copper reads the ring and writes nothing to Working Memory (rule 5). It reads the ring only while
 *   - a seated sound chip (the Chip Report's chipA / chipB) has a `write` row for Copper in the Cross-Bus table, and
 *   - the ring says it's open (its magic byte) and its head has moved within the last WIRE_STALE seconds,
 * so a chip that was swapped out, a fallback copy of memory, or Corruption poking a still ring shows nothing. Any byte
 * value is a valid bit pattern and the head is clamped into the ring, so the decoder is safe for all of memory.
 * Allocation-free.
 */
import { RH } from '../../../core/protocol';
import { VideoChipId } from '../../../core/types';
import { crossBusFor, CROSS_WIRE_DATA, CROSS_WIRE_MAGIC, type CrossBusLink } from '../../../data/cross-bus';
import type { VideoFrame } from '../types';

/** The most lines the wire covers (the picture is 240 on the short side; a tall phone has ~520). */
export const WIRE_MAX_LINES = 1024;
/** A head that hasn't moved for this long means nobody is writing: the wire is off. */
export const WIRE_STALE = 0.25;
/** Reduced motion: the stripes are re-read at this rate instead of every frame. */
const REDUCED_HZ = 10;

export class CopperWire {
  /** 1 where the wire was high on that line (top line first), for `lines` lines; 0 beyond. */
  readonly bits = new Uint8Array(WIRE_MAX_LINES);
  /** True while the wire is live and drawn this frame. */
  on = false;
  /** Lines with the wire high this frame (tests, stats). */
  high = 0;
  private lastHead = -1;
  private lastAt = -1;
  private movedWall = -1e9;
  private lastRead = -1e9;

  /** Read the ring for this frame. Returns whether the wire is on (bits are valid for `lines` lines). */
  read(f: VideoFrame, lines: number): boolean {
    const link = this.link(f);
    const mem = f.memory;
    if (!link || !mem || link.end > mem.length || link.end - link.start <= CROSS_WIRE_DATA || mem[link.start] !== CROSS_WIRE_MAGIC) return this.off();
    const at = link.start;
    const len = Math.min(link.end - at, 256);
    const raw = mem[at + 1];
    const head = raw >= CROSS_WIRE_DATA && raw < len ? raw : CROSS_WIRE_DATA;
    // Liveness: the head has to move. The first look at a ring is old news (it may have been left by a chip long gone).
    if (at !== this.lastAt) {
      this.lastAt = at;
      this.lastHead = head;
      this.movedWall = -1e9;
    } else if (head !== this.lastHead) {
      this.lastHead = head;
      this.movedWall = f.wall;
    }
    if (!(f.wall - this.movedWall < WIRE_STALE)) return this.off();
    if (f.reducedMotion && this.on && f.wall - this.lastRead < 1 / REDUCED_HZ && f.wall >= this.lastRead) return true;
    this.lastRead = f.wall;
    const ring = len - CROSS_WIRE_DATA;
    const L = Math.min(Math.max(0, lines | 0), WIRE_MAX_LINES, ring * 8);
    const newest = head - CROSS_WIRE_DATA - 1; // the last full byte written, as a ring index (may be −1)
    let high = 0;
    for (let l = 0; l < L; l++) {
      const j = L - 1 - l; // bits back from the newest
      let bi = (newest - (j >> 3)) % ring;
      if (bi < 0) bi += ring;
      const b = (mem[at + CROSS_WIRE_DATA + bi] >> (7 - (j & 7))) & 1;
      this.bits[l] = b;
      high += b;
    }
    for (let l = L; l < lines && l < WIRE_MAX_LINES; l++) this.bits[l] = 0;
    this.high = high;
    this.on = true;
    return true;
  }

  /** The seated sound chip's `write` link to Copper, if any (data: a row in src/data/cross-bus.ts). */
  private link(f: VideoFrame): CrossBusLink | null {
    const r = f.report;
    if (!r) return null;
    for (let k = 0; k < 2; k++) {
      const id = r[k === 0 ? RH.chipA : RH.chipB];
      if (!(id >= 0)) continue;
      const l = this.lookup(k, id);
      if (l) return l;
    }
    return null;
  }

  /** The table lookup, remembered per socket so a steady frame allocates nothing. */
  private readonly ids = [-2, -2];
  private readonly links: (CrossBusLink | null)[] = [null, null];
  private lookup(socket: number, id: number): CrossBusLink | null {
    if (this.ids[socket] !== id) {
      this.ids[socket] = id;
      const l = crossBusFor(id, VideoChipId.Copper);
      this.links[socket] = l && l.kind === 'write' && l.start >= 0 ? l : null;
    }
    return this.links[socket];
  }

  private off(): boolean {
    if (this.on) this.bits.fill(0);
    this.on = false;
    this.high = 0;
    return false;
  }
}
