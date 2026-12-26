// Belege der gemeinsamen Grundlagen (GSPP-734): Writer unter CAS, Belegstand, Referenzverlust und Backup.
import Dexie from 'dexie';
import { expect, it, vi } from 'vitest';
import { importClass2OscalDocument } from '@/adapters/oscalImportGate';
import { WORKSPACE_DATABASE_NAME, type WorkspaceStore } from '@/adapters/workspaceStore';
import type { OscalRootKey } from '@/domain/oscalVersionMatrix';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { restoreVerbundBackup, restoreWorkspaceBackup } from '@/test/restoreWorkspaceBackup';
import { open, value } from '@/test/browser/workspaceStoreFixtures';

const LOCATOR = 'DMS / ISMS / Abgrenzung / v2';
const SECRET = 'EVIDENCE_TITLE_SENTINEL';
const bytes = (text: string) => new TextEncoder().encode(text);
const code = (expected: string) => ({ ok: false, diagnostic: { code: expected } });

async function oscal(rootType: OscalRootKey, title: string, lastModified = '2026-11-12T10:41:00Z', resources?: readonly { uuid: string; title: string }[]) {
  const source = makeSchemaValidOscalDocument(rootType, '1.1.3');
  const body = source[rootType] as { metadata: Record<string, unknown>; 'back-matter'?: unknown };
  const metadata = body.metadata;
  metadata.title = title;
  metadata['last-modified'] = lastModified;
  if (resources) body['back-matter'] = { resources };
  const result = await importClass2OscalDocument(bytes(JSON.stringify(source)), { trustClass: 'class-2-local-user' });
  if (!result.ok) throw new Error(result.diagnostic.code);
  return result.document;
}

const scopeOf = async (store: WorkspaceStore, scopeId: ScopeId) => value(await store.listScopes()).find(row => row.scopeId === scopeId)!;
const states = async (store: WorkspaceStore) => value(await store.listScopeEvidence());

/** Bereich mit Verbund VA (Profile P1), Abgrenzung und einem Compliance-Eintrag. */
async function fixture() {
  const store = await open();
  const created = value(await store.createScope('Bereich'));
  const va = value(await store.createVerbund('VA', created));
  const p1 = value(await store.addDocument(va.verbundId, await oscal('profile', 'P1_TITLE')));
  let scope = await scopeOf(store, created.scopeId);
  scope = value(await store.saveScopeBoundary(scope.scopeId, scope.savedAt, {
    organization: 'Verwaltung', processCoverage: '', infrastructure: '', externalParties: '', interfaces: '', exclusions: '',
    content: '', sourceLabel: '', sourceVersion: '', sourceIssuedAt: '', role: '', party: '',
  }));
  const compliance = { itemId: crypto.randomUUID(), category: 'compliance', details: { kind: 'legal', obligation: 'NIS2' }, evidenceIds: [], conflictsWith: [], supersedes: [] } as ScopeContextItem;
  scope = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, compliance));
  const boundary = scope.items.find(item => item.category === 'scope')!;
  const vaNow = value(await store.listVerbuende()).find(row => row.verbundId === va.verbundId)!;
  return { store, scope, va: vaNow, p1, boundary, compliance };
}

function local(scope: WorkspaceScope, document: { localId: string; savedAt: string }, verbundSavedAt: string) {
  return { savedAt: scope.savedAt, target: { savedAt: document.savedAt, verbundSavedAt } };
}

