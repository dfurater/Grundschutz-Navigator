import Dexie from 'dexie';
import { expect, it, vi } from 'vitest';
import { WORKSPACE_DATABASE_NAME, WORKSPACE_SCHEMA_V12, WorkspaceStore } from '@/adapters/workspaceStore';
import { open, value } from '@/test/browser/workspaceStoreFixtures';
import { evaluateMethodikDecision, methodikHash } from '@/domain/methodikDecision';
import { riskFrameworkDigest } from '@/domain/riskReviews';
import { emptyRiskFramework } from '@/domain/riskFramework';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';
import { restoreVerbundBackup, restoreWorkspaceBackup } from '@/test/restoreWorkspaceBackup';

const scopeId = crypto.randomUUID() as ScopeId;
const subject = { scopeId, kind: 'scope' } as const;
const stamp = '2026-12-01T10:00:00.000Z';
const day = '2026-12-02';
const lists = () => ({ evidenceIds: [], supersedes: [], conflictsWith: [] });
const role = { ...lists(), itemId: crypto.randomUUID(), category: 'roles', details: { role: 'Leitung' } } as const;
const marked = { ...role, ...lists(), itemId: crypto.randomUUID(), details: { role: 'Direktion', designation: 'institution-management' } } as const;
const evidence = { evidenceId: crypto.randomUUID(), title: 'Verfahren', sourceVersion: '1', recordedAt: stamp, target: { kind: 'external', locator: 'Akte 1' } } as const;
const initial: WorkspaceScope = {
  scopeId, name: 'Bereich', createdAt: stamp, savedAt: stamp, evidence: [evidence],
  items: [role, marked, {
    ...lists(), itemId: crypto.randomUUID(), category: 'leadership-input', evidenceIds: [evidence.evidenceId],
    details: { purpose: 'other', subjectTitle: 'Risikorahmen', riskFramework: emptyRiskFramework() },
  }],
};
const bytes = (text: string) => new TextEncoder().encode(text);
const conflict = { ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } };
const invalid = { ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } };
let store: WorkspaceStore;

const changeId = crypto.randomUUID();
const responsibility = { role: 'ISB', party: 'Stabsstelle' };
const riskData = {
  riskChanges: [{ changeId, occurredAt: stamp, type: 'planned-material-change', description: 'Umzug', source: { label: 'Antrag' }, responsibility }],
  riskReviews: [{
    reviewId: crypto.randomUUID(), reviewedAt: stamp, responsibility: { ...responsibility }, description: 'Geprüft',
    frameworkItemId: initial.items[2].itemId, frameworkDigest: riskFrameworkDigest(emptyRiskFramework()), coveredChanges: [changeId],
    riskReviews: [{ rootUuid: crypto.randomUUID(), resultUuid: null, riskUuid: crypto.randomUUID(), logEntryUuid: crypto.randomUUID() }],
  }],
} as const;

async function seed(version: 11 | 12) {
  const db = new Dexie(WORKSPACE_DATABASE_NAME);
  db.version(version).stores(WORKSPACE_SCHEMA_V12);
  await db.open();
  try {
    expect(db.tables.map(table => table.name)).not.toContain('methodikDecisions');
    await db.table('workspaceMeta').add({ id: 'workspace', databaseId: crypto.randomUUID(), storageSchemaVersion: version, createdAt: stamp, savedAt: stamp });
    await db.table('methodikScopes').add(version === 11 ? initial : { ...initial, ...riskData });
  } finally { db.close(); }
  store = await open();
}

