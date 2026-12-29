import 'fake-indexeddb/auto';
import type Dexie from 'dexie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InProcessBackupWorker } from '@/test/inProcessBackupWorker';
import { catalogSource, openWorkspace, rowId, value } from '@/test/workspacePartsFixture';
import { measureWorkspaceBackup } from '@/adapters/workspaceBackupPartExport';
import type { WorkspaceStore } from '@/adapters/workspaceStore';
import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_MAX_BYTES } from '@/domain/class2ImportLimits.mjs';
import { countObjectGraphNodesCapped } from '@/domain/oscalObjectGraph';
import { documentSnapshot } from '@/domain/reviewTrail';
import type { AdoptionOrigins, LocalId, ScopeId, VerbundId } from '@/domain/workspaceModel';

const STAMP = '2026-10-16T12:00:00.000Z';
const LIMIT = { ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_LIMIT_EXCEEDED' } };
const size = (text: string) => new TextEncoder().encode(text).byteLength;
const nodes = (entry: unknown) => countObjectGraphNodesCapped(entry, 2 * CLASS_2_IMPORT_LIMITS.maxNodes);
const verbundId = rowId(1, 1) as VerbundId;
let store: WorkspaceStore;
let db: Dexie;
beforeEach(async () => {
  vi.stubGlobal('Worker', InProcessBackupWorker);
  ({ store, db } = await openWorkspace());
  await db.table('verbuende').add({ verbundId, name: 'Verbund', createdAt: STAMP, savedAt: STAMP });
});
afterEach(() => { vi.unstubAllGlobals(); InProcessBackupWorker.instances.length = 0; });

async function addDocument(index: number, source: unknown): Promise<LocalId> {
  const localId = rowId(2, index);
  await db.table('documents').add({ localId, verbundId, storageSchemaVersion: 13, rootType: 'catalog', oscalVersion: '1.1.3', trustClass: 'class-2-local-user', documentState: 'imported', createdAt: STAMP, savedAt: STAMP, source });
  return localId as LocalId;
}
/** Katalog, dessen Adresszeilen die Quelle auf genau `count` Knoten bringen. */
function catalogWithNodes(count: number): Record<string, unknown> {
  const source = catalogSource('Knotengrenze');
  const lines: string[] = [];
  (source.catalog as { metadata: Record<string, unknown> }).metadata.locations = [{ uuid: rowId(5, 1), address: { 'addr-lines': lines } }];
  lines.push(...Array.from({ length: 10 }, () => 'a'));
  for (let missing = count - nodes(source); missing > 0; missing--) lines.push('a');
  return source;
}
async function roundTrip() {
  const size = await db.transaction('r', db.tables, async () => measureWorkspaceBackup(db));
  const { file, multipart } = value(await store.exportBackupFile());
  expect(multipart).toBe(true);
  expect(size.bytes).toBe(file.size);
  const before = await rows();
  const preview = value(await store.previewRestoreFile(file));
  if (preview.kind !== 'workspace') throw new Error('Falsche Art');
  value(await store.restoreBackup(preview));
  expect(await rows()).toEqual(before);
  return { size, lines: (await file.text()).split('\n') };
}
/** Fachlicher Inhalt; die Wiederherstellung schreibt nur eigene Zeitstempel. */
async function rows() {
  const sources = async (name: string) => (await db.table(name).toArray()).map(row => ({ source: row.source, origins: row.adoptionOrigins }));
  const unstamped = async (name: string) => (await db.table(name).toArray()).map(row => ({ ...row, savedAt: undefined, backupSavedAt: undefined }));
  return { scopes: await unstamped('methodikScopes'), verbuende: await unstamped('verbuende'), trail: await db.table('reviewTrail').toArray(), documents: await sources('documents'), drafts: await sources('drafts'), baselines: await sources('reviewBaseline'), decisions: await db.table('methodikDecisions').toArray() };
}

it('sichert und erhält eine Quelle mit genau einer Million Knoten als Dokument, Entwurf und Vergleichsbasis', async () => {
  const source = catalogWithNodes(CLASS_2_IMPORT_LIMITS.maxNodes);
  expect(nodes(source)).toBe(CLASS_2_IMPORT_LIMITS.maxNodes);
  const localId = await addDocument(1, source);
  const stand = await documentSnapshot(source, 'catalog');
  const adoptionOrigins = Object.fromEntries(Array.from({ length: 1024 }, (_, index) => [rowId(4, index), null]));
  await db.table('drafts').add({ localId, savedAt: STAMP, source, adoptionOrigins });
  await db.table('reviewTrail').add({ localId, sequence: 1, kind: 'checkpoint', createdAt: STAMP, documentState: 'imported', stand, diff: { version: 1, baseSequence: null, entries: [], truncated: false } });
  await db.table('reviewBaseline').add({ localId, sequence: 1, stand, source });
  const { size: measured } = await roundTrip();
  expect(measured).toMatchObject({ parts: 3, sourceNodes: 3 * CLASS_2_IMPORT_LIMITS.maxNodes });
}, 120_000);

it('misst Quellen von 10 MiB mit Umlauten in UTF-8-Bytes und erhält sie', async () => {
  const source = catalogSource('');
  const metadata = (source.catalog as { metadata: { title: string } }).metadata;
  metadata.title = 'ä'.repeat(Math.floor((CLASS_2_IMPORT_LIMITS.maxBytes - size(JSON.stringify(source))) / 2));
  expect(size(JSON.stringify(source))).toBeGreaterThan(CLASS_2_IMPORT_LIMITS.maxBytes - 2);
  for (let index = 0; index < 4; index++) await addDocument(index, source);
  const { lines } = await roundTrip();
  // Nach Zeichen gezählt fänden alle vier Quellen in einer Datei Platz.
  expect(lines).toHaveLength(2);
  lines.forEach(line => expect(size(line)).toBeLessThanOrEqual(WORKSPACE_BACKUP_MAX_BYTES));
}, 120_000);

it('sichert große Herkunftsangaben bis zur Bytegrenze; Autosave bleibt darüber möglich', async () => {
  const source = { text: 'x'.repeat(CLASS_2_IMPORT_LIMITS.maxBytes - 11) };
  const origins = (origin: string | null) => Object.fromEntries(Array.from({ length: 300_000 }, (_, index) => [rowId(4, index), origin])) as AdoptionOrigins;
  for (const index of [1, 2]) {
    const localId = await addDocument(index, catalogSource(`Dokument ${index}`));
    value(await store.autosaveDraft(localId, STAMP, null, source, origins(null)));
  }
  const { size: measured } = await roundTrip();
  expect(measured.parts).toBe(2);
  const document = value(await store.getDocument(rowId(2, 1) as LocalId))!;
  const draft = value(await store.getDraft(document.localId))!;
  value(await store.autosaveDraft(document.localId, document.savedAt, draft.savedAt, source, origins(verbundId)));
  expect(await store.exportBackupFile()).toMatchObject(LIMIT);
}, 120_000);

it('sichert die Rücknahme einer Prozessreihenfolge bis zur Grenze der übrigen Knoten', async () => {
  const scopeId = rowId(6, 1) as ScopeId;
  await db.table('methodikScopes').add({ scopeId, name: 'Bereich', items: [], evidence: [], createdAt: STAMP, savedAt: STAMP });
  const subject = { kind: 'process-order', scopeId };
  const decision = (count: number) => ({
    decisionId: rowId(7, 2), scopeId, sequence: 1, subject, decision: 'withdrawn', withdraws: rowId(7, 1), role: { itemId: rowId(8, 1), title: 'Leitung' },
    party: 'Leitung', reason: 'Korrektur', decidedAt: STAMP, recordedAt: STAMP,
    projection: { subject, processes: Array.from({ length: count }, (_, index) => ({ processUuid: rowId(3, index), priority: null, descriptions: [{ sspUuid: rowId(5, 1), approvalUuid: null, contentHash: null }] })) },
  });
  // Rahmen 16 Knoten, Zeile ohne Prozesse 21, je Prozess 8.
  const count = Math.floor((CLASS_2_IMPORT_LIMITS.maxNodes - 16 - nodes(decision(0))) / 8);
  await db.table('methodikDecisions').add(decision(count));
  await roundTrip();
  await db.table('methodikDecisions').put(decision(count + 1));
  expect(await store.exportBackupFile()).toMatchObject(LIMIT);
}, 120_000);
