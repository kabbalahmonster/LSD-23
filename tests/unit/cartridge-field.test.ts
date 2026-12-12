/** Cartridge format 3 (26-navigable-space.md, N1): an optional open field. */
import { describe, expect, it } from 'vitest';
import { CARTRIDGE_FORMAT, CartridgeError, FORMAT_CLOSED_FIELD, FORMAT_OPEN_FIELD, parseCartridge, serializeCartridge, validateCartridge } from '../../src/storage/cartridge';
import { FIELD_TILES, ZOOM_MAX, ZOOM_MIN } from '../../src/core/camera';

const base = { format: 2, matter: [], ghosts: [] };

describe('Cartridges: the field (format 3)', () => {
  it('a closed field is written as format 2, so older machines still open it', () => {
    const c = validateCartridge(base);
    expect(c.field).toBeUndefined();
    expect(JSON.parse(serializeCartridge(c)).format).toBe(FORMAT_CLOSED_FIELD);
    expect(JSON.parse(serializeCartridge(c)).field).toBeUndefined();
  });
  it('an open field round-trips and is written as format 3', () => {
    const c = validateCartridge({ ...base, format: 3, field: { tiles: 3, camera: { nx: 0.25, ny: -0.1, zoom: 0.5 } } });
    expect(c.field).toEqual({ tiles: FIELD_TILES, camera: { nx: 0.25, ny: -0.1, zoom: 0.5 } });
    const text = serializeCartridge(c);
    expect(JSON.parse(text).format).toBe(FORMAT_OPEN_FIELD); // 3: format 4 is only for the second row (28)
    expect(parseCartridge(text).field).toEqual(c.field);
  });
  it('junk clamps; tiles of 1 or less mean closed', () => {
    const c = validateCartridge({ ...base, format: 3, field: { tiles: 7, camera: { nx: 9, ny: 'x', zoom: 100 } } });
    expect(c.field).toEqual({ tiles: FIELD_TILES, camera: { nx: 0.5, ny: 0, zoom: ZOOM_MAX } });
    expect(validateCartridge({ ...base, field: { tiles: 3, camera: { zoom: 0 } } }).field!.camera.zoom).toBe(ZOOM_MIN);
    for (const f of [{ tiles: 1 }, { tiles: 0 }, { tiles: -3 }, 'open', 5, []]) expect(validateCartridge({ ...base, field: f }).field).toBeUndefined();
  });
  it('a machine newer than this one is refused', () => {
    expect(() => validateCartridge({ ...base, format: CARTRIDGE_FORMAT + 1 })).toThrow(CartridgeError);
  });
});
