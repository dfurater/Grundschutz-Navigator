import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCatalog } from '../src/adapters/oscalAdapter';
import { HOME_OG_TITLE } from '../src/app/pageTitles';
import type { CatalogKey } from '../src/domain/sourceRegistry';
import { catalogDataFileName, catalogMetadataFileName, ENTRY_CATALOG_KEY, listSupportedCatalogs } from '../src/domain/sourceRegistry.mjs';
import {
  STATIC_CONTENT_TITLES, listSeoRouteMetadata, loadPublicSeoCatalogs, writeSeoRouteEntries,
} from './seoRouteEntries';

/** Ein ausgelieferter Katalog neben dem Einstiegskatalog, aus dem realen Register. */
const SECOND_SUPPORTED_CATALOG = listSupportedCatalogs().find(entry => entry.entryCatalog !== true)!;
const SECOND_CATALOG_KEY = SECOND_SUPPORTED_CATALOG.catalogKey as CatalogKey;

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string) => { window: { document: Document; DOMParser: typeof DOMParser; close(): void } };
};
const BASE_URL = 'https://gspp-navigator.furater.com/';
const HTML = '<!doctype html><html><head><meta property="og:title" content="Grundschutz++ Navigator" /><meta property="og:url" content="' + BASE_URL + '" /><meta name="description" content="Template description" /><meta property="og:description" content="Keep this" /><meta property="og:image:alt" content="Preview" /><meta property="og:image" content="' + BASE_URL + 'og-image.png" /><meta name="twitter:image" content="' + BASE_URL + 'og-image.png" /><meta http-equiv="Content-Security-Policy" content="default-src &apos;self&apos;" /><title data-page-title-fallback>Grundschutz++ Navigator</title></head><body><div id="root"></div><script type="module" src="/assets/app.js"></script></body></html>';
const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempDir(html: string | null = HTML) {
  const directory = mkdtempSync(join(tmpdir(), 'gspp-seo-'));
  directories.push(directory);
  if (html !== null) writeFileSync(join(directory, 'index.html'), html);
  return directory;
}

function rawCatalog(title = 'Catalog', groupId: string | undefined = 'GC') {
  return {
    uuid: 'synthetic-public-catalog',
    metadata: { title, 'last-modified': '2026-10-01T00:00:00Z', version: 'test', 'oscal-version': '1.1.3' },
    controls: [{ id: 'ROOT.1', title: 'Root control', props: [{ name: 'alt-identifier', value: 'root-control' }] }],
    groups: [{
      ...(groupId === undefined ? {} : { id: groupId }),
      title: 'Governance',
      groups: [{ id: 'GC.1', title: 'Foundations', controls: [{ id: 'GC.1.1', title: 'ISMS', props: [{ name: 'alt-identifier', value: 'control-uuid' }] }] }],
    }],
  };
}
function catalog(catalogKey: CatalogKey = ENTRY_CATALOG_KEY, title = 'Catalog') {
  return parseCatalog(rawCatalog(title), { catalogKey });
}
function routeHtmlFile(route: string): string {
  return route === '/'
    ? 'index.html'
    : join(...route.slice(1).split('/').map(segment => decodeURIComponent(segment)), 'index.html');
}
function metadata(html: string) {
  const { window } = new JSDOM(html);
  try {
    const title = window.document.querySelectorAll('meta[property="og:title"]');
    const url = window.document.querySelectorAll('meta[property="og:url"]');
    expect(title).toHaveLength(1);
    expect(url).toHaveLength(1);
    return { title: title[0].getAttribute('content'), url: url[0].getAttribute('content') };
  } finally {
    window.close();
  }
}

