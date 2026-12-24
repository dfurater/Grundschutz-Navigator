import { describe, expect, it } from 'vitest';
import { buildScopeBoundary, scopeBoundaryInput } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { LocalId, ScopeId, VerbundId, WorkspaceBackup, WorkspaceScope } from '@/domain/workspaceModel';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import {
  adoptAnyBackup,
  createWorkspaceStructureValidator,
  validVerbundBackupStructure,
  validWorkspaceBackupStructure,
} from './workspaceBackupStructure';

const verbundId = '11111111-1111-4111-8111-111111111111' as VerbundId;
const localId = '22222222-2222-4222-8222-222222222222' as LocalId;
const actionUuid = '33333333-3333-4333-8333-333333333333';
const partyUuid = '44444444-4444-4444-8444-444444444444';
const timestamp = '2026-10-16T12:00:00.000Z';
const source = makeSchemaValidOscalDocument('catalog', '1.1.3');
const stand = {
  rootType: 'catalog' as const,
  uuid: '55555555-5555-4555-8555-555555555555',
  lastModified: timestamp,
  version: '1.0',
  oscalVersion: '1.1.3',
  contentHash: { version: 1, algorithm: 'sha-256', value: 'a'.repeat(64) },
};

/** Bündel der aktuellen Version mit Prüfpunkt, Entscheidungen und Vergleichsbasis. */
function bundle(): WorkspaceBackup {
  return {
    format: 'gspp-workspace', methodikScopes: [], methodikDecisions: [],
    storageSchemaVersion: 13,
    verbuende: [{ verbundId, name: 'Test', createdAt: timestamp, savedAt: timestamp }],
    documents: [{
      localId, verbundId, storageSchemaVersion: 13, rootType: 'catalog', oscalVersion: '1.1.3',
      trustClass: 'class-2-local-user', documentState: 'export-ready', createdAt: timestamp, savedAt: timestamp, source,
    }],
    drafts: [],
    bindings: [],
    reviewTrail: [
      {
        localId, sequence: 1, kind: 'checkpoint', createdAt: timestamp, documentState: 'export-ready', stand,
        diff: { version: 1, baseSequence: null, entries: [{ path: '/catalog/metadata/title', kind: 'changed', valueKind: 'string', marker: false }], truncated: false },
      },
      { localId, sequence: 2, kind: 'decision', createdAt: timestamp, decision: 'reviewed', stand, roleId: 'reviewer', partyUuids: [partyUuid], reason: 'geprüft' },
      { localId, sequence: 3, kind: 'decision', createdAt: timestamp, decision: 'approved', stand, actionUuid, roleId: 'reviewer', partyUuids: [partyUuid] },
      { localId, sequence: 4, kind: 'decision', createdAt: timestamp, decision: 'withdrawn', stand, withdraws: { sequence: 3, actionUuid } },
    ],
    reviewBaseline: [{ localId, sequence: 1, stand, source }],
    workspaceMeta: [{ id: 'workspace', databaseId: '66666666-6666-4666-8666-666666666666', storageSchemaVersion: 13, createdAt: timestamp, savedAt: timestamp }],
  };
}

