import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import * as workspaceJson from '@/domain/workspaceJson';
import { open, value } from '@/test/browser/workspaceStoreFixtures';
import { WORKSPACE_BACKUP_MAX_BYTES } from '@/domain/class2ImportLimits.mjs';

// Kleine Testbündel erreichen beide Grenzen ohne große Allokationen. Die echten Exportfunktionen prüfen den Rahmen mit.
vi.mock('@/domain/class2ImportLimits.mjs', async importOriginal => {
  const limits = await importOriginal<typeof import('@/domain/class2ImportLimits.mjs')>();
  return { ...limits, WORKSPACE_BACKUP_MAX_BYTES: 4096, CLASS_2_IMPORT_LIMITS: { ...limits.CLASS_2_IMPORT_LIMITS, maxNodes: 200 } };
});

vi.mock('@/adapters/workspaceBackup', async () => {
  const { processVerbundBackupBytes } = await import('@/adapters/workspaceBackupProcessing');
  return { parseVerbundBackup: processVerbundBackupBytes };
});

const limit = { ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_LIMIT_EXCEEDED' } };

async function setup(withMember: boolean) {
  const store = await open();
  const scope = value(await store.createScope('A'));
  const subject = { kind: 'scope', scopeId: scope.scopeId } as const;
  const roleItemId = crypto.randomUUID();
  const saved = value(await store.saveScopeItem(scope.scopeId, scope.savedAt, {
    category: 'roles', itemId: roleItemId, details: { role: 'Leitung' }, evidenceIds: [], conflictsWith: [], supersedes: [],
  }));
  const member = withMember ? value(await store.createVerbund('Verbund', saved)) : null;
  const append = async (reason: string) => {
    const current = value(await store.readMethodikStand(subject, '2026-12-01')).result;
    const hash = current.current!.hash;
    const savedAt = value(await store.listScopes()).find(row => row.scopeId === scope.scopeId)!.savedAt;
    return store.appendMethodikDecision({
      decision: 'approved', subject, roleItemId, boundHash: hash, party: 'A', reason, decidedAt: '2026-12-01T10:00:00Z',
    }, { savedAt, lastSequence: current.latest?.sequence ?? 0, hash });
  };
  return { store, append, member, scopeId: scope.scopeId };
}

it.each([true, false])('rollt eine nicht sicherbare Erweiterung der Kette zurück, mit Verbund %s', async withMember => {
  const { store, append, member } = await setup(withMember);
  value(await append('Gültig'));
  const before = value(await store.exportBackup());
  const partition = member && value(await store.exportVerbundBackup(member.verbundId));
  expect(await append('ä'.repeat(WORKSPACE_BACKUP_MAX_BYTES / 2))).toMatchObject(limit);
  expect(value(await store.exportBackup())).toBe(before);
  if (member) expect(value(await store.exportVerbundBackup(member.verbundId))).toBe(partition);
});

it('behält den verbundweisen Sicherungsweg bei überschrittener Gesamtgrenze', async () => {
  const { store, append, member } = await setup(true);
  for (let i = 0; i < 24; i++) value(await store.createScope('Weiterer Bereich ' + i));
  expect(await store.exportBackup()).toMatchObject(limit);
  const event = value(await append('Weiterhin sicherbar'));
  expect(JSON.parse(value(await store.exportVerbundBackup(member!.verbundId))).methodikDecisions).toEqual([event]);
});

it('weist bei überschrittener Gesamtgrenze eine Entscheidung ohne Mitglied atomar ab', async () => {
  const { store, append, scopeId } = await setup(false);
  for (let i = 0; i < 24; i++) value(await store.createScope('Weiterer Bereich ' + i));
  const before = value(await store.listScopes());
  expect(await store.exportBackup()).toMatchObject(limit);
  expect(await append('Klein')).toMatchObject(limit);
  expect(value(await store.listScopes())).toEqual(before);
  expect(value(await store.listMethodikDecisions(scopeId))).toEqual([]);
});

it('schützt die letzte Verbundsicherung beim Lösen, Wechseln und Löschen', async () => {
  const { store, append, member, scopeId } = await setup(true);
  const event = value(await append('Freigabe'));
  const other = value(await store.createScope('Ziel'));
  for (let i = 0; i < 24; i++) value(await store.createScope('Weiterer Bereich ' + i));
  const scope = { scopeId, savedAt: event.recordedAt };
  const { verbundId, savedAt } = member!;
  const before = value(await store.exportVerbundBackup(verbundId));
  expect(await store.changeVerbundScope(verbundId, scope, null, savedAt)).toMatchObject(limit);
  expect(await store.changeVerbundScope(verbundId, scope, other, savedAt)).toMatchObject(limit);
  expect(await store.deleteVerbund(verbundId, { scope, savedAt })).toMatchObject(limit);
  expect(value(await store.exportVerbundBackup(verbundId))).toBe(before);
  const second = value(await store.createVerbund('B', scope));
  const current = value(await store.listScopes()).find(row => row.scopeId === scopeId)!;
  value(await store.changeVerbundScope(verbundId, current, null, savedAt));
  expect(JSON.parse(value(await store.exportVerbundBackup(second.verbundId))).methodikDecisions).toEqual([event]);
});

it.each([true, false])('misst Rahmen, UTF-8 und Komma exakt bis auf ein Byte, mit Verbund %s', async withMember => {
  const { store, append, member } = await setup(withMember);
  const event = value(await append('Ä'));
  const size = (text: string) => new TextEncoder().encode(text).byteLength;
  const snapshot = async () => value(member ? await store.exportVerbundBackup(member.verbundId) : await store.exportBackup());
  const before = await snapshot();
  const remaining = WORKSPACE_BACKUP_MAX_BYTES - size(before) - 1 - size(JSON.stringify(event));
  const fits = 'Ä' + 'x'.repeat(remaining);
  expect(await append(fits + 'x')).toMatchObject(limit);
  expect(await snapshot()).toBe(before);
  value(await append(fits));
  expect(size(await snapshot())).toBe(WORKSPACE_BACKUP_MAX_BYTES);
});

it('erkennt den letzten sicherbaren Verbund auch neben einer übergroßen Partition', async () => {
  const { store, append, member, scopeId } = await setup(true);
  const event = value(await append('Gültig'));
  const second = value(await store.createVerbund('B', { scopeId, savedAt: event.recordedAt }));
  const current = value(await store.listScopes())[0];
  const oversized = value(await store.renameVerbund(second.verbundId, 'ä'.repeat(WORKSPACE_BACKUP_MAX_BYTES / 2), { scope: current, savedAt: second.savedAt }));
  const { verbundId, savedAt } = member!;
  expect(await append('Zu groß für ein Mitglied')).toMatchObject(limit);
  expect(await store.deleteVerbund(verbundId, { scope: current, savedAt })).toMatchObject(limit);
  value(await store.deleteVerbund(oversized.verbundId, { scope: current, savedAt: oversized.savedAt }));
  const updated = value(await store.listScopes())[0];
  value(await store.changeVerbundScope(verbundId, updated, null, savedAt));
  expect(JSON.parse(value(await store.exportBackup())).methodikDecisions).toEqual([event]);
});

it('erhält den Einzelexport bei zu großer Zielhistorie auf allen Zuordnungswegen', async () => {
  const { store, append, scopeId } = await setup(false);
  const event = value(await append('x'.repeat(1200)));
  const scope = { scopeId, savedAt: event.recordedAt };
  const small = value(await store.createVerbund('B'));
  const name = 'x'.repeat(2300);
  const member = value(await store.createVerbund(name));
  const before = value(await store.exportVerbundBackup(member.verbundId));
  expect(await store.assignVerbuende(scopeId, { scopeSavedAt: scope.savedAt, verbuende: [small, member] })).toMatchObject(limit);
  expect(await store.changeVerbundScope(member.verbundId, null, scope, member.savedAt)).toMatchObject(limit);
  expect(await store.createVerbund(name, scope)).toMatchObject(limit);
  expect(value(await store.listVerbuende())).toEqual(expect.arrayContaining([small, member]));
  expect(value(await store.listVerbuende())).toHaveLength(2);
  expect(value(await store.exportVerbundBackup(member.verbundId))).toBe(before);
  value(await store.changeVerbundScope(small.verbundId, null, scope, small.savedAt));
  expect(JSON.parse(value(await store.exportVerbundBackup(small.verbundId))).methodikDecisions).toEqual([event]);
});

it('meldet eine nicht gespeicherte Rücknahme und erlaubt die Wiederholung bei ausreichendem Budget', async () => {
  const { store, append, scopeId } = await setup(false);
  const event = value(await append('Freigabe'));
  const other = value(await store.createScope('x'.repeat(3000)));
  const subject = { kind: 'scope', scopeId } as const;
  const read = async () => value(await store.readMethodikStand(subject, '2026-12-01')).result;
  const expected = { savedAt: event.recordedAt, lastSequence: 1, hash: (await read()).current!.hash };
  const withdraw = () => store.appendMethodikDecision({
    decision: 'withdrawn', subject, roleItemId: event.role.itemId, withdraws: event.decisionId,
    reason: 'Korrektur', party: 'A', decidedAt: '2026-12-01T10:01:00Z',
  }, expected);
  expect(await withdraw()).toMatchObject(limit);
  expect(await read()).toMatchObject({ state: 'approved', latest: event });
  value(await store.renameScope(other.scopeId, 'B', other.savedAt));
  value(await withdraw());
  expect((await read()).state).toBe('withdrawn');
});

it('misst jede gemeinsame Erklärung auch bei mehreren Mitgliedern nur einmal', async () => {
  const { store, append, scopeId } = await setup(true);
  const event = value(await append('Gültig'));
  value(await store.createVerbund('B', { scopeId, savedAt: event.recordedAt }));
  const serialize = vi.spyOn(workspaceJson, 'serializeWorkspaceJson');
  const next = value(await append('Erneuert'));
  const ids = serialize.mock.calls.flatMap(([row]) =>
    row && typeof row === 'object' && 'decisionId' in row ? [row.decisionId] : []);
  expect(ids.sort()).toEqual([event.decisionId, next.decisionId].sort());
});

it('rollt einen R2-Beitritt mit zu großer beibehaltener Zielhistorie zurück', async () => {
  const { store, append, member, scopeId } = await setup(true);
  const incoming = JSON.parse(value(await store.exportVerbundBackup(member!.verbundId)));
  incoming.verbuende[0].verbundId = crypto.randomUUID();
  incoming.verbuende[0].name = 'x'.repeat(2300);
  value(await append('x'.repeat(1200)));
  const before = value(await store.exportBackup());
  const preview = value(await store.previewRestoreVerbundBackup(new TextEncoder().encode(JSON.stringify(incoming))));
  expect(preview.scope).toMatchObject({ kind: 'kept', assigns: true, current: { scopeId } });
  expect(await store.restoreVerbundBackup(preview)).toMatchObject(limit);
  expect(value(await store.exportBackup())).toBe(before);
});
