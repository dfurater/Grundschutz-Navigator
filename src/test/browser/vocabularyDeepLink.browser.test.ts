import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildVocabularyRegistry } from '@/domain/vocabulary';
import { OWN_SCROLL_AREA_QUERY } from '@/hooks/breakpointQueries';
import { CatalogContext } from '@/state/CatalogContext';
import { createA11yCatalogState } from './a11yCatalogState';
import '@/index.css';

/**
 * Direktlink und Verlauf der Vokabularseite in der echten App-Shell (GSPP-782).
 * Ab `md` scrollt der Seiteninhalt, darunter das Dokument unter dem mitlaufenden
 * App-Kopf; die Breiten decken beide Scrollbereiche ab.
 */

const PATH = '/vokabular/documentation-namespaces-effort-level';
const LEADING_ENTRIES = 30;

const row = (value: string, definition: string) => ({
  value, definition, columns: { Aufwand: value, Definition: definition },
});
const fillers = (prefix: string) => Array.from({ length: LEADING_ENTRIES }, (_, index) => row(`${prefix}${index}`, 'Fülltext.'));

const catalogState = {
  ...createA11yCatalogState(),
  vocabularyRegistry: buildVocabularyRegistry({
    sourceCommitSha: 'snapshot-123',
    namespaces: [{
      source: {
        namespace: 'https://example.com/namespaces/effort_level.csv',
        repository: 'https://example.com/repo',
        path: 'documentation/namespaces/effort_level.csv',
        fileName: 'effort_level.csv',
        routeId: 'documentation-namespaces-effort-level',
        gitBlobSha: 'blob-effort',
      },
      columnOrder: ['Aufwand', 'Definition'],
      valueColumn: 'Aufwand',
      definitionColumn: 'Definition',
      entries: [
        ...fillers('vor-'),
        row('2', `Umsetzung innerhalb einer Woche. ${'Weitere Erläuterung. '.repeat(40)}`),
        row('3', `Erfordert mehrere Wochen. ${'Weitere Erläuterung. '.repeat(40)}`),
        ...fillers('nach-'),
      ],
    }],
  }),
};

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(() => {
  root?.unmount();
  host?.remove();
  root = undefined;
  host = undefined;
  window.scrollTo(0, 0);
});

