// @vitest-environment node

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { listCanonicalEntryRoutes, writeStaticRouteEntries } from './vite.config';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string) => { window: { document: Document; close(): void } };
};
const ORIGIN = 'https://gspp-navigator.furater.com';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

it('delivers the search OG title and canonical URL in HTML without running JavaScript', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gspp-og-integration-'));
  directories.push(directory);
  writeFileSync(join(directory, 'index.html'), readFileSync(new URL('./index.html', import.meta.url)));

  writeStaticRouteEntries(directory, []);

  const html = readFileSync(join(directory, 'suche/index.html'), 'utf8');
  expect(html).toContain('<meta property="og:title" content="Suche" />');
  expect(html).toContain('<meta property="og:url" content="https://gspp-navigator.furater.com/suche/" />');
});

// Realer `index.html` und die ausgelieferten Kataloge; jsdom führt ohne `runScripts` kein Skript aus.
it('gives every sitemap entry its own title, description, canonical and readable content without JavaScript', { timeout: 30_000 }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'gspp-og-integration-'));
  directories.push(directory);
  writeFileSync(join(directory, 'index.html'), readFileSync(new URL('./index.html', import.meta.url)));

  const original = new JSDOM(readFileSync(join(directory, 'index.html'), 'utf8')).window;
  const originalDescription = original.document.querySelector('meta[name="description"]')?.getAttribute('content');
  original.close();

  writeStaticRouteEntries(directory);

  const routes = ['/', ...listCanonicalEntryRoutes()];
  expect(routes).toHaveLength(11);
  const seen = { title: new Set<string>(), description: new Set<string>(), canonical: new Set<string>() };
  for (const route of routes) {
    const file = route === '/' ? 'index.html' : join(route.slice(1), 'index.html');
    const { window } = new JSDOM(readFileSync(join(directory, file), 'utf8'));
    try {
      const { document } = window;
      const canonicals = [...document.querySelectorAll('link[rel="canonical"]')].map(link => link.getAttribute('href')!);
      expect(canonicals).toEqual([ORIGIN + (route === '/' ? '/' : route + '/')]);
      expect(document.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(canonicals[0]);
      const titles = document.head.querySelectorAll('title');
      const descriptions = document.head.querySelectorAll('meta[name="description"]');
      expect(titles).toHaveLength(1);
      expect(descriptions).toHaveLength(1);
      expect(document.title.trim()).toBeTruthy();
      const description = descriptions[0].getAttribute('content') ?? '';
      expect(description.trim()).toBeTruthy();
      seen.title.add(document.title);
      seen.description.add(description);
      seen.canonical.add(canonicals[0]);
      expect(document.querySelector('#root h1')?.textContent?.trim()).toBeTruthy();
      expect(document.querySelector('#root p')?.textContent?.trim()).toBeTruthy();
      if (route === '/') {
        expect(description).toBe(originalDescription);
        const links = [...document.querySelectorAll('#root [data-sitemap-links] a')].map(link => link.getAttribute('href'));
        expect(links).toEqual(routes.slice(1).filter(path => path.startsWith('/katalog/')).map(path => path + '/')
          .concat(routes.slice(1).filter(path => !path.startsWith('/katalog/')).map(path => path + '/')));
      }
    } finally {
      window.close();
    }
  }
  expect(seen.title.size).toBe(routes.length);
  expect(seen.description.size).toBe(routes.length);
  expect(seen.canonical.size).toBe(routes.length);
});
