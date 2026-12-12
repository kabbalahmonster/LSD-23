/**
 * Silt with the camera (26, N1): LCD dots 1, 2 or 3 times their Home size on a lattice fixed to the world. The dither
 * scrolls with the world, and the controller's latch and the crystal shift with it (the LCD's hardware scroll); the
 * row drivers, the refresh scan and stuck pixels belong to the glass.
 */
import { cameraSuite } from '../camera-suite.testkit';
import { FrameSignals } from '../signals';
import { SiltLcd, SILT_PX } from './lcd';
import { newSiltTable, readSiltTable } from './table';

cameraSuite(
  'Silt',
  () => {
    const lcd = new SiltLcd();
    const table = newSiltTable();
    const sig = new FrameSignals();
    let out = new Uint8Array(4);
    return {
      frame: (f) => {
        readSiltTable(f.memory, table);
        sig.update(f);
        lcd.build(f, table, sig);
      },
      lat: lcd.lat,
      w: () => lcd.w,
      h: () => lcd.h,
      x0: () => lcd.x0,
      yTop: () => lcd.yTop,
      k: () => lcd.k,
      light: (i) => lcd.lum[i],
      sig: (i) => lcd.shade[i],
      persist: (i) => lcd.disp[i],
      shock: () => sig.shock,
      numbers: () => [lcd.lum, lcd.disp, lcd.patI],
      snapshot: () => [lcd.out.slice(), lcd.latched.slice(), lcd.disp.slice(), lcd.shade.slice()],
      rgba: () => {
        const n = lcd.w * lcd.h;
        if (out.length !== n * 4) out = new Uint8Array(n * 4);
        const T = table.tints;
        for (let i = 0; i < n; i++) {
          const d = lcd.disp[i];
          for (let ch = 0; ch < 3; ch++) {
            const c1 = T[ch], c2 = T[3 + ch], c3 = T[6 + ch];
            const v = d <= 0 ? 0 : d < 1 ? c1 * d : d < 2 ? c1 + (c2 - c1) * (d - 1) : c2 + (c3 - c2) * Math.min(1, d - 2);
            out[i * 4 + ch] = Math.round(Math.max(0, Math.min(1, v)) * 255);
          }
          out[i * 4 + 3] = 255;
        }
        return { data: out, bw: lcd.w, bh: lcd.h, sub: 1 };
      },
      homePx: (short) => short / SILT_PX,
    };
  },
  SILT_PX,
);
