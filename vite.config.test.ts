import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { join, relative, resolve } from 'path';
import { listSeoRouteMetadata, loadPublicSeoCatalogs } from './scripts/seoRouteEntries';
import { tmpdir } from 'os';
import { afterEach, afterAll, describe, expect, it } from 'vitest';
import {
  buildSecurityTxt,
  buildSitemapXml,
  resolveDeploymentBase,
  spaFallbackPlugin,
  trailingSlashRedirect,
  writeSitemapFile,
  writeStaticRouteEntries,
} from './vite.config';
import { createRequire } from 'node:module';
import { assertChecksumsManifest, parseChecksumsManifest, sha256Hex } from './scripts/deployChecksums.mjs';
import { LAZY_ROUTE_MODULES } from './src/app/lazyRouteModules.mjs';
import { HOME_OG_TITLE } from './src/app/pageTitles';

// jsdom ist als Dev-Dependency vorhanden (Vitest-jsdom-Umgebung), bringt aber
// keine Typen mit. Der Laufzeit-Import über createRequire hält die
// Abhängigkeitsliste und die Typwelt unverändert und dient ausschließlich der
// echten XML-Parsing-Validierung der Sitemap im Test.
const requireJsdom = createRequire(import.meta.url);

interface XmlLikeDocument {
  documentElement: { namespaceURI: string | null };
  querySelectorAll(selector: string): { textContent: string | null }[];
}

const { JSDOM } = requireJsdom('jsdom') as {
  JSDOM: new (
    input: string,
    options?: { contentType?: string },
  ) => { window: { document: XmlLikeDocument } },
};

/*
 * Die byte-exakten Sitemap-Erwartungen gelten für die Production-Defaults;
 * ein von außen (z. B. Shell) gesetztes BUILD_BASE würde sie sonst kippen.
 */
delete process.env.BUILD_BASE;
afterAll(() => {
  delete process.env.BUILD_BASE;
});

const tempDirs: string[] = [];

const INDEX_HTML =
  '<!doctype html><html><head><title data-page-title-fallback>Grundschutz++ Navigator</title><meta name="description" content="BSI-Anwenderkatalog durchsuchen, filtern und exportieren." /><meta property="og:title" content="Grundschutz++ Navigator" /><meta property="og:url" content="https://gspp-navigator.furater.com/" /><meta property="og:image" content="https://gspp-navigator.furater.com/og-image.png" /><meta name="twitter:image" content="https://gspp-navigator.furater.com/og-image.png" /><meta property="og:image:alt" content="Grundschutz++ Navigator. BSI-Anwenderkatalog, OSCAL 1.1.3." /></head><body><div id="root"></div><script type="module" src="/assets/app.js"></script></body></html>';

const CONTENT_ROUTES = [
  '/suche',
  '/vokabular',
  '/about',
  '/datenschutz',
  '/impressum',
  '/lizenzen',
] as const;

// Ein Seitenchunk je Lazy-Route, wie ihn der Bundler-Hook ermittelt.
const MODULE_PRELOADS = new Map(
  Object.keys(LAZY_ROUTE_MODULES).map((route) => [route, `assets/${route.slice(1)}-TEST.js`]),
);

const SUPPORTED_CATALOG_KEYS = ['gspp', 'lieferkette', 'diva', 'wlan-gastnetze'] as const;

function createTempDistDir() {
  const dir = mkdtempSync(join(tmpdir(), 'gspp-static-routes-'));
  tempDirs.push(dir);
  return dir;
}

function createTempDistWithIndex() {
  const dir = createTempDistDir();
  writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  return dir;
}

function listFilesRecursive(root: string): string[] {
  const files: string[] = [];
  const directories = [root];
  while (directories.length > 0) {
    const current = directories.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        directories.push(fullPath);
      } else {
        files.push(relative(root, fullPath));
      }
    }
  }
  return files.sort();
}

// Spiegelt den Schreiber: Routen tragen kodierte IDs, die Dateipfade dekodierte Segmente.
function entryFileForRoute(route: string): string {
  if (route === '/') return 'index.html';
  return join(...route.slice(1).split('/').map(segment => decodeURIComponent(segment)), 'index.html');
}

