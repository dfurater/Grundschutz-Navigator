import { expect, it, vi } from 'vitest';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { LocalId, WorkspaceScope } from '@/domain/workspaceModel';
import { importClass2OscalDocument } from '@/adapters/oscalImportGate';
import { document, open, value } from '@/test/browser/workspaceStoreFixtures';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';

const SECRET = 'SECRET_ENTRY_TEXT';
const bytes = (text: string) => new TextEncoder().encode(text);
const entry = (category: ScopeContextItem['category'], overrides: Record<string, unknown> = {}) => ({
  itemId: crypto.randomUUID(), category, details: {}, evidenceIds: [], conflictsWith: [], supersedes: [], ...overrides,
}) as ScopeContextItem;

type Store = Awaited<ReturnType<typeof open>>;
/** Vergleichswerte eines Prozessbezugs: gespeicherter Stand der SSP und ihres Verbunds, ohne Rücksicht auf die Schreibweise des Schlüssels. */
async function stamps(store: Store, sspLocalId: string) {
  const ssp = value(await store.listDocuments()).find(row => row.localId.toLowerCase() === sspLocalId.toLowerCase());
  const verbund = value(await store.listVerbuende()).find(row => row.verbundId === ssp?.verbundId);
  return { savedAt: ssp?.savedAt ?? '', verbundSavedAt: verbund?.savedAt ?? '' };
}

/** Alle Stores außer den Scopezeilen und dem Stempel von workspaceMeta. */
function untouched(backup: string): string {
  const parsed = JSON.parse(backup);
  delete parsed.methodikScopes;
  for (const meta of parsed.workspaceMeta) delete meta.savedAt;
  return JSON.stringify(parsed);
}

/** Bereich mit Mitgliedsverbund, Dokument, Entwurf und Bindung. */
async function seeded() {
  const store = await open();
  const created = value(await store.createScope('Netzbetrieb'));
  const verbund = value(await store.createVerbund('Mitglied', created));
  const envelope = value(await store.addDocument(verbund.verbundId, await document()));
  value(await store.autosaveDraft(envelope.localId, envelope.savedAt, null, { text: 'DRAFT' }));
  const binding = { fromLocalId: envelope.localId, pointer: '/catalog/metadata/title', href: 'DOCUMENT_SENTINEL', target: { kind: 'class-1' as const, artifactKey: 'catalog-gspp' } };
  value(await store.setBinding(binding, value(await store.getDocument(envelope.localId))!.savedAt));
  const [scope] = value(await store.listScopes());
  return { store, scope, verbund };
}

it('legt einen Eintrag an, überarbeitet ihn unter derselben itemId und liest ihn nach Neuöffnen identisch', async () => {
  const { store, scope } = await seeded();
  const before = value(await store.exportBackup());
  const metaBefore = JSON.parse(before).workspaceMeta[0].savedAt;
  const draft = entry('stakeholder', { content: ' Betriebsrat ', details: { side: 'internal', party: 'Betriebsrat' } });
  const first = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, draft));
  expect(first.items).toEqual([{ ...draft, content: 'Betriebsrat' }]);
  const revised = value(await store.saveScopeItem(scope.scopeId, first.savedAt, { ...draft, details: { side: 'internal', party: 'Betriebsrat', expectation: 'Transparenz' }, reviewDueAt: '2027-06-30' } as ScopeContextItem));
  expect(revised.items).toHaveLength(1);
  expect(revised.items[0]).toMatchObject({ itemId: draft.itemId, details: { expectation: 'Transparenz' }, reviewDueAt: '2027-06-30' });
  expect(Date.parse(first.savedAt)).toBeGreaterThan(Date.parse(scope.savedAt));
  expect(Date.parse(revised.savedAt)).toBeGreaterThan(Date.parse(first.savedAt));
  const after = value(await store.exportBackup());
  expect(JSON.parse(after).workspaceMeta[0].savedAt).toBe(revised.savedAt);
  expect(Date.parse(revised.savedAt)).toBeGreaterThan(Date.parse(metaBefore));
  expect(untouched(after)).toBe(untouched(before));

  store.close();
  const reopened = await open();
  expect(value(await reopened.listScopes())).toEqual([revised]);
  // Die Abgrenzung tritt neben die Kontexteinträge und lässt sie stehen.
  const withBoundary = value(await reopened.saveScopeBoundary(scope.scopeId, revised.savedAt, {
    organization: 'Verwaltung', processCoverage: '', infrastructure: '', externalParties: '', interfaces: '', exclusions: '',
    content: '', sourceLabel: '', sourceVersion: '', sourceIssuedAt: '', role: '', party: '',
  }));
  expect(withBoundary.items.map(item => item.category)).toEqual(['scope', 'stakeholder']);
  expect(withBoundary.items[1]).toEqual(revised.items[0]);
});

