import { describe, expect, it } from 'vitest';
import { parseSspDocument } from '@/adapters/oscalSspDocument';
import { SSP_ADAPTER_DIAGNOSTIC_CODES } from '@/adapters/oscalSspReaders';
import { addSspItem, moveSspItem, readSspValue, removeSspItem, setSspValue, SspPatchError, type SspPath } from '@/domain/sspAuthoring';
import { implementedRequirementPath, patchImplementedRequirement, SSP_IMPLEMENTED_REQUIREMENTS_PATH } from '@/domain/sspImplementedRequirements';
import { commitSspSave } from '@/domain/sspSave';
import { makeFullSsp, SSP_FIXTURE_IDS as ids, withSspBody } from '@/test/fixtures/systemSecurityPlans';
import { runEditRoundTrip, runNoOpRoundTrip } from '@/test/oscalRoundTrip';

const requirements = (source: unknown) => readSspValue(source, SSP_IMPLEMENTED_REQUIREMENTS_PATH) as Array<Record<string, unknown>>;

function code(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof SspPatchError) return error.code;
    throw error;
  }
  return undefined;
}

const setRemarks = (value: string) => (source: unknown, path: SspPath) => setSspValue(source, [...path, 'remarks'], value);

describe('implementedRequirementPath', () => {
  it('findet den Datensatz über die UUID, unabhängig von der Schreibweise', () => {
    const source = makeFullSsp();
    expect(implementedRequirementPath(source, ids.requirementWithStatement)).toEqual([...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1]);
    expect(implementedRequirementPath(source, ids.requirementWithStatement.toUpperCase())).toEqual([...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1]);
  });

  it('meldet ein fehlendes und ein mehrdeutiges Ziel, statt zu raten', () => {
    expect(code(() => implementedRequirementPath(makeFullSsp(), ids.statement))).toBe('SSP_ITEM_NOT_FOUND');
    expect(code(() => implementedRequirementPath({}, ids.statement))).toBe('SSP_ITEM_NOT_FOUND');
    const duplicate = withSspBody(makeFullSsp(), (body) => {
      body['control-implementation']['implemented-requirements'][1].uuid = ids.requirementWithComponents.toUpperCase();
    });
    expect(code(() => implementedRequirementPath(duplicate, ids.requirementWithComponents))).toBe('SSP_REQUIREMENT_AMBIGUOUS');
  });
});

