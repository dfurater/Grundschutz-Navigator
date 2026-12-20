import { evidencePickDraftKey, evidencePickDraftTarget } from '@/domain/scopeEvidence';
import type { RiskRecordDraft } from '@/domain/riskReviews';
import { expect, it, vi } from 'vitest';
import type { LocalId, ScopeId, VerbundId, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import { NEW_SCOPE_DRAFT, collectRestoreInputs, discardReplacedInputs, saveNamedInput, scopeDraftKey, scopedVerbundDraftKey, type RestorePreview } from '@/state/workspaceRestore';
import { decisionDrafts, discardDecisionDrafts } from '@/state/processDecisionDrafts';

const target = { verbundId: '11111111-1111-4111-8111-111111111111' as VerbundId, name: 'Ziel', createdAt: '', savedAt: '' } as WorkspaceVerbund;
const other = { ...target, verbundId: '22222222-2222-4222-8222-222222222222' as VerbundId, name: 'Anderer' };
const removed = '33333333-3333-4333-8333-333333333333' as LocalId;
const foreign = '44444444-4444-4444-8444-444444444444' as LocalId;

it('erfasst ein offenes Importziel eines anderswo gelöschten Dokuments, das die Sicherung zurückbringt', () => {
  const pending = new Map([['/profile/imports/0/href', {}]]);
  const inputs = collectRestoreInputs({
    scope: { kind: 'verbund', verbundId: target.verbundId, documents: [{ localId: removed, verbundId: target.verbundId, rootType: 'profile' }] },
    renameDrafts: new Map([[target.verbundId, 'Ziel'], [other.verbundId, 'Bleibt']]),
    importTargets: new Map([[removed, pending], [foreign, pending]]),
    verbuende: [target, other],
    documents: [{ localId: foreign, verbundId: other.verbundId, rootType: 'profile' } as never],
  });
  // Der unveränderte Name ist keine offene Eingabe; der andere Verbund gehört nicht zum Zielbereich.
  expect(inputs).toEqual([{ kind: 'import', verbundId: target.verbundId, localId: removed, rootType: 'profile', count: 1 }]);
});

it('erfasst offene Zeilenumbenennungen getrennt von den Sitzungsentwürfen', () => {
  const inputs = collectRestoreInputs({
    scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] },
    renameDrafts: new Map(),
    rowDrafts: new Map([[target.verbundId, 'Neu'], [other.verbundId, 'Bleibt']]),
    importTargets: new Map(),
    verbuende: [target, other],
    documents: [],
  });
  expect(inputs).toEqual([{ kind: 'rename', verbundId: target.verbundId, name: 'Ziel', draft: 'Neu', row: true }]);
});

it('führt beim Gesamt-Restore Importziele ohne bekanntes Dokument als verwaiste Eingabe, beim Verbund-Restore nicht', () => {
  const pending = new Map([['/profile/imports/0/href', {}]]);
  const base = { renameDrafts: new Map(), importTargets: new Map([[removed, pending]]), verbuende: [target], documents: [] };
  expect(collectRestoreInputs({ ...base, scope: { kind: 'workspace', documents: [] } })).toEqual([{ kind: 'orphan', localId: removed, count: 1 }]);
  expect(collectRestoreInputs({ ...base, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] } })).toEqual([]);
});

it('führt offene Namen von Anwendungsbereichen nur beim Gesamt-Restore und nur bei Abweichung', () => {
  const scope: WorkspaceScope = {
    scopeId: '55555555-5555-4555-8555-555555555555' as ScopeId, name: 'Netz', savedAt: 's1', createdAt: '', items: [], evidence: [],
  };
  const createVerbundKey = scopedVerbundDraftKey(scope.scopeId);
  const base = {
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope],
    scopeDrafts: new Map([[scope.scopeId, 'Netz Nord'], [NEW_SCOPE_DRAFT, 'Anlage'], [createVerbundKey, 'Rechenzentrum'], ['66666666-6666-4666-8666-666666666666', 'Verwaist']]),
  };
  const inputs = collectRestoreInputs({ ...base, scope: { kind: 'workspace', documents: [] } });
  expect(inputs).toEqual([
    { kind: 'scope', scope: { scopeId: '55555555-5555-4555-8555-555555555555', name: 'Netz', savedAt: 's1' }, draft: 'Netz Nord' },
    { kind: 'scope', scope: null, draft: 'Anlage' },
    { kind: 'scope', scope: { scopeId: scope.scopeId, name: 'Netz', savedAt: 's1' }, draft: 'Rechenzentrum', newVerbund: true },
  ]);
  expect(inputs.filter(entry => entry.kind === 'scope').map(scopeDraftKey)).toEqual([scope.scopeId, NEW_SCOPE_DRAFT, createVerbundKey]);
  expect(collectRestoreInputs({ ...base, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] } })).toEqual([]);
  const unchanged = new Map([['55555555-5555-4555-8555-555555555555', ' Netz '], [NEW_SCOPE_DRAFT, '  ']]);
  expect(collectRestoreInputs({ ...base, scopeDrafts: unchanged, scope: { kind: 'workspace', documents: [] } })).toEqual([]);
});

