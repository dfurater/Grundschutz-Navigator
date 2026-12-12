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
  title: 'Grundschutz++ Anwenderkatalog online: suchen, filtern, exportieren',
  description: 'BSI-Anforderungen nach ID oder Stichwort finden, nach MUSS, SOLLTE oder KANN filtern und als CSV exportieren. Inoffizielles Community-Projekt.',
  exampleLabel: 'Praxisbeispiel: MUSS-Anforderungen als CSV',
  example: 'Für eine Prüfung: In den Filtern eine Zielobjekt-Kategorie und das Modalverb MUSS wählen. Danach im Exportmenü die gefilterte Liste als CSV herunterladen.',
} as const;

export const PAGE_TITLES = {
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
  scopeNotFound: 'Anwendungsbereich nicht gefunden',
  verbund: 'Informationsverbund',
  verbundNotFound: 'Informationsverbund nicht gefunden',
  workspaceDocument: 'Dokument im Informationsverbund',
  workspaceDocumentNotFound: 'Dokument nicht gefunden',
} as const;
