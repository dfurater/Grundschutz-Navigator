// @vitest-environment node
// =============================================================================
// Verpflichtender Bauzeitlauf der Profile Resolution (GSPP-291, Commit B)
//
// Läuft in CI und Deploy fest nach `npm run fetch-catalog` und scheitert
// hart — niemals skippend — wenn der Korpus-Cache fehlt oder ein Hash
// abweicht. Kein Env-Variablen-Pfad, kein zweiter Fetch: Die Dokumente sind
// genau die Bytes, deren Größe und Git-Blob-SHA fetch-catalog soeben gegen
// den gepinnten Snapshot geprüft hat.
//
// Zweigeteilter Referenznachweis:
// 1. BSI-Seite (dieser Harniss): Vergleich gegen die ausgelieferten
//    resolved_catalogs nach Entfernung dokumentierter volatiler Felder.
// 2. NIST-Seite + synthetische Fixtures: eigene Suite (hergeleitete
//    Spezifikationstests, kein unabhängiges Orakel).
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildProfileResolutionPlan } from '../src/domain/profileResolutionImportGraph';
import type { ProfileResolutionEdge } from '../src/domain/profileResolutionImportGraph';
import { resolveProfile } from '../src/domain/profileResolutionEngine';
import { parseProfileDocument } from '../src/adapters/oscalProfileDocument';
import { projectCatalogLineage } from '../src/domain/catalogLineage.mjs';
import { listSupportedCatalogs, resolveSourceRegistry } from '../src/domain/sourceRegistry.mjs';
import { sha256Hex } from './contentHashes.mjs';
import { corpusArtifactKeys } from './upstream-corpus-cache.mjs';
import {
  canonicalJson,
  compareBsiCorpusDigests,
  firstDivergence,
  nodesAtDivergence,
  reconcileBsiKnownDifferences,
  stripVolatileFields,
} from './profileResolutionCorpusOracle';
import { CLASS_2_IMPORT_LIMITS } from '@/domain/oscalImportContract';
import {
  WORK_UNIT_LIMIT,
  type ProfileResolutionBudgetUsage,
} from '@/domain/profileResolutionBudget';

/**
 * Die Kennzahlen je Profil, gesammelt über die Auflösungstests. Der abschließende
 * Test gibt sie als Tabelle aus: `docs/OSCAL_VALIDATION.md` führt dieselben
 * Zahlen, und ohne eine Stelle, die sie reproduzierbar erzeugt, wäre die
 * Dokumentation eine Behauptung ohne Quelle.
 */
const corpusUsage = new Map<string, ProfileResolutionBudgetUsage>();

const CORPUS_DIRECTORY = resolve(process.cwd(), '.cache/upstream-corpus');
const TRACKED_MANIFEST_PATH = resolve(process.cwd(), 'upstream-manifest.json');

interface CorpusManifestFile {
  artifactKey: string;
  path: string;
  sha256: string;
  sizeBytes: number;
  gitBlobSha: string;
}

interface CorpusManifest {
  schemaVersion: number;
  snapshotCommitSha: string;
  files: CorpusManifestFile[];
}

const corpusAvailable = existsSync(join(CORPUS_DIRECTORY, 'corpus-manifest.json'));

function requireCorpus(): void {
  if (corpusAvailable) return;
  throw new Error(
    `Der Korpus-Cache fehlt unter ${CORPUS_DIRECTORY}. Der verpflichtende Bauzeitlauf ` +
      'überspringt nicht — führe zuerst `npm run fetch-catalog` aus.',
  );
}

let documentsByArtifactKey: Map<string, unknown>;
let artifactsByPath: Map<string, { document: unknown; manifestFile: { artifactKey: string; path: string; gitBlobSha: string; contentSha256: string } }>;
let corpusSnapshotSha: string;
let sha256ByArtifactKey: Map<string, string>;

/**
 * Die ausgelieferten Kataloge mit BSI-Profil im Register des getrackten
 * Snapshots; ihre Lineages bestimmen den Korpus.
 */
const TRACKED_SNAPSHOT_SHA = (
  JSON.parse(readFileSync(TRACKED_MANIFEST_PATH, 'utf8')) as { snapshotCommitSha: string }
).snapshotCommitSha;
const PROFILED_CATALOGS = listSupportedCatalogs(resolveSourceRegistry(TRACKED_SNAPSHOT_SHA))
  .filter((entry) => entry.profileUpstreamPath !== undefined);