async function read() { return value(await store.readMethodikDecision(subject, day)); }
async function scope() { return value(await store.listScopes()).find(row => row.scopeId === scopeId)!; }
async function prepare(id = scopeId) {
  const target = { scopeId: id, kind: 'scope' } as const;
  const current = value(await store.readMethodikDecision(target, day));
  const hash = current.current!.hash;
  const savedAt = value(await store.listScopes()).find(row => row.scopeId === id)!.savedAt;
  return {
    input: { subject: target, roleItemId: role.itemId, party: 'Person A', reason: 'Geprüft', decidedAt: stamp, decision: 'approved', boundHash: hash } as const,
    expected: { savedAt, lastSequence: current.latest?.sequence ?? 0, hash },
  };
}
async function approve(id = scopeId) {
  const { input, expected } = await prepare(id);
  return value(await store.appendMethodikDecision(input, expected));
}

it.each([11, 12] as const)('migriert v%i mit allen Bereichsdaten und leerem Entscheidungsstore', async version => {
  await seed(version);
  expect(await scope()).toStrictEqual(version === 11 ? initial : { ...initial, ...riskData });
  expect(value(await store.listMethodikDecisions(scopeId))).toEqual([]);
  expect((await read()).state).toBe('none');
});

it('schreibt nur einmal je Stand und Sequenz und verwirft abweichende Vergleichswerte atomar', async () => {
  await seed(12);
  const { input, expected } = await prepare();
  const before = value(await store.exportBackup());
  for (const patch of [{ savedAt: '' }, { lastSequence: 1 }, { hash: 'abweichend' }]) {
    expect(await store.appendMethodikDecision(input, { ...expected, ...patch })).toMatchObject(conflict);
  }
  expect(await store.appendMethodikDecision({ ...input, boundHash: 'abweichend' }, expected)).toMatchObject(conflict);
  expect(await store.appendMethodikDecision({ ...input, roleItemId: initial.items[2].itemId }, expected)).toMatchObject(invalid);
  expect(value(await store.exportBackup())).toBe(before);
  const second = value(await WorkspaceStore.open());
  try {
    const results = await Promise.all([store, second].map(db => db.appendMethodikDecision(input, expected)));
    expect(results.filter(result => !result.ok)).toMatchObject([conflict]);
    expect(value(await second.listMethodikDecisions(scopeId))).toHaveLength(1);
  } finally { second.close(); }
});

it('lässt eine spätere Kennzeichnung nur den Rollenbefund ändern', async () => {
  await seed(12);
  const event = await approve();
  const before = await read();
  expect(before.roleFinding).toBe('Rolle nicht als Institutionsleitung gekennzeichnet');
  value(await store.saveScopeItem(scopeId, (await scope()).savedAt, { ...marked, itemId: role.itemId }));
  expect(await read()).toStrictEqual({ ...before, roleFinding: undefined });
  expect(value(await store.listMethodikDecisions(scopeId))).toStrictEqual([event]);
});

it('vergleicht ohne Rücknahme nach AK 4 den exakten Inhalt und behält die ursprüngliche Erklärung', async () => {
  await seed(12);
  const event = await approve();
  const changed = value(await store.renameScope(scopeId, 'Abweichend', (await scope()).savedAt));
  expect((await read()).state).toBe('stale');
  value(await store.renameScope(scopeId, initial.name, changed.savedAt));
  expect(await read()).toMatchObject({ state: 'approved', latest: event });
  expect(value(await store.listMethodikDecisions(scopeId))).toStrictEqual([event]);
});

it('hält die Rücknahme auch nach Rückkehr zum exakt gebundenen Inhalt fest', async () => {
  await seed(12);
  const event = await approve();
  const original = (await read()).current;
  value(await store.renameScope(scopeId, 'Anderer Name', (await scope()).savedAt));
  expect(await read()).toMatchObject({ state: 'stale', causes: ['Freigabe überholt'] });
  const { expected } = await prepare();
  const withdrawal = value(await store.appendMethodikDecision({
    subject, reason: 'Entfällt', party: 'Person A', decidedAt: stamp, decision: 'withdrawn', withdraws: event.decisionId, roleItemId: role.itemId,
  }, expected));
  value(await store.renameScope(scopeId, initial.name, (await scope()).savedAt));
  expect(await read()).toMatchObject({ state: 'withdrawn', latest: withdrawal, current: original });
});