type Mutation = (backup: WorkspaceBackup) => unknown;
const rejected: readonly (readonly [string, Mutation])[] = [
  ['baseline-stand-fremder-root', (b) => ({
    ...b,
    reviewTrail: [{ ...(b.reviewTrail[0] as object), stand: { ...stand, rootType: 'profile' } }],
    reviewBaseline: [{ ...b.reviewBaseline[0], stand: { ...stand, rootType: 'profile' } }],
  })],
  ['hash-version-unbekannt', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], stand: { ...stand, contentHash: { ...stand.contentHash, version: 999 } } }], reviewBaseline: [] })],
  ['hash-algorithmus-unbekannt', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], stand: { ...stand, contentHash: { ...stand.contentHash, algorithm: 'sha-1' } } }], reviewBaseline: [] })],
  ['checkpoint-diff-unbekannte-basis', (b) => ({ ...b, reviewTrail: [{ ...(b.reviewTrail[0] as object), diff: { version: 1, baseSequence: 1, entries: [], truncated: false } }] })],
  ['checkpoint-diff-falsche-basis-art', (b) => ({ ...b, reviewTrail: [{ ...(b.reviewTrail[0] as object), diff: { version: 1, baseSequence: null, entries: [], truncated: false, extra: true } }] })],
  ['checkpoint-diff-falscher-pfad', (b) => ({ ...b, reviewTrail: [{ ...(b.reviewTrail[0] as object), diff: { version: 1, baseSequence: null, entries: [{ path: 'catalog', kind: 'added', valueKind: 'object', marker: false }], truncated: false } }] })],
  ['sequenz-nicht-aufsteigend', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], sequence: 1 }] })],
  ['freigabe-ohne-aktions-uuid', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[2], actionUuid: undefined }] })],
  ['ruecknahme-ohne-ziel', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[3], withdraws: { sequence: 2, actionUuid } }] })],
  ['rolle-ohne-inhalt', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], roleId: '' }] })],
  ['partei-doppelt', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], partyUuids: [partyUuid, partyUuid] }] })],
  ['begruendung-zu-lang', (b) => ({ ...b, reviewTrail: [b.reviewTrail[0], { ...b.reviewTrail[1], reason: 'x'.repeat(1001) }] })],
  ['baseline-ohne-pruefpunkt', (b) => ({ ...b, reviewBaseline: [{ ...b.reviewBaseline[0], sequence: 2 }] })],
  ['baseline-stand-abweichend', (b) => ({ ...b, reviewBaseline: [{ ...b.reviewBaseline[0], stand: { ...stand, version: '2.0' } }] })],
  ['baseline-quelle-passt-nicht', (b) => ({ ...b, reviewBaseline: [{ ...b.reviewBaseline[0], source: makeSchemaValidOscalDocument('catalog', '1.2.2') }] })],
  ['baseline-doppelt', (b) => ({ ...b, reviewBaseline: [b.reviewBaseline[0], b.reviewBaseline[0]] })],
  ['trail-fehlt', (b) => ({ ...b, reviewTrail: undefined })],
  ['baseline-fehlt', (b) => ({ ...b, reviewBaseline: undefined })],
];

describe('workspace backup structure v13', () => {
  it('akzeptiert Trail, Entscheidungen und Vergleichsbasis in Dokumentreihenfolge', () => {
    expect(validWorkspaceBackupStructure(bundle())).toBe(true);
  });

  it('wählt den Validator nach format und lehnt jede andere Art ab', () => {
    const whole = bundle();
    const single: Record<string, unknown> = { ...whole, format: 'gspp-workspace-verbund' };
    delete single.workspaceMeta;
    delete single.methodikScopes;
    expect(adoptAnyBackup(whole)).toBe(whole);
    expect(adoptAnyBackup(single)).toBe(single);
    // Eine Verbundsicherung mit Metadaten ist weder die eine noch die andere Art.
    expect(adoptAnyBackup({ ...whole, format: 'gspp-workspace-verbund' })).toBeNull();
    for (const value of [{ ...whole, format: 'gspp-other' }, { ...whole, storageSchemaVersion: 14 }, null, []]) expect(adoptAnyBackup(value)).toBeNull();
  });

  it.each(rejected)('weist %s ab', (_name, mutate) => {
    expect(validWorkspaceBackupStructure(mutate(bundle()))).toBe(false);
  });

  it('nimmt Herkunftsvermerke im Entwurf nur als nichtleere Abbildung kleingeschriebener UUIDs an', () => {
    const withOrigins = (adoptionOrigins: unknown) => ({ ...bundle(), drafts: [{ localId, savedAt: timestamp, source, adoptionOrigins }] });
    expect(validWorkspaceBackupStructure(withOrigins({ [actionUuid]: verbundId, [partyUuid]: null }))).toBe(true);
    // Eine Sicherung der Version 7 kennt das Feld noch nicht.
    expect(adoptAnyBackup({ ...withOrigins({ [actionUuid]: verbundId }), storageSchemaVersion: 7, documents: bundle().documents.map(row => ({ ...row, storageSchemaVersion: 7 })), workspaceMeta: bundle().workspaceMeta.map(row => ({ ...row, storageSchemaVersion: 7 })) })).toBeNull();
    for (const invalid of [{}, [], { 'AAAAAAAA-0000-4000-8000-0000000000B1': verbundId }, { 'kein-uuid': null }, { [actionUuid]: 'Zweiter Verbund' }]) {
      expect(validWorkspaceBackupStructure(withOrigins(invalid))).toBe(false);
    }
  });

  it('akzeptiert historische Stände mit eigenem Root-Typ nach einem Root-Wechsel', () => {
    const backup = bundle();
    const historic = { ...stand, rootType: 'profile' as const };
    const trail = [
      { ...backup.reviewTrail[0], stand: historic, diff: { version: 1, baseSequence: null, entries: [], truncated: false } },
      { ...backup.reviewTrail[1], sequence: 2, stand: historic },
      { ...backup.reviewTrail[0], sequence: 3 },
    ];
    expect(validWorkspaceBackupStructure({ ...backup, reviewTrail: trail, reviewBaseline: [{ ...backup.reviewBaseline[0], sequence: 3 }] })).toBe(true);
  });

  it('validiert inkrementell in Abhängigkeitsreihenfolge', () => {
    const validator = createWorkspaceStructureValidator(13);
    const backup = bundle();
    for (const row of backup.verbuende) expect(validator.verbuende(row)).toBe(true);
    for (const row of backup.documents) expect(validator.documents(row)).toBe(true);
    for (const row of backup.drafts) expect(validator.drafts(row)).toBe(true);
    for (const row of backup.bindings) expect(validator.bindings(row)).toBe(true);
    for (const row of backup.reviewTrail) expect(validator.reviewTrail(row)).toBe(true);
    for (const row of backup.reviewBaseline) expect(validator.reviewBaseline(row)).toBe(true);
    for (const row of backup.workspaceMeta) expect(validator.workspaceMeta(row)).toBe(true);
    expect(validator.hasWorkspaceMeta).toBe(true);
    expect(validator.workspaceMeta(backup.workspaceMeta[0])).toBe(false);
  });

  it.each([1, 2])('weist Sicherungsdateien der Speicherversion %i ab', version => {
    const backup = bundle();
    const old = { ...backup, storageSchemaVersion: version };
    expect(validWorkspaceBackupStructure(old)).toBe(false);
    const { workspaceMeta, ...verbund } = old;
    expect(workspaceMeta).toHaveLength(1);
    expect(validVerbundBackupStructure({ ...verbund, format: 'gspp-workspace-verbund' })).toBe(false);
  });
});

