import { describe, expect, it } from 'vitest';
import {
  RISK_FRAMEWORK_SLOTS, emptyRiskFramework, isBareFileName, isReferencePeriod, riskFrameworkMissing, filterSlotEvidence,
  type RiskFramework, type RiskFrameworkSlot,
} from '@/domain/riskFramework';
import { deriveScopeFoundations } from '@/domain/scopeFoundations';
import { hasRiskFramework, normalizeScopeItem, scopeItemsConsistent, uuidKey, validScopeItem, type ScopeContextItem } from '@/domain/scopeItems';

const ID = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

function slot(extra: Partial<RiskFrameworkSlot> = {}): RiskFrameworkSlot {
  return {
    content: 'Verfahren nach Kapitel 3', source: { label: 'Risikomanagement-Richtlinie v2', issuedAt: '2026-10-01' },
    responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' }, evidenceIds: [], ...extra,
  };
}

/** Vollständiger Rahmen: beide Verfahrensslots mit Verankerung und Verfahrensbeleg, Kriterien mit `P1Y`. */
function complete(): RiskFramework {
  return {
    identificationAssessmentProcedure: slot({ anchoring: 'Leitungsbeschluss 2026-10', evidenceIds: [ID(11)] }),
    treatmentProcedure: slot({ anchoring: 'Leitungsbeschluss 2026-10', evidenceIds: [ID(12)] }),
    roles: slot(), criteria: slot({ referencePeriod: 'P1Y' }), appetite: slot(), acceptanceCriteria: slot(), identificationBasis: slot(),
  };
}

function frameworkItem(riskFramework: unknown, overrides: Record<string, unknown> = {}): ScopeContextItem {
  return {
    itemId: ID(1), category: 'leadership-input',
    details: { purpose: 'other', subjectTitle: 'Institutioneller Risikorahmen', riskFramework },
    evidenceIds: [ID(11), ID(12)], conflictsWith: [], supersedes: [], ...overrides,
  } as ScopeContextItem;
}

describe('isReferencePeriod', () => {
  it.each(['P1Y', 'P12M', 'P2W', 'P30D', 'P9007199254740991D'])('nimmt %s an', value => { expect(isReferencePeriod(value)).toBe(true); });
  it.each(['P1Y6M', 'P01Y', 'P0D', 'P', 'PT1H', 'p1y', 'P1.5Y', 'P9007199254740992D', ' P1Y', '', 1])('lehnt %s ab', value => {
    expect(isReferencePeriod(value)).toBe(false);
  });
});

describe('validScopeItem mit Risikorahmen', () => {
  it('nimmt einen vollständigen und einen leeren Rahmen an', () => {
    expect(validScopeItem(frameworkItem(complete()))).toBe(true);
    expect(validScopeItem(frameworkItem(emptyRiskFramework(), { evidenceIds: [] }))).toBe(true);
  });

  it('lehnt fehlenden oder zusätzlichen Slotnamen ab', () => {
    const missing: Record<string, unknown> = { ...complete() };
    delete missing.appetite;
    expect(validScopeItem(frameworkItem(missing))).toBe(false);
    expect(validScopeItem(frameworkItem({ ...complete(), matrix: null }))).toBe(false);
  });

  it('lehnt ungültigen Bezugszeitraum und Slotfelder am falschen Slot ab', () => {
    for (const referencePeriod of ['P1Y6M', 'P01Y', 'P0D']) {
      expect(validScopeItem(frameworkItem({ ...complete(), criteria: slot({ referencePeriod }) }))).toBe(false);
    }
    expect(validScopeItem(frameworkItem({ ...complete(), appetite: slot({ referencePeriod: 'P1Y' }) }))).toBe(false);
    expect(validScopeItem(frameworkItem({ ...complete(), roles: slot({ anchoring: 'x' }) }))).toBe(false);
    expect(validScopeItem(frameworkItem({ ...complete(), roles: { ...slot(), extra: 1 } }))).toBe(false);
  });

  it('verlangt jede Slot-Beleg-ID auch am Eintrag (Mengeninvariante), ohne Rücksicht auf die Schreibweise', () => {
    expect(validScopeItem(frameworkItem(complete(), { evidenceIds: [ID(11)] }))).toBe(false);
    const upper = complete();
    const shouted = { ...upper, treatmentProcedure: slot({ anchoring: 'x', evidenceIds: [ID(12).toUpperCase()] }) };
    expect(validScopeItem(frameworkItem(shouted))).toBe(true);
  });

  it('lehnt den Rahmen an einem anderen Anlass ab', () => {
    const item = frameworkItem(complete());
    expect(validScopeItem({ ...item, details: { purpose: 'resources', riskFramework: complete() } })).toBe(false);
  });

  it('lässt höchstens einen aktiven Rahmen je Anwendungsbereich zu; ein ersetzter zählt nicht', () => {
    const first = frameworkItem(emptyRiskFramework(), { evidenceIds: [] });
    const second = frameworkItem(emptyRiskFramework(), { itemId: ID(2), evidenceIds: [] });
    expect(scopeItemsConsistent([first, second])).toBe(false);
    expect(scopeItemsConsistent([first, { ...second, supersedes: [ID(1)] }])).toBe(true);
    expect(hasRiskFramework(first)).toBe(true);
    expect(hasRiskFramework({ ...first, details: { purpose: 'other', subjectTitle: 'Institutioneller Risikorahmen' } } as ScopeContextItem)).toBe(false);
  });

  it('normalisiert Slottexte und lässt nicht begonnene Slots stehen', () => {
    const raw = frameworkItem({ ...emptyRiskFramework(), roles: slot({ content: '  Rollen  ' }) }, { evidenceIds: [] });
    const normalized = normalizeScopeItem(raw);
    expect(validScopeItem(normalized)).toBe(true);
    expect(normalized.category === 'leadership-input' && normalized.details.riskFramework?.roles?.content).toBe('Rollen');
    expect(normalized.category === 'leadership-input' && normalized.details.riskFramework?.appetite).toBeNull();
  });
});

