import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { writeStartPageStyles } from './startPageStyles.mjs';

const moduleTag = '<script type="module" crossorigin src="/preview/assets/index-a.js"></script>';
const stylesheetTag = '<link rel="stylesheet" crossorigin href="/preview/assets/index-b.css">';
const html = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="script-src 'self'">
${moduleTag}
${stylesheetTag}
</head><body class="base"><main id="root"><a class="kbd:link" href="/preview/ueber/">Über das Projekt</a></main></body></html>`;
const css = String.raw`
  .base { background: white }
  @media (min-width: 1px) { .kbd\:link:focus-visible { outline: 2px solid blue } }
  .unrelated { color: red }
`;
let dist: string;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'start-page-styles-'));
  mkdirSync(join(dist, 'assets'));
});

afterEach(() => rmSync(dist, { recursive: true, force: true }));

function writeFixture(page: string, styles: string) {
  const entry = join(dist, 'index.html');
  const fallback = join(dist, '404.html');
  writeFileSync(entry, page);
  writeFileSync(fallback, html);
  writeFileSync(join(dist, 'assets/index-b.css'), styles);
  return { entry, fallback };
}

it('leitet das Inline-CSS aus dem gebauten Stylesheet und dem statischen HTML ab', () => {
  const { entry, fallback } = writeFixture(html, css);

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
});

it.each([
  ['zwei Stylesheets', html.replace(stylesheetTag, stylesheetTag.repeat(2)), css, /genau ein Vite-Stylesheet/],
  ['fehlender Moduleinstieg', html.replace(moduleTag, ''), css, /einen Vite-Einstieg/],
  ['CSS außerhalb der Deployment-Basis', html.replace('/preview/assets/index-b.css', '/fremd/assets/index-b.css'), css, /außerhalb der Vite-Deployment-Basis/],
  ['Moduleinstieg außerhalb der Deployment-Basis', html.replace('/preview/assets/index-a.js', '/fremd/assets/index-a.js'), css, /außerhalb der Vite-Deployment-Basis/],
  ['leeres extrahiertes CSS', html, '.unrelated { color: red }', /als Inline-Stylesheet/],
  ['schließendes Style-Tag im CSS', html, '.base::after { content: "</style>" }', /als Inline-Stylesheet/],
])('bricht für %s vor dem Ändern der HTML-Dateien ab', (_case, page, styles, error) => {
  const { entry, fallback } = writeFixture(page, styles);

  expect(() => writeStartPageStyles(dist, '/preview/')).toThrow(error);
  expect(readFileSync(entry, 'utf8')).toBe(page);
  expect(readFileSync(fallback, 'utf8')).toBe(html);
});
