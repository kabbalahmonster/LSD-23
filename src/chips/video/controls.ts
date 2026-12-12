/**
 * Video chips' Chip panel controls (D55), by chip id. Pure data: the panel builds its controls from this, the Sim
 * accepts an edit only at one of these addresses, and Cartridges keep only these (`videoEdits`). A chip with no
 * entry has no controls. A new chip with controls adds one line here and sets `controls` on its descriptor.
 *
 * A control's `addr` is its HOME address: where its byte sits when the chip is in its home video bank (28, D61). It's
 * the register's public name (the panel, the datasheet, a Cartridge's `videoEdits`), and for the first row it's the
 * address it always had, so older Cartridges load unchanged. Video tables are installed on seat now, in one of two
 * banks (memory/video-seat.ts): the Sim keeps the edit by this address and writes it to wherever the chip's bank is,
 * at the same offset (`videoAddrIn`), whenever the chip is seated. No two controls share a home address (tested).
 *
 * Controls are enums for now (the panel shows them as a row of buttons, eight options at most).
 */
import type { ChipParameter } from '../../audio/socket';
import { VideoChipId } from '../../core/types';
import { MEM_SIZE } from '../../memory/map';
import { CATHODE_CONTROLS } from './cathode/controls';
import { installCathodeRom } from './cathode/rom';

interface VideoControlSet {
  controls: ReadonlyArray<ChipParameter>;
  /** The chip's ROM installer, for factory bytes (never Working Memory, so damage doesn't show as a setting). */
  install: (rom: Uint8Array) => void;
}

const SETS: Readonly<Record<number, VideoControlSet>> = {
  [VideoChipId.Cathode]: { controls: CATHODE_CONTROLS, install: installCathodeRom },
};

/** The controls a video chip shows in the Chip panel (none for most). */
export const videoControlsOf = (id: number): ReadonlyArray<ChipParameter> => SETS[id]?.controls ?? [];

const EDITABLE = new Map<number, number>();
for (const [id, set] of Object.entries(SETS)) for (const c of set.controls) EDITABLE.set(c.addr, Number(id));

/** A Chip panel edit may write a video chip's table only at one of its controls' bytes. */
export const isVideoEditable = (addr: number): boolean => Number.isInteger(addr) && EDITABLE.has(addr);

/** The video chip a control's home address belongs to, or −1. */
export const videoChipOf = (addr: number): number => EDITABLE.get(addr) ?? -1;

/**
 * A Cartridge's `videoEdits` address → the control's home address, or −1 if it names no control. Cartridges written
 * before the video banks (28) saved the absolute address of the byte, which for every first-row chip was its home
 * address: they translate to themselves. Where the byte lives now is decided at seat time (`videoAddrIn`).
 */
export const videoControlFromCartridge = (addr: number): number => (isVideoEditable(addr) ? addr : -1);

/** Most a Cartridge can carry: one per control. */
export const MAX_VIDEO_EDITS = EDITABLE.size;

let factory: Uint8Array | null = null;
/** The factory byte at a video control's address (0 for anything else). */
export function videoFactoryByte(addr: number): number {
  if (!isVideoEditable(addr)) return 0;
  if (!factory) {
    factory = new Uint8Array(MEM_SIZE);
    for (const set of Object.values(SETS)) set.install(factory);
  }
  return factory[addr];
}
