/**
 * Safety test (24 §Safety tests, "Isolation"; rule 10): src/safety/ has no imports from chips or memory.
 *
 * src/safety/limiter.test.ts checks each file's direct imports. This file checks the transitive closure
 * (an import of src/core that in turn pulled in a chip would slip past a direct check), and the other
 * direction: "the limiter and Safe Light can't be reached by any chip". Statically, only an allow-list of
 * modules may import from src/safety; at run time, no seated sound chip holds a reference to the limiter.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfflineRenderer } from '../../src/audio/offline';
import { installersFor } from '../../tools/crawler/harness';
import { isSoundChipBuilt } from '../../src/chips/sound';
import { Limiter } from '../../src/safety/limiter';
import { Op } from '../../src/core/protocol';
import { SoundChipId, SOUND_CHIP_KEYS } from '../../src/core/types';
import '../../src/app/chips';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = join(ROOT, 'src');
const SAFETY = join(SRC, 'safety');

const IMPORT_RE = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|new\s+URL\(\s*['"]([^'"]+)['"]/g;

function walk(d: string, out: string[] = []): string[] {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|js|svelte)$/.test(f)) out.push(p);
  }
  return out;
}

function specs(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  return [...src.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').filter(Boolean);
}

function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null; // bare / node: specifiers are not project modules
  const base = resolve(dirname(from), spec.replace(/\?.*$/, ''));
  for (const c of [base, `${base}.ts`, `${base}.js`, `${base}.svelte`, join(base, 'index.ts')]) if (existsSync(c) && statSync(c).isFile()) return c;
  return base; // unresolved: still checked by path
}

const inside = (f: string, dir: string): boolean => !relative(dir, f).startsWith('..');
/** Tests, and test kits (`*.testkit.ts`: helpers only tests may import; checked below). */
const isTest = (f: string): boolean => /\.(test|testkit)\.ts$/.test(f);

describe('isolation (24 §Safety tests, rule 10)', () => {
  it('nothing src/safety reaches, directly or transitively, is a chip or memory module', () => {
    const start = walk(SAFETY).filter((f) => !isTest(f));
    expect(start.length).toBeGreaterThan(4);
    const seen = new Set<string>();
    const parent = new Map<string, string>();
    const queue = [...start];
    const offenders: string[] = [];
    while (queue.length) {
      const f = queue.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      if (inside(f, join(SRC, 'chips')) || inside(f, join(SRC, 'memory'))) {
        const chain = [f];
        let p = parent.get(f);
        while (p) {
          chain.unshift(p);
          p = parent.get(p);
        }
        offenders.push(chain.map((x) => relative(ROOT, x)).join(' → '));
        continue;
      }
      if (!existsSync(f)) continue;
      for (const s of specs(f)) {
        const r = resolveSpec(f, s);
        if (r && !seen.has(r)) {
          if (!parent.has(r)) parent.set(r, f);
          queue.push(r);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('src/safety is self-contained: its runtime files import only each other', () => {
    const outside: string[] = [];
    for (const f of walk(SAFETY).filter((x) => !isTest(x))) {
      for (const s of specs(f)) {
        const r = resolveSpec(f, s);
        if (!r || !inside(r, SAFETY)) outside.push(`${relative(ROOT, f)}: ${s}`);
      }
    }
    expect(outside).toEqual([]);
  });

  it('test kits (*.testkit.ts) are imported only by tests and other test kits, never by the product', () => {
    const bad: string[] = [];
    for (const f of walk(SRC).filter((x) => !isTest(x))) {
      for (const s of specs(f)) {
        const r = resolveSpec(f, s);
        if (r && /\.testkit\.ts$/.test(r)) bad.push(`${relative(ROOT, f)} → ${relative(ROOT, r)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('only the socket host, the render core and the Canvas 2D fallback import Safe Light or the limiter', () => {
    // F2 (docs/TEST-PLAN-AUDIT.md) is closed: the Canvas 2D path's Safe Light moved into the render host
    // (src/render/safelight-2d.ts). No chip imports src/safety. Anything new here needs a look before it is allowed.
    const ALLOWED = new Set([
      'src/audio/socket-host.ts',
      'src/render/core.ts',
      'src/render/safelight-2d.ts',
    ]);
    const importers = new Set<string>();
    for (const f of walk(SRC).filter((x) => !isTest(x) && !inside(x, SAFETY))) {
      for (const s of specs(f)) {
        const r = resolveSpec(f, s);
        if (r && inside(r, SAFETY)) importers.add(relative(ROOT, f));
      }
    }
    expect([...importers].filter((f) => !ALLOWED.has(f))).toEqual([]);
    // No sound chip may import the limiter at all.
    expect([...importers].filter((f) => f.startsWith('src/chips/sound'))).toEqual([]);
  });

  it('no seated sound chip can reach the limiter at run time (object graph), on either socket', () => {
    const built = Object.values(SoundChipId).filter(isSoundChipBuilt);
    for (const [i, chip] of built.entries()) {
      const o = new OfflineRenderer({ installers: installersFor(chip), host: { chipId: chip } });
      o.writer.system(0, Op.installChip, -1, 1, built[(i + 1) % built.length], 12);
      o.render(0.1);
      const lim = o.host.limiter;
      expect(lim).toBeInstanceOf(Limiter);
      const host = o.host as unknown as Record<string, unknown>;
      for (const c of [host.chip, host.chipB]) {
        expect(c, SOUND_CHIP_KEYS[chip]).toBeTruthy();
        // Breadth-first over every own property; the host itself is a stop (a chip holding the host would be a finding too).
        const seen = new Set<unknown>();
        const q: unknown[] = [c];
        let found: string | null = null;
        let visited = 0;
        while (q.length && !found && visited < 200_000) {
          const v = q.shift();
          if (!v || (typeof v !== 'object' && typeof v !== 'function') || seen.has(v)) continue;
          seen.add(v);
          visited++;
          if (v instanceof Limiter) found = 'limiter';
          else if (v === o.host) found = 'socket host';
          if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) continue;
          for (const k of Object.getOwnPropertyNames(v)) {
            let x: unknown;
            try {
              x = (v as Record<string, unknown>)[k];
            } catch {
              continue;
            }
            if (x && typeof x === 'object') q.push(x);
          }
        }
        expect(found, `${SOUND_CHIP_KEYS[chip]} reaches the ${found}`).toBeNull();
        expect(visited, 'the walk really went through the chip').toBeGreaterThan(5);
      }
    }
  });
});
