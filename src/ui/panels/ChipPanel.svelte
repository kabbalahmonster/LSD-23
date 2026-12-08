<!-- Chip (06): the installed chip, its load and Pressure, Mix (levels and mutes), voicing, X-Ray, service. -->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { ROLE_NAMES, SOUND_CHIP_KEYS, HOME_HUES, Kind } from '../../core/types';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { ICON } from '../font/charrom';

  const STAGES = ['', 'Abundant', 'Thin', 'Share', 'Crush'];
  const chipName = $derived((SOUND_CHIP_KEYS[ui.chipA] ?? 'halcyon').toUpperCase());
  const loadPct = $derived(Math.round(Math.min(1.5, ui.load) * 100));
</script>

<div class="chip">
  <div class="socket">
    <PixelText text={String.fromCharCode(ICON.chip)} size={2} color="var(--gold)" glow decorative />
    <div class="meta">
      <PixelText text={chipName} size={1} color="var(--ink)" glow />
      <PixelText text="SOCKET A  23 OPERATORS" size={1} color="var(--faint)" />
    </div>
  </div>
  <div class="meters">
    <div class="meter" aria-label="Load {loadPct} percent" role="img">
      <PixelText text="LOAD" size={1} color="var(--dim)" decorative />
      <span class="bar"><span style="width:{Math.min(100, loadPct)}%" class:hot={ui.load > 0.8}></span></span>
    </div>
    <div class="meter" aria-label="Pressure stage {ui.pressure}: {STAGES[ui.pressure]}" role="img">
      <PixelText text="PRESSURE" size={1} color="var(--dim)" decorative />
      <PixelText text="{ui.pressure} {STAGES[ui.pressure]?.toUpperCase() ?? ''}" size={1} color={ui.pressure >= 4 ? 'var(--ember)' : 'var(--ink)'} decorative />
    </div>
  </div>
</div>

<div class="sec"><PixelText text="MIX" size={1} color="var(--gold)" /></div>
{#each ROLE_NAMES as role, i (role)}
  <div class="mix">
    <div class="lvl">
      <PhysSlider
        label={role}
        hue={HOME_HUES[Kind.Pulse]}
        value={ui.roleLevels[i]}
        onchange={(v) => {
          ui.roleLevels[i] = v;
          actions.send(Intent.setLevel, i, v);
        }}
      />
    </div>
    <button
      type="button"
      class="mute"
      class:on={ui.roleMutes[i]}
      aria-pressed={ui.roleMutes[i]}
      aria-label="Mute {role}"
      onclick={() => {
        ui.roleMutes[i] = !ui.roleMutes[i];
        actions.send(Intent.setMute, i, ui.roleMutes[i] ? 1 : 0);
      }}
    >
      <PixelText text="M" size={1} color={ui.roleMutes[i] ? 'var(--ember)' : 'var(--dim)'} decorative />
    </button>
  </div>
{/each}

<div class="sec"><PixelText text="MACHINE" size={1} color="var(--gold)" /></div>
<Toggle
  label="Speaker voicing"
  note="Small speakers"
  on={ui.settings.speakerVoicing}
  onchange={(v) => actions.setSettings({ speakerVoicing: v })}
/>
<Toggle label="X-Ray" hue={0x7dffcf} on={ui.xray} onchange={(v) => (ui.xray = v)} />
<button type="button" class="service" onclick={() => (ui.settingsOpen = true)}>
  <PixelText text={String.fromCharCode(ICON.service)} size={1} color="var(--gold)" decorative />
  <PixelText text="SERVICE MENU" size={1} color="var(--ink)" />
</button>

<style>
  .chip {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .socket {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .meters {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .meter {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }
  .bar {
    flex: 1;
    max-width: 160px;
    height: 4px;
    background: rgba(150, 180, 255, 0.1);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--cyan);
    box-shadow: 0 0 6px var(--cyan);
    transition: width 0.3s;
  }
  .bar span.hot {
    background: var(--ember);
    box-shadow: 0 0 6px var(--ember);
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .mix {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }
  .lvl {
    flex: 1;
  }
  .mute {
    all: unset;
    width: 28px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    margin-bottom: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.16);
    cursor: pointer;
  }
  .mute.on {
    box-shadow: 0 0 0 1px var(--ember), 0 0 8px rgba(255, 122, 42, 0.4);
  }
  .mute:focus-visible,
  .service:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .service {
    all: unset;
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 10px;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.16);
    cursor: pointer;
  }
</style>