it('führt nur vom gespeicherten Stand abweichende Abgrenzungsentwürfe und nur beim Gesamt-Restore als Eingabe', async () => {
  const { scopeBoundaryInput, startBoundaryDraft } = await import('@/domain/scopeBoundary');
  const scope = { scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', createdAt: '', savedAt: 's2', items: [], evidence: [] } as WorkspaceScope;
  const name = { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' };
  const empty = scopeBoundaryInput(undefined);
  const portal = { ...empty, interfaces: 'Portal' };
  // Veralteter Vergleichsstand, aber Eingabe gleich dem gespeicherten Inhalt: nichts geht verloren.
  const unchanged = { input: empty, base: 's1', baseInput: empty, baseItemId: null };
  // Nur der Stempel ist fortgeschrieben (etwa durch eine Zuordnung): gespeichert wird mit dem neuen Stempel.
  const restamped = { input: portal, base: 's1', baseInput: empty, baseItemId: null };
  // Ein anderer Tab hat die Abgrenzung geändert: gespeichert wird mit dem alten Stempel und scheitert als Konflikt.
  const outdated = { input: portal, base: 's1', baseInput: { ...empty, interfaces: 'Alt' }, baseItemId: null };
  const base = { renameDrafts: new Map(), importTargets: new Map(), verbuende: [], documents: [], scopes: [scope] };
  const whole = { kind: 'workspace', documents: [] } as const;
  expect(collectRestoreInputs({ ...base, scope: whole, boundaryDrafts: new Map([[scope.scopeId, unchanged]]) })).toEqual([]);
  expect(collectRestoreInputs({ ...base, scope: whole, boundaryDrafts: new Map([[scope.scopeId, restamped], ['77777777-7777-4777-8777-777777777777', restamped]]) }))
    .toEqual([{ kind: 'boundary', scope: name, draft: restamped, base: 's2' }]);
  expect(collectRestoreInputs({ ...base, scope: whole, boundaryDrafts: new Map([[scope.scopeId, outdated]]) }))
    .toEqual([{ kind: 'boundary', scope: name, draft: outdated, base: 's1' }]);
  expect(collectRestoreInputs({ ...base, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] }, boundaryDrafts: new Map([[scope.scopeId, restamped]]) })).toEqual([]);
  expect(startBoundaryDraft(scope)).toEqual({ input: empty, base: 's2', baseInput: empty, baseItemId: null });
});

