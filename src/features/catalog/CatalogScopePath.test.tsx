import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, CatalogState, LoadedCatalogState, Practice } from '@/domain/models';
import type { CatalogKey } from '@/domain/sourceRegistry';
import { INPUT_MODALITY_ATTRIBUTE } from '@/hooks/useInputModality';
import { CatalogContext } from '@/state/CatalogContext';
import { catalogCollectionDefaults } from '@/test/catalogState';
import { CatalogScopePath } from './CatalogScopePath';

const STM_DESCRIPTION = 'Die Praktik Strukturmodellierung bildet die Grundlage.\n\nZweiter Absatz <b>ohne Markup</b>.';

const practice = (id: string | undefined, title: string, extra: Partial<Practice> = {}): Practice => ({
  id, title, label: id ?? title, topics: [], controlCount: 3, ...extra,
});

const GSPP = {
  catalogKey: 'gspp',
  metadata: { title: 'Anwenderkatalog Grundschutz++' },
  totalControls: 1001,
  practices: [
    practice('GC', 'Governance und Compliance'),
    practice('STM', 'Strukturmodellierung', { description: STM_DESCRIPTION }),
    practice(undefined, 'Gruppe ohne ID'),
  ],
} as unknown as Catalog;

const DIRECTORY = [
  { catalogKey: 'gspp', title: 'Anwenderkatalog Grundschutz++', controlCount: 1001 },
  { catalogKey: 'diva', title: 'DIVA - Durchgängige Identitätsprüfung, Verifikation und Absicherung', controlCount: 168 },
] as CatalogState['catalogDirectory'];

const loadState = (catalogKey: CatalogKey, patch: Partial<LoadedCatalogState>): LoadedCatalogState => ({
  catalogKey, catalogDocument: null, catalog: null, provenance: null, verification: null, loading: false, error: null, ...patch,
});

function setup(path = '/katalog/gspp/STM', catalog: Catalog = GSPP) {
  const scopeId = path.split('/')[3];
  const requestCatalog = vi.fn();
  let setLoadStates: (next: Map<CatalogKey, LoadedCatalogState>) => void = () => {};
  const retryCatalog = vi.fn((catalogKey: CatalogKey) => setLoadStates(new Map([[catalogKey, loadState(catalogKey, { loading: true })]])));
  function Harness() {
    const [catalogs, set] = useState(() => new Map<CatalogKey, LoadedCatalogState>([['gspp', loadState('gspp', { catalog: GSPP })]]));
    setLoadStates = set;
    const value = {
      ...catalogCollectionDefaults(),
      catalog,
      catalogDirectory: DIRECTORY,
      catalogs,
      requestCatalog,
      retryCatalog,
    } as unknown as CatalogState;
    return (
      <CatalogContext.Provider value={value}>
        <main tabIndex={-1}>
          <CatalogScopePath title={scopeId ? 'Strukturmodellierung' : 'Alle Kontrollen'} scopeId={scopeId} />
        </main>
        <button type="button">Außerhalb</button>
      </CatalogContext.Provider>
    );
  }
  const router = createMemoryRouter([{ path: '*', element: <Harness /> }], { initialEntries: [path] });
  const { unmount } = render(<RouterProvider router={router} />);
  const catalogTrigger = () => screen.getByRole('button', { name: /^Grundschutz\+\+/ });
  const scopeTrigger = () => within(screen.getByRole('heading', { level: 1 })).getByRole('button');
  const update = (next: [CatalogKey, LoadedCatalogState][]) => act(() => setLoadStates(new Map(next)));
  return { router, requestCatalog, retryCatalog, catalogTrigger, scopeTrigger, update, unmount };
}

afterEach(() => {
  document.documentElement.removeAttribute(INPUT_MODALITY_ATTRIBUTE);
  vi.restoreAllMocks();
});

const WITH_GC_DESCRIPTION = {
  ...GSPP,
  practices: GSPP.practices.map((entry) => (entry.id === 'GC' ? { ...entry, description: 'Governance-Beschreibung.' } : entry)),
} as Catalog;