it('erfasst einen externen Fundort als passiven Text an der Abgrenzung, ohne Netz und ohne Text in Diagnosen', async () => {
  const { store, scope, boundary } = await fixture();
  const network = vi.spyOn(globalThis, 'fetch');
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method => vi.spyOn(console, method));
  const written = value(await store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, boundary.itemId, {
    title: ' Abgrenzung v2 ', sourceVersion: 'v2', issuedAt: '2026-10-22', target: { kind: 'external', locator: LOCATOR },
  }));
  expect(written.evidence).toEqual([{
    evidenceId: expect.stringMatching(/^[0-9a-f-]{36}$/), title: 'Abgrenzung v2', sourceVersion: 'v2', issuedAt: '2026-10-22',
    recordedAt: written.savedAt, target: { kind: 'external', locator: LOCATOR },
  }]);
  expect(written.items.find(item => item.category === 'scope')?.evidenceIds).toEqual([written.evidence[0].evidenceId]);
  // Externe Belege haben keinen gelesenen Stand.
  expect(await states(store)).toEqual([]);
  const failed = [
    await store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, boundary.itemId, { title: SECRET, sourceVersion: 'v1', target: { kind: 'external', locator: SECRET } }),
    await store.addScopeEvidence(scope.scopeId, { savedAt: written.savedAt }, boundary.itemId, { title: SECRET, target: { kind: 'external', locator: SECRET } }),
  ];
  expect(failed).toMatchObject([code('WORKSPACE_SAVE_CONFLICT'), code('WORKSPACE_EVIDENCE_INVALID')]);
  expect(JSON.stringify(failed)).not.toContain(SECRET);
  expect(network).not.toHaveBeenCalled();
  for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toMatch(new RegExp(`${SECRET}|${LOCATOR}`));
  expect(await scopeOf(store, scope.scopeId)).toEqual(written);
});

it('bindet ein lokales Profile, meldet Änderung als überholt, übernimmt den Stand bewusst und meldet die Löschung als nicht auflösbar', async () => {
  const { store, scope, va, p1, compliance } = await fixture();
  const added = value(await store.addScopeEvidence(scope.scopeId, local(scope, p1, va.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1.0', target: { kind: 'local-document', localId: p1.localId },
  }));
  const [row] = added.evidence;
  expect(row.target).toMatchObject({ kind: 'local-document', localId: p1.localId, stand: { rootType: 'profile', lastModified: '2026-11-12T10:41:00Z', contentHash: { algorithm: 'sha-256' } } });
  expect(await states(store)).toMatchObject([{ scopeId: scope.scopeId, evidenceId: row.evidenceId, resolution: { kind: 'current', title: 'P1_TITLE' } }]);

  const changed = value(await store.saveDocument(p1.localId, p1.savedAt, null, await oscal('profile', 'P1_CHANGED', '2026-11-14T09:12:00Z')));
  const vaNow = value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!;
  const [stale] = await states(store);
  expect(stale.resolution).toEqual({ kind: 'stale', title: 'P1_CHANGED', current: expect.objectContaining({ lastModified: '2026-11-14T09:12:00Z' }), expected: { savedAt: changed.savedAt, verbundSavedAt: vaNow.savedAt } });
  if (stale.resolution.kind !== 'stale') throw new Error('fixture');

  expect(await store.refreshScopeEvidence(scope.scopeId, { savedAt: added.savedAt, target: { ...stale.resolution.expected, savedAt: p1.savedAt } }, row.evidenceId)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  const refreshed = value(await store.refreshScopeEvidence(scope.scopeId, { savedAt: added.savedAt, target: stale.resolution.expected }, row.evidenceId));
  expect(refreshed.evidence[0]).toMatchObject({ evidenceId: row.evidenceId, recordedAt: row.recordedAt, sourceVersion: '1.0', target: { stand: { lastModified: '2026-11-14T09:12:00Z' } } });
  expect((await states(store))[0].resolution).toEqual({ kind: 'current', title: 'P1_CHANGED', expected: stale.resolution.expected });

  value(await store.deleteDocument(p1.localId));
  expect((await states(store))[0].resolution).toEqual({ kind: 'unresolved' });
  // Der gebundene Altstand bleibt erhalten.
  expect((await scopeOf(store, scope.scopeId)).evidence[0]).toEqual(refreshed.evidence[0]);
});

it('weist fremde, gelöschte und veraltete Ziele ohne Teiländerung ab', async () => {
  const { store, scope, va, p1, compliance } = await fixture();
  const vb = value(await store.createVerbund('VB'));
  const foreign = value(await store.addDocument(vb.verbundId, await oscal('profile', 'FOREIGN')));
  const vbNow = value(await store.listVerbuende()).find(entry => entry.verbundId === vb.verbundId)!;
  const p2 = value(await store.addDocument(va.verbundId, await oscal('profile', 'P2')));
  const vaNow = value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!;
  value(await store.deleteDocument(p2.localId));
  const vaAfterDelete = value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!;
  const now = await scopeOf(store, scope.scopeId);
  const before = value(await store.exportBackup());
  const input = (localId: string) => ({ title: SECRET, sourceVersion: '1', target: { kind: 'local-document' as const, localId: localId as typeof p1.localId } });

  expect(value(await store.listEvidenceCandidates(scope.scopeId)).map(row => row.localId)).toEqual([p1.localId]);
  expect(await store.addScopeEvidence(scope.scopeId, local(now, foreign, vbNow.savedAt), compliance.itemId, input(foreign.localId))).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));
  expect(await store.addScopeEvidence(scope.scopeId, local(now, p2, vaNow.savedAt), compliance.itemId, input(p2.localId))).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.addScopeEvidence(scope.scopeId, local(now, p1, 'STALE'), compliance.itemId, input(p1.localId))).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.addScopeEvidence(scope.scopeId, { ...local(now, p1, vaAfterDelete.savedAt), savedAt: 'STALE' }, compliance.itemId, input(p1.localId))).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.addScopeEvidence(scope.scopeId, { savedAt: now.savedAt }, compliance.itemId, input(p1.localId))).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.addScopeEvidence(scope.scopeId, local(now, p1, vaAfterDelete.savedAt), crypto.randomUUID(), input(p1.localId))).toMatchObject(code('WORKSPACE_SCOPE_INVALID'));
  expect(await store.addScopeEvidence(scope.scopeId, local(now, p1, vaAfterDelete.savedAt), compliance.itemId, { ...input(p1.localId), target: { ...input(p1.localId).target, resourceUuid: crypto.randomUUID() } })).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));
  expect(value(await store.exportBackup())).toBe(before);
});

