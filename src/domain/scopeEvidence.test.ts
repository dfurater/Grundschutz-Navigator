import { describe, expect, it } from 'vitest';
import { changedExpectationParts, evidenceLabel, evidenceStateKey, itemEvidenceFindings, sameExpectation, scopeEvidenceConsistent, validScopeEvidence, type ScopeEvidence } from '@/domain/scopeEvidence';
import type { LocalId } from '@/domain/workspaceModel';

const ID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const STAND = {
  rootType: 'profile', uuid: ID(8), lastModified: '2026-11-12T10:41:00Z', version: '1.0', oscalVersion: '1.1.3',
  contentHash: { version: 1, algorithm: 'sha-256', value: 'a'.repeat(64) },
} as const;
const external: ScopeEvidence = { evidenceId: ID(1), title: 'Abgrenzung v2', issuedAt: '2026-10-22', recordedAt: '2026-11-01T08:00:00.000Z', target: { kind: 'external', locator: 'DMS / ISMS' } };
const local: ScopeEvidence = { evidenceId: ID(2), title: 'Profil', sourceVersion: '1.0', recordedAt: '2026-11-01T08:00:00.000Z', target: { kind: 'local-document', localId: ID(3) as LocalId, stand: STAND } };

describe('validScopeEvidence', () => {
  it('nimmt externe und lokale Zeilen in geschlossener Form an', () => {
    for (const row of [external, local, { ...local, target: { ...local.target, resourceUuid: ID(4) } }, { ...external, unavailableReason: 'Archiv gelöscht', target: { ...external.target, checkedAt: '2026-11-02' } }]) {
      expect(validScopeEvidence(row)).toBe(true);
    }
  });

  it('lehnt unbekannte Zielart, Fremdfelder, fehlenden Stand, ungültigen Hash und Verlustgrund am lokalen Ziel ab', () => {
    const noStand = Object.fromEntries(Object.entries(external).filter(([key]) => key !== 'issuedAt'));
    const invalid = [
      { ...external, target: { kind: 'remote', locator: 'x' } }, { ...external, extra: true }, { ...external, target: { ...external.target, url: 'x' } },
      noStand, { ...external, title: ' x' }, { ...external, evidenceId: 'x' }, { ...external, recordedAt: '2026-11-01' }, { ...external, recordedAt: '2026-02-30T08:00:00Z' }, { ...external, issuedAt: '22.10.2026' },
      { ...local, target: { ...local.target, stand: { ...STAND, contentHash: { ...STAND.contentHash, algorithm: 'SHA-256' } } } },
      { ...local, target: { ...local.target, stand: { ...STAND, version: '' } } },
      { ...local, target: { ...local.target, stand: { ...STAND, rootType: 'unbekannt' } } },
      { ...local, unavailableReason: 'weg' }, null, [],
    ];
    for (const row of invalid) expect(validScopeEvidence(row)).toBe(false);
  });

  it('bindet den Schlüssel eines gelesenen Stands an Ziel und Stand', () => {
    const key = evidenceStateKey('s', local);
    expect(evidenceStateKey('s', { ...local, evidenceId: local.evidenceId.toUpperCase() })).toBe(key);
    const target = { kind: 'local-document', localId: ID(3) as LocalId, stand: STAND } as const;
    expect(evidenceStateKey('s', { ...local, target: { ...target, stand: { ...STAND, contentHash: { ...STAND.contentHash, value: 'b'.repeat(64) } } } })).not.toBe(key);
    expect(evidenceStateKey('s', { ...local, target: { ...target, resourceUuid: ID(4) } })).not.toBe(key);
  });

  it('erkennt doppelte evidenceId unabhängig von der Schreibweise', () => {
    expect(scopeEvidenceConsistent([external, local])).toBe(true);
    expect(scopeEvidenceConsistent([external, { ...local, evidenceId: ID(1).toUpperCase() }])).toBe(false);
  });
});

describe('Belegbefunde und Listenlabel', () => {
  const index = [external, local, { ...external, evidenceId: ID(5), unavailableReason: 'Archiv gelöscht' }];
  const findings = (ids: readonly string[], kind?: 'current' | 'stale' | 'unresolved') => itemEvidenceFindings(ids, index, () => {
    if (kind === 'stale' || kind === 'current') return { kind, expected: { savedAt: 'a', verbundSavedAt: 'b' } };
    return kind && { kind };
  });

  it('leitet verwaist, verloren, ausstehend, aktuell und überholt ab', () => {
    expect(findings([ID(9), ID(5)]).map(row => row.kind)).toEqual(['orphan', 'unresolved']);
    expect(findings([ID(2)]).map(row => row.kind)).toEqual(['pending']);
    expect(findings([ID(2)], 'current')).toEqual([{ kind: 'local', evidence: local, expected: { savedAt: 'a', verbundSavedAt: 'b' } }]);
    expect(findings([ID(2)], 'stale')[0]).toMatchObject({ kind: 'stale', evidence: local });
    expect(findings([ID(2)], 'unresolved')[0].kind).toBe('unresolved');
  });

  it('ordnet nach unresolved > stale > missing oder pending > referenced > documented', () => {
    expect(evidenceLabel(findings([ID(1), ID(9)]), 0)).toBe('unresolved');
    expect(evidenceLabel(findings([ID(2)], 'stale'), 2)).toBe('stale');
    expect(evidenceLabel(findings([ID(1)]), 1)).toBe('open');
    expect(evidenceLabel(findings([ID(1)]), 0)).toBe('external');
    expect(evidenceLabel(findings([ID(1), ID(2)], 'current'), 0)).toBe('complete');
    expect(evidenceLabel([], 0)).toBe('complete');
    expect(evidenceLabel(findings([ID(1), ID(2)]), 0)).toBe('open');
  });
});

describe('Vergleichssatz einer Belegauswahl', () => {
  const base = { savedAt: 's', target: { savedAt: 'd', verbundSavedAt: 'v' } };

  it('vergleicht Bereich, Dokument und Verbund einzeln', () => {
    expect(sameExpectation(base, { ...base })).toBe(true);
    expect(sameExpectation(base, { ...base, savedAt: 'x' })).toBe(false);
    expect(sameExpectation(base, { savedAt: 's', target: { savedAt: 'x', verbundSavedAt: 'v' } })).toBe(false);
    expect(sameExpectation(base, { savedAt: 's', target: { savedAt: 'd', verbundSavedAt: 'x' } })).toBe(false);
    expect(sameExpectation(base, { savedAt: 's' })).toBe(false);
    expect(sameExpectation({ savedAt: 's' }, { savedAt: 's' })).toBe(true);
  });

  it('nennt jeden geänderten Teil und ein entfallenes Ziel', () => {
    expect(changedExpectationParts(base, 's', base.target)).toEqual([]);
    expect(changedExpectationParts(base, 'x', { savedAt: 'x', verbundSavedAt: 'x' })).toEqual(['Anwendungsbereich', 'Dokument', 'Verbund']);
    expect(changedExpectationParts(base, 's', null)).toEqual(['Dokument']);
    expect(changedExpectationParts({ savedAt: 's' }, 'x', null)).toEqual(['Anwendungsbereich', 'Beleg']);
    expect(changedExpectationParts({ savedAt: 's' }, 'x', undefined)).toEqual(['Anwendungsbereich']);
  });
});