/** Gibt dem Tooltip eine Inhalts- und Sichthöhe; jsdom berechnet kein Layout. */
function mockTooltipHeights(scrollHeight: number, clientHeight: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'tooltip' ? scrollHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'tooltip' ? clientHeight : 0;
  });
}

/** Öffnet die Bereichsauswahl nach Tastatureingabe; liefert Abfragen innerhalb der Auswahl. */
function openScopeByKeyboard(path?: string, catalog?: Catalog) {
  const { scopeTrigger } = setup(path, catalog);
  document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, 'keyboard');
  fireEvent.click(scopeTrigger());
  return within(screen.getByRole('navigation', { name: 'Bereichsauswahl' }));
}
describe('CatalogScopePath', () => {
  it('zeigt beide Pfadglieder als Auslöser, die Überschrift bleibt Fokusziel', () => {
    const { catalogTrigger, scopeTrigger } = setup();

    const heading = screen.getByRole('heading', { level: 1, name: 'Strukturmodellierung' });
    expect(heading).toHaveAttribute('data-catalog-scope-heading');
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(heading).toHaveAccessibleDescription('Grundschutz++');
    expect(catalogTrigger()).toHaveAttribute('aria-expanded', 'false');
    expect(catalogTrigger()).toHaveAccessibleDescription('Anwenderkatalog Grundschutz++ – Katalog wechseln');
    expect(scopeTrigger()).toHaveAccessibleDescription('Bereich wechseln');
  });

  it('nennt ein geöffnetes Thema mit UUID-basierter ID mit seinem Label', () => {
    const topicId = '_02088622-a3be-4b30-977a-6a2d020760d6';
    const catalog = {
      ...GSPP,
      practices: [practice('STM', 'Strukturmodellierung', {
        topics: [{ id: topicId, title: 'Funk', label: 'STM.1', controlCount: 1, controlIds: [] }],
      })],
    } as Catalog;
    const { scopeTrigger } = setup('/katalog/gspp/STM.1', catalog);

    fireEvent.click(scopeTrigger());
    expect(screen.getByText('Enthält das geöffnete Thema STM.1')).toBeInTheDocument();
  });

  it('listet „Alle Kontrollen“ und nur adressierbare Praktiken mit kanonischen Zielen', () => {
    const { scopeTrigger } = setup();

    fireEvent.click(scopeTrigger());
    const list = within(screen.getByRole('navigation', { name: 'Bereichsauswahl' }));
    expect(scopeTrigger()).toHaveAttribute('aria-expanded', 'true');
    expect(list.getByRole('link', { name: /^Alle Kontrollen/ })).toHaveAttribute('href', '/katalog/gspp');
    expect(list.getByRole('link', { name: /^Governance und Compliance/ })).toHaveAttribute('href', '/katalog/gspp/GC');
    const current = list.getByRole('button', { name: /^Strukturmodellierung/ });
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(current).toHaveFocus();
    expect(list.queryByText('Gruppe ohne ID')).not.toBeInTheDocument();
    expect(list.getAllByRole('listitem')).toHaveLength(3);
  });

  it('begrenzt die Liste auf den Platz bis zur Unterkante des Hauptbereichs', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { top: this.tagName === 'UL' ? 200 : 0, bottom: this.tagName === 'MAIN' ? 320 : 0 } as DOMRect;
    });
    const { scopeTrigger } = setup();
    screen.getByRole('main').style.overflowY = 'hidden';

    fireEvent.click(scopeTrigger());
    const list = within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getAllByRole('list')[0];
    expect(list.style.maxHeight).toBe('min(48dvh, 112px)');

    // Schneidet `main` nicht ab (unter `md`), begrenzt nur der Viewport.
    screen.getByRole('main').style.overflowY = 'visible';
    act(() => { globalThis.dispatchEvent(new Event('resize')); });
    expect(list.style.maxHeight).toBe(`min(48dvh, ${window.innerHeight - 208}px)`);

    // Auch ohne Platz unter dem Auslöser bleibt eine ganze Zeile sichtbar; Dokument-Scrollen rechnet neu.
    screen.getByRole('main').style.overflowY = 'hidden';
    vi.spyOn(globalThis, 'innerHeight', 'get').mockReturnValue(210);
    act(() => { globalThis.dispatchEvent(new Event('scroll')); });
    expect(list.style.maxHeight).toBe('min(48dvh, 44px)');
  });

  it('nennt die obersten Gruppen im Einstiegskatalog „Praktiken“, in anderen Katalogen „Bereiche“', () => {
    const { scopeTrigger, unmount } = setup();
    fireEvent.click(scopeTrigger());
    expect(within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByText('Praktiken')).toBeInTheDocument();
    unmount();

    const other = setup('/katalog/diva', { ...GSPP, catalogKey: 'diva' } as Catalog);
    fireEvent.click(other.scopeTrigger());
    expect(within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByText('Bereiche')).toBeInTheDocument();
  });

  it('zeigt Katalogtitel in der Katalogauswahl ungekürzt', () => {
    const { catalogTrigger } = setup();
    fireEvent.click(catalogTrigger());
    const title = screen.getByText(/^DIVA - Durchgängige Identitätsprüfung/);
    expect(title).not.toHaveClass('line-clamp-2');
    expect(title.parentElement?.querySelector('.truncate')).toBeNull();
  });

  it('markiert auf der Katalogstartseite „Alle Kontrollen“ als aktuelle Auswahl', () => {
    const { scopeTrigger } = setup('/katalog/gspp');

    fireEvent.click(scopeTrigger());
    expect(within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByRole('button', { name: /^Alle Kontrollen/ })).toHaveAttribute('aria-current', 'true');
  });

  it('wechselt die Praktik, schließt die Auswahl und meldet den Wechsel für den Überschriftenfokus', () => {
    const { router, scopeTrigger } = setup();

    fireEvent.click(scopeTrigger());
    fireEvent.click(screen.getByRole('link', { name: /^Governance und Compliance/ }));
    expect(router.state.location.pathname).toBe('/katalog/gspp/GC');
    expect(router.state.location.state).toEqual({ fromCatalogSwitcher: true });
    expect(screen.queryByRole('navigation', { name: 'Bereichsauswahl' })).not.toBeInTheDocument();
  });

  it('bleibt offen, wenn der Fokus beim Zeigerklick an einen Vorfahren fällt, und schließt bei Fokus außerhalb', () => {
    const { scopeTrigger } = setup();

    fireEvent.click(scopeTrigger());
    const row = screen.getByRole('link', { name: /^Governance und Compliance/ });
    fireEvent.blur(row, { relatedTarget: screen.getByRole('main') });
    expect(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).toBeInTheDocument();
    fireEvent.blur(row, { relatedTarget: screen.getByRole('button', { name: 'Außerhalb' }) });
    expect(screen.queryByRole('navigation', { name: 'Bereichsauswahl' })).not.toBeInTheDocument();
  });

  it('schließt mit Escape und gibt den Fokus an den Auslöser zurück', () => {
    const { catalogTrigger } = setup();

    fireEvent.click(catalogTrigger());
    const current = screen.getByRole('button', { name: /^Anwenderkatalog Grundschutz\+\+/ });
    expect(current).toHaveFocus();
    fireEvent.keyDown(current, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Katalogauswahl' })).not.toBeInTheDocument();
    expect(catalogTrigger()).toHaveFocus();
  });

  it('lädt einen Katalog nach, hält ihn bei Fehler geöffnet, wiederholt und bricht mit Escape ab', () => {
    const { router, requestCatalog, retryCatalog, catalogTrigger, update } = setup();

    fireEvent.click(catalogTrigger());
    const nav = within(screen.getByRole('navigation', { name: 'Katalogauswahl' }));
    fireEvent.click(nav.getByRole('link', { name: /^DIVA/ }));
    expect(requestCatalog).toHaveBeenCalledWith('diva');
    expect(nav.getByText('Katalog wird geladen… · Esc bricht ab')).toBeInTheDocument();

    update([['diva', loadState('diva', { error: 'Netzfehler' })]]);
    expect(nav.getByText(/^DIVA konnte nicht geladen werden: Netzfehler/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/katalog/gspp/STM');

    fireEvent.click(nav.getByRole('button', { name: 'Erneut versuchen' }));
    expect(retryCatalog).toHaveBeenCalledWith('diva');
    fireEvent.keyDown(globalThis.window, { key: 'Escape' });
    expect(nav.getByText('Wechsel abgebrochen. Grundschutz++ bleibt geöffnet.')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Katalogauswahl' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/katalog/gspp/STM');
  });

  it('zeigt die Quellbeschreibung bei Tastaturfokus als Text; Escape schließt erst den Tooltip, dann die Liste', () => {
    const { scopeTrigger } = setup();
    document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, 'keyboard');

    fireEvent.click(scopeTrigger());
    const row = within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByRole('button', { name: /^Strukturmodellierung/ });
    expect(row).toHaveAccessibleDescription(STM_DESCRIPTION.replace(/\s+/g, ' '));
    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(tooltip.querySelector('p')?.textContent).toBe(STM_DESCRIPTION);
    expect(tooltip.querySelector('b')).toBeNull();

    fireEvent.keyDown(row, { key: 'Escape' });
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).toBeInTheDocument();

    fireEvent.keyDown(row, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Bereichsauswahl' })).not.toBeInTheDocument();
    expect(scopeTrigger()).toHaveFocus();
  });

  it('hält den per Tastatur geöffneten Tooltip, wenn der Zeiger die fokussierte Zeile überfährt und verlässt', () => {
    vi.useFakeTimers();
    try {
      const row = openScopeByKeyboard().getByRole('button', { name: /^Strukturmodellierung/ });
      expect(row).toHaveFocus();

      fireEvent.pointerEnter(row, { pointerType: 'mouse' });
      fireEvent.pointerLeave(row, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByRole('tooltip', { hidden: true })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('zeigt wieder die Beschreibung der fokussierten Zeile, nachdem der Zeiger eine andere Zeile überfahren und verlassen hat', () => {
    vi.useFakeTimers();
    try {
      const list = openScopeByKeyboard('/katalog/gspp/STM', WITH_GC_DESCRIPTION);
      expect(list.getByRole('button', { name: /^Strukturmodellierung/ })).toHaveFocus();
      const gc = list.getByRole('link', { name: /^Governance und Compliance/ });

      fireEvent.pointerEnter(gc, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Governance-Beschreibung.');

      fireEvent.pointerLeave(gc, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Die Praktik Strukturmodellierung bildet die Grundlage.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('behält den Tooltip der Zeile unter dem Zeiger, wenn eine andere Zeile den Tastaturfokus verliert', () => {
    vi.useFakeTimers();
    try {
      const list = openScopeByKeyboard('/katalog/gspp/STM', WITH_GC_DESCRIPTION);
      fireEvent.pointerEnter(list.getByRole('link', { name: /^Governance und Compliance/ }), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));

      act(() => list.getByRole('link', { name: /^Alle Kontrollen/ }).focus());
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Governance-Beschreibung.');

      // Verliert eine andere fokussierte Praktik den Fokus, kehrt der Tooltip der überfahrenen Zeile zurück.
      act(() => list.getByRole('button', { name: /^Strukturmodellierung/ }).focus());
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Die Praktik Strukturmodellierung bildet die Grundlage.');
      act(() => list.getByRole('link', { name: /^Alle Kontrollen/ }).focus());
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Governance-Beschreibung.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('behält den Tooltip, wenn die überfahrene Zeile selbst den Tastaturfokus verliert, bis der Zeiger sie verlässt', () => {
    vi.useFakeTimers();
    try {
      const list = openScopeByKeyboard('/katalog/gspp/STM');
      const stm = list.getByRole('button', { name: /^Strukturmodellierung/ });
      fireEvent.pointerEnter(stm, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));

      act(() => list.getByRole('link', { name: /^Alle Kontrollen/ }).focus());
      expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Die Praktik Strukturmodellierung bildet die Grundlage.');

      fireEvent.pointerLeave(stm, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('schließt mit Escape die Liste, wenn die fokussierte Zeile keine Beschreibung hat und der Zeiger eine andere überfahren hat', () => {
    vi.useFakeTimers();
    try {
      const list = openScopeByKeyboard('/katalog/gspp/GC');
      const gc = list.getByRole('button', { name: /^Governance und Compliance/ });
      expect(gc).toHaveFocus();
      const stm = list.getByRole('link', { name: /^Strukturmodellierung/ });

      fireEvent.pointerEnter(stm, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      fireEvent.pointerLeave(stm, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();

      fireEvent.keyDown(gc, { key: 'Escape' });
      expect(screen.queryByRole('navigation', { name: 'Bereichsauswahl' })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fokussiert auf einer Themenroute die Praktik des Themas und kennzeichnet sie als Kontext, ohne sie als aktuelle Auswahl zu markieren', () => {
    const withTopic = {
      ...GSPP,
      practices: GSPP.practices.map((entry) => (entry.id === 'STM' ? { ...entry, topics: [{ id: 'STM.1', title: 'Thema', label: '1', controlCount: 1 }] } : entry)),
    } as Catalog;
    const { scopeTrigger } = setup('/katalog/gspp/STM.1', withTopic);
    fireEvent.click(scopeTrigger());
    const panel = within(screen.getByRole('navigation', { name: 'Bereichsauswahl' }));
    const stm = panel.getByRole('link', { name: /^Strukturmodellierung/ });
    expect(stm).toHaveFocus();
    expect(stm).not.toHaveAttribute('aria-current');
    expect(stm).toHaveAccessibleName(/Enthält das geöffnete Thema STM\.1/);

    // Der Kontext hängt nicht am Fokus: Nach einem Wechsel zur nächsten Zeile bleibt er sichtbar.
    fireEvent.keyDown(stm, { key: 'ArrowUp' });
    expect(stm).not.toHaveFocus();
    expect(stm).toHaveTextContent('Enthält das geöffnete Thema STM.1');
    expect(panel.getByRole('link', { name: /^Governance/ })).not.toHaveTextContent('Enthält');
  });

  it('blättert einen langen Tooltip mit Bild ab/auf, ohne Fokus und Tooltip der Zeile zu verlieren', () => {
    mockTooltipHeights(570, 316);
    const panel = openScopeByKeyboard();
    const row = panel.getByRole('button', { name: /^Strukturmodellierung/ });
    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(tooltip).toHaveTextContent('Bild ↓ / Bild ↑ blättert die Beschreibung.');

    expect(fireEvent.keyDown(row, { key: 'PageDown' })).toBe(false);
    expect(tooltip.scrollTop).toBe(292);
    expect(row).toHaveFocus();
    expect(screen.getByRole('tooltip', { hidden: true })).toBe(tooltip);

    expect(fireEvent.keyDown(row, { key: 'PageUp' })).toBe(false);
    expect(tooltip.scrollTop).toBe(0);
  });

  it('beginnt die Beschreibung der nächsten Zeile oben, wenn der Zeiger nach dem Blättern auf sie wechselt', () => {
    vi.useFakeTimers();
    try {
      mockTooltipHeights(570, 316);
      const list = openScopeByKeyboard('/katalog/gspp/STM', WITH_GC_DESCRIPTION);
      fireEvent.keyDown(list.getByRole('button', { name: /^Strukturmodellierung/ }), { key: 'PageDown' });
      expect(screen.getByRole('tooltip', { hidden: true }).scrollTop).toBe(292);

      fireEvent.pointerEnter(list.getByRole('link', { name: /^Governance und Compliance/ }), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      const tooltip = screen.getByRole('tooltip', { hidden: true });
      expect(tooltip).toHaveTextContent('Governance-Beschreibung.');
      expect(tooltip.scrollTop).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('überlässt Bild ab der Liste, wenn der Tooltip ganz sichtbar ist', () => {
    const panel = openScopeByKeyboard();
    const row = panel.getByRole('button', { name: /^Strukturmodellierung/ });
    expect(screen.getByRole('tooltip', { hidden: true })).not.toHaveTextContent('Bild ↓');

    expect(fireEvent.keyDown(row, { key: 'PageDown' })).toBe(true);
  });

  it('hält die Pfadauslöser außerhalb der Desktop-Ansicht, auch auf Touch-Tablets, mindestens 44 px hoch', () => {
    const { catalogTrigger, scopeTrigger } = setup();
    for (const trigger of [catalogTrigger(), scopeTrigger()]) {
      expect(trigger).toHaveClass('min-h-11', 'desktop:min-h-9');
      expect(trigger.className).not.toMatch(/(^|\s)md:min-h-/);
    }
  });

  it('überlässt das erste Escape einem offenen Tooltip außerhalb der Auswahl', () => {
    const { scopeTrigger } = setup('/katalog/gspp/GC');
    fireEvent.click(scopeTrigger());
    const foreign = document.createElement('div');
    foreign.setAttribute('role', 'tooltip');
    screen.getByRole('main').append(foreign);
    fireEvent.keyDown(screen.getByRole('button', { name: /^Governance und Compliance/ }), { key: 'Escape' });
    expect(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).toBeInTheDocument();
    foreign.remove();
  });

  it('öffnet einen per Escape geschlossenen Tooltip der fokussierten Zeile nicht wieder, wenn der Zeiger sie verlässt', () => {
    vi.useFakeTimers();
    try {
      const list = openScopeByKeyboard('/katalog/gspp/STM', WITH_GC_DESCRIPTION);
      const row = list.getByRole('button', { name: /^Strukturmodellierung/ });
      fireEvent.pointerEnter(row, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      fireEvent.keyDown(row, { key: 'Escape' });
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();

      fireEvent.pointerLeave(row, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
      expect(row).toHaveFocus();

      // Das Überfahren einer anderen Zeile hebt das Escape der fokussierten Zeile nicht auf.
      const gc = list.getByRole('link', { name: /^Governance und Compliance/ });
      fireEvent.pointerEnter(gc, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      fireEvent.pointerLeave(gc, { pointerType: 'mouse', relatedTarget: screen.getByRole('main') });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hält den Tooltip offen, wenn ein Klick in seinen Text den Fokus der Zeile auf einen Vorfahren verschiebt', () => {
    vi.useFakeTimers();
    try {
      const row = openScopeByKeyboard().getByRole('button', { name: /^Strukturmodellierung/ });
      const tooltip = screen.getByRole('tooltip', { hidden: true });

      fireEvent.pointerDown(tooltip);
      fireEvent.blur(row, { relatedTarget: screen.getByRole('main') });
      expect(screen.getByRole('tooltip', { hidden: true })).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1));
      act(() => row.focus());
      fireEvent.blur(row, { relatedTarget: screen.getByRole('button', { name: 'Außerhalb' }) });
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('zeigt keinen Tooltip für Zeilen ohne Beschreibung, für „Alle Kontrollen“ und nach Zeigerfokus', () => {
    const { scopeTrigger } = setup();
    document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, 'pointer');

    fireEvent.click(scopeTrigger());
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    const gc = screen.getByRole('link', { name: /^Governance und Compliance/ });
    const all = screen.getByRole('link', { name: /^Alle Kontrollen/ });
    expect(gc).not.toHaveAttribute('aria-describedby');
    expect(all).not.toHaveAttribute('aria-describedby');

    document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, 'keyboard');
    fireEvent.keyDown(within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByRole('button', { name: /^Strukturmodellierung/ }), { key: 'ArrowUp' });
    expect(gc).toHaveFocus();
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
  });

  it('öffnet den Tooltip beim Überfahren nach kurzer Verzögerung und hält ihn über dem Tooltip offen', () => {
    vi.useFakeTimers();
    try {
      const { scopeTrigger } = setup();
      document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, 'pointer');
      fireEvent.click(scopeTrigger());
      const row = within(screen.getByRole('navigation', { name: 'Bereichsauswahl' })).getByRole('button', { name: /^Strukturmodellierung/ });

      fireEvent.pointerEnter(row, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(250));
      const tooltip = screen.getByRole('tooltip', { hidden: true });

      fireEvent.pointerLeave(row, { pointerType: 'mouse', relatedTarget: tooltip });
      fireEvent.pointerEnter(tooltip, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByRole('tooltip', { hidden: true })).toBeInTheDocument();

      fireEvent.pointerLeave(tooltip, { pointerType: 'mouse', relatedTarget: screen.getByRole('heading', { level: 1 }) });
      expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
