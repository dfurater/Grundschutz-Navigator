// Institutioneller Risikorahmen (GSPP-738): Singleton-Writer unter CAS, Mengeninvariante der Slotbelege, Backup und Restore.
import { expect, it, vi } from 'vitest';
import { importClass2OscalDocument } from '@/adapters/oscalImportGate';
import type { WorkspaceStore } from '@/adapters/workspaceStore';
import { RISK_FRAMEWORK_SLOTS, emptyRiskFramework, riskFrameworkMissing, type RiskFramework, type RiskFrameworkSlot } from '@/domain/riskFramework';
import { hasRiskFramework, type ScopeContextItem } from '@/domain/scopeItems';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { open, value } from '@/test/browser/workspaceStoreFixtures';

const SECRET = 'RISK_FRAMEWORK_SENTINEL';
const LOCATOR = 'DMS / ISMS / Risikoverfahren / v2';
const bytes = (text: string) => new TextEncoder().encode(text);
const code = (expected: string) => ({ ok: false, diagnostic: { code: expected } });
const scopeOf = async (store: WorkspaceStore, scopeId: ScopeId) => value(await store.listScopes()).find(row => row.scopeId === scopeId)!;
const frameworkOf = (scope: WorkspaceScope) => scope.items.find(hasRiskFramework)!;

function slot(extra: Partial<RiskFrameworkSlot> = {}): RiskFrameworkSlot {
  return {
    content: `Inhalt ${SECRET}`, source: { label: 'Risikomanagement-Richtlinie v2', issuedAt: '2026-10-01' },
    responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' }, evidenceIds: [], ...extra,
  };
}

function frameworkItem(itemId: string, riskFramework: RiskFramework): ScopeContextItem {
  return {
    itemId, category: 'leadership-input', details: { purpose: 'other', riskFramework },
    evidenceIds: [], conflictsWith: [], supersedes: [],
  } as ScopeContextItem;
}

/** Bereich mit Verbund und angelegtem, noch leerem Rahmen. */
async function fixture() {
  const store = await open();
  const created = value(await store.createScope('Bereich'));
  const verbund = value(await store.createVerbund('VA', created));
  const itemId = crypto.randomUUID();
  const scope = value(await store.saveRiskFramework(created.scopeId, (await scopeOf(store, created.scopeId)).savedAt, frameworkItem(itemId, emptyRiskFramework())));
  return { store, scope, verbund, itemId };
}

/** Ordnet dem Rahmen je einen externen Verfahrensbeleg für beide Verfahrensslots zu und füllt alle sieben Slots. */
async function completeFramework(store: WorkspaceStore, scope: WorkspaceScope, itemId: string) {
  let current = scope;
  for (const title of ['Verfahren Bewertung', 'Verfahren Behandlung']) {
    current = value(await store.addScopeEvidence(current.scopeId, { savedAt: current.savedAt }, itemId, {
      title, sourceVersion: 'v2', target: { kind: 'external', locator: LOCATOR },
    }));
  }
  const [first, second] = frameworkOf(current).evidenceIds;
  const framework: RiskFramework = {
    identificationAssessmentProcedure: slot({ anchoring: 'Leitungsbeschluss', evidenceIds: [first] }),
    treatmentProcedure: slot({ anchoring: 'Leitungsbeschluss', evidenceIds: [second] }),
    roles: slot(), criteria: slot({ referencePeriod: 'P1Y' }), appetite: slot(), acceptanceCriteria: slot(), identificationBasis: slot(),
  };
  return value(await store.saveRiskFramework(current.scopeId, current.savedAt, frameworkItem(itemId, framework)));
}

