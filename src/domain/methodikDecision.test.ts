import { expect, it } from 'vitest';
import {
  evaluateMethodikDecision, methodikHash, methodikProjection, validMethodikDecision,
  type LocalSubject, type MethodikDecision, type OrderProjection,
} from '@/domain/methodikDecision';
import { emptyRiskFramework } from '@/domain/riskFramework';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';

// Scope-Vertrag §10, Orakel F16. D1, va und vb sind wörtliche Test-IDs.
const fixture = {
  "scopeId": "50000000-0000-4000-8000-000000000001",
  "name": "Beispielinstitution",
  "createdAt": "2026-10-01T08:00:00Z",
  "savedAt": "2026-10-28T08:00:00Z",
  "items": [
    {
      "itemId": "50000000-0000-4000-8000-000000000011",
      "category": "scope",
      "content": "Antragsbearbeitung",
      "details": {
        "organization": "Fachbereich A",
        "processCoverage": "Antragseingang, Bescheid",
        "infrastructure": "Standort 1",
        "externalParties": "Rechenzentrum X",
        "interfaces": "Bürgerportal",
        "exclusions": "keine; alle Prozesse des Fachbereichs"
      },
      "source": {
        "label": "Scope-Beschluss",
        "version": "1.0"
      },
      "responsibility": {
        "role": "ISB",
        "party": "Stabsstelle"
      },
      "evidenceIds": [
        "50000000-0000-4000-8000-000000000022",
        "50000000-0000-4000-8000-000000000021"
      ]
    },
    {
      "itemId": "50000000-0000-4000-8000-000000000012",
      "category": "policy",
      "content": "Leitlinie 2.0",
      "details": {
        "objectives": "O",
        "strategy": "S",
        "securityOrganization": "SO",
        "managementCommitment": "MC",
        "communication": "C"
      },
      "source": {
        "label": "Leitlinie",
        "issuedAt": "2026-10-20"
      },
      "responsibility": {
        "role": "Leitung",
        "party": "Behördenleitung"
      },
      "evidenceIds": [
        "50000000-0000-4000-8000-000000000022"
      ]
    }
  ],
  "evidence": [
    {
      "evidenceId": "50000000-0000-4000-8000-000000000021",
      "title": "Scope-Protokoll",
      "sourceVersion": "1.0",
      "recordedAt": "2026-10-02T08:00:00Z",
      "target": {
        "kind": "local-document",
        "localId": "D1",
        "stand": {
          "rootType": "system-security-plan",
          "uuid": "11111111-1111-4111-8111-111111111111",
          "lastModified": "2026-10-20T08:00:00Z",
          "version": "1",
          "oscalVersion": "1.2.2",
          "contentHash": {
            "version": 1,
            "algorithm": "sha-256",
            "value": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
          }
        }
      }
    },
    {
      "evidenceId": "50000000-0000-4000-8000-000000000022",
      "title": "Leitlinie 2.0",
      "issuedAt": "2026-10-20",
      "recordedAt": "2026-10-21T08:00:00Z",
      "target": {
        "kind": "external",
        "locator": "DMS/ISMS/Leitlinie"
      }
    }
  ]
};
// Die Vertragsprobe lässt die leeren ID-Listen weg. Gespeicherte Einträge enthalten sie.
function asScope(data: typeof fixture): WorkspaceScope {
  return { ...data, items: data.items.map(item => ({ ...item, conflictsWith: [], supersedes: [] })) } as unknown as WorkspaceScope;
}
const scope = asScope(fixture);
const { scopeId } = scope;
const subject = { kind: 'scope', scopeId } as const;
const present = new Map([[scope.evidence[0].evidenceId, 'present' as const]]);
const basis = 'methodik-subject/1:sha-256:be6df9b5d75ebd08956111fe1c93a684bb20ac2dec3acfe1cd06035b4b0deb5e';

function hash(data = fixture, target: LocalSubject = subject, members = ['va', 'vb'], resolutions: Parameters<typeof methodikProjection>[3] = present) {
  const projection = methodikProjection(asScope(data), target, members, resolutions);
  if (!projection) throw new Error('Fehlende Projektion');
  return methodikHash(projection);
}

