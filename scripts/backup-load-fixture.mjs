import { PART_STORES, PART_FRAME_NODES, countRowNodes } from '@/adapters/workspaceBackupParts';
import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_MAX_BYTES, WORKSPACE_BACKUP_MAX_PARTS as parts } from '@/domain/class2ImportLimits.mjs';
import { STORAGE_SCHEMA_VERSION as storageSchemaVersion } from '@/domain/workspaceModel';

const stamp = '2026-10-16T12:00:00.000Z';
const times = { createdAt: stamp, savedAt: stamp };
const id = index => '10000000-0000-4000-8000-' + String(index).padStart(12, '0');
const verbundId = id(1);
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const { maxNodes, maxBytes } = CLASS_2_IMPORT_LIMITS;

function envelope(index, source, documentState) {
  return { localId: id(index + 10), verbundId, storageSchemaVersion, rootType: 'catalog',
    oscalVersion: source.catalog.metadata['oscal-version'], trustClass: 'class-2-local-user', documentState, ...times, source };
}

function frame(part) {
  const rows = Object.fromEntries(PART_STORES.map(store => [store, []]));
  if (part === 1) rows.verbuende.push({ verbundId, name: 'Lasttest', ...times });
  if (part === parts) rows.workspaceMeta.push({ id: 'workspace', databaseId: id(2), storageSchemaVersion, ...times });
  return { format: 'gspp-workspace-part', storageSchemaVersion, kind: 'workspace', backupId: id(3), part, parts, ...rows };
}

export function budget(rows) {
  let source = 0;
  let other = PART_FRAME_NODES;
  for (const store of PART_STORES) {
    for (const row of rows[store]) {
      const count = countRowNodes(store, row);
      source += count.source;
      other += count.other;
    }
  }
  return { source, other };
}

// In der Dateireihenfolge folgt der Prüfverlauf genau einmal auf die Entwürfe.
function addTrail(rows) {
  const stand = { rootType: 'catalog', uuid: id(4), lastModified: stamp, version: '1', oscalVersion: '1.1.3',
    contentHash: { version: 1, algorithm: 'sha-256', value: '0'.repeat(64) } };
  const entries = [];
  rows.reviewTrail.push({ localId: id(10), sequence: 1, kind: 'checkpoint', createdAt: stamp, documentState: 'draft',
    stand, diff: { version: 1, baseSequence: null, entries, truncated: false } });
  const remaining = maxNodes - budget(rows).other;
  const origins = remaining % 5 + 5;
  rows.drafts[0].adoptionOrigins = Object.fromEntries(Array.from({ length: origins - 1 }, (_, i) => [id(i + 100), null]));
  for (let i = 0; i < (remaining - origins) / 5; i++) entries.push({ path: '/' + i, kind: 'added', valueKind: 'null', marker: false });
}

// Zweiter Lastfall am Übergang von Leitungsentscheidungen zu Dokumenten.
function addDecision(rows) {
  const scopeId = id(5);
  rows.methodikScopes.push({ scopeId, name: 'Test', items: [], evidence: [], ...times });
  const subject = { kind: 'process-order', scopeId };
  const processes = [];
  rows.methodikDecisions.push({
    decisionId: id(6), scopeId, sequence: 1, subject, decision: 'withdrawn', withdraws: id(7),
    role: { itemId: id(8), title: 'Leitung' }, party: 'Leitung', reason: 'Korrektur', decidedAt: stamp, recordedAt: stamp,
    projection: { subject, processes },
  });
  const remaining = maxNodes - budget(rows).other;
  const origins = remaining % 8 + 8;
  rows.drafts[0].adoptionOrigins = Object.fromEntries(Array.from({ length: origins - 1 }, (_, i) => [id(i + 100), null]));
  for (let i = 0; i < (remaining - origins) / 8; i++) {
    processes.push({ processUuid: id(i + 1000), priority: null,
      descriptions: [{ sspUuid: id(9), approvalUuid: null, contentHash: null }] });
  }
}

export function densePart(part, double) {
  const rows = frame(part);
  if (part === 1) {
    for (let i = 0; i < 4 * parts; i++) {
      rows.documents.push(envelope(i, { catalog: { uuid: id(4), metadata: { 'oscal-version': '1.1.3' } } }, 'draft'));
    }
  }
  for (let i = 0; i < 4; i++) rows.drafts.push({ localId: id(10 + (part - 1) * 4 + i), savedAt: stamp, source: [''] });
  const doubled = double && (part === parts || part === 1);
  if (double && part === parts) addTrail(rows);
  if (double && part === 1) addDecision(rows);
  const remaining = maxNodes - budget(rows).source;
  for (let i = 0; i < remaining; i++) rows.drafts[i % 4].source.push(0);
  const padding = WORKSPACE_BACKUP_MAX_BYTES - bytes(rows);
  for (const [index, draft] of rows.drafts.entries()) {
    draft.source[0] = 'x'.repeat(Math.floor((padding + index) / 4));
    if (bytes(draft.source) > maxBytes) throw new Error('source bytes');
  }
  const count = budget(rows);
  if (bytes(rows) !== WORKSPACE_BACKUP_MAX_BYTES || count.source !== maxNodes || (doubled && count.other !== maxNodes)) throw new Error('part budget');
  return rows;
}

export async function seed(db, scenario) {
  if (scenario === 'katalog') {
    const source = await (await fetch('/catalog.json')).json();
    const row = envelope(0, source, 'imported');
    const count = Math.min(Math.floor((WORKSPACE_BACKUP_MAX_BYTES - bytes(frame(1)) - bytes(frame(parts))) / (bytes(row) + 1)),
      Math.floor(maxNodes / countRowNodes('documents', row).source));
    await db.table('verbuende').add(frame(1).verbuende[0]);
    for (let i = 0; i < count * parts; i++) await db.table('documents').add(envelope(i, source, 'imported'));
    return;
  }
  for (let part = 1; part <= parts; part++) {
    const rows = densePart(part, scenario === 'doppelt');
    for (const store of PART_STORES) if (rows[store].length) await db.table(store).bulkPut(rows[store]);
  }
}