it('legt den Rahmen als Leitungsvorgabe an, füllt alle Slots und liest ihn vollständig zurück', async () => {
  const { store, scope, itemId } = await fixture();
  const network = vi.spyOn(globalThis, 'fetch');
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method => vi.spyOn(console, method));
  expect(frameworkOf(scope)).toMatchObject({ itemId, details: { purpose: 'other', subjectTitle: 'Institutioneller Risikorahmen' } });
  const saved = await completeFramework(store, scope, itemId);
  store.close();
  const reopened = await open();
  const framework = frameworkOf(await scopeOf(reopened, saved.scopeId));
  expect(framework).toEqual(frameworkOf(saved));
  expect(riskFrameworkMissing(framework.details.riskFramework)).toEqual([]);
  expect(network).not.toHaveBeenCalled();
  expect(logs.flatMap(spy => spy.mock.calls)).toEqual([]);
});

it('weist einen zweiten aktiven Rahmen, ungültigen Bezugszeitraum und Slotbelege außerhalb des Eintrags ohne Teiländerung ab', async () => {
  const { store, scope, itemId } = await fixture();
  const second = await store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkItem(crypto.randomUUID(), emptyRiskFramework()));
  expect(second).toMatchObject(code('WORKSPACE_RISK_FRAMEWORK_EXISTS'));
  // Auch über den allgemeinen Writer entsteht kein zweiter Rahmen.
  expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, frameworkItem(crypto.randomUUID(), emptyRiskFramework()))).toMatchObject(code('WORKSPACE_RISK_FRAMEWORK_EXISTS'));
  for (const referencePeriod of ['P1Y6M', 'P01Y', 'P0D']) {
    const invalid = { ...emptyRiskFramework(), criteria: slot({ referencePeriod }) };
    expect(await store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkItem(itemId, invalid))).toMatchObject(code('WORKSPACE_SCOPE_INVALID'));
  }
  const foreign = { ...emptyRiskFramework(), treatmentProcedure: slot({ evidenceIds: [crypto.randomUUID()] }) };
  expect(await store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkItem(itemId, foreign))).toMatchObject(code('WORKSPACE_SCOPE_INVALID'));
  // Der allgemeine Writer überschreibt den Rahmeneintrag nicht ohne Slots.
  const plain = { ...frameworkItem(itemId, emptyRiskFramework()), details: { purpose: 'other', subjectTitle: 'Anders' } } as ScopeContextItem;
  expect(await store.saveScopeItem(scope.scopeId, scope.savedAt, plain)).toMatchObject(code('WORKSPACE_SCOPE_INVALID'));
  expect(await scopeOf(store, scope.scopeId)).toEqual(scope);
});

it('meldet eine konkurrierende Änderung als Konflikt und schreibt nichts', async () => {
  const { store, scope, itemId } = await fixture();
  const moved = value(await store.renameScope(scope.scopeId, 'Bereich neu', scope.savedAt));
  const draft = frameworkItem(itemId, { ...emptyRiskFramework(), appetite: slot() });
  expect(await store.saveRiskFramework(scope.scopeId, scope.savedAt, draft)).toMatchObject(code('WORKSPACE_SAVE_CONFLICT'));
  expect(await scopeOf(store, scope.scopeId)).toEqual(moved);
});

