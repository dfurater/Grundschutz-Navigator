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
