/**
 * Audio export (Session 5, STATE-REPORT open issue 1): the shared ring, the handshake, the fallback pool, and the
 * WAV, across the real path (SocketHost → its post-limiter tap → RecordTap → PcmRing → RecordSink → WAV bytes).
 * Recording never reorders samples, and never drops them silently.
 */
import { describe, it, expect } from 'vitest';
import { PcmRing } from '../core/channels';
import { OfflineRenderer } from './offline';
import { Role, Tier } from '../core/types';
import { RecordSink, RecordTap, REC_CHUNK_FRAMES, REC_ON, REC_POOL, REC_WANT, isRecBlock, recPoster } from './recorder';

const SR = 48000;

/** Interleaved 16-bit frames of a WAV blob (checks the header on the way). */
async function wavFrames(b: Blob): Promise<Int16Array> {
  const buf = Buffer.from(await b.arrayBuffer());
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.readUInt32LE(4)).toBe(buf.length - 8);
  expect(buf.toString('ascii', 8, 16)).toBe('WAVEfmt ');
  expect(buf.readUInt16LE(22)).toBe(2);
  expect(buf.readUInt32LE(24)).toBe(SR);
  expect(buf.readUInt16LE(34)).toBe(16);
  expect(buf.toString('ascii', 36, 40)).toBe('data');
  const bytes = buf.readUInt32LE(40);
  expect(bytes).toBe(buf.length - 44);
  return new Int16Array(buf.buffer.slice(buf.byteOffset + 44, buf.byteOffset + 44 + bytes));
}

const toI16 = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * 32767) | 0;

/** A playing offline host: a pad and a few strikes, so the tap carries real, changing audio. */
function playing(): OfflineRenderer {
  const o = new OfflineRenderer({ seed: 11, sampleRate: SR });
  o.writer.claim(0, 1, Tier.Full, 1, Role.Pad, false, false);
  o.writer.sustain(0, 1, 220, 1, 0.5, -0.3);
  o.writer.strike(0, 1, Role.Pad, 220, 1, -0.3, false);
  for (let k = 0; k < 8; k++) {
    o.writer.claim(o.at(0.1 + k * 0.2), 10 + k, Tier.Full, 1, Role.Kick, true, false);
    o.writer.strike(o.at(0.1 + k * 0.2), 10 + k, Role.Kick, 55, 1, 0.2, false);
  }
  return o;
}

describe('PcmRing (src/core/channels.ts)', () => {
  it('keeps order across the wrap, converts like the old main-thread path, and reads in pieces', () => {
    const ring = new PcmRing(64, false);
    const l = new Float32Array(48);
    const r = new Float32Array(48);
    const got: number[] = [];
    let k = 0;
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < 48; i++) {
        l[i] = ((k + i) % 200) / 100 - 1;
        r[i] = -l[i];
      }
      expect(ring.write(l, r, 48)).toBe(true);
      k += 48;
      const out = new Int16Array(40);
      while (ring.available() > 0) {
        const n = ring.read(out);
        for (let i = 0; i < n * 2; i++) got.push(out[i]);
      }
    }
    expect(got.length).toBe(480 * 2);
    for (let f = 0; f < 480; f++) {
      const v = (f % 200) / 100 - 1;
      expect(got[f * 2]).toBe(toI16(v));
      expect(got[f * 2 + 1]).toBe(toI16(-v));
    }
    expect(ring.dropped()).toBe(0);
  });

  it('overflow drops whole blocks, never part of one, and counts every frame', () => {
    const ring = new PcmRing(256, false);
    const l = new Float32Array(128).fill(0.5);
    const r = new Float32Array(128).fill(-0.5);
    expect(ring.write(l, r, 128)).toBe(true);
    expect(ring.write(l, r, 128)).toBe(true);
    expect(ring.write(l, r, 128)).toBe(false); // full: nothing of it is written
    expect(ring.write(l, r, 100)).toBe(false);
    expect(ring.available()).toBe(256);
    expect(ring.dropped()).toBe(228);
    ring.read(new Int16Array(256)); // half read: room for one block again
    expect(ring.write(l, r, 128)).toBe(true);
    expect(ring.dropped()).toBe(228);
  });

  it('clamps and silences non-finite samples instead of wrapping them', () => {
    const ring = new PcmRing(8, false);
    ring.write(Float32Array.of(2, -2, NaN, Infinity), Float32Array.of(-Infinity, 0.25, 1, -1), 4);
    const out = new Int16Array(8);
    ring.read(out);
    expect(Array.from(out)).toEqual([32767, -32767, -32767, toI16(0.25), 0, 32767, 32767, -32767]);
  });

  it('rebuilds over the same shared buffer on the other side (toInit / from)', () => {
    if (typeof SharedArrayBuffer === 'undefined') return;
    const a = new PcmRing(16, true);
    const b = PcmRing.from(a.toInit());
    a.setAux(REC_WANT, 7);
    expect(b.aux(REC_WANT)).toBe(7);
    b.write(Float32Array.of(0.5), Float32Array.of(-0.5), 1);
    expect(a.available()).toBe(1);
  });
});

