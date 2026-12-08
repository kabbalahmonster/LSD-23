/**
 * Master ROM, Clean Image and Working Memory (design/13-corruption.md).
 *
 *  - Master ROM:   read-only original. Built once from installers.
 *  - Clean Image:  ROM + the player's legitimate changes. Sim-thread only. What healing restores.
 *  - Working Memory: the live, corruptible 64 KB everything reads. Shared across threads.
 *  - Poked bitmap: bytes a Tick Program changed on purpose (audio thread sets, Sim clears on voice end).
 *  - Pin list: Stuck Bits respected by healing for a while (Corruption).
 *
 * Only the Sim Worker constructs a WorkingMemory with a ROM; other threads wrap the shared bytes
 * with `WorkingMemory.view()`.
 */
import { MEM_SIZE, REGIONS, R, HDR } from './map';
import { hasSharedMemory } from '../core/channels';

/** Something that writes its tables into the ROM image (chips, Styles, palettes, Governor tables). */
export type RomInstaller = (rom: Uint8Array) => void;

export interface MemoryInit {
  mem: ArrayBuffer | SharedArrayBuffer;
  poked: ArrayBuffer | SharedArrayBuffer;
  shared: boolean;
}

export class WorkingMemory {
  /** Live bytes (shared). */
  readonly mem: Uint8Array;
  /** One bit per byte of mem (shared): set = poked on purpose, healing skips it. */
  readonly poked: Uint8Array;
  readonly shared: boolean;
  /** Sim-side only (null in views). */
  readonly rom: Uint8Array | null;
  readonly clean: Uint8Array | null;
  /** Stuck-bit pins: addr → release sample time (Sim-side only). */
  readonly pins = new Map<number, number>();

  private healOrder: Uint16Array | null = null;
  private healCursor = 0;
  /** Bytes currently differing from the Clean Image (approximate, maintained by heal/corrupt). */
  damaged = 0;

  private constructor(mem: Uint8Array, poked: Uint8Array, shared: boolean, rom: Uint8Array | null) {
    this.mem = mem;
    this.poked = poked;
    this.shared = shared;
    this.rom = rom;
    this.clean = rom ? rom.slice() : null;
  }

  /** Sim side: build ROM from installers, then Clean Image and Working Memory. */
  static create(installers: RomInstaller[], shared = hasSharedMemory(), seed = 23): WorkingMemory {
    const rom = new Uint8Array(MEM_SIZE);
    rom[HDR.magic] = 0x4c; // 'L'
    rom[HDR.magic + 1] = 0x32; // '2'
    rom[HDR.magic + 2] = 0x33; // '3'
    rom[HDR.magic + 3] = 1;
    rom[HDR.tickDivider] = 128;
    rom[HDR.chipCount] = 1;
    rom[HDR.splitA] = 23;
    for (const install of installers) install(rom);
    const memBuf = shared ? new SharedArrayBuffer(MEM_SIZE) : new ArrayBuffer(MEM_SIZE);
    const pokedBuf = shared ? new SharedArrayBuffer(MEM_SIZE / 8) : new ArrayBuffer(MEM_SIZE / 8);
    const wm = new WorkingMemory(new Uint8Array(memBuf), new Uint8Array(pokedBuf), shared, rom);
    wm.mem.set(rom);
    wm.buildHealOrder(seed);
    return wm;
  }

  /** Other threads: wrap shared memory (or a local copy in fallback mode). */
  static view(init: MemoryInit): WorkingMemory {
    return new WorkingMemory(new Uint8Array(init.mem), new Uint8Array(init.poked), init.shared, null);
  }

  toInit(): MemoryInit {
    return { mem: this.mem.buffer as ArrayBuffer | SharedArrayBuffer, poked: this.poked.buffer as ArrayBuffer | SharedArrayBuffer, shared: this.shared };
  }

  /** Re-run installers for a region range (e.g. chip install) into ROM, Clean Image and memory. */
  install(installer: RomInstaller, start: number, end: number): void {
    if (!this.rom || !this.clean) throw new Error('install() is Sim-side only');
    const scratch = this.rom.slice();
    installer(scratch);
    for (let a = start; a < end; a++) {
      this.rom[a] = scratch[a];
      this.clean[a] = scratch[a];
      this.mem[a] = scratch[a];
    }
  }

