<!-- Time (06): speed of light, swing, key, capture length. Ghosts, Tides and Flight Plan join in Phase 2/3. -->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { HOME_HUES, Kind } from '../../core/types';
  import Segmented from '../controls/Segmented.svelte';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import PixelText from '../font/PixelText.svelte';

  const BPM_LO = 60;
  const BPM_HI = 180;
  const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let tempoTimer: ReturnType<typeof setTimeout> | null = null;

  function tempo(u: number): void {
    const bpm = Math.round(BPM_LO + u * (BPM_HI - BPM_LO));
    ui.time.bpm = bpm;
    // Tempo changes land on bar lines anyway; don't flood the Sim while the cap is moving.
    if (tempoTimer) clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => actions.send(Intent.setTempo, bpm), 60);
  }
</script>

<div class="readout">
  <PixelText text="SPEED OF LIGHT" size={1} color="var(--dim)" decorative />
  <PixelText text="{ui.time.bpm} BPM" size={2} color="var(--cyan)" glow />
</div>
<PhysSlider
  label="Tempo"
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
<Segmented
  label="Key"
  hue={HOME_HUES[Kind.String]}
  value={ui.time.key}
  options={KEYS.map((k, i) => ({ value: i, label: k }))}
  onchange={(k) => {
    ui.time.key = k;
    actions.send(Intent.setKey, k, ui.time.scale);
  }}
/>
<Segmented
  label="Capture length (bars)"
  hue={HOME_HUES[Kind.Stream]}
  value={ui.captureBars}
  options={[1, 2, 4, 8].map((b) => ({ value: b, label: String(b) }))}
  onchange={(b) => (ui.captureBars = b)}
/>

<style>
  .readout {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
</style>
