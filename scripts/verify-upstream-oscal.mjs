#!/usr/bin/env node

import { encodeRepositoryPath } from '../src/domain/repositoryPath.mjs';
import { compareStringsByCodeUnit } from '../src/domain/codeUnitOrder.mjs';
import { computeGitBlobSha, sha256Hex } from './contentHashes.mjs';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { validateManifestV2Shape } from './upstream-artifacts.mjs';
import { UNKNOWN_COMPANION_ROOT_TYPE } from './companion-artifacts.mjs';
import {
  hasRegistryKeyGrammar,
  listOscalArtifacts,
  resolveSourceRegistry,
} from '../src/domain/sourceRegistry.mjs';
import { OFFICIAL_BSI_REPO, readBodyWithLimit } from './security-guards.mjs';
import { TRANSIENT_RETRY_DELAYS_MS, fetchWithTransientRetry } from './transientRetry.mjs';

/**
 * Gepinnter go-oscal-Korpuslauf (GSPP-336).
 *
 * Die Release-Tabelle enthält ausschließlich Plattformkombinationen, die Node
 * tatsächlich melden kann. Das plattformneutrale Darwin-Asset wird absichtlich
 * nicht geraten; macOS erhält immer sein architekturspezifisches Artefakt.
 */
export const GO_OSCAL_RELEASE = Object.freeze({
  repository: 'defenseunicorns/go-oscal',
  tag: 'v0.7.2',
  checksumsName: 'checksums.txt',
  checksumsSha256: 'a8ba4ad5146bc0cd859d7f97e946a37bd236299be6b82a14cf077e46e03485ec',
  platforms: Object.freeze({
    'darwin-x64': Object.freeze({
      binaryName: 'go-oscal_v0.7.2_Darwin_amd64',
      binarySha256: 'fad272672e432a20bdf9650bbea53e2f3d455fda28628d7f0e2f05aa1640d7a2',
      sbomName: 'sbom_go-oscal_v0.7.2_Darwin_amd64.sbom',
      sbomSha256: 'bf68bb50af05f1260c37ad267ea5123aea645db4a61b390c682cda7378a536ab',
    }),
    'darwin-arm64': Object.freeze({
      binaryName: 'go-oscal_v0.7.2_Darwin_arm64',
      binarySha256: '746dd9b3ff8d1b7e23256f8e9a8085b6f12f6f3523d4c8b3c7d0fd55bb9bb4e7',
      sbomName: 'sbom_go-oscal_v0.7.2_Darwin_arm64.sbom',
      sbomSha256: 'acc9b9a0b95012f48fdfc7039ad3065b4396ab8909334f47bfc93aab1fbf3bf4',
    }),
    'linux-x64': Object.freeze({
      binaryName: 'go-oscal_v0.7.2_Linux_amd64',
      binarySha256: 'bad929e9a8c4581489dc2d29aac5d2af736555753d00b005bc7027128ec78025',
      sbomName: 'sbom_go-oscal_v0.7.2_Linux_amd64.sbom',
      sbomSha256: 'aa389e7ef1ed7c17ffe35dbade715d101572880cb4f96aae21f75929b47a3724',
    }),
    'linux-arm64': Object.freeze({
      binaryName: 'go-oscal_v0.7.2_Linux_arm64',
      binarySha256: '9450d77a891600de74c2f3a743d6087e837b823805c82450f2cca8828bfee064',
      sbomName: 'sbom_go-oscal_v0.7.2_Linux_arm64.sbom',
      sbomSha256: '941dcaf049bbcb5e21b7ad1fb3fb9c772006db8e254bd67065b2045019e617b4',
    }),
  }),
});

export function resolveGoOscalPlatform(
  { platform = process.platform, arch = process.arch } = {},
  releaseConfig = GO_OSCAL_RELEASE,
) {
  const target = releaseConfig.platforms[`${platform}-${arch}`];
  if (!target) {
    throw new Error(
      `go-oscal v0.7.2 unterstützt diese Plattform/Architektur nicht: ${platform}/${arch}`,
    );
  }
  return target;
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export function parseChecksums(text) {
  if (typeof text !== 'string') {
    throw new TypeError('checksums.txt ist kein Text');
  }

  const checksums = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0) continue;
    const match = /^([0-9a-f]{64}) {2}([A-Za-z0-9._-]+)$/.exec(line);
    if (!match || checksums.has(match[2])) {
      throw new Error('checksums.txt hat ein ungültiges Format');
    }
    checksums.set(match[2], match[1]);
  }

  if (checksums.size === 0) {
    throw new Error('checksums.txt enthält keine Prüfsummen');
  }
  return checksums;
}

function parseApiDigest(value) {
  const match = /^sha256:([0-9a-f]{64})$/.exec(value ?? '');
  if (!match) {
    throw new Error('GitHub-API-Digest hat kein erwartetes SHA-256-Format');
  }
  return match[1];
}