describe('patchImplementedRequirement', () => {
  it('ändert genau den gewählten Datensatz und erhält Nachbarn, Statements, by-components und Rollenreferenzen', () => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const next = patchImplementedRequirement(source, ids.requirementWithComponents, setRemarks('Gezielte Änderung.'));

    expect(source).toEqual(before);
    const [changed, neighbour] = requirements(next);
    const [original, originalNeighbour] = requirements(before);
    expect(changed).toEqual({ ...original, remarks: 'Gezielte Änderung.' });
    expect(Object.keys(changed)).toEqual([...Object.keys(original), 'remarks']);
    expect(changed['by-components']).toEqual(original['by-components']);
    expect(changed['responsible-roles']).toEqual(original['responsible-roles']);
    expect(neighbour).toEqual(originalNeighbour);
    expect(JSON.stringify(next)).toBe(JSON.stringify(withSspBody(before, (body) => {
      body['control-implementation']['implemented-requirements'][0].remarks = 'Gezielte Änderung.';
    })));
  });

  it('erhält vorhandene Statement-Inhalte bei einer Änderung innerhalb des Statements', () => {
    const source = makeFullSsp();
    const next = patchImplementedRequirement(source, ids.requirementWithStatement, (current, path) =>
      addSspItem(current, [...path, 'statements', 0, 'props'], { name: 'marking', value: 'synthetisch' }));
    const [statement] = requirements(next)[1].statements as Array<Record<string, unknown>>;
    const [originalStatement] = requirements(source)[1].statements as Array<Record<string, unknown>>;
    expect(statement).toEqual({ ...originalStatement, props: [{ name: 'marking', value: 'synthetisch' }] });
    expect(requirements(next)[0]).toEqual(requirements(source)[0]);
  });

  it('erlaubt Entfernen und Verschieben innerhalb des Datensatzes', () => {
    const source = makeFullSsp();
    const moved = patchImplementedRequirement(source, ids.requirementWithComponents, (current, path) => moveSspItem(current, [...path, 'by-components'], 0, 1));
    expect((requirements(moved)[0]['by-components'] as Array<{ uuid: string }>).map((item) => item.uuid)).toEqual([ids.bySoftware, ids.byThisSystem]);
    const removed = patchImplementedRequirement(source, ids.requirementWithComponents, (current, path) => removeSspItem(current, [...path, 'set-parameters'], 0));
    expect(requirements(removed)[0]).not.toHaveProperty('set-parameters');
  });

  it.each([
    ['uuid', 'aaaaaaaa-0000-4000-8000-000000000001'],
    ['control-id', 'GC.1.2'],
  ])('weist eine Änderung der Identität %s ab', (field, value) => {
    const source = makeFullSsp();
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, (current, path) => setSspValue(current, [...path, field], value))))
      .toBe('SSP_REQUIREMENT_IDENTITY');
  });

  it.each<[string, (source: unknown, path: SspPath) => unknown, string]>([
    ['Nachbardatensatz', (source) => setSspValue(source, [...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1, 'remarks'], 'Fremd'), 'SSP_REQUIREMENT_PATCH_OUTSIDE'],
    ['Metadaten', (source) => setSspValue(source, ['metadata', 'title'], 'Fremd'), 'SSP_REQUIREMENT_PATCH_OUTSIDE'],
    ['ungültiges Ergebnis', () => undefined, 'SSP_REQUIREMENT_PATCH_OUTSIDE'],
    ['Reihenfolge der Liste', (source) => moveSspItem(source, SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1, 0), 'SSP_REQUIREMENT_IDENTITY'],
    ['Entfernen des Datensatzes', (source, path) => removeSspItem(source, SSP_IMPLEMENTED_REQUIREMENTS_PATH, path.at(-1) as number), 'SSP_REQUIREMENT_IDENTITY'],
  ])('weist eine Änderung außerhalb des Datensatzes ab: %s', (_case, edit, expected) => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, edit))).toBe(expected);
    expect(source).toEqual(before);
  });

  it('schützt die Quelle vor In-place-Änderungen des Callbacks', () => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const inPlaceTitle = (current: unknown) => {
      (current as { 'system-security-plan': { metadata: { title: string } } })['system-security-plan'].metadata.title = 'Fremd';
      return current;
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, inPlaceTitle))).toBe('SSP_REQUIREMENT_PATCH_OUTSIDE');
    const inPlaceUuid = (current: unknown, path: SspPath) => {
      (readSspValue(current, path) as Record<string, unknown>).uuid = 'aaaaaaaa-0000-4000-8000-000000000001';
      return current;
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, inPlaceUuid))).toBe('SSP_REQUIREMENT_IDENTITY');
    const changeThenThrow = (current: unknown, path: SspPath) => {
      (readSspValue(current, path) as Record<string, unknown>).remarks = 'Halb geschrieben';
      throw new SspPatchError('SSP_PATH_INVALID');
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, changeThenThrow))).toBe('SSP_PATH_INVALID');
    expect(source).toEqual(before);
  });

  it('erkennt eine Normalisierung von -0 außerhalb des Datensatzes', () => {
    const source = withSspBody(makeFullSsp(), (body) => {
      (body['control-implementation'] as unknown as Record<string, unknown>).props = [{ name: 'marking', value: 'x', 'gspp-test': -0 }];
    });
    const viaJson = (current: unknown, path: SspPath) => setSspValue(JSON.parse(JSON.stringify(current)), [...path, 'remarks'], 'Neu');
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, viaJson))).toBe('SSP_REQUIREMENT_PATCH_OUTSIDE');
    expect(Object.is(((readSspValue(source, ['control-implementation', 'props']) as Array<Record<string, unknown>>)[0])['gspp-test'], -0)).toBe(true);
  });

  it.each<[string, unknown]>([['NaN', Number.NaN], ['undefined', undefined]])('weist einen Wert ohne JSON-Darstellung außerhalb des Datensatzes ab: %s', (_case, value) => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const edit = (current: unknown, path: SspPath) => {
      const next = setSspValue(current, [...path, 'remarks'], 'Neu');
      (readSspValue(next, ['control-implementation']) as Record<string, unknown>).description = value;
      return next;
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithComponents, edit))).toBe('SSP_REQUIREMENT_PATCH_OUTSIDE');
    expect(source).toEqual(before);
  });

  it.each<[string, unknown]>([['NaN', Number.NaN], ['undefined', undefined]])('weist einen Wert ohne JSON-Darstellung im Datensatz ab: %s', (_case, value) => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const edit = (current: unknown, path: SspPath) => addSspItem(current, [...path, 'responsible-roles'], { 'role-id': 'owner', 'party-uuids': value });
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithStatement, edit))).toBe('SSP_REQUIREMENT_VALUE_INVALID');
    expect(source).toEqual(before);
    expect(requirements(patchImplementedRequirement(source, ids.requirementWithStatement, setRemarks('OK')))[1].remarks).toBe('OK');
  });

  it.each<[string, (record: Record<string, unknown>) => void]>([
    ['Funktion', (record) => { record.remarks = () => 'x'; }],
    ['geteilter Container', (record) => { const shared = { name: 'a', value: 'b' }; record.props = [shared, shared]; }],
    ['fremder Prototyp', (record) => { record.remarks = new Date(0); }],
  ])('weist einen Datensatz außerhalb der Graphgrenze ab, bevor geklont wird: %s', (_case, mutate) => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const edit = (current: unknown, path: SspPath) => {
      mutate(readSspValue(current, path) as Record<string, unknown>);
      return current;
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithStatement, edit))).toBe('SSP_REQUIREMENT_VALUE_INVALID');
    expect(source).toEqual(before);
  });

  it.each<[string, (list: unknown[], body: Record<string, unknown>) => void]>([
    ['Array-Zusatzschlüssel', (list) => { (list as unknown as Record<string, unknown>).extra = undefined; }],
    ['Funktion', (_list, body) => { body.remarks = () => 'x'; }],
  ])('weist einen Verstoß gegen die Graphgrenze außerhalb des Datensatzes ab: %s', (_case, mutate) => {
    const source = makeFullSsp();
    const before = structuredClone(source);
    const edit = (current: unknown, path: SspPath) => {
      const next = setSspValue(current, [...path, 'remarks'], 'Neu');
      mutate(readSspValue(next, SSP_IMPLEMENTED_REQUIREMENTS_PATH) as unknown[], readSspValue(next, ['control-implementation']) as Record<string, unknown>);
      return next;
    };
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithStatement, edit))).toBe('SSP_REQUIREMENT_PATCH_OUTSIDE');
    expect(source).toEqual(before);
  });

  it('weist das Entfernen des letzten Datensatzes als Änderung außerhalb ab', () => {
    const source = makeFullSsp();
    expect(code(() => patchImplementedRequirement(source, ids.requirementWithStatement, (current, path) =>
      removeSspItem(current, SSP_IMPLEMENTED_REQUIREMENTS_PATH, path.at(-1) as number)))).toBe('SSP_REQUIREMENT_PATCH_OUTSIDE');
  });

  it('repariert unauflösbare Rollen- und Komponentenreferenzen nicht, sondern lässt sie diagnostiziert', () => {
    const source = withSspBody(makeFullSsp(), (body) => {
      const requirement = body['control-implementation']['implemented-requirements'][0];
      requirement['responsible-roles'] = [{ 'role-id': 'unbekannte-rolle', 'party-uuids': ['aaaaaaaa-0000-4000-8000-0000000000ff'] }];
      requirement['by-components']![1]['component-uuid'] = 'aaaaaaaa-0000-4000-8000-0000000000fe';
    });
    const next = patchImplementedRequirement(source, ids.requirementWithComponents, setRemarks('Gezielte Änderung.'));
    expect(requirements(next)[0]['responsible-roles']).toEqual(requirements(source)[0]['responsible-roles']);
    expect((requirements(next)[0]['by-components'] as Array<Record<string, unknown>>)[1]['component-uuid']).toBe('aaaaaaaa-0000-4000-8000-0000000000fe');
    const codes = parseSspDocument(next, { trustClass: 'class-2-local-user' }).view.diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes).toEqual(expect.arrayContaining([
      SSP_ADAPTER_DIAGNOSTIC_CODES.ROLE_REFERENCE_UNRESOLVED,
      SSP_ADAPTER_DIAGNOSTIC_CODES.PARTY_REFERENCE_UNRESOLVED,
      SSP_ADAPTER_DIAGNOSTIC_CODES.COMPONENT_REFERENCE_UNRESOLVED,
    ]));
  });
});