describe('Recording over the shared ring, across the real host path', () => {
  it('the WAV holds exactly the frames the limiter tap gave between the handshakes, in order', async () => {
    const o = playing();
    const ring = new PcmRing(1 << 15, false); // single-threaded here; the same code runs on a SharedArrayBuffer
    const tap = new RecordTap(ring);
    const expected: number[] = [];
    o.host.tap = (l, r, n) => {
      tap.tap(l, r, n);
      if (ring.aux(REC_ON) !== 0) for (let i = 0; i < n; i++) expected.push(toI16(l[i]), toI16(r[i]));
    };
    const sink = new RecordSink(SR);
    o.render(0.05); // before the start: nothing taken
    ring.resetConsumer();
    ring.setAux(REC_WANT, 1);
    for (let k = 0; k < 20; k++) {
      o.render(0.07); // ≈ 26 quanta between drains
      if (k % 3 === 0) sink.drain(ring);
    }
    ring.setAux(REC_WANT, 0);
    expect(ring.aux(REC_ON)).toBe(1); // still recording until the next quantum sees the stop
    o.render(0.01);
    expect(ring.aux(REC_ON)).toBe(0);
    o.render(0.05); // after the stop: nothing taken
    sink.drain(ring);
    expect(ring.dropped()).toBe(0);
    const frames = await wavFrames(sink.finish());
    expect(frames.length).toBe(expected.length);
    expect(frames.length / 2).toBeGreaterThan(1.3 * SR);
    let peak = 0;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i] !== expected[i]) throw new Error(`sample ${i}: ${frames[i]} ≠ ${expected[i]}`);
      peak = Math.max(peak, Math.abs(frames[i]));
    }
    expect(peak).toBeGreaterThan(300); // real audio, not silence
  });

  it('a stalled main thread overflows the ring: the gap is counted, nothing is reordered', async () => {
    const o = playing();
    const ring = new PcmRing(1 << 13, false); // 8192 frames
    const tap = new RecordTap(ring);
    let offered = 0;
    o.host.tap = (l, r, n) => {
      tap.tap(l, r, n);
      if (ring.aux(REC_ON) !== 0) offered += n;
    };
    const sink = new RecordSink(SR);
    ring.setAux(REC_WANT, 1);
    o.render(0.5); // 24 000 frames, nobody draining
    ring.setAux(REC_WANT, 0);
    o.render(0.01);
    sink.drain(ring);
    const kept = (await wavFrames(sink.finish())).length / 2;
    expect(kept).toBe(8192);
    expect(ring.dropped()).toBe(offered - kept);
    expect(ring.dropped()).toBeGreaterThan(15000);
  });

  it('the shared path never posts', () => {
    let posts = 0;
    const tap = new RecordTap(new PcmRing(1024, false), () => posts++);
    tap.ring!.setAux(REC_WANT, 3);
    const z = new Float32Array(128);
    for (let k = 0; k < 40; k++) tap.tap(z, z, 128);
    expect(posts).toBe(0);
  });
});

