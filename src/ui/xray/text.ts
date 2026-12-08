/**
 * Pixel-font sprites for the X-Ray overlay. Each label is rasterised once with the character ROM
 * into a small canvas at device-pixel scale, then blitted at integer device coordinates, so labels
 * stay crisp and cost one drawImage per frame.
 */
import { drawText, measureText, LINE_HEIGHT } from '../font/charrom';

export class TextCache {
  private map = new Map<string, HTMLCanvasElement>();
  private s = 1;

  /** Device pixels per font pixel. */
  get scale(): number {
    return this.s;
  }

  setScale(s: number): void {
    const v = Math.max(1, Math.round(s));
    if (v === this.s) return;
    this.s = v;
    this.map.clear();
  }

  get(text: string, color: string): HTMLCanvasElement {
    const key = color + '\u0001' + text;
    let c = this.map.get(key);
    if (c) return c;
    if (this.map.size > 480) this.map.clear(); // labels with live numbers churn; a full reset is cheapest
    const s = this.s;
    c = document.createElement('canvas');
    c.width = Math.max(1, (measureText(text) + 1) * s);
    c.height = LINE_HEIGHT * s;
    const g = c.getContext('2d');
    if (g) drawText(g, text, 0, 0, s, color);
    this.map.set(key, c);
    return c;
  }

  clear(): void {
    this.map.clear();
  }
}
