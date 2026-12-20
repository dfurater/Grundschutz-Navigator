import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import {
  computeManifestSignature,
  getPullRequestDiffEntries,
  guardCatalogSyncPullRequest,
  parseNameStatusDiff,
  TRACKED_MANIFEST_PATH,
  validateCatalogSyncManifest,
  validateCatalogSyncPullRequest,
  validateTrackedManifestCli,
  verifySnapshotProgress,
} from './catalog-sync-guard.mjs';
import { OFFICIAL_BSI_REPOSITORY_URL } from './security-guards.mjs';
import {
  SOURCE_REGISTRY,
  ENTRY_CATALOG,
  deriveCompanionArtifactKey,
  listOscalArtifacts,
  resolveCompanionOscalVersions,
  resolveSourceRegistry,
} from '../src/domain/sourceRegistry.mjs';
import { buildUpstreamManifest } from './upstream-artifacts.mjs';
import { classifyCompanionArtifact } from './companion-artifacts.mjs';

const execFileAsync = promisify(execFile);

const DRAFT_CATALOG = SOURCE_REGISTRY.find(
  (entry): entry is Extract<(typeof SOURCE_REGISTRY)[number], { kind: 'oscal' }> =>
    entry.kind === 'oscal' && entry.lifecycle === 'draft',
)!;
const OLD_SHA = '1'.repeat(40);
const NEW_SHA = '2'.repeat(40);
const RESULT_NAMESPACE_PATH = 'documentation/namespaces/result.csv';
const RESULT_NAMESPACE_URL = `${OFFICIAL_BSI_REPOSITORY_URL}/tree/main/${RESULT_NAMESPACE_PATH}`;
const UNREFERENCED_NAMESPACE_PATH =
  'documentation/namespaces/security_targets_levels.csv';
const PRACTICES_NAMESPACE_PATH = 'documentation/namespaces/practices.csv';
const PRACTICE_ALT_IDENTIFIER = '33333333-3333-4333-8333-333333333333';
const TOPICS_NAMESPACE_PATH = 'documentation/namespaces/topics.csv';
const TOPIC_ALT_IDENTIFIER = '22222222-2222-4222-8222-222222222222';
const UNCLASSIFIED_PATH = 'control_layer/Kernel/unclassified.csv';

interface ManifestFile {
  artifactKey: string;
  rootType: string;
  lifecycle: string;
  path: string;
  gitBlobSha: string;
  contentSha256: string;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size: number;
}

interface GuardFixture {
  manifest: ReturnType<typeof buildUpstreamManifest>;
  contentsByBlobSha: Map<string, Buffer>;
  treeEntries: TreeEntry[];
  unclassifiedBlobSha: string;
}

function gitBlobSha(contents: Buffer) {
  return createHash('sha1')
    .update(`blob ${contents.length}\0`)
    .update(contents)
    .digest('hex');
}

function contentSha256(contents: Buffer) {
  return createHash('sha256').update(contents).digest('hex');
}

function makeOscalContents(
  entry: (typeof SOURCE_REGISTRY)[number],
  catalogNamespaceUrls: string[],
  topicAltIdentifiers: string[],
) {
  if (entry.kind !== 'oscal') {
    throw new Error('Fixture requested OSCAL content for a vocabulary collection');
  }

  if (entry.artifactKey === ENTRY_CATALOG.artifactKey) {
    return Buffer.from(JSON.stringify({
      catalog: {
        uuid: 'supported-catalog-fixture',
        metadata: {
          title: 'Grundschutz++ Fixture',
          'oscal-version': entry.oscalVersion,
          namespaceReferences: catalogNamespaceUrls.map((ns) => ({ ns })),
        },
        controls: [
          {
            id: 'CTRL.1',
            props: [
              {
                name: 'alt-identifier',
                value: '11111111-1111-4111-8111-111111111111',
              },
            ],
          },
        ],
        groups: [{
          id: 'GC',
          props: [{
            name: 'alt-identifier',
            value: PRACTICE_ALT_IDENTIFIER,
          }],
          groups: topicAltIdentifiers.map((altIdentifier, index) => ({
            id: `GC.${index + 1}`,
            props: [{
              name: 'alt-identifier',
              value: altIdentifier,
            }],
          })),
        }],
      },
    }));
  }

  return Buffer.from(JSON.stringify({
    [entry.expectedRootType]: {
      uuid: `${entry.artifactKey}-fixture`,
      metadata: { 'oscal-version': entry.oscalVersion },
    },
  }));
}

interface CompanionFixture {
  path: string;
  artifactKey: string;
  contents: Buffer;
}

/** Ein schemagültiger Begleitkatalog (OSCAL 1.1.3). */
function validCompanionCatalog(title: string) {
  return Buffer.from(JSON.stringify({
    catalog: {
      uuid: '44444444-4444-4444-8444-444444444444',
      metadata: {
        title,
        'last-modified': '2026-10-23T00:00:00Z',
        version: '1',
        'oscal-version': '1.1.3',
      },
    },
  }));
}

/** Die Profile der ausgelieferten Kataloge als Begleitartefakte. */
function defaultCompanions(): CompanionFixture[] {
  return SOURCE_REGISTRY.flatMap((entry) =>
    entry.kind === 'oscal' && entry.profileUpstreamPath
      ? [{
          path: entry.profileUpstreamPath,
          artifactKey: `profile-${entry.catalogKey}`,
          contents: Buffer.from(JSON.stringify({
            profile: { uuid: `${entry.catalogKey}-profile`, metadata: { 'oscal-version': '1.1.3' } },
          })),
        }]
      : [],
  );
}