it('weist Konflikt, unbekannten Bereich, ungültige Einträge und Quota-Fehler ohne Teiländerung und ohne Text ab', async () => {
  const { store, scope } = await seeded();
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method => vi.spyOn(console, method));
  const saved = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, entry('policy', { content: SECRET })));
  const before = value(await store.exportBackup());
  const policy = saved.items[0];
  const cases: readonly (readonly [Promise<unknown>, string])[] = [
    [store.saveScopeItem(scope.scopeId, scope.savedAt, entry('roles', { content: SECRET })), 'WORKSPACE_SAVE_CONFLICT'],
    [store.saveScopeItem(crypto.randomUUID() as WorkspaceScope['scopeId'], saved.savedAt, entry('roles', { content: SECRET })), 'WORKSPACE_SCOPE_NOT_FOUND'],
    [store.saveScopeItem(scope.scopeId, saved.savedAt, entry('roles', { details: { role: SECRET, extra: SECRET } })), 'WORKSPACE_SCOPE_INVALID'],
    [store.saveScopeItem(scope.scopeId, saved.savedAt, { ...policy, category: 'roles' } as ScopeContextItem), 'WORKSPACE_SCOPE_INVALID'],
    [store.saveScopeItem(scope.scopeId, saved.savedAt, entry('scope' as ScopeContextItem['category'])), 'WORKSPACE_SCOPE_INVALID'],
    [store.saveScopeItem(scope.scopeId, saved.savedAt, entry('policy', { content: SECRET })), 'WORKSPACE_SCOPE_INVALID'],
  ];
  for (const [pending, code] of cases) {
    const result = await pending;
    expect(result).toMatchObject({ ok: false, diagnostic: { code } });
    expect(JSON.stringify(result)).not.toMatch(new RegExp(`${SECRET}|${scope.scopeId}|${policy.itemId}`));
  }
  const original = IDBObjectStore.prototype.put;
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    if (this.name === 'workspaceMeta') throw new DOMException(SECRET, 'QuotaExceededError');
    return original.apply(this, args);
  });
  const quota = await store.saveScopeItem(scope.scopeId, saved.savedAt, entry('roles', { content: SECRET }));
  put.mockRestore();
  expect(quota).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_QUOTA_EXCEEDED' } });
  expect(JSON.stringify(quota)).not.toContain(SECRET);
  expect(value(await store.exportBackup())).toBe(before);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(consoleSpies.flatMap(spy => spy.mock.calls)).toEqual([]);
  // Im Node-Lauf ohne DOM entfällt die Prüfung von Titel und URL.
  if (typeof globalThis.document !== 'undefined') expect(`${globalThis.document.title} ${globalThis.location.href}`).not.toContain(SECRET);
});

it('speichert die Kennzeichnung als Institutionsleitung an mehreren Rollen und weist fremde Werte ohne Änderung ab', async () => {
  const { store, scope } = await seeded();
  const lead = entry('roles', { details: { role: 'Behördenleitung', designation: 'institution-management' } });
  const deputy = entry('roles', { details: { role: 'Ständige Vertretung', designation: 'institution-management' } });
  const first = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, lead));
  const both = value(await store.saveScopeItem(scope.scopeId, first.savedAt, deputy));
  expect(both.items).toEqual([lead, deputy]);
  const before = value(await store.exportBackup());
  for (const details of [{ role: 'ISB', designation: 'institution' }, { role: 'ISB', designation: 'institution-management', extra: 'x' }]) {
    expect(await store.saveScopeItem(scope.scopeId, both.savedAt, entry('roles', { details }))).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
  }
  expect(value(await store.exportBackup())).toBe(before);
  store.close();
  const reopened = await open();
  expect(value(await reopened.listScopes())[0].items).toEqual([lead, deputy]);
});

