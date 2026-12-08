<!--
  The UI layer floating over the void canvas. At rest the screen is ~98% void: before the first
  touch, only the breathing point; after it, the Operator Strip; corner glyphs from ~45 s.
-->
<script lang="ts">
  import { ui, actions } from './state.svelte';
  import { ICON } from './font/charrom';
  import BreathingPoint from './BreathingPoint.svelte';
  import OperatorStrip from './OperatorStrip.svelte';
  import MacroDeck from './MacroDeck.svelte';
  import CornerGlyphs from './CornerGlyphs.svelte';
  import Panel from './Panel.svelte';
  import LawsPanel from './panels/LawsPanel.svelte';
  import TimePanel from './panels/TimePanel.svelte';
  import ChipPanel from './panels/ChipPanel.svelte';
  import DimensionsPanel from './panels/DimensionsPanel.svelte';
  import SettingsSheet from './SettingsSheet.svelte';
  import FaultScreen from './FaultScreen.svelte';
  import PixelText from './font/PixelText.svelte';
  import Inspector from './Inspector.svelte';
  import { degreeName } from './music';
  import { styleVars } from './settings';

  let w = $state(typeof innerWidth === 'number' ? innerWidth : 800);
  let h = $state(typeof innerHeight === 'number' ? innerHeight : 600);

  const close = (): void => {
    ui.panel = null;
  };

  function key(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    if (ui.inspect) actions.closeInspector();
    else if (ui.settingsOpen) ui.settingsOpen = false;
    else if (ui.panel) ui.panel = null;
    else if (ui.deckOpen) ui.deckOpen = false;
  }

  const hoverPos = $derived.by(() => {
    const hv = ui.hover;
    if (!hv) return null;
    const short = Math.min(w, h);
    return { x: hv.xSu * short + w / 2, y: h / 2 - hv.ySu * short };
  });
  const hoverText = $derived.by(() => {
    const hv = ui.hover;
    if (!hv) return '';
    // Pitch name under the cursor (in key, from the current Tide root) and beat position in the bar.
    const note = degreeName(hv.degree, ui.time.key, ui.time.scale, ui.time.tideRoot);
    if (hv.beat < 0) return note;
    const beat = (Math.floor((hv.beat + 1) * 4) / 4).toFixed(2).replace(/0$/, '');
    return hv.bars >= 1 ? `${note}  ${beat}  +${Math.floor(hv.bars)}` : `${note}  ${beat}`;
  });
</script>

<svelte:window bind:innerWidth={w} bind:innerHeight={h} onkeydown={key} />

<div
  class="ui"
  class:contrast={ui.settings.highContrast}
  class:calm={ui.reducedMotion}
  style={styleVars(ui.settings)}
>
  <BreathingPoint />
  {#if ui.started}
    <OperatorStrip />
    <MacroDeck />
    <CornerGlyphs />
    <Panel corner="tl" title="Time" icon={ICON.time} open={ui.panel === 'time'} onclose={close}><TimePanel /></Panel>
    <Panel corner="tr" title="Chip" icon={ICON.chip} open={ui.panel === 'chip'} onclose={close}><ChipPanel /></Panel>
    <Panel corner="bl" title="Laws" icon={ICON.laws} open={ui.panel === 'laws'} onclose={close}><LawsPanel /></Panel>
    <Panel corner="br" title="Dimensions" icon={ICON.dimensions} open={ui.panel === 'dims'} onclose={close}><DimensionsPanel /></Panel>
    <SettingsSheet />
    <Inspector />
    {#if hoverPos && !ui.deckOpen && !ui.panel && !ui.inspect}
      <div class="hover" style="transform:translate({Math.round(hoverPos.x + 14)}px,{Math.round(hoverPos.y + 12)}px)" aria-hidden="true">
        <PixelText text={hoverText} size={1} color="var(--faint)" decorative />
      </div>
    {/if}
    {#if ui.xray}
      <div class="xray" aria-live="polite"><PixelText text="X-RAY" size={1} color="#7dffcf" glow /></div>
    {/if}
  {/if}
  {#if ui.fault}
    <FaultScreen kind={ui.fault} detail={ui.faultDetail} ondismiss={() => (ui.fault = null)} />
  {/if}
</div>

<style>
  .ui {
    --ink: #d6ecff;
    --dim: rgba(214, 236, 255, 0.55);
    --faint: rgba(214, 236, 255, 0.32);
    --gold: #ffe9a8;
    --cyan: #3ff2ff;
    --ember: #ff7a2a;
    --violet: #b18cff;
    --line: rgba(130, 170, 255, 0.16);
    --panel: rgba(6, 8, 14, 0.85);
    --focus: #7dffcf;
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    color: var(--ink);
    font: 12px/1.3 ui-monospace, 'SFMono-Regular', Menlo, monospace;
    -webkit-tap-highlight-color: transparent;
  }
  .ui.contrast {
    --dim: rgba(230, 242, 255, 0.88);
    --faint: rgba(230, 242, 255, 0.66);
    --line: rgba(160, 200, 255, 0.45);
  }
  .hover {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    z-index: 15;
  }
  .xray {
    position: absolute;
    left: 50%;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 18px);
    transform: translateX(-50%);
    opacity: 0.7;
  }
</style>
