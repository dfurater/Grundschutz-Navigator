import { describe, expect, it } from 'vitest';
import { buildScopeBoundary, scopeBoundaryInput } from '@/domain/scopeBoundary';
import {
  SCOPE_ITEM_DETAILS, isInstitutionManagement, normalizeScopeItem, scopeItemsConsistent, validScopeItem,
  type ScopeContextItem, type ScopeItem, type ScopeItemCategory,
} from '@/domain/scopeItems';

const ID = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

/** Vollständige Detailfelder je Kategorie; jedes Feld trägt einen gültigen Wert. */
const FULL: { readonly [C in ScopeItemCategory]: ScopeContextItem['details'] } = {
  context: { side: 'external', influence: 'Marktumfeld' },
  compliance: { kind: 'legal', obligation: 'NIS2UmsuCG', relevance: 'hoch', priority: '1', consultedFunction: 'Recht' },
  stakeholder: { side: 'internal', party: 'Betriebsrat', expectation: 'Transparenz', relevance: 'mittel', priority: '2', bindingDisposition: 'übernommen' },
  policy: { objectives: 'Ziele', strategy: 'Strategie', securityOrganization: 'SiOrg', managementCommitment: 'Zusage', communication: 'Intranet' },
  roles: { role: 'ISB', designation: 'institution-management', duties: 'Steuerung', authority: 'Vetorecht', qualification: 'Zertifikat', substitution: 'Stellv.', conflictHandling: 'Trennung', interfaces: 'DSB' },
  communication: { who: 'ISB', when: 'quartalsweise', withWhom: 'Leitung', channel: 'Bericht', securityProjectInvolvement: 'Lenkungskreis' },
  'document-control': { ownership: 'ISB', classification: 'intern', versioning: 'SemVer', publication: 'Intranet', storage: 'DMS', retentionAndDisposal: '10 Jahre' },
  'leadership-input': { purpose: 'process-protection', request: 'Schutzbedarf', constraints: 'Budget', validity: '2027', process: { verbundId: ID(91), sspLocalId: ID(92), processUuid: ID(93) } },
};
const CATEGORIES = Object.keys(SCOPE_ITEM_DETAILS) as ScopeItemCategory[];

function item(category: ScopeItemCategory, overrides: Record<string, unknown> = {}, id = ID(1)): ScopeContextItem {
  return {
    itemId: id, category, content: 'Kurzfassung', details: FULL[category],
    source: { label: 'Register', version: 'v3', issuedAt: '2026-11-01' }, responsibility: { role: 'ISB', party: 'SiOrg' },
    evidenceIds: [], conflictsWith: [], supersedes: [], reviewDueAt: '2027-11-01',
    ...overrides,
  } as ScopeContextItem;
}

