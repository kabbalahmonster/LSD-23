/**
 * Contact sheet in Node (no browser, no GPU): renders the CPU halves of Prism and Cathode for the scripted lab scene
 * and writes PNGs, so their looks can be checked without a device. Skipped unless LSD_SHOTS names an output folder:
 *   LSD_SHOTS=/tmp/shots npx vitest run src/chips/video/shots.test.ts
 * Prism's picture is exact (the output shader only scales it). Cathode's is the CPU reference beam (cathode/ref.ts),
 * close to the GPU look but without its bloom.
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { FrameRig } from './frame-rig';
import { PrismPPU, resolveRGBA } from './prism/ppu';
import { profileFor } from '../../render/quality';
import type { FakeSceneOptions } from '../../render/fake-scene';
import type { VideoFrame } from './types';
import { CathodeBeam } from './cathode/beam';
import { CathodeRef } from './cathode/ref';
import { installCathodeRom, CATHODE_ROM_BASE, CR } from './cathode/rom';
import { MEM_SIZE } from '../../memory/map';

const OUT = process.env.LSD_SHOTS ?? '';

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

export function png(w: number, h: number, rgba: Uint8Array, scale = 1): Buffer {
  const W = w * scale;
  const H = h * scale;
  const raw = new Uint8Array((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const s = ((((y / scale) | 0) * w + ((x / scale) | 0)) * 4);
      const d = y * (W * 4 + 1) + 1 + x * 4;
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
      raw[d + 3] = 255;
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'ascii');
    Buffer.from(data).copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]);
}

const scenes: Array<{ key: string; opts: Partial<FakeSceneOptions>; t: number; extra?: Partial<VideoFrame>; w?: number; h?: number }> = [
  { key: 'lab', opts: {}, t: 6.2 },
  { key: 'lab-later', opts: {}, t: 9.7 },
  { key: 'crowd', opts: { crowd: 30 }, t: 6.2 },
  { key: 'crunch', opts: {}, t: 6.2, extra: { crunch: 0.9 } },
  { key: 'pressure4', opts: { pressure: 4 }, t: 6.2 },
  { key: 'portrait', opts: {}, t: 6.2, w: 1, h: 844 / 390 },
  { key: 'visitors', opts: { visitorShow: true }, t: 6.2 },
  { key: 'bang', opts: {}, t: 8 * ((60 / 124) * 4) + 0.15 },
];

describe.skipIf(!OUT)('contact sheet (LSD_SHOTS)', () => {
  it('Prism', { timeout: 120_000 }, () => {
    mkdirSync(OUT, { recursive: true });
    for (const sc of scenes) {
      const rig = new FrameRig(sc.opts, sc.t - 1.5, sc.w ?? 16 / 9, sc.h ?? 1);
      const ppu = new PrismPPU();
      for (let k = 0; k < 90; k++) ppu.build(rig.next({ quality: profileFor(1), ...sc.extra }));
      const rgba = new Uint8Array(ppu.W * ppu.H * 4);
      resolveRGBA(ppu, rgba);
      writeFileSync(`${OUT}/prism-${sc.key}.png`, png(ppu.W, ppu.H, rgba, 3));
    }
  });

  it('Cathode (CPU reference tube)', { timeout: 600_000 }, () => {
    mkdirSync(OUT, { recursive: true });
    const more = [...scenes, { key: 'scope', opts: {}, t: 6.2, scope: 2 }, { key: 'overlay-duo', opts: {}, t: 6.2, scope: 1, phosphor: 4 }, { key: 'amber', opts: {}, t: 6.2, phosphor: 2 }];
    for (const sc of more as Array<(typeof scenes)[number] & { scope?: number; phosphor?: number }>) {
      const w = sc.w ?? 16 / 9;
      const h = sc.h ?? 1;
      const short = 405;
      const rig = new FrameRig(sc.opts, sc.t - 1.5, w, h, short);
      const beam = new CathodeBeam();
      const mem = new Uint8Array(MEM_SIZE);
      installCathodeRom(mem);
      mem[CATHODE_ROM_BASE + CR.scope] = sc.scope ?? 0;
      mem[CATHODE_ROM_BASE + CR.phosphor] = sc.phosphor ?? 0;
      const ref = new CathodeRef(Math.round(short * w), Math.round(short * h));
      for (let k = 0; k < 90; k++) {
        const f = rig.next({ quality: profileFor(1), memory: mem, ...sc.extra });
        beam.build(f);
        ref.frame(beam, f);
      }
      writeFileSync(`${OUT}/cathode-${sc.key}.png`, png(ref.W, ref.H, ref.rgba, 2));
    }
  });
});