function makeFixture({
  snapshotCommitSha = NEW_SHA,
  catalogNamespaceUrls = [RESULT_NAMESPACE_URL],
  manifestNamespacePaths = [
    RESULT_NAMESPACE_PATH,
    UNREFERENCED_NAMESPACE_PATH,
    PRACTICES_NAMESPACE_PATH,
    TOPICS_NAMESPACE_PATH,
  ],
  contentOverrides = new Map<string, Buffer>(),
  includeUnclassified = true,
  companions = defaultCompanions(),
} = {}): GuardFixture {
  const files: ManifestFile[] = [];
  const contentsByBlobSha = new Map<string, Buffer>();
  const treeEntries: TreeEntry[] = [];
  const topicAltIdentifiers = [TOPIC_ALT_IDENTIFIER];
  const topicsCsv = [
    'Begriff,Definition,UUID',
    ...[...new Set(topicAltIdentifiers)].map(
      (altIdentifier, index) => `Fixture ${index},Fixture definition,${altIdentifier}`,
    ),
    '',
  ].join('\n');

  for (const entry of SOURCE_REGISTRY) {
    if (entry.kind !== 'oscal') continue;
    const contents = contentOverrides.get(entry.upstreamPath) ??
      makeOscalContents(entry, catalogNamespaceUrls, topicAltIdentifiers);
    const blobSha = gitBlobSha(contents);
    files.push({
      artifactKey: entry.artifactKey,
      rootType: entry.expectedRootType,
      lifecycle: entry.lifecycle,
      path: entry.upstreamPath,
      gitBlobSha: blobSha,
      contentSha256: contentSha256(contents),
    });
    contentsByBlobSha.set(blobSha, contents);
    treeEntries.push({
      path: entry.upstreamPath,
      mode: '100644',
      type: 'blob',
      sha: blobSha,
      size: contents.length,
    });
  }

  for (const companion of companions) {
    const blobSha = gitBlobSha(companion.contents);
    const { rootType, lifecycle } = classifyCompanionArtifact(companion.contents, {
      oscalVersions: resolveCompanionOscalVersions(snapshotCommitSha),
    });
    files.push({
      artifactKey: companion.artifactKey,
      rootType,
      lifecycle,
      path: companion.path,
      gitBlobSha: blobSha,
      contentSha256: contentSha256(companion.contents),
    });
    contentsByBlobSha.set(blobSha, companion.contents);
    treeEntries.push({
      path: companion.path,
      mode: '100644',
      type: 'blob',
      sha: blobSha,
      size: companion.contents.length,
    });
  }

  const vocabularyCollection = SOURCE_REGISTRY.find(
    (entry) => entry.kind === 'vocabulary-collection',
  );
  if (!vocabularyCollection) {
    throw new Error('Fixture requires the registered vocabulary collection');
  }

  for (const path of manifestNamespacePaths) {
    const contents = contentOverrides.get(path) ??
      (
        path === TOPICS_NAMESPACE_PATH
          ? Buffer.from(topicsCsv)
          : path === PRACTICES_NAMESPACE_PATH
            ? Buffer.from(
                `Kürzel,Begriff,Definition,UUID\nGC,Governance,Fixture definition,${PRACTICE_ALT_IDENTIFIER}\n`,
              )
            : Buffer.from('value,Definition\nfixture,Fixture definition\n')
      );
    const blobSha = gitBlobSha(contents);
    files.push({
      artifactKey: vocabularyCollection.artifactKey,
      rootType: 'vocabulary',
      lifecycle: vocabularyCollection.lifecycle,
      path,
      gitBlobSha: blobSha,
      contentSha256: contentSha256(contents),
    });
    contentsByBlobSha.set(blobSha, contents);
    treeEntries.push({
      path,
      mode: '100644',
      type: 'blob',
      sha: blobSha,
      size: contents.length,
    });
  }

  const unclassifiedContents = Buffer.from('0,low\n1,medium\n2,high\n');
  const unclassifiedBlobSha = gitBlobSha(unclassifiedContents);
  if (includeUnclassified && !manifestNamespacePaths.includes(UNCLASSIFIED_PATH)) {
    treeEntries.push({
      path: UNCLASSIFIED_PATH,
      mode: '100644',
      type: 'blob',
      sha: unclassifiedBlobSha,
      size: unclassifiedContents.length,
    });
  }

  return {
    manifest: buildUpstreamManifest({
      repository: OFFICIAL_BSI_REPOSITORY_URL,
      snapshotCommitSha,
      files,
    }),
    contentsByBlobSha,
    treeEntries,
    unclassifiedBlobSha,
  };
}

function makeResponse(body: unknown, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  };
}

function makeGitHubFetch(
  fixture: GuardFixture,
  {
    compareStatus = 'ahead',
    blobContentOverrides = new Map<string, Buffer>(),
    treeEntries = fixture.treeEntries,
  } = {},
) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);

    if (url.endsWith(`/commits/${fixture.manifest.snapshotCommitSha}`)) {
      return makeResponse({ sha: fixture.manifest.snapshotCommitSha });
    }
    if (url.includes('/compare/')) {
      return makeResponse({ status: compareStatus });
    }
    if (url.includes(`/git/trees/${fixture.manifest.snapshotCommitSha}?recursive=1`)) {
      return makeResponse({ truncated: false, tree: treeEntries });
    }

    const blobMatch = /\/git\/blobs\/([0-9a-f]{40})$/.exec(url);
    if (blobMatch) {
      const sha = blobMatch[1];
      const contents = blobContentOverrides.get(sha) ?? fixture.contentsByBlobSha.get(sha);
      if (!contents) {
        throw new Error(`Unexpected blob request: ${sha}`);
      }
      return makeResponse({
        sha,
        encoding: 'base64',
        content: contents.toString('base64'),
      });
    }

    throw new Error(`Unexpected GitHub request: ${url}`);
  });
}

