/** Full pause (owner, Session 7): P toggles it, and while paused no other key reaches the world. */
import { describe, it, expect } from 'vitest';
import { KeyController, KEY_MAP } from './keys';

describe('the P key and a full pause', () => {
  it('P asks for a pause, and is free of other meanings', () => {
    expect(KEY_MAP.KeyP).toBe('pause');
    let n = 0;
    const k = new KeyController({ intent: () => undefined }, { width: 400, height: 400, nextHandle: () => 1 }, { pause: () => n++ });
    expect(k.keyDown('KeyP', 0)).toBe(true);
    expect(n).toBe(1);
  });
  it('while paused every other key is swallowed, so nothing queues to fire on resume', () => {
    const sent: number[] = [];
    let paused = true;
    let pauses = 0;
    const k = new KeyController({ intent: (code) => sent.push(code) }, { width: 400, height: 400, nextHandle: () => 1 }, { paused: () => paused, pause: () => pauses++ });
    for (const code of ['KeyA', 'KeyS', 'KeyG', 'KeyR', 'KeyQ', 'Space', 'Digit1']) expect(k.keyDown(code, 0)).toBe(true);
    expect(sent).toEqual([]);
    k.keyDown('KeyP', 0);
    expect(pauses).toBe(1);
    paused = false;
    k.keyDown('KeyA', 10);
    expect(sent.length).toBe(1);
  });
});
