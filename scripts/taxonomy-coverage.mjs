/**
 * Einträge aus practices.csv ohne Gruppe im Grundschutz++-Katalog, die keine
 * echte Coverage-Lücke darstellen. Die Duldung ist auf diese UUIDs begrenzt;
 * jede andere verwaiste CSV-Zeile lässt den Guard hart fehlschlagen.
 * - EXMP „Beispiel für Tests.": Beispielpraktik ohne Katalog-Gruppe.
 * - RBU, RUDK: Praktiken des Quellkatalogs Risikomanagement (GSPP-762).
 */
const TOLERATED_ORPHAN_PRACTICE_UUIDS = Object.freeze([
  '9d330062-5c39-4bb0-bef2-62ab66414aa5',
  'c4d99f38-60ae-4ee0-967a-1ef73d145f93',
  'e025ba33-1423-4d75-9559-306e0b8d313c',
]);

/**
 * Themengruppen des Grundschutz++-Katalogs, die BSI ohne Zeile in topics.csv
 * ausliefert (GSPP-762). Die Oberfläche liest Themen aus den Kataloggruppen;
 * die Duldung ist auf diese UUIDs begrenzt, jede andere nicht abgedeckte
 * Themengruppe lässt den Guard hart fehlschlagen.
 */
const TOLERATED_UNMATCHED_TOPIC_UUIDS = Object.freeze([
  '445aa56d-d617-5ee0-8d73-f2c40d3b5037',
  'abade362-2b5c-5189-a57b-33f28547fe21',
  '04206092-3f35-5e02-9cce-dbdb67d34c7a',
  'aad735d3-2b5e-5617-95e4-56634a56a33c',
  '837e1609-48f5-504d-866d-92db27b1d18a',
  'ead1a8df-7719-58c4-ab11-252554b98b40',
  'c4529299-9937-5723-830b-b1fed691db28',
  '4211a377-80ba-505b-826c-c74ccd5c6208',
  '823f4816-4b5f-5e90-8651-cbc9abc339ed',
  '3513cfea-e7b5-5100-b95b-42dceb2f3893',
  '63746a4e-6b94-5a84-9391-4853c411263b',
  '2e8d42f8-d99e-57ca-b71c-1e00dad2efc5',
  'fa6c00df-d3f4-5aab-b280-a8549108bdd4',
  '83ec21bd-b968-581a-905d-8267c947945e',
  '903ec56f-fa69-5493-b1fb-c874ef1d1b49',
  'f98c5a2d-3214-5a82-aed6-3f3aaddf64d2',
  '4883c2b8-50c2-5454-b1f3-4bee8ba4e940',
  'f8889047-eb08-58b3-9123-a3032c492bde',
  'd1eb1065-907b-553e-bd04-b658193bcfbc',
]);

function findAltIdentifier(node) {
  return node?.props?.find((prop) => prop?.name === 'alt-identifier')?.value;
}

function findDuplicates(values) {
  const counts = new Map();
  for (const value of values) {
    if (value) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([value, count]) => ({ value, count }));
}

/**
 * Verknüpft die Praktiken des übergebenen Einstiegskatalogs (Gruppen der
 * ersten Ebene; Themen sind die zweite) über ihren `alt-identifier` mit der
 * CSV-Spalte `UUID`. Der Spaltenname wird exakt verglichen, nicht normalisiert
 * wie in inferIdentifierColumns (vocabulary-utils.mjs): Ein umbenannter Header
 * ließe den Guard mit „Einträge ohne UUID" fail-closed scheitern.
 */
