import { expect, it } from 'vitest';
import { importClass2OscalDocument } from '@/adapters/oscalImportGate';
import type { ScopeContextItem, ScopeItemProcess } from '@/domain/scopeItems';
import { resolveScopeProcess } from '@/domain/scopeProcessReference';
import type { LocalId } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { document, open, value } from '@/test/browser/workspaceStoreFixtures';

const PROCESS = 'aaaaaaaa-0000-4000-8000-000000000002';
const bytes = (text: string) => new TextEncoder().encode(text);

async function sspDocument(rootUuid?: string) {
  const source = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': Record<string, unknown> };
  if (rootUuid) source['system-security-plan'].uuid = rootUuid;
  const imported = await importClass2OscalDocument(bytes(JSON.stringify(source)), { trustClass: 'class-2-local-user' });
  if (!imported.ok) throw new Error(imported.diagnostic.code);
  return imported.document;
}

/** Bereich mit einem Mitgliedsverbund samt Katalog und SSP sowie einem fremden Bereich mit eigener SSP. */
async function seeded() {
  const store = await open();
  const created = value(await store.createScope('Netzbetrieb'));
  const verbund = value(await store.createVerbund('Bürgerdienste', created));
  value(await store.addDocument(verbund.verbundId, await document()));
  const ssp = value(await store.addDocument(verbund.verbundId, await sspDocument()));
  const other = value(await store.createScope('Fremd'));
  const foreign = value(await store.createVerbund('Fremdverbund', other));
  value(await store.addDocument(foreign.verbundId, await sspDocument('cccccccc-0000-4000-8000-000000000001')));
  const free = value(await store.createVerbund('Ohne Zuordnung'));
  value(await store.addDocument(free.verbundId, await sspDocument('dddddddd-0000-4000-8000-000000000001')));
  const scope = value(await store.listScopes()).find(row => row.scopeId === created.scopeId)!;
  return { store, scope, verbund, ssp };
}

const vorlage = (process: ScopeItemProcess) => ({
  itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'process-protection', request: 'Schutzbedarf', process },
  evidenceIds: [], conflictsWith: [], supersedes: [],
}) as ScopeContextItem;

it('listet nur gespeicherte SSPs der Bereichsverbünde mit Prozessen und Vergleichswerten, ohne Entwurfsstand', async () => {
  const { store, scope, verbund, ssp } = await seeded();
  // Ein Entwurf mit weiterem Prozess zählt nicht.
  const draft = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': { 'system-implementation': { components: unknown[] } } };
  draft['system-security-plan']['system-implementation'].components.push({ uuid: crypto.randomUUID(), type: 'business-process', title: 'Nur im Entwurf', status: { state: 'operational' } });
  value(await store.autosaveDraft(ssp.localId, ssp.savedAt, null, draft));
  const listed = value(await store.listScopeProcesses(scope.scopeId));
  const stored = value(await store.getDocument(ssp.localId))!;
  const member = value(await store.listVerbuende()).find(row => row.verbundId === verbund.verbundId)!;
  expect(listed).toEqual([{
    verbundId: verbund.verbundId, verbundName: 'Bürgerdienste', verbundSavedAt: member.savedAt, localId: ssp.localId, savedAt: stored.savedAt,
    title: 'Synthetischer SSP für Prozess-CIA', rootUuid: 'aaaaaaaa-0000-4000-8000-000000000001',
    processes: [{ uuid: PROCESS, title: 'Beispielantrag bearbeiten' }],
  }]);
});

it('weist veraltete oder fehlende Vergleichswerte von SSP und Verbund als Konflikt ohne Teiländerung ab', async () => {
  const { store, scope, verbund, ssp } = await seeded();
  const [row] = value(await store.listScopeProcesses(scope.scopeId));
  const expected = { savedAt: row.savedAt, verbundSavedAt: row.verbundSavedAt };
  const process = { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: PROCESS };
  const before = value(await store.exportBackup());
  for (const stale of [undefined, { ...expected, savedAt: '2000-01-01T00:00:00.000Z' }, { ...expected, verbundSavedAt: '2000-01-01T00:00:00.000Z' }]) {
    expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, vorlage(process), stale)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } });
  }
  expect(value(await store.exportBackup())).toBe(before);
  // Umbenennen schreibt den Zielverbund fort; Löschen entfernt die Ziel-SSP.
  value(await store.renameVerbund(verbund.verbundId, 'Bürgerdienste Nord', { savedAt: row.verbundSavedAt, scope: { scopeId: scope.scopeId, savedAt: scope.savedAt } }));
  expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, vorlage(process), expected)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } });
  const [renamed] = value(await store.listScopeProcesses(scope.scopeId));
  value(await store.deleteDocument(ssp.localId));
  const afterDelete = value(await store.exportBackup());
  expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, vorlage(process), { savedAt: renamed.savedAt, verbundSavedAt: renamed.verbundSavedAt }))
    .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } });
  expect(value(await store.exportBackup())).toBe(afterDelete);
});

