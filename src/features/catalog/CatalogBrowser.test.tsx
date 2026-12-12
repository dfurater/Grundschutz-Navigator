import { fireEvent, render, screen } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, Control } from '@/domain/models';
import type { CatalogKey } from '@/domain/sourceRegistry';
import { useCatalog } from '@/hooks/useCatalog';
import {
  emptyFilters,
  useFilteredControls,
  type SortConfig,
} from '@/hooks/useFilteredControls';
import { useFilterParams } from '@/hooks/useFilterParams';
import { DESKTOP_QUERY, OWN_SCROLL_AREA_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { AppShell } from '@/app/AppShell';
import { catalogCollectionDefaults } from '@/test/catalogState';
import {
  DESKTOP_MOUSE,
  IPAD_PRO_LANDSCAPE,
  IPAD_PRO_PORTRAIT,
  PHONE_PORTRAIT,
  TABLET_PROFILES,
  matchesDeviceQuery,
  type DeviceProfile,
} from '@/test/deviceProfile';
import { renderAppShell } from '@/test/renderAppShell';
import { CatalogBrowser } from './CatalogBrowser';
import {
  CATALOG_ROUTE_PATTERN,
  CONTROL_ROUTE_PATTERN,
  GROUP_ROUTE_PATTERN,
} from '@/app/routes';
import { expectSingleDocumentTitle } from '@/test/documentTitle';

vi.mock('@/hooks/useCatalog', () => ({
  useCatalog: vi.fn(),
}));

vi.mock('@/hooks/useFilteredControls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useFilteredControls')>();
  return {
    ...actual,
    useFilteredControls: vi.fn(),
  };
});

vi.mock('@/hooks/useFilterParams', () => ({
  useFilterParams: vi.fn(),
}));

vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: vi.fn(),
}));

vi.mock('@/features/export/csvExport', () => ({
  downloadCSV: vi.fn(),
}));

vi.mock('./FilterPanel', () => ({
  FilterPanel: () => <button type="button">Filteraktion</button>,
}));

vi.mock('./ControlTable', () => ({
  ControlTable: ({
    checkedIds,
    selectedControlId,
    controls,
    onSelectControl,
  }: {
    checkedIds: Set<string>;
    selectedControlId?: string;
    controls: Control[];
    onSelectControl: (control: Control) => void;
  }) => (
    <div data-testid="desktop-control-list">
      {`${checkedIds.size} Desktop-Auswahl; Detail ${selectedControlId ?? 'geschlossen'}`}
      {controls.map((control) => (
        <button key={control.id} type="button" onClick={() => onSelectControl(control)}>{control.title}</button>
      ))}
    </div>
  ),
}));

vi.mock('./ControlMobileReferenceRow', () => ({
  ControlMobileReferenceRow: ({
    control,
    onSelect,
    selectMode,
    checked,
    onCheckedChange,
  }: {
    control: Control;
    onSelect: (control: Control) => void;
    selectMode?: boolean;
    checked?: boolean;
    onCheckedChange?: (control: Control, checked: boolean) => void;
  }) => (
    <div>
      {selectMode && onCheckedChange && (
        <input
          type="checkbox"
          aria-label={`${control.id} auswählen`}
          checked={checked}
          onChange={(event) => onCheckedChange(control, event.target.checked)}
        />
      )}
      <button
        type="button"
        data-testid="mobile-control-row"
        data-control-row={control.id}
        onClick={() => onSelect(control)}
      >
        {control.title}
      </button>
    </div>
  ),
}));

vi.mock('./ControlDetail', () => ({
  ControlDetail: ({
    control,
    onClose,
    onNavigateToControl,
  }: {
    control: Control;
    onClose: () => void;
    onNavigateToControl?: (control: Control) => void;
  }) => (
    <div>
      <h2 data-control-detail-title tabIndex={-1}>{control.title}</h2>
      <p>{`Detail ${control.id}`}</p>
      <button type="button" onClick={onClose}>Detail schließen</button>
      <button type="button" onClick={() => onNavigateToControl?.(relatedControl)}>
        Verwandte Kontrolle öffnen
      </button>
    </div>
  ),
}));

const mockedUseCatalog = vi.mocked(useCatalog);
const mockedUseFilteredControls = vi.mocked(useFilteredControls);
const mockedUseFilterParams = vi.mocked(useFilterParams);
const mockedUseMediaQuery = vi.mocked(useMediaQuery);

const control = {
  id: 'TOP.1.1',
  altIdentifier: 'shared-alt-identifier',
  title: 'Testkontrolle',
  groupId: 'TOP.1',
  practiceId: 'TOP',
  links: [],
} as unknown as Control;

const relatedControl = {
  ...control,
  id: 'TOP.1.2',
  altIdentifier: 'related-alt-identifier',
  title: 'Verwandte Kontrolle',
  groupId: 'TOP.2',
} as Control;

const defaultSort: SortConfig = [{ field: 'id', direction: 'asc' }];

function makeCatalog(catalogKey: CatalogKey, primaryControl: Control = control): Catalog {
  return {
    catalogKey,
    uuid: `${catalogKey}-catalog`,
    metadata: {
      title: catalogKey === 'wlan' ? 'WLAN-Katalog' : 'Grundschutz++-Katalog',
    },
    controls: [primaryControl],
    controlsById: new Map([
      [primaryControl.id, primaryControl],
      [relatedControl.id, relatedControl],
    ]),
    controlsByAltIdentifier: new Map([
      [primaryControl.altIdentifier!, primaryControl],
      [relatedControl.altIdentifier!, relatedControl],
    ]),
    practices: [
      {
        id: primaryControl.practiceId,
        title: 'Testpraktik',
        label: primaryControl.practiceId,
        topics: [
          {
            id: primaryControl.groupId,
            title: 'Testthema',
            label: '1',
            practiceId: 'TOP',
            controlCount: 1,
            controlIds: [primaryControl.id],
          },
        ],
        controlCount: 1,
      },
    ],
    totalControls: 1,
  } as Catalog;
}

function mockCatalog(catalog: Catalog) {
  mockedUseCatalog.mockReturnValue({
    ...catalogCollectionDefaults(),
    catalog,
    loading: false,
    error: null,
    vocabularyRegistry: null,
  } as unknown as ReturnType<typeof useCatalog>);
}

