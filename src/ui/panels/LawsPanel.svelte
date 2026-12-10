<!--
  Laws (06, 22 "Laws"): gravity, edges, reflections, viscosity, elasticity, park, time, interference.
  Self-demonstrating: the World drops one test Spark when Gravity changes (World-owned), so the
  panel only sends the law. Tilt follows the motion sensor (src/input/tilt.ts): choosing it asks for the
  sensor inside this tap (iOS needs that); with no sensor the World keeps plain Down and the note says so.
  UNDO (12 "Oracle"): shown only while the Oracle has a change that can still be put back (snapshot slot 62,
  ui.oracleUndo). One tap undoes the latest; the Sim refuses quietly if the player has changed it since.
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { Law, Gravity, Edges, HOME_HUES, Kind } from '../../core/types';
  import Segmented from '../controls/Segmented.svelte';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import PixelText from '../font/PixelText.svelte';
  import { tilt, TiltSensor } from '../../input/tilt';
  const tiltOffered = TiltSensor.available();

  const set = (law: number, v: number): void => actions.send(Intent.setLaw, law, v);

  function gravity(v: number): void {
    ui.laws.gravity = v;
    if (v === Gravity.Tilt) tilt.request(); // inside the tap: iOS asks permission only from a user gesture
    set(Law.Gravity, v);
  }
  const noGravity = $derived(ui.laws.gravity === Gravity.None);

  function undoOracle(e: MouseEvent): void {
    if (ui.oracleUndo <= 0) return;
    actions.send(Intent.undoOracle);
    actions.blip(e.currentTarget, 0.3, 0, { force: true });
  }
</script>

{#if ui.oracleUndo > 0}
<button type="button" class="undo" aria-label="Undo the Oracle's last change" onclick={undoOracle}>
  <PixelText text="UNDO" size={1} color="var(--ink)" decorative />
  <span class="marks" aria-hidden="true">{#each Array.from({ length: Math.min(8, ui.oracleUndo) }) as _, i (i)}<i></i>{/each}</span>
</button>
{/if}

<Segmented
  label="Gravity"
  hue={HOME_HUES[Kind.Mass]}
  value={ui.laws.gravity}
  options={[
    { value: Gravity.None, label: 'None' },
    { value: Gravity.Down, label: 'Down' },
    { value: Gravity.Well, label: 'Well' },
    { value: Gravity.Wind, label: 'Wind' },
    { value: Gravity.Tilt, label: 'Tilt', disabled: !tiltOffered },
  ]}
  onchange={gravity}
/>
{#if !tiltOffered || (ui.laws.gravity === Gravity.Tilt && (ui.tiltStatus === 'absent' || ui.tiltStatus === 'denied'))}
<div class="note" aria-hidden="true"><PixelText text={ui.tiltStatus === 'denied' ? 'TILT: SENSOR REFUSED. DOWN INSTEAD' : 'TILT: SENSOR NOT FITTED'} size={1} color="var(--faint)" decorative /></div>
{/if}
<div class="dimmable" class:off={noGravity}>
<PhysSlider
  label="Strength"
  lo="0"
  hi="2x"
  hue={HOME_HUES[Kind.Mass]}
  value={ui.laws.gravityStrength / 2}
  format={(v) => `${(v * 2).toFixed(2)} times`}
  onchange={(v) => {
    ui.laws.gravityStrength = v * 2;
    set(Law.GravityStrength, v * 2);
  }}
/>
</div>
<Segmented
  label="Edges"
  hue={HOME_HUES[Kind.Pulse]}
  value={ui.laws.edges}
  options={[
    { value: Edges.Reflect, label: 'Reflect' },
    { value: Edges.Wrap, label: 'Wrap' },
    { value: Edges.Absorb, label: 'Absorb' },
  ]}
  onchange={(v) => {
    ui.laws.edges = v;
    set(Law.Edges, v);
  }}
/>
<Segmented
  label="Reflections"
  hue={HOME_HUES[Kind.Pulse]}
  value={ui.laws.reflections}
  options={Array.from({ length: 9 }, (_, i) => ({ value: i, label: String(i) }))}
  onchange={(v) => {
    ui.laws.reflections = v;
    set(Law.Reflections, v);
  }}
/>
<PhysSlider
  label="Viscosity"
  lo="Thin"
  hi="Thick"
  hue={HOME_HUES[Kind.Stream]}
  value={ui.laws.viscosity}
  onchange={(v) => {
    ui.laws.viscosity = v;
    set(Law.Viscosity, v);
  }}
/>
<PhysSlider
  label="Elasticity"
  lo="Dead"
  hi="Bouncy"
  hue={HOME_HUES[Kind.String]}
  value={ui.laws.elasticity}
  onchange={(v) => {
    ui.laws.elasticity = v;
    set(Law.Elasticity, v);
  }}
/>
<!-- PARK (owner, 2026-12-10): off = nothing parks, every Mass moves under the Laws; on = slow Masses park on their beat ("space is time"). -->
<Segmented
  label="Park"
  hue={HOME_HUES[Kind.Mass]}
  value={ui.laws.park > 0 ? 1 : 0}
  options={[
    { value: 0, label: 'Off' },
    { value: 1, label: 'On' },
  ]}
  onchange={(v) => {
    ui.laws.park = v;
    set(Law.Park, v);
  }}
/>
<Segmented
  label="Time"
  hue={HOME_HUES[Kind.Pulsar]}
  value={ui.laws.timeMul}
  options={[
    { value: 0.5, label: 'Half' },
    { value: 1, label: 'Normal' },
    { value: 2, label: 'Double' },
  ]}
  onchange={(v) => {
    ui.laws.timeMul = v;
    set(Law.Time, v);
  }}
/>
<Toggle
  label="Interference"
  hue={HOME_HUES[Kind.Void]}
  on={ui.laws.interference > 0}
  onchange={(on) => {
    ui.laws.interference = on ? 1 : 0;
    set(Law.Interference, on ? 1 : 0);
  }}
/>

<style>
  .undo {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    min-width: 44px;
    padding: 0 12px;
    align-self: flex-start;
    cursor: pointer;
    border: 1px solid rgba(125, 255, 207, 0.45);
    border-radius: 2px;
    box-shadow: 0 0 8px rgba(125, 255, 207, 0.18);
  }
  .undo:active {
    background: rgba(125, 255, 207, 0.12);
  }
  .undo:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .marks {
    display: flex;
    gap: 3px;
  }
  .marks i {
    width: 3px;
    height: 3px;
    background: #7dffcf;
  }
  .note {
    margin-top: -8px;
  }
  .dimmable {
    transition: opacity 0.3s;
  }
  .dimmable.off {
    opacity: 0.45;
  }
</style>
