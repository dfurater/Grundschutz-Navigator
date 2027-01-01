import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { parseCatalog } from '@/adapters/oscalAdapter';
import { CatalogContext } from '@/state/CatalogContext';
import { createA11yCatalogState } from './a11yCatalogState';
import { appShellAt } from './appShellRouter';
import '@/index.css';

const ids = Array.from({ length: 101 }, (_, index) => `TOP.1.${index + 1}`);
const state = createA11yCatalogState();
state.catalog = parseCatalog({
  uuid: 'search-test',
  metadata: state.catalog!.metadata,
  groups: [{
    id: 'TOP', title: 'Testpraktik',
    groups: [{
      id: 'TOP.1', title: 'Zugriff',
      controls: ids.map((id) => ({
        id,
        title: 'Passwort schützen',
        props: [{ name: 'alt-identifier', value: `alt-${id}` }],
      })),
    }],
  }],
}, { catalogKey: state.catalog!.catalogKey });

async function renderSearch(width: number, query: string) {
  await page.viewport(width, 900);
  const host = document.createElement('div');
  host.id = 'root';
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  document.body.append(host);
  root.render(createElement(CatalogContext.Provider, { value: state },
    appShellAt('/suche')));
  await expect.poll(() => host.querySelector('main h1')).toBeTruthy();
  const field = page.getByRole('searchbox');
  await field.fill(query);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => host.querySelector('main h1 + p')?.textContent).toContain(query);
  await document.fonts.ready;
  return host.querySelector('main')!;
}

test.each([320, 390, 1440])('Nulltreffer bei %i px zeigen die vollständige Abfrage einmal als Text', async (width) => {
  const query = 'SCHLUESSEL'.repeat(12) + '<b>ÄÖÜ&"ß</b>'.padEnd(40, 'x');
  const main = await renderSearch(width, query);
  const summary = main.querySelector('h1 + p')!;
  expect(summary.textContent).toBe(`0 Ergebnisse für "${query}"`);
  expect(summary.scrollWidth).toBeLessThanOrEqual(summary.clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  expect(main.textContent!.split(query)).toHaveLength(2);
  expect(main.textContent).toContain('ID, Titel oder Stichwort');
  const input = page.getByRole('searchbox');
  await expect.element(input).toHaveValue(query);
  await input.fill('Passwort');
  await expect.element(input).toHaveValue('Passwort');
});

test.each([320, 390, 1440])('Weitere Ergebnisse per Enter bei %i px', async (width) => {
  const main = await renderSearch(width, 'Passwort');
  const label = 'Weitere Ergebnisse anzeigen';
  const more = page.getByText(label, { exact: true });
  await expect.element(more).toBeVisible();
  for (const count of [50, 100, 101]) {
    if (width === 1440) {
      await expect.poll(() => main.querySelector('[role="grid"]')?.getAttribute('aria-rowcount'))
        .toBe(String(count + 1));
    } else {
      await expect.poll(() => Array.from(
        main.querySelectorAll<HTMLElement>('[data-control-row]'),
        (row) => row.dataset.controlRow,
      )).toEqual(ids.slice(0, count));
    }
    expect(main.querySelector('h1 + p')?.textContent).toContain('für "Passwort"');
    if (count === 101) break;
    const button = more.element() as HTMLButtonElement;
    expect(button).toHaveAccessibleName(label);
    expect(button).toHaveAccessibleDescription(`${count} von 101 Ergebnissen`);
    button.scrollIntoView();
    button.focus();
    await userEvent.keyboard('{Enter}');
  }
  await expect.element(more).not.toBeInTheDocument();
});