it('lehnt einen neuen Bezug auf eine SSP ab, deren Root-UUID ein weiteres Bereichsdokument trägt', async () => {
  const { store, scope, verbund, ssp } = await seeded();
  const second = value(await store.createVerbund('Zweitverbund', scope));
  const twin = value(await store.addDocument(second.verbundId, await sspDocument()));
  const rows = value(await store.listScopeProcesses(scope.scopeId));
  expect(rows.map(row => row.localId).sort()).toEqual([ssp.localId, twin.localId].sort());
  const process = { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: PROCESS };
  expect(resolveScopeProcess(process, rows)).toEqual({ kind: 'ambiguous', reason: 'shared-root' });
  const own = rows.find(row => row.localId === ssp.localId)!;
  const [current] = value(await store.listScopes()).filter(row => row.scopeId === scope.scopeId);
  expect(await store.saveScopeItem(scope.scopeId, current.savedAt, vorlage(process), { savedAt: own.savedAt, verbundSavedAt: own.verbundSavedAt }))
    .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
});

it('erhält den Bezug nach Restore eines Verbundbackups ohne Ziel-SSP und meldet ihn als nicht auflösbar', async () => {
  const store = await open();
  const created = value(await store.createScope('Netzbetrieb'));
  const verbund = value(await store.createVerbund('Bürgerdienste', created));
  value(await store.addDocument(verbund.verbundId, await document()));
  const backup = value(await store.exportVerbundBackup(verbund.verbundId));
  const ssp = value(await store.addDocument(verbund.verbundId, await sspDocument()));
  const [row] = value(await store.listScopeProcesses(created.scopeId));
  const [scope] = value(await store.listScopes());
  const process = { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: PROCESS };
  const saved = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, vorlage(process), { savedAt: row.savedAt, verbundSavedAt: row.verbundSavedAt }));
  expect(resolveScopeProcess(process, value(await store.listScopeProcesses(scope.scopeId)))).toMatchObject({ kind: 'resolved' });

  value(await store.restoreVerbundBackup(value(await store.previewRestoreVerbundBackup(bytes(backup)))));
  expect(value(await store.getDocument(ssp.localId as LocalId))).toBeUndefined();
  const [restored] = value(await store.listScopes());
  expect(restored.items).toEqual(saved.items);
  expect(resolveScopeProcess(process, value(await store.listScopeProcesses(scope.scopeId)))).toEqual({ kind: 'missing' });
});

it('lehnt einen neuen Bezug auf eine doppelt geführte Prozess-UUID ab und löst einen gespeicherten nicht auf', async () => {
  const store = await open();
  const created = value(await store.createScope('Netzbetrieb'));
  const verbund = value(await store.createVerbund('Bürgerdienste', created));
  // Ein Entwurfsdokument durchläuft keine Schemaprüfung und kann dieselbe Component-UUID zweimal führen.
  const imported = await sspDocument();
  const source = structuredClone(imported.source) as { 'system-security-plan': { 'system-implementation': { components: { uuid: string }[] } } };
  const components = source['system-security-plan']['system-implementation'].components;
  components.push({ ...structuredClone(components[0]), uuid: PROCESS.toUpperCase() });
  const ssp = value(await store.addDocument(verbund.verbundId, { ...imported, source }, 'draft'));
  const rows = value(await store.listScopeProcesses(created.scopeId));
  expect(rows[0].processes.map(row => row.uuid)).toEqual([PROCESS, PROCESS.toUpperCase()]);
  const process = { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: PROCESS };
  expect(resolveScopeProcess(process, rows)).toEqual({ kind: 'ambiguous', reason: 'duplicate-process' });
  const [scope] = value(await store.listScopes());
  expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, vorlage(process), { savedAt: rows[0].savedAt, verbundSavedAt: rows[0].verbundSavedAt }))
    .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
});
