<!--
  The Inspector (06): press and hold an object and a radial ring opens around it, right where the
  finger is. Petals burst out like a ring pulse and settle on a spring; the ring follows the object
  as it moves; the world never pauses. Toggles latch with a pilot lamp, steppers get a value bar
  with big arrow keys (hold to repeat, wheel works too). Delete needs a second tap.
  A tap outside closes it (and is swallowed, so dismissing doesn't drop a ripple).
-->
<script lang="ts">
  import { ui, actions, wake } from './state.svelte';
  import { Intent } from '../core/protocol';
  import { HOME_HUES, Flag } from '../core/types';
  import { Spring, onFrame, hex } from './physics';
  import { panAt } from './blip';
  import PixelText from './font/PixelText.svelte';
  import { ICON } from './font/charrom';
  import { chipForObject, patchNamesOf } from './chip-controls';
  import { ringItems, toggleIntent, stepIntent, actionIntent, applyLocal, stepPosition, targetName, type ItemId, type IntentCall } from './inspector';

  const PETAL = 46;
  const ARM_MS = 2600;

  let armed = $state(false);
  let active = $state<ItemId | null>(null);
  let armTimer: ReturnType<typeof setTimeout> | null = null;
  let root: HTMLElement | undefined = $state();
  let w = $state(typeof innerWidth === 'number' ? innerWidth : 800);
  let h = $state(typeof innerHeight === 'number' ? innerHeight : 600);

  const t = $derived(ui.inspect);
  const items = $derived(t ? ringItems(t, armed, patchNamesOf(chipForObject(t.kind, t.anchor, ui.chipA, ui.chipB))) : []);
  const steppers = $derived(items.filter((i) => i.type === 'step'));
  const current = $derived(steppers.find((i) => i.id === active) ?? null);
  const hue = $derived(t ? HOME_HUES[t.kind] ?? 0x9fd8ff : 0x9fd8ff);
  const name = $derived(t ? targetName(t, ui.xray) : '');

  /** Ring radius: clears the object, and grows a little with the glyph scale. */
  const R = $derived.by(() => {
    if (!t) return 76;
    const short = Math.min(w, h);
    const objPx = (t.radius || 0.02) * short;
    const g = 1 + (ui.settings.glyphScale - 1) * 0.35;
    // Room for every petal and its label around the circumference (~84 px each).
    const fit = (items.length * 84) / (Math.PI * 2);
    return Math.round(Math.min(124, Math.max(66, fit, objPx + 36)) * g);
  });
  /** Keep the whole ring on screen, clear of the Operator Strip at the top. */
  const STRIP = 46;
  const cx = $derived(t ? Math.min(w - R - PETAL / 2 - 6, Math.max(R + PETAL / 2 + 6, t.px)) : 0);
  const cy = $derived(t ? Math.max(STRIP + R + PETAL / 2, Math.min(h - R - PETAL / 2 - 14, Math.max(R + PETAL / 2 + 6, t.py))) : 0);
  let barW = $state(200);
  const BAR_H = 62;
  /** Value bar: below the ring, else above, else beside it (landscape phones). */
  const barAt = $derived.by((): 'below' | 'above' | 'right' | 'left' => {
    if (cy + R + 36 + BAR_H < h) return 'below';
    if (cy - R - 30 - BAR_H > STRIP) return 'above';
    return cx + R + 44 + barW < w ? 'right' : 'left';
  });
  /** Slide the value bar so it never leaves the screen. */
  const barShift = $derived(barAt === 'below' || barAt === 'above' ? Math.min(w - 8 - barW / 2 - cx, Math.max(8 + barW / 2 - cx, 0)) : 0);

  // Opening: petals fly out from the centre like a wavefront, overshoot a touch, settle.
  const spring = new Spring(0, 260, 17);
  let p = $state(0);
  let running = false;
  let openId = -1;
  $effect(() => {
    const id = t ? t.id : -1;
    if (id === openId) return;
    openId = id;
    armed = false;
    active = null;
    if (id < 0) return;
    active = (ringItems(t!).find((i) => i.type === 'step')?.id ?? null) as ItemId | null;
    spring.snap(0);
    spring.target = 1;
    spring.k = ui.reducedMotion ? 900 : 260;
    spring.c = ui.reducedMotion ? 60 : 17;
    queueMicrotask(() => root?.focus({ preventScroll: true }));
    if (running) return;
    running = true;
    onFrame((dt) => {
      spring.step(dt);
      p = spring.x;
      if (!ui.inspect || spring.settled(0.001)) {
        spring.snap(ui.inspect ? 1 : 0);
        p = spring.x;
        running = false;
        return false;
      }
    });
  });

  const angle = (i: number, n: number): number => -Math.PI / 2 + (i / n) * Math.PI * 2;

  function fire(call: IntentCall | null, pos: number, el: HTMLElement | null, force = false): void {
    if (!call || !ui.inspect) return;
    actions.send(...call);
    applyLocal(ui.inspect, call);
    const r = el?.getBoundingClientRect();
    actions.blip(el ?? 'inspector', pos, r ? panAt(r.left + r.width / 2, w) : 0, { force, strength: 0.28 });
  }

  function close(): void {
    if (armTimer) clearTimeout(armTimer);
    armTimer = null;
    armed = false;
    actions.closeInspector();
  }

  function tap(id: ItemId, type: string, e: Event): void {
    wake();
    const target = ui.inspect;
    if (!target) return;
    const el = e.currentTarget as HTMLElement;
    if (id === 'pin') {
      fire([Intent.visitorControl, target.id, 0], (target.flags & Flag.Immortal) !== 0 ? 0.3 : 0.75, el, true);
    } else if (type === 'toggle') {
      fire(toggleIntent(target, id), (target.flags & flagOf(id)) !== 0 ? 0.3 : 0.75, el, true);
    } else if (type === 'step') {
      if (active === id) step(1, el);
      else {
        active = id;
        actions.blip(el, stepPosition(target, id), panAt(el.getBoundingClientRect().left, w), { force: true, strength: 0.2 });
      }
    } else if (id === 'delete') {
      if (!armed) {
        armed = true;
        actions.blip(el, 0.15, 0, { force: true, strength: 0.25 });
        armTimer = setTimeout(() => (armed = false), ARM_MS);
        return;
      }
      fire(actionIntent(target, id), 0, el, true);
      close();
    } else if (id === 'dismiss') {
      // Taking its type off the cast sends it away; putting it straight back leaves the cast as the player set it.
      actions.send(Intent.setVisitorEnabled, target.visitorType, 0);
      actions.send(Intent.setVisitorEnabled, target.visitorType, 1);
      actions.blip(el, 0.3, 0, { force: true, strength: 0.25 });
      close();
    } else {
      fire(actionIntent(target, id), 0.5, el, true);
      close();
    }
  }
  const flagOf = (id: ItemId): number => (id === 'lock' ? Flag.PitchLocked : id === 'mute' ? Flag.Muted : id === 'immortal' ? Flag.Immortal : 0);

  function step(dir: number, el: HTMLElement | null = null): void {
    const target = ui.inspect;
    if (!target || !active) return;
    const call = stepIntent(target, active, dir);
    if (!call) return;
    fire(call, stepPosition({ ...target, ...{ [active]: call[3] } }, active), el, true);
  }

  // Arrow keys: hold to repeat.
  let rep: ReturnType<typeof setTimeout> | null = null;
  function holdStart(dir: number, e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    step(dir, el);
    const again = (delay: number): void => {
      rep = setTimeout(() => {
        step(dir, el);
        again(85);
      }, delay);
    };
    again(380);
  }
  function holdEnd(): void {
    if (rep) clearTimeout(rep);
    rep = null;
  }

  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (!current) return;
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    step(d * (e.shiftKey ? 5 : 1));
  }
  function wheel(e: WheelEvent): void {
    if (!current) return;
    e.preventDefault();
    e.stopPropagation();
    step(e.deltaY < 0 ? 1 : -1);
  }
