import { describe, expect, it } from 'vitest';
import { emptyRiskFramework } from '@/domain/riskFramework';
import { nextFoundationVersion, changeConflict, deriveScopeFoundations, foundationIndex } from '@/domain/scopeFoundations';
import type { ScopeContextItem } from '@/domain/scopeItems';

const common = {
  source: { label: 'Kontextanalyse v2', issuedAt: '2026-10-20' },
  responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
} as const;

const external = {
  ...common, itemId: 'external', category: 'context', details: { side: 'external', influence: 'Meldepflichten' },
} satisfies ScopeContextItem;
const internal = {
  ...common, itemId: 'internal', category: 'context', details: { side: 'internal', influence: 'Ressourcen' },
} satisfies ScopeContextItem;

describe('deriveScopeFoundations', () => {
  it('unterscheidet fehlende Kategorien und verlangt einen erfassten Kontextfaktor je Seite', () => {
    expect(deriveScopeFoundations([], [])).toHaveLength(8);
    expect(deriveScopeFoundations([], []).every(entry => entry.status === 'missing')).toBe(true);
    expect(deriveScopeFoundations([external], [])[0]).toMatchObject({ status: 'open', missingSides: ['internal'] });
    expect(deriveScopeFoundations([external, internal], [])[0]).toMatchObject({ status: 'complete', missingSides: [] });
  });

  it('wertet jede aktive Zeile aus und liefert konkrete Feldpfade', () => {
    const compliance = {
      ...common, itemId: 'one', category: 'compliance',
      details: { kind: 'legal', obligation: 'Meldung', relevance: 'Hoch', priority: '1' },
    } satisfies ScopeContextItem;
    const complete = {
      ...compliance, itemId: 'two', details: { ...compliance.details, consultedFunction: 'Recht' },
    } satisfies ScopeContextItem;
    expect(deriveScopeFoundations([compliance, complete], [])[1]).toMatchObject({
      status: 'open', entries: [{ missing: ['details.consultedFunction'] }, { missing: [] }],
    });
    expect(deriveScopeFoundations([compliance, { ...complete, supersedes: ['ONE'] }], [])[1]).toMatchObject({
      status: 'complete', entries: [{ item: { itemId: 'two' } }],
    });
  });

  it('verlangt Quellenstand, Zuständigkeit und die bedingten Leitungsfelder', () => {
    const stakeholder = { ...common, itemId: 'stakeholder', category: 'stakeholder',
      details: { side: 'external', party: 'Kunden', expectation: 'Verfügbarkeit', relevance: 'Hoch', priority: '1' },
    } satisfies ScopeContextItem;
    const leadership = { ...common, itemId: 'leadership', category: 'leadership-input',
      details: { purpose: 'other', request: 'Entscheidung', constraints: 'Rahmen', validity: '2027' },
    } satisfies ScopeContextItem;
    const states = deriveScopeFoundations([
      { ...stakeholder, source: { label: ' ' }, responsibility: undefined },
      leadership,
      { ...leadership, itemId: 'process', details: { ...leadership.details, purpose: 'process-protection' } },
    ], []);
    expect(states[2].entries[0].missing).toEqual([
      'details.bindingDisposition', 'source.label', 'source.stand', 'responsibility.role', 'responsibility.party',
    ]);
    expect(states[7].entries.map(entry => entry.missing)).toEqual([['details.subjectTitle'], ['details.process']]);
  });

  it('zählt einen Rolleneintrag ohne Kennzeichnung mit allen sieben Textfeldern als erfasst', () => {
    const role = { ...common, itemId: 'role', category: 'roles',
      details: { role: 'ISB', duties: 'Steuerung', authority: 'Vetorecht', qualification: 'Zertifikat', substitution: 'Stellv.', conflictHandling: 'Trennung', interfaces: 'DSB' },
    } satisfies ScopeContextItem;
    const marked = { ...role, itemId: 'marked', details: { ...role.details, designation: 'institution-management' } } satisfies ScopeContextItem;
    expect(deriveScopeFoundations([role], [])[4]).toMatchObject({ category: 'roles', status: 'complete', entries: [{ missing: [] }] });
    expect(deriveScopeFoundations([role, marked], [])[4]).toMatchObject({ status: 'complete', entries: [{ missing: [] }, { missing: [] }] });
    expect(deriveScopeFoundations([{ ...role, details: { ...role.details, duties: '' } }], [])[4].entries[0].missing).toEqual(['details.duties']);
  });
});

it('zählt Paare einmal, trennt frühere Kanten und prüft Fristen nur gegen den Prüftag', () => {
  const first = { ...external, conflictsWith: ['INTERNAL'], reviewDueAt: '2026-11-27' };
  const second = { ...internal, conflictsWith: ['external'] };
  const original = foundationIndex([first, second]);
  expect(original.count).toBe(1);
  expect(original.label([first], 'unresolved', '2026-11-28')).toBe('conflict');
  const single = foundationIndex([first]);
  expect(single.label([first], 'unresolved', '2026-11-28')).toBe('unresolved');
  expect(single.label([first], 'open', '2026-11-28')).toBe('stale');
  expect(single.label([first], 'external', '2026-11-27')).toBe('external');
  expect(original.findings(first).overdue).toBe(false);
  expect(original.findings(first, '2026-11-27').overdue).toBe(false);
  expect(original.findings(first, '2026-11-28').overdue).toBe(true);
  expect(changeConflict(internal, first, true)).toEqual({ ...first, conflictsWith: [] });
  const next = { ...external, itemId: 'next', supersedes: ['external'] };
  const last = { ...external, itemId: 'last', supersedes: ['next'] };
  const updated = foundationIndex([first, second, next, last]);
  expect(updated.count).toBe(0);
  expect(updated.active).toEqual([second, last]);
  expect(updated.findings(second)).toMatchObject({ conflicts: [], former: [first] });
  expect([...updated.history(last)]).toEqual([[next, last], [first, next]]);
  expect(first.conflictsWith).toEqual(['INTERNAL']);
});

it('übernimmt beim Ersetzen eines Rahmens den Slotinhalt ohne dessen Belege', () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => String(index));
  const slot = { content: 'Bewertung', anchoring: 'Richtlinie', evidenceIds: ids };
  const item = { ...common, category: 'leadership-input', itemId: 'alt', evidenceIds: ids, conflictsWith: ['peer'],
    reviewDueAt: '2026-12-01', details: { purpose: 'other', riskFramework: { ...emptyRiskFramework(), treatmentProcedure: slot } },
  } satisfies ScopeContextItem;
  const next = nextFoundationVersion(item, 'neu');
  expect(next).toMatchObject({ itemId: 'neu', supersedes: ['alt'], conflictsWith: [], evidenceIds: [],
    details: { riskFramework: { criteria: null, treatmentProcedure: { content: 'Bewertung', anchoring: 'Richtlinie', evidenceIds: [] } } } });
  expect(next.reviewDueAt).toBeUndefined();
  expect(slot.evidenceIds).toHaveLength(10_000);
});
