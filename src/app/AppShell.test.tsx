import { act, fireEvent, screen, within } from '@testing-library/react';
import { useContext } from 'react';
import type { RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import type { NavigateFunction } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCatalog } from '@/hooks/useCatalog';
import { DESKTOP_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { MobileNavigationContext } from '@/state/MobileNavigationContext';
import { AppShell } from './AppShell';
import { STATIC_PAGE_ROUTES } from './staticPageRoutes';
import { PAGE_TITLES, PRODUCT_TITLE } from './pageTitles';
import { catalogCollectionDefaults } from '@/test/catalogState';
import { expectSingleDocumentTitle } from '@/test/documentTitle';
import { renderAppShell } from '@/test/renderAppShell';

vi.mock('@/hooks/useCatalog', () => ({
  useCatalog: vi.fn(),
}));

vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: vi.fn(),
}));

vi.mock('@/components/HeaderBar', () => ({
  HeaderBar: ({
    onMenuToggle,
    menuExpanded,
    menuControls,
    menuButtonRef,
    obscured,
  }: {
    onMenuToggle: () => void;
    obscured?: boolean;
    menuExpanded?: boolean;
    menuControls?: string;
    menuButtonRef?: RefObject<HTMLButtonElement | null>;
    onSearch: (term: string) => void;
  }) => (
    <>
      <button type="button" ref={menuButtonRef} aria-expanded={menuExpanded} aria-controls={menuControls} onClick={onMenuToggle}>
        Menu
      </button>
      <Link to="/suche" inert={obscured}>Lupe</Link>
    </>
  ),
}));

vi.mock('@/components/TreeNav', () => ({
  TreeNav: () => <nav aria-label="TreeNav">TreeNav</nav>,
}));

vi.mock('@/components/Footer', () => ({
  Footer: ({ className = '' }: { className?: string }) => (
    <footer className={className}>Footer</footer>
  ),
}));

// Zeigt den Kontextwert, den feste Elemente der Seite auswerten (GSPP-494).
vi.mock('@/features/home/HomePage', () => ({
  HomePage: () => {
    const fixedElementsHidden = useContext(MobileNavigationContext);
    return <div data-fixed-elements-hidden={String(fixedElementsHidden)}>Home</div>;
  },
}));

const catalogBrowserMock = vi.hoisted(() => ({ focusHeadingOnMount: false }));

vi.mock('@/features/catalog/CatalogBrowser', async () => {
  const { useLayoutEffect, useRef } = await import('react');
  // Setzt den Fokus wie `useDocumentDetailPage` in einem Layout-Effekt, der als
  // Kind-Effekt vor denen der Shell läuft.
  function DetailHeading() {
    const ref = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => { ref.current?.focus(); }, []);
    return <h2 ref={ref} tabIndex={-1}>Detailüberschrift</h2>;
  }
  return {
    CatalogBrowser: () => (
      <div data-testid="catalog-browser">
        Katalog
        {catalogBrowserMock.focusHeadingOnMount && <DetailHeading />}
      </div>
    ),
  };
});

vi.mock('@/features/search/SearchPage', () => ({
  SearchPage: () => <div>Suche</div>,
}));

vi.mock('@/features/vocabularies/VocabularyOverviewPage', () => ({
  VocabularyOverviewPage: () => <div>Vokabulare Seite</div>,
}));

vi.mock('@/features/vocabularies/VocabularyNamespacePage', () => ({
  VocabularyNamespacePage: () => <div>Vokabular-Detail</div>,
}));

vi.mock('@/features/pages/AboutPage', () => ({
  AboutPage: () => <div>About</div>,
}));

vi.mock('@/features/pages/DatenschutzPage', () => ({
  DatenschutzPage: () => <div>Datenschutz</div>,
}));

vi.mock('@/features/pages/ImpressumPage', () => ({
  ImpressumPage: () => <div>Impressum</div>,
}));

vi.mock('@/features/pages/LizenzenPage', () => ({
  LizenzenPage: () => <div>Lizenzen</div>,
}));


const mockedUseCatalog = vi.mocked(useCatalog);
const mockedUseMediaQuery = vi.mocked(useMediaQuery);

const CATALOG_DIRECTORY = [
  { catalogKey: 'gspp', title: 'Anwenderkatalog Grundschutz++', controlCount: 1001 },
  { catalogKey: 'lieferkette', title: 'Supply Chain Security' },
  { catalogKey: 'wlan', title: 'Stand der Technik WLAN' },
] as const;

