import { expect, it } from 'vitest';
import { methodikProjection, type LocalSubject, type MethodikStand } from '@/domain/methodikDecision';
import { SCOPE_ITEM_DETAILS, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { RESOURCES, otherTexts, policyTexts } from '@/features/workspace/FoundationApproval';

/**
 * Der Hash einer Freigabe bindet `methodikProjection()`. Jede Änderung daran muss der Dialog zeigen, sonst bestätigt jemand nach
 * „Stand neu laden“ einen geänderten Stand, der unverändert aussieht. Die Detailfelder stammen aus dem Modell; ein neues Feld fällt hier auf.
 */
const id = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const evidence = (n: number, rest: object = {}) => ({
  evidenceId: id(n), title: `Beleg ${n}`, sourceVersion: 'v1', issuedAt: '2026-01-02', recordedAt: '2026-01-02T00:00:00Z', target: { kind: 'external', locator: `Akte ${n}` }, ...rest,
});
const local = (uuid: string, resourceUuid: string, localId = id(64)) => ({ target: { kind: 'local-document', localId, stand: { uuid }, resourceUuid } });

type Json = Record<string, unknown>;
const entry = (n: number, category: 'policy' | 'leadership-input', purpose: string) => ({
  itemId: id(n), category, content: 'Zeile eins Zeile zwei',
  details: { ...Object.fromEntries(Object.keys(SCOPE_ITEM_DETAILS[category]).map(key => [key, `Angabe ${key} ${n}`])), ...(category === 'policy' ? {} : { purpose }) },
  source: { label: 'Quelle', version: 'v1', issuedAt: '2026-02-03' }, responsibility: { role: 'ISB', party: 'Stab' },
  reviewDueAt: '2027-03-01', evidenceIds: [id(50)], conflictsWith: [id(40)], supersedes: [id(41)],
});
const others = [entry(40, 'leadership-input', 'scope'), entry(41, 'leadership-input', 'scope'), entry(42, 'leadership-input', 'scope')].map(row => ({ ...row, content: 'Gleicher Name', conflictsWith: [], supersedes: [] }));

/** Alle Textfelder eines Eintrags als Pfade. */
function paths(value: unknown, prefix: readonly string[] = []): string[][] {
  if (typeof value === 'string') return [[...prefix]];
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).flatMap(([key, child]) => paths(child, [...prefix, key])) : [];
}
function changed(value: Json, [key, ...rest]: readonly string[], change: (text: string) => string): Json {
  return { ...value, [key]: rest.length ? changed(value[key] as Json, rest, change) : change(value[key] as string) };
}

const scopeId = 'scope' as WorkspaceScope['scopeId'];
const CASES = [
  { name: 'Leitlinie', subject: { kind: 'policy', scopeId, itemId: id(1) }, texts: policyTexts(id(1)), items: [entry(1, 'policy', '')] },
  { name: 'Ressourcen', subject: { kind: 'resources', scopeId }, texts: RESOURCES, items: [entry(1, 'leadership-input', 'resources'), { ...entry(2, 'leadership-input', 'resources'), evidenceIds: [] }] },
  { name: 'Weitere Vorlage', subject: { kind: 'other', scopeId, itemId: id(1) }, texts: otherTexts(id(1), 'Vorlage'), items: [entry(1, 'leadership-input', 'other')] },
] as const;