function validShape(snapshotCommitSha = NEW_SHA) {
  const suffix = snapshotCommitSha.slice(0, 12);
  return {
    branch: `chore/catalog-sync-${suffix}`,
    title: `chore(ci): BSI-Katalog-Sync ${suffix}`,
    diffEntries: [{ status: 'M', path: 'upstream-manifest.json' }],
  };
}

function rebuildManifest(
  manifest: ReturnType<typeof buildUpstreamManifest>,
  files: ManifestFile[],
) {
  return buildUpstreamManifest({
    repository: manifest.repository,
    snapshotCommitSha: manifest.snapshotCommitSha,
    files,
  });
}

function makeLegacyV1Manifest() {
  return {
    repository: OFFICIAL_BSI_REPOSITORY_URL,
    snapshotCommitSha: OLD_SHA,
    catalogPath: 'legacy/catalog.json',
    files: [
      {
        kind: 'catalog',
        path: 'legacy/catalog.json',
        gitBlobSha: 'a'.repeat(40),
      },
    ],
    signatureSha256: 'b'.repeat(64),
  };
}

describe('validateCatalogSyncManifest v2', () => {
  it('accepts the complete registry contract and canonical signature', () => {
    const { manifest } = makeFixture();

    expect(validateCatalogSyncManifest(manifest)).toBe(manifest);
    expect(computeManifestSignature(manifest)).toBe(manifest.signatureSha256);
    expect(manifest.files.filter((file) => file.rootType !== 'vocabulary')).toHaveLength(
      SOURCE_REGISTRY.filter((entry) => entry.kind === 'oscal').length + defaultCompanions().length,
    );
  });

  it('rejects schema additions and a manipulated signature', () => {
    const { manifest } = makeFixture();
    expect(() => validateCatalogSyncManifest({ ...manifest, unexpected: true })).toThrow(
      'unexpected or missing fields',
    );
    expect(() => validateCatalogSyncManifest({
      ...manifest,
      signatureSha256: 'f'.repeat(64),
    })).toThrow('canonical payload');
  });

  it('rejects missing registry artifacts and registry metadata drift', () => {
    const { manifest } = makeFixture();
    const productPath = ENTRY_CATALOG.upstreamPath;

    const missing = rebuildManifest(
      manifest,
      manifest.files.filter((file) => file.path !== productPath),
    );
    expect(() => validateCatalogSyncManifest(missing)).toThrow(
      `missing registered artifact: ${productPath}`,
    );

    const drifted = rebuildManifest(
      manifest,
      manifest.files.map((file) =>
        file.path === productPath ? { ...file, lifecycle: 'preview' } : file,
      ),
    );
    expect(() => validateCatalogSyncManifest(drifted)).toThrow(
      `metadata does not match sourceRegistry: ${productPath}`,
    );
  });

  it('binds the registry to the manifest snapshot without trying the other state (GSPP-762)', () => {
    const legacySha = '088a667621cf62632dfc729ed541e4ded7ef932f';
    const { manifest } = makeFixture({ snapshotCommitSha: legacySha });
    const wlanPath = (entries: typeof SOURCE_REGISTRY) =>
      listOscalArtifacts(entries).find(entry => entry.artifactKey === 'catalog-wlan-gastnetze')!.upstreamPath;
    const targetPath = wlanPath(SOURCE_REGISTRY);
    const legacyPath = wlanPath(resolveSourceRegistry(legacySha));
    expect(targetPath).not.toBe(legacyPath);
    expect(manifest.files.some((file) => file.path === targetPath)).toBe(true);
    expect(() => validateCatalogSyncManifest(manifest)).toThrow(`missing registered artifact: ${legacyPath}`);
  });

  it('requires the registered profile of every shipped catalog', () => {
    const { manifest } = makeFixture();
    const profilePath = ENTRY_CATALOG.profileUpstreamPath!;
    const missingProfile = rebuildManifest(
      manifest,
      manifest.files.filter((file) => file.path !== profilePath),
    );
    expect(() => validateCatalogSyncManifest(missingProfile)).toThrow(
      `missing registered profile: ${profilePath}`,
    );
  });

  it.each([
    ['a path outside the monitored roots', { path: 'outside/companion.json' }],
    ['a non-JSON path', { path: 'control_layer/Kernel/companion.csv' }],
    ['a key outside the grammar', { artifactKey: '1-companion' }],
    ['a product key', { artifactKey: 'catalog-gspp' }],
    ['an unknown root type', { rootType: 'vocabulary-list' }],
    ['a product lifecycle', { lifecycle: 'supported' }],
  ])('rejects a companion with %s', (_label, override) => {
    const fixture = makeFixture();

    expect(() => validateCatalogSyncManifest(rebuildManifest(fixture.manifest, [
      ...fixture.manifest.files,
      {
        artifactKey: 'companion-fixture',
        rootType: 'catalog',
        lifecycle: 'preview',
        path: 'control_layer/Kernel/companion.json',
        gitBlobSha: 'a'.repeat(40),
        contentSha256: 'b'.repeat(64),
        ...override,
      },
    ]))).toThrow(/Manifest companion|Unsafe|key grammar/);
  });

  it('accepts a companion keyed by the tracked manifest instead of the path derivation', () => {
    const fixture = makeFixture();
    const manifest = rebuildManifest(fixture.manifest, [
      ...fixture.manifest.files,
      {
        artifactKey: 'catalog-source-gspp-kernel-g0',
        rootType: 'catalog',
        lifecycle: 'preview',
        path: 'control_layer/Grundschutz++/sources/catalogs/Kernel/BSI-Stand-der-Technik-Kernel-G0-catalog.json',
        gitBlobSha: 'a'.repeat(40),
        contentSha256: 'b'.repeat(64),
      },
    ]);

    expect(validateCatalogSyncManifest(manifest)).toBe(manifest);
  });
});

