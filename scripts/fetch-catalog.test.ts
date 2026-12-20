import { encodeRepositoryPath } from '../src/domain/repositoryPath.mjs';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFetchArtifacts as buildConfiguredFetchArtifacts,
  serializeJsonArtifact,
  validateCatalogControlIdentities,
  validateFetchedCatalogArtifact,
  validateFetchedOscalArtifact,
  writeArtifacts,
} from './fetch-catalog.mjs';
import {
  OFFICIAL_CATALOG_PATH,
  assertAllowedGitHubRef,
  assertAllowedUpstreamRepoPath,
  assertRegisteredUpstreamRepoPath,
  resolveOptionalSnapshotSha,
} from './security-guards.mjs';
import { sha256Hex } from './vocabulary-utils.mjs';
import {
  SOURCE_REGISTRY,
  resolveSourceRegistry,
  SUPPORTED_CATALOGS,
  catalogDataFileName,
  catalogMetadataFileName,
  listCatalogArtifactFileNames,
} from '../src/domain/sourceRegistry.mjs';

const SNAPSHOT_SHA = 'a'.repeat(40);
const REPOSITORY_API = 'https://api.github.com/repos/BSI-Bund/Stand-der-Technik-Bibliothek';
const RAW_BASE = 'https://raw.githubusercontent.com/BSI-Bund/Stand-der-Technik-Bibliothek';
const RESULT_NAMESPACE_URL =
  'https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/documentation/namespaces/result.csv';
const PRACTICES_NAMESPACE_PATH = 'documentation/namespaces/practices.csv';
const PRACTICE_ALT_IDENTIFIER = '33333333-3333-4333-8333-333333333333';
const PRACTICES_CSV =
  `Kürzel,Begriff,Definition,UUID\nGC,Governance,Fixture definition,${PRACTICE_ALT_IDENTIFIER}\n`;
const TOPICS_NAMESPACE_PATH = 'documentation/namespaces/topics.csv';
const TOPIC_ALT_IDENTIFIER = '22222222-2222-4222-8222-222222222222';
const TOPICS_CSV =
  `Begriff,Definition,UUID\nFixture,Fixture definition,${TOPIC_ALT_IDENTIFIER}\n`;
const GENERATED_ARTIFACT_FILE_NAMES = ['vocabularies.json', 'upstream-sources-metadata.json'] as const;
/**
 * Ausgabemenge des **realen** Quellregisters. Aus `listCatalogArtifactFileNames`
 * abgeleitet statt fest verdrahtet: jede Lifecycle-Promotion (GSPP-242) fügt
 * genau zwei Katalogdateien hinzu, und eine gepflegte Festliste würde bei
 * jeder weiteren Promotion erneut auseinanderlaufen.
 */
const OUTPUT_ARTIFACT_FILE_NAMES = [
  ...listCatalogArtifactFileNames(),
  ...GENERATED_ARTIFACT_FILE_NAMES,
] as const;
/** Ausgabemenge des Ein-Katalog-Fixtures `MINIMAL_REGISTRY`. */
const MINIMAL_OUTPUT_ARTIFACT_FILE_NAMES = [
  'catalog.json',
  'catalog-metadata.json',
  ...GENERATED_ARTIFACT_FILE_NAMES,
] as const;
/**
 * Der zweite Katalog des Fixtures nutzt einen real registrierten Upstream-Pfad:
 * `assertRegisteredUpstreamRepoPath` ist ein echter Guard und liest bewusst das
 * reale Quellregister, nicht die Fixture-Liste. Schlüssel und Pfad stammen
 * deshalb vom ersten ausgelieferten Katalog neben dem Einstiegskatalog.
 */
const SECOND_SUPPORTED_CATALOG = SUPPORTED_CATALOGS.find((entry) => entry.entryCatalog !== true)!;
const SECOND_CATALOG_PATH = SECOND_SUPPORTED_CATALOG.upstreamPath;
/** Bewusst eine andere gepinnte Version: die Lane darf keine gemeinsame annehmen. */
const SECOND_CATALOG_OSCAL_VERSION = '1.1.2';
const temporaryOutputDirectories = new Set<string>();

/** Die vom echten Grundschutz++-Katalog deklarierte Modellversion (GSPP-283). */
const CATALOG_OSCAL_VERSION = '1.2.3';

const buildFetchArtifacts = (
  logger: Parameters<typeof buildConfiguredFetchArtifacts>[0],
  options: Parameters<typeof buildConfiguredFetchArtifacts>[1] = {},
) => buildConfiguredFetchArtifacts(logger, { snapshotSelection: 'latest', trackedManifest: null, ...options });

/**
 * Minimaler OSCAL-Rumpf für ein Testartefakt. `metadata.oscal-version` ist
 * Pflichtfeld: der Fetch-Guard prüft sie fail-closed gegen die Versionsmatrix
 * und gegen die Registry-Erwartung.
 */
function makeOscalDocumentText(
  rootType: string,
  oscalVersion: string,
  root: Record<string, unknown> = {},
) {
  return `${JSON.stringify({
    [rootType]: {
      metadata: { title: rootType, 'oscal-version': oscalVersion },
      ...root,
    },
  })}\n`;
}

const MINIMAL_REGISTRY = [
  {
    artifactKey: 'catalog-gspp',
    kind: 'oscal',
    oscalVersion: CATALOG_OSCAL_VERSION,
    expectedRootType: 'catalog',
    catalogKey: 'gspp',
    upstreamPath: OFFICIAL_CATALOG_PATH,
    lifecycle: 'supported',
    entryCatalog: true,
    title: 'Grundschutz++ Anwenderkatalog',
  },
  {
    artifactKey: 'namespaces-bsi',
    kind: 'vocabulary-collection',
    upstreamDirectory: 'documentation/namespaces',
    fileSuffix: '.csv',
    lifecycle: 'supported',
    title: 'Offizielle BSI-Namespace-Vokabulare',
  },
] as const;

/**
 * Fixture-Register mit genau zwei `supported`-Katalogen (GSPP-284). Es hält die
 * Ableitung der Ausgabemenge unabhängig davon beobachtbar, wie viele Kataloge
 * das reale Register gerade ausliefert.
 */
const TWO_CATALOG_REGISTRY = [
  MINIMAL_REGISTRY[0],
  {
    artifactKey: SECOND_SUPPORTED_CATALOG.artifactKey,
    kind: 'oscal',
    oscalVersion: SECOND_CATALOG_OSCAL_VERSION,
    expectedRootType: 'catalog',
    catalogKey: SECOND_SUPPORTED_CATALOG.catalogKey,
    upstreamPath: SECOND_CATALOG_PATH,
    lifecycle: 'supported',
    title: 'Zweitkatalog',
  },
  MINIMAL_REGISTRY[1],
] as const;
const SECOND_DATA_FILE = catalogDataFileName(TWO_CATALOG_REGISTRY[1]);
const SECOND_METADATA_FILE = catalogMetadataFileName(TWO_CATALOG_REGISTRY[1]);

const LINEAGE_PROFILE_PATH = 'control_layer/Grundschutz++/sources/profiles/Grundschutz++-profile.json';
const LINEAGE_SOURCE_FIXTURES = [
  ['control_layer/Kernel/BSI-Stand-der-Technik-Kernel-catalog.json', '../../../Kernel/BSI-Stand-der-Technik-Kernel-catalog.json'],
  ['control_layer/Grundschutz++/sources/catalogs/Methodik-Grundschutz++/BSI-Methodik-Grundschutz++-catalog.json', '../catalogs/Methodik-Grundschutz++/BSI-Methodik-Grundschutz++-catalog.json'],
  ['control_layer/Risikomanagement/BSI-Anforderungen-zum-Risikomanagement-catalog.json', '../../../Risikomanagement/BSI-Anforderungen-zum-Risikomanagement-catalog.json'],
].map(([path, href], index) => ({
  path,
  href,
  resourceUuid: `2222222${index}-2222-4222-8222-222222222222`,
  documentUuid: `3333333${index}-3333-4333-8333-333333333333`,
}));
const LINEAGE_REGISTRY = [
  { ...MINIMAL_REGISTRY[0], profileUpstreamPath: LINEAGE_PROFILE_PATH },
  MINIMAL_REGISTRY[1],
] as const;

/** Schemagültige Metadaten für Begleitartefakte (OSCAL 1.1.3). */
function companionMetadata(title: string) {
  return { title, 'last-modified': '2026-08-13T00:00:00Z', version: '2026-08-13', 'oscal-version': '1.1.3' };
}

