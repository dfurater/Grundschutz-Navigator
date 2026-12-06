import { describe, expect, it } from 'vitest';
import { readArray, type JsonObject } from '@/domain/jsonGuards';
import type { VocabularyNamespaceData } from '@/domain/models';
import { PINNED_OSCAL_VERSIONS, type PinnedOscalVersion } from '@/domain/oscalVersionMatrix';
import { readSspValue, removeSspComponent } from '@/domain/sspAuthoring';
import { exportSspDocument } from '@/domain/sspExport';
import { adoptProcess, adoptProcesses, deriveProcessIdentities, type ScopeSsp } from '@/domain/sspProcessIdentity';
import { deriveSspProcessProtection } from '@/domain/sspProcessProtection';
import { bindSspCategories, validateSspTargets, type TargetCategoryContext } from '@/domain/sspTargetObjects';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';

const U1 = 'aaaaaaaa-0000-4000-8000-000000000002';
const PF = 'aaaaaaaa-0000-4000-8000-000000000004';
const PO = 'aaaaaaaa-0000-4000-8000-0000000000a0';
const LOC = 'aaaaaaaa-0000-4000-8000-0000000000b0';
const ns = 'https://github.com/dfurater/Grundschutz-Navigator/ns/oscal/props';
const CATEGORY = 'cccccccc-0000-4000-8000-000000000001';
const CATEGORIES: TargetCategoryContext = { commit: 'a'.repeat(40), namespace: { entries: [{ value: 'Beispiel', columns: { UUID: CATEGORY, ChildOfUUID: '', Typ: '' } }] } as unknown as VocabularyNamespaceData };

function metadata(source: unknown) { return readSspValue(source, ['metadata']) as JsonObject; }
function components(source: unknown) { return readSspValue(source, ['system-implementation', 'components']) as JsonObject[]; }
function parties(source: unknown) { return metadata(source).parties as JsonObject[]; }

/** F8-Quelle: PF gehört über `member-of-organizations` zur Organisation PO. */
function sourceSsp(version: PinnedOscalVersion = '1.2.2', category = false) {
  const source = makeProcessCiaSsp(version, category);
  parties(source)[0]['member-of-organizations'] = [PO];
  parties(source).push({ uuid: PO, type: 'organization', name: 'Referat 3' });
  return source;
}

/** F8-Ziel: anderer Verbund ohne den Prozess, ohne PF, PO und Rolle `process-owner`. */
function targetSsp(version: PinnedOscalVersion = '1.2.2') {
  const target = makeProcessCiaSsp(version) as { 'system-security-plan': JsonObject };
  target['system-security-plan'].uuid = 'bbbbbbbb-0000-4000-8000-000000000001';
  const meta = metadata(target);
  delete meta.actions;
  meta.roles = (meta.roles as JsonObject[]).filter(role => role.id !== 'process-owner');
  meta.parties = parties(target).filter(party => party.uuid !== PF);
  components(target).shift();
  return target;
}

function scope(a: unknown, b: unknown): ScopeSsp[] {
  return [{ verbundId: 'va', verbundName: 'VA', localId: 'ssp-a', source: a }, { verbundId: 'vb', verbundName: 'VB', localId: 'ssp-b', source: b }];
}

function adopted(source: unknown, target: unknown) {
  const result = adoptProcess(source, U1, target);
  if (!result.ok) throw new Error(result.code);
  return result.source;
}