describe('catalog sync PR shape', () => {
  const shape = validShape();

  it('accepts exactly one modified manifest', () => {
    expect(() => validateCatalogSyncPullRequest(shape)).not.toThrow();
    expect(parseNameStatusDiff('M\tupstream-manifest.json\n')).toEqual(shape.diffEntries);
  });

  it('rejects an invalid branch', () => {
    expect(() => validateCatalogSyncPullRequest({
      ...shape,
      branch: 'feature/catalog-sync-222222222222',
    })).toThrow('branch must match');
  });

  it('requires the title suffix to match the branch suffix', () => {
    expect(() => validateCatalogSyncPullRequest({
      ...shape,
      title: 'chore(ci): BSI-Katalog-Sync aaaaaaaaaaaa',
    })).toThrow('PR title must be exactly');
  });

  it.each([
    [{ status: 'A', path: 'upstream-manifest.json' }],
    [{ status: 'D', path: 'upstream-manifest.json' }],
    [{ status: 'R100', path: 'upstream-manifest.json' }],
    [
      { status: 'M', path: 'upstream-manifest.json' },
      { status: 'A', path: 'scripts/extra.mjs' },
    ],
  ])('rejects added, deleted, renamed, or additional paths', (diffEntries) => {
    expect(() => validateCatalogSyncPullRequest({ ...shape, diffEntries })).toThrow(
      'must modify exactly upstream-manifest.json',
    );
  });

  it('lets a normal PR pass without manifest or network work', async () => {
    const fetchImpl = vi.fn();
    await expect(guardCatalogSyncPullRequest({
      branch: 'feature/ui-copy',
      title: 'feat: improve copy',
      diffEntries: [{ status: 'M', path: 'src/App.tsx' }],
      previousManifest: undefined,
      nextManifest: undefined,
      fetchImpl,
    })).resolves.toEqual({ catalogSync: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

});

describe('catalog sync artifact verification', () => {
  it('accepts unreferenced direct CSV members from the registered namespace directory', async () => {
    const previous = makeFixture({
      snapshotCommitSha: OLD_SHA,
      manifestNamespacePaths: [
        RESULT_NAMESPACE_PATH,
        UNREFERENCED_NAMESPACE_PATH,
        PRACTICES_NAMESPACE_PATH,
        TOPICS_NAMESPACE_PATH,
      ],
    });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      manifestNamespacePaths: [
        RESULT_NAMESPACE_PATH,
        UNREFERENCED_NAMESPACE_PATH,
        PRACTICES_NAMESPACE_PATH,
        TOPICS_NAMESPACE_PATH,
      ],
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).resolves.toEqual({ catalogSync: true, manifestChange: true, snapshotCommitSha: NEW_SHA });
  });

  it('verifies every registered blob and ignores unclassified tree files', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const fetchImpl = makeGitHubFetch(next);

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).resolves.toEqual({ catalogSync: true, manifestChange: true, snapshotCommitSha: NEW_SHA });

    const requestedUrls = fetchImpl.mock.calls.map(([input]) => String(input));
    const blobRequests = requestedUrls.filter((url) => url.includes('/git/blobs/'));
    expect(blobRequests).toHaveLength(next.manifest.files.length);
    for (const file of next.manifest.files) {
      expect(blobRequests.some((url) => url.endsWith(`/git/blobs/${file.gitBlobSha}`))).toBe(true);
    }
    expect(requestedUrls.some((url) => url.includes(next.unclassifiedBlobSha))).toBe(false);
  });

  it('rejects a manifest that omits a direct CSV from the registered namespace directory', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      manifestNamespacePaths: [
        RESULT_NAMESPACE_PATH,
        PRACTICES_NAMESPACE_PATH,
        TOPICS_NAMESPACE_PATH,
      ],
      includeUnclassified: false,
    });
    const omittedContents = Buffer.from('Wert,Definition\n0,Keine Relevanz\n');
    const treeEntries = [
      ...next.treeEntries,
      {
        path: UNREFERENCED_NAMESPACE_PATH,
        mode: '100644',
        type: 'blob',
        sha: gitBlobSha(omittedContents),
        size: omittedContents.length,
      },
    ];

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { treeEntries }),
    })).rejects.toThrow('namespace inventory does not match');
  });

  it('rejects topic UUID drift for a future snapshot', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [
          TOPICS_NAMESPACE_PATH,
          Buffer.from(
            'Begriff,Definition,UUID\nVerwaist,Ohne Katalogtreffer,unmatched-topic-uuid\n',
          ),
        ],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('Topic-Coverage');
  });

  it('rejects duplicate Practice UUIDs for a future snapshot', async () => {
    const previous = makeFixture({
      snapshotCommitSha: OLD_SHA,
    });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [
          PRACTICES_NAMESPACE_PATH,
          Buffer.from(
            'Kürzel,Begriff,Definition,UUID\nGC,Governance,Definition,practice-uuid-1\nISMS,Management,Definition,practice-uuid-1\n',
          ),
        ],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('Practice-UUID-Integrität');
  });

  it('rejects missing or unmatched practices.csv coverage for a future snapshot', async () => {
    const manifestNamespacePaths = [
      RESULT_NAMESPACE_PATH,
      UNREFERENCED_NAMESPACE_PATH,
      TOPICS_NAMESPACE_PATH,
    ];
    const previous = makeFixture({
      snapshotCommitSha: OLD_SHA,
      manifestNamespacePaths,
    });
    const missing = makeFixture({
      snapshotCommitSha: NEW_SHA,
      manifestNamespacePaths,
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: missing.manifest,
      fetchImpl: makeGitHubFetch(missing),
    })).rejects.toThrow('practices.csv fehlt');

    const unmatched = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [
          PRACTICES_NAMESPACE_PATH,
          Buffer.from(
            'Kürzel,Begriff,Definition,UUID\nGC,Governance,Definition,unmatched-practice-uuid\n',
          ),
        ],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: makeFixture({ snapshotCommitSha: OLD_SHA }).manifest,
      nextManifest: unmatched.manifest,
      fetchImpl: makeGitHubFetch(unmatched),
    })).rejects.toThrow('Practice-UUID-Integrität');
  });

  it('rejects external namespace CSV references without requesting their host', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      catalogNamespaceUrls: [
        RESULT_NAMESPACE_URL,
        'https://external.example/namespaces/evil.csv',
      ],
    });
    const fetchImpl = makeGitHubFetch(next);

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).rejects.toThrow('Externe oder nicht erlaubte Namespace-Quelle');
    expect(fetchImpl.mock.calls.some(([input]) => String(input).includes('external.example'))).toBe(
      false,
    );
  });

  it('rejects nonregular tree modes for registered artifacts', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const productPath = ENTRY_CATALOG.upstreamPath;
    const treeEntries = next.treeEntries.map((entry) =>
      entry.path === productPath ? { ...entry, mode: '120000' } : entry,
    );

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { treeEntries }),
    })).rejects.toThrow('not a regular file');
  });

  it('rejects a root-type mismatch in a product artifact', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [DRAFT_CATALOG.upstreamPath, Buffer.from('{"profile":{"uuid":"wrong-root"}}')],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('Katalogwurzel');
  });

  it('rejects a declared version that deviates from the source registry', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [
          DRAFT_CATALOG.upstreamPath,
          // Gepinnte, aber für dieses Artefakt falsche Version.
          Buffer.from(JSON.stringify({
            catalog: { uuid: 'x', metadata: { 'oscal-version': '1.2.1' } },
          })),
        ],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('Deklarierte OSCAL-Version weicht vom Quellregister ab');
  });

  it('rejects a present null $schema directive in a product artifact', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      contentOverrides: new Map([
        [
          DRAFT_CATALOG.upstreamPath,
          Buffer.from(JSON.stringify({
            $schema: null,
            catalog: { uuid: 'x', metadata: { 'oscal-version': DRAFT_CATALOG.oscalVersion } },
          })),
        ],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('OSCAL_SCHEMA_DIRECTIVE_CONFLICT');
  });

  it('rejects content that does not match its Git blob SHA', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const target = next.manifest.files[0];
    const fetchImpl = makeGitHubFetch(next, {
      blobContentOverrides: new Map([
        [target.gitBlobSha, Buffer.from('tampered content')],
      ]),
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).rejects.toThrow('content does not match its Git blob SHA');
  });

  it('rejects a manifest content hash that does not match verified blob bytes', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const target = next.manifest.files[0];
    next.manifest = rebuildManifest(
      next.manifest,
      next.manifest.files.map((file) =>
        file.path === target.path ? { ...file, contentSha256: 'f'.repeat(64) } : file,
      ),
    );

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('contentSha256 does not match');
  });

  it('rejects a manifest blob SHA that differs from the selected tree', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const target = next.manifest.files[0];
    next.manifest = rebuildManifest(
      next.manifest,
      next.manifest.files.map((file) =>
        file.path === target.path ? { ...file, gitBlobSha: 'f'.repeat(40) } : file,
      ),
    );

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('blob SHA does not match the BSI snapshot');
  });

  it('fails closed when GitHub returns a truncated snapshot tree', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const fetchImpl = makeGitHubFetch(next);
    fetchImpl.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith(`/commits/${NEW_SHA}`)) return makeResponse({ sha: NEW_SHA });
      if (url.includes('/compare/')) return makeResponse({ status: 'ahead' });
      if (url.includes(`/git/trees/${NEW_SHA}?recursive=1`)) {
        return makeResponse({ truncated: true, tree: [] });
      }
      throw new Error(`Unexpected GitHub request: ${url}`);
    });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).rejects.toThrow('truncated or incomplete');
  });
});