it('erhält die erklärte Rolle nach Ersetzung und nimmt ausschließlich die aktuelle Freigabe zurück', async () => {
  await seed(12);
  const approval = await approve();
  expect(await read()).toMatchObject({ state: 'approved', latest: approval, roleFinding: 'Rolle nicht als Institutionsleitung gekennzeichnet' });
  value(await store.saveScopeItem(scopeId, (await scope()).savedAt, { ...role, itemId: crypto.randomUUID(), supersedes: [role.itemId] }));
  expect(await read()).toMatchObject({ state: 'approved', latest: { role: { title: 'Leitung' } }, roleFinding: 'Rolle nicht mehr in den Grundlagen' });
  const { input, expected } = await prepare();
  expect(await store.appendMethodikDecision(input, expected)).toMatchObject(invalid);
  const latest = value(await store.appendMethodikDecision({ ...input, roleItemId: marked.itemId }, expected));
  expect(await read()).toMatchObject({ state: 'approved', latest, roleFinding: undefined });
  const withdrawal = { subject, reason: 'Korrektur', decidedAt: stamp, party: 'Person B', roleItemId: marked.itemId, decision: 'withdrawn' } as const;
  const next = (await prepare()).expected;
  expect(await store.appendMethodikDecision({ ...withdrawal, withdraws: approval.decisionId }, next)).toMatchObject(conflict);
  value(await store.appendMethodikDecision({ ...withdrawal, withdraws: latest.decisionId }, next));
  expect(await read()).toMatchObject({ state: 'withdrawn' });
});

it('löscht nur die zugehörige Kette und stellt im Gesamtbackup alle Zeiten und Hashes wieder her', async () => {
  await seed(12);
  const second = value(await store.createScope('Zweiter Bereich'));
  value(await store.saveScopeItem(second.scopeId, second.savedAt, role));
  const first = await approve();
  const other = await approve(second.scopeId);
  const backup = value(await store.exportBackup());
  expect(await store.deleteScope(scopeId, { scopeSavedAt: stamp, verbuende: [] }, 'delete-scope')).toMatchObject(conflict);
  value(await store.deleteScope(scopeId, { scopeSavedAt: (await scope()).savedAt, verbuende: [] }, 'delete-scope'));
  expect(value(await store.listMethodikDecisions(scopeId))).toEqual([]);
  expect(value(await store.listMethodikDecisions(second.scopeId))).toEqual([other]);
  await approve(second.scopeId);
  value(await restoreWorkspaceBackup(store, bytes(backup)));
  expect(value(await store.listMethodikDecisions(scopeId))).toEqual([first]);
  expect(value(await store.listMethodikDecisions(second.scopeId))).toEqual([other]);
  expect(await scope()).toMatchObject({ items: initial.items, ...riskData });
});

it('übernimmt unter R2 nur beim Anlegen die Dateikette und wertet eine geänderte Mitgliedschaft neu aus', async () => {
  await seed(12);
  const empty = value(await store.exportBackup());
  const member = value(await store.createVerbund('Verbund', initial));
  const fileRow = await approve();
  const partition = value(await store.exportVerbundBackup(member.verbundId));
  const file = JSON.parse(partition);
  expect(file.methodikDecisions).toEqual([fileRow]);
  const foreign = crypto.randomUUID();
  for (const bad of [[{ ...fileRow, extra: true }], [{ ...fileRow, scopeId: foreign, subject: { ...subject, scopeId: foreign } }], [fileRow, fileRow], null]) {
    expect(await store.previewRestoreVerbundBackup(bytes(JSON.stringify({ ...file, methodikDecisions: bad })))).toMatchObject({ ok: false });
  }
  value(await restoreWorkspaceBackup(store, bytes(empty)));
  const kept = await approve();
  value(await restoreVerbundBackup(store, bytes(partition)));
  expect(await read()).toMatchObject({ state: 'stale', latest: kept });
  expect(value(await store.listMethodikDecisions(scopeId))).toEqual([kept]);
  value(await restoreWorkspaceBackup(store, bytes(empty)));
  value(await store.deleteScope(scopeId, { scopeSavedAt: (await scope()).savedAt, verbuende: [] }, 'delete-scope'));
  value(await restoreVerbundBackup(store, bytes(partition)));
  expect(await scope()).toMatchObject({ items: initial.items, ...riskData });
  expect(await read()).toMatchObject({ state: 'approved', latest: fileRow });
});