describe('listSeoRouteMetadata', () => {
  it('uses the shared fixed labels and resolved catalog, practice, topic and control titles', () => {
    const entries = listSeoRouteMetadata([catalog()]);
    const entry = (path: string, title: string, description?: string) =>
      expect.objectContaining(description === undefined ? { path, title } : { path, title, description });
    expect(entries).toContainEqual(entry('/', HOME_OG_TITLE));
    for (const [path, title] of Object.entries(STATIC_CONTENT_TITLES)) {
      expect(entries).toContainEqual(entry(path, title));
    }
    expect(entries).toContainEqual(expect.objectContaining({
      path: '/katalog/gspp',
      title: 'Anwenderkatalog Grundschutz++ online: suchen, filtern, exportieren',
      description: expect.stringContaining('nach MUSS, SOLLTE oder KANN filtern'),
    }));
    expect(entries).toContainEqual(entry('/katalog/gspp/GC', 'Governance | Catalog', 'Governance (Praktik in Catalog): Anforderungen durchsuchen, filtern und exportieren.'));
    expect(entries).toContainEqual(entry('/katalog/gspp/GC.1', 'Foundations | Catalog', 'Foundations (Thema in der Praktik Governance · Catalog): Anforderungen durchsuchen, filtern und exportieren.'));
    expect(entries).toContainEqual(entry('/katalog/gspp/kontrolle/control-uuid', 'GC.1.1: ISMS | Catalog', 'GC.1.1: ISMS (Catalog)'));
    expect(entries).toContainEqual(entry('/katalog/gspp/kontrolle/root-control', 'ROOT.1: Root control | Catalog'));
    expect(entries[0].links).toEqual([
      { path: '/katalog/gspp', label: 'Catalog' },
      ...Object.entries(STATIC_CONTENT_TITLES).map(([path, label]) => ({ path, label })),
    ]);
  });

  it('titles a control with its label instead of its id', () => {
    const raw = rawCatalog();
    raw.controls[0].props.push({ name: 'label', value: 'GC.9.9' });
    expect(listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY })])).toContainEqual(
      expect.objectContaining({ path: '/katalog/gspp/kontrolle/root-control', title: 'GC.9.9: Root control | Catalog' }),
    );
  });

  it('addresses a group with a UUID-based id through its label', () => {
    const raw = rawCatalog('Catalog', '_02088622-a3be-4b30-977a-6a2d020760d6');
    Object.assign(raw.groups[0], { props: [{ name: 'label', value: 'ARCH' }] });
    const paths = listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY })]).map(entry => entry.path);
    expect(paths).toContain('/katalog/gspp/ARCH');
    expect(paths.join()).not.toContain('02088622');
  });

  it('uses a dedicated title and a single self-canonical on the Grundschutz++ catalog entry', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, listSeoRouteMetadata([catalog(), catalog(SECOND_CATALOG_KEY, 'Anderer Katalog')]), BASE_URL);
    const root = readFileSync(join(directory, 'katalog/gspp/index.html'), 'utf8');
    const other = readFileSync(join(directory, 'katalog', SECOND_CATALOG_KEY, 'index.html'), 'utf8');
    const title = 'Anwenderkatalog Grundschutz++ online: suchen, filtern, exportieren';
    expect(root).toContain(`<title data-page-title-fallback>${title} | Grundschutz++ Navigator</title>`);
    expect(metadata(root).title).toBe(title);
    expect(root).toContain(`<h1>${title}</h1>`);
    expect(root.match(/rel="canonical"/g)).toHaveLength(1);
    expect(root).toContain('rel="canonical" href="' + BASE_URL + 'katalog/gspp/"');
    expect(other).toContain('<title data-page-title-fallback>Anderer Katalog | Grundschutz++ Navigator</title>');
  });

  it('uses the practice title to distinguish descriptions of topics with the same title', () => {
    const raw = rawCatalog();
    const secondPractice = structuredClone(raw.groups[0]);
    secondPractice.id = 'BC';
    secondPractice.title = 'Business Continuity';
    secondPractice.groups[0].id = 'BC.1';
    secondPractice.groups[0].controls = [];
    raw.groups.push(secondPractice);
    const entries = listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY })]);
    const first = entries.find(entry => entry.path === '/katalog/gspp/GC.1')?.description;
    const second = entries.find(entry => entry.path === '/katalog/gspp/BC.1')?.description;

    expect(first).toContain('Governance');
    expect(second).toContain('Business Continuity');
    expect(first).not.toBe(second);
  });

  it('uses the control statement as a single-line description without em dash and cuts it at a word boundary', () => {
    const raw = rawCatalog();
    const statement = (text: string) => [{ id: 'GC.1.1_smt', name: 'statement', prose: text }];
    Object.assign(raw.groups[0].groups[0].controls[0], { parts: statement('Die  Institution\nMUSS ein ISMS \u2014 betreiben.') });
    Object.assign(raw.controls[0], { parts: statement('Wort '.repeat(60)) });
    const entries = listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY })]);
    const description = (path: string) => entries.find(entry => entry.path === path)?.description;
    expect(description('/katalog/gspp/kontrolle/control-uuid')).toBe('Die Institution MUSS ein ISMS \u2013 betreiben.');
    const long = description('/katalog/gspp/kontrolle/root-control')!;
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long).toMatch(/^(Wort )+Wort…$/);
  });

  it('keeps identical control IDs and alternate identifiers scoped to each catalog', () => {
    const entries = listSeoRouteMetadata([catalog('gspp', 'One'), catalog(SECOND_CATALOG_KEY, 'Two')]);
    expect(entries).toContainEqual(expect.objectContaining({ path: '/katalog/gspp/kontrolle/control-uuid', title: 'GC.1.1: ISMS | One' }));
    expect(entries).toContainEqual(expect.objectContaining({ path: `/katalog/${SECOND_CATALOG_KEY}/kontrolle/control-uuid`, title: 'GC.1.1: ISMS | Two' }));
  });

  it('skips unaddressable groups while preserving their addressable topics and controls', () => {
    const raw = rawCatalog();
    delete raw.groups[0].id;
    const entries = listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY })]);
    expect(entries.some(entry => entry.path === '/katalog/gspp/undefined')).toBe(false);
    expect(entries.some(entry => entry.path === '/katalog/gspp/GC.1')).toBe(true);
    expect(entries.some(entry => entry.path.endsWith('/kontrolle/control-uuid'))).toBe(true);
  });

  it('rejects catalogs outside the published supported registry', () => {
    expect(() => listSeoRouteMetadata([catalog('mindeststandard-tls')])).toThrow(/supported/i);
  });
});

