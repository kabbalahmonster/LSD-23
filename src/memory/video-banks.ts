/**
 * Video memory banks, the readers' side (28 "Working Memory: video", D61). Tiny and dependency-free, so every video
 * chip's decoder can use it on the render side.
 *
 * The video region ($7000–$BFFF) holds only the seated video chip(s), in two 10 KB banks (`VIDEO_BANKS`). The bank
 * directory in the header (`HDR.videoBank`) says which chip each bank holds. A chip finds its tables by asking where
 * its HOME address landed: the same offset in whichever bank holds it. A chip that holds no bank (not seated, no
 * Working Memory yet, or a directory byte Corruption can't reach but garbage memory might hold) reads its built-in
 * factory tables, so the picture is the clean one, never someone else's bytes on purpose.
 *
 * Memory the Sim doesn't manage (no VIDEO_BANKS_MANAGED mark in `HDR.videoSeated`: a test's hand-built image, an
 * offline render, garbage) reads as it did before the banks: a chip no bank names reads its home address, where the
 * decoder's own "installed" check still applies. In managed memory a chip no bank names reads its factory tables.
 *
 * The Sim (memory/video-seat.ts) writes a bank's tables before it names the bank in the directory, and clears the
 * name before it rewrites a bank, so a reader only ever finds a bank whose tables are complete; and a chip moving
 * between banks is written into its new bank before its old one is unnamed, so it never loses its tables mid-move.
 */
import { HDR, VIDEO_BANKS, VIDEO_BANKS_MANAGED, videoAddrIn, videoBankOf } from './map';

/** The directory byte for a chip: id + 1 (0 = empty bank). */
export const videoBankTag = (id: number): number => (id + 1) & 255;

/** Which bank holds chip `id` (0 or 1), or −1. Bank 0 is asked first. */
export function videoBankHolding(mem: Uint8Array | null, id: number): -1 | 0 | 1 {
  if (!mem || mem.length <= HDR.videoBank + 1) return -1;
  const tag = videoBankTag(id);
  if (mem[HDR.videoBank] === tag) return 0;
  if (mem[HDR.videoBank + 1] === tag) return 1;
  return -1;
}

/** True if the Sim manages this memory's video banks. */
export const videoBanksManaged = (mem: Uint8Array | null): boolean => !!mem && mem.length > HDR.videoSeated && (mem[HDR.videoSeated] & 0xf0) === VIDEO_BANKS_MANAGED;

/**
 * Where chip `id`'s table with home address `home` is in `mem` now, or −1 (read the factory tables). Allocation-free:
 * the decoders call it every frame.
 */
export function videoTableAt(mem: Uint8Array | null, id: number, home: number): number {
  if (!mem) return -1;
  const b = videoBankHolding(mem, id);
  if (b !== -1) return videoAddrIn(home, b);
  return videoBanksManaged(mem) ? -1 : home;
}

/**
 * Name the bank `at` lies in as chip `id`'s (an installer writing a chip's tables into an image claims the bank, so
 * a hand-built memory, a test's or an offline render's, reads like a seated one).
 */
export function claimVideoBank(mem: Uint8Array, id: number, at: number): void {
  if (mem.length > HDR.videoBank + 1) mem[HDR.videoBank + videoBankOf(at)] = videoBankTag(id);
}

export { VIDEO_BANKS };
