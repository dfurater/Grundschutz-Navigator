import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { OWN_SCROLL_AREA_QUERY } from '@/hooks/breakpointQueries';
import { CatalogContext } from '@/state/CatalogContext';
import { createVocabularyCatalogState, VOCABULARY_PATH as PATH } from './vocabularyHistoryFixture';
import '@/index.css';

/**
 * Direktlink und Verlauf der Vokabularseite in der echten App-Shell (GSPP-782).
 * Ab `md` scrollt der Seiteninhalt, darunter das Dokument unter dem mitlaufenden
 * App-Kopf; die Breiten decken beide Scrollbereiche ab.
 */

const catalogState = createVocabularyCatalogState();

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

/** Lädt die App mit `createBrowserRouter` in einen eigenen Frame; der Testframe selbst darf nicht navigieren. */
async function openHistoryFrame(width: number, search: string) {
  await page.viewport(width, 800);
  const frame = document.createElement('iframe');
  frame.style.cssText = `border:0;width:${width}px;height:800px`;
  frame.src = '/src/test/browser/vocabularyHistory.html';
  frame.name = search;
  host = document.createElement('div');
  host.append(frame);
  document.body.append(host);
  await expect.poll(() => frame.contentDocument?.querySelector('main [aria-current]'), { timeout: 10_000 }).toBeTruthy();
  return frame.contentWindow!;
}

test.each([1440, 390])('der echte Browser-Verlauf stellt bei %i px Leseposition und Fokus wieder her', async (width) => {
  const app = await openHistoryFrame(width, '?wert=2');
  const area = () => (width < 744 ? app.document.scrollingElement! : app.document.querySelector('[data-page-scroll]')!);
  const link = (value: string) => app.document.querySelector<HTMLAnchorElement>(`main a[href$="?wert=${value}"]`)!;
  const pause = () => new Promise((resolve) => { app.setTimeout(resolve, 100); });
  const expectEntry = async (value: string) => {
    await expect.poll(() => [...app.document.querySelectorAll('main [aria-current]')].map((item) => item.textContent)).toEqual([value]);
    expect(app.location.search).toBe(`?wert=${value}`);
    await pause();
  };
  const scrollArea = async (top: number) => {
    area().scrollTop = top;
    await pause();
    expect(area().scrollTop).toBe(top);
  };

  await expectEntry('2');
  expect(link('2').getBoundingClientRect().top).toBeLessThan(100);
  await scrollArea(700);
  link('3').focus({ preventScroll: true });
  link('3').click();
  await expectEntry('3');
  await scrollArea(300);

  app.history.back();
  await expectEntry('2');
  expect(area().scrollTop).toBe(700);
  expect(app.document.activeElement).toBe(link('2'));

  app.history.forward();
  await expectEntry('3');
  expect(area().scrollTop).toBe(300);
  expect(app.document.activeElement).toBe(link('3'));

  // Der native Sprunglink erzeugt einen Verlaufseintrag ohne Schlüssel des Routers.
  app.document.querySelector<HTMLAnchorElement>('a.skip-link')!.click();
  await expect.poll(() => app.location.hash).toBe('#main-content');
  await expectEntry('3');
  expect(link('3').getBoundingClientRect().top).toBeGreaterThan(app.innerHeight);

  app.history.back();
  await expect.poll(() => app.location.hash).toBe('');
  await expectEntry('3');
  expect(area().scrollTop).toBe(300);
});

test.each([1440, 390])('native Sprunglinks behalten bei %i px im Verlauf je eine eigene Leseposition', async (width) => {
  const app = await openHistoryFrame(width, '?wert=2');
  const ownArea = width >= 744;
  const area = () => (ownArea ? app.document.querySelector('[data-page-scroll]')! : app.document.scrollingElement!);
  const pause = () => new Promise((resolve) => { app.setTimeout(resolve, 100); });
  const jumpFrom = async (top: number) => {
    area().scrollTop = top;
    await pause();
    app.document.querySelector<HTMLAnchorElement>('a.skip-link')!.click();
    await expect.poll(() => app.location.hash).toBe('#main-content');
    await pause();
    // Ab `md` steht der Hauptinhalt schon im Bild, darunter scrollt das Dokument zu seiner Oberkante unter dem 56 px hohen App-Kopf.
    expect(area().scrollTop).toBe(ownArea ? top : 56);
  };

  await jumpFrom(700);
  area().scrollTop = 200;
  await pause();
  app.document.querySelector<HTMLAnchorElement>('main a[href$="?wert=3"]')!.click();
  await expect.poll(() => app.location.search + app.location.hash).toBe('?wert=3');
  await pause();
  await jumpFrom(600);
  area().scrollTop = 450;
  await pause();

  const goTo = async (delta: number, entry: string, top: number) => {
    app.history.go(delta);
    await expect.poll(() => app.location.search + app.location.hash).toBe(entry);
    await pause();
    expect(area().scrollTop).toBe(top);
  };
  await goTo(-1, '?wert=3', 600);
  await goTo(-1, '?wert=2#main-content', 200);
  await goTo(2, '?wert=3#main-content', 450);
});