</script>

<svelte:window bind:innerWidth={w} bind:innerHeight={h} />

{#if t}
  <div class="catch" role="presentation" onpointerdown={(e) => (e.stopPropagation(), e.preventDefault(), close())}></div>
  <div
    bind:this={root}
    class="insp"
    class:calm={ui.reducedMotion}
    style="transform:translate({cx}px,{cy}px);--hue:{hex(hue)};--R:{R}px"
    role="dialog"
    aria-modal="false"
    aria-label="Inspector{name ? ': ' + name.toLowerCase() : ''}"
    tabindex="-1"
    onkeydown={key}
    onwheel={wheel}
  >
    <svg class="ring" width={R * 2 + 4} height={R * 2 + 4} viewBox="{-R - 2} {-R - 2} {R * 2 + 4} {R * 2 + 4}" aria-hidden="true" style="opacity:{Math.min(1, p).toFixed(3)}">
      <circle r={R * Math.min(1.04, p)} class="track" />
      {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
        {@const a = (i / 23) * Math.PI * 2 - Math.PI / 2}
        <line x1={Math.cos(a) * (R * p - 3)} y1={Math.sin(a) * (R * p - 3)} x2={Math.cos(a) * (R * p + 3)} y2={Math.sin(a) * (R * p + 3)} class="tick" />
      {/each}
    </svg>

    {#each items as it, i (it.id)}
      {@const a = angle(i, items.length)}
      {@const lag = Math.max(0, Math.min(1, p * (1 + i * 0.06) - i * 0.03))}
      <button
        type="button"
        class="petal {it.type}"
        class:on={it.on}
        class:sel={it.id === active}
        class:armed={it.confirm}
        style="transform:translate({(Math.cos(a) * R * lag).toFixed(1)}px,{(Math.sin(a) * R * lag).toFixed(1)}px) scale({(0.6 + 0.4 * Math.min(1, lag)).toFixed(3)});opacity:{Math.min(1, lag * 1.6).toFixed(3)}"
        aria-label={it.spoken + (it.valueSpoken ? `: ${it.valueSpoken}` : '')}
        aria-pressed={it.type === 'toggle' ? !!it.on : it.type === 'step' ? it.id === active : undefined}
        onpointerdown={(e) => e.stopPropagation()}
        onclick={(e) => tap(it.id, it.type, e)}
      >
        <span class="face">
          {#if it.type === 'toggle'}
            <span class="lamp"></span>
            <PixelText text={it.on ? 'ON' : 'OFF'} size={1} color={it.on ? 'var(--hue)' : 'var(--faint)'} glow={it.on} decorative />
          {/if}
          {#if it.id === 'delete' || it.id === 'dismiss'}
            <PixelText text={String.fromCharCode(ICON.cross)} size={1} color={it.confirm ? 'var(--ember)' : 'var(--dim)'} glow={it.confirm} decorative />
          {:else if it.id === 'undo'}
            <PixelText text={String.fromCharCode(ICON.reseat)} size={1} color="var(--hue)" glow decorative />
          {:else if it.type === 'step'}
            <PixelText text={it.value ?? ''} size={1} color={it.id === active ? 'var(--hue)' : 'var(--ink)'} glow={it.id === active} decorative />
          {/if}
        </span>
        <span class="lab"><PixelText text={it.label} size={1} color={it.confirm ? 'var(--ember)' : it.on || it.id === active ? 'var(--ink)' : 'var(--dim)'} decorative /></span>
      </button>
    {/each}

    {#if current || name}
      <div class="bar {barAt}" bind:clientWidth={barW} style="margin-left:{barShift.toFixed(0)}px;opacity:{Math.max(0, Math.min(1, p * 2 - 0.8)).toFixed(3)}">
        {#if current}
          <button type="button" class="arrow" aria-label="Decrease {current.spoken}" onpointerdown={(e) => holdStart(-1, e)} onpointerup={holdEnd} onpointercancel={holdEnd} onlostpointercapture={holdEnd} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), step(-1))}>
            <PixelText text={String.fromCharCode(ICON.left)} size={1} color="var(--ink)" decorative />
          </button>
          <div class="read" aria-live="polite">
            <PixelText text={current.label} size={1} color="var(--dim)" decorative />
            <PixelText text={current.value ?? ''} size={2} color="var(--hue)" glow decorative />
            <span class="sr">{current.spoken} {current.valueSpoken}</span>
          </div>
          <button type="button" class="arrow" aria-label="Increase {current.spoken}" onpointerdown={(e) => holdStart(1, e)} onpointerup={holdEnd} onpointercancel={holdEnd} onlostpointercapture={holdEnd} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), step(1))}>
            <PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--ink)" decorative />
          </button>
        {:else}
          <div class="read"><PixelText text={name} size={1} color="var(--hue)" glow /></div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .catch {
    position: absolute;
    inset: 0;
    z-index: 30;
    pointer-events: auto;
    touch-action: none;
  }
  .insp {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    z-index: 31;
    outline: none;
    will-change: transform;
  }
  .ring {
    position: absolute;
    left: calc(var(--R) * -1 - 2px);
    top: calc(var(--R) * -1 - 2px);
    overflow: visible;
    pointer-events: none;
  }
  .track {
    fill: none;
    stroke: color-mix(in srgb, var(--hue) 30%, transparent);
    stroke-width: 1;
  }
  .tick {
    stroke: color-mix(in srgb, var(--hue) 45%, transparent);
    stroke-width: 1;
  }
  .petal {
    all: unset;
    position: absolute;
    left: -23px;
    top: -23px;
    width: 46px;
    height: 46px;
    display: flex;
    flex-direction: column;
    align-items: center;
    pointer-events: auto;
    cursor: pointer;
    touch-action: none;
    -webkit-tap-highlight-color: transparent;
    will-change: transform;
  }
  .face {
    position: relative;
    box-sizing: border-box;
    width: 46px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 4px;
    background: linear-gradient(180deg, rgba(24, 30, 44, 0.94) 0%, rgba(10, 13, 20, 0.94) 60%, rgba(7, 9, 14, 0.94) 100%);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.12),
      inset 0 -2px 0 rgba(0, 0, 0, 0.85),
      0 0 0 1px color-mix(in srgb, var(--hue) 26%, rgba(150, 180, 255, 0.12)),
      0 3px 0 #04050a,
      0 4px 10px rgba(0, 0, 0, 0.75);
    transition:
      transform 0.07s,
      box-shadow 0.2s;
  }
  .petal:active .face {
    transform: translateY(2px);
  }
  .petal.sel .face,
  .petal.on .face {
    box-shadow:
      inset 0 0 12px color-mix(in srgb, var(--hue) 22%, transparent),
      inset 0 1px 0 rgba(255, 255, 255, 0.12),
      0 0 0 1px color-mix(in srgb, var(--hue) 75%, transparent),
      0 3px 0 #04050a,
      0 0 14px color-mix(in srgb, var(--hue) 35%, transparent);
  }
  .petal.armed .face {
    box-shadow:
      inset 0 0 12px rgba(255, 122, 42, 0.3),
      0 0 0 1px var(--ember),
      0 3px 0 #04050a,
      0 0 16px rgba(255, 122, 42, 0.45);
  }
  .lamp {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: rgba(150, 180, 255, 0.16);
  }
  .petal.on .lamp {
    background: var(--hue);
    box-shadow:
      0 0 4px var(--hue),
      0 0 9px color-mix(in srgb, var(--hue) 50%, transparent);
  }
  .lab {
    margin-top: 5px;
    white-space: nowrap;
    filter: drop-shadow(0 0 2px #000) drop-shadow(0 0 3px #000);
  }
  .petal:focus-visible .face {
    outline: 1px dashed var(--focus);
    outline-offset: 3px;
  }
  .bar {
    position: absolute;
    left: 0;
    top: calc(var(--R) + 36px);
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px;
    border-radius: 4px;
    background: rgba(6, 8, 14, 0.82);
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--hue) 22%, rgba(150, 180, 255, 0.1)),
      0 10px 24px rgba(0, 0, 0, 0.6);
    pointer-events: auto;
  }
  .bar.above {
    top: auto;
    bottom: calc(var(--R) + 30px);
  }
  .bar.right,
  .bar.left {
    top: 0;
    transform: translateY(-50%);
    flex-direction: column-reverse;
  }
  .bar.right {
    left: calc(var(--R) + 40px);
  }
  .bar.left {
    left: auto;
    right: calc(var(--R) + 40px);
  }
  .read {
    min-width: 92px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 0 4px;
  }
  .arrow {
    all: unset;
    width: 44px;
    height: 40px;
    display: grid;
    place-items: center;
    border-radius: 3px;
    background: linear-gradient(180deg, #161b27, #0a0d14);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.1),
      0 0 0 1px rgba(150, 180, 255, 0.16),
      0 2px 0 #04050a;
    cursor: pointer;
    touch-action: none;
  }
  .arrow:active {
    transform: translateY(2px);
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--hue) 60%, transparent),
      0 0 10px color-mix(in srgb, var(--hue) 30%, transparent);
  }
  .arrow:focus-visible {
    outline: 1px dashed var(--focus);
    outline-offset: 2px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
