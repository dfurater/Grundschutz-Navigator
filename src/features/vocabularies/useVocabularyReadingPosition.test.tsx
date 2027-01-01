import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { createBrowserRouter, createMemoryRouter, useSearchParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { useVocabularyReadingPosition } from './useVocabularyReadingPosition';

/** jsdom hat kein Layout: Die Scrollfläche ist gestellt, die Geometrie prüft `vocabularyDeepLink.browser.test.ts`. */
const VALUES = ['a', 'b'];
const scrollIntoView = vi.fn();

function EntryList() {
  const [searchParams] = useSearchParams();
  const [loaded, setLoaded] = useState(true);
  const value = loaded ? VALUES.find((candidate) => candidate === searchParams.get('wert')) : undefined;
  const selectedRef = useVocabularyReadingPosition('liste', value);
  return (
    <div data-page-scroll data-testid="inhalt">
      <button type="button" onClick={() => setLoaded(!loaded)}>Liste laden</button>
      {VALUES.map((candidate) => (
        <div key={candidate}>
          <a href={`?wert=${candidate}`} ref={candidate === value ? selectedRef : undefined}>{candidate}</a>
        </div>
      ))}
    </div>
  );
}

function openList(search: string) {
  const router = createMemoryRouter([{ path: '/liste', element: <EntryList /> }], {
    initialEntries: [{ pathname: '/liste', search, key: crypto.randomUUID() }],
  });
  render(<RouterProvider router={router} />);
  return {
    select: (target: string) => act(async () => { await router.navigate(`/liste${target}`); }),
    go: (delta: number) => act(async () => { await router.navigate(delta); }),
  };
}

function scrollTo(scroller: Element, top: number) {
  scroller.scrollTop = top;
  fireEvent.scroll(scroller);
}

/** Legt wie der Browser beim Sprunglink einen Eintrag ohne Zustand an; React Router führt alle unter dem Schlüssel `default`. */
function pushNativeEntry(url: string) {
  globalThis.history.pushState(null, '', url);
  globalThis.dispatchEvent(new PopStateEvent('popstate'));
}

function openInBrowserHistory(url: string) {
  pushNativeEntry(url);
  const router = createBrowserRouter([{ path: '/liste', element: <EntryList /> }]);
  onTestFinished(() => {
    router.dispose();
    globalThis.history.replaceState(null, '', '/');
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe('useVocabularyReadingPosition', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'scrollingElement', { configurable: true, value: document.documentElement });
    Element.prototype.scrollIntoView = scrollIntoView;
    document.documentElement.scrollTop = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    scrollIntoView.mockReset();
    Reflect.deleteProperty(document, 'scrollingElement');
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('richtet den Direktaufruf am Eintrag aus und scrollt bei einer Auswahl nur bei Bedarf', async () => {
    const { select } = openList('?wert=a');
    expect(scrollIntoView.mock.calls).toEqual([[{ block: 'start' }]]);

    await select('?wert=b');
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' });
  });

  it('positioniert ohne gültigen Wert nichts', () => {
    openList('?wert=unbekannt');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('stellt je Verlaufseintrag Position und Fokus wieder her', async () => {
    const { select, go } = openList('?wert=a');
    scrollTo(document.documentElement, 120);
    await select('?wert=b');
    screen.getByRole('link', { name: 'b' }).focus();
    scrollTo(document.documentElement, 40);
    scrollIntoView.mockClear();

    await go(-1);
    expect(document.documentElement.scrollTop).toBe(120);
    expect(screen.getByRole('link', { name: 'a' })).toHaveFocus();

    await go(1);
    expect(document.documentElement.scrollTop).toBe(40);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('verschiebt den Fokus nicht, wenn er außerhalb des vorigen Eintrags liegt', async () => {
    const { select, go } = openList('?wert=a');
    await select('?wert=b');
    await go(-1);
    expect(screen.getByRole('link', { name: 'a' })).not.toHaveFocus();
  });

  it('zeichnet nach popstate keine Position mehr für den verlassenen Eintrag auf', async () => {
    const { select, go } = openList('?wert=a');
    await select('?wert=b');
    scrollTo(document.documentElement, 40);
    fireEvent.popState(globalThis.window);
    scrollTo(document.documentElement, 300);

    await go(-1);
    await go(1);
    expect(document.documentElement.scrollTop).toBe(40);
  });

  it('lässt die Position bei einem reinen Hashwechsel stehen', async () => {
    const { select } = openList('?wert=a');
    scrollIntoView.mockClear();
    await select('?wert=a#main-content');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('merkt sich für jeden nativen Sprung eine eigene Position', async () => {
    const router = openInBrowserHistory('/liste?wert=a#main-content');
    scrollTo(document.documentElement, 200);

    await act(async () => { await router.navigate('/liste?wert=b'); });
    await act(async () => { pushNativeEntry('/liste?wert=b#main-content'); });
    scrollTo(document.documentElement, 600);

    await act(async () => { await router.navigate(-2); });
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(200));
    await act(async () => { await router.navigate(2); });
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(600));
  });

  it('behält die Position eines nativen Sprungs, wenn die Liste im selben Eintrag neu lädt', async () => {
    openInBrowserHistory('/liste?wert=a#main-content');
    scrollTo(document.documentElement, 200);
    const reload = () => fireEvent.click(screen.getByRole('button', { name: 'Liste laden' }));

    reload();
    scrollTo(document.documentElement, 0);
    reload();
    expect(document.documentElement.scrollTop).toBe(200);
  });

  it('zeigt einen nativen Sprung auch ohne sicheren Kontext, dem crypto.randomUUID fehlt', () => {
    vi.stubGlobal('crypto', {});
    openInBrowserHistory('/liste?wert=a#main-content');
    expect(screen.getByRole('link', { name: 'a' })).toBeInTheDocument();
  });

  it('verwendet ab md die Scrollfläche der Seite', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { select, go } = openList('?wert=a');
    scrollTo(screen.getByTestId('inhalt'), 80);
    await select('?wert=b');
    scrollTo(screen.getByTestId('inhalt'), 10);

    await go(-1);
    expect(screen.getByTestId('inhalt').scrollTop).toBe(80);
  });
});