describe('requirementPackage im Verbund (v5)', () => {
  const packageId = '77777777-7777-4777-8777-777777777777';
  const otherVerbund = '88888888-8888-4888-8888-888888888888';
  const profileStand = { ...stand, rootType: 'profile' as const };
  const withPackage = (requirementPackage: unknown, extra: (backup: WorkspaceBackup) => WorkspaceBackup = (backup) => backup) => {
    const backup = bundle();
    return extra({ ...backup, verbuende: [{ ...backup.verbuende[0], requirementPackage } as never] });
  };
  const valid = { packageId, baseline: { localId, stand: profileStand }, sourcePins: [{ kind: 'local', localId, stand: profileStand }] };

  it('akzeptiert ein Paket mit lokalem und vollständigem BSI-Pin sowie ein nicht auflösbares Paket', () => {
    expect(validWorkspaceBackupStructure(withPackage(valid))).toBe(true);
    const classOne = { kind: 'class-1', artifactKey: 'catalog-gspp', snapshotCommit: 'c'.repeat(40), contentSha256: 'b'.repeat(64) };
    expect(validWorkspaceBackupStructure(withPackage({ ...valid, sourcePins: [...valid.sourcePins, classOne] }))).toBe(true);
    const gone = '99999999-9999-4999-8999-999999999999';
    expect(validWorkspaceBackupStructure(withPackage({ ...valid, baseline: { localId: gone, stand: profileStand }, sourcePins: [{ kind: 'local', localId: gone, stand: profileStand }] }))).toBe(true);
  });

  it.each([
    ['einen SSP-Stand als Baseline', { ...valid, baseline: { localId, stand: { ...stand, rootType: 'system-security-plan' } } }],
    ['einen abweichenden lokalen Pin', { ...valid, sourcePins: [{ kind: 'local', localId, stand: { ...profileStand, version: '2' } }] }],
    ['einen unvollständigen BSI-Pin', { ...valid, sourcePins: [...valid.sourcePins, { kind: 'class-1', artifactKey: 'catalog-gspp', snapshotCommit: '', contentSha256: 'b'.repeat(64) }] }],
    ['eine ungültige packageId', { ...valid, packageId: 'P1' }],
    ['ein zusätzliches Feld', { ...valid, title: 'TITLE' }],
  ])('weist %s ab', (_name, requirementPackage) => {
    expect(validWorkspaceBackupStructure(withPackage(requirementPackage))).toBe(false);
  });

  it('weist eine Baseline aus einem anderen Verbund und eine doppelte packageId ab', () => {
    const foreign = withPackage(valid, (backup) => ({
      ...backup,
      verbuende: [...backup.verbuende, { verbundId: otherVerbund as VerbundId, name: 'VB', createdAt: timestamp, savedAt: timestamp }],
      documents: backup.documents.map((row) => ({ ...row, verbundId: otherVerbund as VerbundId })),
      drafts: [], bindings: [], reviewTrail: [], reviewBaseline: [],
    }));
    expect(validWorkspaceBackupStructure(foreign)).toBe(false);
    const twin = withPackage(valid, (backup) => ({
      ...backup,
      verbuende: [...backup.verbuende, { ...backup.verbuende[0], verbundId: otherVerbund as VerbundId, requirementPackage: { ...valid, baseline: { localId: otherVerbund, stand: profileStand }, sourcePins: [{ kind: 'local', localId: otherVerbund, stand: profileStand }] } as never }],
    }));
    expect(validWorkspaceBackupStructure(twin)).toBe(false);
  });

  it('kennt das Feld erst ab Speicherversion 5', () => {
    const validator = createWorkspaceStructureValidator(4);
    expect(validator.verbuende({ ...bundle().verbuende[0], requirementPackage: valid })).toBe(false);
  });
});

