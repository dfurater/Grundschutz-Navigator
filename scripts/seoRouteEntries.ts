import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Catalog } from '../src/domain/models.ts';
import {
  catalogDataFileName, catalogMetadataFileName, ENTRY_CATALOG_KEY, listSupportedCatalogs,
} from '../src/domain/sourceRegistry.mjs';
import {
  GSPP_CATALOG_ENTRY, HOME_OG_TITLE, PAGE_TITLES, PRODUCT_TITLE, TITLE_ID_SEPARATOR, TITLE_PARENT_SEPARATOR,
} from '../src/app/pageTitles.ts';
import { extractSeoTitleFields } from './check-seo-titles.mjs';
import { injectStartPageMarkup } from './startPagePrerender.ts';

// Die Vite-Konfiguration wird vor dem Vite-Aliashook gebündelt. Die bestehende
// Node-Brücke lädt die App-Module deshalb über ihre echten URLs und löst @/ auf.
// Vites Config-Bundler injiziert import.meta.dirname je ursprünglicher Quelldatei.
const { registerAliasHook }: { registerAliasHook(): void } = await import(
  pathToFileURL(resolve(import.meta.dirname, 'oscal-domain-bridge.mjs')).href
);
registerAliasHook();
const { parseCatalog }: typeof import('../src/adapters/oscalAdapter') = await import(
  pathToFileURL(resolve(import.meta.dirname, '../src/adapters/oscalAdapter.ts')).href
);
const { buildCatalogUrl, buildControlUrlForControl, buildGroupUrl }: typeof import('../src/app/routes') = await import(
  pathToFileURL(resolve(import.meta.dirname, '../src/app/routes.ts')).href
);
const { controlDisplayId, groupDisplayId }: typeof import('../src/domain/identifierDisplay') = await import(
  pathToFileURL(resolve(import.meta.dirname, '../src/domain/identifierDisplay.ts')).href
);

/** Gemeinsamer Vertrag der festen SEO-Einstiege und ihrer inhaltsbezogenen Titel. */
export const STATIC_CONTENT_TITLES = {
  '/suche': PAGE_TITLES.search,
  '/vokabular': PAGE_TITLES.vocabularies,
  '/about': PAGE_TITLES.about,
  '/datenschutz': PAGE_TITLES.privacy,
  '/impressum': PAGE_TITLES.imprint,
  '/lizenzen': PAGE_TITLES.licenses,
} as const;

/** Meta-Description und statischer Einleitungstext je fester Inhaltsroute. */
const STATIC_CONTENT_DESCRIPTIONS: Record<keyof typeof STATIC_CONTENT_TITLES, string> = {
  '/suche': 'Anforderungen der BSI-Grundschutz++-Kataloge im Grundschutz++ Navigator durchsuchen.',
  '/vokabular': 'Übersicht der Vokabulare, mit denen die Grundschutz++-Kataloge ihre Anforderungen einordnen.',
  '/about': 'Über den Grundschutz++ Navigator: Zweck, Datenquelle, Integritätsnachweis und Herkunft der ausgelieferten BSI-Kataloge.',
  '/datenschutz': 'Datenschutzerklärung des Grundschutz++ Navigators mit Angaben zur Verarbeitung und zu Ihren Rechten nach DSGVO.',
  '/impressum': 'Impressum des Grundschutz++ Navigators mit den Angaben nach § 5 DDG.',
  '/lizenzen': 'Lizenzen des Grundschutz++ Navigators und der ausgelieferten Inhalte, darunter der Kataloge des BSI.',
};

// Obergrenze für die aus Anforderungstexten erzeugten Snippets.
const MAX_DESCRIPTION_LENGTH = 160;

/**
 * Einzeiliger Beschreibungstext aus dem Anforderungstext einer Kontrolle. U+2014 wird zu U+2013, weil der
 * Titelvertrag (`check-seo-titles.mjs`) den Gedankenstrich in Meta-Texten verbietet.
 */
function descriptionText(prose: string): string {
  const text = prose.replaceAll('\u2014', '\u2013').replaceAll(/\s+/g, ' ').trim();
  if (text.length <= MAX_DESCRIPTION_LENGTH) return text;
  const cut = text.slice(0, MAX_DESCRIPTION_LENGTH - 1);
  return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length) + '…';
}

