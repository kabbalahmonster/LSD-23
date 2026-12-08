/**
 * Reserved voice ids on the socket (chip-internal ids are negative, see socket.ts).
 * UI blips (06 "controls that sound", Intent.uiBlip): ids UI_BLIP_ID − 0 … UI_BLIP_ID − (UI_BLIP_IDS − 1).
 * A chip plays a Strike on one of these ids on a voice outside the unit pool: no claim, no units,
 * never counted by Pressure, quiet by construction. Chips that can't do this ignore them.
 * (Proposed for socket.ts; lives here until the lead moves it.)
 */
export const UI_BLIP_ID = -7_000_000;
export const UI_BLIP_IDS = 4;
export const isUiBlipId = (id: number): boolean => id <= UI_BLIP_ID && id > UI_BLIP_ID - UI_BLIP_IDS;

/**
 * Inspector patch slots (setObjectValue field 6, 0..7), by label. Each chip maps a slot to its own timbre
 * for that character; Halcyon uses the patch of the named role. Sent as Claim field 5 (slot + 1; −1 clears).
 */
export const PATCH_SLOT_LABELS = ['BRASS', 'GLASS', 'SLAP', 'WARM', 'PLUCK', 'METAL', 'TICK', 'DRUM'] as const;
