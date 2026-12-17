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

it('sperrt Belegänderungen einer ersetzten Fassung auch mit aktuellem Bereichsstempel', async () => {
  const scope = await readStore(store => store.createScope('Betrieb'));
  const entry = { itemId: crypto.randomUUID(), category: 'document-control', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  const { scopeId } = scope;
  const original = await readStore(store => store.saveScopeItem(scopeId, scope.savedAt, entry));
  const input = { title: 'Verfahren', sourceVersion: '1', target: { kind: 'external', locator: 'DMS' } } as const;
  const linked = await readStore(store => store.addScopeEvidence(scopeId, { savedAt: original.savedAt }, entry.itemId, input));
  const current = await readStore(store => store.saveScopeItem(scopeId, linked.savedAt, {
    ...entry, itemId: crypto.randomUUID(), supersedes: [entry.itemId.toUpperCase()],
  }));
  const id = current.evidence[0].evidenceId;
  const rejected = { ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } };
  const scopes = await readStore(async store => {
    expect(await store.addScopeEvidence(scopeId, { savedAt: current.savedAt }, entry.itemId, input, [id])).toMatchObject(rejected);
    expect(await store.assignScopeEvidence(scopeId, current.savedAt, entry.itemId, id, false)).toMatchObject(rejected);
    return store.listScopes();
  });
  expect(scopes).toEqual([current]);
});