it('bewahrt beim Teil-Restore aus zwei Verbünden die Historie und erkennt die fehlende Grundlage', async () => {
  await seed(12);
  const empty = value(await store.exportBackup());
  const first = value(await store.createVerbund('A', initial));
  value(await store.createVerbund('B', await scope()));
  const approval = await approve();
  const order = { kind: 'process-order', scopeId } as const;
  const processes = [1, 2].map(priority => ({
    processUuid: crypto.randomUUID(), priority,
    descriptions: [{ sspUuid: crypto.randomUUID(), approvalUuid: crypto.randomUUID(), contentHash: 'process-cia/3:sha-256:' + 'a'.repeat(64) }],
  })).sort((a, b) => a.processUuid.localeCompare(b.processUuid));
  const projection = { subject: order, processes };
  const orderRow = { ...approval, subject: order, decisionId: crypto.randomUUID(), projection, boundHash: await methodikHash(projection) };
  // Reihenfolgeentscheidungen kommen über das Bündel. Der lokale Writer erfasst nur seine vier Gegenstandsarten.
  const full = JSON.parse(value(await store.exportBackup()));
  full.methodikDecisions.push(orderRow);
  value(await restoreWorkspaceBackup(store, bytes(JSON.stringify(full))));
  const part = value(await store.exportVerbundBackup(first.verbundId));
  value(await restoreWorkspaceBackup(store, bytes(empty)));
  value(await store.deleteScope(scopeId, { scopeSavedAt: (await scope()).savedAt, verbuende: [] }, 'delete-scope'));
  const preview = value(await store.previewRestore(bytes(part)));
  if (preview.kind !== 'verbund') throw new Error('Verbundvorschau erwartet');
  value(await store.restoreVerbundBackup(preview));
  expect(await read()).toMatchObject({ state: 'stale', latest: approval });
  const rows = value(await store.listMethodikDecisions(scopeId)).filter(row => row.subject.kind === 'process-order');
  expect(rows).toEqual([orderRow]);
  const partial = { subject: order, processes: processes.slice(0, 1) };
  const current = { hash: await methodikHash(partial), projection: partial };
  expect(evaluateMethodikDecision(await scope(), order, rows, current, day)).toMatchObject({ state: 'stale', causes: ['Freigabe überholt'] });
});

it('verwirft Kollisionen mit fremden Entscheidungs-IDs vor der Wiederherstellung', async () => {
  await seed(12);
  const member = value(await store.createVerbund('Verbund', initial));
  await approve();
  const file = JSON.parse(value(await store.exportVerbundBackup(member.verbundId)));
  // Das Originalbündel bleibt fachlich unverändert. Nur die ID kollidiert mit der neuen Entscheidung.
  value(await store.deleteScope(scopeId, {
    scopeSavedAt: (await scope()).savedAt, verbuende: [{ verbundId: member.verbundId, savedAt: member.savedAt }],
  }, 'delete-scope'));
  value(await store.deleteVerbund(member.verbundId));
  const other = value(await store.createScope('Weiterer Bereich'));
  value(await store.saveScopeItem(other.scopeId, other.savedAt, role));
  const existing = await approve(other.scopeId);
  const control = value(await store.previewRestoreVerbundBackup(bytes(JSON.stringify(file))));
  expect(control.scope.kind).toBe('created');
  file.methodikDecisions[0].decisionId = existing.decisionId.toUpperCase();
  const before = value(await store.exportBackup());
  expect(await store.previewRestoreVerbundBackup(bytes(JSON.stringify(file)))).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_CONFLICT' } });
  expect(value(await store.exportBackup())).toBe(before);
});

