import { useMemo, useState, useId, useLayoutEffect, useRef } from 'react';
import {
  Outlet,
  matchPath,
  useNavigate,
  useLocation,
  useNavigationType,
} from 'react-router';
import { AreaSwitch } from '@/components/AreaSwitch';
import { HeaderBar } from '@/components/HeaderBar';
import { Footer } from '@/components/Footer';
import {
  IconChevronLeft,
  IconChevronRight,
} from '@/components/icons';
import type { TreeItem } from '@/components/TreeNav';
import { useCatalog } from '@/hooks/useCatalog';
import { useCloseDrawerOnNavigation } from '@/hooks/useCloseDrawerOnNavigation';
import { useDragToResize } from '@/hooks/useDragToResize';
import { SCOPE_HEADING_SELECTOR } from '@/hooks/useDocumentDetailPage';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { useMobileDrawerPlacement } from '@/hooks/useMobileDrawerPlacement';
import { useMobileDrawerResizeSnap } from '@/hooks/useMobileDrawerResizeSnap';
import { useMobileDrawerSwipe } from '@/hooks/useMobileDrawerSwipe';
import { useInputModality } from '@/hooks/useInputModality';
import { DESKTOP_QUERY, OWN_SCROLL_AREA_QUERY, REDUCED_MOTION_QUERY } from '@/hooks/breakpointQueries';
import { useOverlayScrollbars } from '@/hooks/useOverlayScrollbars';
import { findGroupByRouteId, groupDisplayId } from '@/domain/identifierDisplay';
import { isCatalogKey } from '@/domain/sourceRegistry';
import {
  CATALOG_ROUTE_PATTERN,
  CONTROL_ROUTE_PATTERN,
  GROUP_ROUTE_PATTERN,
  buildCatalogUrl,
  buildGroupUrl,
  resolveControlRoute,
} from '@/app/routes';
import { ShellSidebar } from '@/app/ShellSidebar';
import { isCatalogSwitchNavigation } from '@/app/CatalogSwitcher';
import { VerbundPath } from '@/app/VerbundPath';
import { StationStrip } from '@/features/workspace/StationStrip';
import { useShellArea } from '@/app/useShellArea';
import { useRoutePrefetch } from '@/app/routePrefetch';
import { NavigationPendingIndicator, NavigationPendingProvider } from '@/app/navigationPending';
import { MobileNavigationContext } from '@/state/MobileNavigationContext';
import { SearchSelectionProvider } from '@/state/SearchSelectionProvider';

/* ------------------------------------------------------------------ */
/*  Build TreeNav items from catalog data                              */
/* ------------------------------------------------------------------ */

function buildTreeItems(
  catalog: ReturnType<typeof useCatalog>['catalog'],
): TreeItem[] {
  if (!catalog) return [];

  return catalog.practices.map((practice) => ({
    id: groupDisplayId(practice),
    prefix: practice.label,
    label: practice.title,
    badge: String(practice.controlCount),
    children: practice.topics.map((topic) => ({
      id: groupDisplayId(topic),
      prefix: groupDisplayId(topic),
      label: topic.title,
      badge: String(topic.controlCount),
    })),
  }));
}

/* ------------------------------------------------------------------ */
/*  AppShell                                                           */
/* ------------------------------------------------------------------ */

const SIDEBAR_DEFAULT_WIDTH = 256;
const SIDEBAR_MIN_WIDTH = 160;
const SIDEBAR_MAX_WIDTH = 480;
function useCatalogSwitcherState(locationKey: string) {
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const open = openedAt === locationKey;
  if (openedAt !== null && !open) setOpenedAt(null);

  return {
    open,
    close: () => setOpenedAt(null),
    toggle: () => setOpenedAt(open ? null : locationKey),
  };
}

/** Der Wartezustand der Navigation umfasst die Shell und die Dialoge ihrer Seiten. */
export function AppShell() {
  return (
    <NavigationPendingProvider>
      <SearchSelectionProvider>
        <AppShellLayout />
      </SearchSelectionProvider>
    </NavigationPendingProvider>
  );
}

