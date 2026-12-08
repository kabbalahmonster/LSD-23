<!--
  Chip (06): the Hardware Bay (sockets, swapping in Phase 3), live chip readings from the Chip
  Report, Mix (a level and a mute per role), voicing, X-Ray, and the bays that arrive in Phase 3
  (kit, Hack Library, Stress).
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { ROLE_NAMES, SOUND_CHIP_KEYS, VIDEO_CHIP_KEYS } from '../../core/types';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { ICON } from '../font/charrom';
  import { hex } from '../physics';

  const STAGES = ['', 'Abundant', 'Thin', 'Share', 'Crush'];
  /** One hue per role bus: drums warm, tones cool. */
  const ROLE_HUES = [0xff7a2a, 0xffb22e, 0xffe9a8, 0xff9a5a, 0xb18cff, 0xff3fd2, 0x3ff2ff, 0x8a4dff, 0x9dff3a, 0xa9c8ff];
  const name = (keys: readonly string[], id: number, fallback: string): string => (keys[id] ?? fallback).toUpperCase();
  const chipName = $derived(name(SOUND_CHIP_KEYS, ui.chipA, 'halcyon'));
  const chipB = $derived(ui.chipB >= 0 ? name(SOUND_CHIP_KEYS, ui.chipB, '') : 'EMPTY');
  const videoName = $derived(name(VIDEO_CHIP_KEYS, ui.video, 'nebula'));
  const loadPct = $derived(Math.round(Math.min(1.5, ui.load) * 100));
  const peakPct = $derived(Math.round(Math.min(1.5, ui.peakLoad) * 100));
  const held = $derived(23 - ui.freeUnits);
</script>

<div class="bay" role="group" aria-label="Hardware Bay">
  <div class="socket">
    <span class="slot a"><PixelText text={String.fromCharCode(ICON.chip)} size={2} color="var(--gold)" glow decorative /></span>
    <div class="meta">
      <PixelText text={chipName} size={1} color="var(--ink)" glow />
      <PixelText text="SOUND A  23 OPERATORS" size={1} color="var(--faint)" />
    </div>
  </div>
  <div class="socket" class:empty={ui.chipB < 0}>
    <span class="slot"><PixelText text={String.fromCharCode(ICON.chip)} size={2} color={ui.chipB >= 0 ? 'var(--gold)' : 'var(--line)'} decorative /></span>
    <div class="meta">
      <PixelText text={chipB} size={1} color={ui.chipB >= 0 ? 'var(--ink)' : 'var(--faint)'} />
      <PixelText text="SOUND B" size={1} color="var(--faint)" />
    </div>
  </div>
  <div class="socket">
    <span class="slot v"><PixelText text={String.fromCharCode(ICON.dimensions)} size={2} color="var(--cyan)" glow decorative /></span>
    <div class="meta">
      <PixelText text={videoName} size={1} color="var(--ink)" glow />
      <PixelText text="VIDEO" size={1} color="var(--faint)" />
    </div>
  </div>
</div>

