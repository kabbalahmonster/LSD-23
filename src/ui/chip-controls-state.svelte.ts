/** The panel's copy of the player's chip edits: what the controls show, and what goes to the Sim. */
import { Intent } from '../core/protocol';
import { addrOf, halfOf, isChipEditable, keyOf, MAX_CHIP_EDITS } from '../memory/chip-edits';
import { factoryByte, type PanelEdits } from './chip-controls';
import { actions } from './state.svelte';

export const panelEdits: PanelEdits = $state({});

const total = (): number => Object.values(panelEdits).reduce((n, e) => n + Object.keys(e).length, 0);

/** Same rule as the Sim: back to the factory byte drops the edit, and past the limit nothing new is taken. */
export function setChipByte(id: number, addr: number, byte: number): void {
  const key = keyOf(addr);
  const factory = factoryByte(id, key);
  const edits = (panelEdits[id] ??= {});
  if ((edits[key] ?? factory) === byte) return;
  if (byte === factory) delete edits[key];
  else {
    if (edits[key] === undefined && total() >= MAX_CHIP_EDITS) return;
    edits[key] = byte;
  }
  actions.send(Intent.chipEdit, addr, byte);
}

export const editCount = (id: number): number => Object.keys(panelEdits[id] ?? {}).length;

/** Factory settings: every edit on this chip goes back through the same Intent. */
export function resetChip(id: number, half: 0 | 1): void {
  for (const k of Object.keys(panelEdits[id] ?? {})) {
    const key = Number(k);
    actions.send(Intent.chipEdit, addrOf(half, key), factoryByte(id, key));
  }
  delete panelEdits[id];
}

/** Start from a restored Cartridge: its edits belong to the chips it names. */
export function loadPanelEdits(edits: ReadonlyArray<readonly [number, number]>, chips: ReadonlyArray<{ id: number }>, bench: ReadonlyArray<readonly [number, number, number]> = []): void {
  for (const [chip, key, byte] of bench) (panelEdits[chip] ??= {})[key] = byte;
  for (const [addr, byte] of edits) {
    const chip = isChipEditable(addr) ? chips[halfOf(addr)] : undefined;
    if (chip) (panelEdits[chip.id] ??= {})[keyOf(addr)] = byte;
  }
}