it('entzieht einen dem Eintrag entzogenen Beleg auch den Slots; ein gelöschtes lokales Ziel macht den Verfahrensbeleg nicht auflösbar', async () => {
  const { store, scope, verbund, itemId } = await fixture();
  const saved = await completeFramework(store, scope, itemId);
  const [first] = frameworkOf(saved).evidenceIds;
  const unassigned = value(await store.assignScopeEvidence(saved.scopeId, saved.savedAt, itemId, first, false));
  const framework = frameworkOf(unassigned).details.riskFramework;
  expect(framework.identificationAssessmentProcedure?.evidenceIds).toEqual([]);
  expect(riskFrameworkMissing(framework)).toEqual(['riskFramework.identificationAssessmentProcedure.evidenceIds']);

  const source = makeSchemaValidOscalDocument('profile', '1.1.3');
  const imported = await importClass2OscalDocument(bytes(JSON.stringify(source)), { trustClass: 'class-2-local-user' });
  if (!imported.ok) throw new Error(imported.diagnostic.code);
  const profile = value(await store.addDocument(verbund.verbundId, imported.document));
  const verbundNow = value(await store.listVerbuende()).find(row => row.verbundId === verbund.verbundId)!;
  const withLocal = value(await store.addScopeEvidence(unassigned.scopeId, { savedAt: unassigned.savedAt, target: { savedAt: profile.savedAt, verbundSavedAt: verbundNow.savedAt } }, itemId, {
    title: 'Verfahrensprofil', sourceVersion: '1.0', target: { kind: 'local-document', localId: profile.localId },
  }));
  const local = frameworkOf(withLocal).evidenceIds.at(-1)!;
  const bound = { ...framework, identificationAssessmentProcedure: { ...framework.identificationAssessmentProcedure!, evidenceIds: [local] } };
  const written = value(await store.saveRiskFramework(withLocal.scopeId, withLocal.savedAt, frameworkItem(itemId, bound)));
  expect(riskFrameworkMissing(frameworkOf(written).details.riskFramework)).toEqual([]);
  value(await store.deleteDocument(profile.localId));
  const states = value(await store.listScopeEvidence());
  expect(states).toMatchObject([{ evidenceId: local, resolution: { kind: 'unresolved' } }]);
});

it('transportiert den Rahmen im Gesamt- und Verbundbackup, behält beim Verbund-Restore den Zielrahmen und lehnt verletzte Invarianten ab', async () => {
  const { store, scope, verbund, itemId } = await fixture();
  const saved = await completeFramework(store, scope, itemId);
  const whole = value(await store.exportBackup());
  const partition = value(await store.exportVerbundBackup(verbund.verbundId));
  expect(JSON.parse(whole).methodikScopes[0].items).toEqual(saved.items);
  expect(JSON.parse(partition).methodikScopes[0].items).toEqual(saved.items);

  // R2: Der vorhandene Zielbereich behält seinen Rahmen.
  const target = value(await store.saveRiskFramework(saved.scopeId, saved.savedAt, frameworkItem(itemId, {
    ...frameworkOf(saved).details.riskFramework, appetite: slot({ content: 'Geänderter Appetit' }),
  })));
  value(await store.restoreVerbundBackup(value(await store.previewRestoreVerbundBackup(bytes(partition)))));
  expect((await scopeOf(store, saved.scopeId)).items).toEqual(target.items);
  value(await store.restoreBackup(value(await store.previewRestoreBackup(bytes(whole)))));
  expect((await scopeOf(store, saved.scopeId)).items).toEqual(saved.items);

  // Dieselben Verletzungen je Bündelart: Gesamtbündel und Verbundbündel werden je in ihrer eigenen Vorschau geprüft.
  const mutations: ((framework: Record<string, unknown>, item: Record<string, unknown>) => void)[] = [
    (_framework, item) => { item.evidenceIds = []; },
    framework => { (framework.criteria as Record<string, unknown>).referencePeriod = 'P1Y6M'; },
    framework => { delete framework.appetite; },
    framework => { framework.matrix = null; },
  ];
  const variants = (text: string) => {
    const parsed = JSON.parse(text);
    const index = parsed.methodikScopes[0].items.findIndex((item: ScopeContextItem) => hasRiskFramework(item));
    return mutations.map(change => {
      const copy = structuredClone(parsed);
      const item = copy.methodikScopes[0].items[index];
      change(item.details.riskFramework, item);
      return bytes(JSON.stringify(copy));
    });
  };
  expect((await store.previewRestoreBackup(bytes(whole))).ok).toBe(true);
  expect((await store.previewRestoreVerbundBackup(bytes(partition))).ok).toBe(true);
  for (const file of variants(whole)) expect((await store.previewRestoreBackup(file)).ok).toBe(false);
  for (const file of variants(partition)) expect((await store.previewRestoreVerbundBackup(file)).ok).toBe(false);
  expect(RISK_FRAMEWORK_SLOTS).toHaveLength(7);
});

