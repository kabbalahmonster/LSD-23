<!--
  The Hardware Bay's DATASHEET control (D54): opens the datasheet browser at this chip's sheet. A 44 px target in the
  pixel font. Only this and open.ts are in the first-load bundle; the browser loads when it's first pressed.
-->
<script lang="ts">
  import PixelText from '../font/PixelText.svelte';
  import { hex } from '../physics';
  import { actions, wake } from '../state.svelte';
  import { panAt } from '../blip';
  import type { ChipKind } from '../bay';
  import { openDatasheet } from './open';

  interface Props {
    kind: ChipKind;
    id: number;
    /** Chip name, for the accessible name. */
    name: string;
    hue?: number;
  }
  let { kind, id, name, hue = 0x9fd8ff }: Props = $props();
  let el: HTMLButtonElement | undefined = $state();
  const blipKey = {};

  function open(): void {
    wake();
    if (el) {
      const r = el.getBoundingClientRect();
      actions.blip(blipKey, 0.78, panAt(r.left + r.width / 2, innerWidth), { force: true });
    }
    void openDatasheet(kind, id, el);
  }
</script>

<button bind:this={el} type="button" class="ds-btn" style="--hue:{hex(hue)}" aria-label="Datasheet for {name}" aria-haspopup="dialog" onclick={open}>
  <PixelText text="DATASHEET" size={1} color="var(--ink)" decorative />
</button>

<style>
  .ds-btn {
    all: unset;
    box-sizing: border-box;
    min-height: 44px;
    min-width: 44px;
    padding: 6px 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 2px;
    background: linear-gradient(180deg, #131824, #0a0d14);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.08),
      0 0 0 1px rgba(150, 180, 255, 0.16),
      0 2px 0 #04050a;
    cursor: pointer;
    pointer-events: auto;
  }
  .ds-btn:hover {
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.1),
      0 0 0 1px color-mix(in srgb, var(--hue) 50%, transparent),
      0 2px 0 #04050a;
  }
  .ds-btn:active {
    transform: translateY(1px);
  }
  .ds-btn:focus-visible {
    outline: 2px solid var(--focus, #7dffcf);
    outline-offset: 2px;
  }
</style>
