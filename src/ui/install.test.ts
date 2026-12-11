import { describe, it, expect } from 'vitest';
import { installInfo } from './install';

const CHROME_DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const FIREFOX_ANDROID = 'Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';

const base = { installed: false, installable: false, userAgent: CHROME_DESKTOP };

describe('INSTALL THIS UNIT', () => {
  it('installed wins, then the real prompt', () => {
    expect(installInfo({ ...base, installed: true, installable: true })).toEqual({ canPrompt: false, note: 'INSTALLED. WORKS OFFLINE' });
    expect(installInfo({ ...base, installable: true })).toEqual({ canPrompt: true, note: 'WORKS OFFLINE' });
  });
  it('a dev server says why there is no prompt', () => {
    expect(installInfo({ ...base, dev: true }).note).toBe('NEEDS THE RELEASE BUILD');
  });
  it('every browser without a prompt gets its own directions', () => {
    expect(installInfo({ ...base, userAgent: IPHONE }).note).toBe('SHARE, THEN ADD TO HOME SCREEN');
    expect(installInfo({ ...base, userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }).note).toBe('SHARE, THEN ADD TO HOME SCREEN');
    expect(installInfo({ ...base, userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }).note).toBe('FILE, THEN ADD TO DOCK');
    expect(installInfo({ ...base, userAgent: FIREFOX }).note).toBe('NOT IN FIREFOX. TRY CHROME');
    expect(installInfo({ ...base, userAgent: FIREFOX_ANDROID }).note).toBe('MENU, THEN INSTALL');
    expect(installInfo({ ...base, userAgent: CHROME_ANDROID }).note).toBe('MENU, THEN INSTALL APP');
    expect(installInfo(base).note).toBe('ADDRESS BAR, INSTALL ICON');
  });
  it('notes fit the menu (pixel font, one line)', () => {
    for (const ua of [CHROME_DESKTOP, CHROME_ANDROID, IPHONE, FIREFOX, FIREFOX_ANDROID, IPAD_AS_MAC]) {
      expect(installInfo({ ...base, userAgent: ua }).note.length).toBeLessThanOrEqual(30);
    }
  });
});
