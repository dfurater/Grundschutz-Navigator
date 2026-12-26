import { screen } from '@testing-library/react';
import { StorageFailure, failure } from '@/adapters/workspaceStorageFailure';
import type { MethodikResult } from '@/domain/methodikDecision';
import type { ScopeId, VerbundId, WorkspaceResult, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import type { WorkspacePort } from '@/state/workspaceVerbundView';

/** Speicher-Fakes für Shell-Tests des Bereichs Informationsverbünde. */
export const VERBUND: WorkspaceVerbund = {
  verbundId: '7a1d0c2e-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as VerbundId,
  name: 'Lesbarer Verbund',
  createdAt: '2026-10-19T00:00:00.000Z',
  savedAt: '2026-10-19T00:00:00.000Z',
};

export const SCOPE: WorkspaceScope = {
  scopeId: '3c2b1a00-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as ScopeId,
  name: 'Netzbetrieb Stadtwerke',
  createdAt: '2026-11-14T00:00:00.000Z',
  savedAt: '2026-11-14T00:00:00.000Z',
  items: [],
  evidence: [],
};

export const ok = <T,>(value: T): Promise<WorkspaceResult<T>> => Promise.resolve({ ok: true, value });
export const fail = (code: string) => Promise.resolve(failure(new StorageFailure(code)));

type FakeOverrides = Partial<WorkspacePort> & { /** Nur die Bewertung; den übrigen Stand ergänzen die Listen des Fakes. */ readonly methodikResult?: (day: string) => Promise<WorkspaceResult<MethodikResult>> };

export function fakePort({ methodikResult = () => ok({ state: 'none', causes: ['Keine Entscheidung'], current: null }), ...overrides }: FakeOverrides = {}): WorkspacePort {
  const port: WorkspacePort = {
    schemaStatus: () => ok('current' as const),
    listVerbuende: () => ok([VERBUND]),
    listDocuments: () => ok([]),
    getDocument: () => ok(undefined),
    getDraft: () => ok(undefined),
    listBindings: () => ok([]),
    listMethodikDecisions: () => ok([]),
    readMethodikStand: async ({ scopeId }, day) => {
      const [scopes, verbuende, decisions, result] = await Promise.all([port.listScopes(), port.listVerbuende(), port.listMethodikDecisions(scopeId), methodikResult(day)]);
      if (!scopes.ok) return scopes;
      if (!verbuende.ok) return verbuende;
      if (!decisions.ok) return decisions;
      if (!result.ok) return result;
      const scope = scopes.value.find(row => row.scopeId === scopeId);
      if (!scope) return fail('WORKSPACE_SCOPE_NOT_FOUND');
      return ok({ scope, members: verbuende.value.filter(row => row.scopeId === scopeId), decisions: decisions.value, result: result.value });
    },
    appendMethodikDecision: () => fail('WORKSPACE_STORAGE_FAILED'),
    listScopes: () => ok([]),
    createScope: () => fail('WORKSPACE_STORAGE_FAILED'),
    renameScope: () => fail('WORKSPACE_STORAGE_FAILED'),
    saveScopeBoundary: () => fail('WORKSPACE_STORAGE_FAILED'),
    saveScopeItem: () => fail('WORKSPACE_STORAGE_FAILED'),
    deleteScope: () => fail('WORKSPACE_STORAGE_FAILED'),
    assignVerbuende: () => fail('WORKSPACE_STORAGE_FAILED'),
    changeVerbundScope: () => fail('WORKSPACE_STORAGE_FAILED'),
    createVerbund: () => fail('WORKSPACE_STORAGE_FAILED'),
    renameVerbund: () => fail('WORKSPACE_STORAGE_FAILED'),
    deleteVerbund: () => fail('WORKSPACE_STORAGE_FAILED'),
    deleteAll: () => fail('WORKSPACE_STORAGE_FAILED'),
    exportBackup: () => ok('{"format":"gspp-workspace"}'),
    exportVerbundBackup: () => ok('{"format":"gspp-workspace-verbund"}'),
    previewRestore: () => fail('WORKSPACE_BACKUP_INVALID'),
    restoreBackup: () => fail('WORKSPACE_CONFIRMATION_REQUIRED'),
    restoreVerbundBackup: () => fail('WORKSPACE_CONFIRMATION_REQUIRED'),
    addDocument: () => fail('WORKSPACE_STORAGE_FAILED'),
    saveDocument: () => fail('WORKSPACE_STORAGE_FAILED'),
    saveProcessDecision: () => fail('WORKSPACE_STORAGE_FAILED'),
    autosaveDraft: () => fail('WORKSPACE_STORAGE_FAILED'),
    setBinding: () => fail('WORKSPACE_STORAGE_FAILED'),
    removeBinding: () => fail('WORKSPACE_STORAGE_FAILED'),
    deleteDocument: () => fail('WORKSPACE_STORAGE_FAILED'),
    listReviewTrail: () => fail('WORKSPACE_DOCUMENT_NOT_FOUND'),
    appendCheckpoint: () => fail('WORKSPACE_STORAGE_FAILED'),
    appendDecision: () => fail('WORKSPACE_STORAGE_FAILED'),
    listRequirementPackages: () => ok([]),
    setRequirementPackage: () => fail('WORKSPACE_STORAGE_FAILED'),
    clearRequirementPackage: () => fail('WORKSPACE_STORAGE_FAILED'),
    listScopeEvidence: () => ok([]),
    listEvidenceCandidates: () => ok([]),
    listScopeProcesses: () => ok([]),
    readProcessOrder: () => fail('WORKSPACE_SCOPE_NOT_FOUND'),
    addScopeEvidence: () => fail('WORKSPACE_STORAGE_FAILED'),
    assignScopeEvidence: () => fail('WORKSPACE_STORAGE_FAILED'),
    removeScopeEvidence: () => fail('WORKSPACE_STORAGE_FAILED'),
    refreshScopeEvidence: () => fail('WORKSPACE_STORAGE_FAILED'),
    addRiskRecord: () => fail('WORKSPACE_STORAGE_FAILED'),
    removeRiskRecord: () => fail('WORKSPACE_STORAGE_FAILED'),
    listScopeRiskLog: () => ok([]),
    estimate: () => ok({ usage: 10, quota: 100 }),
    close: () => undefined,
    ...overrides,
  };
  return port;
}

/** Benannte Speichermeldung des Bereichs als Listeneintrag. */
export function findNotice(name: string) {
  return screen.findByText(name, { selector: 'p' }).then((title) => title.closest('li')!);
}