describe('Recording without shared memory (the postMessage fallback)', () => {
  it('fills preallocated blocks, hands them over in order, and takes them back', async () => {
    const o = playing();
    const sink = new RecordSink(SR);
    const expected: number[] = [];
    let recording = false;
    const back: Int16Array[] = [];
    const tap = new RecordTap(null, (buf, frames) => {
      // What the main thread does with { t: 'rec' }: copy, then send the buffer back.
      sink.push(buf.slice(0, frames * 2), frames);
      back.push(buf);
    });
    o.host.tap = (l, r, n) => {
      tap.tap(l, r, n);
      if (recording) for (let i = 0; i < n; i++) expected.push(toI16(l[i]), toI16(r[i]));
    };
    tap.start();
    recording = true;
    for (let k = 0; k < 10; k++) {
      o.render(0.1);
      while (back.length) tap.giveBack(back.pop()!);
    }
    recording = false;
    expect(tap.stop()).toBe(0);
    const frames = await wavFrames(sink.finish());
    expect(frames.length).toBe(expected.length);
    for (let i = 0; i < frames.length; i++) if (frames[i] !== expected[i]) throw new Error(`sample ${i}`);
  });

  it('takes a returned block back as the very view it was given, and ignores anything else', () => {
    const posted: Int16Array[] = [];
    const tap = new RecordTap(null, (b) => posted.push(b));
    const z = new Float32Array(128);
    tap.start();
    for (let k = 0; k < REC_CHUNK_FRAMES / 128; k++) tap.tap(z, z, 128);
    expect(posted.length).toBe(1);
    // A bare ArrayBuffer or a wrong-sized view would need a view made on the audio thread, or isn't ours: ignored.
    tap.giveBack(new ArrayBuffer(REC_CHUNK_FRAMES * 4));
    tap.giveBack(new Int16Array(16));
    const mine = new Int16Array(REC_CHUNK_FRAMES * 2);
    tap.giveBack(mine);
    for (let k = 0; k < REC_CHUNK_FRAMES / 128; k++) tap.tap(z, z, 128);
    expect(posted[1]).toBe(mine);
  });

  it('across a real MessagePort: full blocks travel as bare transferred buffers, come back, and nothing is cloned', async () => {
    const o = playing();
    const { port1: worklet, port2: main } = new MessageChannel();
    const sink = new RecordSink(SR);
    const expected: number[] = [];
    let recording = false;
    let bare = 0;
    let wrapped = 0;
    let done: () => void = () => {};
    const finished = new Promise<void>((res) => (done = res));
    // The main thread, as src/audio/host.ts does it: copy, then transfer the original back.
    main.onmessage = (e: MessageEvent) => {
      let buf: Int16Array;
      let frames: number;
      if (isRecBlock(e.data)) {
        bare++;
        buf = new Int16Array(e.data);
        frames = REC_CHUNK_FRAMES;
      } else if (e.data?.t === 'rec') {
        wrapped++;
        buf = e.data.buf;
        frames = e.data.frames;
      } else return done();
      sink.push(buf.slice(0, frames * 2), frames);
      main.postMessage(buf, [buf.buffer]);
    };
    const sent: Int16Array[] = [];
    const post = recPoster(worklet);
    const tap = new RecordTap(null, (b, f) => {
      sent.push(b);
      post(b, f);
    });
    let returned = 0;
    worklet.onmessage = (e: MessageEvent) => {
      // Back as the view itself, so the audio thread never has to make one (rule 4).
      if (e.data instanceof Int16Array) returned++;
      tap.giveBack(e.data);
    };
    o.host.tap = (l, r, n) => {
      tap.tap(l, r, n);
      if (recording) for (let i = 0; i < n; i++) expected.push(toI16(l[i]), toI16(r[i]));
    };
    tap.start();
    recording = true;
    for (let k = 0; k < 60; k++) {
      o.render(0.1);
      await new Promise((res) => setTimeout(res, 2)); // let the buffers go round
    }
    recording = false;
    expect(tap.stop()).toBe(0);
    worklet.postMessage({ t: 'recDone' });
    await finished;
    worklet.close();
    expect(bare).toBe(Math.floor(expected.length / 2 / REC_CHUNK_FRAMES));
    expect(wrapped).toBe(1); // the partial last block, with the stop
    // Transferred, not cloned: every buffer the worklet posted is detached on its side.
    for (const b of sent) expect(b.buffer.byteLength).toBe(0);
    // 6 s through a pool of 12 × 0.34 s: it can only have lasted because the buffers came back.
    expect(bare).toBeGreaterThan(REC_POOL);
    expect(returned).toBeGreaterThanOrEqual(bare);
    const frames = await wavFrames(sink.finish());
    expect(frames.length).toBe(expected.length);
    for (let i = 0; i < frames.length; i++) if (frames[i] !== expected[i]) throw new Error(`sample ${i}`);
  });

  it('a dry pool drops frames and says how many', () => {
    let held = 0;
    const tap = new RecordTap(null, () => held++); // the main thread never gives anything back
    tap.start();
    const z = new Float32Array(128);
    const quanta = Math.ceil((REC_POOL * REC_CHUNK_FRAMES) / 128) + 50;
    for (let k = 0; k < quanta; k++) tap.tap(z, z, 128);
    expect(held).toBe(REC_POOL);
    expect(tap.stop()).toBe(quanta * 128 - REC_POOL * REC_CHUNK_FRAMES);
  });
});

describe('RecordSink', () => {
  it('stops at the cap, and folds long recordings into Blobs without losing a frame', async () => {
    const sink = new RecordSink(SR, 0.5);
    const c = new Int16Array(4096 * 2).map((_, i) => i & 0x7fff);
    let capped = false;
    for (let k = 0; k < 10 && !capped; k++) capped = sink.push(c.slice(), 4096);
    expect(capped).toBe(true);
    expect(sink.frames).toBe(24000);
    expect((await wavFrames(sink.finish())).length).toBe(48000);
    const fold = RecordSink.FOLD_FRAMES;
    RecordSink.FOLD_FRAMES = 5000;
    try {
      const s2 = new RecordSink(SR);
      for (let k = 0; k < 7; k++) s2.push(new Int16Array(2000 * 2).fill(k), 2000);
      const f = await wavFrames(s2.finish());
      expect(f.length).toBe(14000 * 2);
      for (let k = 0; k < 7; k++) expect(f[k * 4000]).toBe(k);
    } finally {
      RecordSink.FOLD_FRAMES = fold;
    }
  });
});