it('entfernt eine Indexzeile nur bestätigt, lässt verwaiste Referenzen stehen und weist ihre Neuzuordnung ab', async () => {
  const { store, scope, boundary, compliance } = await fixture();
  const external = { title: 'Register', issuedAt: '2026-10-22', target: { kind: 'external' as const, locator: LOCATOR } };
  const added = value(await store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, boundary.itemId, external));
  const evidenceId = added.evidence[0].evidenceId;
  const shared = value(await store.assignScopeEvidence(scope.scopeId, added.savedAt, compliance.itemId, evidenceId, true));
  // Eine unveränderte Zuordnung schreibt nichts.
  expect(value(await store.assignScopeEvidence(scope.scopeId, shared.savedAt, compliance.itemId, evidenceId, true))).toEqual(shared);
  expect(shared.items.every(item => item.evidenceIds.includes(evidenceId))).toBe(true);

  expect(await store.removeScopeEvidence(scope.scopeId, shared.savedAt, evidenceId, 'nein' as 'remove-evidence')).toMatchObject(code('WORKSPACE_CONFIRMATION_REQUIRED'));
  const removed = value(await store.removeScopeEvidence(scope.scopeId, shared.savedAt, evidenceId, 'remove-evidence'));
  expect(removed.evidence).toEqual([]);
  expect(removed.items.map(item => item.evidenceIds)).toEqual([[evidenceId], [evidenceId]]);
  expect(await store.removeScopeEvidence(scope.scopeId, removed.savedAt, evidenceId, 'remove-evidence')).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));

  const unassigned = value(await store.assignScopeEvidence(scope.scopeId, removed.savedAt, boundary.itemId, evidenceId, false));
  expect(unassigned.items.find(item => item.itemId === boundary.itemId)?.evidenceIds).toEqual([]);
  expect(await store.assignScopeEvidence(scope.scopeId, unassigned.savedAt, boundary.itemId, evidenceId, true)).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));
  // Speichern eines Eintrags lässt seine Zuordnungen unberührt.
  const resaved = value(await store.saveScopeItem(scope.scopeId, unassigned.savedAt, { ...compliance, evidenceIds: [] }));
  expect(resaved.items.find(item => item.itemId === compliance.itemId)?.evidenceIds).toEqual([evidenceId]);
});