function mockFilterParams(searchString = '') {
  mockedUseFilterParams.mockReturnValue({
    filters: emptyFilters,
    setFilters: vi.fn(),
    sort: defaultSort,
    setSort: vi.fn(),
    searchString,
  });
}

function LocationProbe({
  onCatalogSwitch,
  secondaryLink,
  withHistoryBack = false,
}: {
  onCatalogSwitch?: () => void;
  secondaryLink?: { label: string; to: string };
  withHistoryBack?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      {onCatalogSwitch && (
        <button
          type="button"
          onClick={() => {
            onCatalogSwitch();
            navigate('/katalog/wlan/kontrolle/shared-alt-identifier');
          }}
        >
          Katalog wechseln
        </button>
      )}
      {secondaryLink && (
        <button
          type="button"
          onClick={() => navigate(secondaryLink.to)}
        >
          {secondaryLink.label}
        </button>
      )}
      {withHistoryBack && (
        <button type="button" onClick={() => navigate(-1)}>
          Browser zurück
        </button>
      )}
    </>
  );
}

function CatalogBrowserTestApp({
  initialEntry = '/katalog/gspp',
  onCatalogSwitch,
  secondaryLink,
  withHistoryBack,
}: {
  initialEntry?: string;
  onCatalogSwitch?: () => void;
  secondaryLink?: { label: string; to: string };
  withHistoryBack?: boolean;
}) {
  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path={CONTROL_ROUTE_PATTERN} element={<CatalogBrowser />} />
        <Route path={GROUP_ROUTE_PATTERN} element={<CatalogBrowser />} />
        <Route path={CATALOG_ROUTE_PATTERN} element={<CatalogBrowser />} />
        <Route path="*" element={<div>404 — Seite nicht gefunden</div>} />
      </Routes>
      <LocationProbe onCatalogSwitch={onCatalogSwitch} secondaryLink={secondaryLink} withHistoryBack={withHistoryBack} />
    </MemoryRouter>
  );
}

function renderCatalogBrowser(
  initialEntry = '/katalog/gspp',
  onCatalogSwitch?: () => void,
) {
  return render(
    <CatalogBrowserTestApp
      initialEntry={initialEntry}
      onCatalogSwitch={onCatalogSwitch}
    />,
  );
}

/** Tablet (ab `md`, außerhalb des Desktops): eigene Scrollbereiche, Detail inline neben der Liste. */
function useTabletWidth() {
  mockedUseMediaQuery.mockImplementation((query) => query === OWN_SCROLL_AREA_QUERY);
}

/** Breakpoint-Abos eines Geräts aus Breite und Eingabemöglichkeit (GSPP-523). */
function mockDevice(device: DeviceProfile) {
  mockedUseMediaQuery.mockImplementation((query) => matchesDeviceQuery(query, device));
}

/** Dokument-Scrollen der Liste (unterhalb `md`), wie es der Browser meldet. */
function scrollListTo(y: number) {
  Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: y });
  fireEvent.scroll(globalThis.window);
}