/** Verifiziert einen Download gegen alle drei unabhängigen Binärpins. */
export function verifyPinnedAsset({ bytes, expectedSha256, apiDigest, checksumDigest }) {
  if (!Buffer.isBuffer(bytes) || !SHA256_PATTERN.test(expectedSha256 ?? '')) {
    throw new Error('Gepinnte Asset-Prüfung erhielt ungültige Eingaben');
  }

  const actualSha256 = sha256Hex(bytes);
  if (actualSha256 !== expectedSha256) {
    throw new Error('Berechneter SHA-256 stimmt nicht mit dem Pin überein');
  }
  if (parseApiDigest(apiDigest) !== expectedSha256) {
    throw new Error('GitHub-API-Digest stimmt nicht mit dem Pin überein');
  }
  if (checksumDigest !== expectedSha256) {
    throw new Error('checksums.txt stimmt nicht mit dem Pin überein');
  }

  return actualSha256;
}

function releaseAssetUrl(releaseConfig, name) {
  return `https://github.com/${releaseConfig.repository}/releases/download/${releaseConfig.tag}/${name}`;
}

function pinnedReleaseAsset(assets, name, expectedSha256, releaseConfig) {
  const matches = assets.filter((asset) => asset?.name === name);
  const asset = matches[0];
  if (
    matches.length !== 1 ||
    asset?.browser_download_url !== releaseAssetUrl(releaseConfig, name) ||
    asset?.digest !== `sha256:${expectedSha256}`
  ) {
    throw new Error('GitHub-Release-Metadaten widersprechen dem statischen Pin');
  }
  return asset;
}

/**
 * Prüft Release-Tag, Namen, direkte Download-URLs und API-Digests, bevor
 * irgendein Release-Byte verarbeitet wird.
 */
export function getReleaseAssetsForPlatform(
  release,
  platformTarget,
  releaseConfig = GO_OSCAL_RELEASE,
) {
  if (release?.tag_name !== releaseConfig.tag || !Array.isArray(release?.assets)) {
    throw new Error('GitHub-Release-Metadaten widersprechen dem statischen Pin');
  }

  return Object.freeze({
    checksums: pinnedReleaseAsset(
      release.assets,
      releaseConfig.checksumsName,
      releaseConfig.checksumsSha256,
      releaseConfig,
    ),
    binary: pinnedReleaseAsset(
      release.assets,
      platformTarget.binaryName,
      platformTarget.binarySha256,
      releaseConfig,
    ),
    sbom: pinnedReleaseAsset(
      release.assets,
      platformTarget.sbomName,
      platformTarget.sbomSha256,
      releaseConfig,
    ),
  });
}

/**
 * Verbindet die signierte Manifest-Projektion mit dem Quellregister (ADR-13).
 * Das Manifest liefert die Content- und Blob-Pins. Root und Version der
 * Produktartefakte stammen aus dem Register; Begleitartefakte bringen Root-Typ
 * und Lifecycle aus dem Manifest mit, ihre Version steht erst im Dokument.
 * Ein Begleitartefakt ohne eindeutige OSCAL-Wurzel hat kein Schema und bleibt
 * ungeprüft gesperrt.
 */
export function selectManifestOscalArtifacts(manifest, providedRegistry) {
  validateManifestV2Shape(manifest);
  const registry = providedRegistry
    ?? listOscalArtifacts(resolveSourceRegistry(manifest.snapshotCommitSha));
  if (!Array.isArray(registry) || registry.length === 0) {
    throw new Error('OSCAL-Quellregister ist leer oder ungültig');
  }

  const manifestByPath = new Map(manifest.files.map((file) => [file.path, file]));
  const productArtifacts = registry.map((entry) => {
    const manifestFile = manifestByPath.get(entry.upstreamPath);
    if (
      manifestFile?.artifactKey !== entry.artifactKey ||
      manifestFile.rootType !== entry.expectedRootType ||
      manifestFile.lifecycle !== entry.lifecycle
    ) {
      throw new Error('Manifest und OSCAL-Quellregister stimmen nicht überein');
    }

    return Object.freeze({
      artifactKey: entry.artifactKey,
      rootType: entry.expectedRootType,
      oscalVersion: entry.oscalVersion,
      lifecycle: entry.lifecycle,
      // Nur Katalogwurzeln tragen eine Katalogidentität (ADR-1); der
      // Referenzgraph braucht sie, um `#<control-id>` kataloggescopt
      // aufzulösen.
      catalogKey: entry.catalogKey ?? null,
      upstreamPath: entry.upstreamPath,
      contentSha256: manifestFile.contentSha256,
      gitBlobSha: manifestFile.gitBlobSha,
      companion: false,
    });
  });
  const productPaths = new Set(registry.map((entry) => entry.upstreamPath));
  const companionArtifacts = manifest.files
    .filter((file) =>
      file.rootType !== 'vocabulary' &&
      file.rootType !== UNKNOWN_COMPANION_ROOT_TYPE &&
      !productPaths.has(file.path),
    )
    .map((file) => Object.freeze({
      artifactKey: file.artifactKey,
      rootType: file.rootType,
      oscalVersion: null,
      lifecycle: file.lifecycle,
      catalogKey: null,
      upstreamPath: file.path,
      contentSha256: file.contentSha256,
      gitBlobSha: file.gitBlobSha,
      companion: true,
    }));
  const oscalArtifacts = [...productArtifacts, ...companionArtifacts];

  const vocabularyArtifacts = manifest.files.filter((file) => file.rootType === 'vocabulary');
  const versionCoverage = Object.fromEntries(
    [...new Set(productArtifacts.map((artifact) => artifact.oscalVersion))]
      // Lexikalische Ausgabeordnung, keine numerische Versionsordnung.
      .sort(compareStringsByCodeUnit)
      .map((version) => [
        version,
        productArtifacts.filter((artifact) => artifact.oscalVersion === version).length,
      ]),
  );

  return Object.freeze({
    oscalArtifacts: Object.freeze(oscalArtifacts),
    vocabularyArtifacts: Object.freeze(vocabularyArtifacts),
    versionCoverage: Object.freeze(versionCoverage),
  });
}