interface SeoRouteLink {
  readonly path: string;
  readonly label: string;
}

export interface SeoRouteMetadata {
  readonly path: string;
  readonly title: string;
  /** Meta-Description und Einleitungstext; ohne Angabe bleibt die Beschreibung der Vorlage. */
  readonly description?: string;
  /** Normale HTML-Links im statischen Inhalt, damit Crawler die Einstiege ohne JavaScript finden. */
  readonly links?: readonly SeoRouteLink[];
  /**
   * Chunk der Seite dieses Einstiegs, relativ zum Ausgabeverzeichnis
   * (`assets/<Name>.js`). Der Einstieg erhält dafür ein `modulepreload`, damit der
   * Browser den Chunk parallel zum Hauptchunk lädt (GSPP-506).
   */
  readonly modulePreload?: string;
}

// Nur erzeugte Chunk-Dateien: Der Wert fließt in ein HTML-Attribut und eine URL.
const MODULE_PRELOAD_PATH = /^assets\/[A-Za-z0-9._-]+\.js$/;

/** Nur registry-benannte öffentliche Dateien; Hashprüfung vor der Domain-Projektion. */
export function loadPublicSeoCatalogs(dataDir: string): Catalog[] {
  return listSupportedCatalogs().map(entry => {
    const catalogKey = entry.catalogKey;
    if (!catalogKey) throw new Error('Supported SEO catalog is missing its catalogKey');
    const bytes = readFileSync(resolve(dataDir, catalogDataFileName(entry)));
    const metadata = JSON.parse(
      readFileSync(resolve(dataDir, catalogMetadataFileName(entry)), 'utf8'),
    ) as { integrity?: { sha256?: unknown } } | null;
    const expectedHash = metadata?.integrity?.sha256;
    if (
      typeof expectedHash !== 'string' ||
      createHash('sha256').update(bytes).digest('hex') !== expectedHash
    ) {
      throw new Error('SEO catalog integrity check failed for ' + catalogKey);
    }
    const document = JSON.parse(bytes.toString('utf8')) as { catalog?: unknown } | null;
    return parseCatalog(document?.catalog, { catalogKey });
  });
}

/** Gleiche Catalog-Projektion und URL-Builder wie die App; kein zweiter OSCAL-Reader. */
export function listSeoRouteMetadata(
  catalogs: readonly Catalog[],
  modulePreloads: ReadonlyMap<string, string> = new Map(),
): SeoRouteMetadata[] {
  const staticEntries = (Object.keys(STATIC_CONTENT_TITLES) as (keyof typeof STATIC_CONTENT_TITLES)[]).map(path => {
    const entry = { path, title: STATIC_CONTENT_TITLES[path], description: STATIC_CONTENT_DESCRIPTIONS[path] };
    const modulePreload = modulePreloads.get(path);
    return modulePreload === undefined ? entry : { ...entry, modulePreload };
  });
  const homeLinks: SeoRouteLink[] = [
    ...catalogs.map(catalog => ({ path: buildCatalogUrl(catalog.catalogKey), label: catalog.metadata.title })),
    ...staticEntries.map(entry => ({ path: entry.path, label: entry.title })),
  ];
  const supportedKeys = new Set(listSupportedCatalogs().map(entry => entry.catalogKey));
  return [
    { path: '/', title: HOME_OG_TITLE, links: homeLinks },
    ...staticEntries,
    ...catalogs.flatMap(catalog => {
      if (!supportedKeys.has(catalog.catalogKey)) {
        throw new Error('SEO catalog is not supported for public delivery');
      }
      return listCatalogSeoEntries(catalog);
    }),
  ];
}

/**
 * OSCAL beschreibt `label` als lesbares Label und nennt dort keine Eindeutigkeit. Liste, CSV-Referenzen und
 * Bereichsadressen nennen Controls und Gruppen aber über die Anzeigekennung; mehrdeutige Kennungen gehen
 * deshalb nicht in Auslieferung.
 * Quelle: https://github.com/usnistgov/OSCAL/blob/v1.2.3/src/metaschema/shared-constraints/allowed-values-control-group-property-name.ent
 */