describe('Abgrenzung im Anwendungsbereich', () => {
  const scopeId = '77777777-7777-4777-8777-777777777777' as ScopeId;
  const item = buildScopeBoundary('88888888-8888-4888-8888-888888888888', { ...scopeBoundaryInput(undefined), organization: 'Verwaltung', sourceLabel: 'Abgrenzung v2', sourceIssuedAt: '2026-10-22', role: 'ISB', party: 'SiOrg' });
  const scope = { scopeId, name: 'Bereich', createdAt: timestamp, savedAt: timestamp, items: [item], evidence: [] } as unknown as WorkspaceScope;
  const withScope = (row: unknown): WorkspaceBackup => {
    const backup = bundle();
    return { ...backup, methodikScopes: [row as WorkspaceScope], verbuende: [{ ...backup.verbuende[0], scopeId }] };
  };

  it('nimmt genau einen geschlossenen Abgrenzungseintrag im Gesamt- und Verbundbündel an', () => {
    expect(validWorkspaceBackupStructure(withScope(scope))).toBe(true);
    const verbund: Record<string, unknown> = { ...withScope(scope), format: 'gspp-workspace-verbund' };
    delete verbund.workspaceMeta;
    expect(validVerbundBackupStructure(verbund)).toBe(true);
  });

  it('lehnt zweiten Eintrag, fremde Kategorie, Fremdfelder, nicht normalisierten Text und ungültiges Datum ab', () => {
    const invalid = [
      { ...scope, items: [item, { ...item, itemId: '99999999-9999-4999-8999-999999999999' }] },
      { ...scope, items: [{ ...item, category: 'context' }] },
      { ...scope, items: [{ ...item, extra: true }] },
      { ...scope, items: [{ ...item, details: { ...item?.details, extra: '' } }] },
      { ...scope, items: [{ ...item, details: { ...item?.details, organization: ' Verwaltung' } }] },
      { ...scope, items: [{ ...item, source: { label: 'Abgrenzung', issuedAt: '2026-02-30' } }] },
      { ...scope, items: [{ ...item, evidenceIds: ['x'] }] },
    ];
    for (const row of invalid) expect(validWorkspaceBackupStructure(withScope(row))).toBe(false);
  });

  it('kennt Einträge erst ab Speicherversion 6', () => {
    expect(createWorkspaceStructureValidator(5).methodikScopes(scope)).toBe(false);
    expect(createWorkspaceStructureValidator(5).methodikScopes({ ...scope, items: [] })).toBe(true);
    const v5 = { ...withScope({ ...scope, items: [] }), storageSchemaVersion: 5 };
    Reflect.deleteProperty(v5, 'methodikDecisions');
    expect(adoptAnyBackup({ ...v5, documents: v5.documents.map((row) => ({ ...row, storageSchemaVersion: 5 })), workspaceMeta: v5.workspaceMeta.map((row) => ({ ...row, storageSchemaVersion: 5 })) })).not.toBeNull();
  });
});