const RELEASE_ASSET_HOSTS = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
]);
const MAX_RELEASE_BINARY_BYTES = 16 * 1024 * 1024;
const MAX_SBOM_BYTES = 1024 * 1024;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;
export const GO_OSCAL_EXECUTION_TIMEOUT_MS = 60_000;
const execFileAsync = promisify(execFile);

function createVerificationToolError(code, artifactKey) {
  const toolError = new Error(code);
  toolError.code = code;
  if (hasRegistryKeyGrammar(artifactKey)) toolError.artifactKey = artifactKey;
  return toolError;
}

/**
 * Reduziert eine Abruf-URL auf Origin und Pfad. Query und Fragment entfallen,
 * weil ein Redirect-Ziel aus dem `location`-Header stammt und dort signierte
 * Parameter tragen kann; Userinfo steckt nicht im Origin. Nur HTTPS-URLs sind
 * auf der Lieferkette zulässig, alles andere wird nicht ausgegeben.
 */
function toDiagnosticUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  return url.protocol === 'https:' ? `${url.origin}${url.pathname}` : null;
}

function isHttpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599;
}

function isAttemptNumber(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/**
 * Fehler eines Download-Guards mit nicht-sensiblen Diagnosefeldern. Die
 * Meldung selbst erscheint nie im Log; `cause` bleibt nur für Tests und
 * Debugger am Objekt.
 */
function createDownloadFailure(message, { artifactKey, httpStatus, attempt, url, cause }) {
  const failure = new Error(message, cause === undefined ? undefined : { cause });
  if (hasRegistryKeyGrammar(artifactKey)) failure.artifactKey = artifactKey;
  if (isHttpStatus(httpStatus)) failure.httpStatus = httpStatus;
  if (isAttemptNumber(attempt)) failure.attempt = attempt;
  const diagnosticUrl = toDiagnosticUrl(url);
  if (diagnosticUrl) failure.url = diagnosticUrl;
  return failure;
}

/**
 * Einzige Log-Grenze des Korpuslaufs. Ausgegeben werden nur der Code und
 * geprüfte Diagnosefelder in fester Reihenfolge; `message`, `cause` und
 * lokale Pfade nie. Ein Feld, das auf dem jeweiligen Pfad nicht existiert
 * oder die Prüfung nicht besteht, entfällt ersatzlos.
 */
export function formatVerificationFailure(error) {
  const code = typeof error?.code === 'string' ? error.code : 'GO_OSCAL_VERIFICATION_FAILED';
  const diagnosticUrl = toDiagnosticUrl(error?.url);
  return [
    code,
    hasRegistryKeyGrammar(error?.artifactKey) ? `artifact=${error.artifactKey}` : null,
    isHttpStatus(error?.httpStatus) ? `httpStatus=${error.httpStatus}` : null,
    isAttemptNumber(error?.attempt) ? `attempt=${error.attempt}` : null,
    diagnosticUrl ? `url=${diagnosticUrl}` : null,
  ].filter(Boolean).join(' ');
}

/**
 * go-oscal 0.7.2 rejects a standard OSCAL `$schema` directive before it reaches
 * its JSON-Schema validator because its model detector requires one top-level
 * key. The directive never selects a schema here; metadata.oscal-version does.
 * Remove only a string directive from the ephemeral tool input, never from the
 * verified upstream bytes or the manifest.
 */
export function prepareGoOscalInput(bytes, artifactKey) {
  let document;
  try {
    document = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw createVerificationToolError('GO_OSCAL_INPUT_INVALID', artifactKey);
  }

  if (!document || Array.isArray(document) || typeof document !== 'object') {
    throw createVerificationToolError('GO_OSCAL_INPUT_INVALID', artifactKey);
  }
  if (!Object.hasOwn(document, '$schema')) return bytes;
  if (typeof document.$schema !== 'string') {
    throw createVerificationToolError('GO_OSCAL_SCHEMA_DIRECTIVE_INVALID', artifactKey);
  }

  const withoutSchemaDirective = { ...document };
  delete withoutSchemaDirective.$schema;
  return Buffer.from(JSON.stringify(withoutSchemaDirective));
}

// Nur zwei Pins: Die Funktion prüft checksums.txt selbst, das sich nicht selbst
// belegen kann. Binary und SBOM prüft verifyPinnedAsset zusätzlich gegen
// checksums.txt.
function verifyApiPinnedAsset(bytes, expectedSha256, apiDigest) {
  const actualSha256 = sha256Hex(bytes);
  if (actualSha256 !== expectedSha256) {
    throw new Error('Berechneter SHA-256 stimmt nicht mit dem Pin überein');
  }
  if (parseApiDigest(apiDigest) !== expectedSha256) {
    throw new Error('GitHub-API-Digest stimmt nicht mit dem Pin überein');
  }
}

function assertAllowedReleaseRedirect(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Release-Asset-Redirect ist ungültig');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !RELEASE_ASSET_HOSTS.has(url.host)
  ) {
    throw new Error('Release-Asset-Redirect liegt außerhalb der erlaubten Lieferkette');
  }
  return url.toString();
}

