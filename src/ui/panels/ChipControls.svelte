<!--
  The seated sound chip's own controls (06 "tick macros", 15 "own unique parameters", 03 "algorithm,
  ratios, envelope"), built from its descriptor. No chip is named here: a new chip brings its own list.
  Every edit is an Intent.chipEdit: a legitimate Working Memory write that the chip reads through its
  own safe decoders. Every target is at least 44 px.
-->
<script lang="ts">
  import { ui, actions, wake } from '../state.svelte';
  import { ROLE_NAMES } from '../../core/types';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Segmented from '../controls/Segmented.svelte';
  import PadButton from '../controls/PadButton.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { ICON } from '../font/charrom';
  import { panAt } from '../blip';
  import { hex } from '../physics';
  import { chipInfo } from '../bay';
  import { byteAt, bytePos, chipDesc, macroRows, operandStep, operandValue, optionByte, optionOf, panelParameters, paramAddr, patchAddr, posByte, spoken, TICK_OPS, type ByteField, type MacroRow } from '../chip-controls';
  import { editCount, panelEdits, resetChip, setChipByte } from '../chip-controls-state.svelte';

  interface Props {
    /** The socket selected in the Bay. A video socket shows Sound A's controls. */
    sel: number;
  }
  let { sel }: Props = $props();

  const HUE = 0xffe9a8;
  /** More options than this don't fit as buttons on a phone: step through them instead. */
  const MAX_BUTTONS = 8;

  const half = $derived<0 | 1>(sel === 1 && ui.chipB >= 0 ? 1 : 0);
  const chip = $derived(half === 1 ? ui.chipB : ui.chipA);
  const desc = $derived(chipDesc(chip));
  const info = $derived(chipInfo('sound', chip));
  const params = $derived(desc ? panelParameters(desc) : []);
  const table = $derived(desc?.patchTable);
  const kit = $derived(Math.max(0, Math.min(2, ui.kit)));

  let benchOpen = $state(false);
  let role = $state(0);
  let group = $state(0);
  const groups = $derived(table ? [...new Set(table.fields.map((f) => f.group))] : []);
  const groupFields = $derived(table ? table.fields.filter((f) => f.group === (groups[group] ?? '')) : []);
  const rows = $derived(benchOpen ? macroRows(panelEdits, chip, half, role) : []);
  const edited = $derived(editCount(chip));

  const read = (addr: number): number => byteAt(panelEdits, chip, addr);
  const write = (addr: number, byte: number): void => {
    wake();
    setChipByte(chip, addr, byte);
  };
  const pulse = (el: HTMLElement, pos: number, steps: number): void => {
    const r = el.getBoundingClientRect();
    actions.blip(el, pos, panAt(r.left + r.width / 2, innerWidth), { steps, force: true });
  };

  function stepOption(f: ByteField, addr: number, dir: 1 | -1, el: HTMLElement): void {
    const n = f.options?.length ?? 1;
    const i = (optionOf(f, read(addr)) + dir + n) % n;
    write(addr, optionByte(f, i));
    pulse(el, i / Math.max(1, n - 1), Math.min(14, n - 1));
  }
  function stepOperand(r: MacroRow, dir: 1 | -1, el: HTMLElement): void {
    const b = operandStep(r, dir);
    write(r.addr + 1, b);
    pulse(el, b / 255, 14);
  }
  function nextOp(r: MacroRow, el: HTMLElement): void {
    const op = (r.op + 1) & 15;
    write(r.addr, op);
    pulse(el, op / 15, 14);
  }
  const label = (s: string): string => s.toUpperCase();
  const signedText = (v: number): string => (v > 0 ? `+${v}` : String(v));
</script>

{#snippet stepper(aria: string, value: string, onstep: (dir: 1 | -1, el: HTMLElement) => void)}
  <button type="button" class="key" aria-label="{aria}: down" onclick={(e) => onstep(-1, e.currentTarget)}>
    <PixelText text={String.fromCharCode(ICON.left)} size={1} color="var(--dim)" decorative />
  </button>
  <span class="val" aria-live="polite"><PixelText text={value} size={1} color="var(--ink)" /></span>
  <button type="button" class="key" aria-label="{aria}: up" onclick={(e) => onstep(1, e.currentTarget)}>
    <PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--dim)" decorative />
  </button>
{/snippet}

