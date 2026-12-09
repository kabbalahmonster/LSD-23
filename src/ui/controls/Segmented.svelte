<!-- A row of latching console buttons (radio group). -->
<script lang="ts">
  import PixelText from '../font/PixelText.svelte';
  import { hex } from '../physics';
  import { wake, actions } from '../state.svelte';
  import { panAt } from '../blip';

  interface Props {
    label: string;
    options: { value: number; label: string; disabled?: boolean }[];
    value: number;
    hue?: number;
    onchange: (v: number) => void;
  }
  let { label, options, value, hue = 0x9fd8ff, onchange }: Props = $props();

  const blipKey = {};
  function pick(v: number, el?: HTMLElement | null): void {
    wake();
    if (v === value) return;
    onchange(v);
    // Controls that sound: each button is a step up the scale.
    const i = options.findIndex((o) => o.value === v);
    const r = el?.getBoundingClientRect();
    actions.blip(blipKey, options.length > 1 ? i / (options.length - 1) : 0.5, r ? panAt(r.left + r.width / 2, innerWidth) : 0, { steps: Math.max(2, Math.min(14, options.length - 1)), force: true });
  }
  function key(e: KeyboardEvent, i: number): void {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    let j = i;
    do j = (j + d + options.length) % options.length;
    while (options[j].disabled && j !== i);
    const next = (e.currentTarget as HTMLElement).parentElement?.children[j] as HTMLElement | undefined;
    pick(options[j].value, next);
    next?.focus();
  }
</script>

<div class="seg-wrap">
  <PixelText text={label.toUpperCase()} size={1} color="var(--dim)" decorative />
  <div class="seg" role="radiogroup" aria-label={label} style="--hue:{hex(hue)}">
    {#each options as o, i (o.value)}
      <button
        type="button"
        role="radio"
        aria-checked={o.value === value}
        aria-label={o.label}
        tabindex={o.value === value ? 0 : -1}
        disabled={o.disabled}
        class:on={o.value === value}
        onclick={(e) => pick(o.value, e.currentTarget)}
        onkeydown={(e) => key(e, i)}
      >
        <PixelText text={o.label.toUpperCase()} size={1} color={o.value === value ? hex(hue) : 'var(--ink)'} glow={o.value === value} decorative />
      </button>
    {/each}
  </div>
</div>

<style>
  .seg-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .seg {
    display: flex;
    gap: 3px;
    flex-wrap: wrap;
  }
  button {
    all: unset;
    box-sizing: border-box;
    min-height: 30px;
    min-width: 36px;
    padding: 0 8px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #0b0e15;
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.07),
      0 0 0 1px rgba(150, 180, 255, 0.14),
      0 2px 0 #04050a;
    cursor: pointer;
    transition:
      transform 0.07s,
      box-shadow 0.2s;
    -webkit-tap-highlight-color: transparent;
  }
  button:active {
    transform: translateY(2px);
  }
  button.on {
    transform: translateY(1px);
    box-shadow:
      inset 0 0 10px color-mix(in srgb, var(--hue) 22%, transparent),
      0 0 0 1px color-mix(in srgb, var(--hue) 65%, transparent),
      0 1px 0 #04050a;
  }
  button:disabled {
    opacity: 0.3;
    cursor: default;
  }
  button:focus-visible {
    outline: 1px dashed var(--focus);
    outline-offset: 2px;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    button {
      min-height: 44px;
      min-width: 44px;
    }
  }
</style>
