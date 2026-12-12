import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { GSPP_CATALOG_ENTRY, PAGE_TITLES, TITLE_ID_SEPARATOR, TITLE_PARENT_SEPARATOR } from '@/app/pageTitles';
import { Button } from '@/components/Button';
import type { Catalog, Control } from '@/domain/models';
import { useCatalog } from '@/hooks/useCatalog';
import { useControlNavigation } from '@/hooks/useControlNavigation';
import { useControlSelection } from '@/hooks/useControlSelection';
import { useDocumentDetailPage } from '@/hooks/useDocumentDetailPage';
import { useDragToResize } from '@/hooks/useDragToResize';
import { useTabletDetailPanel } from '@/hooks/useTabletDetailPanel';
import { useFilterParams } from '@/hooks/useFilterParams';
import {
  emptyFilters,
  useFilteredControls,
} from '@/hooks/useFilteredControls';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { DESKTOP_QUERY, OWN_SCROLL_AREA_QUERY } from '@/hooks/breakpointQueries';
import { describeCatalogScope } from './catalogScopeTitle';
import { CatalogDesktopSidebar } from './CatalogDesktopSidebar';
import { CatalogTargetNotFound } from './CatalogTargetNotFound';
import { CatalogDetailPage, CatalogDetailPanel } from './CatalogDetailPanel';
import { CatalogMobileList, type CatalogMobileListHandle } from './CatalogMobileList';
import { CatalogToolbar } from './CatalogToolbar';
import { catalogLabelOf } from './catalogShortTitle';
import { ControlTable } from './ControlTable';
import type { FilterPanelProps } from './FilterPanel';

const DETAIL_DEFAULT_WIDTH = 420;
const DETAIL_MIN_WIDTH = 320;
const DETAIL_MAX_WIDTH = 720;
const EMPTY_CONTROLS_BY_ID = new Map<string, Control>();

type CatalogDisplayState =
  | { kind: 'loading' }
  | { kind: 'error'; error: string }
  | { kind: 'notFound' }
  | { kind: 'content'; catalog: Catalog };