function assertUnambiguousDisplayIds(catalog: Catalog): void {
  const controlIds = catalog.controls.map(controlDisplayId);
  const groups = catalog.practices.flatMap(practice => [practice, ...practice.topics]);
  // Anzeigekennung und ID einer Gruppe sind beide Adressen und teilen sich deshalb einen Adressraum.
  const groupAddresses = groups.flatMap(group => [...new Set([groupDisplayId(group), group.id])])
    .filter(address => address !== undefined);
  if (new Set(controlIds).size !== controlIds.length || new Set(groupAddresses).size !== groupAddresses.length) {
    throw new Error('Display identifier collision in catalog ' + catalog.catalogKey);
  }
}

function listCatalogSeoEntries(catalog: Catalog): SeoRouteMetadata[] {
  assertUnambiguousDisplayIds(catalog);
  const catalogTitle = catalog.metadata.title;
  const path = buildCatalogUrl(catalog.catalogKey);
  const entries: SeoRouteMetadata[] = [catalog.catalogKey === ENTRY_CATALOG_KEY ? {
    path,
    title: GSPP_CATALOG_ENTRY.title,
    description: GSPP_CATALOG_ENTRY.description,
  } : {
    path,
    title: catalogTitle,
    description: catalogTitle + ': Anforderungen nach Praktiken und Themen durchsuchen, filtern und exportieren. Kein Angebot des BSI.',
  }];
  for (const practice of catalog.practices) {
    for (const group of [practice, ...practice.topics]) {
      const groupId = groupDisplayId(group);
      if (groupId) {
        const context = group === practice ? 'Praktik in ' : 'Thema in der Praktik ' + practice.title + ' · ';
        entries.push({
          path: buildGroupUrl(catalog.catalogKey, groupId),
          title: group.title + TITLE_PARENT_SEPARATOR + catalogTitle,
          description: group.title + ' (' + context + catalogTitle + '): Anforderungen durchsuchen, filtern und exportieren.',
        });
      }
    }
  }
  for (const control of catalog.controls) {
    const label = controlDisplayId(control) + TITLE_ID_SEPARATOR + control.title;
    entries.push({
      path: buildControlUrlForControl(catalog.catalogKey, control),
      title: label + TITLE_PARENT_SEPARATOR + catalogTitle,
      description: control.statement.trim() ? descriptionText(control.statement) : label + ' (' + catalogTitle + ')',
    });
  }
  return entries;
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

type MetaKey = 'og:title' | 'og:url' | 'og:image' | 'twitter:image' | 'description';

function replaceMetaTag(html: string, property: MetaKey, value: string): string {
  // Open Graph nutzt `property`, die übrigen Meta-Tags nutzen `name`.
  const attribute = property.startsWith('og:') ? 'property' : 'name';
  const tags = (html.match(/<meta\b[^>]*>/gi) ?? []).filter(
    tag => tag.includes(attribute + '="' + property + '"') || tag.includes(attribute + "='" + property + "'"),
  );
  if (tags.length !== 1) throw new Error('Expected exactly one ' + property + ' meta tag');
  const replacement = '<meta ' + attribute + '="' + property + '" content="' + escapeAttribute(value) + '" />';
  return html.replace(tags[0], () => replacement);
}

function addHeadLink(html: string, rel: 'modulepreload' | 'canonical', href: string): string {
  const closings = html.match(/<\/head>/gi) ?? [];
  if (closings.length !== 1) throw new Error('Expected exactly one </head> tag');
  return html.replace(/<\/head>/i, () => '  <link rel="' + rel + '" href="' + escapeAttribute(href) + '" />\n  </head>');
}

// Ein wiederholter Build liest die bereits geschriebene Startseite als Vorlage; deshalb ersetzen statt anhängen.
function setCanonical(html: string, href: string): string {
  const links = html.match(/<link rel="canonical"[^>]*>/g) ?? [];
  if (links.length > 1) throw new Error('Expected at most one canonical link');
  if (links.length === 0) return addHeadLink(html, 'canonical', href);
  return html.replace(/<link rel="canonical"[^>]*>/, () => '<link rel="canonical" href="' + escapeAttribute(href) + '" />');
}

function replaceTitle(html: string, title: string): string {
  const titles = html.match(/<title\b[^>]*>[^<]*<\/title>/gi) ?? [];
  if (titles.length !== 1) throw new Error('Expected exactly one <title> tag');
  return html.replace(/(<title\b[^>]*>)[^<]*(<\/title>)/i, (_, open: string, close: string) => open + escapeAttribute(title) + close);
}

/** Lesbarer Einstieg ohne JavaScript; `createRoot(...).render` ersetzt ihn beim App-Start. */
function renderStaticContent(
  html: string,
  entry: SeoRouteMetadata,
  base: URL,
  startPageMarkup?: string,
): string {
  const links = (entry.links ?? []).map(link =>
    '<li><a href="' + escapeAttribute(new URL(routeUrl(link.path, base)).pathname) + '">' + escapeAttribute(link.label) + '</a></li>');
  const linkList = links.length === 0 ? '' : '<ul data-sitemap-links>' + links.join('') + '</ul>';
  if (startPageMarkup !== undefined) return injectStartPageMarkup(html, startPageMarkup, linkList);

  const isHome = entry.path === '/';
  const heading = isHome ? PRODUCT_TITLE : entry.title;
  const description = isHome ? extractSeoTitleFields(html).description : entry.description;
  const content = '<main><h1>' + escapeAttribute(heading) + '</h1>'
    + (description === undefined ? '' : '<p>' + escapeAttribute(description) + '</p>')
    + linkList + '</main>';
  return injectStartPageMarkup(html, content);
}

function outputPath(outDir: string, route: string): string {
  if (route === '/') return resolve(outDir, 'index.html');
  if (!route.startsWith('/') || route.includes('?') || route.includes('#')) {
    throw new Error('Unsafe SEO route');
  }
  const segments = route.slice(1).split('/').map(segment => decodeURIComponent(segment));
  for (const segment of segments) {
    if (
      !segment || segment === '.' || segment === '..' ||
      segment.includes('/') || segment.includes('\\') ||
      [...segment].some(character => character.codePointAt(0)! < 32)
    ) {
      throw new Error('Unsafe SEO route segment');
    }
  }
  const target = resolve(outDir, ...segments, 'index.html');
  if (!target.startsWith(outDir + sep)) throw new Error('SEO output path escapes the build directory');
  return target;
}

function pathKey(path: string): string {
  // Auch auf macOS dürfen sich zwei öffentliche URLs keine Ausgabedatei teilen.
  return path.normalize('NFC').toLowerCase();
}

function assertExistingPath(outDir: string, target: string): void {
  const paths = [outDir];
  for (const segment of relative(outDir, target).split(sep)) {
    paths.push(resolve(paths.at(-1)!, segment));
  }
  for (const path of paths) {
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error('SEO output path contains a symlink');
    if (path !== target && !stat.isDirectory()) throw new Error('SEO output path collision');
    if (path === target && !stat.isFile()) throw new Error('SEO output path collision');
  }
}

function canonicalBaseUrl(baseUrl: string): URL {
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' || base.search || base.hash || !base.pathname.endsWith('/')) {
    throw new Error('Invalid canonical SEO base URL');
  }
  return base;
}