/**
 * Transienter Abruf für die Download-Guards: Ein erschöpfter oder
 * abgebrochener Transport wird zum Guard-Fehler mit Versuchszahl und
 * bereinigter URL. Ein HTTP-Status existiert auf diesem Pfad nicht.
 */
async function fetchForDownloadGuard(fetchImpl, url, init, retryDelaysMs, failureContext) {
  try {
    return await fetchWithTransientRetry(fetchImpl, url, init, retryDelaysMs);
  } catch (error) {
    throw createDownloadFailure(failureContext.message, {
      artifactKey: failureContext.artifactKey,
      attempt: error?.attempts,
      url,
      cause: error,
    });
  }
}

function createHttpDownloadFailure(message, { response, attempts, url, artifactKey, cause }) {
  return createDownloadFailure(message, {
    artifactKey,
    httpStatus: response.status,
    attempt: attempts,
    url,
    cause,
  });
}

/**
 * Folgt Redirects manuell, damit jedes Ziel vor dem Abruf gegen die erlaubte
 * Lieferkette geprüft wird. Scheitert ein Redirect, trägt der Fehler die
 * Antwort, die ihn ausgelöst hat: ihren Status, ihre Versuchszahl und die URL,
 * von der sie kam — nie das abgelehnte Ziel selbst.
 */
async function fetchReleaseAsset(asset, fetchImpl, maxBytes, retryDelaysMs) {
  const message = 'Release-Asset-Download fehlgeschlagen';
  let url = assertAllowedReleaseRedirect(asset.browser_download_url);
  let lastRedirect;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const { response, attempts } = await fetchForDownloadGuard(
      fetchImpl,
      url,
      { redirect: 'manual' },
      retryDelaysMs,
      { message },
    );
    if (response.status < 300 || response.status > 399) {
      if (!response.ok) throw createHttpDownloadFailure(message, { response, attempts, url });
      return readBodyWithLimit(response, { maxBytes, label: 'Release-Asset' });
    }
    lastRedirect = { response, attempts, url };
    const location = response.headers?.get?.('location');
    if (!location) {
      throw createHttpDownloadFailure('Release-Asset-Redirect hat kein Ziel', lastRedirect);
    }
    try {
      url = assertAllowedReleaseRedirect(new URL(location, url).toString());
    } catch (error) {
      throw createHttpDownloadFailure(
        error instanceof Error ? error.message : 'Release-Asset-Redirect ist ungültig',
        { ...lastRedirect, cause: error },
      );
    }
  }

  throw createHttpDownloadFailure(
    'Release-Asset-Download überschreitet die Redirect-Grenze',
    lastRedirect,
  );
}

async function fetchReleaseMetadata(releaseConfig, fetchImpl, retryDelaysMs) {
  const message = 'GitHub-Release-Metadaten konnten nicht geladen werden';
  const url = `https://api.github.com/repos/${releaseConfig.repository}/releases/tags/${releaseConfig.tag}`;
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const { response, attempts } = await fetchForDownloadGuard(
    fetchImpl,
    url,
    { headers, redirect: 'error' },
    retryDelaysMs,
    { message },
  );
  if (!response.ok) throw createHttpDownloadFailure(message, { response, attempts, url });
  try {
    return await response.json();
  } catch {
    throw new Error('GitHub-Release-Metadaten sind kein gültiges JSON');
  }
}

const RELEASE_METADATA_NAME = 'release.json';

