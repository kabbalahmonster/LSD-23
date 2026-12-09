import { describe, it, expect, vi, beforeAll } from 'vitest';
import { MEM_SIZE, R } from '../../memory/map';

beforeAll(() => {
  const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => undefined };
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
});

describe('memory map reference', () => {
  it('measures damage against the Clean Image, even when X-Ray opens on damaged memory', async () => {
    const { MemMap } = await import('./memmap');
    const m = new MemMap();
    const mem = new Uint8Array(MEM_SIZE);
    const clean = mem.slice();
    const a = R.patches.start + 5;
    mem[a] = 99; // already damaged when the map first looks
    m.scan(mem, 0, 256);
    expect(m.damaged).toBe(0); // the old first-frame reference: can't tell
    m.setClean(clean);
    m.scan(mem, 16, 256);
    expect(m.damaged).toBe(1);
    mem[a] = 0; // healed
    m.scan(mem, 32, 256);
    expect(m.damaged).toBe(0);
  });

  it('a legitimate edit stops glowing once the Clean Image includes it', async () => {
    const { MemMap } = await import('./memmap');
    const m = new MemMap();
    const mem = new Uint8Array(MEM_SIZE);
    m.setClean(mem.slice());
    const a = R.patches.start + 9;
    mem[a] = 7;
    m.scan(mem, 0, 256);
    expect(m.damaged).toBe(1);
    m.setClean(mem.slice());
    m.scan(mem, 16, 256);
    expect(m.damaged).toBe(0);
  });
});