function expectedEntryFiles(): string[] {
  const catalogs = loadPublicSeoCatalogs(resolve(import.meta.dirname, 'public/data'));
  return ['404.html', ...listSeoRouteMetadata(catalogs).map(entry => entryFileForRoute(entry.path))].sort();
}

describe('entryFileForRoute', () => {
  it('maps the root and decodes encoded route segments like the SEO writer', () => {
    expect(entryFileForRoute('/')).toBe('index.html');
    expect(entryFileForRoute('/katalog/x/%C3%9Cberblick')).toBe(join('katalog', 'x', 'Überblick', 'index.html'));
  });
});

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const landingPaths = [...CONTENT_ROUTES, ...SUPPORTED_CATALOG_KEYS.map(key => '/katalog/' + key)];

describe('writeSitemapFile / buildSitemapXml', () => {
  const routes = ['/', ...landingPaths];
  const EXPECTED_SITEMAP = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url><loc>https://gspp-navigator.furater.com/</loc></url>',
    ...landingPaths.map(
      (route) =>
        `  <url><loc>https://gspp-navigator.furater.com${route}/</loc></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');

  it('emits a deterministic UTF-8 document with XML declaration and urlset namespace', () => {
    expect(buildSitemapXml({ routes })).toBe(EXPECTED_SITEMAP);
    expect(Buffer.from(buildSitemapXml({ routes }), 'utf8')).toEqual(
      Buffer.from(EXPECTED_SITEMAP, 'utf8'),
    );
  });

  it('enforces both sitemap limits on serialized UTF-8', () => {
    const routes = Array.from({ length: 50_000 }, (_, i) => '/' + i);
    expect(buildSitemapXml({ routes })).toContain('/49999/');
    expect(() => buildSitemapXml({ routes: [...routes, '/extra'] })).toThrow(/50000/);
    const suffix = 'ü'.repeat(530);
    expect(() => buildSitemapXml({ routes: routes.map(path => path + suffix) })).toThrow(/52428800/);
  });

  it('matches every static canonical once, including topics and controls per catalog', { timeout: 30_000 }, () => {
    const outDir = createTempDistWithIndex();
    process.env.BUILD_BASE = '/preview';
    try {
      spaFallbackPlugin({ outDir, modulePreloads: MODULE_PRELOADS }).closeBundle();
      const files = listFilesRecursive(outDir).filter(file => file.endsWith('index.html'));
      const urls = files.map(file => readFileSync(join(outDir, file), 'utf8').match(/<link rel="canonical" href="([^"]+)"/)?.[1]);
      const xml = readFileSync(join(outDir, 'sitemap.xml'), 'utf8');
      const { window } = new JSDOM(xml, { contentType: 'application/xml' });
      const locs = [...window.document.querySelectorAll('loc')].map(node => node.textContent);
      expect(locs).toHaveLength(files.length);
      expect(new Set(locs).size).toBe(files.length);
      expect(new Set(locs)).toEqual(new Set(urls));
      for (const key of SUPPORTED_CATALOG_KEYS) {
        expect(locs.some(url => url?.includes('/katalog/' + key + '/kontrolle/'))).toBe(true);
        expect(locs.some(url => url?.includes('/katalog/' + key + '/') && url.split('/').length === 8)).toBe(true);
      }
      expect(locs.every(url => url?.startsWith('https://gspp-navigator.furater.com/preview/')
        && url.endsWith('/') && !/[?#]|informationsverbuende|404.html/.test(url))).toBe(true);
    } finally {
      delete process.env.BUILD_BASE;
    }
  });

  it('never emits optional sitemap fields and keeps every loc inside the canonical origin and base path', () => {
    const xml = buildSitemapXml({ routes });

    expect(xml).not.toContain('<lastmod>');
    expect(xml).not.toContain('<changefreq>');
    expect(xml).not.toContain('<priority>');
    expect(xml).not.toContain('&amp;apos;');
  });

  it('escapes XML special characters in generated values', () => {
    const xml = buildSitemapXml({
      origin: 'https://example.com',
      basePath: '/base/',
      routes: ['/a&b<c>d"e\''],
    });

    expect(xml).toContain('<loc>https://example.com/base/a&amp;b&lt;c&gt;d&quot;e&apos;/</loc>');
  });

  it('preserves encoded Unicode and spaces in directory URLs', () => {
    expect(buildSitemapXml({ routes: ['/katalog/%C3%9Cber%20uns'] })).toContain('<loc>https://gspp-navigator.furater.com/katalog/%C3%9Cber%20uns/</loc>');
  });

  it('writes byte-deterministically to dist/sitemap.xml', () => {
    const distDir = createTempDistWithIndex();

    writeSitemapFile(distDir, routes);

    expect(readFileSync(join(distDir, 'sitemap.xml'), 'utf8')).toBe(EXPECTED_SITEMAP);
  });

  it('parses as valid XML with the sitemap namespace and one loc per canonical URL', () => {
    const { window } = new JSDOM(buildSitemapXml({ routes }), { contentType: 'application/xml' });
    const { document } = window;

    expect(document.documentElement.namespaceURI).toBe(
      'http://www.sitemaps.org/schemas/sitemap/0.9',
    );
    const locs = [...document.querySelectorAll('loc')].map(
      (node) => node.textContent ?? '',
    );
    expect(locs).toHaveLength(1 + landingPaths.length);
    expect(locs[0]).toBe('https://gspp-navigator.furater.com/');
  });

  it('derives its base from the resolved deployment base, not from a hardcoded path', () => {
    process.env.BUILD_BASE = '/preview/';

    try {
      expect(resolveDeploymentBase()).toBe('/preview/');
      expect(buildSitemapXml({ routes })).toContain(
        '<loc>https://gspp-navigator.furater.com/preview/suche/</loc>',
      );
    } finally {
      delete process.env.BUILD_BASE;
    }
  });

  it('normalizes a BUILD_BASE without a trailing slash before joining it to routes', () => {
    process.env.BUILD_BASE = '/preview';

    try {
      expect(resolveDeploymentBase()).toBe('/preview/');
      expect(buildSitemapXml({ routes })).toContain(
        '<loc>https://gspp-navigator.furater.com/preview/suche/</loc>',
      );
      expect(buildSitemapXml({ routes })).not.toContain('previewsuche');
    } finally {
      delete process.env.BUILD_BASE;
    }
  });
});

describe('writeStaticRouteEntries', () => {
  it('delivers route-specific OG metadata for every canonical entry', () => {
    const distDir = createTempDistWithIndex();
    writeStaticRouteEntries(distDir);
    for (const route of landingPaths) {
      const html = readFileSync(join(distDir, route.slice(1), 'index.html'), 'utf8');
      expect(html).toContain(`<meta property="og:url" content="https://gspp-navigator.furater.com${route}/" />`);
      expect(html.match(/property="og:title"/g)).toHaveLength(1);
      expect(html).toContain('<script type="module" src="/assets/app.js"></script>');
    }
    expect(readFileSync(join(distDir, 'suche/index.html'), 'utf8')).toContain('content="Suche"');
  });

  it('materializes exactly the resolved public route list, including group and control entries', () => {
    const distDir = createTempDistWithIndex();
    writeStaticRouteEntries(distDir);
    expect(listFilesRecursive(distDir)).toEqual(expectedEntryFiles());
    // Die Gruppen-ID hängt vom BSI-Stand ab, der Titel nicht: Genau ein Einstieg
    // trägt ihn, und seine `og:url` nennt den eigenen Pfad.
    const groupDir = join(distDir, 'katalog/gspp');
    const governance = readdirSync(groupDir)
      .filter((name) => existsSync(join(groupDir, name, 'index.html')))
      .map((name) => ({ name, html: readFileSync(join(groupDir, name, 'index.html'), 'utf8') }))
      .filter(({ html }) => html.includes('property="og:title" content="Governance und Compliance '));
    expect(governance).toHaveLength(1);
    expect(governance[0].html).toContain(
      `property="og:url" content="https://gspp-navigator.furater.com/katalog/gspp/${governance[0].name}/"`,
    );
    expect(existsSync(join(distDir, 'katalog/gspp/kontrolle/80351189-6ffc-495e-a995-6219b9704724/index.html'))).toBe(true);
    expect(existsSync(join(distDir, 'katalog/index.html'))).toBe(false);
    for (const route of [
      '/mehr',
      '/informationsverbuende',
      '/informationsverbuende/0e1d2c3b-4a59-4687-8796-a5b4c3d2e1f0',
    ]) {
      expect(existsSync(join(distDir, entryFileForRoute(route)))).toBe(false);
    }
  });

  it('keeps unknown targets on the 404 fallback and supports a normalized BUILD_BASE', () => {
    const distDir = createTempDistWithIndex();
    process.env.BUILD_BASE = '/preview';
    try {
      writeStaticRouteEntries(distDir, []);
      const fallback = readFileSync(join(distDir, '404.html'), 'utf8');
      expect(fallback).toContain(`property="og:title" content="${HOME_OG_TITLE}"`);
      expect(fallback).toContain('property="og:url" content="https://gspp-navigator.furater.com/preview/"');
      expect(fallback).toContain('<link rel="canonical" href="https://gspp-navigator.furater.com/preview/" />');
      const search = readFileSync(join(distDir, 'suche/index.html'), 'utf8');
      expect(search).toContain('<link rel="canonical" href="https://gspp-navigator.furater.com/preview/suche/" />');
      const home = readFileSync(join(distDir, 'index.html'), 'utf8');
      expect(home).toContain('<a href="/preview/suche/">Suche</a>');
      expect(fallback).toContain('<div id="root"></div>');
      expect(fallback).not.toContain('data-sitemap-links');
      expect(fallback).toContain('name="twitter:image" content="https://gspp-navigator.furater.com/preview/og-image.png"');
      expect(fallback).toContain('<title data-page-title-fallback>Grundschutz++ Navigator</title>');
      expect(fallback).not.toContain('application/ld+json');
      expect(readFileSync(join(distDir, 'suche/index.html'), 'utf8')).toContain('content="https://gspp-navigator.furater.com/preview/suche/"');
      expect(existsSync(join(distDir, 'katalog/unknown/index.html'))).toBe(false);
    } finally {
      delete process.env.BUILD_BASE;
    }
  });

  it('fails safely before writing anything when the build output is missing', () => {
    const distDir = createTempDistDir();
    expect(() => writeStaticRouteEntries(distDir)).toThrow(
      `Cannot create static route entries without build output at ${join(distDir, 'index.html')}`,
    );
    expect(listFilesRecursive(distDir)).toEqual([]);
  });
});

describe('modulepreload für Lazy-Routen (GSPP-506)', () => {
  it('gibt genau den Einstiegen der Lazy-Routen ein modulepreload auf ihren Seitenchunk', () => {
    const distDir = createTempDistWithIndex();
    writeStaticRouteEntries(distDir, [], MODULE_PRELOADS);

    for (const route of Object.keys(LAZY_ROUTE_MODULES)) {
      const html = readFileSync(join(distDir, route.slice(1), 'index.html'), 'utf8');
      expect(html.match(/<link rel="modulepreload"/g)).toHaveLength(1);
      expect(html).toContain(`<link rel="modulepreload" href="/assets/${route.slice(1)}-TEST.js" />`);
    }
    expect(readFileSync(join(distDir, 'index.html'), 'utf8')).not.toContain('modulepreload');
  });

  it('führt die aufgelöste Deployment-Basis im Pfad, auch bei abweichendem BUILD_BASE', () => {
    const distDir = createTempDistWithIndex();
    process.env.BUILD_BASE = '/preview/';
    try {
      writeStaticRouteEntries(distDir, [], MODULE_PRELOADS);
      expect(readFileSync(join(distDir, 'suche/index.html'), 'utf8')).toContain('<link rel="modulepreload" href="/preview/assets/suche-TEST.js" />');
    } finally {
      delete process.env.BUILD_BASE;
    }
  });

  it('lässt Katalog-, Gruppen- und Kontrolleinstiege ohne Preload', () => {
    const distDir = createTempDistWithIndex();
    writeStaticRouteEntries(distDir, undefined, MODULE_PRELOADS);
    for (const file of listFilesRecursive(distDir).filter((f) => f.startsWith('katalog'))) {
      expect(readFileSync(join(distDir, file), 'utf8')).not.toContain('modulepreload');
    }
  });

  it('ermittelt die Seitenchunks im Bundle über Fassadenmodul und isDynamicEntry', () => {
    const distDir = createTempDistWithIndex();
    const plugin = spaFallbackPlugin({ outDir: distDir, catalogs: [] });
    const bundle: Record<string, { type: string; fileName: string; isDynamicEntry?: boolean; facadeModuleId?: string | null }> = {
      // Kein dynamischer Einstieg: bleibt unbeachtet, auch mit passendem Fassadenmodul.
      'assets/index-A.js': { type: 'chunk', fileName: 'assets/index-A.js', isDynamicEntry: false, facadeModuleId: resolve(import.meta.dirname, LAZY_ROUTE_MODULES['/suche']) },
      'assets/other.css': { type: 'asset', fileName: 'assets/other.css' },
    };
    for (const [route, module] of Object.entries(LAZY_ROUTE_MODULES)) {
      const fileName = `assets/Seite-${route.slice(1)}-HASH.js`;
      bundle[fileName] = { type: 'chunk', fileName, isDynamicEntry: true, facadeModuleId: `${resolve(import.meta.dirname, module)}?query` };
    }
    plugin.generateBundle({}, bundle);

    plugin.closeBundle();

    expect(readFileSync(join(distDir, 'about/index.html'), 'utf8')).toContain('href="/assets/Seite-about-HASH.js"');
    expect(readFileSync(join(distDir, 'suche/index.html'), 'utf8')).toContain('href="/assets/Seite-suche-HASH.js"');
  });

  it('bricht den Build, wenn für eine zugeordnete Lazy-Route kein Chunk gefunden wird, und schreibt nichts', () => {
    const distDir = createTempDistWithIndex();
    const plugin = spaFallbackPlugin({ outDir: distDir, catalogs: [] });
    plugin.generateBundle({}, {
      'assets/x.js': { type: 'chunk', fileName: 'assets/x.js', isDynamicEntry: true, facadeModuleId: resolve(import.meta.dirname, LAZY_ROUTE_MODULES['/suche']) },
    });

    expect(() => plugin.closeBundle()).toThrow(/Kein Seitenchunk im Bundle für die Lazy-Routen: .*\/vokabular/);
    expect(listFilesRecursive(distDir)).toEqual(['index.html']);
  });

  it('bricht ohne jede Bundle-Information ab, statt den Preload still wegzulassen', () => {
    const distDir = createTempDistWithIndex();
    expect(() => spaFallbackPlugin({ outDir: distDir, catalogs: [] }).closeBundle()).toThrow(/Kein Seitenchunk/);
  });
});

describe('buildSecurityTxt', () => {
  it.each([
    [undefined, 'https://gspp-navigator.furater.com/.well-known/security.txt'],
    ['/preview', 'https://gspp-navigator.furater.com/preview/.well-known/security.txt'],
  ])('emits the RFC 9116 fields with Expires 364 days ahead for BUILD_BASE=%s', (base, canonical) => {
    if (base === undefined) delete process.env.BUILD_BASE;
    else process.env.BUILD_BASE = base;
    try {
      expect(buildSecurityTxt(new Date('2026-11-08T19:42:47.039Z'))).toBe([
        'Contact: https://github.com/dfurater/Grundschutz-Navigator/security/advisories/new',
        'Expires: 2027-11-07T19:42:47Z',
        'Preferred-Languages: de, en',
        `Canonical: ${canonical}`,
        'Policy: https://github.com/dfurater/Grundschutz-Navigator/blob/main/SECURITY.md',
        '',
      ].join('\n'));
    } finally {
      delete process.env.BUILD_BASE;
    }
  });
});

describe('spaFallbackPlugin closeBundle', () => {
  it.each([undefined, '/preview', '/preview/'])('writes deterministic robots and slash URLs with BUILD_BASE=%s before hashing', base => {
    if (base === undefined) delete process.env.BUILD_BASE;
    else process.env.BUILD_BASE = base;
    try {
      const distDir = createTempDistWithIndex();
      const plugin = spaFallbackPlugin({ outDir: distDir, catalogs: [], modulePreloads: MODULE_PRELOADS });
      plugin.closeBundle();
      const prefix = 'https://gspp-navigator.furater.com' + (base ? '/preview/' : '/');
      const expected = `User-agent: *\nAllow: /\nSitemap: ${prefix}sitemap.xml\n`;
      expect(readFileSync(join(distDir, 'robots.txt'))).toEqual(Buffer.from(expected, 'utf8'));
      expect(readFileSync(join(distDir, '.well-known/security.txt'), 'utf8'))
        .toContain(`\nCanonical: ${prefix}.well-known/security.txt\n`);
      const first = readFileSync(join(distDir, 'SHA256SUMS'));
      expect(readFileSync(join(distDir, 'sitemap.xml'), 'utf8')).toContain(`<loc>${prefix}suche/</loc>`);
      expect(readFileSync(join(distDir, 'suche/index.html'), 'utf8')).toContain(`content="${prefix}suche/"`);
      expect(readFileSync(join(distDir, 'index.html'), 'utf8')).toContain(`content="${prefix}"`);
      expect(assertChecksumsManifest(distDir).fileCount).toBe(listFilesRecursive(distDir).length);
      plugin.closeBundle();
      expect(readFileSync(join(distDir, 'SHA256SUMS'))).toEqual(first);
    } finally {
      delete process.env.BUILD_BASE;
    }
  });

  it('liefert nur die Katalogdateien der ausgelieferten Registereinträge aus', () => {
    const distDir = createTempDistWithIndex();
    const dataDir = join(distDir, 'data');
    mkdirSync(dataDir);
    const kept = [
      'catalog-lieferkette-metadata.json', 'catalog-lieferkette.json', 'catalog-metadata.json',
      'catalog.json', 'upstream-sources-metadata.json', 'vocabularies.json',
    ];
    for (const name of [...kept, 'catalog-wlan.json', 'catalog-wlan-metadata.json']) {
      writeFileSync(join(dataDir, name), '{}');
    }

    spaFallbackPlugin({ outDir: distDir, catalogs: [], modulePreloads: MODULE_PRELOADS }).closeBundle();

    expect(readdirSync(dataDir).sort()).toEqual(kept);
    const hashed = [...parseChecksumsManifest(readFileSync(join(distDir, 'SHA256SUMS'), 'utf8')).keys()];
    expect(hashed).toContain('data/catalog.json');
    expect(hashed.filter((path) => path.startsWith('data/catalog-wlan'))).toEqual([]);
  });

  it('setzt das Startseiten-Markup und die Sitemap-Links nur in index.html ein', () => {
    const distDir = createTempDistDir();
    writeFileSync(join(distDir, 'index.html'), INDEX_HTML);

    const plugin = spaFallbackPlugin({
      outDir: distDir, catalogs: [], modulePreloads: MODULE_PRELOADS, startPageMarkup: '<main>Start</main>',
    });
    plugin.closeBundle();
    const first = readFileSync(join(distDir, 'SHA256SUMS'));
    // Ein wiederholter Aufruf schreibt byte-gleich, auch mit Startseiten-Markup.
    plugin.closeBundle();

    expect(readFileSync(join(distDir, 'SHA256SUMS'))).toEqual(first);
    const homeHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
    expect(homeHtml).toContain('<main>Start</main>');
    expect(homeHtml).toContain('<a href="/suche/">Suche</a>');
    const fallback = readFileSync(join(distDir, '404.html'), 'utf8');
    const homeHead = homeHtml.split('</head>')[0]
      .replace(/<script type="application\/ld\+json" data-seo-jsonld>[^<]*<\/script>/, '')
      .replace(/<title data-page-title-fallback>[^<]*<\/title>/, '<title data-page-title-fallback>Grundschutz++ Navigator</title>');
    expect(fallback.split('</head>')[0]).toBe(homeHead);
    expect(fallback).toContain('<div id="root"></div>');
    expect(fallback).not.toContain('<main>Start</main>');
    expect(fallback).not.toContain('data-sitemap-links');
    const searchHtml = readFileSync(join(distDir, 'suche/index.html'), 'utf8');
    expect(searchHtml).toContain('<h1>Suche</h1>');
    expect(searchHtml).not.toContain('<main>Start</main>');
  });

  it('runs only in the build, not when a dev or Vitest server closes', () => {
    expect(spaFallbackPlugin().apply).toBe('build');
  });

  it('writes SHA256SUMS last so it binds route entries, 404.html, sitemap, robots, security.txt and assets', () => {
    const distDir = createTempDistWithIndex();
    writeFileSync(join(distDir, 'favicon.svg'), '<svg/>');

    spaFallbackPlugin({ outDir: distDir, catalogs: [], modulePreloads: MODULE_PRELOADS }).closeBundle();

    const manifest = readFileSync(join(distDir, 'SHA256SUMS'), 'utf8');
    const paths = [...parseChecksumsManifest(manifest).keys()];
    expect(paths).toContain('404.html');
    expect(paths).toContain('sitemap.xml');
    expect(paths).toContain('robots.txt');
    expect(parseChecksumsManifest(manifest).get('.well-known/security.txt'))
      .toBe(sha256Hex(readFileSync(join(distDir, '.well-known/security.txt'))));
    expect(parseChecksumsManifest(manifest).get('robots.txt')).toBe(sha256Hex(readFileSync(join(distDir, 'robots.txt'))));
    expect(paths).toContain('favicon.svg');
    expect(paths).toContain('suche/index.html');
    expect(paths).not.toContain('SHA256SUMS');
    // Bindet das Manifest den Endzustand bytegenau, hat nach ihm kein
    // Schritt mehr geschrieben.
    expect(assertChecksumsManifest(distDir).fileCount).toBe(listFilesRecursive(distDir).length);
  });

  it.each([
    ['in the description', 'content="BSI-Anwenderkatalog durchsuchen \u2014 filtern'],
    ['behind a quoted look-alike attribute', 'x.y=" content=\'Sicher\'" content="BSI-Anwenderkatalog durchsuchen \u2014 filtern'],
  ])('fails the build on an em dash %s before writing the manifest (GSPP-468)', (_label, description) => {
    const distDir = createTempDistDir();
    writeFileSync(join(distDir, 'index.html'), INDEX_HTML.replace('content="BSI-Anwenderkatalog durchsuchen, filtern', description));

    expect(() => spaFallbackPlugin({ outDir: distDir, catalogs: [], modulePreloads: MODULE_PRELOADS }).closeBundle()).toThrow(/description enthält U\+2014/);
    expect(existsSync(join(distDir, 'SHA256SUMS'))).toBe(false);
  });
});

describe('trailingSlashRedirect (Vorschau wie GitHub Pages)', () => {
  function call(handler: ReturnType<typeof trailingSlashRedirect>, url: string, method = 'GET') {
    const headers: Record<string, string> = {};
    const res = { statusCode: 200, setHeader: (name: string, value: string) => { headers[name] = value; }, end: () => {} };
    let passed = false;
    handler({ method, url }, res, () => { passed = true; });
    return { passed, status: res.statusCode, location: headers.Location };
  }

  it('leitet einen Routenpfad ohne Slash mit 301 auf die vorhandene Routendatei weiter, auch unter abweichender Basis', () => {
    const distDir = createTempDistDir();
    writeFileSync(join(distDir, 'index.html'), INDEX_HTML);
    writeStaticRouteEntries(distDir, []);

    expect(call(trailingSlashRedirect(distDir, '/'), '/suche?x=1')).toEqual({ passed: false, status: 301, location: '/suche/?x=1' });
    expect(call(trailingSlashRedirect(distDir, '/preview/'), '/preview/suche')).toEqual({ passed: false, status: 301, location: '/preview/suche/' });
  });

  it('reicht alles ohne passende Routendatei unverändert weiter', () => {
    const distDir = createTempDistDir();
    writeFileSync(join(distDir, 'index.html'), INDEX_HTML);
    writeStaticRouteEntries(distDir, []);
    const handler = trailingSlashRedirect(distDir, '/');

    const offsiteViaTraversal = `//attacker.example/%2e%2e${encodeURI(distDir)}`;
    for (const url of ['/', '/suche/', '/assets/app.js', '/gibt-es-nicht', '/../etc', '/%E0%A4%A', offsiteViaTraversal, '//suche', '/%2Fsuche', '/\\suche', '/%5Csuche', '/./suche']) {
      expect(call(handler, url).passed, url).toBe(true);
    }
    expect(call(handler, '/suche', 'POST').passed).toBe(true);
  });
});