describe('snapshot progression', () => {
  it('accepts normal updates only when the next snapshot is ahead', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { compareStatus: 'ahead' }),
    })).resolves.toEqual({ catalogSync: true, manifestChange: true, snapshotCommitSha: NEW_SHA });
  });

  it.each(['behind', 'diverged', 'identical'])(
    'rejects normal updates with compare status %s',
    async (compareStatus) => {
      const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
      const next = makeFixture({ snapshotCommitSha: NEW_SHA });
      await expect(guardCatalogSyncPullRequest({
        ...validShape(),
        previousManifest: previous.manifest,
        nextManifest: next.manifest,
        fetchImpl: makeGitHubFetch(next, { compareStatus }),
      })).rejects.toThrow(`status=${compareStatus}`);
    },
  );

  it('rejects a legacy v1 base before network access', async () => {
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const fetchImpl = vi.fn();
    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: makeLegacyV1Manifest(),
      nextManifest: next.manifest,
      fetchImpl,
    })).rejects.toThrow('unexpected or missing fields');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a v2 signature change for an identical snapshot', async () => {
    const previous = makeFixture({ snapshotCommitSha: NEW_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    next.manifest = rebuildManifest(
      next.manifest,
      next.manifest.files.map((file, index) =>
        index === 0 ? { ...file, contentSha256: 'f'.repeat(64) } : file,
      ),
    );
    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { compareStatus: 'identical' }),
    })).rejects.toThrow('status=identical');
  });

  it('fails closed when snapshot lookup fails', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(makeResponse({}, { ok: false, status: 404 }));
    await expect(verifySnapshotProgress(OLD_SHA, NEW_SHA, { fetchImpl })).rejects.toThrow(
      'HTTP 404',
    );
  });

  it('fails closed on API and network errors', async () => {
    const apiFailure = vi.fn().mockResolvedValue(makeResponse({}, { ok: false, status: 503 }));
    const networkFailure = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(verifySnapshotProgress(OLD_SHA, NEW_SHA, { fetchImpl: apiFailure })).rejects.toThrow(
      'HTTP 503',
    );
    await expect(
      verifySnapshotProgress(OLD_SHA, NEW_SHA, { fetchImpl: networkFailure }),
    ).rejects.toThrow('offline');
  });

  // GSPP-430: Ein hängender API-Call darf nicht bis zum Job-Timeout offen
  // bleiben. Der Mock löst nie auf und scheitert nur über das Abort-Signal —
  // ohne Per-Request-Frist hinge dieser Test bis zum Vitest-Timeout.
  it('aborts a hanging snapshot lookup instead of waiting for the job timeout', async () => {
    const hanging = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted by timeout')));
        }),
    );
    await expect(
      verifySnapshotProgress(OLD_SHA, NEW_SHA, { fetchImpl: hanging, requestTimeoutMs: 10 }),
    ).rejects.toThrow('New BSI snapshot lookup failed');
    expect(hanging.mock.calls[0][1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });

  it('binds the branch suffix to the next manifest snapshot', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    await expect(guardCatalogSyncPullRequest({
      ...validShape('a'.repeat(40)),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('must match the new snapshot');
  });
});


