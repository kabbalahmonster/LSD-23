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

/**
 * Socket-level ops added in Session 3 (proposed for `Op` in core/protocol.ts; they live here until the
 * lead moves them). Sent with `RequestWriter.system(time, op, −1, …fields)`.
 *
 *  setKit 36   socket (0/1), kit 0..2 — the installed chip's kit (default + 2 variants). The selection is
 *              added to the chip's own kit header byte, so Corruption can still move it. It survives a
 *              hot-swap (kit n on the new chip).
 *  dejaVu 37   barSamples (≤ 0: one bar at the last setTempoInfo), level 0..1 (≤ 0: 0.9) — replay the
 *              last bar of the post-chip mix over the live mix, for one bar, then let go. Safety still
 *              follows: the replay sits before the limiter.
 *  chipByte 60 address, byte — a Chip panel edit into live Working Memory, on its sample, for a chip whose
 *              factory tables the host has just written there (it follows the swap in the ring). Only a
 *              sound chip's own tables: anything else is ignored.
 *  setSplit 61 units on socket A (0..23) — the split moves with no swap, no reset and no clunk: the Daughterboard control
 *              and Threshold migration. Voices stay where they are unless a socket's share reaches 0 or leaves it.
 *  chime 62    chime row (src/data/consoles.ts) + 1, root Hz (optional) — a boot chime with no swap: a video swap that makes a Console.
 *  crossBus 63 socket, start, end, amount — open a chip's Cross-Bus window (src/data/cross-bus.ts); start < 0 closes it.
 *  fakeCrash 64 durationSamples (≤ 0 ends one now), loopSamples, level 0..1 — Corruption stage 5 (13): the post-chip mix
 *              freezes into a short looping buffer for that long, then crossfades back. The chips keep running underneath,
 *              so the groove returns in time. A Contact Tick down stutters the loop. Contact Ticks and the limiter follow it.
 */
export const SocketOp = { setKit: 36, dejaVu: 37, chipByte: 60, setSplit: 61, chime: 62, crossBus: 63, fakeCrash: 64 } as const;

/** Host-internal voice ids: Wake Chord −5001…−5004 (socket-host), boot chime −5101…−5106. */
export const BOOT_IDS = [-5101, -5102, -5103, -5104, -5105, -5106] as const;