export function CatalogBrowser() {
  const { catalogKey, groupId, altIdentifier } = useParams<{
    catalogKey?: string;
    groupId?: string;
    altIdentifier?: string;
  }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { catalog, loading, error, activeCatalogKey, retryCatalog } = useCatalog();
  const { filters, setFilters, sort, setSort, searchString } = useFilterParams();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const hasOwnScrollArea = useMediaQuery(OWN_SCROLL_AREA_QUERY);
  const [filterCollapsed, setFilterCollapsed] = useState(false);
  const mobileListRef = useRef<CatalogMobileListHandle>(null);
  const [mobileSelectMode, setMobileSelectMode] = useState(false);
  const {
    size: detailWidth,
    isResizing,
    setSize: setDetailWidth,
    startResize: handleResizeStart,
  } = useDragToResize({
    axis: 'x',
    edge: 'start',
    min: DETAIL_MIN_WIDTH,
    max: DETAIL_MAX_WIDTH,
    initial: DETAIL_DEFAULT_WIDTH,
  });
  const {
    selectedControl,
    scopeId,
    routeNotFound,
    selectControl,
    closeDetail,
    navigateToControl,
  } = useControlNavigation({
    catalog,
    routeCatalogKey: catalogKey,
    groupId,
    altIdentifier,
    searchString,
    locationState: location.state,
    navigate,
  });
  // Renderentscheidung und Listenbereitschaft teilen dieselbe Ansichtspriorität.
  let displayState: CatalogDisplayState;
  if (loading) {
    displayState = { kind: 'loading' };
  } else if (error) {
    displayState = { kind: 'error', error };
  } else if (routeNotFound || !catalog) {
    displayState = { kind: 'notFound' };
  } else {
    displayState = { kind: 'content', catalog };
  }
  const selectionScopeId =
    catalog?.catalogKey ?? catalogKey ?? '__unknown_catalog__';
  // Unterhalb `md` scrollt das Dokument: Das Detail ersetzt dort die Liste als
  // Seite, statt als Overlay mit eigenem Scrollbereich darüber zu liegen (GSPP-447).
  const showDetailAsPage = !hasOwnScrollArea && selectedControl !== null;
  // Tablet (ab `md`, außerhalb des Desktops): Zwei-Spalten-Master-Detail —
  // Trefferliste und Inline-Detail nebeneinander, beide mit eigenem
  // Scrollbereich (GSPP-514). Der Desktop ist breit und ohne Touch
  // (`DESKTOP_QUERY`); große Tablets mit Touch gehören deshalb auch ab `lg`
  // dazu (GSPP-523). Die Baum-Navigation liegt dort in der Schublade
  // (`isPersistentNav` nur auf dem Desktop).
  const isTablet = hasOwnScrollArea && !isDesktop;
  const showTabletDetail = isTablet && selectedControl !== null;
  // Aktiv auch beim Laden; Bereich aus der Route, die dem Katalogwechsel vorausgeht.
  useDocumentDetailPage({
    enabled: !hasOwnScrollArea,
    controlId: selectedControl?.id ?? null,
    scopeKey: `${catalogKey ?? selectionScopeId}:${scopeId ?? ''}`,
    listReady: displayState.kind === 'content',
    onClose: closeDetail,
  });
  // Fokus- und Escape-Vertrag des Inline-Detailpanels; nicht modal, daher
  // ohne Fokusfalle, `inert` und Scroll-Sperre (GSPP-514).
  useTabletDetailPanel({
    enabled: isTablet,
    onRestoreRowFocus: (id) => mobileListRef.current?.focusControl(id) ?? false,
    controlId: selectedControl?.id ?? null,
    scopeKey: `${catalogKey ?? selectionScopeId}:${scopeId ?? ''}`,
    listReady: displayState.kind === 'content',
    onClose: closeDetail,
  });
  const {
    checkedIds,
    setCheckedIds,
    setChecked,
    clear: clearSelection,
  } = useControlSelection({ scopeId: selectionScopeId });

  const prevScopeRef = useRef(scopeId);
  useEffect(() => {
    if (scopeId !== prevScopeRef.current) {
      if (!searchString) {
        setFilters(emptyFilters);
        setSort([{ field: 'id', direction: 'asc' }]);
      }
      prevScopeRef.current = scopeId;
    }
  }, [scopeId, searchString, setFilters, setSort]);

  const scopedControls = useMemo(() => {
    if (!catalog) return [];
    if (!scopeId) return catalog.controls;
    // S7754: Existenzprüfung — das gefundene Practice-Objekt wird nicht verwendet.
    const hasPractice = catalog.practices.some((item) => item.id === scopeId);
    return hasPractice
      ? catalog.controls.filter((control) => control.practiceId === scopeId)
      : catalog.controls.filter((control) => control.groupId === scopeId);
  }, [catalog, scopeId]);
  const {
    filtered,
    totalCount,
    facetCounts,
    filteredFacetCounts,
    hasActiveFilters,
  } = useFilteredControls(scopedControls, filters, sort);
  const clearFilters = useCallback(() => setFilters(emptyFilters), [setFilters]);
  const finishMobileSelection = useCallback(() => {
    setMobileSelectMode(false);
    clearSelection();
  }, [clearSelection]);
  const toggleMobileSelection = useCallback(() => {
    if (mobileSelectMode) {
      finishMobileSelection();
    } else {
      setMobileSelectMode(true);
    }
  }, [finishMobileSelection, mobileSelectMode]);
  const handleMobileCheckedChange = useCallback(
    (control: Control, checked: boolean) => {
      setChecked(control.id, checked);
    },
    [setChecked],
  );

  const scopeTitle = useMemo(() => describeCatalogScope(catalog, scopeId), [catalog, scopeId]);

  if (displayState.kind === 'loading') {
    return (
      <>
        <PageTitle title={PAGE_TITLES.catalog} />
        <div key="catalog-loading" className="flex-1 flex items-center justify-center min-h-[calc(100dvh-3.5rem)] md:min-h-0">
          <div className="text-center">
            <div className="inline-block w-6 h-6 border-2 border-[var(--color-border-strong)] border-t-[var(--color-primary-main)] rounded-full animate-spin" />
            <p className="text-sm text-[var(--color-text-secondary)] mt-3">
              Katalog wird geladen…
            </p>
          </div>
        </div>
      </>
    );
  }

  if (displayState.kind === 'error') {
    return (
      <>
        <PageTitle title={PAGE_TITLES.catalog} />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-center max-w-sm">
            <p className="text-red-600 font-medium">Fehler beim Laden</p>
            <p className="text-sm text-[var(--color-danger-text)] mt-1">{displayState.error}</p>
            <Button
              variant="primary"
              size="sm"
              className="mt-4"
              onClick={() => retryCatalog?.(activeCatalogKey)}
            >
              Erneut versuchen
            </Button>
          </div>
        </div>
      </>
    );
  }

  if (displayState.kind === 'notFound') {
    return (
      <>
        <PageTitle title={PAGE_TITLES.catalogTargetNotFound} />
        <CatalogTargetNotFound catalog={catalog} />
      </>
    );
  }

  const contentCatalog = displayState.catalog;
  const isGsppEntry = contentCatalog.catalogKey === 'gspp' && !groupId && !altIdentifier;
  // Titelpriorität: Kontrolle vor Gruppe vor Katalogwurzel. Alle Bestandteile
  // stammen aus aufgelösten Domain-Daten, nie aus rohen URL-Segmenten.
  let pageTitle: string;
  if (selectedControl) {
    pageTitle = `${selectedControl.id}${TITLE_ID_SEPARATOR}${selectedControl.title}${TITLE_PARENT_SEPARATOR}${contentCatalog.metadata.title}`;
  } else if (scopeId) {
    pageTitle = `${scopeTitle.documentTitle}${TITLE_PARENT_SEPARATOR}${contentCatalog.metadata.title}`;
  } else {
    pageTitle = isGsppEntry ? GSPP_CATALOG_ENTRY.title : contentCatalog.metadata.title;
  }

  const controlsById = contentCatalog.controlsById ?? EMPTY_CONTROLS_BY_ID;
  const filterPanelProps: FilterPanelProps = {
    filters,
    facetCounts,
    filteredFacetCounts,
    hasActiveFilters,
    filteredCount: filtered.length,
    totalCount,
    onFiltersChange: setFilters,
    onClearFilters: clearFilters,
  };

  return (
    <>
      <PageTitle title={pageTitle} />
      <div className="flex-1 min-w-0 flex flex-col md:overflow-hidden">
        {/*
          Als Seite geöffnetes Detail: Liste und Toolbar bleiben gemountet (Auswahl,
          Filter, Zeilenzustand), sind aber per `hidden` verborgen; nur die mobilen
          Sheets baut die Toolbar ab, damit keines unsichtbar die Seite sperrt.
        */}
        <div hidden={showDetailAsPage} className="flex-1 min-w-0 flex flex-col md:overflow-hidden">
          <CatalogToolbar
            title={scopeTitle.heading}
            catalogLabel={catalogLabelOf(catalog)}
            filteredCount={filtered.length}
            totalCount={totalCount}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={clearFilters}
            checkedIds={checkedIds}
            mobileSelectMode={mobileSelectMode}
            onToggleMobileSelectMode={toggleMobileSelection}
            onClearSelection={clearSelection}
            filteredControls={filtered}
            allControls={contentCatalog.controls}
            sectionFilename={`grundschutz-${scopeId ?? 'katalog'}.csv`}
            filterPanelProps={filterPanelProps}
            isDesktop={isDesktop}
            mobileSheetsSuspended={showDetailAsPage}
            onSelectionExported={finishMobileSelection}
          />

          {isGsppEntry && (
            <details className="shrink-0 border-b border-[var(--color-border-default)] bg-[var(--color-surface-base)] px-3 text-sm text-[var(--color-text-secondary)]">
              <summary className="w-fit min-h-touch cursor-pointer py-2">{GSPP_CATALOG_ENTRY.exampleLabel}</summary>
              <p className="pb-2">{GSPP_CATALOG_ENTRY.example}</p>
            </details>
          )}

          <div className="flex-1 min-w-0 flex md:overflow-hidden">
            {isDesktop ? (
              <div className="hidden desktop:flex flex-1 flex-col overflow-hidden">
                <ControlTable
                  controls={filtered}
                  controlsById={controlsById}
                  selectedControlId={selectedControl?.id}
                  checkedIds={checkedIds}
                  sort={sort}
                  onSortChange={setSort}
                  onSelectControl={selectControl}
                  onCheckedChange={setCheckedIds}
                />
              </div>
            ) : (
              <CatalogMobileList
                ref={mobileListRef}
                controls={filtered}
                controlsById={controlsById}
                allControls={contentCatalog.controls}
                hasOwnScrollArea={hasOwnScrollArea}
                selectMode={mobileSelectMode}
                checkedIds={checkedIds}
                onSelect={selectControl}
                onCheckedChange={handleMobileCheckedChange}
                onSelectionDone={finishMobileSelection}
              />
            )}

            <CatalogDesktopSidebar
              catalog={contentCatalog}
              selectedControl={isDesktop ? selectedControl : null}
              detailWidth={detailWidth}
              detailMinWidth={DETAIL_MIN_WIDTH}
              detailMaxWidth={DETAIL_MAX_WIDTH}
              isResizing={isResizing}
              onResizeStart={handleResizeStart}
              onDetailWidthChange={setDetailWidth}
              onCloseDetail={closeDetail}
              onNavigateToControl={navigateToControl}
              filterCollapsed={filterCollapsed}
              onFilterCollapsedChange={setFilterCollapsed}
              hasActiveFilters={hasActiveFilters}
              filterPanelProps={filterPanelProps}
            />
            {/*
              Tablet (GSPP-514, GSPP-523): Inline-Detail neben der Trefferliste in
              Desktop-Lesebreite, beide Spalten mit eigenem Scrollbereich.
              Sichtbar nur ab `md` außerhalb des Desktops
              (`hidden md:flex desktop:hidden` spiegelt `isTablet`); darunter
              gilt Detail-als-Seite, auf dem Desktop die Desktop-Spalte.
            */}
            {showTabletDetail && selectedControl && (
              <div
                data-tablet-detail-panel
                data-testid="tablet-detail-panel"
                className="hidden md:flex desktop:hidden min-h-0 flex-col overflow-hidden border-l border-[var(--color-border-default)] bg-[var(--color-surface-raised)] shadow-[var(--shadow-sm)] shrink-0"
                style={{ width: DETAIL_DEFAULT_WIDTH }}
              >
                <div
                  key={`${contentCatalog.catalogKey}:${selectedControl.id}`}
                  className="animate-panel-in flex min-h-0 flex-1 flex-col"
                >
                  <CatalogDetailPanel
                    catalog={contentCatalog}
                    control={selectedControl}
                    layout="tablet-panel"
                    onClose={closeDetail}
                    onNavigateToControl={navigateToControl}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {showDetailAsPage && selectedControl && (
          <CatalogDetailPage
            key={`${contentCatalog.catalogKey}:${selectedControl.id}`}
            catalog={contentCatalog}
            control={selectedControl}
            onClose={closeDetail}
            onNavigateToControl={navigateToControl}
          />
        )}
      </div>
    </>
  );
}
