/**
 * INSTALL THIS UNIT (SERVICE MENU, owner Session 7): always shown, so a player can always find out how to keep
 * the unit on their device. Chrome and Edge offer a real prompt (beforeinstallprompt); everywhere else the row
 * says, in a few words, where the browser keeps its own install command. Pure, so it's testable.
 */

export interface InstallInfo {
  /** The button can show the browser's own prompt. */
  canPrompt: boolean;
  /** Second line, under INSTALL THIS UNIT. */
  note: string;
}

export interface InstallEnv {
  installed: boolean;
  installable: boolean;
  userAgent: string;
  /** iPadOS reports a Mac user agent; touch points tell them apart. */
  maxTouchPoints?: number;
  /** A dev server never registers the service worker, so no browser will offer to install it. */
  dev?: boolean;
}

export function installInfo(env: InstallEnv): InstallInfo {
  if (env.installed) return { canPrompt: false, note: 'INSTALLED. WORKS OFFLINE' };
  if (env.installable) return { canPrompt: true, note: 'WORKS OFFLINE' };
  if (env.dev) return { canPrompt: false, note: 'NEEDS THE RELEASE BUILD' };
  const ua = env.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (env.maxTouchPoints ?? 0) > 1);
  if (ios) return { canPrompt: false, note: 'SHARE, THEN ADD TO HOME SCREEN' };
  const android = /Android/.test(ua);
  if (/Firefox\//.test(ua)) return { canPrompt: false, note: android ? 'MENU, THEN INSTALL' : 'NOT IN FIREFOX. TRY CHROME' };
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua)) return { canPrompt: false, note: 'FILE, THEN ADD TO DOCK' };
  return { canPrompt: false, note: android ? 'MENU, THEN INSTALL APP' : 'ADDRESS BAR, INSTALL ICON' };
}

/** 7×7 pixel icons for the PAUSE key and the pause screen (the character ROM is full). */
export const PAUSE_ICON: readonly string[] = ['.......', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.......'];
export const PLAY_ICON: readonly string[] = ['.#.....', '.##....', '.###...', '.####..', '.###...', '.##....', '.#.....'];
