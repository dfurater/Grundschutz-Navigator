import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { open, value } from '@/test/browser/workspaceStoreFixtures';
import { WORKSPACE_BACKUP_MAX_BYTES } from '@/domain/class2ImportLimits.mjs';

// Kleine Testbündel erreichen beide Grenzen ohne große Allokationen. Die echten Exportfunktionen prüfen den Rahmen mit.
vi.mock('@/domain/class2ImportLimits.mjs', async importOriginal => {
  const limits = await importOriginal<typeof import('@/domain/class2ImportLimits.mjs')>();
  return { ...limits, WORKSPACE_BACKUP_MAX_BYTES: 4096, CLASS_2_IMPORT_LIMITS: { ...limits.CLASS_2_IMPORT_LIMITS, maxNodes: 200 } };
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
    const current = value(await store.readMethodikDecision(subject, '2026-12-01'));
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
  const oversized = value(await store.createVerbund('ä'.repeat(WORKSPACE_BACKUP_MAX_BYTES / 2), { scopeId, savedAt: event.recordedAt }));
  const current = value(await store.listScopes())[0];
  const { verbundId, savedAt } = member!;
  expect(await append('Zu groß für ein Mitglied')).toMatchObject(limit);
  expect(await store.deleteVerbund(verbundId, { scope: current, savedAt })).toMatchObject(limit);
  value(await store.deleteVerbund(oversized.verbundId, { scope: current, savedAt: oversized.savedAt }));
  const updated = value(await store.listScopes())[0];
  value(await store.changeVerbundScope(verbundId, updated, null, savedAt));
  expect(JSON.parse(value(await store.exportBackup())).methodikDecisions).toEqual([event]);
});
