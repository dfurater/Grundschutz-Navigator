import { describe, expect, it } from 'vitest';
import { emptyRiskFramework } from '@/domain/riskFramework';
import { frameworkDigestOf, isOffsetDateTime, normalizeRiskRecord, riskFrameworkDigest, resolveRiskLogAddress, riskLogRows, validRiskRecords, type RiskChange, type RiskReview } from '@/domain/riskReviews';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';
import { AR_UUIDS, makeFullAssessmentResults } from '@/test/fixtures/assessmentResults';

const framework = {
  itemId: '77777777-7777-4777-8777-777777777777', category: 'leadership-input', evidenceIds: [], conflictsWith: [], supersedes: [],
  details: { purpose: 'other', riskFramework: emptyRiskFramework() },
} satisfies ScopeContextItem;
const change: RiskChange = {
  changeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', occurredAt: '2026-10-15T09:00:00+02:00', type: 'occurred-material-change',
  description: 'Neues Rechenzentrum', source: { label: 'Änderungsantrag', version: '1' }, responsibility: { role: 'ISB', party: 'Stabsstelle' },
};
const review: RiskReview = {
  reviewId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', reviewedAt: '2026-11-01T00:30:00+01:00', responsibility: { role: 'ISB', party: 'Stabsstelle' },
  description: 'keine neuen Risiken identifiziert; Suchumfang: alle Prozesse des Anwendungsbereichs', frameworkItemId: framework.itemId,
  frameworkDigest: riskFrameworkDigest(framework.details.riskFramework), coveredChanges: [], riskReviews: [],
};
const address = { rootUuid: AR_UUIDS.results, resultUuid: AR_UUIDS.result, riskUuid: AR_UUIDS.risk, logEntryUuid: AR_UUIDS.logEntry };

