// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

it('bietet nach einem CSS-Fehler einen manuellen Neustart der Startseite an', () => {
  document.head.innerHTML = `
    <link rel="preload" as="style" data-app-styles href="/navigator/assets/index.css">
    <style data-start-page-styles></style>
    <script data-app-entry="/navigator/assets/index.js"></script>
  `;
  document.body.innerHTML = '<main><p class="home-introduction">Einleitung</p></main>';
  const script = document.querySelector('script')!;
  const currentScript = vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  const location = { href: 'https://example.test/navigator/?ansicht=start#info', reload: vi.fn() };

  try {
    const bootstrap = readFileSync('public/start-page.js', 'utf8');
    runInNewContext(bootstrap, { document, location });

    expect(document.querySelector('a')).toBeNull();
    document.querySelector('link[rel="stylesheet"]')!.dispatchEvent(new Event('error'));

    const retry = document.querySelector('a')!;
    expect(retry?.textContent).toBe('Erneut laden');
    expect(retry.href).toBe(location.href);
    expect(document.querySelector('.home-introduction')?.textContent).toBe('Einleitung');
    expect(document.querySelector('[data-start-page-styles]')).not.toBeNull();
    expect(location.reload).not.toHaveBeenCalled();

    retry.click();
    expect(location.reload).toHaveBeenCalledOnce();
  } finally {
    currentScript.mockRestore();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  }
});
