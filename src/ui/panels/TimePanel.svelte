<!--
  Time (06): speed of light, swing, the grid, key and scale, the Tide, Capture length, Ghosts
  (Phase 3) and the Flight Plan (Phase 3). Everything changes the world live, behind the panel.
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { HOME_HUES, Kind } from '../../core/types';
  import Segmented from '../controls/Segmented.svelte';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { NOTE_NAMES, SCALE_LABELS, tideName } from '../music';

  const BPM_LO = 60;
  const BPM_HI = 180;
  let tempoTimer: ReturnType<typeof setTimeout> | null = null;

  function tempo(u: number): void {
    const bpm = Math.round(BPM_LO + u * (BPM_HI - BPM_LO));
    ui.time.bpm = bpm;
    // Tempo changes land on bar lines anyway; don't flood the Sim while the cap is moving.
    if (tempoTimer) clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => actions.send(Intent.setTempo, bpm), 60);
  }

  const steps = $derived(Math.max(1, ui.time.beatsPerBar * 4));
  const pos = $derived(((Math.floor(ui.time.beat * 4) % steps) + steps) % steps);
  /** Swing pushes every second 16th later: 50 straight, 66 triplet. */
  const swingShift = $derived(Math.max(0, (ui.time.swing - 50) / 50));
  const tide = $derived(tideName(ui.time.key, ui.time.tideRoot));
  const captureText = $derived(ui.capture === 1 ? 'ARMED' : ui.capture === 2 ? 'RECORDING' : '');
</script>

<div class="readout">
  <PixelText text="SPEED OF LIGHT" size={1} color="var(--dim)" decorative />
  <PixelText text="{ui.time.bpm} BPM" size={2} color="var(--cyan)" glow />
</div>
<PhysSlider
  nohead
  label="Speed of light"
  lo={String(BPM_LO)}
  hi={String(BPM_HI)}
  hue={HOME_HUES[Kind.Pulse]}
  value={(ui.time.bpm - BPM_LO) / (BPM_HI - BPM_LO)}
  format={(u) => `${Math.round(BPM_LO + u * (BPM_HI - BPM_LO))} beats per minute`}
  onchange={tempo}
/>
<PhysSlider
  label="Swing"
  lo="Straight"
  hi="Heavy"
  hue={HOME_HUES[Kind.Pulsar]}
  value={(ui.time.swing - 50) / 25}
  format={(u) => `${Math.round(50 + u * 25)} percent`}
  onchange={(u) => {
    ui.time.swing = Math.round(50 + u * 25);
    actions.send(Intent.setSwing, ui.time.swing);
  }}
/>

<div class="grid-wrap">
  <PixelText text="GRID" size={1} color="var(--dim)" decorative />
  <div class="grid" role="img" aria-label="Grid: {ui.time.beatsPerBar} beats of 4 steps, swing {Math.round(ui.time.swing)} percent">
    {#each Array.from({ length: steps }, (_, i) => i) as i (i)}
      <span
        class="cell"
        class:beat={i % 4 === 0}
        class:bar={i === 0}
        class:now={i === pos}
        style={i % 2 === 1 ? `transform:translateX(${(swingShift * 9).toFixed(1)}px)` : ''}
      ></span>
    {/each}
  </div>
</div>

<div class="sec"><PixelText text="PITCH" size={1} color="var(--gold)" /></div>
<Segmented
  label="Key"
  hue={HOME_HUES[Kind.String]}
  value={ui.time.key}
  options={NOTE_NAMES.map((k, i) => ({ value: i, label: k }))}
  onchange={(k) => {
    ui.time.key = k;
    actions.send(Intent.setKey, k, ui.time.scale);
  }}
/>
<Segmented
  label="Scale"
  hue={HOME_HUES[Kind.String]}
  value={ui.time.scale}
  options={SCALE_LABELS.map((s, i) => ({ value: i, label: s }))}
  onchange={(sc) => {
    ui.time.scale = sc;
    actions.send(Intent.setKey, ui.time.key, sc);
  }}
/>
<div class="row" role="img" aria-label="Tide: the root is now {tide}">
  <PixelText text="TIDE" size={1} color="var(--dim)" decorative />
  <span class="tide">
    <PixelText text={NOTE_NAMES[ui.time.key]} size={1} color="var(--faint)" decorative />
    <PixelText text={String.fromCharCode(0x09)} size={1} color="var(--faint)" decorative />
    <PixelText text={tide} size={2} color="var(--cyan)" glow decorative />
  </span>
</div>

<div class="sec"><PixelText text="CAPTURE" size={1} color="var(--gold)" /></div>
<Segmented
  label="Capture length (bars)"
  hue={HOME_HUES[Kind.Stream]}
  value={ui.captureBars}
  options={[1, 2, 4, 8].map((b) => ({ value: b, label: String(b) }))}
  onchange={(b) => (ui.captureBars = b)}
/>
{#if captureText}
  <div class="row" aria-live="polite"><PixelText text={captureText} size={1} color="var(--ember)" glow /></div>
{/if}
<div class="ghosts" role="img" aria-label="Ghosts: {ui.ghostCount} of 23">
  <PixelText text="GHOSTS" size={1} color="var(--dim)" decorative />
  <span class="slots">
    {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
      <span class="slot" class:lit={i < ui.ghostCount}></span>
    {/each}
  </span>
</div>

<div class="sec"><PixelText text="FLIGHT PLAN" size={1} color="var(--gold)" /></div>
<div class="plan" role="img" aria-label="Flight plan: none filed">
  <PixelText text="NO PLAN FILED" size={1} color="var(--faint)" decorative />
</div>

<style>
  .readout {
    margin-bottom: -6px;
  }
  .readout,
  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .grid-wrap {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .grid {
    display: flex;
    gap: 3px;
    height: 16px;
    align-items: center;
  }
  .cell {
    flex: 1;
    height: 6px;
    background: rgba(150, 180, 255, 0.1);
    border-radius: 1px;
    transition: background-color 0.18s, box-shadow 0.18s;
  }
  .cell.beat {
    height: 10px;
    background: rgba(150, 180, 255, 0.2);
  }
  .cell.bar {
    background: rgba(255, 178, 46, 0.4);
  }
  .cell.now {
    background: var(--cyan);
    box-shadow: 0 0 6px var(--cyan);
    transition: none;
  }
  .tide {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ghosts {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .slots {
    display: flex;
    gap: 3px;
  }
  .slot {
    flex: 1;
    height: 6px;
    box-shadow: inset 0 0 0 1px rgba(150, 180, 255, 0.14);
    border-radius: 1px;
  }
  .slot.lit {
    background: #ff3fd2;
    box-shadow: 0 0 5px #ff3fd2;
  }
  .plan {
    padding: 10px;
    border: 1px dashed rgba(150, 180, 255, 0.14);
    border-radius: 2px;
    display: grid;
    place-items: center;
  }
</style>
