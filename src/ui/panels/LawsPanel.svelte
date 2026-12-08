<!-- Laws (06, 22 "Laws"): gravity, edges, reflections, viscosity, elasticity, time, interference. -->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { Law, Gravity, Edges, HOME_HUES, Kind } from '../../core/types';
  import Segmented from '../controls/Segmented.svelte';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Toggle from '../controls/Toggle.svelte';

  const set = (law: number, v: number): void => actions.send(Intent.setLaw, law, v);

  function gravity(v: number): void {
    ui.laws.gravity = v;
    set(Law.Gravity, v);
    // Self-demonstrating: one test Spark falls through the scene under the new law.
    actions.send(Intent.createSparks, 0, 0.42, 0, 0, 1);
  }
</script>

<Segmented
  label="Gravity"
  hue={HOME_HUES[Kind.Mass]}
  value={ui.laws.gravity}
  options={[
    { value: Gravity.None, label: 'None' },
    { value: Gravity.Down, label: 'Down' },
    { value: Gravity.Well, label: 'Well' },
    { value: Gravity.Wind, label: 'Wind' },
    { value: Gravity.Tilt, label: 'Tilt', disabled: true },
  ]}
  onchange={gravity}
/>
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
