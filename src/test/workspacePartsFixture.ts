import Dexie from 'dexie';
import { afterEach } from 'vitest';
import { WorkspaceStore, WORKSPACE_DATABASE_NAME } from '@/adapters/workspaceStore';
import { documentSnapshot } from '@/domain/reviewTrail';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import type { LocalSubject } from '@/domain/methodikDecision';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { ScopeSnapshot, WorkspaceResult } from '@/domain/workspaceModel';

export const DAY = '2026-12-01';
const STAMP = '2026-10-16T12:00:00.000Z';
let opened: { store: WorkspaceStore; db: Dexie } | undefined;

export function value<T>(result: WorkspaceResult<T>): T {
  if (!result.ok) throw new Error(result.diagnostic.code);
  return result.value;
}

export async function closeWorkspace(): Promise<void> {
  opened?.db.close();
  opened?.store.close();
  opened = undefined;
  await Dexie.delete(WORKSPACE_DATABASE_NAME);
}
afterEach(closeWorkspace);

/** Neue leere Datenbank mit Store und direktem Zugriff auf dieselben Tabellen. */
export async function openWorkspace() {
  await closeWorkspace();
  const store = value(await WorkspaceStore.open());
  const db = new Dexie(WORKSPACE_DATABASE_NAME);
  opened = { store, db };
  await db.open();
  return opened;
}

export const rowId = (kind: number, index: number) => `${String(kind).repeat(8)}-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;

export function catalogSource(title: string): Record<string, unknown> {
  const source = makeSchemaValidOscalDocument('catalog', '1.1.3');
  (source.catalog as { metadata: { title: string } }).metadata.title = title;
  return source;
}

/** Ein Verbund mit `count` Dokumenten; jedes mit Entwurf, Bindung zum ersten Dokument, Freigabe, Rücknahme und Vergleichsbasis. */
export async function seedDocuments(db: Dexie, count: number, title = 'Dokument', scope?: ScopeSnapshot) {
  const verbundId = rowId(1, 1);
  await db.table('verbuende').add({ verbundId, name: 'Verbund', createdAt: STAMP, savedAt: STAMP, ...(scope && { scopeId: scope.scopeId }) });
  for (let index = 0; index < count; index++) {
    const localId = rowId(2, index);
    const source = catalogSource(`${title} ${index}`);
    const stand = await documentSnapshot(source, 'catalog');
    const event = { localId, createdAt: STAMP, stand };
    const actionUuid = rowId(3, index);
    await db.table('documents').add({ localId, verbundId, storageSchemaVersion: 13, rootType: 'catalog', oscalVersion: '1.1.3', trustClass: 'class-2-local-user', documentState: 'imported', createdAt: STAMP, savedAt: STAMP, source });
    await db.table('drafts').add({ localId, savedAt: STAMP, source: { incomplete: title }, adoptionOrigins: { [rowId(4, index)]: null } });
    await db.table('bindings').add({ fromLocalId: localId, pointer: '/catalog/metadata/title', href: `${title} ${index}`, target: { kind: 'local', localId: rowId(2, 0) } });
    await db.table('reviewTrail').bulkAdd([
      { ...event, sequence: 1, kind: 'checkpoint', documentState: 'imported', diff: { version: 1, baseSequence: null, entries: [], truncated: false } },
      { ...event, sequence: 2, kind: 'decision', decision: 'approved', actionUuid, reason: title.slice(0, 1000) },
      { ...event, sequence: 3, kind: 'decision', decision: 'withdrawn', withdraws: { sequence: 2, actionUuid }, reason: title.slice(0, 1000) },
    ]);
    await db.table('reviewBaseline').add({ localId, sequence: 1, stand, source });
  }
  return verbundId as Parameters<WorkspaceStore['exportVerbundBackup']>[0];
}

/** Entscheidungen zu drei Gegenständen: zurückgenommen, abgelaufen und überholt. `reason` bestimmt die Zeilengröße. */
export async function seedDecisions(store: WorkspaceStore, reason = 'Begründung') {
  const { scopeId } = value(await store.createScope('Bereich'));
  const current = async () => value(await store.listScopes()).find(row => row.scopeId === scopeId)!;
  const add = async (item: Pick<ScopeContextItem, 'category' | 'details'>) => {
    const itemId = crypto.randomUUID();
    value(await store.saveScopeItem(scopeId, (await current()).savedAt, { ...item, itemId, evidenceIds: [], conflictsWith: [], supersedes: [] } as ScopeContextItem));
    return itemId;
  };
  const roleItemId = await add({ category: 'roles', details: { role: 'Leitung' } });
  const items = [
    await add({ category: 'leadership-input', details: { purpose: 'other', subjectTitle: 'Vorlage A' } }),
    await add({ category: 'leadership-input', details: { purpose: 'other', subjectTitle: 'Vorlage B' } }),
  ];
  const subjects: LocalSubject[] = [{ kind: 'scope', scopeId }, ...items.map(itemId => ({ kind: 'other' as const, scopeId, itemId }))];
  const append = async (subject: LocalSubject, event: { decision: 'approved'; validUntil?: string } | { decision: 'withdrawn'; withdraws: string }) => {
    const { result } = value(await store.readMethodikStand(subject, DAY));
    const { hash } = result.current!;
    const input = { subject, roleItemId, party: 'Leitung', reason, decidedAt: '2026-12-01T10:00:00Z' };
    return value(await store.appendMethodikDecision(event.decision === 'approved' ? { ...input, ...event, boundHash: hash } : { ...input, ...event },
      { savedAt: (await current()).savedAt, lastSequence: result.latest?.sequence ?? 0, hash }));
  };
  const approval = await append(subjects[1], { decision: 'approved' });
  await append(subjects[1], { decision: 'withdrawn', withdraws: approval.decisionId });
  await append(subjects[2], { decision: 'approved', validUntil: '2026-11-30' });
  await append(subjects[0], { decision: 'approved' });
  value(await store.renameScope(scopeId, 'Bereich, geändert', (await current()).savedAt));
  return { scope: await current(), subjects };
}

/** Ergebnis von `evaluateMethodikDecision` je Gegenstand. */
export function decisionStates(store: WorkspaceStore, subjects: readonly LocalSubject[]) {
  return Promise.all(subjects.map(async subject => {
    const { state, causes, latest } = value(await store.readMethodikStand(subject, DAY)).result;
    return { state, causes, latest };
  }));
}
