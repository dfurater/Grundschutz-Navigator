import { describe, expect, it } from 'vitest';
import { adoptAnyBackup } from '@/adapters/workspaceBackupStructure';
import { RISK_FRAMEWORK_SLOTS } from '@/domain/riskFramework';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';

const timestamp = '2026-10-16T12:00:00.000Z';
const verbundId = '11111111-1111-4111-8111-111111111111';

/** Minimales Gesamtbündel der Version `version` mit einem Katalogdokument. */
function bundle(version: number, methodikScopes: unknown[] = []) {
  return {
    format: 'gspp-workspace', storageSchemaVersion: version, methodikScopes,
    verbuende: [{ verbundId, name: 'Test', createdAt: timestamp, savedAt: timestamp }],
    documents: [{
      localId: '22222222-2222-4222-8222-222222222222', verbundId, storageSchemaVersion: version, rootType: 'catalog', oscalVersion: '1.1.3',
      trustClass: 'class-2-local-user', documentState: 'imported', createdAt: timestamp, savedAt: timestamp, source: makeSchemaValidOscalDocument('catalog', '1.1.3'),
    }],
    drafts: [], bindings: [], reviewTrail: [], reviewBaseline: [],
    workspaceMeta: [{ id: 'workspace', databaseId: '66666666-6666-4666-8666-666666666666', storageSchemaVersion: version, createdAt: timestamp, savedAt: timestamp }],
  };
}

const scope = {
  scopeId: '88888888-8888-4888-8888-888888888888', name: 'Bereich', createdAt: timestamp, savedAt: timestamp, evidence: [],
  items: [{
    itemId: '77777777-7777-4777-8777-777777777777', category: 'leadership-input', evidenceIds: [], conflictsWith: [], supersedes: [],
    details: { purpose: 'other', subjectTitle: 'Institutioneller Risikorahmen', riskFramework: Object.fromEntries(RISK_FRAMEWORK_SLOTS.map(slot => [slot, null])) },
  }],
};

describe('Sicherungen um den Risikorahmen (Schemaversion 11)', () => {
  it('übernimmt Gesamt- und Verbundbündel der Vorversion 10', () => {
    const previous = bundle(10);
    expect(adoptAnyBackup(previous)).toBe(previous);
    const single: Record<string, unknown> = { ...previous, format: 'gspp-workspace-verbund' };
    delete single.workspaceMeta;
    delete single.methodikScopes;
    expect(adoptAnyBackup(single)).toBe(single);
  });

  it('nimmt einen Risikorahmen erst ab Version 11 an', () => {
    expect(adoptAnyBackup(bundle(11, [scope]))).not.toBeNull();
    expect(adoptAnyBackup(bundle(10, [scope]))).toBeNull();
  });
});
