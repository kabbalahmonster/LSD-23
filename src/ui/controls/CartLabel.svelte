<!-- A Cartridge's generated label art (label.ts), drawn once per Cartridge at device pixels. -->
<script lang="ts">
  import type { Cartridge } from '../../storage/cartridge';
  import { labelPlan, drawLabel } from '../label';

  interface Props {
    cart: Cartridge;
    w?: number;
    h?: number;
  }
  let { cart, w = 64, h = 40 }: Props = $props();
  let canvas: HTMLCanvasElement | undefined = $state();

  $effect(() => {
    const c = canvas;
    if (!c) return;
    const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLabel(ctx, labelPlan(cart), w, h);
  });
</script>

<span class="cart" style="width:{w}px;height:{h}px" aria-hidden="true">
  <canvas bind:this={canvas} style="width:{w}px;height:{h}px"></canvas>
</span>

<style>
  .cart {
    position: relative;
    display: block;
    flex: none;
    border-radius: 2px 2px 1px 1px;
    box-shadow:
      0 0 0 1px rgba(150, 180, 255, 0.22),
      0 0 0 3px #0b0e15,
      0 0 0 4px rgba(150, 180, 255, 0.1);
    overflow: hidden;
  }
  canvas {
    display: block;
    image-rendering: auto;
  }
</style>
