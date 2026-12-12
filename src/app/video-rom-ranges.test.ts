/**
 * Video memory banks (28, D61): two 10 KB banks; every video chip's tables fit one bank from their offset, install only
 * inside their own range (in either bank), and a chip's home range never overlaps another's in the same bank.
 */
import { describe, it, expect } from 'vitest';
import { HDR, MEM_SIZE, R, VIDEO_BANKS, VIDEO_BANK_BYTES, videoAddrIn } from '../memory/map';
import { VideoChipId } from '../core/types';
import { VIDEO_MEMORY, hasVideoTables, videoHomeBank, videoMemoryIn } from '../data/cross-bus';
import { VIDEO_TABLES } from '../chips/video/tables';
import { ROM_INSTALLERS } from './rom';
import { videoBankHolding } from '../memory/video-banks';

const CHIPS = Object.keys(VIDEO_TABLES).map(Number);
const BANKS = [0, 1] as const;

describe('video banks', () => {
  it('two 10 KB banks tile the video region exactly, without overlapping', () => {
    expect(VIDEO_BANK_BYTES).toBe(10 * 1024);
    expect(VIDEO_BANKS[0]).toBe(R.video.start);
    expect(VIDEO_BANKS[0] + VIDEO_BANK_BYTES).toBe(VIDEO_BANKS[1]);
    expect(VIDEO_BANKS[1] + VIDEO_BANK_BYTES).toBe(R.video.end);
  });

  it('every first-row chip with tables is registered, and Nebula keeps none in the region', () => {
    expect(CHIPS.sort()).toEqual([VideoChipId.Prism, VideoChipId.Cathode, VideoChipId.Glyph, VideoChipId.Copper, VideoChipId.Horizon, VideoChipId.Silt].sort());
    expect(hasVideoTables(VideoChipId.Nebula)).toBe(false);
    expect(VIDEO_TABLES[VideoChipId.Nebula]).toBeUndefined();
  });

  it.each(CHIPS)('chip %i: its tables fit one bank from their offset, and VIDEO_MEMORY names them', (id) => {
    const t = VIDEO_TABLES[id]!;
    const home = VIDEO_MEMORY[id]!;
    expect(home).toEqual([t.home, t.home + t.bytes]);
    const bank = videoHomeBank(id);
    expect(bank).toBeGreaterThanOrEqual(0);
    const off = t.home - VIDEO_BANKS[bank as 0 | 1];
    expect(off).toBeGreaterThanOrEqual(0);
    expect(off + t.bytes).toBeLessThanOrEqual(VIDEO_BANK_BYTES);
    for (const b of BANKS) {
      const r = videoMemoryIn(id, b)!;
      expect(r[0]).toBe(VIDEO_BANKS[b] + off);
      expect(r[1]).toBeLessThanOrEqual(VIDEO_BANKS[b] + VIDEO_BANK_BYTES);
    }
  });

  it.each(CHIPS.flatMap((id) => BANKS.map((b) => [id, b] as const)))('chip %i in bank %i writes only inside its own range, and names that bank', (id, b) => {
    const t = VIDEO_TABLES[id]!;
    const r = videoMemoryIn(id, b)!;
    for (const fill of [0x00, 0xa5]) {
      const rom = new Uint8Array(MEM_SIZE).fill(fill);
      t.install(rom, videoAddrIn(t.home, b));
      let outside = 0;
      let inside = 0;
      for (let a = 0; a < MEM_SIZE; a++) {
        if (rom[a] === fill || a === HDR.videoBank + b) continue;
        if (a >= r[0] && a < r[1]) inside++;
        else outside++;
      }
      expect(outside).toBe(0);
      expect(inside).toBeGreaterThan(0);
      expect(videoBankHolding(rom, id)).toBe(b);
    }
  });

  it('the same tables at the same offset in either bank', () => {
    for (const id of CHIPS) {
      const t = VIDEO_TABLES[id]!;
      const a = new Uint8Array(MEM_SIZE);
      const b = new Uint8Array(MEM_SIZE);
      t.install(a, videoAddrIn(t.home, 0));
      t.install(b, videoAddrIn(t.home, 1));
      const ra = videoMemoryIn(id, 0)!;
      const rb = videoMemoryIn(id, 1)!;
      expect(Array.from(a.subarray(ra[0], ra[1]))).toEqual(Array.from(b.subarray(rb[0], rb[1])));
    }
  });

  it('no two home ranges in the same bank overlap (so the first row keeps the addresses it always had)', () => {
    for (const b of BANKS) {
      const rs = CHIPS.filter((id) => videoHomeBank(id) === b)
        .map((id) => VIDEO_MEMORY[id]!)
        .sort((x, y) => x[0] - y[0]);
      for (let i = 1; i < rs.length; i++) expect(rs[i][0]).toBeGreaterThanOrEqual(rs[i - 1][1]);
    }
  });

  it('the first row keeps its home addresses (old Cartridges and datasheets name them)', () => {
    expect(VIDEO_MEMORY[VideoChipId.Glyph]).toEqual([0x7000, 0x7800]);
    expect(VIDEO_MEMORY[VideoChipId.Prism]).toEqual([0x7800, 0x8800]);
    expect(VIDEO_MEMORY[VideoChipId.Cathode]).toEqual([0x8800, 0x9000]);
    expect(VIDEO_MEMORY[VideoChipId.Copper]).toEqual([0x9000, 0x9500]);
    expect(VIDEO_MEMORY[VideoChipId.Horizon]).toEqual([0xb000, 0xb4e0]);
    expect(VIDEO_MEMORY[VideoChipId.Silt]).toEqual([0xb800, 0xba00]);
  });

  it('the Master ROM image starts with an empty video region: tables are installed on seat', () => {
    const rom = new Uint8Array(MEM_SIZE);
    for (const install of ROM_INSTALLERS) install(rom);
    for (let a = R.video.start; a < R.video.end; a++) if (rom[a] !== 0) throw new Error(`video byte at ${a.toString(16)}`);
    expect(rom[HDR.videoBank]).toBe(0);
    expect(rom[HDR.videoBank + 1]).toBe(0);
  });
});
