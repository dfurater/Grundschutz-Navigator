import { riskFrameworkDigest } from '@/domain/riskReviews';
import { emptyRiskFramework } from '@/domain/riskFramework';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';

export const scopeId = crypto.randomUUID() as ScopeId;
export const subject = { scopeId, kind: 'scope' } as const;
export const stamp = '2026-12-01T10:00:00.000Z';
export const day = '2026-12-02';
const lists = () => ({ evidenceIds: [], supersedes: [], conflictsWith: [] });
export const role = { ...lists(), itemId: crypto.randomUUID(), category: 'roles', details: { role: 'Leitung' } } as const;
export const marked = { ...role, ...lists(), itemId: crypto.randomUUID(), details: { role: 'Direktion', designation: 'institution-management' } } as const;
const evidence = { evidenceId: crypto.randomUUID(), title: 'Verfahren', sourceVersion: '1', recordedAt: stamp, target: { kind: 'external', locator: 'Akte 1' } } as const;
export const initial: WorkspaceScope = {
  scopeId, name: 'Bereich', createdAt: stamp, savedAt: stamp, evidence: [evidence],
  items: [role, marked, {
    ...lists(), itemId: crypto.randomUUID(), category: 'leadership-input', evidenceIds: [evidence.evidenceId],
    details: { purpose: 'other', subjectTitle: 'Risikorahmen', riskFramework: emptyRiskFramework() },
  }],
};
const changeId = crypto.randomUUID();
const responsibility = { role: 'ISB', party: 'Stabsstelle' };
export const riskData = {
  riskChanges: [{ changeId, occurredAt: stamp, type: 'planned-material-change', description: 'Umzug', source: { label: 'Antrag' }, responsibility }],
  riskReviews: [{
    reviewId: crypto.randomUUID(), reviewedAt: stamp, responsibility: { ...responsibility }, description: 'Geprüft',
    frameworkItemId: initial.items[2].itemId, frameworkDigest: riskFrameworkDigest(emptyRiskFramework()), coveredChanges: [changeId],
    riskReviews: [{ rootUuid: crypto.randomUUID(), resultUuid: null, riskUuid: crypto.randomUUID(), logEntryUuid: crypto.randomUUID() }],
  }],
} as const;
