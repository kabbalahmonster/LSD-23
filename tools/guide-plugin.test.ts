/** The Operator's Guide page: the tiny Markdown converter, and the real guide through it. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GUIDE_PATH, GUIDE_SOURCE, guidePage, inline, markdownToHtml } from './guide-plugin';

describe('inline', () => {
  it('escapes, then marks up', () => {
    expect(inline('<b> & "x"')).toBe('&lt;b&gt; &amp; &quot;x&quot;');
    expect(inline('**bold** and *it* and `a<b>*c*`')).toBe('<strong>bold</strong> and <em>it</em> and <code>a&lt;b&gt;*c*</code>');
    expect(inline('**[8]** *it’s on the door. — F.*')).toBe('<strong>[8]</strong> <em>it’s on the door. — F.</em>');
  });
  it('keeps web links, drops design-pack links to text', () => {
    expect(inline('[site](https://example.com/a?b=1&c=2)')).toBe('<a href="https://example.com/a?b=1&amp;c=2" rel="noopener">site</a>');
    expect(inline('see [22](../design/22-input.md)')).toBe('see 22');
    expect(inline('[x](javascript:alert(1))')).toBe('x)');
  });
  it('leaves lone asterisks and 2 × 3 alone', () => {
    expect(inline('2 * 3 = 6, 4 * 5')).toBe('2 * 3 = 6, 4 * 5');
  });
});

describe('markdownToHtml', () => {
  it('handles the blocks the guide uses', () => {
    const md = ['# Title', '', '```', 'a <b>', '```', '', '| A | B |', '|---|---|', '| **x** | y \\| z |', '', '- one', '- two', '', '1. first', '2. second', '', '> quote', '', '---', '', '**To:** me', '**From:** you'].join('\n');
    const html = markdownToHtml(md);
    expect(html).toContain('<h1 id="title">Title</h1>');
    expect(html).toContain('<pre>a &lt;b&gt;</pre>');
    expect(html).toContain('<th>A</th><th>B</th>');
    expect(html).toContain('<td><strong>x</strong></td><td>y | z</td>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<blockquote><p>quote</p></blockquote>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<strong>To:</strong> me<br>\n<strong>From:</strong> you');
  });
  it('gives repeated headings distinct ids', () => {
    const heads: Array<{ level: number; text: string; id: string }> = [];
    markdownToHtml('## A\n\n## A', heads);
    expect(heads.map((h) => h.id)).toEqual(['a', 'a-2']);
  });
});

describe('the real guide', () => {
  const md = readFileSync(GUIDE_SOURCE, 'utf8');
  const page = guidePage(md);
  it('renders to one self-contained page: no scripts, nothing fetched', () => {
    expect(GUIDE_PATH).toBe('operators-guide.html');
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).not.toMatch(/<script|<link|<img|<iframe|src=/i);
    expect(page).toContain("<title>LSD-23 Operator's Guide</title>");
  });
  it('keeps every section, with a contents list', () => {
    const sections = md.split('\n').filter((l) => /^## /.test(l)).length;
    expect(sections).toBeGreaterThan(10);
    expect((page.match(/<h2 id=/g) ?? []).length).toBe(sections);
    expect((page.match(/<nav[\s\S]*?<\/nav>/)?.[0].match(/<li>/g) ?? []).length).toBe(sections);
  });
  it('leaves no raw Markdown table rows or bold markers behind', () => {
    const text = page.replace(/<pre>[\s\S]*?<\/pre>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '');
    expect(text).not.toMatch(/^\|.*\|$/m);
    expect(text).not.toMatch(/\*\*\S/);
  });
});
