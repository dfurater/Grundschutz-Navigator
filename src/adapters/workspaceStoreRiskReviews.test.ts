import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { emptyRiskFramework } from '@/domain/riskFramework';
import { riskFrameworkDigest, type RiskChange, type RiskReview } from '@/domain/riskReviews';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { readStore, resetWorkspace, value } from '@/test/workspaceAreaFixture';

afterEach(async () => { await resetWorkspace(); });

const rejected = (code: string) => ({ ok: false, diagnostic: { code } });
const results = makeSchemaValidOscalDocument('assessment-results', '1.2.2') as { 'assessment-results': { uuid: string; results: Record<string, unknown>[] } };
const [result] = results['assessment-results'].results;
const address = { rootUuid: results['assessment-results'].uuid, resultUuid: result.uuid as string, riskUuid: '99999999-9999-4999-8999-999999999901', logEntryUuid: '99999999-9999-4999-8999-999999999902' };
result.risks = [{ uuid: address.riskUuid, title: 'Ausfall', description: 'Ausfall', statement: 'Ausfall', status: 'open',
  'risk-log': { entries: [{ uuid: address.logEntryUuid, title: 'Bewertet', start: '2026-10-02T00:00:00Z' }] } }];

function change(): RiskChange {
  return {
    changeId: crypto.randomUUID(), occurredAt: '2026-10-15T09:00:00+02:00', type: 'occurred-material-change', description: ' Umzug ',
    source: { label: 'Änderungsantrag' }, responsibility: { role: 'ISB', party: 'Stabsstelle' },
  };
}
function review(frameworkItemId: string | null, extra: Partial<RiskReview> = {}): RiskReview {
  return {
    reviewId: crypto.randomUUID(), reviewedAt: '2026-11-01T00:30:00+01:00', responsibility: { role: 'ISB', party: 'Stabsstelle' },
    description: 'keine neuen Risiken identifiziert; Suchumfang: alle Prozesse des Anwendungsbereichs', frameworkItemId,
    frameworkDigest: frameworkItemId === null ? null : riskFrameworkDigest(emptyRiskFramework()), coveredChanges: [], riskReviews: [], ...extra,
  };
}

it('speichert Prüfbeleg und Änderungsanlass unter CAS, lehnt Dubletten und unbekannte Bezüge ohne Teiländerung ab', async () => {
  const created = await readStore(store => store.createScope('Leitstelle'));
  const { scopeId } = created;
  const frame = { itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'other', riskFramework: emptyRiskFramework() },
    evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  const framed = await readStore(store => store.saveScopeItem(scopeId, created.savedAt, frame));
  const first = review(frame.itemId);
  const reviewed = await readStore(store => store.addRiskRecord(scopeId, framed.savedAt, { review: first }));
  // Neu geöffnet: Der Zeitpunkt bleibt im dokumentierten Offset.
  expect((await readStore(store => store.listScopes()))[0].riskReviews).toEqual([first]);
  const anlass = change();
  const changed = await readStore(store => store.addRiskRecord(scopeId, reviewed.savedAt, { change: anlass }));
  expect(changed.riskChanges?.[0].description).toBe('Umzug');
  const covering = review(null, { coveredChanges: [anlass.changeId], riskReviews: [address] });
  const both = await readStore(async store => {
    expect(await store.addRiskRecord(scopeId, reviewed.savedAt, { review: covering })).toMatchObject(rejected('WORKSPACE_SAVE_CONFLICT'));
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { review: { ...first, reviewId: first.reviewId.toUpperCase() } })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { change: { ...anlass, changeId: anlass.changeId.toUpperCase() } })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { review: review(null, { coveredChanges: [crypto.randomUUID()] }) })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { review: review(crypto.randomUUID()) })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    // Eine Prüfsumme, die nicht zum gespeicherten Rahmenstand passt, hält keinen geprüften Stand fest.
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { review: review(frame.itemId, { frameworkDigest: '0'.repeat(40) }) })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.addRiskRecord(scopeId, changed.savedAt, { review: review(null, { reviewedAt: '2026-11-01T00:30:00' }) })).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(value(await store.listScopes())).toEqual([changed]);
    return store.addRiskRecord(scopeId, changed.savedAt, { review: covering });
  });
  expect(both.items).toEqual(framed.items);
  const removed = await readStore(async store => {
    expect(await store.removeRiskRecord(scopeId, both.savedAt, 'change', anlass.changeId)).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.removeRiskRecord(scopeId, both.savedAt, 'review', crypto.randomUUID())).toMatchObject(rejected('WORKSPACE_SCOPE_INVALID'));
    expect(await store.removeRiskRecord(scopeId, changed.savedAt, 'review', covering.reviewId)).toMatchObject(rejected('WORKSPACE_SAVE_CONFLICT'));
    const withoutReview = value(await store.removeRiskRecord(scopeId, both.savedAt, 'review', covering.reviewId.toUpperCase()));
    return store.removeRiskRecord(scopeId, withoutReview.savedAt, 'change', anlass.changeId);
  });
  expect(removed).toMatchObject({ riskReviews: [first], riskChanges: [] });
});

it('löst Einzelprüfungen gegen Dokumente des Bereichs auf und exportiert beide Listen nur mit der Bereichszeile', async () => {
  const scope = await readStore(store => store.createScope('Betrieb'));
  const verbund = await readStore(store => store.createVerbund('Rechenzentrum', scope));
  const document = await readStore(store => store.addDocument(verbund.verbundId, {
    source: results, context: { trustClass: 'class-2-local-user' }, rootType: 'assessment-results', oscalVersion: '1.2.2',
  }, 'draft'));
  expect((await readStore(store => store.listScopeRiskLog(scope.scopeId))).map(row => row.address)).toEqual([address]);
  const [current] = await readStore(store => store.listScopes());
  const saved = await readStore(store => store.addRiskRecord(scope.scopeId, current.savedAt, { review: review(null, { riskReviews: [address] }) }));
  await readStore(store => store.deleteDocument(document.localId));
  expect(await readStore(store => store.listScopeRiskLog(scope.scopeId))).toEqual([]);
  const backup = JSON.parse(await readStore(store => store.exportBackup()));
  expect(backup.methodikScopes[0].riskReviews).toEqual(saved.riskReviews);
  // Kein Dokument trägt die Prüfdaten.
  expect(JSON.stringify(backup.documents)).not.toContain(saved.riskReviews?.[0].reviewId);
});