it('weist die Neuzuordnung eines lokalen Belegs auf ein gelöschtes Dokument ab', async () => {
  const { store, scope, va, p1, boundary, compliance } = await fixture();
  const added = value(await store.addScopeEvidence(scope.scopeId, local(scope, p1, va.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1.0', target: { kind: 'local-document', localId: p1.localId },
  }));
  value(await store.deleteDocument(p1.localId));
  const now = await scopeOf(store, scope.scopeId);
  expect(await store.assignScopeEvidence(scope.scopeId, now.savedAt, boundary.itemId, added.evidence[0].evidenceId, true)).toMatchObject(code('WORKSPACE_EVIDENCE_TARGET_MISSING'));
  expect(await scopeOf(store, scope.scopeId)).toEqual(now);
});

it('ordnet einen vorhandenen lokalen Beleg nur unter unveränderten Stempeln von Zieldokument und Verbund erneut zu', async () => {
  const { store, scope, va, p1, boundary, compliance } = await fixture();
  const added = value(await store.addScopeEvidence(scope.scopeId, local(scope, p1, va.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1.0', target: { kind: 'local-document', localId: p1.localId },
  }));
  const evidenceId = added.evidence[0].evidenceId;
  const [read] = await states(store);
  if (read.resolution.kind !== 'current') throw new Error('fixture');
  const seen = read.resolution.expected;
  expect(seen).toEqual({ savedAt: p1.savedAt, verbundSavedAt: va.savedAt });

  // Geändertes Zieldokument nach der Wahl: Konflikt, keine Teiländerung.
  const changed = value(await store.saveDocument(p1.localId, p1.savedAt, null, await oscal('profile', 'P1_CHANGED', '2026-11-14T09:12:00Z')));
  let before = value(await store.exportBackup());
  expect(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, evidenceId, true, seen)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, evidenceId, true)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(value(await store.exportBackup())).toBe(before);

  // Ein bewusst als überholt gewählter Beleg ist unter den bei der Wahl gelesenen Stempeln zuordenbar …
  const [stale] = await states(store);
  if (stale.resolution.kind !== 'stale') throw new Error('fixture');
  expect(stale.resolution.expected.savedAt).toBe(changed.savedAt);
  // … aber nicht mehr, sobald sich der Verbund danach erneut ändert.
  const vaChanged = value(await store.listVerbuende()).find(row => row.verbundId === va.verbundId)!;
  value(await store.renameVerbund(va.verbundId, 'VA neu', { savedAt: vaChanged.savedAt, scope: { scopeId: scope.scopeId, savedAt: added.savedAt } }));
  before = value(await store.exportBackup());
  expect(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, evidenceId, true, stale.resolution.expected)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(value(await store.exportBackup())).toBe(before);

  const [again] = await states(store);
  if (again.resolution.kind !== 'stale') throw new Error('fixture');
  const assigned = value(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, evidenceId, true, again.resolution.expected));
  expect(assigned.items.find(item => item.itemId === boundary.itemId)?.evidenceIds).toEqual([evidenceId]);
});

