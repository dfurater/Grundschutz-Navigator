// Überprüfungen der Risikobetrachtung (GSPP-739): Transport im Gesamt- und Verbundbackup, R2 und Ablehnung verletzter Bündel.
import { expect, it } from 'vitest';
import type { WorkspaceStore } from '@/adapters/workspaceStore';
import type { RiskChange, RiskReview } from '@/domain/riskReviews';
import type { ScopeId } from '@/domain/workspaceModel';
import { open, value } from '@/test/browser/workspaceStoreFixtures';

const bytes = (text: string) => new TextEncoder().encode(text);
const scopeOf = async (store: WorkspaceStore, scopeId: ScopeId) => value(await store.listScopes()).find(row => row.scopeId === scopeId)!;
const address = { rootUuid: crypto.randomUUID(), resultUuid: null, riskUuid: crypto.randomUUID(), logEntryUuid: crypto.randomUUID() };

function change(): RiskChange {
  return {
    changeId: crypto.randomUUID(), occurredAt: '2026-10-15T09:00:00+02:00', type: 'planned-material-change', description: 'Umzug',
    source: { label: 'Änderungsantrag' }, responsibility: { role: 'ISB', party: 'Stabsstelle' },
  };
}
function review(coveredChanges: string[]): RiskReview {
  return {
    reviewId: crypto.randomUUID(), reviewedAt: '2026-11-01T00:30:00+01:00', responsibility: { role: 'ISB', party: 'Stabsstelle' },
    description: 'keine neuen Risiken identifiziert', frameworkItemId: null, frameworkDigest: null, coveredChanges, riskReviews: [address],
  };
}

it('transportiert beide Listen im Gesamt- und Verbundbackup, behält beim Verbund-Restore die Zielliste (R2) und lehnt verletzte Bündel ab', async () => {
  const store = await open();
  const created = value(await store.createScope('Bereich'));
  const verbund = value(await store.createVerbund('VA', created));
  const anlass = change();
  const changed = value(await store.addRiskRecord(created.scopeId, (await scopeOf(store, created.scopeId)).savedAt, { change: anlass }));
  const saved = value(await store.addRiskRecord(created.scopeId, changed.savedAt, { review: review([anlass.changeId]) }));
  const whole = value(await store.exportBackup());
  const partition = value(await store.exportVerbundBackup(verbund.verbundId));
  for (const file of [whole, partition]) {
    expect(JSON.parse(file).methodikScopes[0]).toMatchObject({ riskReviews: saved.riskReviews, riskChanges: saved.riskChanges });
  }

  // R2: Der vorhandene Zielbereich behält seine eigenen Listen.
  const target = value(await store.addRiskRecord(saved.scopeId, saved.savedAt, { change: change() }));
  value(await store.restoreVerbundBackup(value(await store.previewRestoreVerbundBackup(bytes(partition)))));
  expect(await scopeOf(store, saved.scopeId)).toMatchObject({ riskReviews: target.riskReviews, riskChanges: target.riskChanges });
  value(await store.restoreBackup(value(await store.previewRestoreBackup(bytes(whole)))));
  expect(await scopeOf(store, saved.scopeId)).toMatchObject({ riskReviews: saved.riskReviews, riskChanges: saved.riskChanges });

  type Mutable<T> = { -readonly [K in keyof T]: T[K] };
  const mutations: ((scope: { riskReviews: Mutable<RiskReview>[]; riskChanges: RiskChange[] }) => void)[] = [
    scope => { scope.riskChanges.push({ ...scope.riskChanges[0] }); },
    scope => { scope.riskReviews[0].coveredChanges = [crypto.randomUUID()]; },
    scope => { scope.riskReviews[0].reviewedAt = '2026-11-01T00:30:00'; },
    scope => { scope.riskReviews[0].description = ' '; },
    scope => { (scope as Record<string, unknown>).riskChanges = null; },
  ];
  const variants = (text: string) => mutations.map(mutate => {
    const copy = JSON.parse(text);
    mutate(copy.methodikScopes[0]);
    return bytes(JSON.stringify(copy));
  });
  for (const file of variants(whole)) expect((await store.previewRestoreBackup(file)).ok).toBe(false);
  for (const file of variants(partition)) expect((await store.previewRestoreVerbundBackup(file)).ok).toBe(false);
});
