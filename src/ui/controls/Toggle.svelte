<!-- A rocker switch with a pilot lamp. -->
<script lang="ts">
  import PixelText from '../font/PixelText.svelte';
  import { hex } from '../physics';
  import { wake, actions } from '../state.svelte';
  import { panAt } from '../blip';
  const blipKey = {};

  interface Props {
    label: string;
    on: boolean;
    hue?: number;
    note?: string;
    disabled?: boolean;
    onchange: (v: boolean) => void;
  }
  let { label, on, hue = 0x9fd8ff, note = '', disabled = false, onchange }: Props = $props();
</script>

<button
  type="button"
  class="tg"
  class:on
  role="switch"
  aria-checked={on}
  aria-label={label}
  {disabled}
  style="--hue:{hex(hue)}"
  onclick={(e) => {
    wake();
    const next = !on;
    onchange(next);
    // Controls that sound: up a fifth for on, back down for off.
    const r = e.currentTarget.getBoundingClientRect();
    actions.blip(blipKey, next ? 0.79 : 0.5, panAt(r.right - 20, innerWidth), { force: true });
  }}
>
  <span class="lamp"></span>
  <span class="txt">
    <PixelText text={label.toUpperCase()} size={1} color={on ? 'var(--ink)' : 'var(--dim)'} decorative />
    <!-- Word by word, so a long note wraps on a narrow phone instead of pushing the rocker off the panel. -->
    {#if note}<span class="note">{#each note.toUpperCase().split(' ') as w, i (i)}<PixelText text={w} size={1} color="var(--faint)" decorative />{/each}</span>{/if}
  </span>
  <span class="rocker"><span class="knob"></span></span>
</button>

<style>
  .tg {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 34px;
    width: 100%;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .tg:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .txt {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }
  .note {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 5px;
  }
  .rocker {
    flex: none;
  }
  .lamp {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: rgba(150, 180, 255, 0.14);
    transition:
      background-color 0.25s,
      box-shadow 0.25s;
  }
  .on .lamp {
    background: var(--hue);
    box-shadow:
      0 0 4px var(--hue),
      0 0 10px color-mix(in srgb, var(--hue) 50%, transparent);
  }
  .rocker {
    position: relative;
    width: 34px;
    height: 16px;
    border-radius: 2px;
    background: #07090e;
    box-shadow:
      inset 0 1px 2px rgba(0, 0, 0, 0.9),
      0 0 0 1px rgba(150, 180, 255, 0.16);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 12px;
    border-radius: 1px;
    background: linear-gradient(180deg, #232a3a, #0f131c);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
    transition:
      transform 0.32s cubic-bezier(0.3, 1.6, 0.5, 1),
      background 0.2s;
  }
  .on .knob {
    transform: translateX(16px);
    background: linear-gradient(180deg, color-mix(in srgb, var(--hue) 70%, #fff 10%), color-mix(in srgb, var(--hue) 45%, #000));
  }
  .tg:focus-visible .rocker {
    outline: 1px dashed var(--focus);
    outline-offset: 3px;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .tg {
      min-height: 44px;
    }
  }
</style>