/** Vorschaubild im Ausgabeverzeichnis; seine URL folgt derselben Basis wie `og:url`. */
const OG_IMAGE_FILE = 'og-image.png';

function routeUrl(path: string, base: URL): string {
  return new URL(path === '/' ? '' : path.slice(1) + '/', base).href;
}

const JSON_LD_OPEN = '<script type="application/ld+json" data-seo-jsonld>';
const CATALOG_ROOTS = new Set(listSupportedCatalogs().flatMap(
  entry => entry.catalogKey ? [buildCatalogUrl(entry.catalogKey)] : [],
));

function addStructuredData(html: string, entry: SeoRouteMetadata, base: URL, url: string): string {
  if (entry.path !== '/' && !CATALOG_ROOTS.has(entry.path)) return html;
  const website = { '@id': base.href + '#website' };
  const context = { '@context': 'https://schema.org' };
  const data = entry.path === '/' ? {
    ...context,
    '@graph': [
      { '@type': 'WebSite', ...website, name: PRODUCT_TITLE, url },
      {
        '@type': 'WebApplication', '@id': base.href + '#application', name: PRODUCT_TITLE, url,
        description: 'BSI-Anwenderkatalog durchsuchen, filtern und exportieren. Kein Angebot des BSI.',
        applicationCategory: 'SecurityApplication',
      },
    ],
  } : {
    ...context, '@type': 'WebPage', '@id': url, url, name: entry.title, description: entry.description, isPartOf: website,
  };
  const json = JSON.stringify(data).replaceAll('<', String.raw`\u003c`);
  return html.replace(/<\/head>/i, () => JSON_LD_OPEN + json + '</script></head>');
}