  /** A legitimate change (player edit): goes to the Clean Image too, so healing keeps it. */
  writeLegit(addr: number, byte: number): void {
    const a = addr & 0xffff;
    const b = byte & 255;
    if (this.clean) this.clean[a] = b;
    this.mem[a] = b;
  }

  /** A damaging write (Corruption only). */
  writeDamage(addr: number, byte: number): void {
    const a = addr & 0xffff;
    if (this.clean && this.mem[a] === this.clean[a] && (byte & 255) !== this.clean[a]) this.damaged++;
    this.mem[a] = byte & 255;
  }

  isPoked(addr: number): boolean {
    const a = addr & 0xffff;
    return (this.poked[a >> 3] & (1 << (a & 7))) !== 0;
  }

  /** Audio thread: mark a byte as poked on purpose. */
  markPoked(addr: number): void {
    const a = addr & 0xffff;
    if (this.shared) Atomics.or(this.poked, a >> 3, 1 << (a & 7));
    else this.poked[a >> 3] |= 1 << (a & 7);
  }

  /** Sim: clear poked marks for a byte range (voice ended). */
  clearPoked(start: number, end: number): void {
    for (let a = start; a < end; a++) {
      const i = a >> 3;
      if (this.poked[i] === 0) {
        a = (i << 3) + 7;
        continue;
      }
      if (this.shared) Atomics.and(this.poked, i, ~(1 << (a & 7)));
      else this.poked[i] &= ~(1 << (a & 7));
    }
  }

  private buildHealOrder(seed: number): void {
    const addrs: number[] = [];
    for (const r of REGIONS) if (r.heals) for (let a = r.start; a < r.end; a++) addrs.push(a);
    // Seeded Fisher–Yates shuffle (mulberry32).
    let s = seed >>> 0;
    const rnd = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = addrs.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = addrs[i];
      addrs[i] = addrs[j];
      addrs[j] = t;
    }
    this.healOrder = Uint16Array.from(addrs);
  }

  /**
   * Healing: restore up to `bytes` damaged bytes from the Clean Image, walking a shuffled order.
   * Skips poked bytes and pinned (Stuck Bit) bytes. Visits at most `bytes × 64` addresses per call.
   * Returns bytes repaired.
   */
  heal(bytes: number, now = 0): number {
    if (!this.clean || !this.healOrder) return 0;
    const order = this.healOrder;
    let repaired = 0;
    const maxVisits = Math.min(order.length, Math.max(1, bytes) * 64);
    for (let v = 0; v < maxVisits && repaired < bytes; v++) {
      const a = order[this.healCursor];
      this.healCursor = (this.healCursor + 1) % order.length;
      if (this.mem[a] === this.clean[a]) continue;
      if (this.isPoked(a)) continue;
      const pin = this.pins.get(a);
      if (pin !== undefined) {
        if (now < pin) continue;
        this.pins.delete(a);
      }
      this.mem[a] = this.clean[a];
      repaired++;
    }
    this.damaged = Math.max(0, this.damaged - repaired);
    return repaired;
  }

  /** Full heal of every healing region (Reseat). Live regions (DAC, scratch) are left alone. */
  reseat(): void {
    if (!this.clean) return;
    for (const r of REGIONS) if (r.heals) this.mem.set(this.clean.subarray(r.start, r.end), r.start);
    this.pins.clear();
    this.poked.fill(0);
    this.damaged = 0;
  }

  /** Count bytes differing from the Clean Image in healing regions (diagnostic, X-Ray). */
  countDamage(): number {
    if (!this.clean) return 0;
    let n = 0;
    for (const r of REGIONS) if (r.heals) for (let a = r.start; a < r.end; a++) if (this.mem[a] !== this.clean[a]) n++;
    this.damaged = n;
    return n;
  }

  /** The bytes of the Clean Image for Cartridge saving: never Working Memory (damage is never saved). */
  cleanBytes(start: number, end: number): Uint8Array {
    if (!this.clean) throw new Error('Sim-side only');
    return this.clean.slice(start, end);
  }
}

export { R as REGION };
