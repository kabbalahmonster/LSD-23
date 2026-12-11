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
  import PadButton from '../controls/PadButton.svelte';
  import { ICON } from '../font/charrom';
  import { hex } from '../physics';
  import { BPM_MIN, BPM_MAX } from '../../governor/tables';
  import { dimensionBySlot } from '../../data/dimensions';
  import { ghostHue, pad2, addStep, editStep, removeStep, nextBars, FlightCtl, FLIGHT_STEPS_MAX, type PlanEdit, type PlanStep } from '../groove';

  const GHOST = 0xff3fd2;
  /** Delete needs a confirming second tap (as in the Inspector). */
  const DELETE_CONFIRM_MS = 2600;
  let delArm = $state(-1);
  let delTimer: ReturnType<typeof setTimeout> | null = null;
  function delGhost(id: number, el: HTMLElement): void {
    if (delArm !== id) {
      delArm = id;
      if (delTimer) clearTimeout(delTimer);
      delTimer = setTimeout(() => (delArm = -1), DELETE_CONFIRM_MS);
      return;
    }
    delArm = -1;
    actions.send(Intent.ghostControl, id, 2, 0);
    ui.ghosts = ui.ghosts.filter((g) => g.id !== id);
    actions.blip(el, 0.1, 0, { force: true });
  }

  function apply(r: { plan: PlanStep[]; edits: PlanEdit[] }): void {
    ui.flight.steps = r.plan;
    for (const [i, slot, bars] of r.edits) actions.send(Intent.setFlightPlanStep, i, slot, bars);
  }
  function edit(i: number, patch: Partial<PlanStep>, el: HTMLElement): void {
    apply(editStep(ui.flight.steps, i, patch));
    const st = ui.flight.steps[i];
    if (st) actions.blip(el, patch.slot !== undefined ? (st.slot - 1) / 22 : Math.log2(st.bars) / 4, 0, { steps: 14, force: true });
  }
  function ctl(op: number): void {
    actions.send(Intent.flightPlanControl, op);
    if (op === FlightCtl.Clear) {
      ui.flight.steps = [];
      ui.flight.mode = 0;
      ui.flight.current = -1;
    } else ui.flight.mode = op === FlightCtl.Stop ? 0 : op;
    if (op === FlightCtl.Stop) ui.flight.current = -1;
  }

  /** Every Dimension's tempo fits: Ambient is 40, Thrash is 190. */
  // Speed of light (owner, Session 7): the whole range the tempo byte holds (governor/tables.ts).
  const BPM_LO = BPM_MIN;
  const BPM_HI = BPM_MAX;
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
  value={(ui.time.swing - 50) / 20}
  format={(u) => `${Math.round(50 + u * 20)} percent`}
  onchange={(u) => {
    ui.time.swing = Math.round(50 + u * 20);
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
<div class="cap">
  <Segmented
    label="Length (bars)"
    hue={HOME_HUES[Kind.Stream]}
    value={ui.captureBars}
    options={[1, 2, 4, 8].map((b) => ({ value: b, label: String(b) }))}
    onchange={(b) => (ui.captureBars = b)}
  />
  <div class="capkeys">
    <PadButton
      wide
      label="Past"
      sub="Last {ui.captureBars} {ui.captureBars === 1 ? 'bar' : 'bars'}"
      aria="Capture the last {ui.captureBars} bars as a Ghost"
      hue={GHOST}
      tone={0.5}
      ontap={() => actions.send(Intent.captureBars, ui.captureBars, 0)}
    />
    <PadButton
      wide
      label={ui.capture === 1 ? 'Armed' : ui.capture === 2 ? 'Recording' : 'Next'}
      sub={ui.capture ? `${ui.captureBars} from the downbeat` : 'Hold to arm'}
      aria="Hold to arm Capture Next for {ui.captureBars} bars"
      hue={GHOST}
      active={ui.capture === 2}
      pending={ui.capture === 1}
      ontap={() => {}}
      onhold={() => actions.send(Intent.captureBars, ui.captureBars, 1)}
    />
  </div>
</div>

<div class="ghosts" aria-label="Ghosts">
  <div class="row">
    <PixelText text="GHOSTS" size={1} color="var(--dim)" decorative />
    <span class="slots" role="img" aria-label="{ui.ghosts.length || ui.ghostCount} of 23 Ghosts">
      {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
        <span class="slot" class:lit={i < Math.max(ui.ghosts.length, ui.ghostCount)}></span>
      {/each}
    </span>
  </div>
  {#if ui.ghosts.length === 0}
    <div class="empty"><PixelText text="NO GHOSTS ON THE SURFACE" size={1} color="var(--faint)" /></div>
  {:else}
    <ul class="glist">
      {#each ui.ghosts as g, i (g.id)}
        <li class:muted={g.muted} style="--g:{hex(ghostHue(g.id))}">
          <span class="gid"><PixelText text={pad2(i + 1)} size={1} color={g.muted ? 'var(--faint)' : hex(ghostHue(g.id))} glow={!g.muted} decorative /></span>
          <span class="gbars"><PixelText text={g.bars ? `${g.bars}B` : '--'} size={1} color="var(--faint)" decorative /></span>
          <div class="glvl">
            <PhysSlider
              compact
              label="Ghost {i + 1} level"
              hue={ghostHue(g.id)}
              value={g.level}
              onchange={(v) => {
                g.level = v;
                actions.send(Intent.setLevel, 100 + g.id, v);
              }}
            />
          </div>
          <button
            type="button"
            class="gb"
            class:on={g.muted}
            aria-pressed={g.muted}
            aria-label="Mute Ghost {i + 1}"
            onclick={(e) => {
              g.muted = !g.muted;
              actions.send(Intent.ghostControl, g.id, g.muted ? 0 : 1, 0);
              actions.blip(e.currentTarget, g.muted ? 0.36 : 0.64, 0, { force: true });
            }}
          ><PixelText text="M" size={1} color={g.muted ? 'var(--ember)' : 'var(--dim)'} decorative /></button>
          <button
            type="button"
            class="gb del"
            class:arm={delArm === g.id}
            aria-label={delArm === g.id ? `Confirm delete Ghost ${i + 1}` : `Delete Ghost ${i + 1}`}
            onclick={(e) => delGhost(g.id, e.currentTarget)}
          ><PixelText text={String.fromCharCode(ICON.cross)} size={1} color={delArm === g.id ? 'var(--ember)' : 'var(--dim)'} decorative /></button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<div class="sec row">
  <PixelText text="FLIGHT PLAN" size={1} color="var(--gold)" />
  {#if ui.flight.current >= 0}<PixelText text="IN FLIGHT  STEP {ui.flight.current + 1}" size={1} color="var(--cyan)" glow />{/if}
</div>
{#if ui.flight.steps.length === 0}
  <div class="plan-empty"><PixelText text="NO PLAN FILED" size={1} color="var(--faint)" /></div>
{:else}
  <ol class="plan" aria-label="Flight Plan steps">
    {#each ui.flight.steps as st, i (i)}
      {@const d = dimensionBySlot(st.slot)}
      <li class:now={ui.flight.current === i} style="--acc:{hex(d.palette.accent)};--tint:{hex(d.palette.tint)}">
        <span class="pidx"><PixelText text={pad2(i + 1)} size={1} color={ui.flight.current === i ? 'var(--cyan)' : 'var(--faint)'} glow={ui.flight.current === i} decorative /></span>
        <span class="pstep">
          <button type="button" aria-label="Step {i + 1}: previous Dimension" onclick={(e) => edit(i, { slot: st.slot - 1 }, e.currentTarget)}>
            <PixelText text={String.fromCharCode(ICON.left)} size={1} color="var(--dim)" decorative />
          </button>
          <span class="pdim" aria-live="polite">
            <span class="sw"></span>
            <PixelText text="{pad2(st.slot)} {d.name.toUpperCase()}" size={1} color="var(--ink)" />
          </span>
          <button type="button" aria-label="Step {i + 1}: next Dimension" onclick={(e) => edit(i, { slot: st.slot + 1 }, e.currentTarget)}>
            <PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--dim)" decorative />
          </button>
        </span>
        <button type="button" class="pbars" aria-label="Step {i + 1}: {st.bars} bars, change" onclick={(e) => edit(i, { bars: nextBars(st.bars) }, e.currentTarget)}>
          <PixelText text="{st.bars}B" size={1} color="var(--ink)" decorative />
        </button>
        <button type="button" class="gb" aria-label="Remove step {i + 1}" onclick={() => apply(removeStep(ui.flight.steps, i))}>
          <PixelText text={String.fromCharCode(ICON.cross)} size={1} color="var(--dim)" decorative />
        </button>
      </li>
    {/each}
  </ol>
{/if}
<div class="fctl" role="group" aria-label="Flight Plan transport">
  <PadButton label="+ Step" aria="Add the current Dimension as a step" hue={0x8a4dff} disabled={ui.flight.steps.length >= FLIGHT_STEPS_MAX} ontap={() => apply(addStep(ui.flight.steps, ui.dimension, 4))} />
  <PadButton label="Once" aria="Play the plan once" hue={0x3ff2ff} disabled={!ui.flight.steps.length} active={ui.flight.mode === 1} ontap={() => ctl(FlightCtl.Once)} />
  <PadButton label="Loop" aria="Play the plan looping" hue={0x3ff2ff} disabled={!ui.flight.steps.length} active={ui.flight.mode === 2} ontap={() => ctl(FlightCtl.Loop)} />
  <PadButton label="Stop" aria="Stop the plan" hue={0xffb22e} disabled={ui.flight.mode === 0 && ui.flight.current < 0} ontap={() => ctl(FlightCtl.Stop)} />
  <PadButton label="Clear" aria="Clear the plan" hue={0xff7a2a} disabled={!ui.flight.steps.length} ontap={() => ctl(FlightCtl.Clear)} />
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
  .cap {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .capkeys {
    display: flex;
    gap: 6px;
  }
  .ghosts {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ghosts .slots {
    flex: 1;
    max-width: 210px;
  }
  .empty,
  .plan-empty {
    padding: 10px;
    border: 1px dashed rgba(150, 180, 255, 0.14);
    border-radius: 2px;
    display: grid;
    place-items: center;
  }
  .glist,
  .plan {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .glist li {
    display: grid;
    grid-template-columns: 22px 26px 1fr 28px 28px;
    align-items: center;
    gap: 4px;
    transition: opacity 0.25s;
  }
  .glist li.muted .glvl {
    opacity: 0.4;
  }
  .gb {
    all: unset;
    width: 28px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.14);
    cursor: pointer;
  }
  .gb.on,
  .gb.arm {
    box-shadow:
      0 0 0 1px var(--ember),
      0 0 8px rgba(255, 122, 42, 0.4);
  }
  .gb:focus-visible,
  .pstep button:focus-visible,
  .pbars:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .plan li {
    display: grid;
    grid-template-columns: 22px 1fr 34px 28px;
    align-items: center;
    gap: 4px;
    padding: 2px 0 2px 4px;
    border-left: 2px solid transparent;
  }
  .plan li.now {
    border-left-color: var(--cyan);
    background: linear-gradient(90deg, rgba(63, 242, 255, 0.08), transparent 70%);
  }
  .pstep {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .pstep button {
    all: unset;
    width: 20px;
    height: 26px;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .pdim {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
  }
  .sw {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 1px;
    background: var(--tint);
    box-shadow:
      inset 0 0 0 1px var(--acc),
      0 0 4px color-mix(in srgb, var(--acc) 50%, transparent);
  }
  .pbars {
    all: unset;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.14);
    cursor: pointer;
  }
  .fctl {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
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
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .gb,
    .pbars,
    .pstep button {
      width: auto;
      min-width: 44px;
      height: 44px;
    }
    /* The rows' columns have to make room for those targets, or a Ghost pushes the panel wide. */
    .glist li {
      grid-template-columns: 22px 26px minmax(0, 1fr) 44px 44px;
    }
    .plan li {
      grid-template-columns: 22px minmax(0, 1fr) 44px 44px;
    }
  }
</style>
