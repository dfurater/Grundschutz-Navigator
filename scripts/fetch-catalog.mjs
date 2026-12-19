#!/usr/bin/env node

import { encodeRepositoryPath } from '../src/domain/repositoryPath.mjs';
import { compareStringsByCodeUnit } from '../src/domain/codeUnitOrder.mjs';
import { computeGitBlobSha } from './contentHashes.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildVocabularyNamespaceData,
  extractReferencedNamespaceUrls,
  materializeVocabularyCollectionMembers,
  sha256Hex,
} from './vocabulary-utils.mjs';
import {
  DEFAULT_ARTIFACTS_DIR,
  DEFAULT_TRACKED_MANIFEST_PATH,
  OFFICIAL_BSI_REPO,
  OFFICIAL_BSI_REPOSITORY_URL,
  assertAllowedGitHubRef,
  assertRegisteredUpstreamRepoPath,
  readBodyWithLimit,
  resolveOptionalSnapshotSha,
} from './security-guards.mjs';
import {
  MONITORED_UPSTREAM_ROOTS,
  SOURCE_REGISTRY,
  catalogDataFileName,
  catalogMetadataFileName,
  listCatalogArtifactFileNames,
  listSupportedCatalogs,
  resolveEntryCatalog,
  resolveCompanionOscalVersions,
  resolveSourceRegistry,
} from '../src/domain/sourceRegistry.mjs';
import { projectCatalogLineage } from '../src/domain/catalogLineage.mjs';
import { resolveSchemaBinding } from '../src/domain/oscalVersionMatrix.mjs';
import {
  assignCompanionArtifactKeys,
  classifyCompanionArtifact,
  listCompanionTreePaths,
} from './companion-artifacts.mjs';
import {
  buildCorpusCachePayload,
  CORPUS_CACHE_DIRECTORY,
  writeCorpusCache,
} from './upstream-corpus-cache.mjs';
import {
  buildUpstreamManifest,
  normalizeGitTree,
} from './upstream-artifacts.mjs';
import {
  analyzePracticeVocabularyIntegrity,
  analyzeTopicVocabularyCoverage,
  assertPracticeVocabularyIntegrity,
  assertTopicVocabularyCoverage,
} from './taxonomy-coverage.mjs';
import { TRANSIENT_RETRY_DELAYS_MS, fetchWithTransientRetry } from './transientRetry.mjs';

const REPO = OFFICIAL_BSI_REPO;
const OUTPUT_DIR = DEFAULT_ARTIFACTS_DIR;
const TOKEN = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';

const VOCABULARIES_FILE_NAME = 'vocabularies.json';
const UPSTREAM_SOURCES_METADATA_FILE_NAME = 'upstream-sources-metadata.json';
const GENERATED_ARTIFACT_FILE_NAMES = Object.freeze([
  VOCABULARIES_FILE_NAME,
  UPSTREAM_SOURCES_METADATA_FILE_NAME,
]);
const VOCABULARIES_FILE = join(OUTPUT_DIR, VOCABULARIES_FILE_NAME);
const UPSTREAM_SOURCES_METADATA_FILE = join(OUTPUT_DIR, UPSTREAM_SOURCES_METADATA_FILE_NAME);

/**
 * Erwartete Ausgabemenge, vollständig aus dem Quellregister abgeleitet
 * (GSPP-284). Je `supported`-Katalog ein Daten- und ein Metadatenartefakt,
 * dazu die beiden generierten Sammelartefakte. Eine gepflegte Festliste würde
 * bei jedem zusätzlichen Katalog auseinanderlaufen; die Ableitung hält
 * Erzeugung und Ausgabe-Allowlist an einer Quelle.
 */
function listOutputArtifactFileNames(registryEntries = SOURCE_REGISTRY) {
  return [
    ...listCatalogArtifactFileNames(registryEntries),
    ...GENERATED_ARTIFACT_FILE_NAMES,
  ];
}
const MAX_CATALOG_ARTIFACT_BYTES = 10 * 1024 * 1024;
const MAX_ERROR_BODY_CHARS = 280;

function githubHeaders() {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Grundschutz-Navigator/fetch-catalog',
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
  };
}

