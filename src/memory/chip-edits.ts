/**
 * Player edits from the Chip panel (06, 15, 21 `patchEdits`), held on the Sim side.
 *
 * An edit is a legitimate Working Memory write (13): it goes into the Clean Image, so healing and a
 * Reseat restore the edit, not the factory byte, and damage on top of it is never saved. Only a sound
 * chip's own tables can be edited: its patch half and its ten program slots. Everything there is one
 * byte read through a safe decoder (rule 8), and the limiter sits after the sockets (rule 10).
 *
 * Installing a chip overwrites its tables, so edits are kept per chip, half-relative, and written
 * back when that chip is seated again (in either socket). The socket host writes a chip's factory
 * tables into live memory on the swap's own sample, so the edits go to the Clean Image at once and to
 * live memory as host requests timed on that same sample, right behind the swap: the outgoing chip
 * never reads them, and the incoming chip never plays a factory byte in their place.
 *
 * A video chip's controls (D55, chips/video/controls.ts) take the same Intent and the same legitimate write. Video
 * tables are installed on seat, in one of two banks (28, memory/video-seat.ts), so those edits are kept by the
 * control's home address (a Cartridge's `videoEdits`) and written into the chip's bank, at the same offset, whenever
 * it's seated; an edit on a chip that holds no bank waits for it.
 */
import { PATCH_A, PATCH_B, PATCH_HALF, PROGRAM_BASE, PROGRAM_SLOT_BYTES, videoAddrIn } from './map';
import type { WorkingMemory } from './working-memory';
import { isVideoEditable, videoChipOf, videoControlFromCartridge, videoFactoryByte } from '../chips/video/controls';
import { VideoBanks } from './video-seat';

export { isVideoEditable };

/** Enough for any real session, and small enough that a Cartridge always fits its 64 KB (21). */
export const MAX_CHIP_EDITS = 2048;

const PROGRAM_HALF = 10 * PROGRAM_SLOT_BYTES;
/** Half-relative keys: patch offsets, then program offsets above this. */
const PROGRAM_KEY = PATCH_HALF;

/** Program slots a Chip panel edit may touch: slots 0..19 (one per role per half), not the spare macro slots. */
export const PROGRAM_EDIT_END = PROGRAM_BASE + 2 * PROGRAM_HALF;

export function isChipEditable(addr: number): boolean {
  return Number.isInteger(addr) && ((addr >= PATCH_A && addr < PATCH_B + PATCH_HALF) || (addr >= PROGRAM_BASE && addr < PROGRAM_EDIT_END));
}

/** Which socket half an editable address belongs to. */
export function halfOf(addr: number): 0 | 1 {
  if (addr >= PROGRAM_BASE) return addr >= PROGRAM_BASE + PROGRAM_HALF ? 1 : 0;
  return addr >= PATCH_B ? 1 : 0;
}

/** Address → half-relative key (the same on either socket). */
export function keyOf(addr: number): number {
  if (addr >= PROGRAM_BASE) return PROGRAM_KEY + ((addr - PROGRAM_BASE) % PROGRAM_HALF);
  return (addr - PATCH_A) % PATCH_HALF;
}

/** Half-relative key → address on socket half `half`. */
export function addrOf(half: 0 | 1, key: number): number {
  if (key >= PROGRAM_KEY) return PROGRAM_BASE + half * PROGRAM_HALF + (key - PROGRAM_KEY);
  return (half ? PATCH_B : PATCH_A) + key;
}

/** Is this a half-relative key an edit can have? Cartridges are untrusted: a key must land on socket A's half of the editable tables. */
export function isChipKey(key: number): boolean {
  if (!Number.isInteger(key) || key < 0) return false;
  const addr = addrOf(0, key);
  return isChipEditable(addr) && halfOf(addr) === 0;
}

/** A chip's edit that travels without a socket: [chip id, half-relative key, byte]. A Cartridge's `benchEdits`. */
export type BenchEdit = [number, number, number];

/** Write a byte to live Working Memory from the audio side, on sample `time` (SocketOp.chipByte). */
export type LiveByteWriter = (time: number, addr: number, byte: number) => void;

export class ChipEdits {
  private readonly byChip = new Map<number, Map<number, number>>();
  private readonly seated: [number, number] = [-1, -1];
  private count = 0;
  /** Video chip control edits: home address → byte. Only bytes that differ from the factory. */
  private readonly video = new Map<number, number>();
  /** The video banks (28): which video chips' tables are in Working Memory, and where. */
  readonly videoBanks: VideoBanks;

  constructor(
    private readonly wm: WorkingMemory,
    private readonly live: LiveByteWriter | null = null,
  ) {
    this.videoBanks = new VideoBanks(wm, (id) => this.videoEditsOf(id));
  }

  /**
   * The Sim calls this every step with the seated video chip and the Threshold pair's (−1 none): their tables go into
   * the video banks, with the player's control edits on top.
   */
  syncVideo(video: number, pairA = -1, pairB = -1): void {
    this.videoBanks.sync(video, pairA, pairB);
  }

  private videoEditsOf(id: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (const [addr, byte] of this.video) if (videoChipOf(addr) === id) out.push([addr, byte]);
    return out;
  }

  /** Write a video control's byte where its chip's bank is now (nothing if it holds none: it's written on seat). */
  private writeVideo(addr: number, byte: number): void {
    const b = this.videoBanks.bankOf(videoChipOf(addr));
    if (b !== -1) this.wm.writeLegit(videoAddrIn(addr, b), byte);
  }