describe('loadPublicSeoCatalogs', () => {
  function prepareData() {
    const directory = tempDir(null);
    for (const entry of listSupportedCatalogs()) {
      const bytes = JSON.stringify({ catalog: rawCatalog(entry.title) });
      writeFileSync(join(directory, catalogDataFileName(entry)), bytes);
      writeFileSync(join(directory, catalogMetadataFileName(entry)), JSON.stringify({
        integrity: { sha256: createHash('sha256').update(bytes).digest('hex') },
      }));
    }
    writeFileSync(join(directory, 'private-import.json'), 'invalid private document');
    return directory;
  }

  it('loads exactly the public registry artifacts and reuses the catalog projection', () => {
    const result = loadPublicSeoCatalogs(prepareData());
    expect(result.map(item => item.catalogKey)).toEqual(listSupportedCatalogs().map(entry => entry.catalogKey));
    expect(result[0].controlsByAltIdentifier.get('control-uuid')?.id).toBe('GC.1.1');
  });

  it('fails on missing supported artifacts', () => {
    const directory = prepareData();
    rmSync(join(directory, catalogDataFileName(SECOND_SUPPORTED_CATALOG)));
    expect(() => loadPublicSeoCatalogs(directory)).toThrow();
  });

  it('rejects modified catalog bytes before publishing their titles', () => {
    const directory = prepareData();
    writeFileSync(join(directory, 'catalog.json'), JSON.stringify({ catalog: rawCatalog('Tampered') }));
    expect(() => loadPublicSeoCatalogs(directory)).toThrow(/integrity/i);
  });

  it('rejects an unresolvable catalog root even with a matching byte hash', () => {
    const directory = prepareData();
    const bytes = JSON.stringify({ catalog: {} });
    writeFileSync(join(directory, 'catalog.json'), bytes);
    writeFileSync(join(directory, 'catalog-metadata.json'), JSON.stringify({ integrity: { sha256: createHash('sha256').update(bytes).digest('hex') } }));
    expect(() => loadPublicSeoCatalogs(directory)).toThrow(/Invalid OSCAL catalog/);
  });
});

