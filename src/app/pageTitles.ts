/**
 * Einzige Quelle der Wahrheit für feste Seitentitel (GSPP-202).
 *
 * Dynamische Titel — Katalogname, Gruppen- und Kontrolltitel, Vokabularname —
 * entstehen in den Seitenkomponenten aus aufgelösten Domain-Daten. Feste Titel
 * dagegen stehen genau hier, damit Routendefinition und Seitenkomponente
 * denselben String verwenden statt ihn parallel zu pflegen.
 */
// Gemeinsame Trenner für Browser- und Open-Graph-Titel.
export const TITLE_ID_SEPARATOR = ': ';
export const TITLE_PARENT_SEPARATOR = ' | ';

export const PRODUCT_TITLE = 'Grundschutz++ Navigator';

// `og:title` der Startseite; der Produktname steht in `og:site_name`.
export const HOME_OG_TITLE = 'BSI-Anwenderkatalog Grundschutz++ durchsuchen, filtern und exportieren';

// Nur für den öffentlichen Einstieg /katalog/gspp/, nicht für Detail-URLs.
export const GSPP_CATALOG_ENTRY = {
  title: 'Anwenderkatalog Grundschutz++ online: suchen, filtern, exportieren',
  description: 'BSI-Anforderungen nach ID oder Stichwort finden, nach MUSS, SOLLTE oder KANN filtern und als CSV exportieren. Inoffizielles Community-Projekt.',
} as const;

export const PAGE_TITLES = {
  home: 'BSI-Anwenderkatalog durchsuchen, filtern, exportieren',
  search: 'Suche',
  vocabularies: 'Vokabulare',
  vocabularyUnavailable: 'Vokabular nicht verfügbar',
  catalog: 'Katalog',
  catalogTargetNotFound: 'Katalogziel nicht gefunden',
  about: 'Über das Projekt',
  privacy: 'Datenschutz',
  imprint: 'Impressum',
  licenses: 'Lizenzen',
  notFound: 'Seite nicht gefunden',
  workspace: 'Arbeitsbereich',
  scope: 'Anwendungsbereich',
  scopeFoundations: 'Gemeinsame Grundlagen',
  scopeOrder: 'Reihenfolge der Prozesse',
  scopeNotFound: 'Anwendungsbereich nicht gefunden',
  verbund: 'Informationsverbund',
  verbundNotFound: 'Informationsverbund nicht gefunden',
  workspaceDocument: 'Dokument im Informationsverbund',
  workspaceDocumentNotFound: 'Dokument nicht gefunden',
} as const;