function projectLineage(entry: (typeof PROFILED_CATALOGS)[number]) {
  const profileArtifact = artifactsByPath.get(entry.profileUpstreamPath!);
  if (!profileArtifact) throw new Error(`Profil fehlt im Korpus: ${entry.profileUpstreamPath}`);
  return projectCatalogLineage({ catalogKey: entry.catalogKey, profileArtifact, artifactsByPath });
}

beforeAll(() => {
  requireCorpus();
  const manifest = JSON.parse(
    readFileSync(join(CORPUS_DIRECTORY, 'corpus-manifest.json'), 'utf8'),
  ) as CorpusManifest;

  // Der Cache bindet an denselben Snapshot wie das getrackte Manifest.
  if (manifest.snapshotCommitSha !== TRACKED_SNAPSHOT_SHA) {
    throw new Error(
      `Korpus-Cache (${manifest.snapshotCommitSha.slice(0, 12)}) und getracktes Manifest ` +
        `(${TRACKED_SNAPSHOT_SHA.slice(0, 12)}) tragen unterschiedliche Snapshots — ` +
        'führe `npm run fetch-catalog` aus.',
    );
  }

  documentsByArtifactKey = new Map();
  artifactsByPath = new Map();
  sha256ByArtifactKey = new Map();
  for (const file of manifest.files) {
    const bytes = readFileSync(join(CORPUS_DIRECTORY, `${file.artifactKey}.json`));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(sha256, `Hashabweichung bei ${file.artifactKey}`).toBe(file.sha256);
    const document = JSON.parse(bytes.toString('utf8'));
    documentsByArtifactKey.set(file.artifactKey, document);
    sha256ByArtifactKey.set(file.artifactKey, file.sha256);
    artifactsByPath.set(file.path, {
      document,
      manifestFile: { artifactKey: file.artifactKey, path: file.path, gitBlobSha: file.gitBlobSha, contentSha256: file.sha256 },
    });
  }
  corpusSnapshotSha = manifest.snapshotCommitSha;
});