describe('writeSeoRouteEntries', () => {
  it.each([BASE_URL, BASE_URL + 'preview/'])('changes only the route-specific head tags and root content for all route types under %s', base => {
    const directory = tempDir();
    const entries = listSeoRouteMetadata([catalog()]);
    writeSeoRouteEntries(directory, entries, base);
    const withoutRouteParts = (value: string) => value
      .replace(/<meta property="og:(title|url)"[^>]*>/g, '')
      .replace(/<meta name="description"[^>]*>/, '')
      .replace(/<script type="application\/ld\+json" data-seo-jsonld>[^<]*<\/script>/, '')
      .replace(/<title\b[^>]*>[^<]*<\/title>/, '')
      .replace(/\s*<link rel="canonical"[^>]*>\n {2}/, '')
      .replace(/<div id="root">.*?<\/div>/s, '');
    for (const entry of entries) {
      const file = routeHtmlFile(entry.path);
      const html = readFileSync(join(directory, file), 'utf8');
      const url = base + (entry.path === '/' ? '' : entry.path.slice(1) + '/');
      expect(metadata(html)).toEqual({ title: entry.title, url });
      expect(withoutRouteParts(html)).toBe(withoutRouteParts(HTML.replaceAll(BASE_URL + 'og-image.png', base + 'og-image.png')));
      const { window } = new JSDOM(html);
      try {
        const head = window.document.head;
        expect([...head.querySelectorAll('link[rel="canonical"]')].map(link => link.getAttribute('href'))).toEqual([url]);
        expect(head.querySelector('title')?.textContent).toBe(entry.path === '/' ? 'BSI-Anwenderkatalog durchsuchen, filtern, exportieren | Grundschutz++ Navigator' : entry.title + ' | Grundschutz++ Navigator');
        expect(head.querySelector('title')?.hasAttribute('data-page-title-fallback')).toBe(true);
        expect(head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe((entry.path === '/' ? 'Template description' : entry.description));
        expect(window.document.querySelector('#root h1')?.textContent).toBe(entry.path === '/' ? 'Grundschutz++ Navigator' : entry.title);
      } finally {
        window.close();
      }
    }
    const home = new JSDOM(readFileSync(join(directory, 'index.html'), 'utf8')).window;
    expect([...home.document.querySelectorAll('#root a')].map(link => link.getAttribute('href')))
      .toContain(new URL(base).pathname + 'katalog/gspp/');
    home.close();
    expect(existsSync(join(directory, 'katalog/gspp/unknown/index.html'))).toBe(false);
    expect(existsSync(join(directory, 'katalog/unknown/index.html'))).toBe(false);
    expect(metadata(readFileSync(join(directory, 'index.html'), 'utf8'))).toEqual({ title: HOME_OG_TITLE, url: base });
  });

  it('uses the template description as home text without server-rendered markup', () => {
    const directory = tempDir(HTML.replace('Template description', 'Text mit &amp; und &lt;Tags&gt;'));
    writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL);

    const { window } = new JSDOM(readFileSync(join(directory, 'index.html'), 'utf8'));
    try {
      expect(window.document.querySelector('#root p')?.textContent).toBe('Text mit & und <Tags>');
    } finally {
      window.close();
    }
  });

  it('writes every public OG title without an em dash', () => {
    const directory = tempDir();
    const raw = rawCatalog();
    raw.controls[0].props[0].value = 'ctl 1';
    raw.groups[0].groups[0].controls[0].props[0].value = 'Kontrolle ü';
    const entries = listSeoRouteMetadata([parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY }), catalog(SECOND_CATALOG_KEY)]);
    writeSeoRouteEntries(directory, entries, BASE_URL);
    for (const entry of entries) {
      const file = routeHtmlFile(entry.path);
      expect(metadata(readFileSync(join(directory, file), 'utf8')).title).not.toContain('\u2014');
    }
  });

  // Vollständiger öffentlicher Routensatz: DOM-Parsing unter Coverage braucht mehr als 5 s.
  // Dieser Test prüft den Generator gegen die Quellvorlage; die
  // Auslieferungsseite des Vertrags (gebautes dist-HTML statt Quellvorlage)
  // prüft `scripts/check-seo-titles.mjs` im Build (GSPP-468).
  it('checks delivered title and meta text from the HTML template and pinned public catalogs', { timeout: 30_000 }, () => {
    const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const directory = tempDir(template);
    const catalogs = loadPublicSeoCatalogs(fileURLToPath(new URL('../public/data/', import.meta.url)));
    const entries = listSeoRouteMetadata(catalogs);
    writeSeoRouteEntries(directory, entries, BASE_URL);
    const { window } = new JSDOM('');
    try {
      const parser = new window.DOMParser();
      const selectors = ['title', 'meta[property="og:title"]', 'meta[name="description"]', 'meta[property="og:image:alt"]'];
      for (const entry of entries) {
        const file = routeHtmlFile(entry.path);
        const document = parser.parseFromString(readFileSync(join(directory, file), 'utf8'), 'text/html');
        for (const selector of selectors) {
          const elements = document.querySelectorAll(selector);
          expect(elements, file + ': ' + selector).toHaveLength(1);
          const value = elements[0].getAttribute('content') ?? elements[0].textContent;
          expect(value, file + ': ' + selector).not.toContain('\u2014');
        }
      }
    } finally {
      window.close();
    }
  });

  it('writes one linked graph on home and one WebPage per catalog root only', () => {
    const directory = tempDir();
    const entries = listSeoRouteMetadata([catalog(), catalog(SECOND_CATALOG_KEY)]);
    const base = BASE_URL + 'preview/';
    writeSeoRouteEntries(directory, entries, base);
    for (const entry of entries) {
      const html = readFileSync(join(directory, routeHtmlFile(entry.path)), 'utf8');
      const blocks = html.match(/<script type="application\/ld\+json" data-seo-jsonld>[^<]*<\/script>/g) ?? [];
      const home = entry.path === '/';
      const root = /^\/katalog\/[^/]+$/.test(entry.path);
      expect(blocks).toHaveLength(home || root ? 1 : 0);
      if (!blocks.length) continue;
      const data = JSON.parse(blocks[0].split('>')[1].split('<')[0]);
      const website = base + '#website';
      const url = base + entry.path.slice(1) + '/';
      expect(data).toEqual(home ? {
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'WebSite', '@id': website, name: 'Grundschutz++ Navigator', url: base },
          { '@type': 'WebApplication', '@id': base + '#application', name: 'Grundschutz++ Navigator', url: base,
            description: expect.stringContaining('Kein Angebot des BSI'), applicationCategory: 'SecurityApplication' },
        ],
      } : {
        '@context': 'https://schema.org', '@type': 'WebPage', '@id': url, url,
        name: entry.title, description: entry.description, isPartOf: { '@id': website },
      });
    }
  });

  it.each([
    'type="application/ld+json"',
    'type="application/ld&#43;json"',
    'type="application/ld+json" data-seo-jsonld data-seo-jsonld',
    'type="application/ld+json" data-seo-jsonld="unknown"',
  ])('rejects foreign or duplicate JSON-LD markers %s', attributes => {
    const directory = tempDir(HTML.replace('</head>', '<script ' + attributes + '>{}</script></head>'));
    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/JSON-LD/);
  });

  it('escapes all attribute delimiters and preserves literal replacement-pattern characters', () => {
    const title = `&<>"' $& $1 </head><script>Ü bad()</script>`;
    const directory = tempDir();
    writeSeoRouteEntries(directory, listSeoRouteMetadata([catalog(SECOND_CATALOG_KEY, title)]), BASE_URL);
    const html = readFileSync(join(directory, 'katalog', SECOND_CATALOG_KEY, 'index.html'), 'utf8');
    expect(metadata(html).title).toBe(title);
    const { window } = new JSDOM(html);
    expect(window.document.querySelectorAll('script')).toHaveLength(2);
    expect(JSON.parse(window.document.querySelector('script[data-seo-jsonld]')!.textContent!).name).toBe(title);
    expect(window.document.querySelector('meta[property="og:title"]')?.attributes).toHaveLength(2);
    window.close();
  });

  it('uses encoded URLs and decoded, contained file paths for Unicode and spaces', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, [{ path: '/katalog/gspp/%C3%9Cber%20uns', title: 'Übersicht' }], BASE_URL);
    const html = readFileSync(join(directory, 'katalog/gspp/Über uns/index.html'), 'utf8');
    expect(metadata(html).url).toBe(BASE_URL + 'katalog/gspp/%C3%9Cber%20uns/');
    expect(html).toContain('<link rel="canonical" href="' + BASE_URL + 'katalog/gspp/%C3%9Cber%20uns/" />');
  });

  it('preserves route metadata for query URLs and uses a configured deployment base', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, listSeoRouteMetadata([]), 'https://example.com/preview/');
    for (const target of ['https://example.com/preview/suche?q=secret', 'https://example.com/preview/suche?filter=secret#secret']) {
      const route = new URL(target).pathname.slice('/preview/'.length);
      expect(metadata(readFileSync(join(directory, route, 'index.html'), 'utf8'))).toEqual({ title: 'Suche', url: 'https://example.com/preview/suche/' });
    }
  });

  it.each(['/../escape', '/%2e%2e/escape', '/a/%2Fescape', '/a/%5cescape', '/a?q=secret', '/a#secret', '//evil', '/a/%00', '/a/', '/a//', '/a//b'])('rejects unsafe route %s before writing any output', path => {
    const directory = tempDir();
    expect(() => writeSeoRouteEntries(directory, [{ path: '/suche', title: 'Suche' }, { path, title: 'Unsafe' }], BASE_URL)).toThrow();
    expect(readdirSync(directory)).toEqual(['index.html']);
    expect(readFileSync(join(directory, 'index.html'), 'utf8')).toBe(HTML);
  });

  it.each([
    'http://gspp-navigator.furater.com/',
    'https://gspp-navigator.furater.com/?q=1',
    'https://gspp-navigator.furater.com/#x',
    'https://gspp-navigator.furater.com/preview',
  ])('rejects the non-canonical base URL %s before writing any output', baseUrl => {
    const directory = tempDir();
    expect(() => writeSeoRouteEntries(directory, [{ path: '/suche', title: 'Suche' }], baseUrl)).toThrow(/Invalid canonical SEO base URL/);
    expect(readdirSync(directory)).toEqual(['index.html']);
  });

  it.each(['', '   '])('rejects the empty title %j before writing any output', title => {
    const directory = tempDir();
    expect(() => writeSeoRouteEntries(directory, [{ path: '/suche', title: 'Suche' }, { path: '/about', title }], BASE_URL)).toThrow(/SEO title must not be empty/);
    expect(readdirSync(directory)).toEqual(['index.html']);
  });

  it.each([
    ['/katalog/gspp/GC', '/katalog/gspp/GC'],
    ['/katalog/gspp/GC', '/katalog/gspp/%47C'],
    ['/katalog/gspp/GC', '/katalog/gspp/gc'],
    ['/katalog/gspp', '/katalog/gspp/index.html'],
  ])('rejects colliding output paths %s and %s before writing', (first, second) => {
    const directory = tempDir();
    expect(() => writeSeoRouteEntries(directory, [{ path: first, title: 'One' }, { path: second, title: 'Two' }], BASE_URL)).toThrow(/collision/i);
    expect(readdirSync(directory)).toEqual(['index.html']);
  });

  it.each([
    ['zwei UUID-IDs mit gleichem Label', '_11111111-1111-4111-8111-111111111111', 'ARCH'],
    ['ein Label, das einer anderen Gruppen-ID entspricht', 'ARCH', 'ARCH'],
    ['ein Label, das der UUID-ID einer anderen Gruppe entspricht',
      '_11111111-1111-4111-8111-111111111111', '_02088622-a3be-4b30-977a-6a2d020760d6'],
    ['zwei Gruppen mit derselben UUID-ID und verschiedenen Labels', '_02088622-a3be-4b30-977a-6a2d020760d6', 'BER'],
  ])('bricht bei mehrdeutiger Gruppenadresse ab: %s', (_fall, otherId, otherLabel) => {
    const raw = rawCatalog('Catalog', '_02088622-a3be-4b30-977a-6a2d020760d6');
    Object.assign(raw, { groups: [
      Object.assign(raw.groups[0], { props: [{ name: 'label', value: 'ARCH' }] }),
      { id: otherId, title: 'Andere Gruppe', props: [{ name: 'label', value: otherLabel }] },
    ] });
    const catalog = parseCatalog(raw, { catalogKey: ENTRY_CATALOG_KEY });
    expect(() => listSeoRouteMetadata([catalog])).toThrow(/collision/i);
  });

  it('bricht bei zwei Controls mit derselben Anzeigekennung ab', () => {
    const catalog = parseCatalog(rawCatalog('Catalog', 'ARCH'), { catalogKey: ENTRY_CATALOG_KEY });
    const [first] = catalog.controls;
    const duplicate = { ...first, id: 'ARCH.9.9', label: first.label ?? first.id };
    expect(() => listSeoRouteMetadata([{ ...catalog, controls: [first, duplicate] }])).toThrow(/collision/i);
  });

  it('rejects symlink directories before writing outside the output tree', async () => {
    const { symlinkSync } = await import('node:fs');
    const directory = tempDir();
    const outside = tempDir(null);
    symlinkSync(outside, join(directory, 'suche'));
    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/symlink/i);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('rejects a symlink at the 404 fallback before changing the template', async () => {
    const { symlinkSync } = await import('node:fs');
    const directory = tempDir();

    symlinkSync(join(directory, 'missing-target'), join(directory, '404.html'));

    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/symlink/i);
    expect(readFileSync(join(directory, 'index.html'), 'utf8')).toBe(HTML);
    expect(existsSync(join(directory, 'suche'))).toBe(false);
  });

  it('rejects a dangling output symlink during preflight', async () => {
    const { symlinkSync } = await import('node:fs');
    const directory = tempDir();
    symlinkSync(join(directory, 'missing-target'), join(directory, 'suche'));
    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/symlink/i);
    expect(readFileSync(join(directory, 'index.html'), 'utf8')).toBe(HTML);
  });

  it('rejects an index symlink before reading its external template', async () => {
    const { symlinkSync } = await import('node:fs');
    const directory = tempDir(null);
    const outside = tempDir(null);
    writeFileSync(join(outside, 'template.html'), 'synthetic unrelated data');
    symlinkSync(join(outside, 'template.html'), join(directory, 'index.html'));
    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/symlink/i);
    expect(readdirSync(directory)).toEqual(['index.html']);
  });

  it('fails on missing or duplicate required tags before creating any entries', () => {
    for (const template of [HTML.replace(/<meta property="og:title"[^>]*>/, ''), HTML.replace('</head>', '<meta property="og:title" content="Duplicate" /></head>')]) {
      const directory = tempDir(template);
      expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(/og:title/);
      expect(readdirSync(directory)).toEqual(['index.html']);
    }
  });

  const canonicalLink = '<link rel="canonical" href="https://example.com/" />';
  const root = '<div id="root"></div>';
  it.each([
    [HTML.replace('</head>', canonicalLink.repeat(2) + '</head>'), /at most one canonical/],
    [HTML.replace(/<title[^>]*>[^<]*<\/title>/, ''), /exactly one <title>/],
    [HTML.replace('</head>', '<title>Duplicate</title></head>'), /exactly one <title>/],
    [HTML.replace(root, ''), /exactly one <div id="root">/],
    [HTML.replace(root, root.repeat(2)), /exactly one <div id="root">/],
  ])('rejects an invalid canonical, title or app root without changing any output (%#)', (template, error) => {
    const directory = tempDir(template);

    expect(() => writeSeoRouteEntries(directory, listSeoRouteMetadata([]), BASE_URL)).toThrow(error);

    expect(readdirSync(directory)).toEqual(['index.html']);
    expect(readFileSync(join(directory, 'index.html'), 'utf8')).toBe(template);
  });

  it('fails safely on a missing index and writes identical bytes on repeated calls', () => {
    expect(() => writeSeoRouteEntries(tempDir(null), listSeoRouteMetadata([]), BASE_URL)).toThrow(/without build output/);
    const directory = tempDir();
    const entries = listSeoRouteMetadata([catalog()]);
    writeSeoRouteEntries(directory, entries, BASE_URL);
    const first = readFileSync(join(directory, 'katalog/gspp/GC/index.html'));
    writeSeoRouteEntries(directory, entries, BASE_URL);
    expect(readFileSync(join(directory, 'katalog/gspp/GC/index.html'))).toEqual(first);
  });
});