function makeValidProfileText(sources: ReadonlyArray<{ href: string; resourceUuid: string }>) {
  return `${JSON.stringify({
    profile: {
      uuid: '11111111-1111-4111-8111-111111111111',
      metadata: companionMetadata('Grundschutz++ Profil'),
      imports: sources.map(({ resourceUuid }) => ({ href: `#${resourceUuid}`, 'include-all': {} })),
      'back-matter': {
        resources: sources.map(({ href, resourceUuid }) => ({ uuid: resourceUuid, rlinks: [{ href }] })),
      },
    },
  })}\n`;
}

function makeValidCatalogText(title: string, uuid: string) {
  return `${JSON.stringify({ catalog: { uuid, metadata: companionMetadata(title) } })}\n`;
}

type RawContents = string | Buffer;
type RawFileMap = Map<string, RawContents>;
type ResponseFactory = (attempt: number) => Response | Promise<Response>;
type RawResponseFactory = (
  path: string,
  contents: RawContents,
) => Response | Promise<Response>;

function inputUrl(input: string | URL | Request) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.toString() : input.url;
}

function bufferFrom(contents: RawContents) {
  return Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
}

function gitBlobSha(contents: RawContents) {
  const buffer = bufferFrom(contents);
  return createHash('sha1')
    .update(`blob ${buffer.length}\0`)
    .update(buffer)
    .digest('hex');
}

function rawUrl(repoPath: string, snapshotSha = SNAPSHOT_SHA) {
  return `${RAW_BASE}/${snapshotSha}/${encodeRepositoryPath(repoPath)}`;
}

function makeTreeEntry(path: string, contents: RawContents) {
  const buffer = bufferFrom(contents);
  return {
    path,
    mode: '100644',
    type: 'blob',
    sha: gitBlobSha(buffer),
    size: buffer.length,
  };
}

function makeTreeResponse(rawByPath: RawFileMap, extraEntries: ReturnType<typeof makeTreeEntry>[] = []) {
  return {
    truncated: false,
    tree: [
      ...[...rawByPath].map(([path, contents]) => makeTreeEntry(path, contents)),
      ...extraEntries,
    ],
  };
}

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  });
}

function responseWithContents(contents: RawContents) {
  const body = Buffer.isBuffer(contents) ? new Uint8Array(contents) : contents;
  return new Response(body);
}

function installSnapshotFetch({
  rawByPath,
  snapshotSha = SNAPSHOT_SHA,
  branchSha = snapshotSha,
  repositoryResponse,
  branchResponse,
  commitResponse,
  rawResponse,
}: {
  rawByPath: RawFileMap;
  snapshotSha?: string;
  branchSha?: string;
  repositoryResponse?: ResponseFactory;
  branchResponse?: ResponseFactory;
  commitResponse?: ResponseFactory;
  rawResponse?: RawResponseFactory;
}) {
  let repositoryAttempts = 0;
  let branchAttempts = 0;
  let commitAttempts = 0;

  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = inputUrl(input);

    if (url === REPOSITORY_API) {
      repositoryAttempts += 1;
      return repositoryResponse?.(repositoryAttempts) ?? jsonResponse({ default_branch: 'main' });
    }

    if (url === `${REPOSITORY_API}/branches/main`) {
      branchAttempts += 1;
      return branchResponse?.(branchAttempts) ?? jsonResponse({ commit: { sha: branchSha } });
    }

    if (url === `${REPOSITORY_API}/commits/${snapshotSha}`) {
      commitAttempts += 1;
      return commitResponse?.(commitAttempts) ?? jsonResponse({
        commit: { committer: { date: '2026-04-03T00:00:00.000Z' } },
      });
    }

    for (const [path, contents] of rawByPath) {
      if (url === rawUrl(path, snapshotSha)) {
        return rawResponse?.(path, contents) ?? responseWithContents(contents);
      }
    }

    throw new Error(`Unexpected fetch: ${url}`);
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    getRepositoryAttempts: () => repositoryAttempts,
  };
}

function makeCatalogText(
  namespaceUrls: string[] = [],
  { oscalVersion = CATALOG_OSCAL_VERSION, uuid = 'demo' } = {},
) {
  const controls = namespaceUrls.length === 0
    ? []
    : [
        {
          id: 'CTRL.1',
          props: [
            { name: 'alt-identifier', value: '11111111-1111-4111-8111-111111111111' },
            ...namespaceUrls.map((namespaceUrl, index) => ({
              name: `namespace-${index}`,
              value: `value-${index}`,
              ns: namespaceUrl,
            })),
          ],
        },
      ];
  const groups = [
    {
      id: 'GC',
      props: [{ name: 'alt-identifier', value: PRACTICE_ALT_IDENTIFIER }],
      groups: [
        {
          id: 'GC.1',
          props: [{ name: 'alt-identifier', value: TOPIC_ALT_IDENTIFIER }],
          controls,
        },
      ],
    },
  ];

  return `${JSON.stringify({
    catalog: {
      uuid,
      metadata: { title: 'Grundschutz++', 'oscal-version': oscalVersion },
      groups,
    },
  }, null, 2)}\n`;
}

function makeMinimalFetchInput(
  namespaceFiles: RawFileMap = new Map(),
  catalogNamespaceUrls = [...namespaceFiles.keys()].map(
    (path) => `https://github.com/BSI-Bund/Stand-der-Technik-Bibliothek/tree/main/${path}`,
  ),
  includePractices = true,
) {
  const materializedNamespaceFiles = new Map(namespaceFiles);
  if (includePractices && !materializedNamespaceFiles.has(PRACTICES_NAMESPACE_PATH)) {
    materializedNamespaceFiles.set(PRACTICES_NAMESPACE_PATH, PRACTICES_CSV);
  }
  if (!materializedNamespaceFiles.has(TOPICS_NAMESPACE_PATH)) {
    materializedNamespaceFiles.set(TOPICS_NAMESPACE_PATH, TOPICS_CSV);
  }
  const catalogText = makeCatalogText(catalogNamespaceUrls);
  const rawByPath = new Map<string, RawContents>([
    [OFFICIAL_CATALOG_PATH, catalogText],
    ...materializedNamespaceFiles,
  ]);
  return {
    catalogText,
    namespaceFiles: materializedNamespaceFiles,
    rawByPath,
    treeResponse: makeTreeResponse(rawByPath),
  };
}

function parseArtifactJson(
  payload: Awaited<ReturnType<typeof buildFetchArtifacts>>,
  fileName: string,
) {
  const artifact = payload.artifacts.find((currentArtifact) => currentArtifact.fileName === fileName);
  expect(artifact).toBeDefined();
  return JSON.parse(Buffer.from(artifact!.contentsBase64, 'base64').toString('utf8'));
}

function makeWritePayload() {
  return {
    artifacts: OUTPUT_ARTIFACT_FILE_NAMES.map((fileName) => ({
      fileName,
      contentsBase64: Buffer.from(`bytes:${fileName}\0`, 'utf8').toString('base64'),
    })),
    summary: {},
  };
}

async function makeTemporaryOutputDirectoryPath() {
  const parentDirectory = await mkdtemp(join(tmpdir(), 'fetch-catalog-writer-'));
  temporaryOutputDirectories.add(parentDirectory);
  return join(parentDirectory, 'output');
}

async function buildMinimalArtifacts({
  namespaceFiles = new Map<string, RawContents>(),
  catalogNamespaceUrls,
  includePractices = true,
  treeResponse,
  fetchOptions = {},
}: {
  namespaceFiles?: RawFileMap;
  catalogNamespaceUrls?: string[];
  includePractices?: boolean;
  treeResponse?: ReturnType<typeof makeTreeResponse>;
  fetchOptions?: Partial<Parameters<typeof installSnapshotFetch>[0]>;
} = {}) {
  const input = makeMinimalFetchInput(
    namespaceFiles,
    catalogNamespaceUrls,
    includePractices,
  );
  const installed = installSnapshotFetch({
    rawByPath: input.rawByPath,
    ...fetchOptions,
  });
  const payload = await buildFetchArtifacts(
    { log: () => {}, warn: () => {} },
    {
      retryDelaysMs: [0, 0],
      registryEntries: MINIMAL_REGISTRY,
      treeResponse: treeResponse ?? input.treeResponse,
    },
  );
  return { ...input, ...installed, payload };
}