describe('riskFrameworkMissing', () => {
  it('meldet einen vollständigen Rahmen ohne offene Angabe', () => {
    expect(riskFrameworkMissing(complete())).toEqual([]);
  });

  it('nennt nicht begonnene Slots als Ganzes in Slotreihenfolge', () => {
    expect(riskFrameworkMissing(emptyRiskFramework())).toEqual(RISK_FRAMEWORK_SLOTS.map(name => `riskFramework.${name}`));
  });

  it('nennt Slot und Feld bei fehlendem Bezugszeitraum, fehlender Verankerung und fehlendem Verfahrensbeleg', () => {
    const framework = {
      ...complete(),
      criteria: slot(),
      identificationAssessmentProcedure: slot({ evidenceIds: [ID(11)] }),
      treatmentProcedure: slot({ anchoring: 'Beschluss' }),
    };
    expect(riskFrameworkMissing(framework)).toEqual([
      'riskFramework.identificationAssessmentProcedure.anchoring',
      'riskFramework.treatmentProcedure.evidenceIds',
      'riskFramework.criteria.referencePeriod',
    ]);
  });

  it('nennt Inhalt, Quelle, Stand und Zuständigkeit; ein bloßer Dateiname genügt nicht als Inhalt', () => {
    expect(riskFrameworkMissing({ ...complete(), appetite: { evidenceIds: [], content: 'Risikoappetit.pdf', source: { label: '' }, responsibility: { role: '', party: '' } } }))
      .toEqual(['content', 'source.label', 'source.stand', 'responsibility.role', 'responsibility.party'].map(field => `riskFramework.appetite.${field}`));
    expect(riskFrameworkMissing({ ...complete(), appetite: slot({ source: { label: 'Richtlinie', version: 'v2' } }) })).toEqual([]);
    expect(isBareFileName('Richtlinie_v2.docx')).toBe(true);
    expect(isBareFileName('Siehe Richtlinie.pdf Kapitel 3')).toBe(false);
    expect(isBareFileName('Risikomanagement Richtlinie.pdf')).toBe(true);
    expect(isBareFileName('  Risikomanagement-Richtlinie (Entwurf).docx ')).toBe(true);
    expect(riskFrameworkMissing({ ...complete(), appetite: slot({ content: 'Risikomanagement Richtlinie.pdf' }) })).toEqual(['riskFramework.appetite.content']);
    expect(isBareFileName('Die Leitung bewertet Risiken jährlich nach Richtlinie v2.1.pdf')).toBe(false);
    expect(isBareFileName('Bewertung nach Schadenshöhe und Eintrittshäufigkeit, festgelegt in der Richtlinie.pdf')).toBe(false);
    expect(isBareFileName('DMS\\ISMS/Richtlinie.pdf')).toBe(true);
    expect(isBareFileName('Richtlinie_v1.2.pdf')).toBe(true);
    expect(isBareFileName('Risikorichtlinie_v1,2.pdf')).toBe(true);
    expect(riskFrameworkMissing({ ...complete(), appetite: slot({ content: 'Risikorichtlinie_v1,2.pdf' }) })).toEqual(['riskFramework.appetite.content']);
    expect(isBareFileName('Appetit gering, Richtlinie.pdf')).toBe(false);
    expect(isBareFileName('Richtlinie,.pdf')).toBe(false);
    expect(isBareFileName('Richtlinie.abcde')).toBe(true);
    expect(isBareFileName('Richtlinie.abcdef')).toBe(false);
    expect(isBareFileName('Richtlinie.äbc')).toBe(false);
    expect(isBareFileName('Richtlinie\u2028x.pdf')).toBe(false);
    expect(isBareFileName('Richtlinie\u2029x.pdf')).toBe(false);
    // Grenze der Zeichenregel: ein Dateiname mit Komma und Leerraum gleicht einer Beschreibung und gilt als Inhalt.
    expect(isBareFileName('Risikomanagement, Version 2.pdf')).toBe(false);
    expect(isBareFileName('Schaden über 100.000')).toBe(false);
    expect(isBareFileName('Gilt ab Version 2.0')).toBe(false);
    expect(isBareFileName('Siehe oben. Richtlinie.pdf')).toBe(false);
  });
});

describe('filterSlotEvidence', () => {
  it('entzieht die Beleg-ID jedem Slot ohne Rücksicht auf die Schreibweise', () => {
    const framework = filterSlotEvidence(complete(), id => uuidKey(id) !== uuidKey(ID(11).toUpperCase()));
    expect(framework.identificationAssessmentProcedure?.evidenceIds).toEqual([]);
    expect(framework.treatmentProcedure?.evidenceIds).toEqual([ID(12)]);
    expect(filterSlotEvidence(emptyRiskFramework())).toEqual(emptyRiskFramework());
  });
});

describe('deriveScopeFoundations mit Risikorahmen', () => {
  it('führt den Rahmen unter Leitungsvorgaben, offen mit Slot und Feld, erfasst bei vollständigen Slots', () => {
    const open = deriveScopeFoundations([frameworkItem({ ...complete(), criteria: slot() })], []).find(state => state.category === 'leadership-input');
    expect(open).toMatchObject({ status: 'open', entries: [{ missing: ['riskFramework.criteria.referencePeriod'] }] });
    const done = deriveScopeFoundations([frameworkItem(complete())], []).find(state => state.category === 'leadership-input');
    expect(done?.status).toBe('complete');
  });
});