it('speichert einen Abgrenzungsentwurf aus der Klärung mit dessen Vergleichsstand', async () => {
  const { scopeBoundaryInput } = await import('@/domain/scopeBoundary');
  const input = { ...scopeBoundaryInput(undefined), interfaces: 'Portal' };
  const saveScopeBoundary = vi.fn(() => Promise.resolve({ ok: true as const, value: {} as WorkspaceScope }));
  const entry = { kind: 'boundary' as const, scope: { scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2' }, draft: { input, base: 's1', baseInput: input, baseItemId: null }, base: 's2' };
  const unused = vi.fn();
  expect(await saveNamedInput(entry, { renameVerbund: unused, renameScope: unused, createScope: unused, createVerbund: unused, saveScopeBoundary, saveScopeItem: unused })).toBe(true);
  expect(saveScopeBoundary).toHaveBeenCalledExactlyOnceWith(entry.scope.scopeId, 's2', input);
});

it('behält Freigabedialog-Entwürfe zurückgebrachter Dokumente und verwirft die entfernter', () => {
  const kept = '55555555-5555-4555-8555-555555555555' as LocalId;
  const draft = { party: '', remarks: 'Offen' };
  for (const localId of [kept, removed, foreign]) decisionDrafts(localId).set('p:approved', draft);
  const preview = { kind: 'verbund', verbundId: target.verbundId, target: { documents: [{ localId: kept }, { localId: removed }] }, backup: { documents: [{ localId: kept }] } } as unknown as RestorePreview;
  discardReplacedInputs(preview, new Map(), new Map());
  // Der fremde Verbund bleibt unberührt; nur das vom Restore entfernte Dokument verliert seinen Entwurf.
  expect([kept, removed, foreign].map(localId => decisionDrafts(localId).size)).toEqual([1, 0, 1]);
  discardReplacedInputs({ kind: 'workspace', backup: { documents: [{ localId: kept }] } } as unknown as RestorePreview, new Map(), new Map());
  expect([kept, removed, foreign].map(localId => decisionDrafts(localId).size)).toEqual([1, 0, 0]);
  discardDecisionDrafts();
});

it('klärt Grundlagenentwürfe beim Gesamt-Restore mit dem Vergleichsstand des Editors', async () => {
  const scope: WorkspaceScope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', items: [], evidence: [],
  };
  const draft = { base: 's1', input: {
    itemId: '77777777-7777-4777-8777-777777777777', category: 'context', content: 'Entwurf',
    details: {}, evidenceIds: [], conflictsWith: [], supersedes: [],
  } } as const;
  const options = {
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope],
    foundationDrafts: new Map([[scope.scopeId, new Map([['context', draft]])]]),
  };
  const [entry] = collectRestoreInputs({ ...options, scope: { kind: 'workspace', documents: [] } });
  expect(entry).toMatchObject({ kind: 'foundation', scope: { scopeId: scope.scopeId }, draft });
  expect(collectRestoreInputs({ ...options, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] } })).toEqual([]);
  if (entry?.kind !== 'foundation') throw new Error('Grundlagenentwurf fehlt');
  const saveScopeItem = vi.fn(() => Promise.resolve({ ok: true as const, value: scope }));
  const unused = vi.fn();
  expect(await saveNamedInput(entry, {
    renameVerbund: unused, renameScope: unused, createScope: unused, createVerbund: unused, saveScopeBoundary: unused, saveScopeItem,
  })).toBe(true);
  expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(scope.scopeId, 's1', draft.input);
});

it('führt begonnene Belegauswahlen nur beim Gesamt-Restore und nur mit Eingabe', () => {
  const scope: WorkspaceScope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', items: [], evidence: [],
  };
  const begun = { choice: { kind: 'external' as const, expected: { savedAt: scope.savedAt } }, title: '', version: '', issuedAt: '', locator: 'DMS' };
  const empty = { title: ' ', version: '', issuedAt: '', locator: '' };
  const options = {
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope],
    evidencePickDrafts: new Map([[scope.scopeId, new Map([['item-a', begun], ['item-b', empty]])]]),
  };
  expect(collectRestoreInputs({ ...options, scope: { kind: 'workspace', documents: [] } })).toEqual([
    { kind: 'evidence', scope: { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' }, itemId: 'item-a', draft: begun },
  ]);
  expect(collectRestoreInputs({ ...options, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] } })).toEqual([]);
});

it('benennt Belegauswahlen verschiedener Einträge einer Kategorie mit ihrer Position', () => {
  const item = (itemId: string) => ({ itemId, category: 'compliance', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] });
  const scope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', evidence: [],
    items: [item('a'), item('b')],
  } as unknown as WorkspaceScope;
  const draft = { choice: { kind: 'external' as const, expected: { savedAt: scope.savedAt } }, title: '', version: '', issuedAt: '', locator: '' };
  const inputs = collectRestoreInputs({
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope], scope: { kind: 'workspace', documents: [] },
    evidencePickDrafts: new Map([[scope.scopeId, new Map([['a', draft], ['b', draft]])]]),
  });
  expect(inputs).toMatchObject([{ category: 'compliance', position: 1 }, { category: 'compliance', position: 2 }]);
});