describe('validScopeItem', () => {
  it.each(CATEGORIES)('nimmt für %s einen vollständigen Eintrag und einen Entwurf ohne Detailfelder an', category => {
    expect(Object.keys(FULL[category]).filter(key => key !== 'process')).toEqual(Object.keys(SCOPE_ITEM_DETAILS[category]).filter(key => key !== 'subjectTitle'));
    expect(validScopeItem(item(category))).toBe(true);
    expect(validScopeItem({ itemId: ID(2), category, details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] })).toBe(true);
  });

  it.each(CATEGORIES)('lehnt für %s Fremdfeld, Nicht-Text und nicht normalisierten Text in den Details ab', category => {
    const [first] = Object.keys(SCOPE_ITEM_DETAILS[category]);
    expect(validScopeItem(item(category, { details: { ...FULL[category], extra: '' } }))).toBe(false);
    expect(validScopeItem(item(category, { details: { ...FULL[category], [first]: 1 } }))).toBe(false);
    expect(validScopeItem(item(category, { details: { [first]: ' nicht getrimmt' } }))).toBe(false);
  });

  it('lehnt unbekannte Kategorie, die Abgrenzung, Nicht-UUID, falsche Typen, doppelte Belege und Fremdfelder ab', () => {
    const invalid = [
      item('context', { category: 'risk' }), item('context', { category: 'scope' }), item('context', { category: 'toString' }),
      item('context', { itemId: 'nicht-uuid' }), item('context', { content: '' }), item('context', { content: 3 }),
      item('context', { details: null }), item('context', { details: [] }), item('context', { conflictsWith: ['x'] }),
      item('context', { supersedes: [ID(2), ID(2)] }), item('context', { supersedes: 'x' }), item('context', { evidenceIds: [ID(2), ID(2).toUpperCase()] }), item('context', { evidenceIds: ['x'] }),
      item('context', { reviewDueAt: '2027-02-30' }), item('context', { source: { label: 'Register', issuedAt: '01.11.2026' } }),
      item('context', { source: { label: 'Register', version: '' } }), item('context', { responsibility: { role: 'ISB' } }),
      item('context', { extra: true }), null, [], 'context',
    ];
    for (const value of invalid) expect(validScopeItem(value)).toBe(false);
    // Eine ID ohne Indexzeile ist eine zulässige verwaiste Referenz.
    expect(validScopeItem(item('context', { evidenceIds: [ID(2)] }))).toBe(true);
    expect(validScopeItem({ itemId: ID(1), category: 'roles', details: FULL.roles, evidenceIds: [], conflictsWith: [], supersedes: [] })).toBe(true);
  });

  it('nimmt als Kennzeichnung einer Rolle nur die Institutionsleitung an', () => {
    expect(validScopeItem(item('roles'))).toBe(true);
    for (const designation of ['institution', 'Institution-Management', '', null, true]) {
      expect(validScopeItem(item('roles', { details: { ...FULL.roles, designation } }))).toBe(false);
    }
    expect(validScopeItem(item('policy', { details: { ...FULL.policy, designation: 'institution-management' } }))).toBe(false);
    expect(isInstitutionManagement(item('roles'))).toBe(true);
    const unmarked = Object.fromEntries(Object.entries(FULL.roles).filter(([key]) => key !== 'designation'));
    expect(isInstitutionManagement(item('roles', { details: unmarked }))).toBe(false);
    expect(isInstitutionManagement(item('context'))).toBe(false);
  });

  it('lässt mehrere aktive gekennzeichnete Rolleneinträge im selben Anwendungsbereich zu', () => {
    expect(scopeItemsConsistent([item('roles', {}, ID(1)), item('roles', {}, ID(2))])).toBe(true);
  });

  it('prüft Wertelisten von side, kind und purpose', () => {
    expect(validScopeItem(item('context', { details: { side: 'both' } }))).toBe(false);
    expect(validScopeItem(item('stakeholder', { details: { side: '' } }))).toBe(false);
    expect(validScopeItem(item('compliance', { details: { kind: 'statutory' } }))).toBe(false);
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'budget' } }))).toBe(false);
    for (const purpose of SCOPE_ITEM_DETAILS['leadership-input'].purpose) expect(validScopeItem(item('leadership-input', { details: { purpose } }))).toBe(true);
  });

  it('hält leadership-input other ohne Gegenstand als Entwurf und verlangt drei UUIDs im Prozessbezug', () => {
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'other', request: 'Freigabe' } }))).toBe(true);
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'other', subjectTitle: '' } }))).toBe(true);
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'other', subjectTitle: 'Notfallübung' } }))).toBe(true);
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'resources', subjectTitle: 'Notfallübung' } }))).toBe(false);
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'process-protection' } }))).toBe(true);
    const process = { verbundId: ID(91), sspLocalId: ID(92), processUuid: ID(93) };
    for (const broken of [{ verbundId: ID(91), sspLocalId: ID(92) }, { ...process, processUuid: 'p-1' }, { ...process, extra: ID(94) }, null]) {
      expect(validScopeItem(item('leadership-input', { details: { purpose: 'process-protection', process: broken } }))).toBe(false);
    }
    expect(validScopeItem(item('leadership-input', { details: { purpose: 'scope', process } }))).toBe(false);
    expect(validScopeItem(item('policy', { details: { process } }))).toBe(false);
  });
});

