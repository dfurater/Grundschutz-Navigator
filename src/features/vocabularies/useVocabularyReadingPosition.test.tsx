import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createBrowserRouter, createMemoryRouter, useSearchParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVocabularyReadingPosition } from './useVocabularyReadingPosition';

/** jsdom hat kein Layout: Die Scrollfläche ist gestellt, die Geometrie prüft `vocabularyDeepLink.browser.test.ts`. */
const VALUES = ['a', 'b'];
const scrollIntoView = vi.fn();

function EntryList() {
  const [searchParams] = useSearchParams();
  const value = VALUES.find((candidate) => candidate === searchParams.get('wert'));
  const selectedRef = useVocabularyReadingPosition('liste', value);
  return (
    <div data-page-scroll data-testid="inhalt">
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
    // Native Hash-Einträge haben keinen Zustand; React Router führt sie alle unter dem Schlüssel `default`.
    globalThis.history.pushState(null, '', '/liste?wert=a#main-content');
    const router = createBrowserRouter([{ path: '/liste', element: <EntryList /> }]);
    render(<RouterProvider router={router} />);
    scrollTo(document.documentElement, 200);

    await act(async () => { await router.navigate('/liste?wert=b'); });
    await act(async () => {
      globalThis.history.pushState(null, '', '/liste?wert=b#main-content');
      globalThis.dispatchEvent(new PopStateEvent('popstate'));
    });
    scrollTo(document.documentElement, 600);

    await act(async () => { await router.navigate(-2); });
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(200));
    await act(async () => { await router.navigate(2); });
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(600));
    router.dispose();
    globalThis.history.replaceState(null, '', '/');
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
