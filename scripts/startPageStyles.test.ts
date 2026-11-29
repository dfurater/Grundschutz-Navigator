import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { writeStartPageStyles } from './startPageStyles.mjs';

it('leitet das Inline-CSS aus dem gebauten Stylesheet und dem statischen HTML ab', () => {
  const dist = mkdtempSync(join(tmpdir(), 'start-page-styles-'));
  try {
    const html = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="script-src 'self'">
<script type="module" crossorigin src="/preview/assets/index-a.js"></script>
<link rel="stylesheet" crossorigin href="/preview/assets/index-b.css">
</head><body class="base"><main id="root"><a class="kbd:link" href="/preview/ueber/">Über das Projekt</a></main></body></html>`;
    const entry = join(dist, 'index.html');
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets/index-b.css'), String.raw`
      .base { background: white }
      @media (min-width: 1px) { .kbd\:link:focus-visible { outline: 2px solid blue } }
      .unrelated { color: red }
    `);
    writeFileSync(entry, html);
    const fallback = join(dist, '404.html');
    writeFileSync(fallback, html);

    writeStartPageStyles(dist, '/preview/');

    const home = readFileSync(entry, 'utf8');
    expect(home).toContain('<style data-start-page-styles>');
    expect(home).toContain('.base');
    expect(home).toContain(String.raw`.kbd\:link:focus-visible`);
    expect(home).not.toContain('.unrelated');
    expect(home).toContain('rel="preload" as="style" data-app-styles crossorigin');
    expect(home).toContain('href="/preview/assets/index-b.css"');
    expect(home).toContain('data-app-entry="/preview/assets/index-a.js"');
    expect(home).not.toContain('src="/preview/assets/index-a.js"');
    expect(home).toContain('content="script-src \'self\'"');
    expect(readFileSync(fallback, 'utf8')).toBe(html);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
