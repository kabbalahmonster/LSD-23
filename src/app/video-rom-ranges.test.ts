/** Each video chip's table installs only inside its own VIDEO_MEMORY range, and no two ranges overlap. */
import { describe, it, expect } from 'vitest';
import { MEM_SIZE, R } from '../memory/map';
import { VideoChipId } from '../core/types';
import { VIDEO_MEMORY } from '../data/cross-bus';
import { installGlyphRom } from '../chips/video/glyph/rom';
import { installPrismRom } from '../chips/video/prism/patterns';
import { installCathodeRom } from '../chips/video/cathode/rom';
import { installCopperProgram } from '../chips/video/copper/program';
import { installHorizonRom } from '../chips/video/horizon/mesh';
import { installSiltTable } from '../chips/video/silt/table';

const INSTALLERS: Array<[number, (rom: Uint8Array) => void]> = [
  [VideoChipId.Glyph, installGlyphRom],
  [VideoChipId.Prism, installPrismRom],
  [VideoChipId.Cathode, installCathodeRom],
  [VideoChipId.Copper, installCopperProgram],
  [VideoChipId.Horizon, installHorizonRom],
  [VideoChipId.Silt, installSiltTable],
];

describe('video chip tables', () => {
  it.each(INSTALLERS)('chip %i writes only inside its own range, in the video region', (id, install) => {
    const r = VIDEO_MEMORY[id]!;
    expect(r).toBeTruthy();
    expect(r[0]).toBeGreaterThanOrEqual(R.video.start);
    expect(r[1]).toBeLessThanOrEqual(R.video.end);
    for (const fill of [0x00, 0xa5]) {
      const rom = new Uint8Array(MEM_SIZE).fill(fill);
      install(rom);
      let outside = 0;
      let inside = 0;
      for (let a = 0; a < MEM_SIZE; a++) {
        if (rom[a] === fill) continue;
        if (a >= r[0] && a < r[1]) inside++;
        else outside++;
      }
      expect(outside).toBe(0);
      expect(inside).toBeGreaterThan(0);
    }
  });
  it('no two video ranges overlap', () => {
    const rs = Object.values(VIDEO_MEMORY).filter((r): r is readonly [number, number] => !!r).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < rs.length; i++) expect(rs[i][0]).toBeGreaterThanOrEqual(rs[i - 1][1]);
  });
});