it('reproduziert beide F16-Hashes und schließt Reihenfolge, Byte-Stand und Zeitstempel aus', async () => {
  expect(await hash()).toBe(basis);
  const copy = structuredClone(fixture);
  const [local, external] = copy.evidence;
  Object.assign(local.target.stand!, { lastModified: '2026-10-20T08:00:00+00:00', contentHash: { value: 'b'.repeat(64) } });
  local.target.stand!.rootType = 'catalog';
  local.recordedAt = copy.savedAt;
  Object.assign(external.target, { checkedAt: copy.savedAt });
  Object.assign(copy, { savedAt: copy.createdAt, createdAt: copy.savedAt, backupSavedAt: copy.savedAt });
  copy.items[0].evidenceIds.reverse();
  copy.items.reverse();
  copy.evidence.reverse();
  expect(await hash(copy, subject, ['vb', 'va'])).toBe(basis);
  local.sourceVersion = '1.1';
  expect(await hash(copy)).toBe('methodik-subject/1:sha-256:70eff9d5a2c713967ea48c3817f38ab352fabae17aeebce7c10d4a23fef60dab');
});

it('bindet Einträge, Quellen, Belegindex, Zielauflösung, Zuordnung und Mitgliedschaft', async () => {
  const changes: ((data: typeof fixture) => void)[] = [
    data => { data.name += ' X'; }, data => { data.items[0].content += ' X'; },
    data => { data.items[0].responsibility.party += ' X'; }, data => { data.items[0].evidenceIds.pop(); },
    data => { data.evidence[0].title += ' X'; }, data => { data.evidence[1].issuedAt = '2026-10-21'; },
    data => { data.evidence[1].target.locator += '/2'; }, data => { data.evidence.pop(); },
    data => { data.evidence[0].target.stand!.uuid = crypto.randomUUID(); },
    data => { Object.assign(data.evidence[0].target, { resourceUuid: crypto.randomUUID() }); },
    data => { Object.assign(data.evidence[1], { unavailableReason: 'Verloren' }); },
  ];
  for (const change of changes) {
    const copy = structuredClone(fixture);
    change(copy);
    expect(await hash(copy)).not.toBe(basis);
  }
  expect(await hash(fixture, subject, ['va'])).not.toBe(basis);
  expect(await hash(fixture, subject, ['va', 'vb'], new Map())).not.toBe(basis);
});

it('bindet je Risikorahmen-Slot die Menge seiner Belege ohne die Eingabe umzusortieren', async () => {
  const itemId = crypto.randomUUID();
  const ids = scope.evidence.map(row => row.evidenceId);
  const slotHash = (target: LocalSubject, evidenceIds: string[]) => {
    const item = {
      itemId, category: 'leadership-input', evidenceIds: ids, conflictsWith: [], supersedes: [],
      details: { purpose: 'other', subjectTitle: 'Rahmen', riskFramework: { ...emptyRiskFramework(), roles: { evidenceIds } } },
    } as const;
    return methodikHash(methodikProjection({ ...scope, items: [item] }, target, [], present)!);
  };
  for (const target of [subject, { kind: 'other', scopeId, itemId }] as const) {
    const reversed = [...ids].reverse();
    const expected = await slotHash(target, ids);
    expect(await slotHash(target, reversed)).toBe(expected);
    expect(reversed).toEqual([...ids].reverse());
    expect(await slotHash(target, ids.slice(1))).not.toBe(expected);
  }
});

it('begrenzt Einzelvorlagen und Ressourcen auf einschlägige Einträge und zugeordnete Belege', async () => {
  const policy = { kind: 'policy', scopeId, itemId: scope.items[1].itemId } as const;
  const copy = structuredClone(fixture);
  copy.items[0].content += ' X';
  copy.evidence[0].title += ' X';
  expect(await hash(copy, policy)).toBe(await hash(fixture, policy));
  copy.evidence[1].issuedAt = '2026-10-21';
  expect(await hash(copy, policy)).not.toBe(await hash(fixture, policy));
  const items = (['other', 'resources'] as const).map(purpose => ({
    itemId: crypto.randomUUID(), category: 'leadership-input' as const, details: { purpose, subjectTitle: 'Vorlage' },
    evidenceIds: [scope.evidence[0].evidenceId], conflictsWith: [], supersedes: [],
  }));
  const data = { ...scope, items };
  const other = { kind: 'other', scopeId, itemId: items[0].itemId } as const;
  const project = (target: LocalSubject) => methodikProjection(data, target, [], present);
  expect(project(other)?.scope.items).toMatchObject([items[0]]);
  expect(project(other)?.evidenceTargets).toHaveLength(1);
  expect(project({ kind: 'resources', scopeId })?.scope.items).toMatchObject([items[1]]);
  expect(project(policy)).toBeNull();
  items[0].details.subjectTitle = ' ';
  expect(project(other)).toBeNull();
  expect(project({ ...subject, scopeId: crypto.randomUUID() as ScopeId })).toBeNull();
});