it.each(CASES)('zeigt jede Änderung des gebundenen Stands im Dialog: $name', ({ subject, texts, items }) => {
  const [first, ...rest] = items as readonly (Json & ReturnType<typeof entry>)[];
  const stand = (entries: readonly Json[], rows: readonly object[] = [evidence(50), evidence(51)], members: readonly string[] = [id(80)], unresolved: readonly (readonly [string, 'missing' | 'ambiguous'])[] = []) => {
    const scope = { scopeId, name: 'Landesamt', items: [...entries, ...others] as unknown as ScopeContextItem[], evidence: rows } as unknown as WorkspaceScope;
    const value = { scope, members: members.map(verbundId => ({ name: 'Nord', verbundId })), decisions: [], result: { current: { hash: '', unresolvedEvidence: new Map(unresolved) } } } as unknown as MethodikStand;
    return { bound: JSON.stringify(methodikProjection(scope, subject as LocalSubject, members)), shown: JSON.stringify([texts.bound(value), texts.table?.(value).map(([, ...cells]) => cells), texts.facts(value)]) };
  };
  const item = (change: Json) => stand([{ ...first, ...change }, ...rest]);
  const base = stand([first, ...rest]);
  const fields = paths(first).filter(([key, detail]) => key !== 'itemId' && key !== 'category' && detail !== 'purpose' && !(subject.kind === 'resources' && detail === 'subjectTitle'));
  const variants: Record<string, ReturnType<typeof stand>> = {
    ...Object.fromEntries(fields.map(path => [path.join('.'), stand([changed(first, path, text => `${text} neu`), ...rest])])),
    Zeilenumbruch: stand([changed(first, ['content'], text => text.replace('eins ', 'eins\n')), ...rest]),
    'anderer Beleg': item({ evidenceIds: [id(51)] }),
    'anderer Widerspruch': item({ conflictsWith: [id(42)] }),
    'kein Widerspruch': item({ conflictsWith: [] }),
    'anderer Vorgänger': item({ supersedes: [id(42)] }),
    Belegtitel: stand(items, [evidence(50, { title: 'Neu' }), evidence(51)]),
    Belegversion: stand(items, [evidence(50, { sourceVersion: 'v2' }), evidence(51)]),
    Belegdatum: stand(items, [evidence(50, { issuedAt: '2026-05-05' }), evidence(51)]),
    Fundort: stand(items, [evidence(50, { target: { kind: 'external', locator: 'Akte neu' } }), evidence(51)]),
    Verlustgrund: stand(items, [evidence(50, { unavailableReason: 'Verloren' }), evidence(51)]),
    'lokales Ziel': stand(items, [evidence(50, local(id(60), id(61))), evidence(51)]),
    'gleichnamiger Informationsverbund': stand(items, undefined, [id(81)]),
    'gleicher Beleg unter anderer ID': stand([{ ...first, evidenceIds: [id(51)] }, ...rest], [evidence(50, { evidenceId: id(51) })]),
    ...(rest.length ? { 'gleicher Eintrag unter anderer ID': stand([{ ...first, itemId: id(3) }, ...rest]) } : {}),
    ...(rest.length ? { 'Beleg am anderen Eintrag': stand([{ ...first, evidenceIds: [] }, { ...rest[0], evidenceIds: [id(50)] }]) } : {}),
  };
  const locals = [local(id(60), id(61)), local(id(62), id(61)), local(id(60), id(63)), local(id(60), id(61), id(65))].map(target => stand(items, [evidence(50, target), evidence(51)]).shown);
  expect(Object.entries(variants).filter(([, { bound }]) => bound === base.bound).map(([name]) => name), 'ändert die Bindung nicht').toEqual([]);
  expect(Object.entries(variants).filter(([, { shown }]) => shown === base.shown).map(([name]) => name), 'im Dialog nicht sichtbar').toEqual([]);
  expect(new Set(locals).size).toBe(4);
  // Derselbe Wert muss je Feld anders aussehen; sonst bliebe unsichtbar, dass er in ein anderes Feld gewandert ist. „03.02.2026“ gleicht dabei einem Datum.
  const blank = fields.reduce<Json>((row, path) => changed(row, path, () => ''), { ...first, evidenceIds: [] });
  const moved = fields.map(path => item(changed(blank, path, () => /issuedAt|reviewDueAt/.test(path.join()) ? '2026-02-03' : '03.02.2026')).shown);
  expect(fields.map(path => path.join('.')).filter((_, index) => moved.indexOf(moved[index]) !== index), 'gleicht einem anderen Feld').toEqual([]);
  const places = [{ sourceVersion: 'Akte' }, { target: { kind: 'external', locator: 'Akte' } }, { unavailableReason: 'Akte' }]
    .map(place => stand(items, [{ ...evidence(50, { sourceVersion: undefined, issuedAt: undefined, target: { kind: 'external', locator: '' } }), ...place }]).shown);
  expect(new Set(places).size).toBe(3);
  // Trennzeichen und Zeilenumbrüche im Wert täuschen kein anderes Feld vor.
  const variant = (change: object) => item({ source: { label: 'A' }, responsibility: { role: 'R', party: '' }, ...change }).shown;
  const split = [{ source: { label: 'A · 1' } }, { source: { label: 'A', version: '1' } }, { source: { label: '"A · 1"' } }, { source: { label: 'A\u2028B' } }, { source: { label: '"A\u2028B"' } }, { source: { label: 'A', version: 'ohne Version', issuedAt: '2026-01-01' } }, { source: { label: 'A', issuedAt: '2026-01-01' } },
    { source: { label: 'A', version: '01.01.2026' } }, { responsibility: { role: 'R · S', party: '' } }, { responsibility: { role: 'R', party: 'S' } }].map(variant);
  expect(new Set(split).size).toBe(split.length);
  const evidenceSplit = [{ sourceVersion: '1' }, { title: 'Beleg · 1', sourceVersion: undefined }, { target: { kind: 'external', locator: 'Akte · Nicht verfügbar: weg' } }, { target: { kind: 'external', locator: 'Akte' }, unavailableReason: 'weg' }]
    .map(change => stand(items, [evidence(50, { issuedAt: undefined, title: 'Beleg', ...change })]).shown);
  expect(new Set(evidenceSplit).size).toBe(evidenceSplit.length);
  // Ohne Zusammenfassung steht ein Ersatzname; er darf nicht wie eine erfasste Zusammenfassung aussehen.
  for (const source of [first.source, undefined]) {
    const names = ['', 'Quelle Quelle', 'Eintrag 1', 'Leitlinie'].map(content => item({ content, source }).shown);
    expect(new Set(names).size).toBe(names.length);
  }
  if (subject.kind === 'resources') {
    const text = (details: object) => item({ details: { purpose: 'resources', ...details } }).shown;
    for (const end of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
      const wrapped = text({ constraints: `A${end}Gültigkeit: B` });
      expect(wrapped).toContain(String.raw`A\n  Gültigkeit: B`);
      expect(wrapped).not.toBe(text({ constraints: 'A', validity: 'B' }));
    }
  }
  // Der Hash bindet die Auflösung je lokalem Ziel; bei gleicher Anzahl muss die betroffene Zeile erkennbar sein.
  const locally = [evidence(50, local(id(60), id(61))), evidence(51, local(id(62), id(61)))];
  const both = [{ ...first, evidenceIds: [id(50), id(51)] }, ...rest];
  const resolutions = ([[id(50), 'missing'], [id(51), 'missing'], [id(50), 'ambiguous']] as const).map(entryState => stand(both, locally, undefined, [entryState]).shown);
  expect(new Set(resolutions).size).toBe(3);
  // Eine verwaiste Referenz ist mit ihrer ID gebunden, auch wenn kein Beleg mehr dazu gehört.
  expect(item({ evidenceIds: [id(70)] }).shown).not.toBe(item({ evidenceIds: [id(71)] }).shown);
});