describe('Prüfbelege und Änderungsanlässe', () => {
  it('verlangt RFC 3339 mit Sekunden und Offset eines existierenden Tags', () => {
    expect(['2026-11-01T00:30:00+01:00', '2026-11-01T00:30:00Z', '2026-11-01T00:30:00.5-03:30'].every(isOffsetDateTime)).toBe(true);
    expect(['2026-11-01T00:30:00', '2026-11-01T00:30+01:00', '2026-02-30T00:00:00Z', '2026-11-01T00:30:00+01:17', 1].some(isOffsetDateTime)).toBe(false);
    // Die Jahre 0 bis 99 sind Kalenderjahre, keine Kurzform.
    expect(['0099-01-01T00:00:00Z', '0100-01-01T00:00:00Z'].every(isOffsetDateTime)).toBe(true);
  });

  it('nimmt einen Prüfbeleg ohne Einzelrisiko mit und ohne Rahmen an, aber nicht ohne Beschreibung oder Offset', () => {
    expect(validRiskRecords([review], [], [framework])).toBe(true);
    expect(validRiskRecords([{ ...review, frameworkItemId: null, frameworkDigest: null }], [], [])).toBe(true);
    expect(validRiskRecords([{ ...review, frameworkItemId: null }], [], [])).toBe(false);
    expect(validRiskRecords([{ ...review, frameworkDigest: null }], [], [framework])).toBe(false);
    expect(validRiskRecords([{ ...review, frameworkDigest: review.frameworkDigest?.toUpperCase() ?? null }], [], [framework])).toBe(false);
    expect(validRiskRecords([{ ...review, frameworkItemId: null, frameworkDigest: null, description: '' }], [], [])).toBe(false);
    expect(validRiskRecords([{ ...review, reviewedAt: '2026-11-01T00:30:00' }], [], [framework])).toBe(false);
    expect(validRiskRecords([review], [], [])).toBe(false);
    expect(validRiskRecords([{ ...review, extra: 1 }], [], [framework])).toBe(false);
  });

  it('bildet die Prüfsumme des Rahmenstands unabhängig von der Schlüsselreihenfolge und erkennt jede Inhaltsänderung', () => {
    const digest = riskFrameworkDigest(framework.details.riskFramework);
    expect(digest).toMatch(/^[0-9a-f]{40}$/);
    const reordered = Object.fromEntries(Object.entries(framework.details.riskFramework).reverse()) as typeof framework.details.riskFramework;
    expect(riskFrameworkDigest(reordered)).toBe(digest);
    const edited = { ...framework.details.riskFramework, criteria: { content: 'Risiken über 50 000 Euro trägt die Leitung', evidenceIds: [] } };
    expect(riskFrameworkDigest(edited)).not.toBe(digest);
    expect(frameworkDigestOf([framework], framework.itemId.toUpperCase())).toBe(digest);
    expect(frameworkDigestOf([framework], change.changeId)).toBeUndefined();
  });

  it('lehnt doppelte IDs in jeder Schreibweise und unbekannte lokale Anlässe ab', () => {
    const covering = { ...review, coveredChanges: [change.changeId.toUpperCase(), address], riskReviews: [address] };
    expect(validRiskRecords([covering], [change], [framework])).toBe(true);
    expect(validRiskRecords([covering], [], [framework])).toBe(false);
    expect(validRiskRecords([review, { ...review, reviewId: review.reviewId.toUpperCase() }], [], [framework])).toBe(false);
    expect(validRiskRecords([], [change, { ...change, changeId: change.changeId.toUpperCase() }], [])).toBe(false);
    expect(validRiskRecords([{ ...review, riskReviews: [address, { ...address, riskUuid: address.riskUuid.toUpperCase() }] }], [], [framework])).toBe(false);
    expect(validRiskRecords([{ ...review, coveredChanges: [change.changeId, change.changeId] }], [change], [framework])).toBe(false);
  });

  it('verlangt beim Anlass Art, Quelle und Zuständigkeit', () => {
    expect(validRiskRecords([], [{ ...change, type: 'other' as never }], [])).toBe(false);
    expect(validRiskRecords([], [{ ...change, source: { label: '' } }], [])).toBe(false);
    expect(validRiskRecords([], [{ ...change, responsibility: { role: 'ISB', party: '' } }], [])).toBe(false);
    expect(normalizeRiskRecord({ ...change, description: '  Neu \u0041\u030A ' }).description).toBe('Neu Å');
  });

  it('projiziert Risikoprotokolle aus Assessment Results und POA&M und löst Adressen auf', () => {
    const origin = { verbundId: 'v' as VerbundId, verbundName: 'Verbund', localId: 'ar' as LocalId };
    const rows = riskLogRows(origin, { rootType: 'assessment-results', source: makeFullAssessmentResults() });
    expect(rows).toEqual([expect.objectContaining({ address, documentTitle: 'Prüfergebnis', start: '2026-10-02T00:00:00Z' })]);
    const poam = { 'plan-of-action-and-milestones': { uuid: address.rootUuid, metadata: {}, risks: [{ uuid: address.riskUuid, title: 'R', 'risk-log': { entries: [{ uuid: address.logEntryUuid }] } }] } };
    const poamRows = riskLogRows({ ...origin, localId: 'poam' as LocalId }, { rootType: 'plan-of-action-and-milestones', source: poam });
    expect(poamRows.map(row => row.address)).toEqual([{ ...address, resultUuid: null }]);
    expect(riskLogRows(origin, { rootType: 'catalog', source: {} })).toEqual([]);
    for (const uuid of [undefined, 'keine-uuid']) {
      const source = { 'plan-of-action-and-milestones': { ...poam['plan-of-action-and-milestones'], uuid } };
      expect(riskLogRows(origin, { rootType: 'plan-of-action-and-milestones', source })).toEqual([]);
    }
    expect(resolveRiskLogAddress({ ...address, riskUuid: address.riskUuid.toUpperCase() }, rows)).toMatchObject({ kind: 'resolved' });
    expect(resolveRiskLogAddress(address, [])).toEqual({ kind: 'missing' });
    expect(resolveRiskLogAddress(address, [...rows, ...rows])).toEqual({ kind: 'ambiguous' });
  });
});
