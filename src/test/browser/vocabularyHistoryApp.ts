import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppShell } from '@/app/AppShell';
import { PageScroll } from '@/app/PageScroll';
import { VOCABULARY_DETAIL_ROUTE_PATTERN } from '@/app/routes';
import { VocabularyNamespacePage } from '@/features/vocabularies/VocabularyNamespacePage';
import { CatalogContext } from '@/state/CatalogContext';
import { createVocabularyCatalogState, VOCABULARY_PATH } from './vocabularyHistoryFixture';
import '@/index.css';

/** App mit echtem Browser-Verlauf für `vocabularyDeepLink.browser.test.ts`; der Framename trägt den Suchteil der Einstiegsadresse. */
globalThis.history.replaceState(null, '', `${VOCABULARY_PATH}${window.name}`);
// Statische Route statt der Routentabelle: Vitest schreibt deren Lazy-Importe auf seinen Testframe um.
const router = createBrowserRouter([{
  element: createElement(AppShell),
  children: [{
    path: VOCABULARY_DETAIL_ROUTE_PATTERN,
    element: createElement(PageScroll, null, createElement(VocabularyNamespacePage)),
  }],
}]);
createRoot(document.querySelector('#root')!).render(
  createElement(CatalogContext.Provider, { value: createVocabularyCatalogState() }, createElement(RouterProvider, { router })),
);
