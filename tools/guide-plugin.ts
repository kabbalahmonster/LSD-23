/**
 * The Operator's Guide in the app (owner, 2026-12-10): docs/OPERATORS-GUIDE.md rendered to one self-contained HTML
 * page at build time, emitted as `operators-guide.html` next to the app so the service worker precaches it (this
 * plugin runs before `serviceWorker()`), and served from the same path by the dev server. The SERVICE MENU links to
 * it, next to the Service Manual. Never shown before the first touch, never required.
 *
 * The converter is deliberately tiny and dependency-free: it covers what the guide uses (headings, paragraphs,
 * bold, italics, code spans, fenced blocks, block quotes, lists, tables, rules, links) and escapes everything else.
 * Links to other Markdown files (the design pack) don't exist in the app, so they become plain text.
 */
import type { Plugin } from 'vite';
import { readFileSync } from 'node:fs';

export const GUIDE_SOURCE = 'docs/OPERATORS-GUIDE.md';
export const GUIDE_PATH = 'operators-guide.html';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/<[^>]*>/g, '')
      .replace(/&[a-z]+;/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

/** Inline Markdown: code spans, links, bold, italics. Everything is escaped first. */
export function inline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/\\\|/g, '|').replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${codes.push(`<code>${esc(c)}</code>`) - 1}\u0000`);
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => {
    const u = url.replace(/&amp;/g, '&');
    if (/^https?:\/\//i.test(u)) return `<a href="${esc(u)}" rel="noopener">${text}</a>`;
    if (u.startsWith('#')) return `<a href="${esc(u)}">${text}</a>`;
    return text; // design-pack and other relative links: not in the app
  });
  s = s.replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]);
}

function splitRow(line: string): string[] {
  let l = line.trim();
  if (l.startsWith('|')) l = l.slice(1);
  if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
  return l.split(/(?<!\\)\|/).map((c) => c.trim());
}

const isTableSep = (l: string | undefined): boolean => !!l && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const listItem = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;

/** Block Markdown to HTML. `headings` collects (level, text, id) for a contents list. */
export function markdownToHtml(md: string, headings: Array<{ level: number; text: string; id: string }> = []): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const used = new Map<string, number>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre>${esc(body.join('\n'))}</pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      const level = h[1].length;
      const html = inline(h[2]);
      let id = slug(html);
      const n = used.get(id) ?? 0;
      used.set(id, n + 1);
      if (n) id += `-${n + 1}`;
      headings.push({ level, text: html, id });
      out.push(`<h${level} id="${id}">${html}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdownToHtml(body.join('\n'), headings)}</blockquote>`);
      continue;
    }
    if (line.trim().startsWith('|') && isTableSep(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]));
      out.push(
        `<div class="table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${head.map((_c, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('') +
          '</tbody></table></div>',
      );
      continue;
    }
    const li = listItem.exec(line);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = listItem.exec(lines[i]);
        if (m && /\d/.test(m[2]) === ordered) {
          items.push(m[3]);
          i++;
        } else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
          items[items.length - 1] += '\n' + lines[i++].trim(); // a wrapped item
        } else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered && li[2] !== '1.' ? ` start="${parseInt(li[2], 10)}"` : '';
      out.push(`<${tag}${start}>${items.map((t) => `<li>${t.split('\n').map(inline).join(' ')}</li>`).join('')}</${tag}>`);
      continue;
    }
    // A paragraph: lines kept as written (the memo headers rely on it).
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|>|\|)/.test(lines[i]) && !listItem.test(lines[i]) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i]))
      para.push(lines[i++].trim());
    if (!para.length) {
      out.push(`<p>${inline(lines[i++].trim())}</p>`); // a line no block wanted: keep it as text
      continue;
    }
    out.push(`<p>${para.map(inline).join('<br>\n')}</p>`);
  }
  return out.join('\n');
}

/** The whole page: self-contained, no scripts, nothing fetched. Light or dark with the device. It prints. */
export function guidePage(md: string): string {
  const headings: Array<{ level: number; text: string; id: string }> = [];
  const body = markdownToHtml(md, headings);
  const toc = headings
    .filter((h) => h.level === 2)
    .map((h) => `<li><a href="#${h.id}">${h.text}</a></li>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>LSD-23 Operator's Guide</title>
<!-- Generated from ${GUIDE_SOURCE} at build time (tools/guide-plugin.ts). Edit the Markdown, not this. -->
<style>
  :root { --bg: #f6f4ee; --ink: #1c1d22; --faint: #666a74; --rule: #cfcabd; --code: #e9e5da; --accent: #2a5bd7; }
  @media (prefers-color-scheme: dark) { :root { --bg: #07090f; --ink: #e8eefc; --faint: #8d96ab; --rule: #253047; --code: #121a2b; --accent: #9fd8ff; } }
  * { box-sizing: border-box; }
  html { background: var(--bg); color: var(--ink); -webkit-text-size-adjust: 100%; }
  body { margin: 0 auto; max-width: 46rem; padding: 1.5rem 16px 4rem; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; overflow-wrap: anywhere; }
  h1 { font-size: 1.6rem; line-height: 1.25; }
  h2 { font-size: 1.25rem; margin-top: 2.6rem; padding-bottom: 0.3rem; border-bottom: 2px solid var(--ink); }
  h3 { font-size: 1.05rem; margin-top: 1.8rem; }
  a { color: var(--accent); }
  pre { background: var(--code); padding: 0.8rem; overflow-x: auto; font: 13px/1.45 ui-monospace, "Courier New", monospace; overflow-wrap: normal; }
  code { background: var(--code); padding: 0 0.25em; border-radius: 2px; font: 0.9em ui-monospace, "Courier New", monospace; }
  blockquote { margin: 1rem 0; padding: 0.1rem 0 0.1rem 0.9rem; border-left: 3px solid var(--rule); color: var(--faint); }
  .table { overflow-x: auto; margin: 0.8rem 0; }
  table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
  th, td { text-align: left; vertical-align: top; padding: 0.35rem 0.6rem 0.35rem 0; border-bottom: 1px solid var(--rule); }
  th { font-size: 0.82rem; letter-spacing: 0.04em; text-transform: uppercase; color: var(--faint); }
  hr { border: 0; border-top: 1px solid var(--rule); margin: 2rem 0; }
  nav { border: 1px solid var(--rule); padding: 0.4rem 1rem; margin: 1.5rem 0; }
  nav ol { padding-left: 1.2rem; margin: 0.4rem 0; columns: 2 14rem; }
  nav a { text-decoration: none; }
  @media print { html { background: #fff; color: #000; } nav { display: none; } pre, code { background: #eee; } }
</style>
</head>
<body>
<nav aria-label="Contents"><strong>CONTENTS</strong><ol>${toc}</ol></nav>
${body}
</body>
</html>
`;
}

export function operatorsGuide(source = GUIDE_SOURCE): Plugin {
  const render = (): string => guidePage(readFileSync(source, 'utf8'));
  return {
    name: 'lsd-operators-guide',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split(/[?#]/)[0] !== '/' + GUIDE_PATH) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(render());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: GUIDE_PATH, source: render() });
    },
  };
}