it('behält beim Speichern der Slots die gespeicherten Eintragsfelder außerhalb von details', async () => {
  const store = await open();
  const created = value(await store.createScope('Bereich'));
  const itemId = crypto.randomUUID();
  const entry = { content: 'Rahmen der Institution', source: { label: 'Leitungsbeschluss 2026', issuedAt: '2026-10-01' }, reviewDueAt: '2027-10-01' };
  const scope = value(await store.saveRiskFramework(created.scopeId, created.savedAt, { ...frameworkItem(itemId, emptyRiskFramework()), ...entry } as ScopeContextItem));
  expect(frameworkOf(scope)).toMatchObject(entry);
  const unchanged = value(await store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkItem(itemId, frameworkOf(scope).details.riskFramework)));
  expect(frameworkOf(unchanged)).toEqual(frameworkOf(scope));
  const changed = value(await store.saveRiskFramework(unchanged.scopeId, unchanged.savedAt, frameworkItem(itemId, {
    ...emptyRiskFramework(), appetite: slot(),
  })));
  expect(frameworkOf(changed)).toMatchObject(entry);
});

it('behält beim Speichern der Slots die übrigen gespeicherten Detailfelder', async () => {
  const store = await open();
  const created = value(await store.createScope('Bereich'));
  const itemId = crypto.randomUUID();
  const base = frameworkItem(itemId, emptyRiskFramework());
  const extra = { request: 'Anforderung der Leitung', constraints: 'Budgetrahmen', validity: 'bis Widerruf' };
  const scope = value(await store.saveRiskFramework(created.scopeId, created.savedAt, { ...base, details: { ...base.details, ...extra } } as ScopeContextItem));
  expect(frameworkOf(scope).details).toMatchObject(extra);
  const saved = value(await store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkItem(itemId, { ...emptyRiskFramework(), appetite: slot() })));
  expect(frameworkOf(saved).details).toMatchObject({ ...extra, riskFramework: { appetite: slot() } });
});

it('entzieht beim Ersetzen eines Belegs die ersetzte ID auch den Slots und weist den neuen Beleg keinem Slot zu', async () => {
  const { store, scope, itemId } = await fixture();
  const saved = await completeFramework(store, scope, itemId);
  const [first, second] = frameworkOf(saved).evidenceIds;
  // Neuer Beleg ersetzt den ersten Verfahrensbeleg in derselben Transaktion.
  const added = value(await store.addScopeEvidence(saved.scopeId, { savedAt: saved.savedAt }, itemId, {
    title: 'Neues Verfahren', sourceVersion: 'v3', target: { kind: 'external', locator: LOCATOR },
  }, [first]));
  const third = frameworkOf(added).evidenceIds.at(-1)!;
  expect(frameworkOf(added).evidenceIds).toEqual([second, third]);
  expect(frameworkOf(added).details.riskFramework.identificationAssessmentProcedure?.evidenceIds).toEqual([]);
  expect(frameworkOf(added).details.riskFramework.treatmentProcedure?.evidenceIds).toEqual([second]);
  // Erneute Zuordnung des ersten Belegs ersetzt den zweiten, auch aus dessen Slot.
  const reassigned = value(await store.assignScopeEvidence(added.scopeId, added.savedAt, itemId, first, true, undefined, [second]));
  expect(frameworkOf(reassigned).evidenceIds).toEqual([third, first]);
  expect(frameworkOf(reassigned).details.riskFramework.treatmentProcedure?.evidenceIds).toEqual([]);
  expect(frameworkOf(reassigned).details.riskFramework.identificationAssessmentProcedure?.evidenceIds).toEqual([]);
});