{#snippet field(f: ByteField & { label: string }, addr: number)}
  {#if f.decode === 'enum' && (f.options?.length ?? 0) > MAX_BUTTONS}
    <div class="row">
      <span class="name"><PixelText text={label(f.label)} size={1} color="var(--dim)" decorative /></span>
      {@render stepper(f.label, label(spoken(f, read(addr))), (dir, el) => stepOption(f, addr, dir, el))}
    </div>
  {:else if f.decode === 'enum'}
    <Segmented
      label={f.label}
      hue={HUE}
      value={optionOf(f, read(addr))}
      options={(f.options ?? []).map((o, i) => ({ value: i, label: o }))}
      onchange={(i) => write(addr, optionByte(f, i))}
    />
  {:else}
    <PhysSlider big label={f.label} hue={HUE} value={bytePos(f, read(addr))} format={() => spoken(f, read(addr))} onchange={(p) => write(addr, posByte(f, p))} />
  {/if}
{/snippet}

{#if desc && info}
  <div class="sec head"><PixelText text="{info.part} ADJUSTMENTS" size={1} color="var(--gold)" /></div>
  <!-- Controls hold their position, so a new chip, voice or group means new controls. -->
  {#key `${chip}:${half}`}
    <div class="ctl" role="group" aria-label="{info.name} adjustments">
      {#each params as p (p.id)}
        {@render field(p, paramAddr(p, half))}
      {/each}
    </div>
  {/key}

  <button type="button" class="sec fold" aria-label="Bench Work, voids warranty" aria-expanded={benchOpen} onclick={() => (benchOpen = !benchOpen)}>
    <PixelText text="BENCH WORK" size={1} color="var(--gold)" decorative />
    <PixelText text="VOIDS WARRANTY {benchOpen ? '-' : '+'}" size={1} color="var(--faint)" decorative />
  </button>
  {#if benchOpen}
    <div class="ctl" role="group" aria-label="Bench work">
      <Segmented label="Voice" hue={HUE} value={role} options={ROLE_NAMES.map((n, i) => ({ value: i, label: n }))} onchange={(r) => (role = r)} />

      <div class="sub"><PixelText text="TICK MACRO" size={1} color="var(--dim)" /></div>
      <ol class="macro" aria-label="Tick macro for {ROLE_NAMES[role]}">
        {#each rows as r (r.addr)}
          <li class="row" class:rel={r.release}>
            <button type="button" class="key op" aria-label="Instruction {TICK_OPS[r.op].name}: next instruction" onclick={(e) => nextOp(r, e.currentTarget)}>
              <PixelText text={label(TICK_OPS[r.op].name)} size={1} color={r.release ? 'var(--dim)' : hex(HUE)} decorative />
            </button>
            {@render stepper(TICK_OPS[r.op].name, TICK_OPS[r.op].signed ? signedText(operandValue(r)) : String(operandValue(r)), (dir, el) => stepOperand(r, dir, el))}
          </li>
        {/each}
      </ol>

      {#if table}
        <div class="sub"><PixelText text="PATCH" size={1} color="var(--dim)" /></div>
        {#if groups.length > 1}
          <Segmented label="Section" hue={HUE} value={group} options={groups.map((g, i) => ({ value: i, label: g || 'Main' }))} onchange={(g) => (group = g)} />
        {/if}
        {#key `${chip}:${half}:${kit}:${role}:${group}`}
          {#each groupFields as f (f.id)}
            {@render field(f, patchAddr(desc, f.offset, half, kit, role))}
          {/each}
        {/key}
      {/if}
    </div>
  {/if}

  {#if edited > 0}
    <div class="ctl factory">
      <PadButton wide label="Factory settings" sub="{edited} {edited === 1 ? 'byte' : 'bytes'} off the sheet" aria="Return {info.name} to factory settings" hue={HUE} ontap={() => resetChip(chip, half)} />
    </div>
  {/if}
{/if}

<style>
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .fold {
    all: unset;
    box-sizing: border-box;
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 44px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
    cursor: pointer;
  }
  .fold:focus-visible,
  .key:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .ctl {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  /* The console's buttons, at touch size. */
  .ctl :global(.seg button) {
    min-height: 44px;
    min-width: 44px;
  }
  .factory :global(button) {
    min-height: 44px;
  }
  .sub {
    padding-top: 4px;
  }
  .macro {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(64px, 1fr) 44px minmax(48px, 64px) 44px;
    align-items: center;
    gap: 4px;
  }
  .row.rel {
    opacity: 0.72;
  }
  .name {
    display: flex;
    align-items: center;
  }
  .val {
    display: grid;
    place-items: center;
  }
  .key {
    all: unset;
    box-sizing: border-box;
    min-width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #0b0e15;
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.07),
      0 0 0 1px rgba(150, 180, 255, 0.14),
      0 2px 0 #04050a;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .key:active {
    transform: translateY(2px);
  }
  .op {
    justify-items: start;
    padding-left: 8px;
  }
</style>