describe('Schreibpfad im Speicher- und Round-trip-Vertrag', () => {
  const stamp = { uuid: 'aaaaaaaa-0000-4000-8000-000000000099', lastModified: '2026-12-13T10:00:00Z' };

  it('Edit-Round-trip: die gezielte Änderung ist die einzige Differenz; UUIDs, Quelle und Schema bleiben gültig', async () => {
    const descriptionPath = [...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 0, 'by-components', 1, 'description'];
    const result = await runEditRoundTrip({
      fixtureText: JSON.stringify(makeFullSsp()),
      edit: { op: 'replace', path: ['system-security-plan', ...descriptionPath], value: 'Geänderte Umsetzungsaussage.' },
      stamp,
      exportDocument: (parsed, { lastModified }) => commitSspSave(parsed, patchImplementedRequirement(parsed, ids.requirementWithComponents,
        (current, path) => setSspValue(current, [...path, 'by-components', 1, 'description'], 'Geänderte Umsetzungsaussage.')), lastModified).source,
    });
    expect(result).toMatchObject({
      status: 'passed',
      graph: { status: 'passed', unexpected: [], missing: [] },
      identities: { status: 'passed', findings: [] },
      stages: { schemaValidation: { status: 'passed' } },
    });
  });

  it('No-op: ein Patch mit unverändertem Wert ändert weder Inhalt noch last-modified noch Root-UUID', async () => {
    const stored = makeFullSsp();
    const fixtureText = JSON.stringify(stored);
    const unchanged = patchImplementedRequirement(stored, ids.requirementWithComponents, (current, path) =>
      setSspValue(current, [...path, 'by-components', 0, 'description'], 'Das System setzt die Anforderung um.'));
    const saved = commitSspSave(stored, unchanged, '2026-12-13T10:00:00Z');
    expect(saved.changed).toBe(false);
    expect(JSON.stringify(saved.source)).toBe(fixtureText);

    const result = await runNoOpRoundTrip({
      fixtureText,
      exportDocument: (parsed) => commitSspSave(parsed, patchImplementedRequirement(parsed, ids.requirementWithStatement, (current) => current), stamp.lastModified).source,
    });
    expect(result).toMatchObject({
      serialization: { status: 'passed' },
      graph: { status: 'passed', differences: [] },
      identities: { status: 'passed' },
      stages: { schemaValidation: { status: 'passed' } },
    });
  });
});