it('lädt auf der Startseite nur Inter 400 vor und behält auf Katalogeinstiegen alle Schnitte', () => {
  const directory = tempDir(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
  const entries = listSeoRouteMetadata([catalog()]);

  writeSeoRouteEntries(directory, entries, BASE_URL);
  const indexFile = join(directory, 'index.html');
  const catalogFile = join(directory, 'katalog/gspp/index.html');
  const firstIndex = readFileSync(indexFile, 'utf8');
  const firstCatalog = readFileSync(catalogFile, 'utf8');

  writeSeoRouteEntries(directory, entries, BASE_URL);
  expect(readFileSync(indexFile, 'utf8')).toBe(firstIndex);
  expect(readFileSync(catalogFile, 'utf8')).toBe(firstCatalog);

  const activeFontWeights = (html: string) => {
    const { window } = new JSDOM(html);
    try {
      return [...window.document.querySelectorAll<HTMLLinkElement>('link[as="font"]:not([media="not all"])')]
        .map(link => /inter-latin-(\d+)\.woff2$/.exec(link.getAttribute('href') ?? '')?.[1]);
    } finally {
      window.close();
    }
  };

  expect(activeFontWeights(firstIndex)).toEqual(['400']);
  expect(activeFontWeights(firstCatalog)).toEqual(['400', '500', '600', '700']);
});

describe('writeSeoRouteEntries: modulePreload', () => {
  const entry = { path: '/suche', title: 'Suche', modulePreload: 'assets/SearchPage-abc_1.js' };

  it('fügt genau einen modulepreload mit der Deployment-Basis vor </head> ein', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, [entry], 'https://gspp-navigator.furater.com/preview/');

    const html = readFileSync(join(directory, 'suche/index.html'), 'utf8');
    expect(html.match(/rel="modulepreload"/g)).toHaveLength(1);
    expect(html).toContain('<link rel="modulepreload" href="/preview/assets/SearchPage-abc_1.js" />\n  </head>');
  });

  it('bindet og:image und twitter:image an die Deployment-Basis', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, [entry], 'https://gspp-navigator.furater.com/preview/');

    const html = readFileSync(join(directory, 'suche/index.html'), 'utf8');
    expect(html).toContain('<meta property="og:image" content="https://gspp-navigator.furater.com/preview/og-image.png" />');
    expect(html).toContain('<meta name="twitter:image" content="https://gspp-navigator.furater.com/preview/og-image.png" />');
  });

  it('lässt Einstiege ohne modulePreload unverändert gegenüber der bisherigen Ausgabe', () => {
    const directory = tempDir();
    writeSeoRouteEntries(directory, [{ path: '/suche', title: 'Suche' }], BASE_URL);

    expect(readFileSync(join(directory, 'suche/index.html'), 'utf8')).not.toContain('modulepreload');
  });

  it.each(['../evil.js', 'assets/a b.js', 'assets/x.js"onload="1', '/assets/x.js', 'assets/x.css', 'assets/sub/x.js'])(
    'weist den unsicheren Preload-Pfad %s vor dem Schreiben ab',
    (modulePreload) => {
      const directory = tempDir();
      expect(() => writeSeoRouteEntries(directory, [{ ...entry, modulePreload }], BASE_URL)).toThrow('Unsafe module preload path');
      expect(existsSync(join(directory, 'suche'))).toBe(false);
    },
  );

  it('verlangt genau ein </head>', () => {
    const directory = tempDir(HTML.replace('</head>', '</head></head>'));
    expect(() => writeSeoRouteEntries(directory, [entry], BASE_URL)).toThrow('Expected exactly one </head> tag');
  });

  it('reicht modulePreloads über listSeoRouteMetadata nur an die festen Inhaltsrouten', () => {
    const entries = listSeoRouteMetadata([catalog()], new Map([['/suche', 'assets/S.js'], ['/katalog/gspp', 'assets/X.js']]));

    expect(entries.find((e) => e.path === '/suche')?.modulePreload).toBe('assets/S.js');
    expect(entries.filter((e) => e.modulePreload !== undefined).map((e) => e.path)).toEqual(['/suche']);
  });
});