function AppShellLayout() {
  const [sideNavOpen, setSideNavOpen] = useState(false);
  const sideNavId = useId();
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  // Auf dem Tablet steht die Baum-Navigation in der Schublade wie unterhalb
  // von `md`; persistent ist sie nur auf dem Desktop: breit und ohne Touch als
  // Eingabemöglichkeit (GSPP-514, GSPP-523).
  const isPersistentNav = useMediaQuery(DESKTOP_QUERY);
  const ownsScrollArea = useMediaQuery(OWN_SCROLL_AREA_QUERY);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const {
    size: sidebarWidth,
    isResizing: isSidebarResizing,
    setSize: setSidebarWidth,
    startResize: handleSidebarResizeStart,
  } = useDragToResize({
    axis: 'x',
    edge: 'end',
    min: SIDEBAR_MIN_WIDTH,
    max: SIDEBAR_MAX_WIDTH,
    initial: SIDEBAR_DEFAULT_WIDTH,
  });
  const navigate = useNavigate();
  const location = useLocation();
  const entryPath = useRef(location.pathname);
  useLayoutEffect(() => {
    if (location.pathname !== entryPath.current) document.head.querySelector('script[data-seo-jsonld]')?.remove();
  }, [location.pathname]);
  const navigationType = useNavigationType();
  const switcher = useCatalogSwitcherState(location.key);
  useRoutePrefetch();
  useInputModality();
  const prefersReducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  // Die Baumleisten entstehen, sobald der Baum zum ersten Mal sichtbar ist, und
  // bleiben danach bestehen. Mobil liegt er beim Start in der geschlossenen
  // Schublade; eine Instanz erzwänge dort vor dem ersten Paint ein Layout.
  const [treeShown, setTreeShown] = useState(false);
  if (!treeShown && (isPersistentNav || sideNavOpen)) setTreeShown(true);
  const treeScrollRef = useOverlayScrollbars<HTMLDivElement>(treeShown);
  const {
    catalog,
    catalogDirectory,
    activeCatalogKey: selectedCatalogKey,
    selectCatalog,
    loading,
    error,
    catalogs,
    requestCatalog,
    retryCatalog,
  } = useCatalog();

  const shellRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const focusLocationKey = useRef<string | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const mobileNavOpen = sideNavOpen && !isPersistentNav;

  const openSideNav = () => {
    // Safari gibt Klicks keinen Button-Fokus; main wird beim Öffnen inert.
    if (!isPersistentNav) menuButtonRef.current?.focus({ preventScroll: true });
    switcher.close();
    setSideNavOpen(true);
    setSidebarCollapsed(false);
  };

  const closeSideNav = () => {
    switcher.close();
    setSideNavOpen(false);
    if (!isPersistentNav) menuButtonRef.current?.focus({ preventScroll: true });
  };

  // Eine Öffnen-Geste zeigt die Schublade schon vor dem Loslassen; für Lage,
  // Scroll-Sperre und Abdunklung gilt sie dann als offen.
  const swipe = useMobileDrawerSwipe({
    enabled: !isPersistentNav,
    open: mobileNavOpen,
    routeKey: location.key,
    shellRef,
    drawerRef,
    backdropRef,
    onPreview: () => {
      drawerPlacement.captureOffset();
      switcher.close();
      setSidebarCollapsed(false);
    },
    onOpen: openSideNav,
    onClose: closeSideNav,
  });
  useMobileDrawerResizeSnap(!isPersistentNav, shellRef);
  const drawerPlacement = useMobileDrawerPlacement(
    sideNavOpen || swipe.previewing,
    isPersistentNav,
    isSidebarResizing || prefersReducedMotion,
    drawerRef,
    ownsScrollArea,
  );
  const mobileNavShown = mobileNavOpen || swipe.previewing;
  // Feste Elemente der Seite treten zurück, bis `main` nach dem Schließen
  // wieder `translate: none` hat: Ein anderer Wert macht `main` zum
  // Bezugsrahmen, und die Elemente sprängen erst nach der Bewegung an den
  // Bildschirmrand (GSPP-494). `data-mobile-nav` folgt dagegen dem Zielzustand.
  const mobileNavBlocksFixed = mobileNavShown || drawerPlacement.sliding;
  const expandedNavWidth = sidebarCollapsed ? 44 : sidebarWidth;
  // Mobil bestimmt `--mobile-nav-width` die Breite (src/index.css).
  const persistentNavWidth = isPersistentNav ? expandedNavWidth : undefined;
  // Mobil ändert sich die Breite nur mit dem Viewport, etwa beim Drehen. Sie
  // folgt dann derselben Bewegung wie die verschobene Seite, damit beide
  // Kanten in jedem Frame bündig bleiben.
  const navWidthMotion = isPersistentNav
    ? 'width var(--duration-normal) var(--easing-default)'
    : 'width var(--mobile-nav-motion)';

  useCloseDrawerOnNavigation({
    locationKey: location.key,
    open: sideNavOpen,
    close: () => setSideNavOpen(false),
    persistent: isPersistentNav,
    drawerId: sideNavId,
    menuButtonRef,
  });

  // Escape und das Suchkürzel beenden auch eine Öffnen-Vorschau samt ihrer
  // Berührung; sonst öffnete das Loslassen die Schublade danach doch noch und
  // zöge den Fokus zum Menübutton. Die Vorschau hat den Fokus nicht bewegt,
  // er bleibt deshalb, wo er ist.
  const dismissMobileNav = () => {
    swipe.cancel();
    if (mobileNavOpen) closeSideNav();
  };

  // Capture garantiert den Vorrang vor dem Escape-Handler der Detailseite
  // auch dann, wenn deren Bubble-Listener bereits vor dem Öffnen registriert war.
  // Der Schnellwechsel verarbeitet Escape in seinem Bereich und, solange er lädt, vorab am Fenster.
  useGlobalEventListener(
    'document', 'keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target instanceof Element && (
        event.target.closest('[role="menu"]') ||
        (switcher.open && event.target.closest('[data-catalog-switcher]'))
      )) return;
      event.preventDefault();
      event.stopPropagation();
      dismissMobileNav();
    }, mobileNavShown, undefined, true,
  );

  // Die Route wählt den Katalog, nicht der Einstieg. Ein Routen-catalogKey darf
  // deshalb einen anderen ausgelieferten Katalog aktivieren, statt still auf den
  // Einstiegskatalog zurückzufallen (GSPP-284).
  const routeCatalogKey = useMemo(() => {
    const params =
      matchPath(CONTROL_ROUTE_PATTERN, location.pathname)?.params ??
      matchPath(GROUP_ROUTE_PATTERN, location.pathname)?.params ??
      matchPath(CATALOG_ROUTE_PATTERN, location.pathname)?.params;
    const candidate = params?.catalogKey;
    return candidate !== undefined && isCatalogKey(candidate) ? candidate : null;
  }, [location.pathname]);

  // Vor dem Zeichnen: Eine Navigation außerhalb eines Klicks zeigte sonst einen
  // Frame lang die Route des neuen Katalogs mit dem alten Katalog (404).
  useLayoutEffect(() => {
    if (routeCatalogKey) selectCatalog(routeCatalogKey);
  }, [routeCatalogKey, selectCatalog]);

  // Während ein nachgeladener Katalog noch unterwegs ist, trägt der ausgewählte
  // Schlüssel die Navigation weiter — kein Sprung zurück auf den Einstieg.
  const activeCatalogKey = catalog?.catalogKey ?? selectedCatalogKey;
  const catalogItems = useMemo(
    () => catalogDirectory.map((entry) => ({ ...entry, href: buildCatalogUrl(entry.catalogKey) })),
    [catalogDirectory],
  );
  const switcherActiveKey = catalogItems.find(({ catalogKey }) => catalogKey === routeCatalogKey)?.catalogKey ?? activeCatalogKey;

  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || navigationType !== 'PUSH' || !isCatalogSwitchNavigation(location.state)) return;

    const heading = catalog?.catalogKey === routeCatalogKey
      ? main.querySelector<HTMLElement>(SCOPE_HEADING_SELECTOR)
      : null;
    if (focusLocationKey.current !== location.key) {
      focusLocationKey.current = location.key;
      (heading ?? main).focus({ preventScroll: true });
    } else if (document.activeElement === main) {
      heading?.focus({ preventScroll: true });
    }
  }, [catalog?.catalogKey, location.key, location.state, navigationType, routeCatalogKey]);

  // Derive selectedId from URL so tree highlights work for all navigation sources
  const selectedId = useMemo(() => {
    const controlMatch = matchPath(CONTROL_ROUTE_PATTERN, location.pathname);
    const routedControl = resolveControlRoute(
      catalog,
      controlMatch?.params.catalogKey,
      controlMatch?.params.altIdentifier,
    );
    if (routedControl) return routedControl.groupDisplayId ?? routedControl.groupId;

    const groupParams = matchPath(GROUP_ROUTE_PATTERN, location.pathname)?.params;
    if (groupParams && catalog && groupParams.catalogKey === catalog.catalogKey) {
      const group = groupParams.groupId && findGroupByRouteId(catalog, groupParams.groupId);
      return group ? groupDisplayId(group) : undefined;
    }

    return undefined;
  }, [catalog, location.pathname]);

  const treeItems = useMemo(() => buildTreeItems(catalog), [catalog]);

  const {
    area, catalogHref, workspaceHref, selectArea, hasAreaNav, navLabel, stations,
  } = useShellArea(location.pathname, activeCatalogKey, () => {
    if (mobileNavOpen) setSideNavOpen(false);
  });

  const handleSearch = (term: string) => {
    if (term) {
      void navigate(`/suche/?q=${encodeURIComponent(term)}`);
    }
  };

  const handleTreeSelect = (id: string) => {
    void navigate(buildGroupUrl(activeCatalogKey, id));
    closeSideNav();
  };

  return (
    <div
      ref={shellRef}
      data-mobile-nav={mobileNavShown ? 'open' : 'closed'}
      data-sidebar-resizing={isSidebarResizing ? '' : undefined}
      className="mobile-nav-shell flex flex-col bg-slate-100 min-h-dvh compact:data-[mobile-nav=open]:bg-white md:h-dvh md:overflow-hidden"
    >
      <a href="#main-content" className="skip-link">
        Zum Hauptinhalt springen
      </a>

      {/* Außerhalb der Bereiche, die die mobile Schublade `inert` setzt:
          <main> und die Kopfzeilen-Steuerungen bei offener Schublade, die
          Schublade bei geschlossener. Bei offenem modalem Dialog ist `#root`
          inert; dann meldet `DialogNavigationStatus` im Dialog. */}
      <NavigationPendingIndicator />

      <HeaderBar
        onSearch={handleSearch}
        className="mobile-nav-push"
        obscured={mobileNavOpen}
        onUncover={dismissMobileNav}
        areaSwitch={(
          <AreaSwitch
            active={area}
            catalogHref={catalogHref}
            workspaceHref={workspaceHref}
            onSelect={selectArea}
            tone="header"
          />
        )}
        context={area === 'arbeitsbereich' ? <VerbundPath verbundId={stations.verbundId} /> : undefined}
        menuExpanded={mobileNavOpen}
        menuControls={sideNavId}
        menuButtonRef={menuButtonRef}
        onMenuToggle={() => {
          // Safari gibt Klicks keinen Button-Fokus; main wird beim Öffnen inert.
          if (!isPersistentNav) menuButtonRef.current?.focus({ preventScroll: true });
          drawerPlacement.captureOffset();
          switcher.close();
          setSideNavOpen((prev) => !prev);
          setSidebarCollapsed(false);
        }}
      />

      <div className="flex-1 min-h-0 min-w-0 flex desktop:overflow-hidden relative">
        {/* Mobil sind Abdunklung und Schublade weder fest noch sticky: Ein
            solches Element bis zum unteren Bildschirmrand lässt Safari seine
            Leiste mit einer undurchsichtigen Fläche füllen. Beide liegen
            absolut im Inhaltsbereich und reichen um die Höhe des App-Kopfs
            (`-top-14`, `-mt-14`) über ihn hinaus. Die Schublade beginnt an der
            Dokumentposition beim Öffnen und füllt den sichtbaren Bereich in
            voller Höhe, die Scroll-Sperre hält sie dort
            (`useMobileDrawerPlacement`). Als Push-Drawer schiebt sie
            App-Kopf, Inhalt und Abdunklung um ihre Breite nach rechts
            (`mobile-nav-push`, src/index.css). Die Abdunklung (`z-35`) liegt
            über dem App-Kopf (`z-30`), die Schublade (`z-40`) über beiden. Die
            Abdunklung bleibt geschlossen eingehängt, damit sie aus- und
            einblenden kann; ohne Deckkraft lässt sie Zeiger durch. */}
        <div
          ref={backdropRef}
          className="mobile-nav-backdrop mobile-nav-push absolute inset-x-0 -top-14 bottom-0 z-35 touch-none desktop:hidden"
          data-testid="mobile-nav-backdrop"
          data-state={mobileNavShown ? 'open' : 'closed'}
          onClick={closeSideNav}
          aria-hidden="true"
        />

        {/* Sidebar / Mobile Drawer */}
        <aside
          id={sideNavId}
          aria-label={area === 'katalog' ? 'Katalog-Explorer' : 'Navigation'}
          inert={!isPersistentNav && !sideNavOpen}
          className={`mobile-nav-drawer ${hasAreaNav ? '' : 'desktop:hidden '}
            bg-white flex shrink-0 z-40 overflow-hidden touch-pan-y touch-pinch-zoom desktop:touch-auto desktop:z-30 desktop:border-r desktop:border-slate-200
            absolute left-0 -mt-14 h-dvh desktop:relative desktop:inset-auto desktop:mt-0 desktop:h-auto`}
          ref={drawerRef}
          style={{
            top: drawerPlacement.top,
            width: persistentNavWidth,
            transition: isSidebarResizing || prefersReducedMotion
              ? 'none'
              : `${navWidthMotion}, translate var(--mobile-nav-motion)`,
          }}
        >
          {sidebarCollapsed ? (
            /* Collapsed: icon column, analog zum FilterPanel */
            <div className="flex flex-col items-center py-4 w-full">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="rounded p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--color-focus-ring)]"
                aria-label={`${navLabel} einblenden`}
                title={`${navLabel} einblenden`}
              >
                <IconChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            /* Expanded: Kontextwahl + Baum */
            <div className="flex h-full w-full min-w-0 flex-col">
              <ShellSidebar
                area={area}
                persistent={isPersistentNav}
                catalogHref={catalogHref}
                workspaceHref={workspaceHref}
                onSelectArea={selectArea}
                onClose={closeSideNav}
                collapseButton={(
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(true)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--color-focus-ring)]"
                    aria-label={`${navLabel} ausblenden`}
                    title={`${navLabel} ausblenden`}
                  >
                    <IconChevronLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                catalog={{
                  items: catalogItems,
                  activeKey: activeCatalogKey,
                  switcherActiveKey,
                  switcherOpen: switcher.open,
                  onToggleSwitcher: switcher.toggle,
                  loadStates: catalogs,
                  requestCatalog,
                  retryCatalog,
                  treeItems,
                  selectedId,
                  loading,
                  error,
                  onTreeSelect: handleTreeSelect,
                }}
                treeScrollRef={treeScrollRef}
              />
            </div>
          )}

          {/* Resize handle — only on desktop, only when expanded */}
          {!sidebarCollapsed && (
            <button
              type="button"
              className="resize-handle resize-handle--right absolute right-0 top-0 bottom-0 z-20 hidden w-1.5 cursor-col-resize focus-visible:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] desktop:block"
              onMouseDown={handleSidebarResizeStart}
              aria-label="Sidebar-Breite anpassen"
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') { e.preventDefault(); setSidebarWidth((w) => Math.min(SIDEBAR_MAX_WIDTH, w + 20)); }
                if (e.key === 'ArrowLeft') { e.preventDefault(); setSidebarWidth((w) => Math.max(SIDEBAR_MIN_WIDTH, w - 20)); }
              }}
            />
          )}
        </aside>

        {/* Rechte Layoutspalte: Main und globaler Footer sind getrennte Landmarks. */}
        <div className="flex-1 min-w-0 flex flex-col bg-white md:overflow-hidden">
          {area === 'arbeitsbereich' && stations.verbundId !== null && (
            <div inert={mobileNavOpen} className="mobile-nav-push shrink-0">
              <StationStrip verbundId={stations.verbundId} active={stations.active} documents={stations.documents} />
            </div>
          )}
          <main
            id="main-content"
            ref={mainRef}
            tabIndex={-1}
            inert={mobileNavOpen}
            className="mobile-nav-push flex-1 min-h-0 min-w-0 flex flex-col md:overflow-hidden"
          >
            <MobileNavigationContext.Provider value={mobileNavBlocksFixed}>
              <Outlet context={{ catalogHref }} />
            </MobileNavigationContext.Provider>
          </main>
          <div inert={mobileNavOpen} className="mobile-nav-push shrink-0">
            <Footer showVerification={area === 'katalog'} />
          </div>
        </div>
      </div>
    </div>
  );
}