export function analyzePracticeVocabularyIntegrity(
  catalogDocument,
  practicesNamespace,
) {
  const catalogPractices = (catalogDocument?.catalog?.groups ?? []).map(
    (practice) => ({
      id: practice.id,
      uuid: findAltIdentifier(practice),
    }),
  );
  const csvEntries = practicesNamespace?.entries ?? [];
  const entriesWithoutUuid = csvEntries.filter((entry) => !entry.columns?.UUID);
  const csvUuids = csvEntries.map((entry) => entry.columns?.UUID).filter(Boolean);
  const catalogUuids = catalogPractices
    .map((practice) => practice.uuid)
    .filter(Boolean);
  const csvUuidSet = new Set(csvUuids);
  const catalogUuidSet = new Set(catalogUuids);
  const unmatchedCatalogPractices = catalogPractices.filter(
    (practice) => !practice.uuid || !csvUuidSet.has(practice.uuid),
  );
  const allOrphanCsvEntries = csvEntries.filter(
    (entry) => !entry.columns?.UUID || !catalogUuidSet.has(entry.columns.UUID),
  );
  const toleratedOrphanCsvEntries = allOrphanCsvEntries.filter(
    (entry) => TOLERATED_ORPHAN_PRACTICE_UUIDS.includes(entry.columns?.UUID),
  );
  const orphanCsvEntries = allOrphanCsvEntries.filter(
    (entry) => !TOLERATED_ORPHAN_PRACTICE_UUIDS.includes(entry.columns?.UUID),
  );
  const duplicateCatalogUuids = findDuplicates(catalogUuids);
  const duplicateUuids = findDuplicates(csvUuids);

  return {
    catalogPracticeCount: catalogPractices.length,
    distinctCatalogUuidCount: catalogUuidSet.size,
    csvEntryCount: csvEntries.length,
    matchedCatalogPracticeCount:
      catalogPractices.length - unmatchedCatalogPractices.length,
    unmatchedCatalogPracticeCount: unmatchedCatalogPractices.length,
    orphanCsvEntryCount: orphanCsvEntries.length,
    toleratedOrphanCsvEntryCount: toleratedOrphanCsvEntries.length,
    missingCatalogUuidCount: catalogPractices.filter((practice) => !practice.uuid).length,
    missingUuidCount: entriesWithoutUuid.length,
    duplicateCatalogUuidCount: duplicateCatalogUuids.length,
    duplicateUuidCount: duplicateUuids.length,
    unmatchedCatalogPractices,
    orphanCsvEntries: orphanCsvEntries.map((entry) => ({
      value: entry.value,
      uuid: entry.columns?.UUID,
    })),
    toleratedOrphanCsvEntries: toleratedOrphanCsvEntries.map((entry) => ({
      value: entry.value,
      uuid: entry.columns?.UUID,
    })),
    entriesWithoutUuid: entriesWithoutUuid.map((entry) => entry.value),
    duplicateCatalogUuids,
    duplicateUuids,
  };
}

export function assertPracticeVocabularyIntegrity(
  snapshotCommitSha,
  integrity,
) {
  if (!integrity) {
    throw new Error(
      `practices.csv fehlt für die Coverage-Prüfung des Snapshots ${snapshotCommitSha}.`,
    );
  }

  if (integrity.missingUuidCount !== 0) {
    throw new Error(
      `Practice-UUID-Integrität für Snapshot ${snapshotCommitSha} enthält ${integrity.missingUuidCount} Einträge ohne UUID.`,
    );
  }

  if (integrity.duplicateUuidCount !== 0) {
    throw new Error(
      `Practice-UUID-Integrität für Snapshot ${snapshotCommitSha} enthält ${integrity.duplicateUuidCount} doppelte CSV-UUIDs.`,
    );
  }

  const positiveCounts = [
    'catalogPracticeCount',
    'distinctCatalogUuidCount',
    'csvEntryCount',
    'matchedCatalogPracticeCount',
  ];
  for (const key of positiveCounts) {
    if (!Number.isInteger(integrity[key]) || integrity[key] <= 0) {
      throw new Error(
        `Practice-UUID-Integrität für Snapshot ${snapshotCommitSha} ist bei ${key} leer oder ungültig: ${integrity[key]}.`,
      );
    }
  }

  const zeroDriftCounts = [
    'unmatchedCatalogPracticeCount',
    'orphanCsvEntryCount',
    'missingCatalogUuidCount',
    'duplicateCatalogUuidCount',
  ];
  for (const key of zeroDriftCounts) {
    if (integrity[key] !== 0) {
      throw new Error(
        `Practice-UUID-Integrität für Snapshot ${snapshotCommitSha} verletzt ${key}: ${integrity[key]}.`,
      );
    }
  }

  if (integrity.matchedCatalogPracticeCount !== integrity.catalogPracticeCount) {
    throw new Error(
      `Practice-UUID-Integrität für Snapshot ${snapshotCommitSha} ist unvollständig: ${integrity.matchedCatalogPracticeCount}/${integrity.catalogPracticeCount}.`,
    );
  }
}