it('listet eindeutige Ressourcen als wählbar, bindet eine einzelne und meldet nach ihrer Entfernung erst den Konflikt, dann die ungültige Ressource', async () => {
  const { store, scope, va, boundary, compliance } = await fixture();
  const [annexA, annexB, twice] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const document = value(await store.addDocument(va.verbundId, await oscal('profile', 'MIT_ANLAGEN', undefined, [
    { uuid: annexA, title: 'Anlage A' }, { uuid: twice, title: 'Doppelt' }, { uuid: annexB, title: 'Anlage B' }, { uuid: twice.toUpperCase(), title: 'Doppelt groß' },
  ])));
  const vaNow = value(await store.listVerbuende()).find(row => row.verbundId === va.verbundId)!;
  const now = await scopeOf(store, scope.scopeId);
  const candidate = value(await store.listEvidenceCandidates(scope.scopeId)).find(row => row.localId === document.localId)!;
  expect(candidate.resources).toEqual([{ uuid: annexA, title: 'Anlage A' }, { uuid: annexB, title: 'Anlage B' }]);

  const added = value(await store.addScopeEvidence(scope.scopeId, local(now, document, vaNow.savedAt), compliance.itemId, {
    title: 'Anlage B', sourceVersion: '1', target: { kind: 'local-document', localId: document.localId, resourceUuid: annexB },
  }));
  expect(added.evidence[0].target).toMatchObject({ kind: 'local-document', localId: document.localId, resourceUuid: annexB });
  const [read] = await states(store);
  expect(read.resolution).toMatchObject({ kind: 'current', title: 'MIT_ANLAGEN', resource: 'Anlage B' });
  const changed = value(await store.saveDocument(document.localId, document.savedAt, null, await oscal('profile', 'OHNE_ANLAGEN', '2026-11-14T09:12:00Z')));
  const before = value(await store.exportBackup());
  expect(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, added.evidence[0].evidenceId, true, read.resolution.kind === 'current' ? read.resolution.expected : undefined)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await store.assignScopeEvidence(scope.scopeId, added.savedAt, boundary.itemId, added.evidence[0].evidenceId, true, { savedAt: changed.savedAt, verbundSavedAt: value(await store.listVerbuende()).find(row => row.verbundId === va.verbundId)!.savedAt })).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));
  expect(value(await store.exportBackup())).toBe(before);
});

it('löst einen lokalen Beleg nach Wechsel seines Verbunds aus dem Anwendungsbereich nicht auf und weist seine Neuzuordnung ab', async () => {
  const { store, scope, va, p1, boundary, compliance } = await fixture();
  const added = value(await store.addScopeEvidence(scope.scopeId, local(scope, p1, va.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1.0', target: { kind: 'local-document', localId: p1.localId },
  }));
  const vaNow = value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!;
  value(await store.changeVerbundScope(va.verbundId, { scopeId: scope.scopeId, savedAt: added.savedAt }, null, vaNow.savedAt));
  expect(await states(store)).toMatchObject([{ scopeId: scope.scopeId, evidenceId: added.evidence[0].evidenceId, resolution: { kind: 'unresolved' } }]);
  const now = await scopeOf(store, scope.scopeId);
  expect(await store.assignScopeEvidence(scope.scopeId, now.savedAt, boundary.itemId, added.evidence[0].evidenceId, true, { savedAt: p1.savedAt, verbundSavedAt: value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!.savedAt })).toMatchObject(code('WORKSPACE_EVIDENCE_INVALID'));
  expect(await scopeOf(store, scope.scopeId)).toEqual(now);
});