describe('fetch-catalog', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await Promise.all(
      [...temporaryOutputDirectories].map((directory) => rm(directory, { recursive: true, force: true })),
    );
    temporaryOutputDirectories.clear();
  });

  it('writes exactly the allowlisted artifacts with unchanged bytes', async () => {
    const payload = makeWritePayload();
    const outputDirectory = await makeTemporaryOutputDirectoryPath();

    await writeArtifacts(payload, outputDirectory);

    await expect(
      readdir(outputDirectory).then((fileNames) => fileNames.sort()),
    ).resolves.toEqual([...OUTPUT_ARTIFACT_FILE_NAMES].sort());
    for (const artifact of payload.artifacts) {
      const writtenBytes = await readFile(join(outputDirectory, artifact.fileName));
      const expectedBytes = Buffer.from(artifact.contentsBase64, 'base64');
      expect(writtenBytes).toEqual(expectedBytes);
      expect(sha256Hex(writtenBytes)).toBe(sha256Hex(expectedBytes));
    }
  });

  it.each([
    {
      name: 'a missing artifacts section',
      payload: { summary: {} },
      message: 'fetch-catalog payload is missing required sections',
    },
    {
      name: 'an invalid artifact record',
      payload: { artifacts: [null], summary: {} },
      message: 'fetch-catalog payload contains an invalid artifact record',
    },
    {
      name: 'an unexpected artifact file name',
      payload: {
        ...makeWritePayload(),
        artifacts: [
          ...makeWritePayload().artifacts.slice(0, -1),
          { fileName: '../unexpected.json', contentsBase64: 'e30K' },
        ],
      },
      message: 'fetch-catalog payload contains an unexpected file: ../unexpected.json',
    },
    {
      name: 'a duplicate artifact file name',
      payload: {
        ...makeWritePayload(),
        artifacts: [
          ...makeWritePayload().artifacts,
          makeWritePayload().artifacts[0],
        ],
      },
      message: 'fetch-catalog payload contains a duplicate file: catalog.json',
    },
    {
      name: 'a missing allowlisted artifact',
      payload: {
        ...makeWritePayload(),
        artifacts: makeWritePayload().artifacts.slice(0, -1),
      },
      message: 'fetch-catalog payload omitted expected file: upstream-sources-metadata.json',
    },
  ])('rejects $name before creating the output directory', async ({ payload, message }) => {
    const outputDirectory = await makeTemporaryOutputDirectoryPath();

    await expect(writeArtifacts(payload, outputDirectory)).rejects.toThrow(message);
    await expect(readdir(outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('accepts only full hexadecimal snapshot SHAs', () => {
    expect(resolveOptionalSnapshotSha('a'.repeat(40))).toBe('a'.repeat(40));
    expect(resolveOptionalSnapshotSha('latest')).toBe('');
    expect(() => resolveOptionalSnapshotSha(undefined)).toThrow(TypeError);
    expect(() => resolveOptionalSnapshotSha(undefined)).toThrow(
      'BSI_SNAPSHOT_SHA must be set to "latest" or a 40-character hexadecimal commit SHA',
    );
    expect(() => resolveOptionalSnapshotSha('   ')).toThrow(
      'BSI_SNAPSHOT_SHA must be set to "latest" or a 40-character hexadecimal commit SHA',
    );
    expect(() => resolveOptionalSnapshotSha('main')).toThrow(
      'BSI_SNAPSHOT_SHA must be set to "latest" or a 40-character hexadecimal commit SHA',
    );
  });

  it('accepts only allowed upstream repository paths', () => {
    expect(assertAllowedUpstreamRepoPath(OFFICIAL_CATALOG_PATH)).toBe(OFFICIAL_CATALOG_PATH);
    expect(assertAllowedUpstreamRepoPath('documentation/namespaces/result.csv')).toBe(
      'documentation/namespaces/result.csv',
    );
    expect(() => assertAllowedUpstreamRepoPath('../secret.txt')).toThrow(
      'Unsafe upstream repository path: ../secret.txt',
    );
    expect(() => assertAllowedUpstreamRepoPath('Dokumentation/readme.md')).toThrow(
      'Upstream repository path is outside the allowed BSI contract: Dokumentation/readme.md',
    );
  });

  it('accepts only safe GitHub refs', () => {
    expect(assertAllowedGitHubRef('main')).toBe('main');
    expect(assertAllowedGitHubRef('feature/catalog-sync')).toBe('feature/catalog-sync');
    expect(() => assertAllowedGitHubRef('../main')).toThrow('GitHub ref contains unsafe characters');
  });

  it('preserves the original fetched catalog bytes after validation', () => {
    const rawCatalog = Buffer.from(
      '{\n "catalog" : { "uuid":"demo","metadata":{"title":"Grundschutz++","oscal-version":"1.1.3"}, "groups":[ ] }\n}\n',
      'utf8',
    );
    const artifact = validateFetchedCatalogArtifact(rawCatalog);

    expect(artifact.json).toEqual({
      catalog: {
        uuid: 'demo',
        metadata: { title: 'Grundschutz++', 'oscal-version': '1.1.3' },
        groups: [],
      },
    });
    expect(artifact.buffer).toEqual(rawCatalog);
  });

  it('rejects fetched catalogs that are not valid JSON', () => {
    expect(() => validateFetchedCatalogArtifact(Buffer.from('{catalog:', 'utf8'))).toThrow(
      'Katalog enthält kein gültiges JSON.',
    );
  });

  it('rejects fetched catalogs without the top-level catalog object', () => {
    expect(() => validateFetchedCatalogArtifact(Buffer.from('{"controls":[]}', 'utf8'))).toThrow(
      'Katalogwurzel muss ein JSON-Objekt sein.',
    );
  });

  it('validates OSCAL artifacts against their expected root type', () => {
    const profileBuffer = Buffer.from(
      '{"profile":{"uuid":"demo","metadata":{"oscal-version":"1.1.3"}}}',
      'utf8',
    );
    const artifact = validateFetchedOscalArtifact(profileBuffer, 'profile');

    expect(artifact.json).toEqual({
      profile: { uuid: 'demo', metadata: { 'oscal-version': '1.1.3' } },
    });
    expect(artifact.buffer).toEqual(profileBuffer);
    expect(artifact.schemaPin.oscalVersion).toBe('1.1.3');
    expect(artifact.schemaPin.schemaFileName).toBe('oscal_profile_schema.json');
  });

  it('rejects OSCAL root-type mismatches in both directions', () => {
    const catalogBuffer = Buffer.from('{"catalog":{"uuid":"demo"}}', 'utf8');
    const profileBuffer = Buffer.from('{"profile":{"uuid":"demo"}}', 'utf8');

    expect(() => validateFetchedOscalArtifact(catalogBuffer, 'profile')).toThrow(
      'Profilwurzel muss ein JSON-Objekt sein.',
    );
    expect(() => validateFetchedOscalArtifact(profileBuffer, 'catalog')).toThrow(
      'Katalogwurzel muss ein JSON-Objekt sein.',
    );
  });

  it('rejects conflicting OSCAL roots even when the expected root exists', () => {
    const conflicting = Buffer.from(
      '{"catalog":{"uuid":"catalog"},"profile":{"uuid":"profile"}}',
      'utf8',
    );

    expect(() => validateFetchedOscalArtifact(conflicting, 'catalog')).toThrow(
      'Katalog enthält widersprüchliche OSCAL-Wurzeln: catalog, profile.',
    );
  });

  describe('OSCAL-Versionsprüfung (GSPP-283)', () => {
    function oscalBuffer(rootType: string, metadata: unknown, extra: Record<string, unknown> = {}) {
      return Buffer.from(JSON.stringify({ [rootType]: { uuid: 'demo', metadata }, ...extra }), 'utf8');
    }

    it('rejects an artifact without metadata.oscal-version fail-closed', () => {
      expect(() => validateFetchedOscalArtifact(oscalBuffer('catalog', { title: 'x' }), 'catalog'))
        .toThrow('OSCAL_VERSION_MISSING');
    });

    it('rejects an unpinned version instead of falling back to a neighbouring one', () => {
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('catalog', { 'oscal-version': '1.0.4' }),
        'catalog',
      )).toThrow('OSCAL_ROOT_VERSION_UNSUPPORTED');
    });

    it('rejects a mapping-collection below OSCAL 1.2.0 as an impossible combination', () => {
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('mapping-collection', { 'oscal-version': '1.1.3' }),
        'mapping-collection',
      )).toThrow('OSCAL_ROOT_VERSION_IMPOSSIBLE');
    });

    it('rejects a present null $schema directive instead of treating it as absent', () => {
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('catalog', { 'oscal-version': '1.1.3' }, { $schema: null }),
        'catalog',
      )).toThrow('OSCAL_SCHEMA_DIRECTIVE_CONFLICT');
    });

    it('rejects a $schema directive that contradicts the declared version', () => {
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('mapping-collection', { 'oscal-version': '1.2.2' }, {
          $schema: 'http://csrc.nist.gov/ns/oscal/1.2.1/oscal-mapping-schema.json',
        }),
        'mapping-collection',
      )).toThrow('OSCAL_SCHEMA_DIRECTIVE_CONFLICT');
    });

    it('accepts the real BSI $schema directive that agrees with the declared version', () => {
      const artifact = validateFetchedOscalArtifact(
        oscalBuffer('mapping-collection', {
          // Reale BSI-Dokumentversion: kein Versionsindikator, darf nicht als solcher gelesen werden.
          version: 'gsmap-oscal-export-v1',
          'oscal-version': '1.2.1',
        }, { $schema: 'http://csrc.nist.gov/ns/oscal/1.2.1/oscal-mapping-schema.json' }),
        'mapping-collection',
      );

      expect(artifact.schemaPin.oscalVersion).toBe('1.2.1');
      expect(artifact.schemaPin.releaseTag).toBe('v1.2.1');
    });

    it('binds a v-prefixed version exactly and never normalizes it for class 1 (GSPP-357)', () => {
      // Die Präfixnormalisierung ist Klasse 2 vorbehalten; ein BSI-Artefakt
      // muss seine Version exakt so deklarieren, wie Registry und Matrix sie
      // führen — mit und ohne Registry-Erwartung.
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('catalog', { 'oscal-version': 'v1.2.2' }),
        'catalog',
      )).toThrow('[OSCAL_VERSION_MALFORMED]');
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('catalog', { 'oscal-version': 'v1.2.2' }),
        'catalog',
        { artifactKey: 'catalog-gspp', expectedOscalVersion: '1.2.2' },
      )).toThrow('[OSCAL_VERSION_MALFORMED]');
    });

    it('rejects a declared version that deviates from the source registry expectation', () => {
      expect(() => validateFetchedOscalArtifact(
        oscalBuffer('catalog', { 'oscal-version': '1.2.2' }),
        'catalog',
        { artifactKey: 'catalog-gspp', expectedOscalVersion: '1.1.3' },
      )).toThrow('Deklarierte OSCAL-Version weicht vom Quellregister ab');
    });
  });

  it('rejects unknown expected root types', () => {
    expect(() => validateFetchedOscalArtifact(
      Buffer.from('{"catalog":{"uuid":"demo"}}', 'utf8'),
      'plan',
    )).toThrow('Unbekannter OSCAL-Root-Typ');
  });

  it('rejects controls with a missing alt-identifier', () => {
    expect(() => validateCatalogControlIdentities({
      catalog: {
        groups: [{ controls: [{ id: 'CTRL.1', props: [] }] }],
      },
    }, 'catalog-gspp')).toThrow(
      'Datenqualitätsfehler in catalog-gspp: Control CTRL.1 hat keinen alt-identifier.',
    );
  });

  it('rejects duplicate alt-identifiers across nested catalog groups', () => {
    const duplicate = '11111111-1111-4111-8111-111111111111';
    expect(() => validateCatalogControlIdentities({
      catalog: {
        groups: [
          {
            controls: [{
              id: 'CTRL.1',
              props: [{ name: 'alt-identifier', value: duplicate }],
            }],
            groups: [{
              controls: [{
                id: 'CTRL.2',
                props: [{ name: 'alt-identifier', value: duplicate }],
              }],
            }],
          },
        ],
      },
    }, 'catalog-gspp')).toThrow(
      `alt-identifier ${duplicate} ist für CTRL.1 und CTRL.2 doppelt`,
    );
  });

  it('rejects duplicate alt-identifiers when the first control has an empty ID', () => {
    const duplicate = '11111111-1111-4111-8111-111111111111';
    expect(() => validateCatalogControlIdentities({
      catalog: {
        controls: [
          {
            id: '',
            props: [{ name: 'alt-identifier', value: duplicate }],
          },
          {
            id: 'CTRL.2',
            props: [{ name: 'alt-identifier', value: duplicate }],
          },
        ],
      },
    }, 'catalog-gspp')).toThrow(
      `alt-identifier ${duplicate} ist für <ohne ID> und CTRL.2 doppelt`,
    );
  });

  it('aborts when the upstream snapshot cannot be resolved after retries', async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal('fetch', globalFetch);
    const fetchImpl = vi.fn(async () => new Response('Service Unavailable', {
      status: 503,
      statusText: 'Service Unavailable',
    }));

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { fetchImpl, retryDelaysMs: [0, 0], registryEntries: MINIMAL_REGISTRY },
    )).rejects.toThrow('Build abgebrochen, damit nicht ungepinnt von main geladen wird');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('does not retry a non-standard status above 599 (GSPP-359)', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 600,
      statusText: 'Nonstandard',
      text: async () => 'nonstandard',
    }) as unknown as Response);

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { fetchImpl, retryDelaysMs: [0, 0], registryEntries: MINIMAL_REGISTRY },
    )).rejects.toThrow('fehlgeschlagen: 600 Nonstandard');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps the transport error text of an exhausted retry in the abort reason', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('UND_ERR_SOCKET: other side closed');
    });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { fetchImpl, retryDelaysMs: [0, 0], registryEntries: MINIMAL_REGISTRY },
    )).rejects.toThrow('UND_ERR_SOCKET: other side closed');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('aborts when the default branch does not expose an exact commit SHA', async () => {
    installSnapshotFetch({
      rawByPath: new Map(),
      branchSha: 'not-a-commit',
    });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY },
    )).rejects.toThrow('GitHub branch main enthält keine gültige Commit-SHA.');
  });

  it('continues with an unknown commit date when snapshot metadata is unavailable', async () => {
    const input = makeMinimalFetchInput();
    const warn = vi.fn();
    installSnapshotFetch({
      rawByPath: input.rawByPath,
      commitResponse: () => new Response('rate limited', {
        status: 429,
        statusText: 'Too Many Requests',
      }),
    });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn },
      {
        retryDelaysMs: [0, 0],
        registryEntries: MINIMAL_REGISTRY,
        treeResponse: input.treeResponse,
      },
    );
    const metadata = parseArtifactJson(payload, 'catalog-metadata.json');

    expect(metadata.source.commit_sha).toBe(SNAPSHOT_SHA);
    expect(metadata.source.commit_date).toBe('unknown');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`Commit-Metadaten für aufgelösten Snapshot ${SNAPSHOT_SHA} nicht laden`),
    );
  });

  it('retries transient GitHub API errors and succeeds on a later attempt', async () => {
    const input = makeMinimalFetchInput();
    const installed = installSnapshotFetch({
      rawByPath: input.rawByPath,
      repositoryResponse: (attempt) => attempt === 1
        ? new Response('temporary', { status: 503, statusText: 'Service Unavailable' })
        : jsonResponse({ default_branch: 'main' }),
    });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        retryDelaysMs: [0, 0],
        registryEntries: MINIMAL_REGISTRY,
        treeResponse: input.treeResponse,
      },
    );

    expect(installed.getRepositoryAttempts()).toBe(2);
    expect(parseArtifactJson(payload, 'catalog-metadata.json').source.commit_sha).toBe(SNAPSHOT_SHA);
  });

  it('does not retry non-transient GitHub API errors', async () => {
    const fetchImpl = vi.fn(async () => new Response('Not Found', { status: 404, statusText: 'Not Found' }));

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { fetchImpl, retryDelaysMs: [0, 0], registryEntries: MINIMAL_REGISTRY },
    )).rejects.toThrow('Build abgebrochen, damit nicht ungepinnt von main geladen wird');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('truncates oversized response bodies in error messages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`<html>${'x'.repeat(60000)}</html>`, {
      status: 503,
      statusText: 'Service Unavailable',
    })));

    const error = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { retryDelaysMs: [], registryEntries: MINIMAL_REGISTRY },
    ).then(
      () => new Error('buildFetchArtifacts hätte fehlschlagen müssen'),
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('gekürzt');
    expect((error as Error).message.length).toBeLessThan(1000);
  });

  it('rejects a catalog whose raw bytes do not match the tree blob SHA', async () => {
    const input = makeMinimalFetchInput();
    const treeResponse = makeTreeResponse(input.rawByPath);
    const catalogEntry = treeResponse.tree.find((entry) => entry.path === OFFICIAL_CATALOG_PATH)!;
    catalogEntry.sha = 'f'.repeat(40);
    installSnapshotFetch({ rawByPath: input.rawByPath });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        registryEntries: MINIMAL_REGISTRY,
        treeResponse,
      },
    )).rejects.toThrow(`Git-Blob-SHA stimmt nicht mit dem BSI-Tree überein: ${OFFICIAL_CATALOG_PATH}`);
  });

  it('rejects a catalog whose raw size does not match the tree size', async () => {
    const input = makeMinimalFetchInput();
    const treeResponse = makeTreeResponse(input.rawByPath);
    const catalogEntry = treeResponse.tree.find((entry) => entry.path === OFFICIAL_CATALOG_PATH)!;
    catalogEntry.size += 1;
    installSnapshotFetch({ rawByPath: input.rawByPath });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        registryEntries: MINIMAL_REGISTRY,
        treeResponse,
      },
    )).rejects.toThrow(`Dateigröße stimmt nicht mit dem BSI-Tree überein: ${OFFICIAL_CATALOG_PATH}`);
  });

  it('aborts an oversized artifact download before the whole body is transferred', async () => {
    // GSPP-324: Die Baumgröße ist die engere Schranke. Ein Artefakt, das mehr
    // Bytes liefert als der Tree ausweist, muss abbrechen, bevor alles im
    // Speicher liegt — nicht erst beim nachgelagerten Größenabgleich.
    const input = makeMinimalFetchInput();
    const treeResponse = makeTreeResponse(input.rawByPath);
    const oversized = 4 * 1024 * 1024;
    let emittedBytes = 0;

    installSnapshotFetch({
      rawByPath: input.rawByPath,
      rawResponse: (path, contents) => {
        if (path !== OFFICIAL_CATALOG_PATH) return responseWithContents(contents);
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (emittedBytes >= oversized) {
              controller.close();
              return;
            }
            const size = Math.min(64 * 1024, oversized - emittedBytes);
            emittedBytes += size;
            controller.enqueue(new Uint8Array(size));
          },
        });
        return new Response(stream);
      },
    });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse },
    )).rejects.toThrow(`Dateigröße stimmt nicht mit dem BSI-Tree überein: ${OFFICIAL_CATALOG_PATH}`);

    // Entscheidend: die 4 MiB sind nicht vollständig geflossen.
    expect(emittedBytes).toBeLessThan(oversized);
  });

  it('marks an invalid companion as blocked-by-upstream without aborting the fetch', async () => {
    const companionPath = 'implementation_layer/Broken/Broken-component_definition.json';
    const validPath = 'control_layer/Valid/Valid-catalog.json';
    const input = makeMinimalFetchInput();
    input.rawByPath.set(companionPath, '{"component-definition":{"uuid":"not-schema-valid"}}');
    input.rawByPath.set(validPath, makeValidCatalogText('Valid', '44444444-4444-4444-8444-444444444444'));
    installSnapshotFetch({ rawByPath: input.rawByPath });
    const warn = vi.fn();

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    );

    const files = parseArtifactJson(payload, 'upstream-sources-metadata.json').manifest.files;
    expect(files.find((file: { path: string }) => file.path === companionPath)).toMatchObject({
      artifactKey: 'implementation-layer-broken-broken-component-definition',
      rootType: 'component-definition',
      lifecycle: 'blocked-by-upstream',
    });
    expect(files.find((file: { path: string }) => file.path === validPath)).toMatchObject({
      rootType: 'catalog',
      lifecycle: 'preview',
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(companionPath));
    expect(payload.artifacts.map((artifact) => artifact.fileName)).toEqual(MINIMAL_OUTPUT_ARTIFACT_FILE_NAMES);
  });

  it('keeps a tracked companion key, derives a new one and aborts on a key collision', async () => {
    const trackedPath = 'control_layer/Tracked/Tracked-catalog.json';
    const newPath = 'control_layer/New/New-catalog.json';
    const input = makeMinimalFetchInput();
    input.rawByPath.set(trackedPath, makeValidCatalogText('Tracked', '44444444-4444-4444-8444-444444444444'));
    input.rawByPath.set(newPath, makeValidCatalogText('New', '55555555-5555-4555-8555-555555555555'));
    installSnapshotFetch({ rawByPath: input.rawByPath });
    const trackedManifest = { files: [{ artifactKey: 'catalog-source-tracked', rootType: 'catalog', path: trackedPath }] };

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath), trackedManifest },
    );
    const files = parseArtifactJson(payload, 'upstream-sources-metadata.json').manifest.files;
    expect(files.find((file: { path: string }) => file.path === trackedPath)?.artifactKey).toBe('catalog-source-tracked');
    expect(files.find((file: { path: string }) => file.path === newPath)?.artifactKey).toBe('control-layer-new-new-catalog');

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        registryEntries: MINIMAL_REGISTRY,
        treeResponse: makeTreeResponse(input.rawByPath),
        trackedManifest: { files: [{ artifactKey: 'catalog-gspp', rootType: 'catalog', path: trackedPath }] },
      },
    )).rejects.toThrow(`Schlüsselkollision für Begleitartefakt ${trackedPath}: catalog-gspp`);
  });

  it.each([
    ['a missing product artifact', (raw: RawFileMap) => raw.delete(OFFICIAL_CATALOG_PATH), 'fehlt im vollständigen BSI-Tree'],
    ['an invalid product artifact', (raw: RawFileMap) => raw.set(OFFICIAL_CATALOG_PATH, '{"profile":{}}'), 'Katalogwurzel'],
  ])('aborts the fetch for %s', async (_label, mutate, message) => {
    const input = makeMinimalFetchInput();
    mutate(input.rawByPath);
    installSnapshotFetch({ rawByPath: input.rawByPath });

    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    )).rejects.toThrow(message);
  });

  it('aborts the fetch when a registered profile is missing or not a valid profile', async () => {
    const input = makeMinimalFetchInput();
    installSnapshotFetch({ rawByPath: input.rawByPath });
    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: LINEAGE_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    )).rejects.toThrow(`Registriertes Artefakt fehlt im vollständigen BSI-Tree: ${LINEAGE_PROFILE_PATH}`);

    input.rawByPath.set(LINEAGE_PROFILE_PATH, '{"profile":{"uuid":"not-schema-valid"}}');
    installSnapshotFetch({ rawByPath: input.rawByPath });
    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: LINEAGE_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    )).rejects.toThrow(`Profil von catalog-gspp ist kein gültiges OSCAL-Profil: ${LINEAGE_PROFILE_PATH}`);
  });

  it.each(['  Katalog ++ — ü\n', ' '])('copies the upstream title unchanged: %j', async (title) => {
    const input = makeMinimalFetchInput();
    const document = JSON.parse(input.catalogText);
    document.catalog.metadata.title = title;
    input.rawByPath.set(OFFICIAL_CATALOG_PATH, JSON.stringify(document));
    installSnapshotFetch({ rawByPath: input.rawByPath });
    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    );
    expect(parseArtifactJson(payload, 'catalog-metadata.json').title).toBe(title);
    expect(parseArtifactJson(payload, 'catalog.json').catalog.metadata.title).toBe(title);
  });

  it.each([undefined, '', null, 42, {}, []].map((title) => ({ title })))('rejects an invalid upstream title with artifactKey: %j', async ({ title }) => {
    const input = makeMinimalFetchInput();
    const document = JSON.parse(input.catalogText);
    document.catalog.metadata.title = title;
    input.rawByPath.set(OFFICIAL_CATALOG_PATH, JSON.stringify(document));
    installSnapshotFetch({ rawByPath: input.rawByPath });
    await expect(buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    )).rejects.toThrow(/catalog-gspp.*title/);
  });

  it('counts root, grouped and nested controls in the catalog metadata', async () => {
    const input = makeMinimalFetchInput();
    const document = JSON.parse(input.catalogText);
    const control = (id: string, value: string) => ({ id, props: [{ name: 'alt-identifier', value }] });
    document.catalog.controls = [control('ROOT', 'root')];
    document.catalog.groups[0].groups[0].controls = [{
      ...control('GC.1.1', 'parent'),
      controls: [control('GC.1.1.1', 'nested')],
    }];
    input.rawByPath.set(OFFICIAL_CATALOG_PATH, JSON.stringify(document));
    installSnapshotFetch({ rawByPath: input.rawByPath });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    );

    expect(parseArtifactJson(payload, 'catalog-metadata.json').controlCount).toBe(3);
  });

  it('übernimmt Zielgruppe und Norm aus den Katalog-Metadaten nur als nicht-leere Strings', async () => {
    const input = makeMinimalFetchInput();
    const document = JSON.parse(input.catalogText);
    document.catalog.metadata.props = [
      { name: 'scope_target_audience', value: 'Bundesbehörden' },
      { name: 'scope_implements_norm', value: '' },
    ];
    input.rawByPath.set(OFFICIAL_CATALOG_PATH, JSON.stringify(document));
    installSnapshotFetch({ rawByPath: input.rawByPath });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: MINIMAL_REGISTRY, treeResponse: makeTreeResponse(input.rawByPath) },
    );

    const metadata = parseArtifactJson(payload, 'catalog-metadata.json');
    expect(metadata.targetAudience).toBe('Bundesbehörden');
    expect(metadata).not.toHaveProperty('implementsNorm');
  });

  it('emits catalog.json with exact upstream bytes and local build metadata', async () => {
    vi.stubEnv('GITHUB_RUN_ID', undefined);
    vi.stubEnv('GITHUB_REPOSITORY', undefined);
    vi.stubEnv('GITHUB_SERVER_URL', undefined);
    const { catalogText, payload } = await buildMinimalArtifacts();
    const rawCatalogBuffer = Buffer.from(catalogText, 'utf8');
    const catalogArtifact = payload.artifacts.find((artifact) => artifact.fileName === 'catalog.json');
    const metadata = parseArtifactJson(payload, 'catalog-metadata.json');

    expect(catalogArtifact).toBeDefined();
    expect(Buffer.from(catalogArtifact!.contentsBase64, 'base64')).toEqual(rawCatalogBuffer);
    expect(metadata.artifactKey).toBe('catalog-gspp');
    expect(metadata.integrity.sha256).toBe(sha256Hex(rawCatalogBuffer));
    expect(metadata.integrity.size_bytes).toBe(rawCatalogBuffer.length);
    expect(metadata.source.git_blob_sha).toBe(gitBlobSha(rawCatalogBuffer));
    expect(metadata.source.upstream_sha256).toBe(metadata.integrity.sha256);
    expect(metadata.build.workflow_run_id).toBe('local');
    expect(metadata.build.workflow_run_url).toBeNull();
  });

  it('rejects duplicate Practice UUIDs before emitting artifacts', async () => {
    await expect(buildMinimalArtifacts({
      namespaceFiles: new Map([
        [
          PRACTICES_NAMESPACE_PATH,
          'Kürzel,Begriff,Definition,UUID\nGC,Governance,Definition,practice-uuid-1\nISMS,Management,Definition,practice-uuid-1\n',
        ],
      ]),
    })).rejects.toThrow('Practice-UUID-Integrität');
  });

  it('rejects missing or unmatched practices.csv coverage before emitting artifacts', async () => {
    await expect(buildMinimalArtifacts({
      includePractices: false,
    })).rejects.toThrow('practices.csv fehlt');

    await expect(buildMinimalArtifacts({
      namespaceFiles: new Map([
        [
          PRACTICES_NAMESPACE_PATH,
          'Kürzel,Begriff,Definition,UUID\nGC,Governance,Definition,unmatched-practice-uuid\n',
        ],
      ]),
    })).rejects.toThrow('Practice-UUID-Integrität');
  });

  it('persists the measured Practice UUID coverage in upstream provenance', async () => {
    const { payload } = await buildMinimalArtifacts();
    const upstreamMetadata = parseArtifactJson(
      payload,
      'upstream-sources-metadata.json',
    );

    expect(upstreamMetadata.taxonomyCoverage.practices).toEqual({
      catalogPracticeCount: 1,
      distinctCatalogUuidCount: 1,
      csvEntryCount: 1,
      matchedCatalogPracticeCount: 1,
      unmatchedCatalogPracticeCount: 0,
      orphanCsvEntryCount: 0,
      toleratedOrphanCsvEntryCount: 0,
      missingCatalogUuidCount: 0,
      missingUuidCount: 0,
      duplicateCatalogUuidCount: 0,
      duplicateUuidCount: 0,
      unmatchedCatalogPractices: [],
      orphanCsvEntries: [],
      toleratedOrphanCsvEntries: [],
      entriesWithoutUuid: [],
      duplicateCatalogUuids: [],
      duplicateUuids: [],
    });
  });

  it('emits a workflow run URL only when GitHub Actions metadata is present', async () => {
    vi.stubEnv('GITHUB_RUN_ID', '12345');
    vi.stubEnv('GITHUB_REPOSITORY', 'dfurater/Grundschutz-Navigator');
    vi.stubEnv('GITHUB_SERVER_URL', 'https://github.example.test');
    const { payload } = await buildMinimalArtifacts();
    const metadata = parseArtifactJson(payload, 'catalog-metadata.json');

    expect(metadata.build.workflow_run_id).toBe('12345');
    expect(metadata.build.workflow_run_url).toBe(
      'https://github.example.test/dfurater/Grundschutz-Navigator/actions/runs/12345',
    );
  });

  it('materializes every direct namespace CSV even when the catalog does not reference it', async () => {
    const unreferencedPath = 'documentation/namespaces/security_targets_levels.csv';
    const nestedPath = 'documentation/namespaces/nested/ignored.csv';
    const readmePath = 'documentation/namespaces/readme.md';
    const namespaceFiles = new Map<string, RawContents>([
      ['documentation/namespaces/result.csv', 'Ergebnis,Definition\nVerfahren,Ein Verfahren\n'],
      [
        unreferencedPath,
        'Wert,Definition\n0,Keine Relevanz\n1,Mittlere Relevanz\n2,Höchste Relevanz\n',
      ],
    ]);
    const input = makeMinimalFetchInput(namespaceFiles, [RESULT_NAMESPACE_URL]);
    const treeResponse = makeTreeResponse(input.rawByPath, [
      makeTreeEntry(nestedPath, 'Wert,Definition\nnested,Nicht erlaubt\n'),
      makeTreeEntry(readmePath, '# Kein Vokabular\n'),
    ]);

    const { payload, fetchMock } = await buildMinimalArtifacts({
      namespaceFiles,
      catalogNamespaceUrls: [RESULT_NAMESPACE_URL],
      treeResponse,
    });
    const vocabularies = parseArtifactJson(payload, 'vocabularies.json');
    const upstreamMetadata = parseArtifactJson(payload, 'upstream-sources-metadata.json');
    const materializedPaths = [
      PRACTICES_NAMESPACE_PATH,
      'documentation/namespaces/result.csv',
      unreferencedPath,
      TOPICS_NAMESPACE_PATH,
    ];

    expect(vocabularies.namespaces.map((namespace) => namespace.source.path)).toEqual(
      materializedPaths,
    );
    expect(
      vocabularies.namespaces.find(
        (namespace) => namespace.source.path === unreferencedPath,
      ),
    ).toMatchObject({
      valueColumn: 'Wert',
      definitionColumn: 'Definition',
      entries: [
        { value: '0', definition: 'Keine Relevanz' },
        { value: '1', definition: 'Mittlere Relevanz' },
        { value: '2', definition: 'Höchste Relevanz' },
      ],
    });
    expect(upstreamMetadata.files.map((file) => file.path)).toEqual(materializedPaths);
    expect(
      upstreamMetadata.manifest.files
        .filter((file) => file.rootType === 'vocabulary')
        .map((file) => file.path),
    ).toEqual(materializedPaths);

    const requestedUrls = fetchMock.mock.calls.map(([request]) => inputUrl(request));
    expect(requestedUrls).toContain(rawUrl(unreferencedPath));
    expect(requestedUrls).not.toContain(rawUrl(nestedPath));
    expect(requestedUrls).not.toContain(rawUrl(readmePath));
  });

  it('fetches namespace files in parallel while preserving deterministic artifact order', async () => {
    const namespaceFiles = new Map<string, RawContents>([
      ['documentation/namespaces/result.csv', 'Ergebnis,Definition\nVerfahren,Ein Verfahren\n'],
      ['documentation/namespaces/action_words.csv', 'Infinitiv,Definition\numsetzen,Etwas umsetzen\n'],
    ]);
    const input = makeMinimalFetchInput(namespaceFiles);
    const pendingNamespaceResponses: Array<() => void> = [];
    let markBothNamespaceDownloadsStarted: () => void = () => {};
    const bothNamespaceDownloadsStarted = new Promise<void>((resolve) => {
      markBothNamespaceDownloadsStarted = resolve;
    });
    installSnapshotFetch({
      rawByPath: input.rawByPath,
      rawResponse: (path, contents) => {
        if (path === OFFICIAL_CATALOG_PATH) return responseWithContents(contents);
        return new Promise<Response>((resolve) => {
          pendingNamespaceResponses.push(() => resolve(responseWithContents(contents)));
          if (pendingNamespaceResponses.length === input.namespaceFiles.size) {
            markBothNamespaceDownloadsStarted();
            pendingNamespaceResponses.forEach((release) => release());
          }
        });
      },
    });

    const payloadPromise = buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        registryEntries: MINIMAL_REGISTRY,
        treeResponse: input.treeResponse,
      },
    );
    const namespaceStartResult = await Promise.race([
      bothNamespaceDownloadsStarted.then(() => 'both-started'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 100)),
    ]);
    expect(namespaceStartResult).toBe('both-started');

    const payload = await payloadPromise;
    const vocabularies = parseArtifactJson(payload, 'vocabularies.json');
    const upstreamMetadata = parseArtifactJson(payload, 'upstream-sources-metadata.json');

    expect(vocabularies.namespaces.map((namespace) => namespace.source.path)).toEqual([
      'documentation/namespaces/action_words.csv',
      PRACTICES_NAMESPACE_PATH,
      'documentation/namespaces/result.csv',
      TOPICS_NAMESPACE_PATH,
    ]);
    expect(upstreamMetadata.files.map((file) => file.path)).toEqual([
      'documentation/namespaces/action_words.csv',
      PRACTICES_NAMESPACE_PATH,
      'documentation/namespaces/result.csv',
      TOPICS_NAMESPACE_PATH,
    ]);
    const vocabulariesArtifact = payload.artifacts.find(
      (artifact) => artifact.fileName === 'vocabularies.json',
    )!;
    const vocabulariesBuffer = Buffer.from(vocabulariesArtifact.contentsBase64, 'base64');
    expect(upstreamMetadata.integrity.sha256).toBe(sha256Hex(vocabulariesBuffer));
    expect(upstreamMetadata.integrity.size_bytes).toBe(vocabulariesBuffer.length);
    expect(upstreamMetadata.manifest.schemaVersion).toBe(2);
    expect(upstreamMetadata.manifest.signatureSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(upstreamMetadata.taxonomyCoverage.topics).toMatchObject({
      catalogTopicCount: 1,
      distinctCatalogUuidCount: 1,
      csvEntryCount: 1,
      matchedCatalogTopicCount: 1,
      unmatchedCatalogTopicCount: 0,
      orphanCsvEntryCount: 0,
      missingCatalogUuidCount: 0,
      duplicateCsvUuidCount: 0,
    });
  });

  it('validates the full registry without shipping extra artifacts or fetching unclassified paths', async () => {
    const unclassifiedPath = 'control_layer/Kernel/unclassified.csv';
    const namespacePath = 'documentation/namespaces/result.csv';
    const rawByPath = new Map<string, RawContents>();

    for (const entry of SOURCE_REGISTRY) {
      if (entry.kind !== 'oscal') continue;
      rawByPath.set(
        entry.upstreamPath,
        entry.upstreamPath === OFFICIAL_CATALOG_PATH
          ? makeCatalogText([RESULT_NAMESPACE_URL])
          : makeOscalDocumentText(entry.expectedRootType, entry.oscalVersion, {
              uuid: entry.artifactKey,
            }),
      );
    }
    for (const entry of SOURCE_REGISTRY) {
      if (entry.kind === 'oscal' && entry.profileUpstreamPath) {
        rawByPath.set(entry.profileUpstreamPath, makeValidProfileText(LINEAGE_SOURCE_FIXTURES.slice(0, 1)));
      }
    }
    rawByPath.set(namespacePath, 'Ergebnis,Definition\nVerfahren,Ein Verfahren\n');
    rawByPath.set(PRACTICES_NAMESPACE_PATH, PRACTICES_CSV);
    rawByPath.set(TOPICS_NAMESPACE_PATH, TOPICS_CSV);
    const unclassifiedContents = 'value\nunclassified\n';
    const treeResponse = makeTreeResponse(rawByPath, [
      makeTreeEntry(unclassifiedPath, unclassifiedContents),
    ]);
    const { fetchMock } = installSnapshotFetch({ rawByPath });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      { registryEntries: SOURCE_REGISTRY, treeResponse },
    );
    const requestedUrls = fetchMock.mock.calls.map(([input]) => inputUrl(input));

    expect(payload.artifacts.map((artifact) => artifact.fileName)).toEqual([...OUTPUT_ARTIFACT_FILE_NAMES]);
    expect(requestedUrls).not.toContain(rawUrl(unclassifiedPath));
    const manifest = parseArtifactJson(payload, 'upstream-sources-metadata.json').manifest;
    const profileCount = SOURCE_REGISTRY.filter(
      (entry) => entry.kind === 'oscal' && entry.profileUpstreamPath,
    ).length;
    expect(manifest.files).toHaveLength(
      SOURCE_REGISTRY.filter((entry) => entry.kind === 'oscal').length + profileCount + 3,
    );
    expect(manifest.files.some((file) => file.path === unclassifiedPath)).toBe(false);
  });

  describe('register of the resolved snapshot (GSPP-762)', () => {
    const LEGACY_SHA = '088a667621cf62632dfc729ed541e4ded7ef932f';
    const TARGET_SHA = '6d4a2b8b9cd9764ae8d7ddb94986758ed3cfaca5';
    function wlanPaths(sha: string) {
      const entry = resolveSourceRegistry(sha).find(item => item.artifactKey === 'catalog-wlan-gastnetze');
      if (entry?.kind !== 'oscal' || !entry.profileUpstreamPath) throw new Error('WLAN-Pfade fehlen');
      return { catalog: entry.upstreamPath, profile: entry.profileUpstreamPath };
    }

    /** BSI-Stand nach dem Register `registry`; `versionOf` legt die deklarierte Version je Eintrag fest. */
    function makeSnapshotFiles(
      registry: ReturnType<typeof resolveSourceRegistry>,
      versionOf: (entry: { oscalVersion: string }) => string = (entry) => entry.oscalVersion,
    ) {
      const rawByPath = new Map<string, RawContents>();
      for (const entry of registry) {
        if (entry.kind !== 'oscal') continue;
        rawByPath.set(
          entry.upstreamPath,
          entry.upstreamPath === OFFICIAL_CATALOG_PATH
            ? makeCatalogText([], { oscalVersion: versionOf(entry) })
            : makeOscalDocumentText(entry.expectedRootType, versionOf(entry), { uuid: entry.artifactKey }),
        );
        if (entry.profileUpstreamPath) {
          rawByPath.set(entry.profileUpstreamPath, makeValidProfileText(LINEAGE_SOURCE_FIXTURES.slice(0, 1)));
        }
      }
      rawByPath.set(PRACTICES_NAMESPACE_PATH, PRACTICES_CSV);
      rawByPath.set(TOPICS_NAMESPACE_PATH, TOPICS_CSV);
      return rawByPath;
    }

    async function fetchPinned(snapshotSha: string, rawByPath: RawFileMap) {
      installSnapshotFetch({ rawByPath, snapshotSha });
      return buildFetchArtifacts(
        { log: () => {}, warn: () => {} },
        { snapshotSelection: snapshotSha, treeResponse: makeTreeResponse(rawByPath) },
      );
    }

    function manifestPaths(payload: Awaited<ReturnType<typeof buildFetchArtifacts>>) {
      return parseArtifactJson(payload, 'upstream-sources-metadata.json').manifest.files
        .map((file: { path: string }) => file.path);
    }

    it.each([
      [LEGACY_SHA, TARGET_SHA],
      [TARGET_SHA, LEGACY_SHA],
    ])('fetches snapshot %s with exactly the paths of its own state', async (sha, otherSha) => {
      const registryEntries = resolveSourceRegistry(sha);
      const present = wlanPaths(sha);
      const absent = wlanPaths(otherSha);
      expect(assertRegisteredUpstreamRepoPath(present.catalog, { registryEntries })).toBe(present.catalog);
      expect(() => assertRegisteredUpstreamRepoPath(absent.catalog, { registryEntries })).toThrow();
      const paths = manifestPaths(await fetchPinned(sha, makeSnapshotFiles(registryEntries)));
      expect(paths).toContain(present.catalog);
      expect(paths).toContain(present.profile);
      expect(paths).not.toContain(absent.catalog);
      expect(paths).not.toContain(absent.profile);
    });

    it('rejects the old pin when its catalogs declare the new version', async () => {
      const legacy = resolveSourceRegistry(LEGACY_SHA);
      await expect(fetchPinned(LEGACY_SHA, makeSnapshotFiles(legacy, (entry) =>
        entry.oscalVersion === '1.1.3' ? '1.2.3' : entry.oscalVersion,
      ))).rejects.toThrow('erwartet 1.1.3, gefunden 1.2.3');
    });

    it('rejects a new snapshot whose catalogs still declare the old version', async () => {
      await expect(fetchPinned(TARGET_SHA, makeSnapshotFiles(SOURCE_REGISTRY, (entry) =>
        entry.oscalVersion === '1.2.3' ? '1.1.3' : entry.oscalVersion,
      ))).rejects.toThrow('erwartet 1.2.3, gefunden 1.1.3');
    });

    it('rejects a new snapshot that still carries the old WLAN path instead of trying it', async () => {
      await expect(fetchPinned(TARGET_SHA, makeSnapshotFiles(resolveSourceRegistry(LEGACY_SHA), (entry) =>
        entry.oscalVersion === '1.1.3' ? '1.2.3' : entry.oscalVersion,
      ))).rejects.toThrow(wlanPaths(TARGET_SHA).catalog);
    });
  });

  it('serializes the profile-derived lineage into the provenance sidecar', async () => {
    const input = makeMinimalFetchInput();
    const rawByPath = new Map<string, RawContents>([
      ...input.rawByPath,
      [LINEAGE_PROFILE_PATH, makeValidProfileText(LINEAGE_SOURCE_FIXTURES)],
      ...LINEAGE_SOURCE_FIXTURES.map(({ path, documentUuid }) => [
        path,
        makeValidCatalogText(path, documentUuid),
      ] as const),
    ]);
    installSnapshotFetch({ rawByPath });

    const payload = await buildFetchArtifacts(
      { log: () => {}, warn: () => {} },
      {
        retryDelaysMs: [0, 0],
        registryEntries: LINEAGE_REGISTRY,
        treeResponse: makeTreeResponse(rawByPath),
      },
    );
    const upstreamMetadata = parseArtifactJson(payload, 'upstream-sources-metadata.json');

    expect(upstreamMetadata.catalogLineages).toEqual([
      expect.objectContaining({
        catalogKey: 'gspp',
        profile: expect.objectContaining({
          artifactKey: 'control-layer-grundschutz-sources-profiles-grundschutz-profile',
          documentUuid: '11111111-1111-4111-8111-111111111111',
          upstreamPath: LINEAGE_PROFILE_PATH,
        }),
        imports: LINEAGE_SOURCE_FIXTURES.map(({ path, href, documentUuid }) =>
          expect.objectContaining({
            state: 'complete',
            rlinkHref: href,
            source: expect.objectContaining({ documentUuid, upstreamPath: path }),
          }),
        ),
      }),
    ]);
    expect(JSON.stringify(upstreamMetadata.catalogLineages)).not.toContain('"document":');
    expect(payload.corpusCache.cacheManifest.files.map((file: { path: string }) => file.path).sort()).toEqual(
      [LINEAGE_PROFILE_PATH, OFFICIAL_CATALOG_PATH, ...LINEAGE_SOURCE_FIXTURES.map(({ path }) => path)].sort(),
    );
  });

  it('serializes generated metadata with a trailing newline', () => {
    expect(
      serializeJsonArtifact({ integrity: { fetchedAt: '2026-04-03T00:00:00.000Z' } }, 'Metadaten'),
    ).toBe('{\n  "integrity": {\n    "fetchedAt": "2026-04-03T00:00:00.000Z"\n  }\n}\n');
  });

  it('throws a TypeError when the payload does not serialize to a string', () => {
    expect(() => serializeJsonArtifact(undefined, 'Upstream-Metadaten')).toThrow(TypeError);
    expect(() => serializeJsonArtifact(undefined, 'Upstream-Metadaten')).toThrow(
      'Upstream-Metadaten konnte nicht als JSON serialisiert werden.',
    );
  });
});