const common = {
  subject, scopeId, party: 'Person A', reason: 'Geprüft', role: { itemId: crypto.randomUUID(), title: 'Leitung' },
  recordedAt: scope.savedAt, decidedAt: scope.createdAt,
};
const approval = { ...common, decisionId: crypto.randomUUID(), decision: 'approved', sequence: 1, boundHash: basis, validUntil: '2026-11-01' } as const;
const withdrawal = { ...common, decisionId: crypto.randomUUID(), decision: 'withdrawn', sequence: 2, withdraws: approval.decisionId } as const;

it('validiert geschlossene Zeilen, Varianten, echte Kalendertage und Rollen', () => {
  expect(validMethodikDecision(approval)).toBe(true);
  expect(validMethodikDecision(withdrawal)).toBe(true);
  for (const patch of [
    { extra: true }, { decision: 'pending' }, { subject: { kind: 'process-protection', scopeId } },
    { subject: { kind: 'policy', scopeId } }, { subject: { ...subject, itemId: crypto.randomUUID() } },
    { role: { ...common.role, itemId: 'a' } }, { role: { ...common.role, title: ' ' } }, { role: { ...common.role, title: ' x' } },
    { party: ' ' }, { reason: '' }, { boundHash: basis.toUpperCase() }, { withdraws: approval.decisionId },
    { validUntil: '2026-02-29' }, { decidedAt: '2026-02-30T08:00:00Z' }, { sequence: 0 }, { projection: {} },
  ]) expect(validMethodikDecision({ ...approval, ...patch })).toBe(false);
  expect(validMethodikDecision({ ...withdrawal, boundHash: basis })).toBe(false);
});

it('wertet die Sequenz aus, nennt gleichzeitige Ursachen und reaktiviert keine Rücknahme', () => {
  const read = (rows: MethodikDecision[], day = '2026-11-01', hash = basis) => evaluateMethodikDecision(scope, subject, rows, { hash }, day);
  expect(read([]).state).toBe('none');
  expect(read([{ ...approval, reason: '' }])).toMatchObject({ state: 'conflict', causes: ['Ungültige Entscheidungszeile'] });
  expect(read([approval], '2026-02-29')).toMatchObject({ state: 'conflict', causes: ['Ungültiger Prüftag'] });
  expect(evaluateMethodikDecision({ ...scope, scopeId: crypto.randomUUID() as ScopeId }, subject, [approval], { hash: basis }, '2026-11-01'))
    .toMatchObject({ state: 'conflict', causes: ['Gegenstand nicht auflösbar'] });
  expect(read([approval]).state).toBe('approved');
  // Der Prüftag ist keine historische Abfrage. Er testet das Geltungsende der letzten dokumentierten Erklärung.
  expect(read([approval], '2026-09-30')).toMatchObject({ state: 'approved', latest: approval });
  expect(read([approval], '2026-11-02', 'abweichend')).toMatchObject({ state: 'stale', causes: ['Freigabe überholt', 'Geltung abgelaufen'] });
  expect(read([withdrawal, approval])).toMatchObject({ state: 'withdrawn', latest: withdrawal });
  const renewed = { ...approval, sequence: 3, decisionId: crypto.randomUUID() };
  expect(read([approval, withdrawal, renewed]).state).toBe('approved');
  for (const rows of [[renewed], [approval, approval], [withdrawal], [approval, { ...withdrawal, withdraws: crypto.randomUUID() }],
    [approval, withdrawal, renewed, { ...withdrawal, decisionId: crypto.randomUUID(), sequence: 4 }],
    [{ ...approval, subject: { kind: 'resources' as const, scopeId } }]]) expect(read(rows).state).toBe('conflict');
  expect(evaluateMethodikDecision(scope, subject, [], null, '2026-11-01').state).toBe('conflict');
});