/** Gemeinsamer HTML-Kopf für Routeneinstieg und Startseiten-Fallback. */
function renderRouteHead(template: string, entry: SeoRouteMetadata, base: URL, url: string): string {
  if (!entry.title.trim()) throw new Error('SEO title must not be empty');
  const image = new URL(OG_IMAGE_FILE, base).href;
  const isHome = entry.path === '/';
  const routeTemplate = template.replaceAll(
    / data-subpage-font-preload(?: media="not all")?/g,
    isHome ? ' data-subpage-font-preload media="not all"' : ' data-subpage-font-preload',
  );
  let html = replaceMetaTag(replaceMetaTag(routeTemplate, 'og:title', entry.title), 'og:url', url);
  html = replaceMetaTag(replaceMetaTag(html, 'og:image', image), 'twitter:image', image);
  html = replaceTitle(html, (isHome ? PAGE_TITLES.home : entry.title) + TITLE_PARENT_SEPARATOR + PRODUCT_TITLE);
  if (!isHome && entry.description !== undefined) html = replaceMetaTag(html, 'description', entry.description);
  html = setCanonical(html, url);
  if (entry.modulePreload === undefined) return html;
  if (!MODULE_PRELOAD_PATH.test(entry.modulePreload)) throw new Error('Unsafe module preload path');
  // Die Deployment-Basis steckt im kanonischen Basispfad (`resolveDeploymentBase()`).
  return addHeadLink(html, 'modulepreload', base.pathname + entry.modulePreload);
}

function readSeoTemplate(root: string): string {
  const indexPath = resolve(root, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error('Cannot create static route entries without build output at ' + indexPath);
  }
  assertExistingPath(root, indexPath);
  const source = readFileSync(indexPath, 'utf8');
  const indexHtml = source.replace(/<script type="application\/ld\+json" data-seo-jsonld>[^<]*<\/script>/, '');
  if (/<script\b[^>]*(?:application\/ld\+json|data-seo-jsonld)/i.test(indexHtml)) {
    throw new Error('Unexpected or duplicate JSON-LD script');
  }
  // Das generierte statische <main> enthält kein <div>; bei Wiederholung wird es vollständig entfernt.
  const roots = indexHtml.match(/<div id="root">(?:<main>.*?<\/main>)?<\/div>/gs) ?? [];
  if (roots.length !== 1) throw new Error('Expected exactly one <div id="root">');
  return indexHtml.replace(roots[0], '<div id="root"></div>');
}

/** Alle HTML-Köpfe und Pfade vorbereiten und prüfen, bevor die erste Datei entsteht. */
export function writeSeoRouteEntries(
  outDir: string,
  entries: readonly SeoRouteMetadata[],
  baseUrl: string,
  startPageMarkup?: string,
): void {
  const root = resolve(outDir);
  const template = readSeoTemplate(root);
  const files = new Map<string, { path: string; html: string }>();
  const base = canonicalBaseUrl(baseUrl);
  for (const entry of entries) {
    const path = outputPath(root, entry.path);
    const key = pathKey(path);
    if (files.has(key)) throw new Error('SEO output path collision');
    const url = routeUrl(entry.path, base);
    let html = renderRouteHead(template, entry, base, url);
    const isHome = entry.path === '/';
    if (isHome) {
      const fallbackPath = resolve(root, '404.html');
      const fallback = replaceTitle(html, PRODUCT_TITLE);
      files.set(pathKey(fallbackPath), { path: fallbackPath, html: fallback });
    }
    html = addStructuredData(html, entry, base, url);
    files.set(key, { path, html: renderStaticContent(html, entry, base, isHome ? startPageMarkup : undefined) });
  }
  for (const { path } of files.values()) {
    assertExistingPath(root, path);
    for (let parent = dirname(path); parent !== root; parent = dirname(parent)) {
      if (files.has(pathKey(parent))) throw new Error('SEO output path collision');
    }
  }
  for (const { path, html } of files.values()) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, html, 'utf8');
  }
}
