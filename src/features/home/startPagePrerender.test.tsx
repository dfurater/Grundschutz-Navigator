import { describe, expect, it } from 'vitest';
import { STATIC_PAGE_ROUTES } from '@/app/staticPageRoutes';
import { renderStartPage } from './startPagePrerender';

describe('renderStartPage', () => {
  it('rendert Shell und Einführung der Startseite ohne Titel und Skript', async () => {
    const html = await renderStartPage('/');
    const root = document.createElement('div');
    root.innerHTML = html;

    expect(root.querySelector('header')).not.toBeNull();
    expect(root.querySelector('main h2')?.textContent).toBe('Was ist Grundschutz++?');
    expect(root.querySelector('main a[href="/about/"]')).not.toBeNull();
    expect(root.querySelector('title, script')).toBeNull();
    expect(root.querySelector('[class~="animate-spin"]')).toBeNull();
    expect(root.textContent).not.toContain('Katalog wird geladen');
    expect(root.querySelector('[aria-label="Katalog wird geladen"]')).toBeNull();
    expect(root.querySelector('main [class~="min-h-dvh"][class~="md:min-h-0"]')).not.toBeNull();
  });

  it.each(['/', '/Basis/'])('verlinkt die festen Inhaltsrouten unter %s nur in kanonischer Slash-Form', async (base) => {
    const root = document.createElement('div');
    root.innerHTML = await renderStartPage(base);
    const paths = Array.from(root.querySelectorAll('a[href]'), (link) => (
      new URL(link.getAttribute('href')!, 'https://navigator.test').pathname
    ));

    for (const { path } of STATIC_PAGE_ROUTES.filter((route) => route.path !== '/')) {
      const canonical = `${base}${path.slice(1)}/`;
      expect(paths).toContain(canonical);
      expect(paths).not.toContain(canonical.slice(0, -1));
    }
  });
});