describe('Manifestregel für jeden manifestverändernden PR (ADR-13)', () => {
  const issueShape = {
    branch: 'claude/gspp-0-register-update',
    title: 'fix(catalog): Register anpassen',
  };
  const manifestEntry = { status: 'M', path: 'upstream-manifest.json' };
  const KERNEL_OLD_PATH =
    'control_layer/Grundschutz++/sources/catalogs/Kernel/BSI-Stand-der-Technik-Kernel-catalog.json';
  const KERNEL_G0_PATH =
    'control_layer/Grundschutz++/sources/catalogs/Kernel/BSI-Stand-der-Technik-Kernel-G0-catalog.json';
  const KERNEL_NEW_PATH = 'control_layer/Kernel/BSI-Stand-der-Technik-Kernel-catalog.json';

  it.each(['scripts/catalog-sync-guard.mjs', '.github/workflows/ci.yml'])(
    'rejects a manifest change together with %s before network access',
    async (path) => {
      const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
      const next = makeFixture({ snapshotCommitSha: NEW_SHA });
      const fetchImpl = makeGitHubFetch(next);

      await expect(guardCatalogSyncPullRequest({
        ...issueShape,
        diffEntries: [manifestEntry, { status: 'M', path }],
        previousManifest: previous.manifest,
        nextManifest: next.manifest,
        fetchImpl,
      })).rejects.toThrow(`must not change ${path}`);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('accepts register, manifest, src and docs changes after full verification', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const fetchImpl = makeGitHubFetch(next);

    await expect(guardCatalogSyncPullRequest({
      ...issueShape,
      diffEntries: [
        manifestEntry,
        { status: 'M', path: 'src/domain/sourceRegistry.mjs' },
        { status: 'M', path: 'src/features/pages/AboutPage.tsx' },
        { status: 'M', path: 'docs/INTEGRITY.md' },
      ],
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).resolves.toEqual({ catalogSync: false, manifestChange: true, snapshotCommitSha: NEW_SHA });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/compare/'))).toBe(true);
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/git/blobs/'))).toBe(true);
  });

  it('skips only the progress check when the snapshot stays the same', async () => {
    const previous = makeFixture({ snapshotCommitSha: NEW_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const fetchImpl = makeGitHubFetch(next);

    await expect(guardCatalogSyncPullRequest({
      ...issueShape,
      diffEntries: [manifestEntry, { status: 'M', path: 'src/domain/sourceRegistry.mjs' }],
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl,
    })).resolves.toMatchObject({ manifestChange: true });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/compare/'))).toBe(false);
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/git/trees/'))).toBe(true);
  });

  it('rejects an older snapshot', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });

    await expect(guardCatalogSyncPullRequest({
      ...issueShape,
      diffEntries: [manifestEntry],
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { compareStatus: 'behind' }),
    })).rejects.toThrow('status=behind');
  });

  it('rejects a missing product artifact', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const withoutProduct = rebuildManifest(
      next.manifest,
      next.manifest.files.filter((file) => file.path !== ENTRY_CATALOG.upstreamPath),
    );

    await expect(guardCatalogSyncPullRequest({
      ...issueShape,
      diffEntries: [manifestEntry],
      previousManifest: previous.manifest,
      nextManifest: withoutProduct,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow(`missing registered artifact: ${ENTRY_CATALOG.upstreamPath}`);
  });

  it('rejects a companion inventory that differs from the discovered tree set', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({ snapshotCommitSha: NEW_SHA });
    const extra = validCompanionCatalog('Nicht im Manifest');
    const treeEntries = [
      ...next.treeEntries,
      { path: KERNEL_NEW_PATH, mode: '100644', type: 'blob', sha: gitBlobSha(extra), size: extra.length },
    ];

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next, { treeEntries }),
    })).rejects.toThrow('companion inventory does not match');
  });

  it('rejects a companion lifecycle that differs from its validation result', async () => {
    const previous = makeFixture({ snapshotCommitSha: OLD_SHA });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      companions: [
        ...defaultCompanions(),
        { path: KERNEL_NEW_PATH, artifactKey: 'kernel', contents: validCompanionCatalog('Kernel') },
      ],
    });
    expect(next.manifest.files.find((file) => file.path === KERNEL_NEW_PATH)?.lifecycle).toBe('preview');
    const relabeled = rebuildManifest(
      next.manifest,
      next.manifest.files.map((file) =>
        file.path === KERNEL_NEW_PATH ? { ...file, lifecycle: 'blocked-by-upstream' } : file,
      ),
    );

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: relabeled,
      fetchImpl: makeGitHubFetch(next),
    })).rejects.toThrow('companion lifecycle does not match');
  });

  it('accepts a manifest-only lane PR in which BSI moves one companion and removes another', async () => {
    const kernel = validCompanionCatalog('Kernel');
    const previous = makeFixture({
      snapshotCommitSha: OLD_SHA,
      companions: [
        ...defaultCompanions(),
        { path: KERNEL_G0_PATH, artifactKey: 'catalog-source-gspp-kernel-g0', contents: validCompanionCatalog('Kernel G0') },
        { path: KERNEL_OLD_PATH, artifactKey: 'catalog-source-lieferkette-kernel', contents: kernel },
      ],
    });
    const next = makeFixture({
      snapshotCommitSha: NEW_SHA,
      companions: [
        ...defaultCompanions(),
        { path: KERNEL_NEW_PATH, artifactKey: deriveCompanionArtifactKey(KERNEL_NEW_PATH)!, contents: kernel },
      ],
    });
    expect(next.manifest.files.map((file) => file.path)).not.toContain(KERNEL_G0_PATH);

    await expect(guardCatalogSyncPullRequest({
      ...validShape(),
      previousManifest: previous.manifest,
      nextManifest: next.manifest,
      fetchImpl: makeGitHubFetch(next),
    })).resolves.toEqual({ catalogSync: true, manifestChange: true, snapshotCommitSha: NEW_SHA });
  });
});

