<!--
  The seated video chip's own controls (D55), built from its control list (chips/video/controls.ts). Most video
  chips have none, and then nothing shows. Every edit is an Intent.chipEdit: a legitimate Working Memory write
  into the chip's own table, read through its own safe decoders, so healing brings back the player's choice and a
  Cartridge keeps it. Every target is at least 44 px.
-->
<script lang="ts">
  import { ui, wake } from '../state.svelte';
  import Segmented from '../controls/Segmented.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { chipInfo } from '../bay';
  import { videoControlsOf } from '../../chips/video/controls';
  import { optionByte, optionOf } from '../chip-controls';
  import { setVideoByte, videoByteAt } from '../chip-controls-state.svelte';

  const HUE = 0x3ff2ff;

  const chip = $derived(ui.video);
  const info = $derived(chipInfo('video', chip));
  const controls = $derived(videoControlsOf(chip));
</script>

{#if info && controls.length > 0}
  <div class="sec"><PixelText text="{info.part} ADJUSTMENTS" size={1} color="var(--gold)" /></div>
  {#key chip}
    <div class="ctl" role="group" aria-label="{info.name} adjustments">
      {#each controls as c (c.id)}
        <Segmented
          label={c.label}
          hue={HUE}
          value={optionOf(c, videoByteAt(c.addr))}
          options={(c.options ?? []).map((o, i) => ({ value: i, label: o }))}
          onchange={(i) => {
            wake();
            setVideoByte(c.addr, optionByte(c, i));
          }}
        />
      {/each}
    </div>
  {/key}
{/if}

<style>
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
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
</style>