function truncateResponseBody(text) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= MAX_ERROR_BODY_CHARS) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_ERROR_BODY_CHARS)} [gekürzt, ${text.length} Zeichen insgesamt]`;
}

async function writeArtifacts(payload, outputDir = OUTPUT_DIR, {
  registryEntries = SOURCE_REGISTRY,
} = {}) {
  const expectedFileNames = listOutputArtifactFileNames(registryEntries);
  const allowedFileNames = new Set(expectedFileNames);

  if (
    !payload ||
    typeof payload !== 'object' ||
    !Array.isArray(payload.artifacts) ||
    !payload.summary ||
    typeof payload.summary !== 'object' ||
    Array.isArray(payload.summary)
  ) {
    throw new Error('fetch-catalog payload is missing required sections');
  }

  const seenFiles = new Set();
  const artifactsToWrite = payload.artifacts.map((artifact) => {
    if (
      !artifact ||
      typeof artifact !== 'object' ||
      typeof artifact.fileName !== 'string' ||
      typeof artifact.contentsBase64 !== 'string'
    ) {
      throw new Error('fetch-catalog payload contains an invalid artifact record');
    }

    if (!allowedFileNames.has(artifact.fileName)) {
      throw new Error(`fetch-catalog payload contains an unexpected file: ${artifact.fileName}`);
    }

    if (seenFiles.has(artifact.fileName)) {
      throw new Error(`fetch-catalog payload contains a duplicate file: ${artifact.fileName}`);
    }
    seenFiles.add(artifact.fileName);

    return {
      fileName: artifact.fileName,
      contents: Buffer.from(artifact.contentsBase64, 'base64'),
    };
  });

  for (const fileName of expectedFileNames) {
    if (!seenFiles.has(fileName)) {
      throw new Error(`fetch-catalog payload omitted expected file: ${fileName}`);
    }
  }

  await mkdir(outputDir, { recursive: true });
  for (const artifact of artifactsToWrite) {
    await writeFile(join(outputDir, artifact.fileName), artifact.contents);
  }
}

/**
 * Transport aller Upstream-Abrufe dieses Laufs: injizierbares `fetch` und die
 * Wartezeiten zwischen transienten Wiederholungen (GSPP-359).
 *
 * @typedef {{ fetchImpl: typeof fetch, retryDelaysMs: readonly number[] }} FetchTransport
 */

/** @param {FetchTransport} transport */
async function fetchGitHubJson(pathname, transport) {
  const { response } = await fetchWithTransientRetry(
    transport.fetchImpl,
    `https://api.github.com${pathname}`,
    { headers: githubHeaders() },
    transport.retryDelaysMs,
  );

  if (!response.ok) {
    const details = truncateResponseBody(await response.text());
    throw new Error(`GitHub API ${pathname} fehlgeschlagen: ${response.status} ${response.statusText} ${details}`.trim());
  }

  return response.json();
}

