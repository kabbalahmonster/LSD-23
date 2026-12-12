/**
 * Video chips' Chip panel controls (D55), by chip id. Pure data: the panel builds its controls from this, the Sim
 * accepts an edit only at one of these addresses, and Cartridges keep only these (`videoEdits`). A chip with no
 * entry has no controls. A new chip with controls adds one line here and sets `controls` on its descriptor.
 *
 * Every video chip's tables are installed at boot and stay in Working Memory whichever chip is seated, so an edit is
 * just its address and byte: it waits in place for the chip to be seated again.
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