it('ersetzt Singleton-Einträge über supersedes und lehnt fehlerhafte Verweise ab', async () => {
  const { store, scope } = await seeded();
  let current = scope;
  const save = async (item: ScopeContextItem) => {
    const result = await store.saveScopeItem(scope.scopeId, current.savedAt, item);
    if (result.ok) current = result.value;
    return result.ok ? 'ok' : result.diagnostic.code;
  };
  for (const category of ['policy', 'communication', 'document-control'] as const) {
    const first = entry(category);
    expect(await save(first)).toBe('ok');
    expect(await save(entry(category))).toBe('WORKSPACE_SCOPE_INVALID');
    expect(await save(entry(category, { supersedes: [first.itemId] }))).toBe('ok');
  }
  const roleA = entry('roles');
  const roleB = entry('roles', { supersedes: [roleA.itemId] });
  expect(await save(roleA)).toBe('ok');
  expect(await save(roleB)).toBe('ok');
  const policyId = current.items.find(item => item.category === 'policy')!.itemId;
  for (const invalid of [
    { ...roleA, supersedes: [roleB.itemId] },
    entry('roles', { supersedes: [policyId] }),
    { ...roleA, supersedes: [roleA.itemId] },
    entry('roles', { supersedes: [crypto.randomUUID()] }),
    { ...roleA, conflictsWith: [roleA.itemId] },
    entry('context', { conflictsWith: [crypto.randomUUID()] }),
  ]) expect(await save(invalid)).toBe('WORKSPACE_SCOPE_INVALID');
  expect(await save({ ...roleA, conflictsWith: [policyId] })).toBe('ok');
  expect(current.items).toHaveLength(8);

  // Dieselbe UUID in anderer Schreibweise überarbeitet den gespeicherten Eintrag und behält dessen Schreibweise.
  const context = entry('context', { itemId: 'abcdef01-0000-4000-8000-00000000000a' });
  expect(await save(context)).toBe('ok');
  expect(await save({ ...context, itemId: context.itemId.toUpperCase(), details: { influence: 'Markt' } } as ScopeContextItem)).toBe('ok');
  expect(current.items.filter(item => item.category === 'context')).toEqual([{ ...context, details: { influence: 'Markt' } }]);
  expect(await save(entry('context', { conflictsWith: [context.itemId, context.itemId.toUpperCase()] }))).toBe('WORKSPACE_SCOPE_INVALID');
});

it('transportiert die Einträge im Gesamt- und Verbundbackup und behält beim Verbund-Restore die Zieleinträge', async () => {
  const { store, scope, verbund } = await seeded();
  const withItems = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, entry('context', { details: { side: 'external', influence: 'Markt' } })));
  const saved = value(await store.saveScopeItem(scope.scopeId, withItems.savedAt, entry('compliance', { details: { kind: 'legal' }, source: { label: 'Kataster', issuedAt: '2026-11-01' } })));
  const whole = value(await store.exportBackup());
  const partition = value(await store.exportVerbundBackup(verbund.verbundId));
  expect(JSON.parse(whole).methodikScopes[0].items).toEqual(saved.items);
  expect(JSON.parse(partition).methodikScopes[0].items).toEqual(saved.items);

  // R2: Der vorhandene Zielbereich behält seine Einträge, die Datei liefert ihre nicht nach.
  const target = value(await store.saveScopeItem(scope.scopeId, saved.savedAt, entry('roles', { details: { role: 'ISB' } })));
  value(await store.restoreVerbundBackup(value(await store.previewRestoreVerbundBackup(bytes(partition)))));
  expect(value(await store.listScopes())[0].items).toEqual(target.items);

  value(await store.restoreBackup(value(await store.previewRestoreBackup(bytes(whole)))));
  expect(value(await store.listScopes())[0].items).toEqual(saved.items);

  // Eine zweite Zeile mit derselben UUID in anderer Schreibweise macht beide Bündel ungültig.
  const duplicate = (backup: string) => {
    const parsed = JSON.parse(backup);
    const [first] = parsed.methodikScopes[0].items;
    parsed.methodikScopes[0].items.push({ ...first, itemId: first.itemId.toUpperCase() });
    return bytes(JSON.stringify(parsed));
  };
  expect((await store.previewRestoreBackup(duplicate(whole))).ok).toBe(false);
  expect((await store.previewRestoreVerbundBackup(duplicate(partition))).ok).toBe(false);
});