/** @param {FetchTransport} transport */
async function resolveSnapshot(snapshotSelection, logger, transport) {
  const pinnedSha = resolveOptionalSnapshotSha(snapshotSelection);
  if (pinnedSha) {
    try {
      const commitInfo = await fetchGitHubJson(`/repos/${REPO}/commits/${pinnedSha}`, transport);
      return {
        defaultBranch: 'pinned',
        snapshotCommitSha: pinnedSha,
        snapshotCommitDate: commitInfo?.commit?.committer?.date ?? 'unknown',
      };
    } catch (error) {
      logger.warn(
        `Warnung: Konnte Commit-Metadaten für gepinnten SHA ${pinnedSha} nicht laden. ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        defaultBranch: 'pinned',
        snapshotCommitSha: pinnedSha,
        snapshotCommitDate: 'unknown',
      };
    }
  }

  try {
    const repoInfo = await fetchGitHubJson(`/repos/${REPO}`, transport);
    const defaultBranch = assertAllowedGitHubRef(repoInfo.default_branch ?? 'main', 'GitHub default branch');
    const branchInfo = await fetchGitHubJson(`/repos/${REPO}/branches/${encodeURIComponent(defaultBranch)}`, transport);
    if (typeof branchInfo.commit?.sha !== 'string' || !/^[0-9a-f]{40}$/i.test(branchInfo.commit.sha)) {
      throw new Error(`GitHub branch ${defaultBranch} enthält keine gültige Commit-SHA.`);
    }

    const snapshotCommitSha = branchInfo.commit.sha.toLowerCase();
    let snapshotCommitDate = 'unknown';
    try {
      const commitInfo = await fetchGitHubJson(`/repos/${REPO}/commits/${snapshotCommitSha}`, transport);
      snapshotCommitDate = commitInfo?.commit?.committer?.date ?? 'unknown';
    } catch (error) {
      logger.warn(
        `Warnung: Konnte Commit-Metadaten für aufgelösten Snapshot ${snapshotCommitSha} nicht laden. ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      defaultBranch,
      snapshotCommitSha,
      snapshotCommitDate,
    };
  } catch (error) {
    throw new Error(
      `Konnte Upstream-Snapshot nicht exakt über die GitHub API auflösen. Build abgebrochen, damit nicht ungepinnt von main geladen wird. ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * Begrenzung des Downloads (GSPP-324).
 *
 * Steht die Dateigröße aus dem BSI-Tree fest, ist sie die engere Schranke: ein
 * Artefakt darf nie mehr Bytes liefern, als der Tree für seinen Blob ausweist.
 * Die Diagnose bleibt dabei bewusst dieselbe wie beim nachgelagerten exakten
 * Größenabgleich — die Prüfung wandert nur nach vorn, die Aussage ändert sich
 * nicht. Ohne bekannte Größe greift das allgemeine Artefaktlimit.
 */
function resolveDownloadLimit(path, expectedSizeBytes) {
  if (Number.isSafeInteger(expectedSizeBytes) && expectedSizeBytes >= 0) {
    // readBodyWithLimit verlangt ein positives Limit. Für einen leeren Blob
    // fängt der exakte Größenabgleich nach dem Download das eine zusätzlich
    // zugelassene Byte ab.
    return {
      maxBytes: Math.max(expectedSizeBytes, 1),
      limitMessage: `Dateigröße stimmt nicht mit dem BSI-Tree überein: ${path}`,
    };
  }
  return {
    maxBytes: MAX_CATALOG_ARTIFACT_BYTES,
    limitMessage: `Artefakt überschreitet das erlaubte Artefaktlimit von ${MAX_CATALOG_ARTIFACT_BYTES} Bytes: ${path}`,
  };
}

/** @param {FetchTransport} transport */
async function fetchRawRegisteredFile(
  path,
  ref,
  allowedPaths,
  transport,
  expectedSizeBytes = null,
) {
  const allowedPath = assertRegisteredUpstreamRepoPath(path, allowedPaths);
  const allowedRef = assertAllowedGitHubRef(ref, 'GitHub fetch ref');
  const url = `https://raw.githubusercontent.com/${REPO}/${encodeURIComponent(allowedRef)}/${encodeRepositoryPath(allowedPath)}`;
  const { response } = await fetchWithTransientRetry(transport.fetchImpl, url, TOKEN
    ? {
        headers: {
          Authorization: `Bearer ${TOKEN}`,
        },
      }
    : undefined, transport.retryDelaysMs);

  if (!response.ok) {
    throw new Error(`Download fehlgeschlagen für ${path}: ${response.status} ${response.statusText}`);
  }

  const buffer = await readBodyWithLimit(
    response,
    resolveDownloadLimit(allowedPath, expectedSizeBytes),
  );
  return {
    buffer,
    text: buffer.toString('utf8'),
  };
}

/** @param {FetchTransport} transport */
async function fetchSnapshotTree(ref, transport) {
  const allowedRef = assertAllowedGitHubRef(ref, 'GitHub tree ref');
  const response = await fetchGitHubJson(
    `/repos/${REPO}/git/trees/${encodeURIComponent(allowedRef)}?recursive=1`,
    transport,
  );
  return {
    response,
    files: normalizeGitTree(response, { monitoredRoots: MONITORED_UPSTREAM_ROOTS }),
  };
}

function buildBuildMetadata() {
  const workflowRunId = process.env.GITHUB_RUN_ID ?? 'local';
  const workflowRunUrl =
    process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
      ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : null;

  return {
    workflow_run_id: workflowRunId,
    workflow_run_url: workflowRunUrl,
    runner_environment: process.env.RUNNER_ENVIRONMENT ?? 'local',
  };
}

function assertJsonObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} muss ein JSON-Objekt sein.`);
  }

  return value;
}

function serializeJsonArtifact(value, label) {
  const serializedBody = JSON.stringify(value, null, 2);
  if (typeof serializedBody !== 'string') {
    throw new TypeError(`${label} konnte nicht als JSON serialisiert werden.`);
  }

  const serialized = `${serializedBody}\n`;
  return serialized;
}

const OSCAL_ROOT_TYPE_LABELS = {
  catalog: { artifact: 'Katalog', root: 'Katalogwurzel' },
  profile: { artifact: 'Profil', root: 'Profilwurzel' },
  'mapping-collection': { artifact: 'Mapping-Collection', root: 'Mapping-Collection-Wurzel' },
  'component-definition': { artifact: 'Component-Definition', root: 'Component-Definition-Wurzel' },
};

const KNOWN_OSCAL_ROOT_TYPES = Object.freeze(Object.keys(OSCAL_ROOT_TYPE_LABELS));

/**
 * Fail-closed Versionsprüfung gegen die Matrix (GSPP-283).
 *
 * `metadata.oscal-version` ist alleinige Versionsautorität. Der optionale
 * Top-Level-`$schema`-Direktivwert ist laut NIST-Schema ausdrücklich erlaubt,
 * aber weder Pflichtfeld noch wertbeschränkt — er wird deshalb nur als
 * Kreuzprobe herangezogen, nie zur Auswahl. Bei Widerspruch wird abgelehnt.
 *
 * Die Diagnose nennt Artefaktkontext, erwartete und gefundene Version, aber
 * keine Dokumentinhalte.
 */
function assertDeclaredOscalVersion(artifactDocument, descriptor, labels) {
  const { rootType, artifactKey, expectedOscalVersion } = descriptor;
  const declaredVersion = artifactDocument[rootType]?.metadata?.['oscal-version'];
  const context = `${labels.artifact} (${artifactKey})`;

  // Klasse 1 bindet exakt: Ohne `acceptVersionPrefix` bleibt ein BSI-Artefakt,
  // das seine Version plötzlich als `v1.2.2` deklariert, `OSCAL_VERSION_MALFORMED`
  // (GSPP-357) — auch ohne Registry-Erwartung.
  const binding = resolveSchemaBinding({
    rootType,
    oscalVersion: declaredVersion,
    schemaDirective: artifactDocument.$schema,
  });

  if (!binding.ok) {
    throw new Error(
      `${context}: OSCAL-Versionsprüfung fehlgeschlagen [${binding.code}] — ` +
      `Root ${rootType}, gefunden ${JSON.stringify(binding.oscalVersion)}` +
      (binding.expected ? `, erwartet ${binding.expected}` : '') + '.',
    );
  }

  if (expectedOscalVersion !== undefined && declaredVersion !== expectedOscalVersion) {
    throw new Error(
      `${context}: Deklarierte OSCAL-Version weicht vom Quellregister ab — ` +
      `erwartet ${expectedOscalVersion}, gefunden ${declaredVersion}. ` +
      'Quellregister und Versionsmatrix manuell gegen den BSI-Snapshot prüfen; ' +
      'keine automatische Übernahme.',
    );
  }

  return binding.pin;
}

function validateFetchedOscalArtifact(artifactBuffer, expectedRootType, versionContext) {
  const labels = OSCAL_ROOT_TYPE_LABELS[expectedRootType];
  if (!labels) {
    throw new Error(`Unbekannter OSCAL-Root-Typ: ${expectedRootType}`);
  }

  if (artifactBuffer.length > MAX_CATALOG_ARTIFACT_BYTES) {
    throw new Error(
      `${labels.artifact} überschreitet das erlaubte Artefaktlimit von ${MAX_CATALOG_ARTIFACT_BYTES} Bytes.`,
    );
  }

  let parsedArtifact;
  try {
    parsedArtifact = JSON.parse(artifactBuffer.toString('utf8'));
  } catch {
    throw new Error(`${labels.artifact} enthält kein gültiges JSON.`);
  }

  const artifactDocument = assertJsonObject(parsedArtifact, labels.artifact);
  assertJsonObject(artifactDocument[expectedRootType], labels.root);

  const presentOscalRoots = KNOWN_OSCAL_ROOT_TYPES.filter(
    (rootType) => artifactDocument[rootType] !== undefined,
  );
  if (
    presentOscalRoots.length !== 1 ||
    presentOscalRoots[0] !== expectedRootType
  ) {
    throw new Error(
      `${labels.artifact} enthält widersprüchliche OSCAL-Wurzeln: ${presentOscalRoots.join(', ') || 'keine'}.`,
    );
  }

  const schemaPin = assertDeclaredOscalVersion(
    artifactDocument,
    {
      rootType: expectedRootType,
      artifactKey: versionContext?.artifactKey ?? expectedRootType,
      expectedOscalVersion: versionContext?.expectedOscalVersion,
    },
    labels,
  );

  return {
    json: artifactDocument,
    buffer: artifactBuffer,
    schemaPin,
  };
}

function requireCatalogTitle(catalogDocument, artifactKey) {
  const title = catalogDocument.catalog.metadata?.title;
  if (typeof title !== 'string' || title.length === 0) {
    throw new Error(`${artifactKey}: metadata.title muss ein nicht-leerer String sein.`);
  }
  return title;
}

/** Wert einer Metadaten-Eigenschaft des Katalogs; nur ein nicht-leerer String zählt. */
function catalogMetadataProp(catalogDocument, name) {
  const props = catalogDocument.catalog.metadata?.props;
  const value = Array.isArray(props) ? props.find((prop) => prop?.name === name)?.value : undefined;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function collectRawControls(container, controls = []) {
  for (const control of container?.controls ?? []) {
    controls.push(control);
    collectRawControls(control, controls);
  }
  for (const group of container?.groups ?? []) {
    collectRawControls(group, controls);
  }
  return controls;
}

export function validateCatalogControlIdentities(catalogDocument, artifactKey = 'catalog') {
  const catalog = assertJsonObject(catalogDocument?.catalog, 'Katalogwurzel');
  const controls = collectRawControls(catalog);
  const seenAltIdentifiers = new Map();

  for (const control of controls) {
    const controlId = typeof control?.id === 'string' && control.id.trim()
      ? control.id.trim()
      : '<ohne ID>';
    const altIdentifier = control?.props?.find(
      (prop) => prop?.name === 'alt-identifier' && typeof prop.value === 'string',
    )?.value?.trim();

    if (!altIdentifier) {
      throw new Error(
        `Datenqualitätsfehler in ${artifactKey}: Control ${controlId} hat keinen alt-identifier.`,
      );
    }

    if (seenAltIdentifiers.has(altIdentifier)) {
      const previousControlId = seenAltIdentifiers.get(altIdentifier);
      throw new Error(
        `Datenqualitätsfehler in ${artifactKey}: alt-identifier ${altIdentifier} ist für ${previousControlId} und ${controlId} doppelt.`,
      );
    }
    seenAltIdentifiers.set(altIdentifier, controlId);
  }

  return { controlCount: controls.length, findings: [] };
}

function validateFetchedCatalogArtifact(catalogBuffer) {
  return validateFetchedOscalArtifact(catalogBuffer, 'catalog');
}

function buildJsonArtifactBuffer(value, label) {
  return Buffer.from(serializeJsonArtifact(value, label), 'utf8');
}

function matchesVocabularyCollection(entry, repoPath) {
  const prefix = `${entry.upstreamDirectory}/`;
  return (
    repoPath.startsWith(prefix) &&
    repoPath.endsWith(entry.fileSuffix) &&
    !repoPath.slice(prefix.length).includes('/')
  );
}

function collectOscalRegistryDescriptors(registryEntries, treeFileByPath) {
  const descriptors = [];

  for (const entry of registryEntries) {
    if (entry.kind !== 'oscal') continue;
    for (const registeredPath of [entry.upstreamPath, entry.profileUpstreamPath]) {
      if (registeredPath !== undefined && !treeFileByPath.has(registeredPath)) {
        throw new Error(
          `Registriertes Artefakt fehlt im vollständigen BSI-Tree: ${registeredPath}. ` +
          'Quellregister manuell gegen den gepinnten BSI-Snapshot prüfen; ' +
          'keine automatische Pfadfreigabe.',
        );
      }
    }
    const treeFile = treeFileByPath.get(entry.upstreamPath);
    descriptors.push({
      artifactKey: entry.artifactKey,
      rootType: entry.expectedRootType,
      lifecycle: entry.lifecycle,
      path: entry.upstreamPath,
      gitBlobSha: treeFile.gitBlobSha,
      sizeBytes: treeFile.sizeBytes,
      registryEntry: entry,
    });
  }

  return descriptors;
}

function collectNamespaceRefDescriptors(registryEntries, treeFileByPath, namespaceRefs) {
  const descriptors = [];

  for (const namespaceRef of namespaceRefs) {
    const collection = registryEntries.find(
      (entry) => entry.kind === 'vocabulary-collection' && matchesVocabularyCollection(entry, namespaceRef.path),
    );
    if (!collection) {
      throw new Error(`Namespace-Pfad ist nicht durch das Quellregister materialisiert: ${namespaceRef.path}`);
    }
    const treeFile = treeFileByPath.get(namespaceRef.path);
    if (!treeFile) {
      throw new Error(`Referenziertes Namespace-Artefakt fehlt im vollständigen BSI-Tree: ${namespaceRef.path}`);
    }
    descriptors.push({
      artifactKey: collection.artifactKey,
      rootType: 'vocabulary',
      lifecycle: collection.lifecycle,
      path: namespaceRef.path,
      gitBlobSha: treeFile.gitBlobSha,
      sizeBytes: treeFile.sizeBytes,
      namespaceUrl: namespaceRef.namespaceUrl,
      registryEntry: collection,
    });
  }

  return descriptors;
}

function assertUniqueDescriptorPaths(descriptors) {
  const seenPaths = new Set();
  for (const descriptor of descriptors) {
    if (seenPaths.has(descriptor.path)) {
      throw new Error(`Quellregister materialisiert einen Pfad mehrfach: ${descriptor.path}`);
    }
    seenPaths.add(descriptor.path);
  }
}

function collectCompanionDescriptors(registryEntries, treeFileByPath, companionKeyByPath) {
  return [...companionKeyByPath].map(([path, artifactKey]) => {
    const treeFile = treeFileByPath.get(path);
    return {
      artifactKey,
      rootType: null,
      lifecycle: null,
      path,
      gitBlobSha: treeFile.gitBlobSha,
      sizeBytes: treeFile.sizeBytes,
      companion: true,
    };
  });
}

function materializeRegistryFiles({ registryEntries, treeFiles, namespaceRefs, companionKeyByPath }) {
  const treeFileByPath = new Map(treeFiles.map((file) => [file.path, file]));
  const descriptors = [
    ...collectOscalRegistryDescriptors(registryEntries, treeFileByPath),
    ...collectNamespaceRefDescriptors(registryEntries, treeFileByPath, namespaceRefs),
    ...collectCompanionDescriptors(registryEntries, treeFileByPath, companionKeyByPath),
  ];

  assertUniqueDescriptorPaths(descriptors);

  return descriptors.sort((left, right) => compareStringsByCodeUnit(left.path, right.path));
}

async function readTrackedManifest(manifestPath = DEFAULT_TRACKED_MANIFEST_PATH) {
  try {
    return JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function buildFetchArtifacts(logger = console, {
  fetchImpl = fetch,
  retryDelaysMs = TRANSIENT_RETRY_DELAYS_MS,
  registryEntries: providedRegistryEntries,
  snapshotSelection,
  treeResponse: providedTreeResponse,
  trackedManifest: providedTrackedManifest,
} = {}) {
  logger.log('================================================');
  logger.log('  Grundschutz++ Katalog + Vokabulare Fetch');
  logger.log('================================================');
  logger.log(`Repository: ${REPO}`);

  const transport = { fetchImpl, retryDelaysMs };
  const snapshot = await resolveSnapshot(snapshotSelection, logger, transport);
  const fetchRef = assertAllowedGitHubRef(snapshot.snapshotCommitSha, 'Snapshot commit SHA');
  // Das Register folgt der aufgelösten Snapshot-SHA, nie der Anfrage `latest`.
  const registryEntries = providedRegistryEntries ?? resolveSourceRegistry(snapshot.snapshotCommitSha);
  const companionOscalVersions = resolveCompanionOscalVersions(snapshot.snapshotCommitSha);

  // Mehrere ausgelieferte Kataloge sind seit GSPP-284 der Regelfall. Die Lane
  // liest ihre Katalogmenge deshalb aus dem Quellregister; der Einstiegskatalog
  // bleibt der Taxonomie- und Provenienzanker.
  const supportedCatalogs = listSupportedCatalogs(registryEntries);
  const entryCatalog = resolveEntryCatalog(registryEntries);
  logger.log(`Kataloge:   ${supportedCatalogs.map((entry) => entry.upstreamPath).join(', ')}`);

  logger.log(`[1/5] Lade vollständigen BSI-Tree für Snapshot ${fetchRef} ...`);
  const tree = providedTreeResponse
    ? {
        response: providedTreeResponse,
        files: normalizeGitTree(providedTreeResponse, { monitoredRoots: MONITORED_UPSTREAM_ROOTS }),
      }
    : await fetchSnapshotTree(fetchRef, transport);

  logger.log(
    `[2/5] Lade ${supportedCatalogs.length} unterstützte Kataloge und ermittle Namespace-Mitglieder ...`,
  );
  const catalogRecords = [];
  for (const entry of supportedCatalogs) {
    const treeFile = tree.files.find((file) => file.path === entry.upstreamPath);
    if (!treeFile) {
      throw new Error(`Unterstützter Katalog fehlt im vollständigen BSI-Tree: ${entry.upstreamPath}`);
    }

    // Leere Mitgliedsliste: Vor der Materialisierung sind nur OSCAL-Pfade
    // abrufbar; ein Vokabularpfad scheiterte hier fail-closed.
    const raw = await fetchRawRegisteredFile(
      entry.upstreamPath,
      fetchRef,
      { registryEntries },
      transport,
      treeFile.sizeBytes,
    );
    if (computeGitBlobSha(raw.buffer) !== treeFile.gitBlobSha) {
      throw new Error(`Git-Blob-SHA stimmt nicht mit dem BSI-Tree überein: ${entry.upstreamPath}`);
    }

    // Jeder Katalog wird gegen seine eigene deklarierte Version geprüft.
    // Eine gemeinsame Versionsannahme über alle Kataloge gibt es bewusst nicht
    // (GSPP-283): metadata.oscal-version ist eine Eigenschaft des Artefakts.
    const artifact = validateFetchedOscalArtifact(raw.buffer, entry.expectedRootType, {
      artifactKey: entry.artifactKey,
      expectedOscalVersion: entry.oscalVersion,
    });

    const title = requireCatalogTitle(artifact.json, entry.artifactKey);

    catalogRecords.push({
      title,
      targetAudience: catalogMetadataProp(artifact.json, 'scope_target_audience'),
      implementsNorm: catalogMetadataProp(artifact.json, 'scope_implements_norm'),
      entry,
      treeFile,
      raw,
      artifact,
      quality: validateCatalogControlIdentities(artifact.json, entry.artifactKey),
    });
  }

  const entryCatalogRecord = catalogRecords.find(
    (record) => record.entry.artifactKey === entryCatalog.artifactKey,
  );
  if (!entryCatalogRecord) {
    throw new Error(`Einstiegskatalog wurde nicht materialisiert: ${entryCatalog.artifactKey}`);
  }
  const catalogJson = entryCatalogRecord.artifact.json;

  // Vokabular-Membership wird aus allen ausgelieferten Katalogen abgeleitet.
  // Ein zweiter Katalog darf sein Vokabular nicht verlieren, nur weil er nicht
  // der Einstieg ist; catalog-sync-guard.mjs leitet identisch ab.
  const referencedNamespaceUrls = [
    ...new Set(
      catalogRecords.flatMap((record) => extractReferencedNamespaceUrls(record.artifact.json, REPO)),
    ),
  ].sort(compareStringsByCodeUnit);
  const vocabularyCollection = registryEntries.find(
    (entry) => entry.kind === 'vocabulary-collection' && entry.lifecycle === 'supported',
  );
  if (!vocabularyCollection) {
    throw new Error('Quellregister enthält keine unterstützte Vokabularsammlung.');
  }
  const namespaceRefs = materializeVocabularyCollectionMembers({
    collection: vocabularyCollection,
    treeFiles: tree.files,
    referencedNamespaceUrls,
    repository: REPO,
  });

  logger.log(`  ${namespaceRefs.length} freigegebene Namespace-Dateien gefunden.`);

  const materializedNamespacePaths = namespaceRefs.map((namespaceRef) => namespaceRef.path);
  const companionPaths = listCompanionTreePaths(tree.files, registryEntries);
  const trackedManifest = providedTrackedManifest === undefined
    ? await readTrackedManifest()
    : providedTrackedManifest;
  const companionKeyByPath = assignCompanionArtifactKeys(companionPaths, {
    trackedManifest,
    registryEntries,
  });
  const registryFiles = materializeRegistryFiles({
    registryEntries,
    treeFiles: tree.files,
    namespaceRefs,
    companionKeyByPath,
  });

  logger.log(`[3/5] Validiere ${registryFiles.length} Artefakte ...`);
  const rawFileByPath = new Map(
    catalogRecords.map((record) => [record.entry.upstreamPath, record.raw]),
  );
  const inspectedArtifacts = await Promise.all(registryFiles.map(async (descriptor) => {
    let rawFile = rawFileByPath.get(descriptor.path);
    if (!rawFile) {
      logger.log(`  - ${descriptor.path}`);
      rawFile = await fetchRawRegisteredFile(
        descriptor.path,
        fetchRef,
        { materializedNamespacePaths, companionPaths, registryEntries },
        transport,
        descriptor.sizeBytes,
      );
      rawFileByPath.set(descriptor.path, rawFile);
    }

    if (descriptor.sizeBytes !== null && rawFile.buffer.length !== descriptor.sizeBytes) {
      throw new Error(`Dateigröße stimmt nicht mit dem BSI-Tree überein: ${descriptor.path}`);
    }
    if (computeGitBlobSha(rawFile.buffer) !== descriptor.gitBlobSha) {
      throw new Error(`Git-Blob-SHA stimmt nicht mit dem BSI-Tree überein: ${descriptor.path}`);
    }

    if (descriptor.companion) {
      const companion = classifyCompanionArtifact(rawFile.buffer, { oscalVersions: companionOscalVersions });
      if (companion.lifecycle === 'blocked-by-upstream') {
        logger.warn(`  ! Begleitartefakt ${descriptor.path} verletzt Schema oder Datenvertrag — blocked-by-upstream.`);
      }
      return {
        descriptor,
        rawFile,
        document: companion.lifecycle === 'preview' ? companion.document : null,
        manifestFile: {
          artifactKey: descriptor.artifactKey,
          rootType: companion.rootType,
          lifecycle: companion.lifecycle,
          path: descriptor.path,
          gitBlobSha: descriptor.gitBlobSha,
          contentSha256: sha256Hex(rawFile.buffer),
        },
      };
    }

    const validatedArtifact = descriptor.rootType !== 'vocabulary'
      ? validateFetchedOscalArtifact(rawFile.buffer, descriptor.rootType, {
        artifactKey: descriptor.artifactKey,
        expectedOscalVersion: descriptor.registryEntry?.oscalVersion,
      })
      : null;

    return {
      descriptor,
      rawFile,
      document: validatedArtifact?.json ?? null,
      manifestFile: {
        artifactKey: descriptor.artifactKey,
        rootType: descriptor.rootType,
        lifecycle: descriptor.lifecycle,
        path: descriptor.path,
        gitBlobSha: descriptor.gitBlobSha,
        contentSha256: sha256Hex(rawFile.buffer),
      },
    };
  }));

  const inspectedByPath = new Map(
    inspectedArtifacts.map((artifact) => [artifact.descriptor.path, artifact]),
  );
  const lineageArtifactsByPath = new Map(
    inspectedArtifacts
      .filter((artifact) => artifact.document !== null)
      .map((artifact) => [
        artifact.descriptor.path,
        { document: artifact.document, manifestFile: artifact.manifestFile },
      ]),
  );
  const lineageSourcesByPath = new Map(
    [...lineageArtifactsByPath].filter(([, artifact]) => artifact.manifestFile.rootType === 'catalog'),
  );
  const namespaceArtifacts = namespaceRefs.map((namespaceRef) => {
    const inspected = inspectedByPath.get(namespaceRef.path);
    if (!inspected) {
      throw new Error(`Namespace-Artefakt wurde nicht validiert: ${namespaceRef.path}`);
    }

    const vocabularyNamespace = buildVocabularyNamespaceData({
      namespaceUrl: namespaceRef.namespaceUrl,
      repository: REPO,
      path: namespaceRef.path,
      gitBlobSha: inspected.descriptor.gitBlobSha,
      csvText: inspected.rawFile.text,
    });

    return {
      vocabularyNamespace,
      vocabularyFile: {
        namespace: vocabularyNamespace.source.namespace,
        path: vocabularyNamespace.source.path,
        fileName: vocabularyNamespace.source.fileName,
        routeId: vocabularyNamespace.source.routeId,
        gitBlobSha: vocabularyNamespace.source.gitBlobSha,
        sha256: inspected.manifestFile.contentSha256,
        sizeBytes: inspected.rawFile.buffer.length,
      },
    };
  });
  const vocabularyNamespaces = namespaceArtifacts.map((artifact) => artifact.vocabularyNamespace);
  const vocabularyFiles = namespaceArtifacts.map((artifact) => artifact.vocabularyFile);
  const practicesNamespace = vocabularyNamespaces.find(
    (namespace) => namespace.source.fileName === 'practices.csv',
  );
  const practiceIntegrity = practicesNamespace
    ? analyzePracticeVocabularyIntegrity(catalogJson, practicesNamespace)
    : null;
  assertPracticeVocabularyIntegrity(
    snapshot.snapshotCommitSha,
    practiceIntegrity,
  );
  if (practiceIntegrity) {
    logger.log(
      `   Practice-Integrität: ${practiceIntegrity.matchedCatalogPracticeCount}/${practiceIntegrity.catalogPracticeCount} Katalogpraktiken, ${practiceIntegrity.toleratedOrphanCsvEntryCount} CSV-Einträge geduldet`,
    );
  }
  const topicsNamespace = vocabularyNamespaces.find(
    (namespace) => namespace.source.fileName === 'topics.csv',
  );
  const topicCoverage = topicsNamespace
    ? analyzeTopicVocabularyCoverage(catalogJson, topicsNamespace)
    : null;
  assertTopicVocabularyCoverage(snapshot.snapshotCommitSha, topicCoverage);
  if (topicCoverage) {
    logger.log(
      `   Topic-Coverage: ${topicCoverage.matchedCatalogTopicCount}/${topicCoverage.catalogTopicCount} Katalogthemen, ${topicCoverage.toleratedUnmatchedCatalogTopicCount} geduldet, ${topicCoverage.csvEntryCount} CSV-Einträge, ${topicCoverage.orphanCsvEntryCount} verwaist`,
    );
  }

  const registryData = {
    sourceCommitSha: snapshot.snapshotCommitSha,
    namespaces: vocabularyNamespaces,
  };

  const manifest = buildUpstreamManifest({
    repository: OFFICIAL_BSI_REPOSITORY_URL,
    snapshotCommitSha: snapshot.snapshotCommitSha,
    files: inspectedArtifacts.map((artifact) => artifact.manifestFile),
  });
  const catalogLineages = supportedCatalogs
    .filter((entry) => entry.profileUpstreamPath !== undefined)
    .map((entry) => {
      const profileArtifact = lineageArtifactsByPath.get(entry.profileUpstreamPath);
      if (profileArtifact?.manifestFile.rootType !== 'profile') {
        throw new Error(
          `Profil von ${entry.artifactKey} ist kein gültiges OSCAL-Profil: ${entry.profileUpstreamPath}`,
        );
      }
      return projectCatalogLineage({
        catalogKey: entry.catalogKey,
        profileArtifact,
        artifactsByPath: lineageSourcesByPath,
      });
    });

  const fetchedAt = new Date().toISOString();
  const buildMetadata = buildBuildMetadata();

  logger.log('[4/5] Bereite generierte Artefakte vor ...');
  const vocabulariesArtifact = buildJsonArtifactBuffer(
    registryData,
    'Vokabular-Registry',
  );
  const upstreamSourcesMetadataArtifact = buildJsonArtifactBuffer({
    artifactKey: 'namespaces-bsi',
    source: {
      repository: OFFICIAL_BSI_REPOSITORY_URL,
      catalogPath: entryCatalog.upstreamPath,
      catalogPaths: catalogRecords.map((record) => record.entry.upstreamPath),
      snapshotCommitSha: snapshot.snapshotCommitSha,
      snapshotCommitDate: snapshot.snapshotCommitDate,
    },
    manifest,
    catalogLineages,
    files: vocabularyFiles,
    dataQualityFindings: catalogRecords.flatMap((record) => record.quality.findings),
    taxonomyCoverage: {
      topics: topicCoverage,
      practices: practiceIntegrity,
    },
    integrity: {
      sha256: sha256Hex(vocabulariesArtifact),
      size_bytes: vocabulariesArtifact.length,
      fetched_at: fetchedAt,
    },
    build: buildMetadata,
  }, 'Upstream-Metadaten');

  // Je Katalog ein eigenes Daten- und Metadatenartefakt mit eigenem SHA-256,
  // Git-Blob-SHA, Snapshot-Bezug und deklarierter OSCAL-Version. Die
  // Laufzeitprüfung vergleicht jeden Katalog gegen genau diese Metadaten.
  // record.artifact.buffer ist record.raw.buffer: Ausgeliefert werden die
  // Upstream-Bytes unverändert, upstream_sha256 und integrity.sha256 sind
  // deshalb gleich. Die Laufzeitprüfung (src/domain/integrity.ts) liest
  // integrity.sha256.
  const catalogArtifactFiles = catalogRecords.flatMap((record) => {
    const dataFileName = catalogDataFileName(record.entry);
    const metadataFileName = catalogMetadataFileName(record.entry);
    const metadataArtifact = buildJsonArtifactBuffer({
      artifactKey: record.entry.artifactKey,
      catalogKey: record.entry.catalogKey,
      title: record.title,
      controlCount: record.quality.controlCount,
      targetAudience: record.targetAudience,
      implementsNorm: record.implementsNorm,
      oscalVersion: record.entry.oscalVersion,
      source: {
        repository: OFFICIAL_BSI_REPOSITORY_URL,
        file: record.entry.upstreamPath,
        commit_sha: snapshot.snapshotCommitSha,
        commit_date: snapshot.snapshotCommitDate,
        git_blob_sha: record.treeFile.gitBlobSha,
        upstream_sha256: sha256Hex(record.raw.buffer),
        upstream_size_bytes: record.raw.buffer.length,
      },
      integrity: {
        sha256: sha256Hex(record.artifact.buffer),
        size_bytes: record.artifact.buffer.length,
        fetched_at: fetchedAt,
      },
      build: buildMetadata,
    }, `Katalog-Metadaten (${record.entry.catalogKey})`);

    return [
      {
        fileName: dataFileName,
        contentsBase64: record.artifact.buffer.toString('base64'),
      },
      {
        fileName: metadataFileName,
        contentsBase64: metadataArtifact.toString('base64'),
      },
    ];
  });

  return {
    artifacts: [
      ...catalogArtifactFiles,
      {
        fileName: VOCABULARIES_FILE_NAME,
        contentsBase64: vocabulariesArtifact.toString('base64'),
      },
      {
        fileName: UPSTREAM_SOURCES_METADATA_FILE_NAME,
        contentsBase64: upstreamSourcesMetadataArtifact.toString('base64'),
      },
    ],
    summary: {
      catalogFilePath: join(OUTPUT_DIR, catalogDataFileName(entryCatalog)),
      catalogMetadataFilePath: join(OUTPUT_DIR, catalogMetadataFileName(entryCatalog)),
      catalogArtifactFilePaths: catalogArtifactFiles.map(
        (artifact) => join(OUTPUT_DIR, artifact.fileName),
      ),
      vocabulariesFilePath: VOCABULARIES_FILE,
      upstreamSourcesMetadataFilePath: UPSTREAM_SOURCES_METADATA_FILE,
      snapshotCommitSha: snapshot.snapshotCommitSha,
      manifestSignature: manifest.signatureSha256,
    },
    // Verpflichtender Bauzeitlauf (GSPP-291): die verifizierten Rohbytes der
    // Profile, ihrer Importziele und der Vergleichskataloge für den
    // gitignorierten Korpus-Cache — kein zweiter Fetch, keine Auslieferung.
    corpusCache: buildCorpusCachePayload({
      inspectedArtifacts,
      lineages: catalogLineages,
      snapshotCommitSha: snapshot.snapshotCommitSha,
    }),
  };
}

export {
  buildFetchArtifacts,
  validateFetchedCatalogArtifact,
  validateFetchedOscalArtifact,
  serializeJsonArtifact,
  writeArtifacts,
};

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const stderrLogger = {
    log: (...args) => console.error(...args),
    warn: (...args) => console.error(...args),
  };

  try {
    const payload = await buildFetchArtifacts(stderrLogger, {
      snapshotSelection: process.env.BSI_SNAPSHOT_SHA,
    });
    await writeArtifacts(payload);
    if (payload.corpusCache) {
      await writeCorpusCache(payload.corpusCache);
      console.error(`  Korpus-Cache:        ${CORPUS_CACHE_DIRECTORY}/ (${payload.corpusCache.cacheManifest.files.length} Dokumente)`);
    }
    console.error('[5/5] Fertig.');
    for (const filePath of payload.summary.catalogArtifactFilePaths) {
      console.error(`  Katalogartefakt:     ${filePath}`);
    }
    console.error(`  Vokabulare:          ${payload.summary.vocabulariesFilePath}`);
    console.error(`  Upstream-Metadaten:  ${payload.summary.upstreamSourcesMetadataFilePath}`);
    console.error(`  Snapshot:            ${payload.summary.snapshotCommitSha}`);
    console.error(`  Manifest-Signatur:   ${payload.summary.manifestSignature}`);
    console.error('================================================');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