const SCOPE_TRIGGER_NAME = /^Katalog .+ wechseln$/;
const scopeTrigger = () => screen.getByRole('button', { name: SCOPE_TRIGGER_NAME });
const catalogList = () => within(screen.getByRole('navigation', { name: 'Verfügbare Kataloge' }));

describe('AppShell', () => {
  beforeEach(() => {
    mockedUseCatalog.mockReset();
    mockedUseMediaQuery.mockReset();

    mockedUseCatalog.mockReturnValue({
      ...catalogCollectionDefaults(),
      catalogDirectory: CATALOG_DIRECTORY,
      catalogDocument: null,
      catalog: {
        catalogKey: 'gspp',
        uuid: 'catalog-1',
        metadata: {
          title: 'Grundschutz++',
          lastModified: '2026-03-27T00:00:00Z',
          version: '1.0',
          oscalVersion: '1.1.3',
          props: [],
          links: [],
          roles: [],
          parties: [],
          responsibleParties: [],
        },
        practices: [],
        controlsById: new Map(),
        controlsByAltIdentifier: new Map(),
        controls: [],
        backMatter: [],
        totalControls: 0,
      },
      provenance: null,
      vocabularyRegistry: null,
      vocabularyProvenance: null,
      verification: null,
      vocabularyVerification: null,
      loading: false,
      error: null,
    } as ReturnType<typeof useCatalog>);
    mockedUseMediaQuery.mockReturnValue(false);
  });

  it('makes only the closed mobile drawer inert and links it to the menu button', () => {
    const { container } = renderAppShell();
    const sidebar = container.querySelector('aside');
    const menuButton = screen.getByRole('button', { name: 'Menu' });

    expect(sidebar).toHaveAttribute('inert');
    expect(sidebar?.id).toBeTruthy();
    expect(menuButton).toHaveAttribute('aria-controls', sidebar?.id);
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menuButton);
    expect(sidebar).not.toHaveAttribute('inert');
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Menü schließen' }));
    expect(sidebar).toHaveAttribute('inert');
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves focus from main to the menu before a click makes main inert', () => {
    renderAppShell();
    const main = screen.getByRole('main');
    main.tabIndex = -1;
    main.focus();
    expect(main).toHaveFocus();
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    const focus = vi.spyOn(menuButton, 'focus');

    // fireEvent.click setzt wie Safari keinen Klickfokus auf den Button.
    fireEvent.click(menuButton);

    expect(main).toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('erzeugt die Baumleisten mobil erst beim ersten Öffnen der Schublade und behält sie danach', () => {
    const { container } = renderAppShell();
    const treeViewport = () => container.querySelector('aside [data-overlayscrollbars-viewport]');
    expect(treeViewport()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(treeViewport()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menü schließen' }));
    expect(treeViewport()).not.toBeNull();
  });

  it('makes the main content inert only while mobile navigation is open', () => {
    let persistent = false;
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY && persistent);
    const view = renderAppShell();
    const main = view.container.querySelector('main');
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    expect(main).not.toHaveAttribute('inert');

    fireEvent.click(menuButton);
    expect(main).toHaveAttribute('inert');
    persistent = true;
    view.rerenderApp();
    expect(main).not.toHaveAttribute('inert');
    persistent = false;
    view.rerenderApp();
    expect(main).toHaveAttribute('inert');
    fireEvent.keyDown(menuButton, { key: 'Escape' });
    expect(main).not.toHaveAttribute('inert');
  });

  it('nimmt die verdeckten Steuerungen des App-Kopfs nur bei offener mobiler Navigation aus der Bedienung', () => {
    let persistent = false;
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY && persistent);
    const view = renderAppShell();
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    const magnifier = screen.getByText('Lupe');
    expect(magnifier).not.toHaveAttribute('inert');

    fireEvent.click(menuButton);
    expect(magnifier).toHaveAttribute('inert');
    expect(menuButton).not.toHaveAttribute('inert');
    persistent = true;
    view.rerenderApp();
    expect(magnifier).not.toHaveAttribute('inert');
    persistent = false;
    view.rerenderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Menü schließen' }));
    expect(magnifier).not.toHaveAttribute('inert');
  });

  it.each(['close', 'backdrop'] as const)('returns focus when mobile navigation is dismissed through %s', (method) => {
    const { container } = renderAppShell();
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);
    const target = method === 'close'
      ? screen.getByRole('button', { name: 'Menü schließen' })
      : screen.getByTestId('mobile-nav-backdrop');
    if (method === 'backdrop') screen.getByRole('button', { name: 'Menü schließen' }).focus();
    else target.focus();
    const focus = vi.spyOn(menuButton, 'focus');
    fireEvent.click(target);

    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(container.querySelector('main')).not.toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it.each(['body', 'menu', 'drawer'] as const)('closes the mobile drawer for Escape from %s and returns focus without scrolling', (origin) => {
    const bubbleHandler = vi.fn();
    const { container } = renderAppShell(['/'], { shell: () => <div onKeyDown={bubbleHandler}><AppShell /></div> });
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);
    const target = origin === 'body'
      ? document.querySelector('body')!
      : origin === 'menu' ? menuButton : screen.getByRole('button', { name: 'Menü schließen' });
    target.focus();
    const focus = vi.spyOn(menuButton, 'focus');
    const wasNotPrevented = fireEvent.keyDown(target, { key: 'Escape' });

    expect(wasNotPrevented).toBe(false);
    expect(bubbleHandler).not.toHaveBeenCalled();
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('hides fixed page elements until the drawer has finished sliding out (GSPP-494)', () => {
    const { container } = renderAppShell();
    const hidden = () => screen.getByText('Home').getAttribute('data-fixed-elements-hidden');
    expect(hidden()).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(hidden()).toBe('true');

    // Das Schließen setzt den Zielzustand sofort, `main` gleitet aber noch zurück.
    fireEvent.click(screen.getByRole('button', { name: 'Menü schließen' }));
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
    expect(hidden()).toBe('true');

    const drawer = container.querySelector('aside')!;
    const slideEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(slideEnd, 'propertyName', { value: 'translate' });
    act(() => { drawer.dispatchEvent(slideEnd); });
    expect(hidden()).toBe('false');
  });

  it('does not consume unrelated keys or Escape while the mobile drawer is closed', () => {
    renderAppShell();
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' })).toBe(true);

    fireEvent.click(menuButton);
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Enter' })).toBe(true);
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'open');
  });

  it('leaves persistent desktop navigation interactive without consuming Escape', () => {
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY);
    const { container } = renderAppShell();
    const menuButton = screen.getByRole('button', { name: 'Menu' });

    expect(container.querySelector('aside')).not.toHaveAttribute('inert');
    // Auch ein aus einem mobilen Zustand erhaltenes open darf desktop kein Escape besitzen.
    fireEvent.click(menuButton);
    const focus = vi.spyOn(menuButton, 'focus');
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' })).toBe(true);
    expect(focus).not.toHaveBeenCalled();
  });

  it('updates Escape ownership and inert when crossing the navigation breakpoint', () => {
    let persistent = false;
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY && persistent);
    const view = renderAppShell();
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);

    persistent = true;
    view.rerenderApp();
    expect(view.container.querySelector('aside')).not.toHaveAttribute('inert');
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' })).toBe(true);

    persistent = false;
    view.rerenderApp();
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' })).toBe(false);
    expect(view.container.querySelector('aside')).toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();

    persistent = true;
    view.rerenderApp();
    expect(view.container.querySelector('aside')).not.toHaveAttribute('inert');
    expect(fireEvent.keyDown(document.querySelector('body')!, { key: 'Escape' })).toBe(true);
  });

  it('überblendet die Drawer-Bewegung über translate und schaltet sie bei Reduced Motion ab', () => {
    const { container, rerenderApp } = renderAppShell(['/']);

    // Mobil folgt die Breite derselben Bewegung wie die verschobene Seite.
    const sidebar = container.querySelector('aside')!;
    expect(sidebar.style.transition).toBe('width var(--mobile-nav-motion), translate var(--mobile-nav-motion)');

    mockedUseMediaQuery.mockReturnValue(true);

    rerenderApp();

    expect(container.querySelector('aside')).toHaveStyle({ transition: 'none' });
  });

  it('setzt den Drawer beim Schließen während eines aktiven Resizes sofort zurück', () => {
    const originalScrollY = Object.getOwnPropertyDescriptor(globalThis, 'scrollY');
    const scrollToSpy = vi.spyOn(globalThis, 'scrollTo').mockImplementation(() => {});
    let persistent = true;
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY && persistent);

    try {
      const view = renderAppShell();
      const sidebar = view.container.querySelector('aside')!;
      fireEvent.mouseDown(screen.getByRole('button', { name: 'Sidebar-Breite anpassen' }), {
        button: 0,
        clientX: 320,
      });

      persistent = false;
      view.rerenderApp();
      expect(sidebar).toHaveStyle({ transition: 'none' });

      Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 640 });
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      expect(sidebar).toHaveStyle({ top: '640px' });

      fireEvent.click(screen.getByRole('button', { name: 'Menü schließen' }));

      expect(sidebar).toHaveStyle({ top: '0px' });
    } finally {
      fireEvent.mouseUp(document);
      scrollToSpy.mockRestore();
      if (originalScrollY) Object.defineProperty(globalThis, 'scrollY', originalScrollY);
      else Reflect.deleteProperty(globalThis, 'scrollY');
    }
  });

  it('uses keyboard focus rings for sidebar controls and the 404 link', () => {
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY);
    const { container } = renderAppShell(['/missing']);

    const explorerButton = scopeTrigger();
    const collapseButton = screen.getByRole('button', { name: 'Katalog-Explorer ausblenden' });
    const resizeHandle = screen.getByRole('button', { name: 'Sidebar-Breite anpassen' });
    const homeLink = screen.getByRole('link', { name: 'Zur Startseite' });

    expect(explorerButton.className).toContain('kbd-focus:ring-2');
    expect(collapseButton.className).toContain('focus-visible:ring-2');
    expect(resizeHandle.className).toContain('focus-visible:ring-2');
    expect(homeLink.className).toContain('focus-visible:ring-2');

    fireEvent.click(collapseButton);

    expect(screen.getByRole('button', { name: 'Katalog-Explorer einblenden' }).className).toContain('focus-visible:ring-2');
    expect(container.querySelector('aside')).toBeInTheDocument();
  });

  // Inhalt der gemockten Seiten: Die Nebenrouten laden als Chunks nach, der
  // Titel steht dagegen sofort (GSPP-506).
  const STATIC_PAGE_MARKERS: Readonly<Record<string, string>> = {
    '/': 'Home',
    '/suche': 'Suche',
    '/vokabular': 'Vokabulare Seite',
    '/about': 'About',
    '/datenschutz': 'Datenschutz',
    '/impressum': 'Impressum',
    '/lizenzen': 'Lizenzen',
  };

  // Deckt jede statische Route ab: keine Route kann ohne geprüften Titel
  // hinzukommen, weil sie sonst gar nicht in STATIC_PAGE_ROUTES steht.
  it.each(STATIC_PAGE_ROUTES.map(({ path, title }) => ({ path, title })))(
    'gives the static route $path its declared document title',
    async ({ path, title }) => {
      renderAppShell([path]);
      if (path === '/') expectSingleDocumentTitle('BSI-Anwenderkatalog durchsuchen, filtern, exportieren | Grundschutz++ Navigator');

      expectSingleDocumentTitle(
        title === undefined ? PRODUCT_TITLE : `${title} | ${PRODUCT_TITLE}`,
      );
      // Die Seiten sind als <div> gemockt; das verborgene h1 des Ladezustands trägt teils denselben Text.
      expect(await screen.findByText(STATIC_PAGE_MARKERS[path], { selector: 'div' })).toBeInTheDocument();
      expectSingleDocumentTitle(
        title === undefined ? PRODUCT_TITLE : `${title} | ${PRODUCT_TITLE}`,
      );
    },
  );

  it.each(Object.entries(STATIC_PAGE_MARKERS).filter(([path]) => path !== '/'))(
    'rendert %s auch in kanonischer Slash-Form ohne Weiterleitung',
    async (path, marker) => {
      const { router } = renderAppShell([`${path}/`]);

      expect(await screen.findByText(marker, { selector: 'div' })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(`${path}/`);
    },
  );

  it('covers every static page route the shell renders', () => {
    expect(STATIC_PAGE_ROUTES.map(({ path }) => path)).toEqual([
      '/',
      '/suche',
      '/vokabular',
      '/about',
      '/datenschutz',
      '/impressum',
      '/lizenzen',
    ]);
  });

  it('registers vocabulary routes and document titles', async () => {
    renderAppShell(['/vokabular']);

    expect(await screen.findByText('Vokabulare Seite')).toBeInTheDocument();
    expectSingleDocumentTitle(`${PAGE_TITLES.vocabularies} | ${PRODUCT_TITLE}`);
  });

  it('titles the /mehr redirect with its destination', async () => {
    const { router } = renderAppShell(['/mehr']);

    expectSingleDocumentTitle(`${PAGE_TITLES.about} | ${PRODUCT_TITLE}`);
    expect(await screen.findByText('About', { selector: 'div' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/about/');
  });

  it('registers vocabulary detail routes', async () => {
    renderAppShell(['/vokabular/security-level']);

    expect(await screen.findByText('Vokabular-Detail')).toBeInTheDocument();
  });

  it.each(['/missing', '/missing/'])('uses a specific title for the general catch-all route at %s', (path) => {
    const { router } = renderAppShell([path]);

    expect(screen.getByRole('heading', { name: '404 — Seite nicht gefunden' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path);
    expectSingleDocumentTitle(`${PAGE_TITLES.notFound} | ${PRODUCT_TITLE}`);
  });

  it('renders the footer without hiding it below desktop breakpoints', () => {
    renderAppShell(['/']);

    expect(screen.getByText('Footer')).not.toHaveClass('hidden');
  });

  // Die Kontextwahl ist der Kopf des Katalog-Explorers, „Suche“ steht im Header
  // (GSPP-476). Darüber trägt der Drawer den Bereichswechsel (GSPP-577).
  it('führt im Drawer Bereichswechsel und Kontextwahl statt einer Sektionsnavigation', () => {
    const { container } = renderAppShell(['/']);

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    const aside = container.querySelector('aside')!;
    expect(aside).toContainElement(scopeTrigger());
    expect(aside).toContainElement(screen.getByRole('button', { name: 'Menü schließen' }));
    expect(screen.queryByRole('navigation', { name: 'Sektionen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Suche' })).not.toBeInTheDocument();
    const areas = within(aside).getByRole('navigation', { name: 'Bereiche' });
    expect(within(areas).getByRole('link', { name: 'Katalog' })).toHaveAttribute('aria-current', 'true');
    expect(within(areas).getByRole('link', { name: 'Arbeitsbereich' })).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('link', { name: 'Datenschutz' })).not.toBeInTheDocument();
    expect(aside.querySelectorAll('svg')).toHaveLength(2);
  });

  // Eine Navigation aus dem App-Kopf bei offenem Drawer ließe die neue Seite
  // sonst im inerten Hauptbereich zurück (GSPP-476).
  it('schließt den Drawer bei jeder Navigation, auch aus dem App-Kopf', async () => {
    const { container } = renderAppShell(['/']);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const lupe = screen.getByRole('link', { name: 'Lupe' });
    lupe.focus();
    fireEvent.click(lupe);

    expect(await screen.findByText('Suche')).toBeInTheDocument();
    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(container.querySelector('main')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
    expect(lupe).toHaveFocus();
  });

  // Browser-Zurück hat kein auslösendes Element; lag der Fokus in der
  // Schublade, ginge er mit `inert` verloren (GSPP-476).
  it('gibt den Fokus ans Menü-Symbol, wenn eine Navigation den Drawer mit Fokus darin schließt', () => {
    let navigateTo: NavigateFunction = () => {};
    function NavigateProbe() {
      navigateTo = useNavigate();
      return null;
    }
    const { container } = renderAppShell(['/', '/katalog/gspp'], { shell: () => <><AppShell /><NavigateProbe /></>, initialIndex: 1 });
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);
    screen.getByRole('button', { name: 'Menü schließen' }).focus();

    act(() => { void navigateTo(-1); });

    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();
  });

  // Browser-Zurück und -Vorwärts verwenden den `location.key` eines Eintrags
  // wieder; die Fokusrückgabe muss trotzdem bei jedem Schließen greifen.
  it('gibt den Fokus auch beim wiederholten Zurück zur selben Verlaufseite ans Menü-Symbol', () => {
    let navigateTo: NavigateFunction = () => {};
    function NavigateProbe() {
      navigateTo = useNavigate();
      return null;
    }
    renderAppShell(['/', '/katalog/gspp'], { shell: () => <><AppShell /><NavigateProbe /></>, initialIndex: 1 });
    const menuButton = screen.getByRole('button', { name: 'Menu' });

    for (let round = 0; round < 2; round++) {
      fireEvent.click(menuButton);
      screen.getByRole('button', { name: 'Menü schließen' }).focus();
      act(() => { void navigateTo(-1); });
      expect(menuButton).toHaveFocus();
      act(() => { void navigateTo(1); });
    }
  });

  it('lässt den Fokus auf der neuen Seite, wenn sie ihn beim Schließen des Drawers selbst setzt', () => {
    catalogBrowserMock.focusHeadingOnMount = true;
    let navigateTo: NavigateFunction = () => {};
    function NavigateProbe() {
      navigateTo = useNavigate();
      return null;
    }
    try {
      const { container } = renderAppShell(['/'], { shell: () => <><AppShell /><NavigateProbe /></> });
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      screen.getByRole('button', { name: 'Menü schließen' }).focus();

      act(() => { void navigateTo('/katalog/gspp'); });

      expect(container.querySelector('aside')).toHaveAttribute('inert');
      expect(screen.getByRole('heading', { name: 'Detailüberschrift' })).toHaveFocus();
    } finally {
      catalogBrowserMock.focusHeadingOnMount = false;
    }
  });

  it('lässt den Fokus auch beim wiederholten Zurück auf der Seite, die ihn selbst setzt', () => {
    catalogBrowserMock.focusHeadingOnMount = true;
    let navigateTo: NavigateFunction = () => {};
    function NavigateProbe() {
      navigateTo = useNavigate();
      return null;
    }
    try {
      renderAppShell(['/katalog/gspp', '/'], { shell: () => <><AppShell /><NavigateProbe /></>, initialIndex: 1 });
      const menuButton = screen.getByRole('button', { name: 'Menu' });

      for (let round = 0; round < 2; round++) {
        fireEvent.click(menuButton);
        screen.getByRole('button', { name: 'Menü schließen' }).focus();
        act(() => { void navigateTo(-1); });
        expect(screen.getByRole('heading', { name: 'Detailüberschrift' })).toHaveFocus();
        act(() => { void navigateTo(1); });
      }
    } finally {
      catalogBrowserMock.focusHeadingOnMount = false;
    }
  });

  it('wechselt den Katalog aus dem Drawer-Kopf und schließt den Drawer', () => {
    const { container } = renderAppShell(['/']);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(scopeTrigger());

    expect(catalogList().getAllByRole('listitem')).toHaveLength(CATALOG_DIRECTORY.length);
    expect(catalogList().getByRole('link', { name: 'Supply Chain Security' })).toHaveAttribute('href', '/katalog/lieferkette');
    expect(catalogList().getByRole('link', { name: 'Stand der Technik WLAN' })).toHaveAttribute('href', '/katalog/wlan');
    fireEvent.click(catalogList().getByRole('link', { name: 'Supply Chain Security' }));

    expect(screen.getByTestId('catalog-browser')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(screen.getByTestId('mobile-nav-backdrop')).toHaveAttribute('data-state', 'closed');
  });

  // Der Drawer besitzt Escape in der Capture-Phase; ein offenes Menü in seinem
  // Kopf muss trotzdem zuerst schließen (GSPP-476).
  it('schließt mit Escape zuerst das Menü im Drawer-Kopf und erst danach den Drawer', () => {
    const { container } = renderAppShell(['/']);
    const menuButton = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menuButton);
    fireEvent.click(scopeTrigger());
    const item = catalogList().getByRole('button', { name: 'Anwenderkatalog Grundschutz++' });
    item.focus();

    expect(fireEvent.keyDown(item, { key: 'Escape' })).toBe(false);
    expect(screen.queryByRole('navigation', { name: 'Verfügbare Kataloge' })).not.toBeInTheDocument();
    expect(scopeTrigger()).toHaveFocus();
    expect(container.querySelector('aside')).not.toHaveAttribute('inert');

    fireEvent.keyDown(scopeTrigger(), { key: 'Escape' });
    expect(container.querySelector('aside')).toHaveAttribute('inert');
    expect(menuButton).toHaveFocus();
  });

  it('zeigt die Kontextwahl auf dem Desktop mit Einklappen und ohne Schild in der eingeklappten Leiste', () => {
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY);
    const { container } = renderAppShell(['/']);

    expect(scopeTrigger()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menü schließen' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Katalog-Explorer ausblenden' }));

    expect(screen.queryByRole('button', { name: SCOPE_TRIGGER_NAME })).not.toBeInTheDocument();
    expect(container.querySelector('aside')?.querySelectorAll('svg')).toHaveLength(1);
  });

  it('zeigt die vollständige Beschreibung, behält die Seitenleistenbreite und schließt beim aktiven Katalog ohne Navigation', () => {
    mockedUseMediaQuery.mockImplementation((query) => query === DESKTOP_QUERY);
    const initialPath = '/katalog/gspp/kontrolle/stable-alt-id';
    const { container, router } = renderAppShell([initialPath]);
    const sidebar = container.querySelector('aside')!;
    const resize = screen.getByRole('button', { name: 'Sidebar-Breite anpassen' });
    fireEvent.keyDown(resize, { key: 'ArrowRight' });
    const storedWidth = sidebar.style.width;
    const trigger = scopeTrigger();
    expect(trigger).toHaveAccessibleName('Katalog Grundschutz++ wechseln');
    expect(trigger).toHaveAccessibleDescription('Anwenderkatalog Grundschutz++');

    fireEvent.click(trigger);
    const active = catalogList().getByRole('button', { name: 'Anwenderkatalog Grundschutz++' });
    expect(active).toHaveAttribute('aria-current', 'true');
    expect(active).toHaveTextContent('Geöffnet');
    expect(active).toHaveAccessibleDescription(/1.001 Kontrollen/);
    expect(sidebar.style.width).toBe(storedWidth);

    fireEvent.click(active);
    expect(router.state.location.pathname).toBe(initialPath);
    expect(sidebar.style.width).toBe(storedWidth);
    expect(trigger).toHaveFocus();
  });

  it('registers the canonical catalog-scoped control route', () => {
    renderAppShell(['/katalog/gspp/kontrolle/stable-alt-id']);

    expect(screen.getByTestId('catalog-browser')).toBeInTheDocument();
  });

  /* ---------------------------------------------------------------- */
  /*  Mehr-Katalog-Navigation (GSPP-284)                                */
  /* ---------------------------------------------------------------- */

  it('meldet den Routen-catalogKey an die Katalogauswahl', () => {
    const selectCatalog = vi.fn();
    mockedUseCatalog.mockReturnValue({
      ...mockedUseCatalog(),
      selectCatalog,
    });

    renderAppShell(['/katalog/wlan/kontrolle/stable-alt-id']);

    expect(selectCatalog).toHaveBeenCalledWith('wlan');
  });

  it('folgt dem geladenen Routen-Katalog statt auf den Einstieg zurückzufallen', () => {
    const base = mockedUseCatalog();
    mockedUseCatalog.mockReturnValue({
      ...base,
      activeCatalogKey: 'wlan',
      catalog: base.catalog ? { ...base.catalog, catalogKey: 'wlan' } : null,
    });

    renderAppShell(['/katalog/wlan']);

    fireEvent.click(scopeTrigger());
    expect(catalogList().getByRole('button', { name: 'Stand der Technik WLAN' })).toHaveAttribute('aria-current', 'true');
  });

  it('hält die Navigation beim ausgewählten Katalog, solange er noch lädt', () => {
    mockedUseCatalog.mockReturnValue({
      ...mockedUseCatalog(),
      activeCatalogKey: 'wlan',
      catalog: null,
      catalogDocument: null,
      loading: true,
    });

    renderAppShell(['/katalog/wlan']);

    fireEvent.click(scopeTrigger());
    expect(catalogList().getByRole('button', { name: 'Stand der Technik WLAN' })).toHaveAttribute('aria-current', 'true');
  });

  it('behält den aktiven Katalog im Schnellwechsel bei einer nicht ausgelieferten Route', () => {
    mockedUseCatalog.mockReturnValue({
      ...mockedUseCatalog(),
      catalogDirectory: CATALOG_DIRECTORY.filter(({ catalogKey }) => catalogKey !== 'wlan'),
    });

    renderAppShell(['/katalog/wlan']);

    fireEvent.click(scopeTrigger());
    expect(catalogList().getByRole('button', { name: 'Anwenderkatalog Grundschutz++' })).toHaveAttribute('aria-current', 'true');
  });

  it('does not register or redirect the unscoped catalog route', () => {
    renderAppShell(['/katalog']);

    expect(
      screen.getByRole('heading', { name: '404 — Seite nicht gefunden' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('catalog-browser')).not.toBeInTheDocument();
  });
});