it('führt Entwürfe zum Hinzufügen und zur Neuzuordnung desselben Eintrags getrennt', () => {
  const item = { itemId: 'a', category: 'document-control', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] };
  const scope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', evidence: [], items: [item],
  } as unknown as WorkspaceScope;
  const draft = { choice: { kind: 'external' as const, expected: { savedAt: scope.savedAt } }, title: '', version: '', issuedAt: '', locator: '' };
  const inputs = collectRestoreInputs({
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope], scope: { kind: 'workspace', documents: [] },
    evidencePickDrafts: new Map([[scope.scopeId, new Map([[evidencePickDraftKey('a', false), draft], [evidencePickDraftKey('a', true), draft]])]]),
  });
  expect(inputs).toEqual([
    { kind: 'evidence', scope: { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' }, itemId: 'a', category: 'document-control', position: 1, draft },
    { kind: 'evidence', scope: { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' }, itemId: 'a#ersetzen', replacing: true, category: 'document-control', position: 1, draft },
  ]);
  expect(evidencePickDraftTarget('a#ersetzen')).toEqual({ itemId: 'a', replacing: true });
  expect(evidencePickDraftTarget('a')).toEqual({ itemId: 'a', replacing: false });
});

it('zählt ersetzte Einträge bei der Position nicht mit, wie die Grundlagenliste', () => {
  const item = (itemId: string, supersedes: string[] = []) => ({ itemId, category: 'compliance', details: {}, evidenceIds: [], conflictsWith: [], supersedes });
  const scope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', evidence: [],
    items: [item('a'), item('b', ['a']), item('c')],
  } as unknown as WorkspaceScope;
  const draft = { choice: { kind: 'external' as const, expected: { savedAt: scope.savedAt } }, title: '', version: '', issuedAt: '', locator: '' };
  const inputs = collectRestoreInputs({
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope], scope: { kind: 'workspace', documents: [] },
    evidencePickDrafts: new Map([[scope.scopeId, new Map([['a', draft], ['b', draft], ['c', draft]])]]),
  });
  expect(inputs).toEqual([
    expect.objectContaining({ itemId: 'a', category: 'compliance' }),
    expect.objectContaining({ itemId: 'b', category: 'compliance', position: 1 }),
    expect.objectContaining({ itemId: 'c', category: 'compliance', position: 2 }),
  ]);
  expect(inputs[0]).not.toHaveProperty('position');
});

it('führt begonnene Prüfbeleg- und Änderungseingaben nur beim Gesamt-Restore und nur mit Eingabe', () => {
  const scope: WorkspaceScope = {
    scopeId: '66666666-6666-4666-8666-666666666666' as ScopeId, name: 'Netz', savedAt: 's2', createdAt: '', items: [], evidence: [],
  };
  const begun: RiskRecordDraft = { base: 's2', values: [['description', 'Umzug']] };
  const untouched: RiskRecordDraft = { base: 's2', values: [] };
  const options = {
    renameDrafts: new Map(), importTargets: new Map(), verbuende: [target], documents: [], scopes: [scope],
    riskRecordDrafts: new Map([[scope.scopeId, new Map<'review' | 'change', RiskRecordDraft>([['change', begun], ['review', untouched]])]]),
  };
  expect(collectRestoreInputs({ ...options, scope: { kind: 'workspace', documents: [] } })).toEqual([
    { kind: 'risk', scope: { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' }, key: 'change', draft: begun },
  ]);
  // Eine ausdrückliche Umstellung auf „Ohne Rahmen“ ist ebenfalls offene Eingabe.
  const withoutFramework: RiskRecordDraft = { base: 's2', values: [['offset', '+01:00'], ['framework', '']] };
  options.riskRecordDrafts.get(scope.scopeId)!.set('review', withoutFramework);
  const ref = { scopeId: scope.scopeId, name: 'Netz', savedAt: 's2' };
  expect(collectRestoreInputs({ ...options, scope: { kind: 'workspace', documents: [] } })).toEqual([
    { kind: 'risk', scope: ref, key: 'change', draft: begun },
    { kind: 'risk', scope: ref, key: 'review', draft: withoutFramework },
  ]);
  // Eine Auswahl im Risikoprotokoll ohne weitere Eingabe zählt ebenfalls.
  const address = { rootUuid: scope.scopeId, resultUuid: null, riskUuid: scope.scopeId, logEntryUuid: scope.scopeId };
  const pickedOnly: RiskRecordDraft = { base: 's2', values: [], picked: new Map([['eintrag', address]]) };
  options.riskRecordDrafts.get(scope.scopeId)!.set('review', pickedOnly);
  expect(collectRestoreInputs({ ...options, scope: { kind: 'workspace', documents: [] } })).toContainEqual({ kind: 'risk', scope: ref, key: 'review', draft: pickedOnly });
  expect(collectRestoreInputs({ ...options, scope: { kind: 'verbund', verbundId: target.verbundId, documents: [] } })).toEqual([]);
});