describe('scopeItemsConsistent', () => {
  const boundary = buildScopeBoundary(ID(50), scopeBoundaryInput(undefined)) as ScopeItem;

  it('lässt je Singleton-Kategorie nur einen aktiven Eintrag zu und gibt die Ersetzung frei', () => {
    for (const category of ['policy', 'communication', 'document-control'] as const) {
      const first = item(category, {}, ID(1));
      expect(scopeItemsConsistent([boundary, first, item(category, {}, ID(2))])).toBe(false);
      expect(scopeItemsConsistent([boundary, first, item(category, { supersedes: [ID(1)] }, ID(2))])).toBe(true);
      expect(scopeItemsConsistent([first, item(category, { supersedes: [ID(1)] }, ID(2)), item(category, { supersedes: [ID(2)] }, ID(3))])).toBe(true);
    }
    expect(scopeItemsConsistent([item('roles', {}, ID(1)), item('roles', {}, ID(2)), item('context', {}, ID(3))])).toBe(true);
    expect(scopeItemsConsistent([boundary, { ...boundary, itemId: ID(51) } as ScopeItem])).toBe(false);
  });

  it('lehnt doppelte itemId, fremde Kategorie, Zyklus, Selbstbezug und fremde IDs ab', () => {
    const invalid: ScopeItem[][] = [
      [item('roles', {}, ID(1)), item('context', {}, ID(1))],
      [item('roles', {}, ID(1)), item('context', { supersedes: [ID(1)] }, ID(2))],
      [item('roles', { supersedes: [ID(2)] }, ID(1)), item('roles', { supersedes: [ID(1)] }, ID(2))],
      [item('roles', { supersedes: [ID(3)] }, ID(1)), item('roles', { supersedes: [ID(1)] }, ID(2)), item('roles', { supersedes: [ID(2)] }, ID(3))],
      [item('policy', { supersedes: [ID(2)] }, ID(1)), item('policy', { supersedes: [ID(1)] }, ID(2)), item('policy', {}, ID(3))],
      [item('roles', { supersedes: [ID(1)] }, ID(1))],
      [item('roles', { supersedes: [ID(9)] }, ID(1))],
      [item('roles', { conflictsWith: [ID(1)] }, ID(1))],
      [item('roles', { conflictsWith: [ID(9)] }, ID(1))],
    ];
    for (const items of invalid) expect(scopeItemsConsistent(items)).toBe(false);
    expect(scopeItemsConsistent([boundary, item('roles', { conflictsWith: [ID(50), ID(2)] }, ID(1)), item('context', {}, ID(2))])).toBe(true);
  });

  it('vergleicht IDs ohne Rücksicht auf Groß-/Kleinschreibung', () => {
    const lower = 'abcdef01-0000-4000-8000-00000000000a';
    const upper = lower.toUpperCase();
    expect(scopeItemsConsistent([item('roles', {}, lower), item('roles', {}, upper)])).toBe(false);
    expect(scopeItemsConsistent([item('policy', {}, lower), item('policy', { supersedes: [upper] }, ID(2))])).toBe(true);
    expect(scopeItemsConsistent([item('policy', {}, lower), item('policy', { conflictsWith: [upper] }, ID(2))])).toBe(false);
    expect(scopeItemsConsistent([item('roles', { supersedes: [upper] }, lower)])).toBe(false);
    expect(validScopeItem(item('roles', { conflictsWith: [lower, upper] }))).toBe(false);
  });

  it('prüft eine lange Ersetzungskette ohne Rekursion', () => {
    const chain = Array.from({ length: 20_000 }, (_, index) => item('roles', { supersedes: index === 0 ? [] : [ID(index)] }, ID(index + 1)));
    expect(scopeItemsConsistent(chain)).toBe(true);
    expect(scopeItemsConsistent([{ ...chain[0], supersedes: [ID(20_000)] }, ...chain.slice(1)])).toBe(false);
  });
});

it('normalizeScopeItem trimmt und normalisiert jeden neuen Text nach NFC', () => {
  const decomposed = 'Prüfung';
  const normalized = normalizeScopeItem(item('roles', { content: `  ${decomposed} `, details: { role: ` ${decomposed}` }, responsibility: { role: 'ISB ', party: ' SiOrg' } }));
  expect(normalized).toMatchObject({ content: 'Prüfung', details: { role: 'Prüfung' }, responsibility: { role: 'ISB', party: 'SiOrg' } });
  expect(validScopeItem(normalized)).toBe(true);
});