async function openPage(width: number, search: string, { loading = false } = {}) {
  await page.viewport(width, 800);
  // Eigener Verlaufsschlüssel: Der Speicher-Router beginnt sonst in jedem Test bei `default`.
  const router = createMemoryRouter(createAppRoutes(createElement(AppShell)), {
    initialEntries: [{ pathname: PATH, search, key: crypto.randomUUID() }],
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const render = (state: typeof catalogState) => flushSync(() => {
    root!.render(createElement(CatalogContext.Provider, { value: state }, createElement(RouterProvider, { router })));
  });
  render({ ...catalogState, loading });
  await document.fonts.ready;
  if (!loading) await expect.poll(() => entryLink('2')).not.toBeNull();
  return { router, finishLoading: () => render(catalogState) };
}

function scroller(): Element {
  if (!matchMedia(OWN_SCROLL_AREA_QUERY).matches) return document.scrollingElement!;
  return host!.querySelector('[data-page-scroll]')!;
}

const entryLink = (value: string) => host!.querySelector<HTMLAnchorElement>(`main a[href$="?wert=${value}"]`)!;
const currentLinks = () => [...host!.querySelectorAll<HTMLAnchorElement>('main [aria-current]')];
const settle = () => new Promise<void>((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});

/** Wartet auf den aktuellen Eintrag, bis Scroll-Ereignisse und Nachführung des Browsers durch sind. */
async function expectCurrent(value: string) {
  await expect.poll(() => currentLinks().map((link) => link.textContent)).toEqual([value]);
  await settle();
}

async function scrollTo(top: number) {
  scroller().scrollTop = top;
  await settle();
  expect(scroller().scrollTop).toBe(top);
}

/** Begriffsname und erste Zeile der Definition liegen frei unter dem App-Kopf. */
function expectDefinitionStartVisible(value: string) {
  const headerBottom = host!.querySelector('[data-sticky-header]')!.getBoundingClientRect().bottom;
  const link = entryLink(value);
  const definition = link.parentElement!.querySelector('p')!.getBoundingClientRect();
  expect(link.getBoundingClientRect().top).toBeGreaterThanOrEqual(headerBottom);
  expect(definition.top + 24).toBeLessThanOrEqual(window.innerHeight);
}

test.each([1440, 900, 390])('Direktlink zeigt bei %i px Begriff und Beginn der Definition, ohne Fokus zu setzen', async (width) => {
  const { finishLoading } = await openPage(width, '?wert=3', { loading: true });
  finishLoading();

  await expectCurrent('3');
  expectDefinitionStartVisible('3');
  // Der Eintrag beginnt am oberen Rand, nicht nur irgendwo im sichtbaren Bereich.
  expect(entryLink('3').getBoundingClientRect().top).toBeLessThan(100);
  expect(document.activeElement).toBe(document.body);

  // Manuelles Scrollen und Tab lösen kein erneutes Positionieren aus.
  await scrollTo(100);
  entryLink('vor-3').focus({ preventScroll: true });
  await userEvent.keyboard('{Tab}');
  await settle();
  expect(document.activeElement).toBe(entryLink('vor-4'));
  expect(scroller().scrollTop).toBe(100);
});

test.each(['', '?wert=', '?wert=99'])('ohne gültigen Wert (%j) bleibt die Seite ohne aktuellen Eintrag am Anfang', async (search) => {
  await openPage(390, search);
  await settle();

  expect(currentLinks()).toHaveLength(0);
  expect(scroller().scrollTop).toBe(0);
  expect(document.activeElement).toBe(document.body);
});

test.each([1440, 900, 390])('A→B→Zurück→Vorwärts stellt bei %i px Leseposition und Fokus wieder her', async (width) => {
  const { router } = await openPage(width, '?wert=2');
  await expectCurrent('2');
  expectDefinitionStartVisible('2');
  const readingPosition = scroller().scrollTop + 60;
  await scrollTo(readingPosition);

  await userEvent.click(entryLink('3'));
  await expectCurrent('3');
  expect(router.state.location.search).toBe('?wert=3');
  expectDefinitionStartVisible('3');
  expect(document.activeElement).toBe(entryLink('3'));
  // Der gemerkte Ort gilt auch, wenn der Begriff dort nicht sichtbar ist.
  await scrollTo(20);

  await router.navigate(-1);
  await expectCurrent('2');
  expect(router.state.location.search).toBe('?wert=2');
  expect(scroller().scrollTop).toBe(readingPosition);
  expect(document.activeElement).toBe(entryLink('2'));

  await router.navigate(1);
  await expectCurrent('3');
  expect(router.state.location.search).toBe('?wert=3');
  expect(scroller().scrollTop).toBe(20);
  expect(document.activeElement).toBe(entryLink('3'));
});

test('Zurück lässt einen Fokus außerhalb des vorigen Eintrags, wo er ist', async () => {
  const { router } = await openPage(1440, '?wert=2');
  await expectCurrent('2');
  await userEvent.click(entryLink('3'));
  await expectCurrent('3');
  entryLink('nach-1').focus({ preventScroll: true });

  await router.navigate(-1);
  await expectCurrent('2');
  expect(document.activeElement).toBe(entryLink('nach-1'));
});

test('Zurück auf einen ungültigen Wert verschiebt weder Fokus noch Position', async () => {
  const { router } = await openPage(1440, '?wert=99');
  await userEvent.click(entryLink('nach-3'));
  await expectCurrent('nach-3');
  const { scrollTop } = scroller();

  await router.navigate(-1);
  await expect.poll(() => currentLinks()).toHaveLength(0);
  await settle();
  expect(document.activeElement).toBe(entryLink('nach-3'));
  expect(Math.abs(scroller().scrollTop - scrollTop)).toBeLessThanOrEqual(100);
});

test('Rückkehr von einer anderen Seite stellt die Leseposition wieder her', async () => {
  const { router } = await openPage(390, '?wert=2');
  await expectCurrent('2');
  await scrollTo(200);

  await router.navigate('/gibt-es-nicht');
  await expect.poll(() => entryLink('2')).toBeNull();
  await router.navigate(-1);
  await expectCurrent('2');
  expect(scroller().scrollTop).toBe(200);
});

test('die Scrollwiederherstellung des Browsers vor dem Seitenwechsel überschreibt keine Leseposition', async () => {
  const { router } = await openPage(390, '?wert=2');
  await expectCurrent('2');
  await userEvent.click(entryLink('3'));
  await expectCurrent('3');
  await scrollTo(300);

  // Der Browser meldet den Verlaufswechsel und scrollt das Dokument, bevor der Router den Eintrag wechselt.
  globalThis.dispatchEvent(new PopStateEvent('popstate'));
  await scrollTo(700);
  await router.navigate(-1);
  await expectCurrent('2');
  await router.navigate(1);
  await expectCurrent('3');
  expect(scroller().scrollTop).toBe(300);
});

test('ein Sprung zum Hauptinhalt positioniert den Eintrag nicht erneut', async () => {
  const { router } = await openPage(390, '?wert=2');
  await expectCurrent('2');
  await scrollTo(0);

  await router.navigate(`${PATH}?wert=2#main-content`);
  await expectCurrent('2');
  expect(scroller().scrollTop).toBe(0);
});
