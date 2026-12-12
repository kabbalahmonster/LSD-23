/**
 * Video memory banks, the Sim's side (28 "Working Memory: video", D61): video tables are installed on seat.
 *
 * The Master ROM keeps every video chip's tables (src/chips/video/tables.ts); the video region holds only the chips
 * the renderer can draw now, in two 10 KB banks. One chip seated: it sits in its home bank. A Threshold crossing
 * with two different chips: both, one per bank (the second at the same offset in the other bank when they share a
 * home bank). Seating writes the factory tables into the ROM image, the Clean Image and Working Memory (a legitimate
 * change, like a sound chip's swap), then the player's control edits for that chip, then names the bank in the
 * directory (`HDR.videoBank`). Healing restores each bank from the Clean Image, so damage always heals (rule 9).
 *
 * Readers on the render side find a chip through the directory (memory/video-banks.ts). The order of writes keeps
 * them safe without a lock: a bank's name is cleared before its tables are rewritten and set only after, so a reader
 * never finds a half-written bank by name; a wanted chip already in a bank stays where it is (a crossing never moves
 * the chip on screen); a chip moving home is written there before its old bank is unnamed, so it always finds a
 * whole copy. The one bank rewritten under a chip that may still be drawn for a frame is the OUTGOING chip's (a swap
 * takes its bank, or the end of a crossing takes it for the chip going home): once its name is cleared that chip
 * reads its factory tables, and a read already in flight across the rewrite gets bytes, which its safe decoder takes
 * like any damage (rule 8), for at most a frame, under the swap's boot screen.
 *
 * Corruption reaches only the banks whose chips are seated (`HDR.videoSeated`, memory/corruption.ts), never a bank left
 * over from the last swap, and never the directory.
 */
import { HDR, MEM_SIZE, VIDEO_BANKS, VIDEO_BANKS_MANAGED, VIDEO_BANK_BYTES, videoAddrIn, videoBankOf } from './map';
import type { WorkingMemory } from './working-memory';
import { videoBankTag } from './video-banks';
import { VIDEO_TABLES } from '../chips/video/tables';

/** The chips that must be in a bank now: the pair of a crossing with two different chips, else the seated one. */
export function videoChipsWanted(video: number, pairA: number, pairB: number, out: number[] = []): number[] {
  out.length = 0;
  const crossing = pairA >= 0 && pairB >= 0 && pairA !== pairB;
  for (const id of crossing ? [pairA, pairB] : [video]) if (id >= 0 && VIDEO_TABLES[id] && !out.includes(id)) out.push(id);
  return out;
}

export class VideoBanks {
  /** Chip id in each bank (−1 none). The Sim's own record; the directory in memory mirrors it. */
  readonly held: [number, number] = [-1, -1];
  /** Banks whose chips are wanted now (bit per bank). */
  seatedMask = 0;
  private readonly want: number[] = [];
  private scratch: Uint8Array | null = null;

  constructor(
    private readonly wm: WorkingMemory,
    /** The player's control edits for a chip, as [home address, byte] (memory/chip-edits.ts). */
    private readonly editsFor: (id: number) => Iterable<readonly [number, number]> = () => [],
  ) {
    // From now on this memory's video banks are managed: a chip no bank names reads its factory tables. Nothing is
    // seated until the first sync, whatever an installer left named.
    this.unname(0);
    this.unname(1);
    this.writeHeader(HDR.videoSeated, VIDEO_BANKS_MANAGED);
  }

  /** The bank holding chip `id` now, or −1. */
  bankOf(id: number): -1 | 0 | 1 {
    return this.held[0] === id && id >= 0 ? 0 : this.held[1] === id && id >= 0 ? 1 : -1;
  }

  /**
   * Called by the Sim every step with what the renderer can draw. Cheap when nothing changed. Returns true if a bank
   * was (re)written.
   */
  sync(video: number, pairA = -1, pairB = -1): boolean {
    const want = videoChipsWanted(video, pairA, pairB, this.want);
    let lock = 0;
    let wrote = false;
    for (const id of want) {
      const b = this.bankOf(id);
      if (b >= 0) lock |= 1 << b;
    }
    for (const id of want) {
      if (this.bankOf(id) >= 0) continue;
      const home = videoBankOf(VIDEO_TABLES[id]!.home);
      const b = !(lock & (1 << home)) ? home : !(lock & (1 << (1 - home))) ? 1 - home : -1;
      if (b < 0) continue;
      this.seat(b as 0 | 1, id);
      lock |= 1 << b;
      wrote = true;
    }
    // A chip away from home goes back once its home bank is free (the end of a crossing), so a chip seated alone is
    // always at its home address: the address its Cartridge edits, its datasheet and the Cross-Bus name.
    for (const id of want) {
      const b = this.bankOf(id);
      if (b === -1) continue;
      const home = videoBankOf(VIDEO_TABLES[id]!.home);
      if (b === home || lock & (1 << home)) continue;
      this.seat(home, id);
      this.unname(b);
      lock = (lock & ~(1 << b)) | (1 << home);
      wrote = true;
    }
    if (lock !== this.seatedMask) {
      this.seatedMask = lock;
      this.writeHeader(HDR.videoSeated, VIDEO_BANKS_MANAGED | lock);
    }
    return wrote;
  }

  /** Write chip `id`'s factory tables and its edits into bank `b`, then name the bank. */
  private seat(b: 0 | 1, id: number): void {
    const t = VIDEO_TABLES[id]!;
    const wm = this.wm;
    const start = VIDEO_BANKS[b];
    const end = start + VIDEO_BANK_BYTES;
    this.unname(b);
    const img = (this.scratch ??= new Uint8Array(MEM_SIZE));
    img.fill(0, start, end);
    t.install(img, videoAddrIn(t.home, b));
    for (const [home, byte] of this.editsFor(id)) {
      const a = videoAddrIn(home, b);
      if (a >= start && a < end) img[a] = byte & 255;
    }
    const clean = wm.clean;
    let healed = 0;
    for (let a = start; a < end; a++) {
      if (clean && wm.mem[a] !== clean[a]) healed++;
      wm.pins.delete(a);
    }
    // Every byte of the bank, so nothing of the outgoing chip's tables survives. The ROM image keeps the factory bytes.
    if (wm.rom) {
      wm.rom.fill(0, start, end);
      t.install(wm.rom, videoAddrIn(t.home, b));
      wm.rom[HDR.videoBank + b] = 0; // named below, with the Clean Image and live memory
    }
    if (clean) clean.set(img.subarray(start, end), start);
    wm.mem.set(img.subarray(start, end), start);
    wm.damaged = Math.max(0, wm.damaged - healed);
    this.held[b] = id;
    this.writeHeader(HDR.videoBank + b, videoBankTag(id));
  }

  /** Clear bank `b`'s name (its bytes stay, unread). */
  private unname(b: 0 | 1): void {
    this.held[b] = -1;
    this.writeHeader(HDR.videoBank + b, 0);
  }

  /** A header byte the Sim owns: ROM, Clean Image and live memory, published in order to other threads. */
  private writeHeader(addr: number, byte: number): void {
    const wm = this.wm;
    if (wm.rom) wm.rom[addr] = byte;
    if (wm.clean) wm.clean[addr] = byte;
    if (wm.shared) Atomics.store(wm.mem, addr, byte);
    else wm.mem[addr] = byte;
  }
}
