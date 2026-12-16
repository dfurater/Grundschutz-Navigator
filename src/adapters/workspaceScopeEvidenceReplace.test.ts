import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

afterEach(async () => { await resetWorkspace(); });

const ITEM = {
  itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'document-control', details: {},
  evidenceIds: [], conflictsWith: [], supersedes: [],
} satisfies ScopeContextItem;
const external = (title: string) => ({ title, sourceVersion: 'v1', target: { kind: 'external' as const, locator: `DMS / ${title}` } });

async function seeded() {
  return readStore(async store => {
    const created = await store.createScope('Netzbetrieb');
    if (!created.ok) return created;
    const saved = await store.saveScopeItem(created.value.scopeId, created.value.savedAt, ITEM);
    if (!saved.ok) return saved;
    const first = await store.addScopeEvidence(saved.value.scopeId, { savedAt: saved.value.savedAt }, ITEM.itemId, external('A'));
    if (!first.ok) return first;
    return store.addScopeEvidence(first.value.scopeId, { savedAt: first.value.savedAt }, ITEM.itemId, external('B'));
  });
}
const idsOf = (scope: Awaited<ReturnType<typeof seeded>>) => scope.items.find(row => row.itemId === ITEM.itemId)!.evidenceIds;
const idOf = (scope: Awaited<ReturnType<typeof seeded>>, title: string) => scope.evidence.find(row => row.title === title)!.evidenceId;

it('ersetzt beim Anlegen eines Belegs die genannten Zuordnungen in derselben Transaktion', async () => {
  const scope = await seeded();
  const [a, b] = [idOf(scope, 'A'), idOf(scope, 'B')];
  const written = await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, ITEM.itemId, external('C'), [a.toUpperCase()]));
  expect(idsOf(written)).toEqual([b, idOf(written, 'C')]);
  // Der ersetzte Beleg bleibt im Belegindex; nur die Zuordnung entfällt.
  expect(written.evidence.map(row => row.title)).toEqual(['A', 'B', 'C']);
});

it('ersetzt beim Zuordnen eines vorhandenen Belegs die genannten Zuordnungen', async () => {
  const scope = await seeded();
  const [a, b] = [idOf(scope, 'A'), idOf(scope, 'B')];
  const removed = await readStore(store => store.assignScopeEvidence(scope.scopeId, scope.savedAt, ITEM.itemId, a, false));
  const written = await readStore(store => store.assignScopeEvidence(removed.scopeId, removed.savedAt, ITEM.itemId, a, true, undefined, [b]));
  expect(idsOf(written)).toEqual([a]);
});

it('lässt bei einem Konflikt neue und bisherige Zuordnungen unverändert', async () => {
  const scope = await seeded();
  const before = idsOf(scope);
  const result = await readStore(async store => {
    const failed = await store.addScopeEvidence(scope.scopeId, { savedAt: '2000-01-01T00:00:00.000Z' }, ITEM.itemId, external('C'), before);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.diagnostic.code).toBe('WORKSPACE_SAVE_CONFLICT');
    return store.listScopes();
  });
  const stored = result.find(row => row.scopeId === scope.scopeId)!;
  expect(idsOf(stored)).toEqual(before);
  expect(stored.evidence).toHaveLength(2);
});