  /**
   * The Sim calls this every step: a chip newly in a socket gets its edits back over its fresh tables.
   * `swapAt` is the sample its swap lands on; `running` means live memory must wait for that sample.
   */
  sync(soundA: number, soundB: number, swapAt = 0, running = false): void {
    if (soundA !== this.seated[0]) this.seat(0, soundA, swapAt, running);
    if (soundB !== this.seated[1]) this.seat(1, soundB, swapAt, running);
  }

  private seat(half: 0 | 1, chip: number, swapAt: number, running: boolean): void {
    this.seated[half] = chip;
    const edits = this.byChip.get(chip);
    if (!edits) return;
    for (const [key, byte] of edits) {
      const addr = addrOf(half, key);
      // Without shared memory the host's copy is overwritten by the Sim's on every sync, so the Sim's must change too.
      if (!running || !this.wm.shared) this.wm.writeLegit(addr, byte);
      else if (this.wm.clean) this.wm.clean[addr] = byte;
      this.live?.(swapAt, addr, byte);
    }
  }

  /** A player edit. Anything that isn't an integer byte on a seated chip's own tables is refused. */
  edit(addr: number, byte: number): boolean {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) return false;
    if (isVideoEditable(addr)) {
      this.rememberVideo(addr, byte);
      this.writeVideo(addr, byte);
      return true;
    }
    if (!isChipEditable(addr)) return false;
    const chip = this.seated[halfOf(addr)];
    if (chip < 0) return false;
    if (!this.remember(chip, keyOf(addr), byte, this.wm.rom ? this.wm.rom[addr] : -1)) return false;
    this.wm.writeLegit(addr, byte);
    return true;
  }

  /** Back to the factory byte drops the edit, so an untouched chip saves nothing. */
  private remember(chip: number, key: number, byte: number, factory: number): boolean {
    let edits = this.byChip.get(chip);
    if (byte === factory) {
      if (edits?.delete(key)) this.count--;
      return true;
    }
    if (!edits) this.byChip.set(chip, (edits = new Map()));
    if (!edits.has(key)) {
      if (this.count >= MAX_CHIP_EDITS) return false;
      this.count++;
    }
    edits.set(key, byte);
    return true;
  }

  /** `patchEdits` for a Cartridge: the seated chips' edits, as [address, byte]. Never read from Working Memory. */
  toCartridge(): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (const half of [0, 1] as const) {
      const edits = this.seated[half] >= 0 ? this.byChip.get(this.seated[half]) : undefined;
      if (edits) for (const [key, byte] of edits) out.push([addrOf(half, key), byte]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  /** `benchEdits` for a Cartridge: edits on every chip that isn't seated, which `patchEdits` has no way to name. */
  benchToCartridge(): BenchEdit[] {
    const out: BenchEdit[] = [];
    for (const [chip, edits] of this.byChip) {
      if (chip === this.seated[0] || chip === this.seated[1]) continue;
      for (const [key, byte] of edits) out.push([chip, key, byte]);
    }
    return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }

  /**
   * A Cartridge's `patchEdits` and `benchEdits` replace all edits. `patchEdits` belong to the chips the
   * Cartridge names: a chip that isn't seated (or isn't built) gets them only if it's seated later, never
   * some other chip. `benchEdits` name their own chip, and wait for it the same way.
   */
  restore(edits: ReadonlyArray<readonly [number, number]>, chips: readonly [number, number], swapAt = 0, bench: ReadonlyArray<readonly [number, number, number]> = []): void {
    const rom = this.wm.rom;
    for (const half of [0, 1] as const) {
      const cur = this.seated[half] >= 0 ? this.byChip.get(this.seated[half]) : undefined;
      if (cur && rom) for (const key of cur.keys()) this.wm.writeLegit(addrOf(half, key), rom[addrOf(half, key)]);
    }
    this.byChip.clear();
    this.count = 0;
    for (const [chip, key, byte] of bench) {
      if (Number.isInteger(chip) && chip >= 0 && isChipKey(key) && Number.isInteger(byte) && byte >= 0 && byte <= 255) this.remember(chip, key, byte, -1);
    }
    for (const [addr, byte] of edits) {
      if (!isChipEditable(addr) || !Number.isInteger(byte) || byte < 0 || byte > 255) continue;
      const half = halfOf(addr);
      const chip = chips[half];
      if (chip < 0) continue;
      this.remember(chip, keyOf(addr), byte, this.seated[half] === chip && rom ? rom[addr] : -1);
    }
    for (const half of [0, 1] as const) if (this.seated[half] >= 0) this.seat(half, this.seated[half], swapAt, false);
  }

  private rememberVideo(addr: number, byte: number): void {
    if (byte === videoFactoryByte(addr)) this.video.delete(addr);
    else this.video.set(addr, byte);
  }

  /** `videoEdits` for a Cartridge: the video chips' control edits, as [address, byte]. Never read from Working Memory. */
  videoToCartridge(): Array<[number, number]> {
    return [...this.video].sort((a, b) => a[0] - b[0]);
  }

  /**
   * A Cartridge's `videoEdits` replace the video control edits: the old ones go back to factory first. Addresses are
   * translated (`videoControlFromCartridge`: older Cartridges' absolute addresses are the controls' home addresses) and
   * land in whichever bank the chip is in now.
   */
  restoreVideo(edits: ReadonlyArray<readonly [number, number]>): void {
    for (const addr of this.video.keys()) this.writeVideo(addr, videoFactoryByte(addr));
    this.video.clear();
    for (const [raw, byte] of edits) {
      const addr = videoControlFromCartridge(raw);
      if (addr < 0 || !Number.isInteger(byte) || byte < 0 || byte > 255) continue;
      this.rememberVideo(addr, byte);
      this.writeVideo(addr, byte);
    }
  }

  /** How many edits are held, across all chips (diagnostic). */
  get size(): number {
    return this.count;
  }
}