it('speichert einen Prozessbezug nur auf einen Geschäftsprozess einer SSP im eigenen Anwendungsbereich', async () => {
  const { store, scope, verbund } = await seeded();
  const imported = await importClass2OscalDocument(new TextEncoder().encode(JSON.stringify(makeProcessCiaSsp('1.2.2'))), { trustClass: 'class-2-local-user' });
  if (!imported.ok) throw new Error(imported.diagnostic.code);
  const ssp = value(await store.addDocument(verbund.verbundId, imported.document));
  const catalog = value(await store.listDocuments(verbund.verbundId)).find(row => row.rootType === 'catalog')!;
  const other = value(await store.createScope('Fremd'));
  const foreign = value(await store.createVerbund('Fremdverbund', other));
  const foreignSsp = value(await store.addDocument(foreign.verbundId, imported.document));
  const processUuid = 'aaaaaaaa-0000-4000-8000-000000000002';
  const input = (process: Record<string, string>) => entry('leadership-input', { details: { purpose: 'process-protection', process } });
  let current = value(await store.listScopes()).find(row => row.scopeId === scope.scopeId)!;
  const before = value(await store.exportBackup());
  for (const process of [
    { verbundId: foreign.verbundId, sspLocalId: foreignSsp.localId, processUuid },
    { verbundId: verbund.verbundId, sspLocalId: foreignSsp.localId, processUuid },
    { verbundId: verbund.verbundId, sspLocalId: catalog.localId, processUuid },
    { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: crypto.randomUUID() },
    { verbundId: crypto.randomUUID(), sspLocalId: ssp.localId, processUuid },
  ]) expect(await store.saveScopeItem(scope.scopeId, current.savedAt, input(process), await stamps(store, process.sspLocalId))).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
  expect(value(await store.exportBackup())).toBe(before);
  // Ein neuer Bezug löst ohne Rücksicht auf die Schreibweise auf und wird mit den gespeicherten Schlüsseln geschrieben.
  const upper = { verbundId: verbund.verbundId.toUpperCase(), sspLocalId: ssp.localId.toUpperCase(), processUuid: processUuid.toUpperCase() };
  current = value(await store.saveScopeItem(scope.scopeId, current.savedAt, input(upper), await stamps(store, ssp.localId)));
  expect(current.items).toHaveLength(1);
  expect((current.items[0].details as { process: unknown }).process).toEqual({ verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid });

  // Fehlt das Ziel später, bleibt der unveränderte Bezug beim Überarbeiten erhalten; ein geänderter Bezug wird weiter geprüft.
  value(await store.deleteDocument(ssp.localId));
  const [kept] = current.items as ScopeContextItem[];
  current = value(await store.saveScopeItem(scope.scopeId, current.savedAt, { ...kept, content: 'Neuer Text' }));
  expect(current.items).toEqual([{ ...kept, content: 'Neuer Text' }]);
  const changed = { ...kept, details: { ...kept.details, process: { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: crypto.randomUUID() } } } as ScopeContextItem;
  expect(await store.saveScopeItem(scope.scopeId, current.savedAt, changed)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } });
  // Derselbe Bezug in anderer Schreibweise bleibt in der gespeicherten Form erhalten.
  const recased = { ...kept, content: 'Dritter Text', details: { ...kept.details, process: upper } } as ScopeContextItem;
  current = value(await store.saveScopeItem(scope.scopeId, current.savedAt, recased));
  expect(current.items).toEqual([{ ...kept, content: 'Dritter Text' }]);
});