<div class="meters" aria-live="off">
  <div class="meter" role="img" aria-label="{held} of 23 units held">
    <PixelText text="UNITS" size={1} color="var(--dim)" decorative />
    <span class="units">
      {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
        <span class="u" class:held={i < held}></span>
      {/each}
    </span>
    <PixelText text="{held}/23" size={1} color="var(--ink)" decorative />
  </div>
  <div class="meter" role="img" aria-label="Load {loadPct} percent, peak {peakPct} percent">
    <PixelText text="LOAD" size={1} color="var(--dim)" decorative />
    <span class="bar">
      <span style="width:{Math.min(100, loadPct)}%" class:hot={ui.load > 0.8}></span>
      <i style="left:{Math.min(100, peakPct)}%"></i>
    </span>
    <PixelText text="{loadPct}%" size={1} color={ui.load > 0.8 ? 'var(--ember)' : 'var(--ink)'} decorative />
  </div>
  <div class="meter" role="img" aria-label="Pressure stage {ui.pressure}: {STAGES[ui.pressure]}, {ui.voiceCount} voices">
    <PixelText text="PRESSURE" size={1} color="var(--dim)" decorative />
    <span class="stages">
      {#each [1, 2, 3, 4] as st (st)}
        <span class="st" class:lit={ui.pressure >= st} class:crush={st === 4 && ui.pressure >= 4}></span>
      {/each}
    </span>
    <PixelText text={STAGES[ui.pressure]?.toUpperCase() ?? ''} size={1} color={ui.pressure >= 4 ? 'var(--ember)' : 'var(--ink)'} glow={ui.pressure >= 4} decorative />
  </div>
</div>

<div class="sec"><PixelText text="MIX" size={1} color="var(--gold)" /></div>
<div class="mixer" role="group" aria-label="Mix">
  {#each ROLE_NAMES as role, i (role)}
    <div class="mix" class:muted={ui.roleMutes[i]} style="--hue:{hex(ROLE_HUES[i])}">
      <span class="role"><PixelText text={role.toUpperCase()} size={1} color={ui.roleMutes[i] ? 'var(--faint)' : 'var(--dim)'} decorative /></span>
      <div class="lvl">
        <PhysSlider
          compact
          label="{role} level"
          hue={ROLE_HUES[i]}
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
        onclick={(e) => {
          ui.roleMutes[i] = !ui.roleMutes[i];
          actions.send(Intent.setMute, i, ui.roleMutes[i] ? 1 : 0);
          const r = e.currentTarget.getBoundingClientRect();
          actions.blip(e.currentTarget, ui.roleMutes[i] ? 0.36 : 0.64, ((r.left + r.width / 2) / innerWidth) * 2 - 1, { force: true });
        }}
      >
        <PixelText text="M" size={1} color={ui.roleMutes[i] ? 'var(--ember)' : 'var(--dim)'} decorative />
      </button>
    </div>
  {/each}
</div>

<div class="sec"><PixelText text="MACHINE" size={1} color="var(--gold)" /></div>
<Toggle label="Speaker voicing" note="Small speakers" on={ui.settings.speakerVoicing} onchange={(v) => actions.setSettings({ speakerVoicing: v })} />
<Toggle label="X-Ray" hue={0x7dffcf} on={ui.xray} onchange={(v) => (ui.xray = v)} />

<div class="later" role="group" aria-label="Bays not yet fitted">
  {#each ['KIT', 'HACK LIBRARY', 'STRESS'] as bay (bay)}
    <div class="bayslot" role="img" aria-label="{bay.toLowerCase()}: not fitted">
      <PixelText text={bay} size={1} color="var(--faint)" decorative />
      <PixelText text="NOT FITTED" size={1} color="var(--line)" decorative />
    </div>
  {/each}
</div>

<button type="button" class="service" onclick={() => (ui.settingsOpen = true)}>
  <PixelText text={String.fromCharCode(ICON.service)} size={1} color="var(--gold)" decorative />
  <PixelText text="SERVICE MENU" size={1} color="var(--ink)" />
</button>

<style>
  .bay {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .socket {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .slot {
    width: 36px;
    height: 30px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #07090e;
    box-shadow:
      inset 0 1px 3px rgba(0, 0, 0, 0.9),
      0 0 0 1px rgba(150, 180, 255, 0.14);
  }
  .slot.a {
    box-shadow:
      inset 0 0 10px rgba(255, 233, 168, 0.12),
      0 0 0 1px rgba(255, 233, 168, 0.3);
  }
  .slot.v {
    box-shadow:
      inset 0 0 10px rgba(63, 242, 255, 0.1),
      0 0 0 1px rgba(63, 242, 255, 0.28);
  }
  .empty .slot {
    background: repeating-linear-gradient(45deg, #07090e 0 3px, #0b0e15 3px 6px);
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .meters {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .meter {
    display: grid;
    grid-template-columns: 64px 1fr 64px;
    align-items: center;
    gap: 8px;
  }
  .meter > :global(:last-child) {
    justify-self: end;
  }
  .units {
    display: flex;
    gap: 2px;
  }
  .u {
    flex: 1;
    height: 6px;
    background: rgba(150, 180, 255, 0.1);
  }
  .u.held {
    background: var(--cyan);
    box-shadow: 0 0 4px rgba(63, 242, 255, 0.6);
  }
  .bar {
    position: relative;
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
  .bar i {
    position: absolute;
    top: -3px;
    width: 1px;
    height: 10px;
    background: rgba(214, 236, 255, 0.5);
    transition: left 0.3s;
  }
  .stages {
    display: flex;
    gap: 3px;
  }
  .st {
    flex: 1;
    height: 6px;
    background: rgba(150, 180, 255, 0.1);
  }
  .st.lit {
    background: rgba(255, 178, 46, 0.75);
  }
  .st.crush {
    background: var(--ember);
    box-shadow: 0 0 6px var(--ember);
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .mixer {
    display: flex;
    flex-direction: column;
    gap: 0;
  }
  .mix {
    display: grid;
    grid-template-columns: 46px 1fr 30px;
    align-items: center;
    gap: 6px;
    transition: opacity 0.25s;
  }
  .mix.muted .lvl {
    opacity: 0.4;
  }
  .mute {
    all: unset;
    width: 30px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.16);
    cursor: pointer;
  }
  .mute.on {
    box-shadow:
      0 0 0 1px var(--ember),
      0 0 8px rgba(255, 122, 42, 0.4);
  }
  .mute:focus-visible,
  .service:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .later {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }
  .bayslot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 9px 2px;
    border: 1px dashed rgba(150, 180, 255, 0.12);
    border-radius: 2px;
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
