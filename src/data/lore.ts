/**
 * Lore channels that aren't anywhere else (18 "How the story reaches the player", D29, D53). Pure data.
 * Rule one: never explain. Operator 24 is a fault nobody can account for; nothing here connects it to anything.
 *
 * Other channels live with what shows them: boot screens in ui/bay.ts (and the chimes in data/consoles.ts), fault
 * lines in memory/corruption-faults.ts and ui/bay.ts, Cartridge small print in ui/label.ts, Socket 24 and the 24th
 * pip in ui/xray/. The Service Manual is public/service-manual.html.
 */

/** Static rows on the X-Ray info block, [key, value], drawn after the live ones. Keys are at most 5 characters. */
export const XRAY_LORE_ROWS: ReadonlyArray<readonly [string, string]> = [['OP 24', 'NOT FITTED']];

/** The Service Manual (D29): a real document, offered for download from the bottom of the SERVICE MENU only. */
export const SERVICE_MANUAL = {
  /** Under public/, so it ships as a static file and the service worker precaches it. */
  path: 'service-manual.html',
  /** The name it saves under. */
  fileName: 'LSD-23-Service-Manual.html',
  /** What the Service Menu row prints: label, then a faint part number. */
  label: 'SERVICE MANUAL',
  part: 'LSD-23-SM REV.C',
} as const;

/**
 * Words an Operator 24 line must never contain (18 "Easter eggs", 25 limit 1): anything that would connect it to
 * touch, the screen, the reader or the Outside. Also "asked / awaiting / answer", which came too close in
 * Session 4 when read together. Tests run every Operator 24 line through this.
 */
export const OP24_NEVER =
  /\b(YOU|YOUR|PLAYER|USER|OBSERVER|FINGERS?|TOUCH\w*|HANDS?|SCREEN|GLASS|OUTSIDE|HUMAN|PERSON|SOMEONE|WHO|ASK\w*|AWAIT\w*|ANSWER\w*|INPUT|PRESS\w*|HELD|HOLD\w*)\b/i;
