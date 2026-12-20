import { screen } from '@testing-library/react';
import { AppShell } from '@/app/AppShell';
import type { CatalogState, LoadedCatalogState } from '@/domain/models';
import type { CatalogKey } from '@/domain/sourceRegistry';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import type { WorkspacePort } from '@/state/workspaceVerbundView';
import { ok } from '@/test/fakeWorkspacePort';
import { catalogCollectionDefaults } from '@/test/catalogState';
import { renderAppShell } from '@/test/renderAppShell';

/** Katalogzustand ohne geladenen Katalog; Arbeitsbereichstests brauchen nur die Shell. */
export const EMPTY_CATALOG_STATE = {
  ...catalogCollectionDefaults(),
  catalogDocument: null,
  catalog: null,
  provenance: null,
  verification: null,
  loading: false,
  error: null,
  vocabularyRegistry: null,
  vocabularyProvenance: null,
  vocabularyVerification: null,
} as CatalogState;

/** Manifest-Commit des ausgelieferten Test-Katalogs `gspp`. */
export const TEST_CATALOG_COMMIT = '088a667621cf62632dfc729ed541e4ded7ef932f';

/** Katalogzustand mit geladenem `gspp`-Katalog; `valid` ist das Ergebnis der Hashprüfung. */
export function withLoadedCatalog(valid: boolean, sourceCommit = TEST_CATALOG_COMMIT): CatalogState {
  const loaded = {
    catalogKey: 'gspp',
    catalogDocument: { source: makeSchemaValidOscalDocument('catalog', '1.1.3') },
    verification: { valid, sourceCommit },
  } as unknown as LoadedCatalogState;
  return { ...EMPTY_CATALOG_STATE, catalogs: new Map<CatalogKey, LoadedCatalogState>([['gspp', loaded]]) };
}

/** Shell mit echtem `WorkspaceProvider` und echter Routentabelle für Router-Tests des Bereichs Informationsverbünde. */
/** `catalogs` als Funktion liest bei jedem `rerenderApp()` den aktuellen Katalogzustand. */
export function renderWorkspaceArea(path: string, catalogs: CatalogState | (() => CatalogState) = EMPTY_CATALOG_STATE) {
  return renderAppShell([path], {
    shell: () => (
      <CatalogContext.Provider value={typeof catalogs === 'function' ? catalogs() : catalogs}>
        <WorkspaceProvider><AppShell /></WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
}

/** Shell wie `renderWorkspaceArea`, aber mit `port` als Speicher (etwa einem verzögerten oder scheiternden `fakePort`). */
export function renderWorkspaceWithPort(port: WorkspacePort, path: string) {
  return renderAppShell([path], {
    shell: () => (
      <CatalogContext.Provider value={EMPTY_CATALOG_STATE}>
        <WorkspaceProvider open={() => ok(port)}><AppShell /></WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
}

export function mainLandmark(): HTMLElement {
  return screen.getByRole('main');
}