// Im mobilen Auswahlmodus steht die Zahl genau einmal sichtbar, im
// Export-Button der Auswahlleiste; der Zähler-Chip entfällt (GSPP-471).
function expectMobileSelectionCount(count: number) {
  expect(
    screen.getByRole('button', { name: `Auswahl als CSV exportieren, ${count} ausgewählt` }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Auswahl aufheben' })).not.toBeInTheDocument();
}

describe('CatalogBrowser mobile focus restoration', () => {
  afterEach(() => {
    vi.mocked(globalThis.scrollTo).mockRestore();
  });

  beforeEach(() => {
    vi.spyOn(globalThis, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0 });
    mockCatalog(makeCatalog('gspp'));
    mockedUseMediaQuery.mockReturnValue(false);
    mockFilterParams();
    mockedUseFilteredControls.mockImplementation((controls) => ({
      filtered: controls,
      totalCount: controls.length,
      facetCounts: {} as ReturnType<typeof useFilteredControls>['facetCounts'],
      filteredFacetCounts: {} as ReturnType<typeof useFilteredControls>['filteredFacetCounts'],
      hasActiveFilters: false,
    }));
  });

  it.each([390, 900, 1280].flatMap((width) => [
    { width, entry: '/katalog/gspp', title: 'Alle Kontrollen', count: 2 },
    { width, entry: '/katalog/gspp/TOP', title: 'Testpraktik', count: 2 },
    { width, entry: '/katalog/gspp/TOP.1', title: 'Testthema', count: 1 },
  ]))('pins list, heading and count at $width px from $entry', ({ width, entry, title, count }) => {
    const catalog = makeCatalog('gspp');
    catalog.controls.push(relatedControl);
    catalog.practices[0].topics.push({
      id: 'TOP.2', title: 'Zweites Thema', label: '2', practiceId: 'TOP',
      controlCount: 1, controlIds: [relatedControl.id],
    });
    mockCatalog(catalog);
    mockedUseMediaQuery.mockImplementation((query) => width >= (query === DESKTOP_QUERY ? 1024 : 768));
    renderCatalogBrowser(entry);
    const scopedControls = mockedUseFilteredControls.mock.lastCall![0];
    expect(scopedControls).toHaveLength(count);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    const expectPinnedList = () => {
      expect(mockedUseFilteredControls.mock.lastCall![0]).toEqual(scopedControls);
      expect(screen.getByRole('heading', { level: 1, name: title, hidden: true })).toBeInTheDocument();
      expect(screen.getAllByText(`${count} Kontrollen`).length).toBeGreaterThan(0);
    };
    expectPinnedList();
    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));
    expectPinnedList();
    expect(screen.getByText(`Detail ${relatedControl.id}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));
    expect(screen.getByTestId('location')).toHaveTextContent(entry);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
  });

  it.each(['body', 'detail'] as const)('dismisses navigation before the detail page, then preserves detail Escape scope (%s)', (detailCloseOrigin) => {
    renderAppShell(['/katalog/gspp/TOP.1'], { shell: () => <><AppShell /><LocationProbe /></> });
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    const detailPath = '/katalog/gspp/kontrolle/shared-alt-identifier';
    const menuButton = screen.getByRole('button', { name: 'Menü öffnen' });
    fireEvent.click(menuButton);
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'open');

    // body war bisher zugleich der globale Escape-Einstieg für die Detailseite.
    const wasNotPrevented = fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' });

    expect(screen.getByTestId('location')).toHaveTextContent(detailPath);
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
    expect(wasNotPrevented).toBe(false);
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
    expect(menuButton).toHaveFocus();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');

    // Header-Escape bleibt außerhalb des bestehenden Detail-Escape-Bereichs.
    expect(fireEvent.keyDown(menuButton, { key: 'Escape' })).toBe(true);
    expect(screen.getByTestId('location')).toHaveTextContent(detailPath);
    const detailTitle = screen.getByRole('heading', { level: 2, name: control.title });
    fireEvent.keyDown(detailCloseOrigin === 'body' ? document.querySelector('body')! : detailTitle, { key: 'Escape' });

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/gspp\/TOP\.1$/);
    expect(screen.queryByText(`Detail ${control.id}`)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('focuses the new topic heading after selecting it in navigation from a detail page', () => {
    const catalog = makeCatalog('gspp');
    catalog.practices[0].topics.push({
      id: 'TOP.2',
      title: 'Zweites Thema',
      label: '2',
      practiceId: 'TOP',
      controlCount: 0,
      controlIds: [],
    });
    mockCatalog(catalog);
    renderAppShell(['/katalog/gspp/TOP.1'], { shell: () => <><AppShell /><LocationProbe /></> });
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    const menuButton = screen.getByRole('button', { name: 'Menü öffnen' });
    fireEvent.click(menuButton);

    fireEvent.click(screen.getByRole('treeitem', { name: /TOP\.2\s*Zweites Thema/ }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/gspp\/TOP\.2$/);
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
    expect(screen.queryByText(`Detail ${control.id}`)).not.toBeInTheDocument();
    expect(menuButton).not.toHaveFocus();
    expect(screen.getByRole('heading', { level: 1, name: 'Zweites Thema' })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it.each(['Filter anzeigen', 'CSV exportieren'])('dismisses an existing %s sheet when the mobile navigation opens', (label) => {
    renderAppShell(['/katalog/gspp/TOP.1']);
    const root = document.documentElement;
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(root.style.overflow).toBe('hidden');

    // Auch ein Klick ohne Button-Fokus muss den abgebauten Sheet-Fokus ablösen.
    const menuButton = screen.getByRole('button', { name: 'Menü öffnen' });
    expect(menuButton).not.toHaveFocus();
    fireEvent.click(menuButton);

    expect(menuButton).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Filter anzeigen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'CSV exportieren' })).not.toBeInTheDocument();
    fireEvent.keyDown(menuButton, { key: 'Escape' });
    expect(menuButton).toHaveFocus();
    // Die offene Schublade sperrt selbst; erst nach ihrem Schließen zeigt die
    // freie Seite, dass auch das abgebaute Sheet seine Sperre gelöst hat.
    expect(root.style.overflow).toBe('');
    expect(screen.queryByText('Exportieren als CSV')).not.toBeInTheDocument();
    // Solange die Schublade hinausgleitet, trägt `main` noch einen `translate`-Wert
    // und die Trigger bleiben zurückgetreten (GSPP-494).
    expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    const slideEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(slideEnd, 'propertyName', { value: 'translate' });
    fireEvent(document.querySelector('aside')!, slideEnd);
    expect(screen.getAllByRole('button', { name: 'Filteraktion' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
  });

  it('mounts only the mobile control list while the media query is false', () => {
    renderCatalogBrowser();

    expect(screen.getAllByTestId('mobile-control-row')).toHaveLength(1);
    expect(screen.queryByTestId('desktop-control-list')).not.toBeInTheDocument();
  });

  it('mounts only the desktop control list on the initial desktop render', () => {
    mockedUseMediaQuery.mockReturnValue(true);

    renderCatalogBrowser();

    expect(screen.getByTestId('desktop-control-list')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-control-row')).not.toBeInTheDocument();
  });

  it('preserves scope and checked controls across mobile-desktop switches', () => {
    let isDesktop = false;
    mockedUseMediaQuery.mockImplementation(() => isDesktop);
    const view = renderCatalogBrowser('/katalog/gspp/TOP.1');

    fireEvent.click(screen.getByRole('button', { name: 'Kontrollen auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${control.id} auswählen` }));
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.1');
    expectMobileSelectionCount(1);

    isDesktop = true;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);

    expect(screen.getByTestId('desktop-control-list')).toHaveTextContent('1 Desktop-Auswahl');
    expect(screen.queryByTestId('mobile-control-row')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.1');

    isDesktop = false;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);

    expect(screen.getAllByTestId('mobile-control-row')).toHaveLength(1);
    expect(screen.queryByTestId('desktop-control-list')).not.toBeInTheDocument();
    expectMobileSelectionCount(1);
  });

  it('preserves the selected-control route across mobile-desktop switches', () => {
    let isDesktop = false;
    mockedUseMediaQuery.mockImplementation(() => isDesktop);
    const view = renderCatalogBrowser('/katalog/gspp/TOP.1');

    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/shared-alt-identifier',
    );
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();

    isDesktop = true;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);

    expect(screen.getByTestId('desktop-control-list')).toHaveTextContent(`Detail ${control.id}`);
    expect(screen.queryByTestId('mobile-control-row')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/shared-alt-identifier',
    );

    isDesktop = false;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);

    expect(screen.getAllByTestId('mobile-control-row')).toHaveLength(1);
    expect(screen.queryByTestId('desktop-control-list')).not.toBeInTheDocument();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
  });

  it('returns focus to the filter trigger after Escape closes the sheet', () => {
    renderCatalogBrowser();
    const trigger = screen.getByRole('button', { name: 'Filter anzeigen' });

    trigger.focus();
    fireEvent.click(trigger);

    expect(document.activeElement).toHaveTextContent('Filteraktion');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });

    expect(trigger).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp');
  });

  it('returns focus to the export trigger after Escape closes the sheet', () => {
    renderCatalogBrowser();
    const trigger = screen.getByRole('button', { name: 'CSV exportieren' });

    trigger.focus();
    fireEvent.click(trigger);

    expect(document.activeElement).toHaveTextContent('Aktuelle Ansicht (1)');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });

    expect(trigger).toHaveFocus();
  });

  it('shows list and inline detail side by side on tablet without overlay or scroll lock', () => {
    useTabletWidth();
    renderCatalogBrowser();
    const trigger = screen.getByRole('button', { name: control.title });

    trigger.focus();
    fireEvent.click(trigger);

    // Inline-Panel neben der Liste: kein Dialog, keine Scroll-Sperre, die
    // auslösende Zeile bleibt sichtbar.
    const panel = screen.getByTestId('tablet-detail-panel');
    expect(panel).toBeInTheDocument();
    // Die Detailspalte hält die Desktop-Lesebreite.
    expect(panel).toHaveStyle({ width: '420px' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: control.title })).toBeVisible();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe('');
    // Der Fokus wandert beim Öffnen auf die Detailüberschrift.
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();
    expect(globalThis.scrollTo).not.toHaveBeenCalled();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp');
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it.each(TABLET_PROFILES)('shows list and inline detail side by side on $label ($width px)', (device) => {
    mockDevice(device);
    renderCatalogBrowser();

    // Tablet: Liste ohne Desktop-Tabelle, Detail inline daneben.
    expect(screen.queryByTestId('desktop-control-list')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: control.title })).toBeVisible();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
  });

  it('keeps the detail as a page on a phone', () => {
    mockDevice(PHONE_PORTRAIT);
    renderCatalogBrowser();

    expect(screen.queryByTestId('desktop-control-list')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
  });

  it('keeps the table and the desktop detail column on a desktop with mouse', () => {
    mockDevice(DESKTOP_MOUSE);
    renderCatalogBrowser();

    expect(screen.getByTestId('desktop-control-list')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
  });

  it('keeps selection and list scope when a rotation switches the width without reload', () => {
    let device: DeviceProfile = IPAD_PRO_PORTRAIT;
    mockedUseMediaQuery.mockImplementation((query) => matchesDeviceQuery(query, device));
    const view = renderCatalogBrowser();
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();
    const location = screen.getByTestId('location').textContent;

    device = IPAD_PRO_LANDSCAPE;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp" />);

    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(location ?? '');
  });

  it('falls back to the scope heading on tablet when the opening row is gone', () => {
    useTabletWidth();
    mockedUseFilteredControls.mockImplementation(() => ({
      filtered: [],
      totalCount: 1,
      facetCounts: {} as ReturnType<typeof useFilteredControls>['facetCounts'],
      filteredFacetCounts: {} as ReturnType<typeof useFilteredControls>['filteredFacetCounts'],
      hasActiveFilters: true,
    }));
    // Direktaufruf ohne Listenzeile: Das Panel steht, der Fokus liegt auf
    // der Detailüberschrift.
    renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');
    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Testthema' })).toHaveFocus();
  });

  it('returns focus to the row after entering the tablet band with an open page', () => {
    let tablet = false;
    mockedUseMediaQuery.mockImplementation((query) => tablet && query === OWN_SCROLL_AREA_QUERY);
    const view = renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');

    // Mobil: Detail als Seite mit Fokus auf der Überschrift.
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();

    // Breitenwechsel ins Tablet-Band bei geöffnetem Detail.
    tablet = true;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/kontrolle/shared-alt-identifier" />);
    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('returns to the opening row when a mobile list opening closes in the tablet band', () => {
    let tablet = false;
    mockedUseMediaQuery.mockImplementation((query) => tablet && query === OWN_SCROLL_AREA_QUERY);
    const view = renderCatalogBrowser('/katalog/gspp/TOP.1');

    // Mobil aus der Liste öffnen, dann ins Tablet-Band wechseln.
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/shared-alt-identifier',
    );
    tablet = true;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);
    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    // Der Bereich der mobilen Liste zählt weiter: zurück zur Zeile, nicht zur
    // Bereichsüberschrift — obwohl die Route inzwischen das Thema nennt.
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it.each([false, true])('keeps the first opening row across related navigation and a width switch (starts on tablet: %s)', (startsOnTablet) => {
    const catalog = makeCatalog('gspp');
    catalog.controls.push(relatedControl);
    mockCatalog(catalog);
    let tablet = startsOnTablet;
    mockedUseMediaQuery.mockImplementation((query) => tablet && query === OWN_SCROLL_AREA_QUERY);
    const view = renderCatalogBrowser('/katalog/gspp');
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));

    tablet = !tablet;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp" />);
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/gspp$/);
  });

  it('does not replay a blocked tablet return after the filter sheet restores focus and selection rerenders', () => {
    useTabletWidth();
    render(<CatalogBrowserTestApp withHistoryBack />);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    const filter = screen.getByRole('button', { name: 'Filter anzeigen' });
    filter.focus();
    fireEvent.click(filter);
    fireEvent.click(screen.getByRole('button', { name: 'Browser zurück', hidden: true }));
    expect(document.activeElement).toHaveTextContent('Filteraktion');

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(filter).toHaveFocus();
    const selection = screen.getByRole('button', { name: 'Kontrollen auswählen' });
    selection.focus();
    fireEvent.click(selection);

    expect(selection).toHaveFocus();
  });

  it('returns to A when the already focused row B closes a linked tablet detail', () => {
    const catalog = makeCatalog('gspp');
    catalog.controls.push(relatedControl);
    mockCatalog(catalog);
    let tablet = false;
    mockedUseMediaQuery.mockImplementation((query) => tablet && query === OWN_SCROLL_AREA_QUERY);
    const view = renderCatalogBrowser();
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));
    tablet = true;
    view.rerender(<CatalogBrowserTestApp />);

    const linkedRow = screen.getByRole('button', { name: relatedControl.title });
    linkedRow.focus();
    fireEvent.click(linkedRow);

    expect(screen.queryByTestId('tablet-detail-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it.each([768, 1280])('does not reuse a different topic document position after opening at %i px', (wideWidth) => {
    const catalog = makeCatalog('gspp');
    catalog.controls.push(relatedControl);
    catalog.practices[0].topics.push({
      id: 'TOP.2', title: 'Zweites Thema', label: '2', practiceId: 'TOP',
      controlCount: 1, controlIds: [relatedControl.id],
    });
    mockCatalog(catalog);
    let width = 390;
    mockedUseMediaQuery.mockImplementation((query) => width >= (query === DESKTOP_QUERY ? 1024 : 768));
    const app = () => <CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" secondaryLink={{ label: 'Thema wechseln', to: '/katalog/gspp/TOP.2' }} />;
    const view = render(app());
    scrollListTo(420);
    width = wideWidth;
    view.rerender(app());
    fireEvent.click(screen.getByRole('button', { name: 'Thema wechseln' }));
    fireEvent.click(screen.getByRole('button', { name: relatedControl.title }));
    width = 390;
    view.rerender(app());
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: relatedControl.title })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('uses a checkbox for selection while the row still opens the detail in selection mode', () => {
    useTabletWidth();
    renderCatalogBrowser();
    fireEvent.click(screen.getByRole('button', { name: 'Kontrollen auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${control.id} auswählen` }));
    expectMobileSelectionCount(1);
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    expect(screen.getByTestId('tablet-detail-panel')).toBeInTheDocument();
    expectMobileSelectionCount(1);
  });

  it.each([false, true])('handles a late tablet list without reviving superseded focus (new focus: %s)', (superseded) => {
    useTabletWidth();
    const app = () => <CatalogBrowserTestApp withHistoryBack />;
    const view = render(app());
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    mockedUseCatalog.mockReturnValue({ ...mockedUseCatalog(), loading: true });
    view.rerender(app());
    const history = screen.getByRole('button', { name: 'Browser zurück' });
    fireEvent.click(history);
    if (superseded) {
      history.focus();
      history.blur();
    }

    mockCatalog(makeCatalog('gspp'));
    view.rerender(app());

    if (superseded) {
      expect(document.querySelector('body')).toHaveFocus();
    } else {
      expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
    }
  });

  it('keeps toolbar and filter context while the tablet detail is open and moves focus on related navigation', () => {
    useTabletWidth();
    renderCatalogBrowser('/katalog/gspp/TOP.1');

    fireEvent.click(screen.getByRole('button', { name: control.title }));

    // Filterkontext und Auswahl bleiben neben dem Inline-Detail bedienbar.
    expect(screen.getByRole('heading', { level: 1, name: 'Testthema' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Filter anzeigen' })).toBeVisible();
    expect(screen.getByTestId('tablet-detail-panel')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));

    expect(screen.getByText(`Detail ${relatedControl.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('tablet-detail-panel')).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: relatedControl.title })).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/related-alt-identifier',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    // Zurück geht es zur auslösenden Zeile, nicht zur Bereichsüberschrift.
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('opens the detail below md as a page in the document flow', () => {
    renderCatalogBrowser();
    const trigger = screen.getByRole('button', { name: control.title });

    trigger.focus();
    fireEvent.click(trigger);

    // Liste und Toolbar bleiben gemountet, sind aber weder sichtbar noch bedienbar.
    expect(screen.getByTestId('mobile-control-row')).not.toBeVisible();
    expect(screen.queryByRole('button', { name: control.title })).toBeNull();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
    // Keine Scroll-Sperre: Das Dokument scrollt.
    expect(document.documentElement.style.overflow).toBe('');
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })],
    ['Zurück-Button', () => fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }))],
    ['Browser-Zurück', () => fireEvent.click(screen.getByRole('button', { name: 'Browser zurück' }))],
  ])('restores list position and row focus after closing the page via %s', (_label, close) => {
    render(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" withHistoryBack />);
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);

    close();

    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.1');
    const row = screen.getByRole('button', { name: control.title });
    expect(row).toBeVisible();
    expect(row).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 420);
  });

  it('falls back to the scope heading when the closed control has no list row', () => {
    mockedUseFilteredControls.mockImplementation(() => ({
      filtered: [],
      totalCount: 1,
      facetCounts: {} as ReturnType<typeof useFilteredControls>['facetCounts'],
      filteredFacetCounts: {} as ReturnType<typeof useFilteredControls>['filteredFacetCounts'],
      hasActiveFilters: true,
    }));
    renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Testthema' })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('starts a linked control at the top and moves focus to its title', () => {
    renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');
    vi.mocked(globalThis.scrollTo).mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));

    expect(screen.getByText(`Detail ${relatedControl.id}`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: relatedControl.title })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('returns focus to the row that opened the page after switching to a linked control', () => {
    renderCatalogBrowser('/katalog/gspp/TOP.1');
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));
    expect(screen.getByRole('heading', { level: 2, name: relatedControl.title })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    // Die verknüpfte Kontrolle steht nicht in der Liste; zurück geht es zur
    // auslösenden Zeile, nicht zur Bereichsüberschrift.
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it.each([
    ['tablet', 768, false],
    ['desktop', 1024, false],
    ['tablet with relationship navigation', 768, true],
    ['desktop with relationship navigation', 1024, true],
  ])('preserves the opening row and list position across %s width', (_label, wideWidth, navigateWhileWide) => {
    let width = 390;
    mockedUseMediaQuery.mockImplementation((query) =>
      width >= (query === DESKTOP_QUERY ? 1024 : 768));
    const view = renderCatalogBrowser('/katalog/gspp/TOP.1');
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    if (!navigateWhileWide) {
      fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));
    }

    width = wideWidth;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);
    if (navigateWhileWide) {
      fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));
    }
    // Scroll-Ereignisse außerhalb der mobilen Liste ersetzen ihren Rückkehrpunkt nicht.
    scrollListTo(900);
    width = 390;
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 420);
  });

  it.each([768, 1024])('clears the opening row when the detail closes at %i px before a new mobile session', (wideWidth) => {
    const catalog = makeCatalog('gspp');
    catalog.controls.push(relatedControl);
    mockCatalog(catalog);
    let width = 390;
    mockedUseMediaQuery.mockImplementation((query) =>
      width >= (query === DESKTOP_QUERY ? 1024 : 768));
    const app = () => (
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp"
      />
    );
    const view = render(app());
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    width = wideWidth;
    view.rerender(app());
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));
    width = 390;
    view.rerender(app());
    scrollListTo(180);
    fireEvent.click(screen.getByRole('button', { name: relatedControl.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: relatedControl.title })).toHaveFocus();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 180);
  });

  it.each([
    ['Filter', 'Filter anzeigen', 'Filteraktion'],
    ['Export', 'CSV exportieren', 'Aktuelle Ansicht (1)'],
  ])('releases the scroll lock of an open %s sheet when a control page opens', (_label, triggerName, sheetContent) => {
    render(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Vorwärts', to: '/katalog/gspp/kontrolle/shared-alt-identifier' }}
      />,
    );
    // Der Filter-Mock steht auch außerhalb des Sheets; gezählt wird der Zuwachs.
    const countSheetContent = () => screen.queryAllByText(sheetContent).length;
    const closedCount = countSheetContent();
    fireEvent.click(screen.getByRole('button', { name: triggerName }));
    expect(countSheetContent()).toBe(closedCount + 1);
    expect(document.documentElement.style.overflow).toBe('hidden');

    // Browser-Vorwärts auf die Kontrollroute, während das Sheet offen ist.
    fireEvent.click(screen.getByRole('button', { name: 'Vorwärts' }));

    expect(screen.getByRole('heading', { level: 2, name: control.title })).toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: triggerName })).toBeVisible();
    expect(countSheetContent()).toBe(closedCount);
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('starts a different topic at the top instead of restoring the previous list position', () => {
    const catalog = makeCatalog('gspp');
    catalog.practices[0].topics.push({
      id: 'TOP.2',
      title: 'Zweites Thema',
      label: '2',
      practiceId: 'TOP',
      controlCount: 0,
      controlIds: [],
    });
    mockCatalog(catalog);
    render(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Thema wechseln', to: '/katalog/gspp/TOP.2' }}
      />,
    );
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    // Themenwechsel über den Navigations-Drawer bei geöffneter Detailseite.
    fireEvent.click(screen.getByRole('button', { name: 'Thema wechseln' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.2');
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(screen.getByRole('heading', { level: 1, name: 'Zweites Thema' })).toHaveFocus();
  });

  it('restores position and row focus when a page opened from the catalog root closes', () => {
    // Die Detailroute erhält den Ausgangsbereich Katalogwurzel.
    renderCatalogBrowser('/katalog/gspp');
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/gspp$/);
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 420);
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('returns to the control row after a direct call whose catalog loaded first', () => {
    // Die Ladeansicht ist keine Liste: Ihr Bereich darf nicht als Herkunft gelten.
    mockedUseCatalog.mockReturnValue({
      catalog: null,
      loading: true,
      error: null,
      vocabularyRegistry: null,
    } as unknown as ReturnType<typeof useCatalog>);
    const view = renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');
    expect(screen.getByText('Katalog wird geladen…')).toBeInTheDocument();

    mockCatalog(makeCatalog('gspp'));
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/kontrolle/shared-alt-identifier" />);
    expect(screen.getByRole('heading', { level: 2, name: control.title })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('bietet im Fehlerzustand einen erneuten Ladeversuch für den aktiven Katalog an', () => {
    const retryCatalog = vi.fn();
    mockedUseCatalog.mockReturnValue({
      ...catalogCollectionDefaults(),
      activeCatalogKey: 'wlan',
      catalog: null,
      loading: false,
      error: 'Netzwerkfehler',
      retryCatalog,
      vocabularyRegistry: null,
    } as unknown as ReturnType<typeof useCatalog>);

    renderCatalogBrowser('/katalog/wlan');

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(retryCatalog).toHaveBeenCalledWith('wlan');
    expect(retryCatalog).toHaveBeenCalledTimes(1);
  });

  it.each([
    { loading: true, error: null, message: 'Katalog wird geladen…' },
    { loading: false, error: 'Netzwerkfehler', message: 'Fehler beim Laden' },
  ])('does not record list scope or scroll while showing $message', ({ loading, error, message }) => {
    mockCatalog(makeCatalog('gspp'));
    mockedUseCatalog.mockReturnValue({ ...mockedUseCatalog(), loading, error });
    const app = () => (
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Katalog öffnen', to: '/katalog/wlan' }}
      />
    );
    const view = render(app());
    expect(screen.getByText(message)).toBeInTheDocument();
    scrollListTo(700);

    fireEvent.click(screen.getByRole('button', { name: 'Katalog öffnen' }));
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0 });
    mockCatalog(makeCatalog('wlan'));
    view.rerender(app());
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/wlan$/);
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(screen.getByRole('button', { name: control.title })).toHaveFocus();
  });

  it('starts another catalog at the top while the previous catalog is still loaded', () => {
    // Zwischenstand beim Katalogwechsel: Die Route nennt schon `wlan`, der
    // Kontext liefert noch den geladenen `gspp`-Katalog.
    render(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp"
        secondaryLink={{ label: 'Katalog öffnen', to: '/katalog/wlan' }}
      />,
    );
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));

    fireEvent.click(screen.getByRole('button', { name: 'Katalog öffnen' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/wlan');
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('does not record a list position while the catalog switch shows no list', () => {
    const app = () => (
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp"
        secondaryLink={{ label: 'Katalog öffnen', to: '/katalog/wlan' }}
      />
    );
    const view = render(app());
    fireEvent.click(screen.getByRole('button', { name: 'Katalog öffnen' }));
    // Zwischenstand: Route `wlan`, geladen noch `gspp` – statt der Liste steht
    // die Nicht-gefunden-Ansicht. Ein Scrollen hier ist keine Listenposition.
    expect(screen.queryByTestId('mobile-control-row')).toBeNull();
    scrollListTo(700);
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0 });

    mockCatalog(makeCatalog('wlan'));
    view.rerender(app());
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/katalog\/wlan$/);
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('focuses the heading of another catalog once its list has loaded', () => {
    const view = render(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Katalog öffnen', to: '/katalog/wlan' }}
      />,
    );
    scrollListTo(420);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    mockedUseCatalog.mockReturnValue({
      catalog: null,
      loading: true,
      error: null,
      vocabularyRegistry: null,
    } as unknown as ReturnType<typeof useCatalog>);

    fireEvent.click(screen.getByRole('button', { name: 'Katalog öffnen' }));

    expect(screen.getByText('Katalog wird geladen…')).toBeInTheDocument();
    expect(globalThis.scrollTo).toHaveBeenLastCalledWith(0, 0);

    mockCatalog(makeCatalog('wlan'));
    view.rerender(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Katalog öffnen', to: '/katalog/wlan' }}
      />,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('keeps the page open for Escape outside the detail or already handled elsewhere', () => {
    render(<CatalogBrowserTestApp initialEntry="/katalog/gspp/TOP.1" withHistoryBack />);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    const detailPath = screen.getByTestId('location').textContent;

    // Escape im mitlaufenden App-Kopf, hier vertreten durch ein Bedienelement außerhalb des Details.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Browser zurück' }), { key: 'Escape' });
    expect(screen.getByTestId('location')).toHaveTextContent(detailPath!);

    // Ein Baustein im Detail hat Escape schon behandelt (z. B. ein Menü).
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handled.preventDefault();
    screen.getByRole('heading', { level: 2, name: control.title }).dispatchEvent(handled);
    expect(screen.getByTestId('location')).toHaveTextContent(detailPath!);

    // Ohne Fokus im Detail kommt Escape vom body und schließt die Seite.
    fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' });
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.1');
  });

  it('switches an open page to the desktop split view without losing the control', () => {
    let width: 'mobile' | 'desktop' = 'mobile';
    mockedUseMediaQuery.mockImplementation(() => width === 'desktop');
    const view = renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');
    expect(screen.getByTestId('mobile-control-row')).not.toBeVisible();

    width = 'desktop';
    view.rerender(<CatalogBrowserTestApp initialEntry="/katalog/gspp/kontrolle/shared-alt-identifier" />);

    expect(screen.getByTestId('desktop-control-list')).toHaveTextContent(`Detail ${control.id}`);
    expect(screen.getAllByText(`Detail ${control.id}`)).toHaveLength(1);
  });

  it('opens list selections with catalogKey and altIdentifier', () => {
    renderCatalogBrowser('/katalog/gspp');

    fireEvent.click(screen.getByRole('button', { name: control.title }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/shared-alt-identifier',
    );
    expect(screen.getByText('Detail TOP.1.1')).toBeInTheDocument();
  });

  it('preserves the catalog and group context when opening and closing a control', () => {
    mockFilterParams('?stufe=hoch');
    renderCatalogBrowser('/katalog/gspp/TOP.1?stufe=hoch');

    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/shared-alt-identifier?stufe=hoch',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/TOP.1?stufe=hoch',
    );
  });

  it('builds relationship navigation from the resolved target control', () => {
    renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');

    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/katalog/gspp/kontrolle/related-alt-identifier',
    );
    expect(screen.getByText('Detail TOP.1.2')).toBeInTheDocument();
  });

  it('resolves the same alt-identifier inside a second catalog without collision', () => {
    const wlanControl = {
      ...control,
      id: 'TOP.9.9',
      title: 'WLAN-Kontrolle',
    } as Control;
    mockCatalog(makeCatalog('wlan', wlanControl));

    renderCatalogBrowser('/katalog/wlan/kontrolle/shared-alt-identifier');

    expect(screen.getByText('Detail TOP.9.9')).toBeInTheDocument();
    expect(screen.queryByText('Detail TOP.1.1')).not.toBeInTheDocument();
  });

  it.each([
    {
      catalogKey: 'gspp' as CatalogKey,
      catalogTitle: 'Grundschutz++-Katalog',
      expectedControl: control,
    },
    {
      catalogKey: 'wlan' as CatalogKey,
      catalogTitle: 'WLAN-Katalog',
      expectedControl: {
        ...control,
        id: 'WLAN.9.9',
        title: 'WLAN-Kontrolle',
      } as Control,
    },
  ])('uses the resolved $catalogKey control and catalog metadata for the document title', ({
    catalogKey,
    catalogTitle,
    expectedControl,
  }) => {
    mockCatalog(makeCatalog(catalogKey, expectedControl));

    renderCatalogBrowser(`/katalog/${catalogKey}/kontrolle/shared-alt-identifier`);

    expectSingleDocumentTitle(
      `${expectedControl.id}: ${expectedControl.title} | ${catalogTitle} | Grundschutz++ Navigator`,
    );
  });

  it('uses the shared browser title on the catalog root and the domain title on a group', () => {
    const rootView = renderCatalogBrowser('/katalog/gspp');

    expectSingleDocumentTitle('Grundschutz++ Anwenderkatalog online: suchen, filtern, exportieren | Grundschutz++ Navigator');
    expect(screen.queryByText('Praxisbeispiel: MUSS-Anforderungen als CSV')).not.toBeInTheDocument();

    // Unmount ist zwingend: zwei gleichzeitig gemountete Titel wuerden den
    // Vergleich still gegen den falschen Knoten laufen lassen.
    rootView.unmount();
    renderCatalogBrowser('/katalog/gspp/TOP.1');

    expect(screen.queryByText('Praxisbeispiel: MUSS-Anforderungen als CSV')).not.toBeInTheDocument();
    expectSingleDocumentTitle(
      'TOP.1: Testthema | Grundschutz++-Katalog | Grundschutz++ Navigator',
    );
  });

  it('uses the catalog metadata title on the WLAN catalog root', () => {
    mockCatalog(makeCatalog('wlan'));

    renderCatalogBrowser('/katalog/wlan');

    expect(document.head.querySelectorAll('title')).toHaveLength(1);
    expect(document.title).toBe('WLAN-Katalog | Grundschutz++ Navigator');
  });

  it.each([false, true])('shows only the practice or topic name as scope heading (desktop: %s)', (isDesktop) => {
    mockedUseMediaQuery.mockReturnValue(isDesktop);
    const practiceView = renderCatalogBrowser('/katalog/gspp/TOP');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Testpraktik$/);
    expectSingleDocumentTitle('TOP: Testpraktik | Grundschutz++-Katalog | Grundschutz++ Navigator');

    practiceView.unmount();
    renderCatalogBrowser('/katalog/gspp/TOP.1');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Testthema$/);
    expectSingleDocumentTitle('TOP.1: Testthema | Grundschutz++-Katalog | Grundschutz++ Navigator');
  });

  it('uses a fixed not-found title without putting an unknown URL fragment in it', () => {
    const unknownAltIdentifier = 'unbekannter-roher-url-wert';

    renderCatalogBrowser(`/katalog/gspp/kontrolle/${unknownAltIdentifier}`);

    expectSingleDocumentTitle('Katalogziel nicht gefunden | Grundschutz++ Navigator');
  });

  it.each([
    { loading: true, error: null, description: 'loading' },
    { loading: false, error: 'Netzwerkfehler', description: 'error' },
  ])('uses a neutral catalog title while $description', ({ loading, error }) => {
    mockedUseCatalog.mockReturnValue({
      catalog: null,
      loading,
      error,
      vocabularyRegistry: null,
    } as unknown as ReturnType<typeof useCatalog>);

    renderCatalogBrowser('/katalog/wlan');

    expectSingleDocumentTitle('Katalog | Grundschutz++ Navigator');
  });

  it.each([
    { loading: true, error: 'Netzwerkfehler', expected: 'Katalog wird geladen…', absent: 'Fehler beim Laden' },
    { loading: false, error: 'Netzwerkfehler', expected: 'Fehler beim Laden', absent: 'Katalog wird geladen…' },
  ])('shows $expected ahead of an unresolved route', ({ loading, error, expected, absent }) => {
    mockCatalog(makeCatalog('gspp'));
    mockedUseCatalog.mockReturnValue({ ...mockedUseCatalog(), loading, error });

    renderCatalogBrowser('/katalog/wlan');

    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(absent)).toBeNull();
    expect(screen.queryByRole('heading', { name: '404 — Katalogziel nicht gefunden' })).toBeNull();
    expect(screen.queryByTestId('mobile-control-row')).toBeNull();
    expectSingleDocumentTitle('Katalog | Grundschutz++ Navigator');
  });

  it('shows not found when no catalog exists without loading or error', () => {
    mockedUseCatalog.mockReturnValue({
      catalog: null,
      loading: false,
      error: null,
      vocabularyRegistry: null,
    } as unknown as ReturnType<typeof useCatalog>);

    renderCatalogBrowser('/katalog/gspp');

    expect(screen.getByRole('heading', { name: '404 — Katalogziel nicht gefunden' })).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-control-row')).toBeNull();
    expectSingleDocumentTitle('Katalogziel nicht gefunden | Grundschutz++ Navigator');
  });

  it('keeps a stable alt-identifier addressable after its control ID changes', () => {
    const movedControl = {
      ...control,
      id: 'TOP.9.9',
    } as Control;
    mockCatalog(makeCatalog('gspp', movedControl));

    renderCatalogBrowser('/katalog/gspp/kontrolle/shared-alt-identifier');

    expect(screen.getByText('Detail TOP.9.9')).toBeInTheDocument();
  });

  it('discards the previous browse scope when the loaded catalog changes', () => {
    const wlanControl = {
      ...control,
      id: 'WLAN.9.1',
      groupId: 'WLAN.9',
      practiceId: 'WLAN',
      title: 'WLAN-Kontrolle',
    } as Control;
    const switchCatalog = () => {
      mockCatalog(makeCatalog('wlan', wlanControl));
    };

    renderCatalogBrowser('/katalog/gspp/TOP.1', switchCatalog);
    fireEvent.click(screen.getByRole('button', { name: control.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Katalog wechseln' }));

    expect(screen.getByText('Detail WLAN.9.1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Detail schließen' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/wlan/WLAN.9');
  });

  it('preserves the selection when navigating from one topic to another in the same catalog', () => {    const catalog = makeCatalog('gspp');
    catalog.practices[0].topics.push({
      id: 'TOP.2',
      title: 'Zweites Thema',
      label: '2',
      practiceId: 'TOP',
      controlCount: 0,
      controlIds: [],
    });
    mockCatalog(catalog);

    render(
      <CatalogBrowserTestApp
        initialEntry="/katalog/gspp/TOP.1"
        secondaryLink={{ label: 'Thema wechseln', to: '/katalog/gspp/TOP.2' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Kontrollen auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${control.id} auswählen` }));
    expectMobileSelectionCount(1);

    fireEvent.click(screen.getByRole('button', { name: 'Thema wechseln' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/katalog/gspp/TOP.2');
    expectMobileSelectionCount(1);
  });

  it('preserves the selection when a cross-reference opens a control from another group', () => {
    // Im Tablet-Band steht die Toolbar neben dem Inline-Detail weiter im DOM.
    useTabletWidth();
    renderCatalogBrowser('/katalog/gspp');

    fireEvent.click(screen.getByRole('button', { name: control.title }));
    expect(screen.getByText(`Detail ${control.id}`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kontrollen auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${control.id} auswählen` }));
    expectMobileSelectionCount(1);

    fireEvent.click(screen.getByRole('button', { name: 'Verwandte Kontrolle öffnen' }));

    expect(screen.getByText(`Detail ${relatedControl.id}`)).toBeInTheDocument();
    expectMobileSelectionCount(1);
  });

  it('discards selected control IDs when the loaded catalog changes', () => {
    const wlanControl = {
      ...control,
      id: 'WLAN.9.1',
      groupId: 'WLAN.9',
      practiceId: 'WLAN',
      title: 'WLAN-Kontrolle',
    } as Control;
    const switchCatalog = () => {
      mockCatalog(makeCatalog('wlan', wlanControl));
    };

    renderCatalogBrowser('/katalog/gspp', switchCatalog);
    fireEvent.click(screen.getByRole('button', { name: 'Kontrollen auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${control.id} auswählen` }));
    expectMobileSelectionCount(1);

    fireEvent.click(screen.getByRole('button', { name: 'Katalog wechseln' }));

    // Die Detailseite verdeckt die Auswahlleiste für Hilfstechnik, daher `hidden`.
    expect(
      screen.getByRole('button', {
        name: 'Auswahl als CSV exportieren, 0 ausgewählt',
        hidden: true,
      }),
    ).toBeDisabled();
    expect(screen.queryByText('1 ausgewählt')).not.toBeInTheDocument();
  });

  it.each([
    ['/katalog/unknown-catalog', 'unbekannter Katalog'],
    ['/katalog/wlan/kontrolle/shared-alt-identifier', 'nicht geladener registrierter Katalog'],
    ['/katalog/gspp/kontrolle/unknown-alt', 'unbekannter Alt-Identifier'],
    ['/katalog/TOP.1.1', 'alte Control-ID-Route'],
    ['/katalog/shared-alt-identifier', 'kataloglose Alt-Identifier-Route'],
    ['/katalog/gspp/TOP.1.1', 'Control-ID im Group-Slot'],
  ])('shows not-found for %s (%s)', (initialEntry) => {
    renderCatalogBrowser(initialEntry);

    expect(
      screen.getByRole('heading', { name: '404 — Katalogziel nicht gefunden' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Detail TOP\./)).not.toBeInTheDocument();
  });

  it('does not register an unscoped catalog route or redirect it', () => {
    renderCatalogBrowser('/katalog');

    expect(screen.getByText('404 — Seite nicht gefunden')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/katalog');
  });
});
