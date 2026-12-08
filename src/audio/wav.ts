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