function diagnosticText(data: unknown) {
  return JSON.stringify(data, (_key, value: unknown) => {
    if (value instanceof Error || value instanceof DOMException) {
      return { ...value, name: value.name, message: value.message, stack: value.stack, cause: value.cause };
    }
    return value;
  });
}

it('erfasst auch nicht aufzählbare Fehlermeldungen im Protokolltest', () => {
  expect(diagnosticText([new Error('Fehlertext')])).toContain('Fehlertext');
  expect(diagnosticText(new DOMException('DOM-Text'))).toContain('DOM-Text');
});

it('schützt die Gesamtvorschau und hält Partei und Begründung aus Diagnose, Netz und Protokoll heraus', async () => {
  await seed(12);
  const preview = value(await store.previewRestoreBackup(bytes(value(await store.exportBackup()))));
  const { input, expected } = await prepare();
  const secret = 'DECISION_PRIVATE_SENTINEL';
  const network = vi.spyOn(globalThis, 'fetch');
  const logs = (['info', 'log', 'error', 'warn', 'debug'] as const).map(key => vi.spyOn(console, key));
  const declaration = { ...input, party: secret, reason: secret };
  value(await store.appendMethodikDecision(declaration, expected));
  const failure = await store.appendMethodikDecision(declaration, expected);
  expect(failure).toMatchObject(conflict);
  expect(await store.restoreBackup(preview)).toMatchObject(conflict);
  expect(await read()).toMatchObject({ state: 'approved', latest: { party: secret, reason: secret } });
  expect(network).not.toHaveBeenCalled();
  expect(diagnosticText([failure, ...logs.map(log => log.mock.calls)])).not.toContain(secret);
  if (typeof document !== 'undefined') expect(document.title + document.URL).not.toContain(secret);
});

it('weist bei v13 die fehlende Entscheidungsliste auf beiden Vorschauwegen vor jeder Änderung zurück', async () => {
  await seed(12);
  await approve();
  const before = value(await store.exportBackup());
  const file = JSON.parse(before);
  delete file.methodikDecisions;
  for (const method of ['previewRestoreBackup', 'previewRestore'] as const) {
    expect(await store[method](bytes(JSON.stringify(file)))).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_INVALID' } });
    expect(value(await store.exportBackup())).toBe(before);
  }
});

it.each(['previewRestoreBackup', 'previewRestore'] as const)('liest v12-Backups mit Risikodaten und ohne Entscheidungsfeld über %s', async method => {
  await seed(12);
  const member = value(await store.createVerbund('Verbund', initial));
  const legacy = (text: string) => {
    const file = JSON.parse(text);
    delete file.methodikDecisions;
    file.storageSchemaVersion = 12;
    if (file.workspaceMeta) file.workspaceMeta[0].storageSchemaVersion = 12;
    return bytes(JSON.stringify(file));
  };
  const full = legacy(value(await store.exportBackup()));
  const part = legacy(value(await store.exportVerbundBackup(member.verbundId)));
  const kept = await approve();
  value(await restoreVerbundBackup(store, part));
  expect((await read()).latest).toEqual(kept);
  const preview = value(await store[method](full));
  if (preview.kind !== 'workspace') throw new Error('Gesamtvorschau erwartet');
  expect(preview.backup.methodikDecisions).toEqual([]);
  expect(preview.counts.methodikDecisions).toEqual({ file: 0, target: 1 });
  value(await store.restoreBackup(preview));
  expect(await scope()).toMatchObject(riskData);
  expect((await read()).state).toBe('none');
});