it('trennt die heutige Rollenauflösung vom unveränderten Ereignis und seinen Fristen', () => {
  const role = {
    itemId: approval.role.itemId, category: 'roles', details: { role: approval.role.title, designation: 'institution-management' },
    supersedes: [], conflictsWith: [], evidenceIds: [],
  } as const;
  const marked = { ...scope, items: [role] };
  const unmarked = { ...scope, items: [{ ...role, details: { role: role.details.role } }] };
  const replaced = { ...scope, items: [role, { ...role, itemId: crypto.randomUUID(), supersedes: [role.itemId] }] };
  const read = (data: WorkspaceScope, day = '2026-11-01') =>
    evaluateMethodikDecision(data, subject, [approval], { hash: basis }, day);
  expect(read(unmarked)).toMatchObject({ state: 'approved', roleFinding: 'Rolle nicht als Institutionsleitung gekennzeichnet' });
  expect(read(marked)).toMatchObject({ state: 'approved', latest: approval, roleFinding: undefined });
  expect(read(replaced)).toMatchObject({ state: 'approved', latest: approval, roleFinding: 'Rolle nicht mehr in den Grundlagen' });
  expect(read(replaced, '2026-11-02')).toMatchObject({ state: 'stale', causes: ['Geltung abgelaufen'], roleFinding: 'Rolle nicht mehr in den Grundlagen' });
});

it('nimmt die externe Reihenfolgeprojektion entgegen und validiert auch die Beschreibungen geschlossen', async () => {
  const target = { kind: 'process-order', scopeId } as const;
  const description = { sspUuid: crypto.randomUUID(), approvalUuid: crypto.randomUUID(), contentHash: 'process-cia/3:sha-256:' + 'a'.repeat(64) };
  const process = { processUuid: crypto.randomUUID(), priority: 1, descriptions: [description] };
  const projection: OrderProjection = { subject: target, processes: [process] };
  const boundHash = await methodikHash(projection);
  const row = { ...approval, subject: target, projection, boundHash };
  expect(validMethodikDecision(row)).toBe(true);
  for (const processes of [[], [{ ...process, priority: null }], [{ ...process, descriptions: [] }],
    [{ ...process, descriptions: [{ ...description, approvalUuid: null, contentHash: null }] }]]) {
    expect(validMethodikDecision({ ...row, projection: { subject: target, processes } })).toBe(false);
  }
  expect(validMethodikDecision({ ...row, projection: { subject: target, processes: [{ ...process, descriptions: [{ ...description, extra: true }] }] } })).toBe(false);
  const incomplete = { subject: target, processes: [{ ...process, descriptions: [{ ...description, approvalUuid: null, contentHash: null }] }] };
  expect(validMethodikDecision({ ...withdrawal, subject: target, projection: incomplete })).toBe(true);
  expect(evaluateMethodikDecision(scope, target, [row], { hash: boundHash }, '2026-11-01'))
    .toMatchObject({ state: 'conflict', causes: ['Gegenstand nicht auflösbar'] });
  expect(evaluateMethodikDecision(scope, target, [row], { hash: boundHash, projection: incomplete }, '2026-11-01'))
    .toMatchObject({ state: 'stale', causes: ['Freigabe überholt'] });
  expect(evaluateMethodikDecision(scope, target, [row], { hash: boundHash, projection }, '2026-11-01').state).toBe('approved');
});

it('verlangt je Ebene der Reihenfolge eindeutige und sortierte UUIDs in Datei und Lesestand', async () => {
  const target = { kind: 'process-order', scopeId } as const;
  const first = 'aaaaaaaa-0000-4000-8000-000000000001';
  const second = 'bbbbbbbb-0000-4000-8000-000000000002';
  const a = { sspUuid: first, approvalUuid: crypto.randomUUID(), contentHash: 'process-cia/3:sha-256:' + 'b'.repeat(64) };
  const b = { ...a, sspUuid: second, approvalUuid: crypto.randomUUID() };
  const one = { processUuid: first, priority: 1, descriptions: [a, b] };
  const two = { processUuid: second, priority: 2, descriptions: [a] };
  const projection = { subject: target, processes: [one, two] };
  const row = { ...approval, subject: target, projection, boundHash: await methodikHash(projection) };
  expect(validMethodikDecision(row)).toBe(true);
  for (const processes of [
    [one, { ...two, processUuid: first.toUpperCase() }], [two, one],
    [{ ...one, descriptions: [a, { ...b, sspUuid: first.toUpperCase() }] }], [{ ...one, descriptions: [b, a] }],
  ]) {
    const invalid = { subject: target, processes };
    const hash = await methodikHash(invalid);
    expect(validMethodikDecision({ ...row, projection: invalid, boundHash: hash })).toBe(false);
    expect(evaluateMethodikDecision(scope, target, [row], { hash, projection: invalid }, '2026-11-01').state).toBe('conflict');
  }
});