describe('Prozess aus anderem Verbund übernehmen (F8)', () => {
  const pins = PINNED_OSCAL_VERSIONS.flatMap(from => PINNED_OSCAL_VERSIONS.map(to => [from, to] as const));

  it.each(pins)('Quelle %s → Ziel %s: UUID, Status, Felder und Partei-Abschluss, schemagültig', async (from, to) => {
    const source = sourceSsp(from, true);
    const target = targetSsp(to);
    const sourceBefore = structuredClone(source);
    const targetBefore = structuredClone(target);
    const result = adopted(source, target);

    expect(source).toEqual(sourceBefore);
    expect(target).toEqual(targetBefore);
    const process = components(result).find(item => item.uuid === U1)!;
    expect(process).toMatchObject({ type: 'business-process', title: 'Beispielantrag bearbeiten', status: { state: 'operational' },
      'responsible-roles': [{ 'role-id': 'process-owner', 'party-uuids': [PF] }] });
    expect((process.props as JsonObject[]).map(prop => prop.name).sort()).toEqual(['process-id', 'process-priority', 'process-protection-availability',
      'process-protection-category', 'process-protection-confidentiality', 'process-protection-integrity']);
    expect(parties(result).map(party => party.uuid)).toEqual(expect.arrayContaining([PF, PO]));
    expect((metadata(result).roles as JsonObject[]).filter(role => role.id === 'process-owner')).toHaveLength(1);
    expect((metadata(result).props as JsonObject[]).filter(prop => prop.group === 'cat-kritisch')).toHaveLength(3);
    expect(metadata(result).actions).toBeUndefined();

    const protection = deriveSspProcessProtection(result).processes.find(item => item.uuid === U1)!;
    expect(protection).toMatchObject({ context: 'context-open', cia: 'complete' });
    expect(deriveProcessIdentities(scope(source, result)).get(U1)).toMatchObject({ state: 'multi', possibleDuplicate: false });
    const exported = await exportSspDocument({ documentState: 'export-ready', rootType: 'system-security-plan', source: result });
    expect(exported).toMatchObject({ ok: true, report: { schema: 'passed', references: 'passed' } });
  });

  it('ergänzt eine Rolle, deren ID sich von einer Zielrolle nur in der Schreibweise unterscheidet', () => {
    const target = targetSsp();
    (metadata(target).roles as JsonObject[]).push({ id: 'PROCESS-OWNER', title: 'Andere Rolle' });
    expect((metadata(adopted(sourceSsp(), target)).roles as JsonObject[]).map(role => role.id)).toEqual(expect.arrayContaining(['PROCESS-OWNER', 'process-owner']));
  });

  it('übernimmt den Standort einer übernommenen Partei', () => {
    const source = sourceSsp();
    parties(source)[0]['location-uuids'] = [LOC];
    metadata(source).locations = [{ uuid: LOC, title: 'Standort Nord', address: { city: 'Kiel' } }];
    expect(metadata(adopted(source, targetSsp())).locations).toEqual([{ uuid: LOC, title: 'Standort Nord', address: { city: 'Kiel' } }]);
  });

  it.each(pins)('Quelle %s → Ziel %s: legt eine im Ziel inhaltsgleiche Partei nicht doppelt an, schemagültig (F8-B 2)', async (from, to) => {
    const target = targetSsp(to);
    parties(target).push({ uuid: PO, type: 'organization', name: 'Referat 3' });
    const result = adopted(sourceSsp(from), target);
    expect(parties(result).filter(party => party.uuid === PO)).toHaveLength(1);
    const exported = await exportSspDocument({ documentState: 'export-ready', rootType: 'system-security-plan', source: result });
    expect(exported).toMatchObject({ ok: true, report: { schema: 'passed', references: 'passed' } });
  });

  it.each(pins)('Quelle %s → Ziel %s: bricht bei abweichender Partei (F8-B 1) und fehlender Organisation (F8-B 3) ohne Änderung ab', (from, to) => {
    const cases: ReadonlyArray<readonly [string, (source: unknown, target: unknown) => void]> = [
      ['SSP_PROCESS_ADOPT_PARTY_DIFFERS', (_source, target) => { parties(target).push({ uuid: PO, type: 'organization', name: 'Referat 3 · Förderung' }); }],
      ['SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', source => { metadata(source).parties = parties(source).filter(party => party.uuid !== PO); }],
    ];
    for (const [code, arrange] of cases) {
      const source = sourceSsp(from);
      const target = targetSsp(to);
      arrange(source, target);
      const sourceBefore = structuredClone(source);
      const targetBefore = structuredClone(target);
      expect(adoptProcess(source, U1, target)).toMatchObject({ ok: false, code });
      expect(source).toEqual(sourceBefore);
      expect(target).toEqual(targetBefore);
    }
  });

  const aborts: ReadonlyArray<readonly [string, string, (source: unknown, target: unknown) => void]> = [
    ['gleiche UUID im Ziel', 'SSP_PROCESS_ADOPT_EXISTS', (_source, target) => { components(target).push({ uuid: U1.toUpperCase(), type: 'software', title: 'Anderes', description: 'x', status: { state: 'operational' } }); }],
    ['Zyklus im Organisationsbezug', 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', source => { parties(source)[2]['member-of-organizations'] = [PO]; }],
    ['Rolle gleicher ID mit anderem Inhalt', 'SSP_PROCESS_ADOPT_ROLE_DIFFERS', (_source, target) => { (metadata(target).roles as JsonObject[]).push({ id: 'process-owner', title: 'Eigentümer' }); }],
    ['abweichende Kategoriedefinition', 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS', (_source, target) => { metadata(target).props = [{ ns, name: 'process-category-definition', value: 'Andere Definition.', group: 'cat-kritisch' }]; }],
    ['gleiche Kategoriebezeichnung in anderer Zielgruppe', 'SSP_PROCESS_ADOPT_CATEGORY_LABEL_TAKEN', (_source, target) => { metadata(target).props = [{ ns, name: 'process-category-label', value: ' kritisch ', group: 'cat-alt' }]; }],
    ['fehlendes Quell-Mapping bei bekanntem Ziel-Mapping', 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS', (source, target) => {
      metadata(target).props = (metadata(source).props as JsonObject[]).filter(prop => prop.group === 'cat-kritisch').map(prop => structuredClone(prop));
      metadata(source).props = (metadata(source).props as JsonObject[]).filter(prop => prop.name !== 'process-category-mapping');
    }],
    ['fehlendes Ziel-Mapping bei bekannter Zielkategorie', 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS', (_source, target) => { metadata(target).props = [{ ns, name: 'process-category-label', value: 'Kritisch', group: 'cat-kritisch' }]; }],
    ['gleiche normalisierte Prozess-ID im Ziel', 'SSP_PROCESS_ADOPT_PROCESS_ID_TAKEN', (source, target) => {
      const other = structuredClone(components(source)[0]);
      other.uuid = 'bbbbbbbb-0000-4000-8000-000000000009';
      (other.props as JsonObject[]).find(prop => prop.name === 'process-id')!.value = ` ${String((other.props as JsonObject[]).find(prop => prop.name === 'process-id')!.value).toLowerCase()} `;
      delete other['responsible-roles'];
      other.props = (other.props as JsonObject[]).filter(prop => prop.name === 'process-id');
      components(target).push(other);
    }],
    ['zwei Quellkategorien mit gleicher normalisierter Bezeichnung', 'SSP_PROCESS_ADOPT_CATEGORY_LABEL_TAKEN', source => {
      const meta = metadata(source);
      meta.props = [...meta.props as JsonObject[], ...(meta.props as JsonObject[]).filter(prop => prop.group === 'cat-kritisch').map(prop => ({ ...prop, group: 'cat-zwei', value: prop.name === 'process-category-label' ? 'KRITISCH ' : prop.value }))];
      const process = components(source)[0];
      const use = (process.props as JsonObject[]).find(prop => prop.name === 'process-protection-category')!;
      (process.props as JsonObject[]).push({ ...use, group: use.group === 'confidentiality' ? 'integrity' : 'confidentiality', value: 'cat-zwei' });
    }],
    ['Projektregelverletzung im übernommenen Knoten', 'SSP_PROCESS_ADOPT_RESULT_INVALID', source => { (components(source)[0].props as JsonObject[]).push({ ns, name: 'process-priority', value: '2' }); }],
    ['Standort der Partei fehlt in der Quelle', 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', source => { parties(source)[0]['location-uuids'] = [LOC]; }],
    ['Standort gleicher UUID mit anderem Inhalt', 'SSP_PROCESS_ADOPT_LOCATION_DIFFERS', (source, target) => {
      parties(source)[0]['location-uuids'] = [LOC];
      metadata(source).locations = [{ uuid: LOC, title: 'Standort Nord', address: { city: 'Kiel' } }];
      metadata(target).locations = [{ uuid: LOC, title: 'Standort Nord', address: { city: 'Lübeck' } }];
    }],
    ['mehrdeutiger Standort in der Quelle', 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', source => {
      parties(source)[0]['location-uuids'] = [LOC];
      metadata(source).locations = [{ uuid: LOC, title: 'Nord', address: { city: 'Kiel' } }, { uuid: LOC, title: 'Nord', address: { city: 'Husum' } }];
    }],
    ['lokaler Ressourcenlink ohne Ziel', 'SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED', source => {
      parties(source)[0].links = [{ href: '#aaaaaaaa-0000-4000-8000-0000000000c0', rel: 'reference' }];
      (source as { 'system-security-plan': JsonObject })['system-security-plan']['back-matter'] = { resources: [{ uuid: 'aaaaaaaa-0000-4000-8000-0000000000c0', title: 'Organigramm' }] };
    }],
    ['lokaler Ressourcenlink der Rolle ohne Ziel', 'SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED', source => {
      (metadata(source).roles as JsonObject[]).find(role => role.id === 'process-owner')!.links = [{ href: '#aaaaaaaa-0000-4000-8000-0000000000c1', rel: 'reference' }];
      (source as { 'system-security-plan': JsonObject })['system-security-plan']['back-matter'] = { resources: [{ uuid: 'aaaaaaaa-0000-4000-8000-0000000000c1', title: 'Rollenbeschreibung' }] };
    }],
    ['lokaler Ressourcenlink der process-owner-Zeile ohne Ziel', 'SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED', source => {
      (components(source)[0]['responsible-roles'] as JsonObject[]).find(row => row['role-id'] === 'process-owner')!.links = [{ href: '#aaaaaaaa-0000-4000-8000-0000000000c2', rel: 'reference' }];
      (source as { 'system-security-plan': JsonObject })['system-security-plan']['back-matter'] = { resources: [{ uuid: 'aaaaaaaa-0000-4000-8000-0000000000c2', title: 'Zuständigkeitsnachweis' }] };
    }],
    ['zwei Components derselben UUID in der Quelle', 'SSP_PROCESS_ADOPT_AMBIGUOUS', source => { components(source).push({ ...structuredClone(components(source)[0]), title: 'Andere Beschreibung' }); }],
    ['abweichendes Kategorie-Mapping', 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS', (_source, target) => { metadata(target).props = [{ ns, name: 'process-category-mapping', value: 'normal', group: 'cat-kritisch', remarks: 'Anders.' }]; }],
  ];

  it.each(aborts)('bricht ab bei %s und lässt Quelle und Ziel unverändert', (_name, code, arrange) => {
    const source = sourceSsp('1.2.2', true);
    const target = targetSsp();
    arrange(source, target);
    const sourceBefore = structuredClone(source);
    const targetBefore = structuredClone(target);
    expect(adoptProcess(source, U1, target)).toMatchObject({ ok: false, code });
    expect(source).toEqual(sourceBefore);
    expect(target).toEqual(targetBefore);
  });

  it('nennt den fehlenden Standort als Ursache', () => {
    const source = sourceSsp();
    parties(source)[0]['location-uuids'] = [LOC];
    expect(adoptProcess(source, U1, targetSsp())).toMatchObject({ ok: false, code: 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', subject: LOC });
  });

  it('nennt eine direkt in process-owner genannte fehlende Partei, bei transitiven Fehlern keine', () => {
    const missing = sourceSsp();
    metadata(missing).parties = parties(missing).filter(party => party.uuid !== PF);
    expect(adoptProcess(missing, U1, targetSsp())).toMatchObject({ ok: false, code: 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED', subject: PF });
    const transitive = sourceSsp();
    metadata(transitive).parties = parties(transitive).filter(party => party.uuid !== PO);
    const result = adoptProcess(transitive, U1, targetSsp());
    expect(result).toMatchObject({ ok: false, code: 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED' });
    expect(result.ok || result.subject).toBeUndefined();
  });

  it('prüft das Ergebnis mit dem Kategoriekontext, wenn das Ziel kategorisierte Zielobjekte führt', () => {
    const source = sourceSsp('1.2.2', true);
    (components(source)[0].props as JsonObject[]).push({ ns, name: 'process-priority', value: '2' });
    const target = bindSspCategories(targetSsp(), CATEGORIES);
    const application = components(target).find(item => item.type !== 'business-process')!;
    application.props = [...readArray(application.props), { ns, name: 'target-object-category', value: CATEGORY, group: 'gspp' }];
    expect(validateSspTargets(target, undefined, false)).toMatchObject({ code: 'SSP_CATEGORY_CONTEXT_UNAVAILABLE' });
    expect(validateSspTargets(target, CATEGORIES, false)).toBeUndefined();
    expect(adoptProcess(source, U1, target, CATEGORIES)).toMatchObject({ ok: false, code: 'SSP_PROCESS_ADOPT_RESULT_INVALID' });
  });

  it('übernimmt mehrere Prozesse als eine Änderung und verwirft bei einem Abbruch alle', () => {
    const source = sourceSsp();
    const second = structuredClone(components(source)[0]);
    second.uuid = 'aaaaaaaa-0000-4000-8000-0000000000d0';
    second.title = 'Zweiter Prozess';
    (second.props as JsonObject[]).find(prop => prop.name === 'process-id')!.value = 'P-77';
    components(source).push(second);
    const target = targetSsp();
    // Unbekannte Inhalte in Quelle und Ziel: Der Abbruch darf weder sie noch etwas anderes in beiden Dokumenten verändern.
    metadata(source)['x-unbekannt'] = { quelle: [1, 2] };
    components(source)[0]['x-unbekannt'] = 'Quelle';
    metadata(target)['x-unbekannt'] = { ziel: true };
    components(target)[0]['x-unbekannt'] = 'Ziel';
    const sourceBefore = structuredClone(source);
    const targetBefore = structuredClone(target);
    const both = adoptProcesses(source, [U1, second.uuid as string], target);
    expect(both.ok && components(both.source).filter(item => item.uuid === U1 || item.uuid === second.uuid)).toHaveLength(2);
    expect(adoptProcesses(source, [U1, 'aaaaaaaa-0000-4000-8000-0000000000ff'], target)).toMatchObject({ ok: false, code: 'SSP_PROCESS_ADOPT_NOT_FOUND' });
    expect(source).toEqual(sourceBefore);
    expect(target).toEqual(targetBefore);
  });
});

describe('scopeweite Prozessidentität', () => {
  it('meldet bei verschiedenen UUIDs mit gleicher Prozess-ID nur einen Dublettenhinweis (F9)', () => {
    const a = sourceSsp();
    const b = targetSsp();
    components(b).push({ ...structuredClone(components(a)[0]), uuid: 'bbbbbbbb-0000-4000-8000-000000000002' });
    const identities = deriveProcessIdentities(scope(a, b));
    expect(identities.get(U1)).toMatchObject({ state: 'single', possibleDuplicate: true });
    expect(identities.get('bbbbbbbb-0000-4000-8000-000000000002')).toMatchObject({ state: 'single', possibleDuplicate: true });
  });

  it('meldet einen Dublettenhinweis auch bei gleichem Titel und anderer Prozess-ID', () => {
    const a = sourceSsp();
    const b = targetSsp();
    const copy = structuredClone(components(a)[0]);
    copy.uuid = 'bbbbbbbb-0000-4000-8000-000000000002';
    (copy.props as JsonObject[])[0].value = 'P-99';
    components(b).push(copy);
    expect(deriveProcessIdentities(scope(a, b)).get(U1)).toMatchObject({ possibleDuplicate: true });
  });

  it('meldet bei gleicher UUID und abweichendem Schutzziel einen Identitätskonflikt (F10)', () => {
    const a = sourceSsp();
    const b = adopted(a, targetSsp());
    const integrity = (components(b).find(item => item.uuid === U1)!.props as JsonObject[]).find(prop => prop.name === 'process-protection-integrity')!;
    integrity.value = 'normal';
    expect(deriveProcessIdentities(scope(a, b)).get(U1)).toMatchObject({ state: 'identity-conflict', conflict: 'objectives', possibleDuplicate: false });
  });

  it('meldet bei gleicher UUID und abweichender Prozess-ID einen Identitätskonflikt', () => {
    const a = sourceSsp();
    const b = adopted(a, targetSsp());
    (components(b).find(item => item.uuid === U1)!.props as JsonObject[])[0].value = 'P-30';
    expect(deriveProcessIdentities(scope(a, b)).get(U1)).toMatchObject({ state: 'identity-conflict', conflict: 'process-id' });
  });

  it('wählt bei doppelter UUID in einem SSP keinen Eintrag aus, sondern meldet einen Identitätskonflikt', () => {
    const a = sourceSsp();
    const copy = structuredClone(components(a)[0]);
    (copy.props as JsonObject[]).find(prop => prop.name === 'process-protection-integrity')!.value = 'normal';
    components(a).push(copy);
    const identity = deriveProcessIdentities(scope(a, targetSsp())).get(U1);
    expect(identity).toMatchObject({ state: 'identity-conflict', conflict: 'duplicate-uuid' });
    expect(identity?.descriptions.map(description => description.objectives.integrity)).toEqual(['hoch', 'normal']);
  });

  it('meldet einen Identitätskonflikt, wenn eine Anwendung desselben SSP die UUID des Prozesses trägt', () => {
    const a = sourceSsp();
    components(a).push({ uuid: U1.toUpperCase(), type: 'software', title: 'Fachverfahren', description: 'x', status: { state: 'operational' } });
    const identity = deriveProcessIdentities(scope(a, targetSsp())).get(U1);
    expect(identity).toMatchObject({ state: 'identity-conflict', conflict: 'duplicate-uuid' });
    expect(identity?.descriptions).toHaveLength(1);
  });

  it('belässt den Prozess im Scope, wenn eine von zwei Beschreibungen gelöscht wird', () => {
    const a = sourceSsp();
    const b = adopted(a, targetSsp());
    const index = components(b).findIndex(item => item.uuid === U1);
    const identity = deriveProcessIdentities(scope(a, removeSspComponent(b, index))).get(U1);
    expect(identity).toMatchObject({ state: 'single' });
    expect(identity?.descriptions.map(description => description.verbundId)).toEqual(['va']);
  });
});