async function statCachePath(filePath) {
  try {
    return await lstat(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function findReleaseCacheFiles(cacheDirectory, names) {
  if (!cacheDirectory) return null;
  const directory = await statCachePath(cacheDirectory);
  if (!directory) return null;
  if (!directory.isDirectory()) throw new Error('go-oscal-Cache ist kein reguläres Verzeichnis');

  const files = await Promise.all(names.map(async (name) => {
    const filePath = path.join(cacheDirectory, name);
    const stat = await statCachePath(filePath);
    return [name, { filePath, stat }];
  }));
  return files.every(([, { stat }]) => stat) ? Object.fromEntries(files) : null;
}

function readCachedReleaseFile({ filePath, stat }, maxBytes) {
  if (!stat.isFile() || stat.size > maxBytes) {
    throw new Error('go-oscal-Cache-Datei hat einen ungültigen Typ oder eine ungültige Größe');
  }
  return readFile(filePath);
}

function serializeReleaseMetadata(tag, assets) {
  return Buffer.from(JSON.stringify({
    tag_name: tag,
    assets: Object.values(assets).map(({ name, browser_download_url, digest }) => ({
      name, browser_download_url, digest,
    })),
  }));
}

async function writeVerifiedReleaseCache(cacheDirectory, files) {
  await mkdir(cacheDirectory, { recursive: true, mode: 0o700 });
  const stagingDirectory = await mkdtemp(path.join(path.dirname(cacheDirectory), '.go-oscal-'));
  try {
    for (const [name, bytes] of files) {
      await writeFile(path.join(stagingDirectory, name), bytes, { mode: 0o600 });
    }
    for (const [name] of files) {
      await rename(path.join(stagingDirectory, name), path.join(cacheDirectory, name));
    }
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

async function loadVerifiedRelease({
  target, releaseConfig, fetchImpl, retryDelaysMs, cacheDirectory, reportCacheStatus,
}) {
  const cachedFiles = await findReleaseCacheFiles(cacheDirectory, [
    RELEASE_METADATA_NAME, releaseConfig.checksumsName, target.binaryName, target.sbomName,
  ]);
  const uncachedStatus = cacheDirectory ? 'miss' : 'off';
  reportCacheStatus(cachedFiles ? 'hit' : uncachedStatus);

  const cachedMetadata = cachedFiles
    ? await readCachedReleaseFile(cachedFiles[RELEASE_METADATA_NAME], MAX_SBOM_BYTES)
    : null;
  const release = cachedMetadata
    ? JSON.parse(cachedMetadata.toString('utf8'))
    : await fetchReleaseMetadata(releaseConfig, fetchImpl, retryDelaysMs);
  const assets = getReleaseAssetsForPlatform(release, target, releaseConfig);
  const metadata = serializeReleaseMetadata(release.tag_name, assets);
  if (cachedMetadata && !cachedMetadata.equals(metadata)) {
    throw new Error('go-oscal-Cache-Metadaten haben kein kanonisches Format');
  }

  const readAsset = (asset, maxBytes) => cachedFiles
    ? readCachedReleaseFile(cachedFiles[asset.name], maxBytes)
    : fetchReleaseAsset(asset, fetchImpl, maxBytes, retryDelaysMs);

  const checksumsBytes = await readAsset(assets.checksums, MAX_SBOM_BYTES);
  verifyApiPinnedAsset(checksumsBytes, releaseConfig.checksumsSha256, assets.checksums.digest);
  const checksums = parseChecksums(checksumsBytes.toString('utf8'));

  const binaryBytes = await readAsset(assets.binary, MAX_RELEASE_BINARY_BYTES);
  verifyPinnedAsset({
    bytes: binaryBytes,
    expectedSha256: target.binarySha256,
    apiDigest: assets.binary.digest,
    checksumDigest: checksums.get(target.binaryName),
  });
  const sbomBytes = await readAsset(assets.sbom, MAX_SBOM_BYTES);
  verifyPinnedAsset({
    bytes: sbomBytes,
    expectedSha256: target.sbomSha256,
    apiDigest: assets.sbom.digest,
    checksumDigest: checksums.get(target.sbomName),
  });

  if (cacheDirectory && !cachedFiles) {
    await writeVerifiedReleaseCache(path.resolve(cacheDirectory), [
      [releaseConfig.checksumsName, checksumsBytes],
      [target.binaryName, binaryBytes],
      [target.sbomName, sbomBytes],
      [RELEASE_METADATA_NAME, metadata],
    ]);
  }
  return { binaryBytes, sbomBytes };
}

function bsiRawUrl(manifest, artifact) {
  if (manifest.repository !== `https://github.com/${OFFICIAL_BSI_REPO}`) {
    throw new Error('Manifest verweist nicht auf das offizielle BSI-Repository');
  }
  return `https://raw.githubusercontent.com/${OFFICIAL_BSI_REPO}/${manifest.snapshotCommitSha}/${encodeRepositoryPath(artifact.upstreamPath)}`;
}

async function fetchVerifiedBsiArtifact(manifest, artifact, fetchImpl, retryDelaysMs) {
  const message = 'BSI-Artefakt-Download fehlgeschlagen';
  const url = bsiRawUrl(manifest, artifact);
  const { artifactKey } = artifact;
  const { response, attempts } = await fetchForDownloadGuard(
    fetchImpl,
    url,
    { redirect: 'error' },
    retryDelaysMs,
    { message, artifactKey },
  );
  if (!response.ok) {
    throw createHttpDownloadFailure(message, { response, attempts, url, artifactKey });
  }
  const bytes = await readBodyWithLimit(response, {
    maxBytes: MAX_DOCUMENT_BYTES,
    label: 'BSI-OSCAL-Artefakt',
  });
  if (sha256Hex(bytes) !== artifact.contentSha256) {
    throw new Error('BSI-Artefakt verletzt den Manifest-Inhaltspin');
  }
  if (computeGitBlobSha(bytes) !== artifact.gitBlobSha) {
    throw new Error('BSI-Artefakt verletzt den Manifest-Blobpin');
  }
  return bytes;
}

export async function executeGoOscal(
  { binaryPath, inputPath, resultPath, artifactKey },
  { execFileImpl = execFileAsync } = {},
) {
  // Die GitHub-Zugangsdaten sind ausschließlich für den Metadatenabruf bestimmt.
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  try {
    await execFileImpl(
      binaryPath,
      ['validate', '--input-file', inputPath, '--validation-result', resultPath],
      {
        maxBuffer: 1024 * 1024,
        timeout: GO_OSCAL_EXECUTION_TIMEOUT_MS,
        windowsHide: true,
        env,
      },
    );
  } catch (error) {
    // Exit 1 ist der dokumentierte Schemafehlerpfad. Timeout, Spawn- und
    // sonstige Werkzeugfehler dürfen weder lokale Pfade noch Dokumentwerte
    // aus stderr in die CI-Ausgabe übernehmen.
    if (error?.code !== 1) {
      throw createVerificationToolError('GO_OSCAL_TOOL_EXECUTION_FAILED', artifactKey);
    }
  }
}

const defaultExecuteTool = executeGoOscal;

export function classifyValidationResult(validationResult) {
  if (!validationResult || typeof validationResult.valid !== 'boolean') {
    throw createVerificationToolError('GO_OSCAL_VALIDATION_RESULT_INVALID');
  }
  return validationResult.valid ? 'passed' : 'failed';
}

async function readValidationResult(resultPath, artifactKey) {
  try {
    return classifyValidationResult(JSON.parse(await readFile(resultPath, 'utf8')));
  } catch (error) {
    if (error?.code === 'GO_OSCAL_VALIDATION_RESULT_INVALID') {
      throw createVerificationToolError('GO_OSCAL_VALIDATION_RESULT_INVALID', artifactKey);
    }
    throw createVerificationToolError('GO_OSCAL_VALIDATION_RESULT_UNAVAILABLE', artifactKey);
  }
}

// Inverse Erwartung (ADR-7): Ein gesperrtes Artefakt muss am Schema scheitern.
// Besteht es, ist es `unblock-candidate`, und der Lauf schlägt fehl — die
// Sperre wird bewusst aufgehoben, nicht still überholt.
function resolveArtifactExpectationOutcome(expectedSchemaStatus, verificationPassed) {
  if (!verificationPassed) {
    return expectedSchemaStatus === 'failed'
      ? 'unblock-candidate'
      : 'unexpected-schema-failure';
  }
  return expectedSchemaStatus === 'failed'
    ? 'expected-blocked-schema-failure'
    : 'expected-schema-success';
}

/**
 * Ein Begleitartefakt wird nie ausgeliefert, und sein Lifecycle stammt aus der
 * Ajv-Prüfung des Fetch (ADR-13). Urteilt go-oscal anders, gibt es keinen
 * Registereintrag zum Nachführen; die Abweichung wird deshalb ausgewiesen,
 * blockiert aber nicht. Für Produktartefakte bleibt sie blockierend.
 */
export function evaluateArtifactExpectation(artifact, schemaStatus) {
  if (schemaStatus !== 'passed' && schemaStatus !== 'failed' && schemaStatus !== 'not-checked') {
    throw new Error('Schema status is invalid');
  }
  if (schemaStatus === 'not-checked' && !artifact.companion) {
    throw new Error('Only a companion artifact may remain unchecked');
  }

  const expectedSchemaStatus = artifact.lifecycle === 'blocked-by-upstream' ? 'failed' : 'passed';
  const matches = schemaStatus === expectedSchemaStatus;
  let outcome = resolveArtifactExpectationOutcome(expectedSchemaStatus, matches);
  if (artifact.companion && !matches) {
    outcome = schemaStatus === 'not-checked' ? 'companion-not-checked' : 'companion-validator-disagreement';
  }
  const verificationPassed = matches || Boolean(artifact.companion);

  return Object.freeze({
    artifactKey: artifact.artifactKey,
    lifecycle: artifact.lifecycle,
    rootType: artifact.rootType,
    oscalVersion: artifact.oscalVersion,
    expectedSchemaStatus,
    schemaStatus,
    outcome,
    verificationPassed,
  });
}

/* ------------------------------------------------------------------ */
/*  Stufe 5 — Referenzgraph (GSPP-251)                                 */
/* ------------------------------------------------------------------ */

/**
 * Bewusst akzeptierte Referenzbefunde.
 *
 * Ein Eintrag ist `{ signature, snapshotCommitSha, reason }` und greift nur für
 * genau diese Diagnosesignatur **und** genau diesen Snapshot. Ändert sich der
 * Snapshot oder der strukturelle Pfad, läuft er aus und wird gemeldet — er
 * wandert nie auf ein Nachfolgeartefakt. Politik und Verfahren stehen in
 * `docs/INTEGRITY.md`.
 */
export const REFERENCE_GRAPH_ALLOWLIST = Object.freeze([]);

/** Lädt die TS-Domänenschicht erst, wenn der Graphlauf sie wirklich braucht. */
async function loadDefaultOscalDomain() {
  const { loadOscalDomain } = await import('./oscal-domain-bridge.mjs');
  return loadOscalDomain();
}

/**
 * Baut die Graphquellen aus den verifizierten Bytes.
 *
 * Stufe 5 läuft nur über Artefakte, die Stufe 3 bestanden haben — ein gesperrtes
 * Artefakt, das erwartungsgemäß am Schema scheitert, liefert keine belastbaren
 * Referenzaussagen. Ein Adapterfehler wird als eigener, redigierter Befund
 * geführt: Seine Meldung könnte Dokumentwerte tragen und erscheint deshalb nie.
 */
export function buildReferenceGraphDocuments({ domain, selection, artifactResults, sources }) {
  const schemaPassed = new Set(
    artifactResults
      .filter((result) => result.schemaStatus === 'passed')
      .map((result) => result.artifactKey),
  );
  const documents = [];
  const parseFailures = [];

  for (const artifact of selection.oscalArtifacts) {
    const source = sources.get(artifact.artifactKey);
    if (!source || !schemaPassed.has(artifact.artifactKey)) continue;

    let parsed;
    try {
      parsed = domain.parseOscalDocument(source, {
        trustClass: 'class-1-verified-public',
        upstreamPath: artifact.upstreamPath,
        // Beide Werte stammen aus demselben Registereintrag; der Dispatch
        // prüft sie gegeneinander und lehnt einen Widerspruch ab.
        ...(artifact.catalogKey ? { catalogKey: artifact.catalogKey } : {}),
      });
    } catch {
      parsed = null;
    }
    if (!parsed?.ok) {
      parseFailures.push(
        Object.freeze({ artifactKey: artifact.artifactKey, lifecycle: artifact.lifecycle }),
      );
      continue;
    }

    documents.push(Object.freeze({
      artifactKey: artifact.artifactKey,
      lifecycle: artifact.lifecycle,
      rootType: artifact.rootType,
      oscalVersion: artifact.oscalVersion ?? source[artifact.rootType]?.metadata?.['oscal-version'] ?? null,
      source,
      view: parsed.view,
      ...(artifact.catalogKey ? { catalogKey: artifact.catalogKey } : {}),
    }));
  }

  return Object.freeze({
    documents: Object.freeze(documents),
    parseFailures: Object.freeze(parseFailures),
  });
}

/**
 * Führt Stufe 5 aus.
 *
 * Der Graph erhält **keine** Dokumentbindungen: Welcher relative Dateiname oder
 * welche externe URL welches Artefakt meint, ist eine Behauptung, die niemand
 * belegen kann — solche Ziele bleiben nicht bewertbar (GSPP-286).
 */
export async function runReferenceGraphStage({
  manifest,
  selection,
  artifactResults,
  sources,
  loadDomain = loadDefaultOscalDomain,
  allowlist = REFERENCE_GRAPH_ALLOWLIST,
}) {
  const domain = await loadDomain();
  const { documents, parseFailures } = buildReferenceGraphDocuments({
    domain,
    selection,
    artifactResults,
    sources,
  });

  const graph = domain.buildReferenceGraph({ documents });
  const evaluation = domain.evaluateReferenceGraph({
    graph,
    snapshotCommitSha: manifest.snapshotCommitSha,
    allowlist,
  });
  const blockingParseFailures = parseFailures.filter(
    (failure) => failure.lifecycle === 'supported',
  );

  const summaryLines = [
    domain.formatReferenceGraphSummary(graph, evaluation),
    ...(parseFailures.length === 0
      ? []
      : [
        `Nicht ableitbare Artefakte: ${parseFailures.length}`,
        ...parseFailures.map(
          (failure) => `  ${failure.artifactKey}: lifecycle=${failure.lifecycle}`,
        ),
      ]),
  ];

  return Object.freeze({
    summary: summaryLines.join('\n'),
    report: domain.toReferenceGraphReport(graph, evaluation),
    parseFailures,
    referenceGraphPassed: evaluation.evaluationPassed && blockingParseFailures.length === 0,
  });
}

export function formatVerifyUpstreamOscalSummary({ snapshotCommitSha, selection, artifactResults }) {
  const versionLines = Object.entries(selection.versionCoverage)
    .map(([version, count]) => `  ${version}: ${count}`)
    .join('\n');
  const artifactLines = [...artifactResults]
    .sort((left, right) => left.artifactKey.localeCompare(right.artifactKey))
    .map(
      (artifact) =>
        `  ${artifact.artifactKey}: lifecycle=${artifact.lifecycle}; expected=${artifact.expectedSchemaStatus}; schema=${artifact.schemaStatus}; result=${artifact.outcome}`,
    )
    .join('\n');

  return [
    'go-oscal@0.7.2 — Upstream-OSCAL-Schemaprüfung',
    `Snapshot: ${snapshotCommitSha}`,
    `OSCAL: ${artifactResults.length} geprüft`,
    `vocabulary: ${selection.vocabularyArtifacts.length} übersprungen (kein OSCAL-Root-Modell)`,
    'Versionen der Produktartefakte:',
    versionLines,
    'Artefakte:',
    artifactLines,
  ].join('\n');
}

export function resolveSbomOutputPath(
  configuredPath,
  target,
  runnerTempDirectory = process.env.RUNNER_TEMP,
) {
  if (configuredPath === undefined || configuredPath === '') return null;
  const outputPath = path.resolve(configuredPath);
  if (path.basename(outputPath) !== target.sbomName) {
    throw new Error('GO_OSCAL_SBOM_OUTPUT muss den plattformgleichen SBOM-Dateinamen verwenden');
  }
  if (typeof runnerTempDirectory !== 'string' || runnerTempDirectory.length === 0) {
    throw new Error('GO_OSCAL_SBOM_OUTPUT benötigt einen CI-Temporärbereich');
  }
  if (path.dirname(outputPath) !== path.resolve(runnerTempDirectory)) {
    throw new Error('GO_OSCAL_SBOM_OUTPUT muss innerhalb des CI-Temporärbereichs liegen');
  }
  return outputPath;
}

/** Führt den vollständigen, nur gegen feste Quellen erlaubten Korpuslauf aus. */
export async function runVerifyUpstreamOscal({
  repoRoot = process.cwd(),
  registry,
  fetchImpl = fetch,
  executeTool = defaultExecuteTool,
  platform = process.platform,
  arch = process.arch,
  releaseConfig = GO_OSCAL_RELEASE,
  cacheDirectory = process.env.GO_OSCAL_CACHE_DIR,
  reportCacheStatus = () => {},
  sbomOutputPath = process.env.GO_OSCAL_SBOM_OUTPUT,
  runnerTempDirectory = process.env.RUNNER_TEMP,
  retryDelaysMs = TRANSIENT_RETRY_DELAYS_MS,
  loadDomain = loadDefaultOscalDomain,
} = {}) {
  const manifestPath = path.join(repoRoot, 'upstream-manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    throw new Error('Upstream-Manifest kann nicht gelesen werden');
  }

  const selection = selectManifestOscalArtifacts(manifest, registry);
  const target = resolveGoOscalPlatform({ platform, arch }, releaseConfig);
  const { binaryBytes, sbomBytes } = await loadVerifiedRelease({
    target, releaseConfig, fetchImpl, retryDelaysMs, cacheDirectory, reportCacheStatus,
  });

  const outputPath = resolveSbomOutputPath(sbomOutputPath, target, runnerTempDirectory);
  if (outputPath) await writeFile(outputPath, sbomBytes, { mode: 0o600 });

  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'gspp-go-oscal-'));
  try {
    const binaryPath = path.join(tempDirectory, 'go-oscal');
    await writeFile(binaryPath, binaryBytes, { mode: 0o700 });
    await chmod(binaryPath, 0o700);

    const artifactResults = [];
    // Die verifizierten Dokumente für Stufe 5. Sie stammen aus denselben
    // gepinnten Bytes wie die Schemaprüfung; es wird nichts erneut geladen.
    const sources = new Map();
    for (const [index, artifact] of selection.oscalArtifacts.entries()) {
      const inputPath = path.join(tempDirectory, `document-${index}.json`);
      const resultPath = path.join(tempDirectory, `result-${index}.json`);
      const verifiedBytes = await fetchVerifiedBsiArtifact(
        manifest,
        artifact,
        fetchImpl,
        retryDelaysMs,
      );
      try {
        sources.set(artifact.artifactKey, JSON.parse(verifiedBytes.toString('utf8')));
      } catch {
        // Ein syntaktisch defektes Dokument ist ein Befund der Stufe 1 und wird
        // von go-oscal ausgewiesen; Stufe 5 lässt es schlicht aus.
      }
      let goOscalInput;
      try {
        goOscalInput = prepareGoOscalInput(verifiedBytes, artifact.artifactKey);
      } catch (error) {
        if (!artifact.companion) throw error;
        artifactResults.push(evaluateArtifactExpectation(artifact, 'not-checked'));
        continue;
      }
      await writeFile(inputPath, goOscalInput);
      await executeTool({ binaryPath, inputPath, resultPath, artifactKey: artifact.artifactKey });
      artifactResults.push(
        evaluateArtifactExpectation(
          artifact,
          await readValidationResult(resultPath, artifact.artifactKey),
        ),
      );
    }

    const referenceGraph = await runReferenceGraphStage({
      manifest,
      selection,
      artifactResults,
      sources,
      loadDomain,
    });

    const summary = [
      formatVerifyUpstreamOscalSummary({
        snapshotCommitSha: manifest.snapshotCommitSha,
        selection,
        artifactResults,
      }),
      referenceGraph.summary,
    ].join('\n\n');
    return Object.freeze({
      summary,
      selection,
      artifactResults: Object.freeze(artifactResults),
      referenceGraph,
      verificationPassed:
        artifactResults.every((artifact) => artifact.verificationPassed) &&
        referenceGraph.referenceGraphPassed,
    });
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  try {
    const result = await runVerifyUpstreamOscal({
      reportCacheStatus: (status) => console.log(`release-cache=${status}`),
    });
    console.log(result.summary);
    if (!result.verificationPassed) process.exitCode = 1;
  } catch (error) {
    console.error(formatVerificationFailure(error));
    process.exitCode = 1;
  }
}
