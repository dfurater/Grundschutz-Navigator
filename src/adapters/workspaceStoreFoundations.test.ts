import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { emptyRiskFramework } from '@/domain/riskFramework';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

afterEach(async () => { await resetWorkspace(); });

it('ersetzt nur den aktiven Rahmen und entfernt beide Konfliktkanten in derselben Transaktion', async () => {
  const created = await readStore(store => store.createScope('Leitstelle'));
  const peer = { itemId: crypto.randomUUID(), category: 'leadership-input', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  const frame = { ...peer, itemId: crypto.randomUUID(), details: { purpose: 'other', riskFramework: emptyRiskFramework() },
    conflictsWith: [peer.itemId], reviewDueAt: '2026-11-27' } satisfies ScopeContextItem;
  const { scopeId } = created;
  const one = await readStore(store => store.saveScopeItem(scopeId, created.savedAt, peer));
  const two = await readStore(store => store.saveScopeItem(scopeId, one.savedAt, frame));
  expect(two.items[1]).toMatchObject({ conflictsWith: [peer.itemId], reviewDueAt: '2026-11-27' });
  const both = await readStore(store => store.saveScopeItem(scopeId, two.savedAt, { ...peer, conflictsWith: [frame.itemId] }));
  const cleared = await readStore(store => store.saveScopeItem(scopeId, both.savedAt, { ...peer, itemId: frame.itemId, details: frame.details }));
  expect(cleared.items.map(row => row.conflictsWith)).toEqual([[], []]);
  expect(cleared.items[1]).not.toHaveProperty('reviewDueAt');
  const next = { ...frame, itemId: crypto.randomUUID() };
  const saved = await readStore(async store => {
    const wrong = await store.saveScopeItem(scopeId, cleared.savedAt, { ...next, supersedes: [peer.itemId] });
    expect(wrong).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_RISK_FRAMEWORK_EXISTS' } });
    return store.saveScopeItem(scopeId, cleared.savedAt, { ...next, supersedes: [frame.itemId] });
  });
  expect(saved.items[2]).toMatchObject({ itemId: next.itemId, supersedes: [frame.itemId] });
});