it('transportiert Index und Zuordnungen in beiden Backups; ein Verbundbackup ohne das Belegdokument bleibt gültig', async () => {
  const { store, scope, compliance } = await fixture();
  const vb = value(await store.createVerbund('VB', await scopeOf(store, scope.scopeId)));
  const p3 = value(await store.addDocument(vb.verbundId, await oscal('profile', 'P3')));
  const vbNow = value(await store.listVerbuende()).find(entry => entry.verbundId === vb.verbundId)!;
  const now = await scopeOf(store, scope.scopeId);
  const added = value(await store.addScopeEvidence(scope.scopeId, local(now, p3, vbNow.savedAt), compliance.itemId, {
    title: 'Profil VB', issuedAt: '2026-11-01', target: { kind: 'local-document', localId: p3.localId },
  }));
  const whole = value(await store.exportBackup());
  expect(JSON.parse(whole).methodikScopes[0]).toEqual(added);
  const va = value(await store.listVerbuende()).find(entry => entry.name === 'VA')!;
  const partial = value(await store.exportVerbundBackup(va.verbundId));
  expect(JSON.parse(partial).methodikScopes[0]).toEqual(added);
  expect(JSON.parse(partial).documents.map((row: { localId: string }) => row.localId)).not.toContain(p3.localId);

  value(await restoreWorkspaceBackup(store, bytes(whole)));
  expect(await scopeOf(store, scope.scopeId)).toMatchObject({ evidence: added.evidence, items: added.items });
  store.close();
  await Dexie.delete(WORKSPACE_DATABASE_NAME);
  const fresh = await open();
  value(await restoreVerbundBackup(fresh, bytes(partial)));
  expect((await scopeOf(fresh, scope.scopeId)).evidence).toEqual(added.evidence);
  expect(await states(fresh)).toMatchObject([{ scopeId: scope.scopeId, evidenceId: added.evidence[0].evidenceId, resolution: { kind: 'unresolved' } }]);

  const parsed = JSON.parse(whole);
  const [row] = parsed.methodikScopes[0].evidence;
  for (const evidence of [[row, row], [{ ...row, target: { ...row.target, kind: 'remote' } }], [{ ...row, extra: true }], [{ ...row, target: { ...row.target, bytes: 'AA==' } }]]) {
    const broken = { ...parsed, methodikScopes: [{ ...parsed.methodikScopes[0], evidence }] };
    expect(await restoreWorkspaceBackup(fresh, bytes(JSON.stringify(broken)))).toMatchObject(code('WORKSPACE_BACKUP_INVALID'));
  }
});

it('lehnt einen Verbund-Restore ab, der einen Anwendungsbereich anlegt und einen Beleg an ein Dokument eines anderen Verbunds bindet', async () => {
  const { store, scope, va, p1, compliance } = await fixture();
  value(await store.addScopeEvidence(scope.scopeId, local(scope, p1, va.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1.0', target: { kind: 'local-document', localId: p1.localId },
  }));
  const partial = JSON.parse(value(await store.exportVerbundBackup(va.verbundId)));
  store.close();
  await Dexie.delete(WORKSPACE_DATABASE_NAME);
  const fresh = await open();
  const other = value(await fresh.createVerbund('Fremd'));
  const foreign = value(await fresh.addDocument(other.verbundId, await oscal('profile', 'FOREIGN')));
  partial.methodikScopes[0].evidence[0].target.localId = foreign.localId;
  const before = value(await fresh.exportBackup());
  expect(await restoreVerbundBackup(fresh, bytes(JSON.stringify(partial)))).toMatchObject(code('WORKSPACE_BACKUP_CONFLICT'));
  expect(value(await fresh.exportBackup())).toBe(before);
});

it('lehnt ein Zieldokument ohne metadata.version mit fachlicher Diagnose ab, ohne etwas zu schreiben', async () => {
  const { store, scope, va, compliance } = await fixture();
  const source = makeSchemaValidOscalDocument('profile', '1.1.3');
  delete (source.profile as { metadata: Record<string, unknown> }).metadata.version;
  const draft = value(await store.addDocument(va.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'profile', oscalVersion: '1.1.3' }, 'draft'));
  const vaNow = value(await store.listVerbuende()).find(entry => entry.verbundId === va.verbundId)!;
  const now = await scopeOf(store, scope.scopeId);
  expect(value(await store.listEvidenceCandidates(scope.scopeId)).find(row => row.localId === draft.localId)?.missingStand).not.toEqual([]);
  const before = value(await store.exportBackup());
  expect(await store.addScopeEvidence(scope.scopeId, local(now, draft, vaNow.savedAt), compliance.itemId, {
    title: 'Entwurf', sourceVersion: '1', target: { kind: 'local-document', localId: draft.localId },
  })).toMatchObject(code('WORKSPACE_EVIDENCE_STAND_INCOMPLETE'));
  expect(value(await store.exportBackup())).toBe(before);
});