it('löst Prozessbezüge ohne Schreibweise nur eindeutig auf und prüft die Zugehörigkeit exakt', async () => {
  const { store, scope, verbund } = await seeded();
  const imported = await importClass2OscalDocument(new TextEncoder().encode(JSON.stringify(makeProcessCiaSsp('1.2.2'))), { trustClass: 'class-2-local-user' });
  if (!imported.ok) throw new Error(imported.diagnostic.code);
  const ssp = value(await store.addDocument(verbund.verbundId, imported.document));
  // Feste `verbundId` mit mehreren Buchstaben, damit drei Schreibweisen existieren; dazu eine zweite Verbundzeile,
  // deren `verbundId` sich nur in der Schreibweise unterscheidet und der die SSP gehört.
  const ownId = 'abcdef01-0000-4000-8000-0000000000c1';
  const backup = JSON.parse(value(await store.exportBackup()).replaceAll(verbund.verbundId, ownId));
  const own = backup.verbuende.find((row: { verbundId: string }) => row.verbundId === ownId);
  const foreignId = ownId.toUpperCase();
  backup.verbuende.push({ ...own, verbundId: foreignId, name: 'Fremd', scopeId: undefined });
  for (const row of backup.documents) if (row.localId === ssp.localId) row.verbundId = foreignId;
  value(await store.restoreBackup(value(await store.previewRestoreBackup(bytes(JSON.stringify(backup))))));
  const [current] = value(await store.listScopes());
  const processUuid = 'aaaaaaaa-0000-4000-8000-000000000002';
  const expected = await stamps(store, ssp.localId);
  const save = (verbundId: string) => store.saveScopeItem(scope.scopeId, current.savedAt, entry('leadership-input', {
    details: { purpose: 'process-protection', process: { verbundId, sspLocalId: ssp.localId, processUuid } },
  }), expected);
  // Eigener Verbund exakt, SSP im anders geschriebenen Fremdverbund: abgelehnt.
  expect(await save(ownId)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
  // Dritte Schreibweise trifft beide Verbundzeilen: abgelehnt.
  const mixed = 'Abcdef01-0000-4000-8000-0000000000c1';
  expect(await save(mixed)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
});

it('lehnt einen Prozessbezug ab, dessen SSP-Schlüssel ohne Schreibweise mehrdeutig ist', async () => {
  const { store, scope, verbund } = await seeded();
  const imported = await importClass2OscalDocument(new TextEncoder().encode(JSON.stringify(makeProcessCiaSsp('1.2.2'))), { trustClass: 'class-2-local-user' });
  if (!imported.ok) throw new Error(imported.diagnostic.code);
  const ssp = value(await store.addDocument(verbund.verbundId, imported.document));
  // Feste `localId` mit mehreren Buchstaben und eine zweite SSP desselben Verbunds mit demselben Prozess, deren `localId`
  // sich nur in der Schreibweise unterscheidet.
  const sspId = 'abcdef01-0000-4000-8000-0000000000c2';
  const backup = JSON.parse(value(await store.exportBackup()).replaceAll(ssp.localId, sspId));
  const original = backup.documents.find((row: { localId: string }) => row.localId === sspId);
  // Eigene Root-UUID, damit die zweite SSP keinen mehrdeutigen Prozessbezug erzeugt.
  const copy = structuredClone(original);
  copy.source['system-security-plan'].uuid = 'abcdef01-0000-4000-8000-0000000000c3';
  backup.documents.push({ ...copy, localId: sspId.toUpperCase() });
  value(await store.restoreBackup(value(await store.previewRestoreBackup(bytes(JSON.stringify(backup))))));
  const [current] = value(await store.listScopes());
  const save = async (sspLocalId: string) => store.saveScopeItem(scope.scopeId, current.savedAt, entry('leadership-input', {
    details: { purpose: 'process-protection', process: { verbundId: verbund.verbundId, sspLocalId, processUuid: 'aaaaaaaa-0000-4000-8000-000000000002' } },
  }), await stamps(store, sspId));
  expect(await save('Abcdef01-0000-4000-8000-0000000000c2')).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } });
  const saved = value(await save(sspId));
  const [item] = saved.items as ScopeContextItem[];
  const withSsp = (sspLocalId: string, content: string) => ({ ...item, content, details: { ...item.details, process: { verbundId: verbund.verbundId, sspLocalId, processUuid: 'aaaaaaaa-0000-4000-8000-000000000002' } } }) as ScopeContextItem;
  // Der exakte Schlüssel der zweiten SSP ist ein Wechsel des Ziels, kein unveränderter Bezug.
  const second = value(await store.getDocument(sspId.toUpperCase() as LocalId))!;
  const switched = value(await store.saveScopeItem(scope.scopeId, saved.savedAt, withSsp(sspId.toUpperCase(), 'Zweite SSP'), { ...await stamps(store, sspId), savedAt: second.savedAt }));
  expect((switched.items[0].details as { process: { sspLocalId: string } }).process.sspLocalId).toBe(sspId.toUpperCase());
  // Fehlt das Ziel danach, bleibt der unveränderte Bezug erhalten; der exakte Schlüssel der vorhandenen ersten SSP wechselt zurück.
  value(await store.deleteDocument(sspId.toUpperCase() as LocalId));
  const kept = value(await store.saveScopeItem(scope.scopeId, switched.savedAt, withSsp(sspId.toUpperCase(), 'Ohne Ziel')));
  expect((kept.items[0].details as { process: { sspLocalId: string } }).process.sspLocalId).toBe(sspId.toUpperCase());
  const back = value(await store.saveScopeItem(scope.scopeId, kept.savedAt, withSsp(sspId, 'Zurück'), { ...await stamps(store, sspId), savedAt: value(await store.getDocument(sspId as LocalId))!.savedAt }));
  expect((back.items[0].details as { process: { sspLocalId: string } }).process.sspLocalId).toBe(sspId);
});
