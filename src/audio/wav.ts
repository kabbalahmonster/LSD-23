/** WAV encoding (no dependencies, safe to import on the main thread). */

/** Encode stereo Float32 as a 16-bit PCM WAV (tests, crawler output, lab export). */
export function encodeWav(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const dv = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 4, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    dv.setInt16(o, Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), true);
    dv.setInt16(o + 2, Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), true);
    o += 4;
  }
  return new Uint8Array(buf);
}

/** 44-byte header of a 16-bit stereo PCM WAV holding `frames` frames. */
export function wavHeader(frames: number, sampleRate: number): Uint8Array {
  const buf = new ArrayBuffer(44);
  const dv = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  const bytes = frames * 4;
  str(0, 'RIFF'); dv.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, bytes, true);
  return new Uint8Array(buf);
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * WAV parts from interleaved stereo Int16 chunks, with no Float copy and no full-size buffer: the header
 * plus the chunks themselves (byte-swapped copies only on a big-endian machine). A 23-minute recording
 * stays ~265 MB of Int16 instead of ~530 MB of Float32 plus a WAV copy (20 §Budgets: 300 MB).
 */
export function wavPartsFromInt16(chunks: readonly Int16Array[], frames: number, sampleRate: number): Uint8Array[] {
  const parts: Uint8Array[] = [wavHeader(frames, sampleRate)];
  let left = frames * 2;
  for (const c of chunks) {
    if (left <= 0) break;
    const n = Math.min(c.length - (c.length % 2), left);
    left -= n;
    let v = n === c.length ? c : c.subarray(0, n);
    if (!LITTLE_ENDIAN) {
      const sw = new Int16Array(n);
      const dv = new DataView(sw.buffer);
      for (let i = 0; i < n; i++) dv.setInt16(i * 2, v[i], true);
      v = sw;
    }
    parts.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  }
  return parts;
}