it.each(['Löschung', 'Root-UUID-Wechsel', 'Ressourcenverlust', 'mehrdeutige Ressource'])('erkennt Zielverlust durch %s unter unverändertem Bereichsstempel', async change => {
  const { store, scope, va, p1, compliance } = await fixture();
  const resource = { uuid: crypto.randomUUID(), title: 'Anlage' };
  const bindResource = change === 'Ressourcenverlust' || change === 'mehrdeutige Ressource';
  const document = bindResource
    ? value(await store.saveDocument(p1.localId, p1.savedAt, null, await oscal('profile', 'Anlage', undefined, [resource])))
    : p1;
  const member = value(await store.listVerbuende()).find(row => row.verbundId === va.verbundId)!;
  const role = { itemId: crypto.randomUUID(), category: 'roles', details: { role: 'Leitung' }, evidenceIds: [], conflictsWith: [], supersedes: [] } as const;
  const withRole = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, role));
  const saved = value(await store.addScopeEvidence(scope.scopeId, local(withRole, document, member.savedAt), compliance.itemId, {
    title: 'Profil', sourceVersion: '1', target: { kind: 'local-document', localId: p1.localId, ...(bindResource && { resourceUuid: resource.uuid }) },
  }));
  const subject = { scopeId: scope.scopeId, kind: 'scope' } as const;
  const read = async () => value(await store.readMethodikStand(subject, '2026-12-01')).result;
  const { hash, unresolvedEvidence } = (await read()).current!;
  expect(unresolvedEvidence?.size).toBe(0);
  const input = {
    subject, decision: 'approved', boundHash: hash, roleItemId: role.itemId, party: 'Person A',
    decidedAt: '2026-11-30T12:00:00Z', reason: 'DECISION_REASON_LOCAL',
  } as const;
  const approval = value(await store.appendMethodikDecision(input, { hash, lastSequence: 0, savedAt: saved.savedAt }));
  expect((await read()).state).toBe('approved');
  expect(JSON.stringify(value(await store.getDocument(p1.localId)))).not.toContain(input.reason);
  if (bindResource) {
    const resources = change === 'Ressourcenverlust' ? [] : [resource, { ...resource, uuid: resource.uuid.toUpperCase() }];
    value(await store.saveDocument(document.localId, document.savedAt, null, await oscal('profile', 'Geändert', undefined, resources.length ? resources : undefined)));
  } else if (change === 'Löschung') {
    value(await store.deleteDocument(p1.localId));
  } else {
    const source = makeSchemaValidOscalDocument('profile', '1.1.3');
    Object.assign(source.profile as object, { uuid: crypto.randomUUID() });
    const imported = await importClass2OscalDocument(bytes(JSON.stringify(source)), { trustClass: 'class-2-local-user' });
    if (!imported.ok) throw new Error(imported.diagnostic.code);
    const replaced = value(await store.replaceDocument(p1.localId, p1.savedAt, null, imported.document));
    expect(replaced.localId).toBe(p1.localId);
  }
  expect((await read()).current?.hash).not.toBe(hash);
  expect((await read()).current?.unresolvedEvidence?.size).toBe(1);
  expect((await scopeOf(store, scope.scopeId)).savedAt).toBe(approval.recordedAt);
  expect(await read()).toMatchObject({ state: 'stale', causes: ['Freigabe überholt'] });
  expect(await store.appendMethodikDecision(input, { hash, lastSequence: 1, savedAt: approval.recordedAt })).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
});
