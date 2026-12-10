/**
 * Cathode's Chip panel controls (D55): the phosphor and scope registers of its vector ROM (rom.ts, $8802 and $8803).
 * Pure data, so the panel and the Sim can know them without loading the chip. Both are enums the beam reads through
 * decEnum, so any byte is safe; the factory byte (0) is Auto phosphor and Scope off.
 */
import type { ChipParameter } from '../../../audio/socket';
import { CATHODE_ROM_BASE, CR, PHOSPHOR, SCOPE } from './rom';

export const CATHODE_CONTROLS: ReadonlyArray<ChipParameter> = [
  {
    id: 'phosphor',
    label: 'Phosphor',
    addr: CATHODE_ROM_BASE + CR.phosphor,
    min: 0,
    max: PHOSPHOR.length - 1,
    decode: 'enum',
    // Same order as PHOSPHOR: auto (from the Dimension), green, amber, white, duo (two-colour overlay).
    options: ['Auto', 'Green', 'Amber', 'White', 'Duo'],
  },
  {
    id: 'scope',
    label: 'Scope',
    addr: CATHODE_ROM_BASE + CR.scope,
    min: 0,
    max: SCOPE.length - 1,
    decode: 'enum',
    // Same order as SCOPE: off, overlay (the trace behind the world), scope (the trace leads, the world faint behind; D57).
    options: ['Off', 'Overlay', 'Scope'],
  },
];