function getAllowedTempRoot() {
  return process.env.RUNNER_TEMP ?? tmpdir();
}

describe('parseNameStatusDiff mit -z', () => {
  it('liest NUL-getrennte Einträge mit unzitierten Nicht-ASCII-Pfaden', () => {
    expect(parseNameStatusDiff('M\0docs/Überblick.md\0A\0a b.txt\0')).toEqual([
      { status: 'M', path: 'docs/Überblick.md' },
      { status: 'A', path: 'a b.txt' },
    ]);
  });

  it('weist einen unvollständigen Eintrag ab', () => {
    expect(() => parseNameStatusDiff('M\0')).toThrow(/unparseable/);
  });
});

describe('getPullRequestDiffEntries', () => {
  it('pinnt die git-Argumentliste auf den Drei-Punkt-Diff gegen die Merge-Basis', async () => {
    const baseSha = 'a'.repeat(40);
    const headSha = 'b'.repeat(40);
    const execFile = vi.fn(async () => ({ stdout: 'M\tupstream-manifest.json\n' }));

    await expect(getPullRequestDiffEntries({ baseSha, headSha, execFile }))
      .resolves.toEqual([{ status: 'M', path: 'upstream-manifest.json' }]);
    expect(execFile).toHaveBeenCalledWith(
      'git',
      ['diff', '--name-status', '-z', '--no-renames', `${baseSha}...${headSha}`, '--'],
      { encoding: 'utf8', maxBuffer: 1024 * 1024 },
    );
  });

  it('weist unvollständige SHAs ab, bevor git aufgerufen wird', async () => {
    const execFile = vi.fn();

    await expect(getPullRequestDiffEntries({
      baseSha: 'abc123',
      headSha: 'b'.repeat(40),
      execFile,
    })).rejects.toThrow('PR_BASE_SHA and PR_HEAD_SHA must be lowercase 40-character SHAs');
    expect(execFile).not.toHaveBeenCalled();
  });

  it('meldet den vom Head geänderten Pfad und nicht den allein von der Base bewegten', async () => {
    const repository = await mkdtemp(join(getAllowedTempRoot(), 'catalog-sync-guard-diff-'));
    const runGit = async (...args: string[]) =>
      (await execFileAsync('git', args, { cwd: repository, encoding: 'utf8' })).stdout.trim();

    try {
      await runGit('init', '--quiet', '--initial-branch=main');
      await runGit('config', 'user.email', 'guard-test@example.invalid');
      await runGit('config', 'user.name', 'Guard Test');
      await runGit('config', 'commit.gpgsign', 'false');

      await writeFile(join(repository, 'shared.txt'), 'Merge-Basis\n');
      await runGit('add', 'shared.txt');
      await runGit('commit', '--quiet', '--message', 'Merge-Basis');

      // Die Base läuft nach der Merge-Basis weiter; der Head kennt diesen Pfad nie.
      await writeFile(join(repository, 'base-only.txt'), 'allein auf der Base\n');
      await runGit('add', 'base-only.txt');
      await runGit('commit', '--quiet', '--message', 'Base bewegt sich weiter');
      const baseSha = await runGit('rev-parse', 'HEAD');

      await runGit('switch', '--quiet', '--detach', 'HEAD~1');
      await writeFile(join(repository, 'upstream-manifest.json'), '{}\n');
      await runGit('add', 'upstream-manifest.json');
      await runGit('commit', '--quiet', '--message', 'Head ändert das Manifest');
      const headSha = await runGit('rev-parse', 'HEAD');

      const execFile = (
        command: string,
        args: readonly string[],
        options: { encoding: BufferEncoding; maxBuffer: number },
      ) => execFileAsync(command, [...args], { ...options, cwd: repository });

      await expect(getPullRequestDiffEntries({ baseSha, headSha, execFile }))
        .resolves.toEqual([{ status: 'A', path: 'upstream-manifest.json' }]);

      // Gegenprobe: Die bisherige Zwei-Punkt-Rechnung meldete an derselben
      // Vorlage zusätzlich den Pfad, den allein die Base bewegt hat.
      await expect(runGit('diff', '--name-status', '--no-renames', baseSha, headSha))
        .resolves.toContain('base-only.txt');
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  });
});

describe('--validate-manifest', () => {
  const GUARD_SCRIPT = resolve(import.meta.dirname, 'catalog-sync-guard.mjs');
  const FIXED_ERROR = `--validate-manifest accepts exactly the argument ${TRACKED_MANIFEST_PATH}`;
  const SECRET = 'MANIFEST_CONTENT_SENTINEL';
  const REJECTED_ARGUMENTS: Array<[string, string[]]> = [
    ['missing', []],
    ['additional', [TRACKED_MANIFEST_PATH, 'other.json']],
    ['absolute', [resolve(TRACKED_MANIFEST_PATH)]],
    ['traversing', [`../${TRACKED_MANIFEST_PATH}`]],
    ['otherwise deviating', [`./${TRACKED_MANIFEST_PATH}`]],
  ];

  async function withManifestDir(
    prepare: (dir: string) => Promise<void>,
    check: (dir: string) => Promise<void>,
  ) {
    const dir = await mkdtemp(join(getAllowedTempRoot(), 'catalog-sync-guard-cli-'));
    try {
      await prepare(dir);
      await check(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function runGuard(args: string[], cwd: string) {
    return execFileAsync(process.execPath, [GUARD_SCRIPT, '--validate-manifest', ...args], {
      cwd,
      encoding: 'utf8',
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: { code: number; stdout: string; stderr: string }) => error,
    );
  }

  it.each(REJECTED_ARGUMENTS)('rejects a %s argument before opening any file', async (_label, args) => {
    const readManifest = vi.fn();
    await expect(validateTrackedManifestCli(args, { readManifest })).rejects.toThrow(
      new Error(FIXED_ERROR),
    );
    expect(readManifest).not.toHaveBeenCalled();
  });

  it.each(REJECTED_ARGUMENTS)('exits with 1 for a %s argument without echoing it', async (_label, args) => {
    await withManifestDir(
      (dir) => writeFile(join(dir, 'other.json'), SECRET),
      async (dir) => {
        const result = await runGuard(args, dir);
        expect(result.code).toBe(1);
        expect(result.stderr.trim()).toBe(FIXED_ERROR);
        expect(result.stderr).not.toContain(SECRET);
      },
    );
  });

  it('validates the regular tracked manifest exactly as the workflow and backmerge call it', async () => {
    const { manifest } = makeFixture();
    await withManifestDir(
      (dir) => writeFile(join(dir, TRACKED_MANIFEST_PATH), JSON.stringify(manifest)),
      async (dir) => {
        const result = await runGuard([TRACKED_MANIFEST_PATH], dir);
        expect(result.code).toBe(0);
        expect(result.stdout.trim()).toBe(`Validated catalog sync manifest: ${TRACKED_MANIFEST_PATH}`);
      },
    );
  });

  it('rejects a symlink at the tracked manifest path', async () => {
    const { manifest } = makeFixture();
    await withManifestDir(
      async (dir) => {
        await writeFile(join(dir, 'target.json'), JSON.stringify(manifest));
        await symlink(join(dir, 'target.json'), join(dir, TRACKED_MANIFEST_PATH));
      },
      async (dir) => {
        const result = await runGuard([TRACKED_MANIFEST_PATH], dir);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('must be a regular file');
      },
    );
  });
});
