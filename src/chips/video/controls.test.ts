/** D55: video chips' Chip panel controls are data, and every option's byte is what the chip reads. */
import { describe, it, expect } from 'vitest';
import { VideoChipId } from '../../core/types';
import { MEM_SIZE } from '../../memory/map';
import { isVideoEditable, MAX_VIDEO_EDITS, videoControlsOf, videoFactoryByte } from './controls';
import { CATHODE_DESCRIPTOR } from './cathode';
import { CATHODE_ROM_BASE, CR, installCathodeRom, PHOSPHOR, SCOPE, VectorRom } from './cathode/rom';
import { optionByte, optionOf } from '../../ui/chip-controls';

describe('video chip controls', () => {
  it('Cathode has Phosphor and Scope, on its descriptor too; the other chips have none', () => {
    const c = videoControlsOf(VideoChipId.Cathode);
    expect(c.map((p) => p.id)).toEqual(['phosphor', 'scope']);
    expect(CATHODE_DESCRIPTOR.controls).toBe(c);
    for (const id of [VideoChipId.Nebula, VideoChipId.Glyph, VideoChipId.Prism, VideoChipId.Copper, VideoChipId.Horizon, VideoChipId.Silt, 99]) expect(videoControlsOf(id)).toEqual([]);
    expect(MAX_VIDEO_EDITS).toBe(2);
  });
  it('every option writes a byte the beam decodes to that option, and reads back as it', () => {
    const [phos, scope] = videoControlsOf(VideoChipId.Cathode);
    expect(phos.options!.length).toBe(PHOSPHOR.length);
    expect(scope.options!.length).toBe(SCOPE.length);
    const mem = new Uint8Array(MEM_SIZE);
    installCathodeRom(mem);
    const r = new VectorRom();
    for (const [ctl, get] of [
      [phos, () => r.phosphor],
      [scope, () => r.scope],
    ] as const) {
      expect(isVideoEditable(ctl.addr)).toBe(true);
      expect(ctl.decode).toBe('enum');
      ctl.options!.forEach((_, i) => {
        mem[ctl.addr] = optionByte(ctl, i);
        r.read(mem);
        expect(get()).toBe(i);
        expect(optionOf(ctl, mem[ctl.addr])).toBe(i);
      });
    }
  });
  it('the factory setting is Auto phosphor and Scope off, from the installer, not live memory', () => {
    expect(videoFactoryByte(CATHODE_ROM_BASE + CR.phosphor)).toBe(0);
    expect(videoFactoryByte(CATHODE_ROM_BASE + CR.scope)).toBe(0);
    const [phos, scope] = videoControlsOf(VideoChipId.Cathode);
    expect(phos.options![optionOf(phos, 0)]).toBe('Auto');
    expect(scope.options![optionOf(scope, 0)]).toBe('Off');
  });
  it('labels fit the panel: at most eight options, each short enough for a pixel-font button', () => {
    for (const c of videoControlsOf(VideoChipId.Cathode)) {
      expect(c.options!.length).toBeLessThanOrEqual(8);
      for (const o of c.options!) expect(o.length).toBeLessThanOrEqual(10);
    }
  });
});