it('zeigt je Feld eines Risikorahmenbereichs, wohin ein Wert gehört', () => {
  const slots = [{ content: 'X' }, { anchoring: 'X' }, { referencePeriod: 'X' }, { source: { label: 'X' } }, { source: { label: '', version: 'X' } },
    { responsibility: { role: 'X', party: '' } }, { responsibility: { role: '', party: 'X' } }, { content: 'X\nVerankerung: Y' }, { content: 'X', anchoring: 'Y' }, { content: 'Verankerung: X' }];
  const shown = slots.map(slot => {
    const item = { ...entry(1, 'leadership-input', 'other'), evidenceIds: [], details: { purpose: 'other', subjectTitle: 'Rahmen', riskFramework: { criteria: { ...slot, evidenceIds: [] } } } };
    const value = { scope: { scopeId, items: [item], evidence: [] }, members: [], result: {} } as unknown as MethodikStand;
    return JSON.stringify(otherTexts(id(1), 'Rahmen').facts(value));
  });
  expect(new Set(shown).size).toBe(slots.length);
});

it.each([[null, 'Auflösung unbekannt'], [{ hash: '', unresolvedEvidence: new Map() }, 'alle auflösbar']])('nennt lokale Belege nur nach einer Auswertung auflösbar', (current, expected) => {
  const scope = { scopeId, name: 'Landesamt', items: [entry(1, 'leadership-input', 'other')], evidence: [evidence(50, local(id(60), id(61)))] };
  const facts = otherTexts(id(1), 'Vorlage').facts({ scope, members: [], decisions: [], result: { current } } as unknown as MethodikStand);
  expect(new Map(facts).get('Belege')).toBe(`1 zugeordnet · ${expected}`);
});