describe('Kontexteinträge im Anwendungsbereich (v7)', () => {
  const scopeId = '77777777-7777-4777-8777-777777777777' as ScopeId;
  const ID = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const entry = (category: ScopeContextItem['category'], id: number, overrides: Record<string, unknown> = {}) => ({
    itemId: ID(id), category, details: {}, evidenceIds: [], conflictsWith: [], supersedes: [], ...overrides,
  }) as ScopeContextItem;
  const boundary = buildScopeBoundary(ID(50), scopeBoundaryInput(undefined));
  const items = [boundary, entry('policy', 1, { content: 'Leitlinie 2026' }), entry('policy', 2, { supersedes: [ID(1)] }), entry('roles', 3, { conflictsWith: [ID(2)], reviewDueAt: '2027-01-31' }), entry('leadership-input', 4, { details: { purpose: 'other' } })];
  const scope = (rowItems: readonly unknown[], extra: Record<string, unknown> = {}) => ({ scopeId, name: 'Bereich', createdAt: timestamp, savedAt: timestamp, items: rowItems, evidence: [], ...extra });
  const whole = (row: unknown): Record<string, unknown> => {
    const backup = bundle();
    return { ...backup, methodikScopes: [row], verbuende: [{ ...backup.verbuende[0], scopeId }] };
  };
  const partition = (row: unknown): Record<string, unknown> => {
    const verbund: Record<string, unknown> = { ...whole(row), format: 'gspp-workspace-verbund' };
    delete verbund.workspaceMeta;
    return verbund;
  };
  const atVersion = (backup: Record<string, unknown>, version: number) => {
    const legacy = { ...backup };
    delete legacy.methodikDecisions;
    return {
      ...legacy, storageSchemaVersion: version,
      documents: (backup.documents as object[]).map((row) => ({ ...row, storageSchemaVersion: version })),
      ...(backup.workspaceMeta ? { workspaceMeta: (backup.workspaceMeta as object[]).map((row) => ({ ...row, storageSchemaVersion: version })) } : {}),
    };
  };

  it('nimmt Abgrenzung und Kontexteinträge mit Ersetzung im Gesamt- und Verbundbündel an', () => {
    expect(validWorkspaceBackupStructure(whole(scope(items)))).toBe(true);
    expect(validVerbundBackupStructure(partition(scope(items)))).toBe(true);
    expect(adoptAnyBackup(whole(scope(items)))).not.toBeNull();
  });

  it('lehnt beide Bündel bei Kategorie-, Feld-, Kennungs-, Singleton-, Zyklus-, Beleg- und Größenverstoß vollständig ab', () => {
    const invalid = [
      scope([...items, entry('context', 5, { category: 'risk' })]),
      scope([...items, entry('context', 5, { details: { extra: '' } })]),
      scope([...items, entry('context', 5, { extra: true })]),
      scope([...items, entry('context', 1)]),
      scope([...items, entry('policy', 5)]),
      scope([...items, entry('communication', 5), entry('communication', 6)]),
      scope([...items, entry('roles', 5, { supersedes: [ID(6)] }), entry('roles', 6, { supersedes: [ID(5)] })]),
      scope([...items, entry('roles', 5, { supersedes: [ID(1)] })]),
      scope([...items, entry('roles', 5, { conflictsWith: [ID(5)] })]),
      scope([...items, entry('roles', 5, { evidenceIds: [ID(9), ID(9)] })]),
      scope(items, { evidence: [{ evidenceId: ID(9) }] }),
      scope([...items, entry('context', 5, { content: 'x'.repeat(10 * 1024 * 1024) })]),
    ];
    for (const row of invalid) {
      expect(validWorkspaceBackupStructure(whole(row))).toBe(false);
      expect(validVerbundBackupStructure(partition(row))).toBe(false);
      expect(adoptAnyBackup(whole(row))).toBeNull();
      expect(adoptAnyBackup(partition(row))).toBeNull();
    }
  });

  it('übernimmt Bündel der Versionen 4 bis 6 nur mit den damals zulässigen Einträgen', () => {
    for (const version of [4, 5]) {
      expect(adoptAnyBackup(atVersion(whole(scope([])), version))).not.toBeNull();
      expect(adoptAnyBackup(atVersion(partition(scope([])), version))).not.toBeNull();
      expect(adoptAnyBackup(atVersion(whole(scope([boundary])), version))).toBeNull();
    }
    expect(adoptAnyBackup(atVersion(whole(scope([boundary])), 6))).not.toBeNull();
    expect(adoptAnyBackup(atVersion(partition(scope([boundary])), 6))).not.toBeNull();
    expect(adoptAnyBackup(atVersion(whole(scope(items)), 6))).toBeNull();
    expect(adoptAnyBackup(atVersion(partition(scope([entry('roles', 3)])), 6))).toBeNull();
    expect(createWorkspaceStructureValidator(6).methodikScopes(scope([entry('roles', 3)]))).toBe(false);
    expect(createWorkspaceStructureValidator(7).methodikScopes(scope(items))).toBe(true);
  });
  it('kennt die Kennzeichnung als Institutionsleitung erst ab Speicherversion 10', () => {
    const marked = [...items, entry('roles', 5, { details: { designation: 'institution-management' } }), entry('roles', 6, { details: { role: 'Stellvertretung', designation: 'institution-management' } })];
    for (const backup of [whole(scope(marked)), partition(scope(marked))]) {
      expect(adoptAnyBackup(atVersion(backup, 10))).not.toBeNull();
      expect(adoptAnyBackup(atVersion(backup, 9))).toBeNull();
    }
    expect(adoptAnyBackup(atVersion(whole(scope(items)), 9))).not.toBeNull();
    expect(adoptAnyBackup(atVersion(partition(scope(items)), 9))).not.toBeNull();
    expect(createWorkspaceStructureValidator(9).methodikScopes(scope(marked))).toBe(false);
    expect(createWorkspaceStructureValidator(10).methodikScopes(scope(marked))).toBe(true);
    for (const designation of ['other', '']) {
      const row = scope([...items, entry('roles', 5, { details: { designation } })]);
      expect(adoptAnyBackup(whole(row))).toBeNull();
      expect(adoptAnyBackup(partition(row))).toBeNull();
    }
  });

  it('kennt Prüfbelege und Änderungsanlässe erst ab Speicherversion 12, auch als leere Listen', () => {
    for (const lists of [{ riskReviews: [] }, { riskChanges: [] }]) {
      for (const backup of [whole(scope(items, lists)), partition(scope(items, lists))]) {
        expect(adoptAnyBackup(backup)).not.toBeNull();
        expect(adoptAnyBackup(atVersion(backup, 11))).toBeNull();
      }
    }
    expect(adoptAnyBackup(atVersion(whole(scope(items)), 11))).not.toBeNull();
    expect(adoptAnyBackup(atVersion(partition(scope(items)), 11))).not.toBeNull();
  });

  it('lehnt einen Prüfbeleg und einen Änderungsanlass mit derselben ID in beiden Bündeln ab', () => {
    const responsibility = { role: 'ISB', party: 'Stabsstelle' };
    const lists = (changeId: string) => ({
      riskReviews: [{ reviewId: 'abcdef00-0000-4000-8000-000000000000', reviewedAt: timestamp, responsibility, description: 'geprüft', frameworkItemId: null, frameworkDigest: null, coveredChanges: [], riskReviews: [] }],
      riskChanges: [{ changeId, occurredAt: timestamp, type: 'planned-material-change', description: 'Umzug', source: { label: 'Auftrag' }, responsibility }],
    });
    for (const wrap of [whole, partition]) {
      expect(adoptAnyBackup(wrap(scope(items, lists(ID(9)))))).not.toBeNull();
      expect(adoptAnyBackup(wrap(scope(items, lists('ABCDEF00-0000-4000-8000-000000000000'))))).toBeNull();
    }
  });

  it('misst die Größengrenze ohne Speicherstempel, damit sie in Datei, Speicher und Export gleich ausfällt', () => {
    const row = scope([]);
    const full = { ...row, name: 'x'.repeat(10 * 1024 * 1024 - new TextEncoder().encode(JSON.stringify({ ...row, savedAt: undefined })).byteLength + row.name.length) };
    for (const stamps of [{}, { savedAt: '2026-10-16T12:00:00Z' }, { backupSavedAt: '2026-10-16T12:00:00Z' }, { savedAt: '2026-10-16T12:00:00Z', backupSavedAt: timestamp }]) {
      expect(createWorkspaceStructureValidator(11).methodikScopes({ ...full, ...stamps })).toBe(true);
    }
    expect(createWorkspaceStructureValidator(11).methodikScopes({ ...full, name: `${full.name}x` })).toBe(false);
  });
});