describe('Korpus-Cache', () => {
  it('trägt genau die Dokumente der abgeleiteten Lineages am getrackten Snapshot', () => {
    requireCorpus();
    expect([...documentsByArtifactKey.keys()].sort()).toEqual(
      corpusArtifactKeys(PROFILED_CATALOGS.map(projectLineage)),
    );
    expect(corpusSnapshotSha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('verpflichtende Auflösung aller ausgelieferten BSI-Profile', () => {
  for (const entry of PROFILED_CATALOGS) {
    it(`löst das Profil von ${entry.artifactKey} deterministisch auf und vergleicht gegen den BSI-Katalog`, async () => {
      requireCorpus();

      // Kanten über die aus dem Profil abgeleitete Lineage (ADR-13).
      const projection = projectLineage(entry);
      const lineage = { catalogKey: entry.catalogKey, profileArtifactKey: projection.profile.artifactKey };
      const resolvedImports = projection.imports.filter(
        (entry) => entry.state === 'complete' && entry.source !== null,
      );
      expect(resolvedImports.length).toBeGreaterThan(0);

      const edgesByArtifactKey = new Map<string, readonly ProfileResolutionEdge[]>([
        [
          lineage.profileArtifactKey,
          resolvedImports.map((entry) => ({
            href: entry.importHref ?? '',
            artifactKey: entry.source!.artifactKey,
          })),
        ],
      ]);

      let resolutionOrder: readonly string[] = [];
      const buildOutcome = () => {
        const plan = buildProfileResolutionPlan({
          topProfileArtifactKey: lineage.profileArtifactKey,
          documents: documentsByArtifactKey,
          edgesByArtifactKey,
        });
        if (!plan.ok) throw new Error(`Plan scheiterte: ${plan.diagnostic.code}`);
        resolutionOrder = plan.order;

        const profileViews = new Map(
          plan.order
            .filter((key) => (documentsByArtifactKey.get(key) as { profile?: unknown })?.profile !== undefined)
            .map((key) => [
              key,
              parseProfileDocument(documentsByArtifactKey.get(key), {
                trustClass: 'class-1-verified-public',
              }),
            ]),
        );
        return resolveProfile({ plan, edgesByArtifactKey, profileViews });
      };

      const firstRun = await buildOutcome();
      const secondRun = await buildOutcome();

      expect(firstRun.ok, firstRun.ok ? '' : `Auflösung scheiterte: ${JSON.stringify(!firstRun.ok ? firstRun.diagnostic : null)}`).toBe(true);
      expect(secondRun.ok).toBe(true);
      if (!firstRun.ok || !secondRun.ok) return;

      // Determinismus: byte-identisches Doppel-Ergebnis.
      const firstSerialized = JSON.stringify(firstRun.output.tree);
      expect(firstSerialized).toBe(JSON.stringify(secondRun.output.tree));
      expect(firstRun.output.trustClass).toBe('class-2-local-user');
      // Die Vertrauensklasse des STEUERNDEN Profils ist die der Eingabe und
      // bleibt von der Ergebnisklasse getrennt (GSPP-345).
      expect(firstRun.output.controllingTrustClass).toBe('class-1-verified-public');

      // KOPFRAUM-NACHWEIS (GSPP-345): Die vier laufenden Zähler dieses
      // Profils. Sie begründen den Grenzwert NICHT, sondern belegen, dass
      // die legitime Nutzung unter beiden Grenzen bleibt.
      // Determinismus schließt ein, dass beide Läufe dieselbe Arbeit kosten.
      const usage = firstRun.output.budgetUsage;
      expect(usage).toEqual(secondRun.output.budgetUsage);
      expect(usage.workUnits).toBeLessThanOrEqual(WORK_UNIT_LIMIT);
      expect(usage.nodes).toBeLessThanOrEqual(CLASS_2_IMPORT_LIMITS.maxNodes);
      expect(usage.maxDepth).toBeLessThanOrEqual(CLASS_2_IMPORT_LIMITS.maxDepth);
      expect(usage.decodedBase64Bytes).toBeLessThanOrEqual(
        CLASS_2_IMPORT_LIMITS.maxDecodedBase64Bytes,
      );
      corpusUsage.set(lineage.profileArtifactKey, usage);

      // Ergebnisvertrag: Root-Key catalog, neueste Version des Importgraphen
      // (NIST req-meta-oscal-version); sie deckt sich mit der BSI-Publikation.
      const tree = firstRun.output.tree as Record<string, unknown>;
      expect(Object.keys(tree)).toEqual(['catalog']);
      const published = documentsByArtifactKey.get(entry.artifactKey) as {
        catalog: { metadata: { 'oscal-version': string } };
      };
      expect(firstRun.output.oscalVersion).toBe(published.catalog.metadata['oscal-version']);

      // Provenienzträger (getrennt vom Orakelvergleich geprüft).
      const body = tree['catalog'] as Record<string, unknown>;
      const metadata = body['metadata'] as Record<string, unknown>;
      const props = metadata['props'] as Array<Record<string, unknown>>;
      expect(props).toContainEqual(
        expect.objectContaining({ name: 'resolution-tool' }),
      );
      const links = metadata['links'] as Array<Record<string, unknown>>;
      const topProfile = documentsByArtifactKey.get(lineage.profileArtifactKey) as {
        profile: { uuid: string };
      };
      expect(links).toContainEqual({
        rel: 'source-profile',
        href: `urn:uuid:${topProfile.profile.uuid}`,
      });
      const serialized = firstSerialized;
      expect(serialized).not.toContain('source-profile-uuid');

      // BSI-Orakelseite: semantische Gleichheit nach Volatil-Strip und
      // Anwendung der laut registrierten bekannten Differenzen.
      const strippedActual = stripVolatileFields(tree);
      const expectedCatalog = documentsByArtifactKey.get(entry.artifactKey);
      expect(expectedCatalog, `BSI-Katalog für ${lineage.catalogKey} fehlt im Korpus`).toBeDefined();

      // Korpus-Politik (siehe Oracle-Kopf): ausschließlich die namentlich
      // registrierten, erwartungsunabhängigen Differenzen werden angewandt.
      const { cleaned, applied, missing } = reconcileBsiKnownDifferences(
        corpusSnapshotSha,
        lineage.catalogKey,
        strippedActual,
      );
      expect(missing, `Registrierte BSI-Differenz fehlt für ${lineage.catalogKey}`).toEqual([]);
      if (applied.length > 0) {
        console.error(`Korpus ${lineage.catalogKey}: ${applied.length} fest registrierte BSI-Differenzen angewandt — ${applied.join(', ')}`);
      }

      const actualCanonical = canonicalJson(cleaned);
      const strippedExpected = stripVolatileFields(expectedCatalog);
      const expectedCanonical = canonicalJson(strippedExpected);
      // Eingabebindung: alle Dokumente der Auflösung und der veröffentlichte Katalog.
      const inputSha256 = Object.fromEntries(
        [...new Set([...resolutionOrder, entry.artifactKey])]
          .sort()
          .map((key) => [key, sha256ByArtifactKey.get(key) ?? 'fehlt']),
      );
      const comparison = compareBsiCorpusDigests(
        lineage.catalogKey,
        sha256Hex(actualCanonical),
        sha256Hex(expectedCanonical),
        inputSha256,
      );
      if (comparison === 'registered') {
        console.error(`Korpus ${lineage.catalogKey}: registriertes SHA-256-Paar bei Snapshot ${corpusSnapshotSha} bestätigt`);
      }
      if (comparison === 'different') {
        console.error(
          `Korpus ${lineage.catalogKey}: Vergleichshashes ${sha256Hex(actualCanonical)} / ${sha256Hex(expectedCanonical)}, ` +
            `Eingaben ${JSON.stringify(inputSha256)}`,
        );
        if (actualCanonical === expectedCanonical) {
          throw new Error(`Registrierte BSI-Differenz fehlt für ${lineage.catalogKey} bei ${corpusSnapshotSha}`);
        }
        const divergence = firstDivergence(cleaned, strippedExpected);
        const nodes = divergence !== null ? nodesAtDivergence(cleaned, strippedExpected, divergence) : null;
        // Vorschlagszeilen für unregistrierte Link-Differenzen ausgeben,
        // damit die Registrierung exakt nachgeführt werden kann.
        if (divergence?.endsWith('/links')) {
          const parentPath = divergence.slice(0, -'/links'.length);
          const parentNode = nodesAtDivergence(cleaned, strippedExpected, parentPath).actual;
          const links = (parentNode as Record<string, unknown> | undefined)?.['links'];
          if (Array.isArray(links)) {
            const controlId = (parentNode as Record<string, unknown>)['id'];
            for (const link of links as Array<Record<string, unknown>>) {
              console.error(
                `VORSCHLAG: { corpusKey: '${lineage.catalogKey}', controlId: '${controlId}', href: '${link['href']}', reason: 'BSI entfernt internen Fragment-Link; NIST-Orakel bewahrt ihn (Werkzeugwiderspruch).' },`,
              );
            }
          }
        }
        throw new Error(
          `Resolver-Ergebnis weicht für ${lineage.catalogKey} ab (erste Divergenz: ${divergence ?? 'unbekannt'})\n` +
            `ACTUAL  : ${JSON.stringify(nodes?.actual)?.slice(0, 400)}\n` +
            `EXPECTED: ${JSON.stringify(nodes?.expected)?.slice(0, 400)}`,
        );
      }
    });
  }
});

describe('Kopfraum der ausgelieferten BSI-Profile', () => {
  it('gibt die vier Budgetkennzahlen als Protokolltabelle aus', () => {
    requireCorpus();
    expect(corpusUsage.size).toBe(PROFILED_CATALOGS.length);

    const rows = [...corpusUsage.entries()].map(([key, usage]) =>
      `| \`${key}\` | ${usage.workUnits.toLocaleString('de-DE')} `
      + `| ${usage.nodes.toLocaleString('de-DE')} | ${usage.maxDepth} `
      + `| ${usage.decodedBase64Bytes.toLocaleString('de-DE')} |`,
    );
    process.stdout.write(
      '\n| Profil | Arbeitseinheiten | erzeugte Knoten | maximale Tiefe | dekodierte base64-Bytes |\n'
      + '| --- | --- | --- | --- | --- |\n'
      + `${rows.join('\n')}\n\n`,
    );
  });
});