describe('upstream manifest v2', () => {
  /* ---------------------------------------------------------------- */
  /*  Mehrere ausgelieferte Kataloge (GSPP-284)                        */
  /* ---------------------------------------------------------------- */

  describe('mehrere supported-Kataloge', () => {
    async function buildTwoCatalogArtifacts() {
      const input = makeMinimalFetchInput();
      const secondCatalogText = makeCatalogText([], {
        oscalVersion: SECOND_CATALOG_OSCAL_VERSION,
        uuid: 'zweitkatalog',
      });
      const rawByPath = new Map<string, RawContents>([
        ...input.rawByPath,
        [SECOND_CATALOG_PATH, secondCatalogText],
      ]);

      installSnapshotFetch({ rawByPath });
      const payload = await buildFetchArtifacts(
        { log: () => {}, warn: () => {} },
        {
          retryDelaysMs: [0, 0],
          registryEntries: TWO_CATALOG_REGISTRY,
          treeResponse: makeTreeResponse(rawByPath),
        },
      );

      return { payload, secondCatalogText, catalogText: input.catalogText };
    }

    it('leitet Daten- und Metadatenartefakt je Katalog aus dem catalogKey ab', async () => {
      const { payload } = await buildTwoCatalogArtifacts();

      expect(payload.artifacts.map((artifact) => artifact.fileName)).toEqual([
        'catalog.json',
        'catalog-metadata.json',
        SECOND_DATA_FILE,
        SECOND_METADATA_FILE,
        'vocabularies.json',
        'upstream-sources-metadata.json',
      ]);
    });

    it('gibt jedem Katalog eigene Integritäts- und Provenienzwerte', async () => {
      const { payload, secondCatalogText, catalogText } = await buildTwoCatalogArtifacts();

      const entryMetadata = parseArtifactJson(payload, 'catalog-metadata.json');
      const secondMetadata = parseArtifactJson(payload, SECOND_METADATA_FILE);

      expect(entryMetadata.artifactKey).toBe('catalog-gspp');
      expect(entryMetadata.catalogKey).toBe('gspp');
      expect(entryMetadata.oscalVersion).toBe(CATALOG_OSCAL_VERSION);
      expect(entryMetadata.source.file).toBe(OFFICIAL_CATALOG_PATH);
      expect(entryMetadata.title).toBe(parseArtifactJson(payload, 'catalog.json').catalog.metadata.title);
      expect(secondMetadata.title).toBe(parseArtifactJson(payload, SECOND_DATA_FILE).catalog.metadata.title);
      expect(entryMetadata.integrity.sha256).toBe(sha256Hex(Buffer.from(catalogText, 'utf8')));

      expect(secondMetadata.artifactKey).toBe(SECOND_SUPPORTED_CATALOG.artifactKey);
      expect(secondMetadata.catalogKey).toBe(SECOND_SUPPORTED_CATALOG.catalogKey);
      expect(secondMetadata.oscalVersion).toBe(SECOND_CATALOG_OSCAL_VERSION);
      expect(secondMetadata.source.file).toBe(SECOND_CATALOG_PATH);
      expect(secondMetadata.integrity.sha256).toBe(
        sha256Hex(Buffer.from(secondCatalogText, 'utf8')),
      );

      expect(secondMetadata.integrity.sha256).not.toBe(entryMetadata.integrity.sha256);
      expect(secondMetadata.source.git_blob_sha).not.toBe(entryMetadata.source.git_blob_sha);
      expect(secondMetadata.source.commit_sha).toBe(entryMetadata.source.commit_sha);
    });

    it('nennt alle ausgelieferten Katalogpfade in den Upstream-Metadaten', async () => {
      const { payload } = await buildTwoCatalogArtifacts();
      const upstreamMetadata = parseArtifactJson(payload, 'upstream-sources-metadata.json');

      expect(upstreamMetadata.source.catalogPath).toBe(OFFICIAL_CATALOG_PATH);
      expect(upstreamMetadata.source.catalogPaths).toEqual([
        OFFICIAL_CATALOG_PATH,
        SECOND_CATALOG_PATH,
      ]);
    });

    it('schreibt die aus dem Register abgeleitete Dateimenge', async () => {
      const { payload } = await buildTwoCatalogArtifacts();
      const outputDirectory = await makeTemporaryOutputDirectoryPath();

      await writeArtifacts(payload, outputDirectory, { registryEntries: TWO_CATALOG_REGISTRY });

      await expect(
        readdir(outputDirectory).then((fileNames) => fileNames.sort()),
      ).resolves.toEqual([
        'catalog.json',
        'catalog-metadata.json',
        SECOND_DATA_FILE,
        SECOND_METADATA_FILE,
        'upstream-sources-metadata.json',
        'vocabularies.json',
      ].sort());
    });

    it('lehnt eine nicht aus dem Register abgeleitete Ausgabedatei ab', async () => {
      const { payload } = await buildTwoCatalogArtifacts();
      const outputDirectory = await makeTemporaryOutputDirectoryPath();

      // Dasselbe Payload gegen das Einzelkatalog-Register: die Datendatei des
      // Zweitkatalogs ist dort nicht abgeleitet und darf nicht geschrieben werden.
      await expect(
        writeArtifacts(payload, outputDirectory, { registryEntries: MINIMAL_REGISTRY }),
      ).rejects.toThrow(`fetch-catalog payload contains an unexpected file: ${SECOND_DATA_FILE}`);
    });

    it('hält die Einzelkatalog-Ausgabemenge unverändert', async () => {
      const { payload } = await buildMinimalArtifacts();

      expect(payload.artifacts.map((artifact) => artifact.fileName)).toEqual([
        ...MINIMAL_OUTPUT_ARTIFACT_FILE_NAMES,
      ]);
    });
  });
});