export function analyzeTopicVocabularyCoverage(
  catalogDocument,
  topicsNamespace,
) {
  const catalogTopics = (catalogDocument?.catalog?.groups ?? []).flatMap(
    (practice) => (practice.groups ?? []).map((topic) => ({
      id: topic.id,
      practiceId: practice.id,
      uuid: findAltIdentifier(topic),
    })),
  );
  const csvEntries = topicsNamespace?.entries ?? [];
  const csvUuids = csvEntries.map((entry) => entry.columns?.UUID).filter(Boolean);
  const csvUuidSet = new Set(csvUuids);
  const catalogUuidSet = new Set(
    catalogTopics.map((topic) => topic.uuid).filter(Boolean),
  );
  const allUnmatchedCatalogTopics = catalogTopics.filter(
    (topic) => !topic.uuid || !csvUuidSet.has(topic.uuid),
  );
  const toleratedUnmatchedCatalogTopics = allUnmatchedCatalogTopics.filter(
    (topic) => TOLERATED_UNMATCHED_TOPIC_UUIDS.includes(topic.uuid),
  );
  const unmatchedCatalogTopics = allUnmatchedCatalogTopics.filter(
    (topic) => !TOLERATED_UNMATCHED_TOPIC_UUIDS.includes(topic.uuid),
  );
  const orphanCsvEntries = csvEntries.filter(
    (entry) => !entry.columns?.UUID || !catalogUuidSet.has(entry.columns.UUID),
  );
  const duplicateCsvUuids = findDuplicates(csvUuids);

  return {
    catalogTopicCount: catalogTopics.length,
    distinctCatalogUuidCount: catalogUuidSet.size,
    csvEntryCount: csvEntries.length,
    matchedCatalogTopicCount:
      catalogTopics.length - allUnmatchedCatalogTopics.length,
    unmatchedCatalogTopicCount: unmatchedCatalogTopics.length,
    toleratedUnmatchedCatalogTopicCount: toleratedUnmatchedCatalogTopics.length,
    orphanCsvEntryCount: orphanCsvEntries.length,
    missingCatalogUuidCount: catalogTopics.filter((topic) => !topic.uuid).length,
    duplicateCsvUuidCount: duplicateCsvUuids.length,
    unmatchedCatalogTopics,
    toleratedUnmatchedCatalogTopics,
    orphanCsvEntries: orphanCsvEntries.map((entry) => ({
      value: entry.value,
      uuid: entry.columns?.UUID,
    })),
    duplicateCsvUuids,
  };
}

export function assertTopicVocabularyCoverage(snapshotCommitSha, coverage) {
  if (!coverage) {
    throw new Error(
      `topics.csv fehlt für die Coverage-Baseline des Snapshots ${snapshotCommitSha}.`,
    );
  }

  const positiveCounts = [
    'catalogTopicCount',
    'distinctCatalogUuidCount',
    'csvEntryCount',
    'matchedCatalogTopicCount',
  ];
  for (const key of positiveCounts) {
    if (!Number.isInteger(coverage[key]) || coverage[key] <= 0) {
      throw new Error(
        `Topic-Coverage für Snapshot ${snapshotCommitSha} ist bei ${key} leer oder ungültig: ${coverage[key]}.`,
      );
    }
  }

  const zeroDriftCounts = [
    'unmatchedCatalogTopicCount',
    'orphanCsvEntryCount',
    'missingCatalogUuidCount',
    'duplicateCsvUuidCount',
  ];
  for (const key of zeroDriftCounts) {
    if (coverage[key] !== 0) {
      throw new Error(
        `Topic-Coverage für Snapshot ${snapshotCommitSha} verletzt ${key}: ${coverage[key]}.`,
      );
    }
  }
  const toleratedCount = coverage.toleratedUnmatchedCatalogTopicCount ?? 0;
  if (coverage.matchedCatalogTopicCount + toleratedCount !== coverage.catalogTopicCount) {
    throw new Error(
      `Topic-Coverage für Snapshot ${snapshotCommitSha} ist unvollständig: ${coverage.matchedCatalogTopicCount}/${coverage.catalogTopicCount} (${toleratedCount} geduldet).`,
    );
  }
}
