import { describe, expect, it } from 'vitest';
import type { JsonObject } from '@/domain/jsonGuards';
import type { MethodikDecision } from '@/domain/methodikDecision';
import { readSspValue } from '@/domain/sspAuthoring';
import { deriveProcessOrder, orderObstacle, priorityFindings, readOrderSsp, startDeviation, type OrderSource, type ProcessOrder } from '@/domain/sspProcessOrder';
import { deriveProcessIdentities } from '@/domain/sspProcessIdentity';
import type { ScopeId, WorkspaceScope } from '@/domain/workspaceModel';
import { orderSsp, type OrderProcess } from '@/test/fixtures/processOrder';

const scopeId = '50000000-0000-4000-8000-000000000001' as ScopeId;
const roleId = '50000000-0000-4000-8000-000000000011';
const scope = { scopeId, name: 'Institution', createdAt: '2026-10-01T08:00:00Z', savedAt: '2026-10-01T08:00:00Z', items: [], evidence: [] } as unknown as WorkspaceScope;
const day = '2026-12-01';
const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const root = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = { uuid: uuid(1), id: 'P-01', title: 'Antragsbearbeitung' };
const P2 = { uuid: uuid(2), id: 'P-02', title: 'Rechnungsstellung' };
const P3 = { uuid: uuid(3), id: 'P-03', title: 'Archivierung' };

async function member(n: number, name: string, processes: readonly OrderProcess[]): Promise<OrderSource> {
  return { verbundId: `v${n}`, verbundName: name, localId: `d${n}`, source: await orderSsp(root(n), processes), savedAt: '2026-11-09T08:00:00Z', restored: false };
}
const derive = async (ssps: readonly OrderSource[], rows: readonly MethodikDecision[] = []) => deriveProcessOrder(scope, await Promise.all(ssps.map(readOrderSsp)), rows, day);
const texts = (order: ProcessOrder, kind?: string) => order.causes.filter(cause => !kind || cause.kind === kind).map(cause => cause.text);

function decide(order: ProcessOrder, over: object = {}): MethodikDecision {
  return {
    decisionId: crypto.randomUUID(), scopeId, sequence: 1, subject: { kind: 'process-order', scopeId }, decision: 'approved',
    boundHash: order.current!.hash, projection: order.current!.projection, role: { itemId: roleId, title: 'Leitung' }, party: 'Leitung',
    reason: 'Der normal bewertete Prozess startet wegen des verfügbaren Fachbereichs.', decidedAt: '2026-11-10T08:00:00Z', recordedAt: '2026-11-10T08:00:00Z', ...over,
  } as unknown as MethodikDecision;
}
/** Neue Zeile mit derselben Einzelfreigabe: nur die Priorität ändert sich. */
function reprioritize(ssp: OrderSource, values: Record<string, string>): OrderSource {
  const source = structuredClone(ssp.source);
  for (const component of readSspValue(source, ['system-implementation', 'components']) as JsonObject[]) {
    const value = values[component.uuid as string];
    if (value) (component.props as JsonObject[]).find(prop => prop.name === 'process-priority')!.value = value;
  }
  return { ...ssp, source, savedAt: '2026-11-11T08:00:00Z' };
}

describe('Zustand ohne Entscheidung', () => {
  it('nennt eine leere Prozessmenge', async () => {
    const order = await derive([await member(1, 'Nord', [])]);
    expect(order).toMatchObject({ state: 'open', processes: [] });
    expect(texts(order)).toEqual(['Kein Geschäftsprozess erfasst.']);
  });

  it('nennt fehlenden Start, fehlende Priorität und fehlende Einzelfreigabe einzeln und führt den Prozess ohne Priorität zuletzt', async () => {
    const order = await derive([await member(1, 'Nord', [P3, { ...P2, priority: 4, approved: false }]), await member(2, 'Portal', [{ ...P1, priority: 2 }])]);
    expect(order.state).toBe('open');
    expect(texts(order)).toEqual([
      'Kein Startprozess: Kein Prozess trägt die Priorität 1.',
      'P-03 Archivierung in Nord hat keine Priorität.',
      'P-02 Rechnungsstellung in Nord hat keine aktuelle Freigabe (fehlt).',
    ]);
    expect(order.processes.map(row => [row.name, row.priority])).toEqual([['P-01 Antragsbearbeitung', 2], ['P-02 Rechnungsstellung', 4], ['P-03 Archivierung', null]]);
  });

  it.each([[{ group: 'fremd' }, '1 (ungültig)'], [{ value: '01' }, '01']])('zählt eine nach den Projektregeln ungültige Priorität %o nicht und nennt sie', async (change, shown) => {
    const valid = await member(1, 'Nord', [{ ...P1, priority: 1 }]);
    const approval = decide(await derive([valid]));
    const ssp = { ...valid, source: structuredClone(valid.source) };
    const [component] = readSspValue(ssp.source, ['system-implementation', 'components']) as JsonObject[];
    Object.assign((component.props as JsonObject[]).find(prop => prop.name === 'process-priority')!, change);
    const order = await derive([ssp]);
    expect(order).toMatchObject({ state: 'open', processes: [{ priority: null }] });
    expect(texts(order)).toContain(`P-01 Antragsbearbeitung in Nord trägt eine ungültige Priorität: ${shown}.`);
    expect((await derive([ssp], [approval])).state).toBe('stale');
  });

  it('benennt und sortiert einen Prozess mit abweichenden Titeln unabhängig von der Reihenfolge der SSPs', async () => {
    const ssps = [await member(1, 'Nord', [{ ...P1, title: 'Abrechnung' }]), await member(2, 'Portal', [{ ...P1, title: 'Zahlung' }]), await member(3, 'Süd', [{ ...P2, id: 'P-01', title: 'Prüfung' }])];
    const listed = async (rows: readonly OrderSource[]) => (await derive(rows)).processes.map(row => row.name);
    expect(await listed([...ssps].reverse())).toEqual(await listed(ssps));
  });

  it.each([
    [2, 2, 'conflict', [`Gleiche Priorität 2: P-07 Rechnungsprüfung (${uuid(2)}) und P-07 Rechnungsprüfung (${uuid(3)}).`, 'Kein Startprozess: Kein Prozess trägt die Priorität 1.']],
    [2, 3, 'open', ['Kein Startprozess: Kein Prozess trägt die Priorität 1.']],
    [1, 3, 'documented', []],
  ])('F9: zwei Prozesse gleicher Benennung mit %i und %i', async (first, second, state, causes) => {
    const same = { id: 'P-07', title: 'Rechnungsprüfung' };
    const order = await derive([await member(1, 'VA', [{ ...same, uuid: uuid(2), priority: first }]), await member(2, 'VB', [{ ...same, uuid: uuid(3), priority: second }])]);
    expect(order.state).toBe(state);
    expect(texts(order)).toEqual(causes);
    expect(order.processes).toHaveLength(2);
  });

  it('F3-E: ein zweiter Prozess mit gleicher Priorität lässt die Einzelfreigaben aktuell', async () => {
    const order = await derive([await member(1, 'Nord', [{ ...P1, priority: 1 }, { ...P2, priority: 1 }])]);
    expect(order.state).toBe('conflict');
    expect(order.processes.flatMap(row => row.descriptions.map(entry => entry.approval))).toEqual(['current', 'current']);
  });

  it('meldet abweichende Priorität zwischen Beschreibungen und Identitätskonflikt desselben Prozesses', async () => {
    const order = await derive([await member(1, 'Nord', [{ ...P1, priority: 1 }]), await member(2, 'Portal', [{ ...P1, priority: 2, integrity: 'normal' }])]);
    expect(order.state).toBe('conflict');
    expect(order.processes[0]).toMatchObject({ priority: null, priorities: ['1', '2'] });
    expect(texts(order, 'conflict')).toEqual([
      'P-01 Antragsbearbeitung trägt abweichende Prioritäten: 1 in Nord, 2 in Portal.',
      'Identitätskonflikt bei P-01 Antragsbearbeitung: Schutzziele weichen ab (Nord, Portal).',
    ]);
  });

  it('nennt beim Identitätskonflikt die betroffenen SSPs desselben Verbunds', async () => {
    const order = await derive([await member(1, 'Nord', [{ ...P1, priority: 1 }]), await member(2, 'Nord', [{ ...P1, priority: 1, integrity: 'normal' }])]);
    expect(texts(order, 'conflict')).toEqual([`Identitätskonflikt bei P-01 Antragsbearbeitung: Schutzziele weichen ab (Nord (SSP ${root(1)}), Nord (SSP ${root(2)})).`]);
  });

  it('berechnet bei doppelter SSP-Root-UUID keinen Stand', async () => {
    const first = await member(1, 'Nord', [{ ...P1, priority: 1 }]);
    const order = await derive([first, { ...first, verbundId: 'v2', verbundName: 'Portal', localId: 'd2' }]);
    expect(order).toMatchObject({ state: 'conflict', current: null });
    expect(texts(order)).toContain('Doppelte SSP-Root-UUID in Nord und Portal: Die Reihenfolge ist nicht berechenbar.');
  });

  it('bleibt ohne CIA-Einfluss: Eingabereihenfolge und Schutzbedarf ändern Reihenfolge und Hash der Prozessliste nicht', async () => {
    const a = await member(1, 'Nord', [{ ...P2, priority: 2 }]);
    const b = await member(2, 'Portal', [{ ...P1, priority: 1, integrity: 'normal' }]);
    const [one, two] = [await derive([a, b]), await derive([b, a])];
    expect(one.current).toEqual(two.current);
    expect(one.processes.map(row => row.name)).toEqual(['P-01 Antragsbearbeitung', 'P-02 Rechnungsstellung']);
  });
});

describe('Zustand mit Entscheidung', () => {
  const pair = async () => [await member(1, 'Nord', [{ ...P1, priority: 1 }]), await member(2, 'Portal', [{ ...P2, priority: 2, integrity: 'normal' }])];

  it('F3-H: ein normal bewerteter Startprozess bleibt freigegeben; der Prioritätstausch überholt nur die Reihenfolge', async () => {
    const [nord, portal] = await pair();
    const approval = decide(await derive([nord, portal]));
    const swapped = [reprioritize(nord, { [P1.uuid]: '2' }), reprioritize(portal, { [P2.uuid]: '1' })];
    const stale = await derive(swapped, [approval]);
    expect(stale.state).toBe('stale');
    expect(texts(stale)).toEqual([
      'P-01 Antragsbearbeitung · Nord: Priorität 1 → 2.',
      'P-02 Rechnungsstellung · Portal: Priorität 2 → 1.',
    ]);
    expect(stale.processes.flatMap(row => row.descriptions.map(entry => entry.approval))).toEqual(['current', 'current']);
    const again = await derive(swapped, [approval, decide(stale, { sequence: 2, recordedAt: '2026-11-12T08:00:00Z' })]);
    expect(again).toMatchObject({ state: 'approved', causes: [], notices: [] });
  });

  it('bleibt nach Umbenennung, Umzug und Neuserialisierung freigegeben und meldet nur die geänderte Datei', async () => {
    const [nord, portal] = await pair();
    const approval = decide(await derive([nord, portal]));
    const source = structuredClone(nord.source) as { 'system-security-plan': JsonObject };
    (source['system-security-plan'].metadata as JsonObject)['last-modified'] = '2026-11-20T08:00:00Z';
    source['system-security-plan'] = Object.fromEntries(Object.entries(source['system-security-plan']).reverse());
    const order = await derive([portal, { ...nord, source, verbundId: 'v9', localId: 'd9', verbundName: 'Umbenannt', savedAt: '2026-11-20T08:00:00Z' }], [approval]);
    expect(order).toMatchObject({ state: 'approved', causes: [] });
    expect(order.notices).toEqual([{ kind: 'file-changed', text: 'Das SSP in Umbenannt wurde nach der Entscheidung neu gespeichert.' }]);
  });

  it.each([{ decidedAt: 'unlesbar' }, { projection: { subject: { kind: 'process-order', scopeId } } }])('meldet einen beschädigten Beleg als Konflikt und gibt ihn nicht zur Anzeige weiter: %o', async (damage) => {
    const ssps = await pair();
    const order = await derive(ssps, [decide(await derive(ssps), damage)]);
    expect(order.state).toBe('conflict');
    expect(order.decision.latest).toBeUndefined();
  });

  it('meldet zwei Prioritäten an derselben Component als Konflikt', async () => {
    const ssp = await member(1, 'Nord', [{ ...P1, priority: 1 }]);
    const props = (readSspValue(ssp.source, ['system-implementation', 'components']) as JsonObject[]).find(row => row.uuid === P1.uuid)!.props as JsonObject[];
    props.push({ ...props.find(prop => prop.name === 'process-priority')!, value: '2' });
    const order = await derive([ssp]);
    expect(order.state).toBe('conflict');
    expect(texts(order)).toEqual(['P-01 Antragsbearbeitung in Nord trägt mehrere Prioritäten: 1 und 2.', 'Kein Startprozess: Kein Prozess trägt die Priorität 1.']);
  });

  it.each([undefined, 'keine-uuid'])('meldet einen Geschäftsprozess mit der Component-UUID %s als Konflikt', async (broken) => {
    const ssp = await member(1, 'Nord', [{ ...P1, priority: 1 }, { ...P2, priority: 2 }]);
    const component = (readSspValue(ssp.source, ['system-implementation', 'components']) as JsonObject[]).find(row => row.uuid === P2.uuid)!;
    if (broken) component.uuid = broken; else delete component.uuid;
    const order = await derive([ssp]);
    expect(order).toMatchObject({ state: 'conflict', current: null });
    expect(texts(order, 'conflict')).toEqual(['Das SSP in Nord enthält einen Geschäftsprozess ohne gültige UUID: Die Reihenfolge ist nicht berechenbar.']);
  });

  it('nennt ein fehlendes Dokument auch, wenn ein SSP ohne gültige Root-UUID die Berechnung verhindert', async () => {
    const [nord, portal] = await pair();
    const approval = decide(await derive([nord, portal]));
    const broken = await member(3, 'Süd', []);
    (broken.source as { 'system-security-plan': JsonObject })['system-security-plan'].uuid = 'keine-uuid';
    const order = await derive([nord, broken], [approval]);
    expect(order.state).toBe('conflict');
    expect(order.notices.map(row => row.kind)).toContain('document-missing');
    expect(texts(order, 'stale')).toEqual([`Prozess ${P2.uuid} · SSP ${root(2)}: Dokument fehlt.`]);
  });

  it('nennt nach einem Restore den Verbund und je geänderter Beschreibung Prozess und Verbund', async () => {
    const [nord, portal] = await pair();
    const approval = decide(await derive([nord, portal]));
    const restored = { ...await member(1, 'Nord', [{ ...P1, priority: 1, approved: false }]), savedAt: '2026-11-20T08:00:00Z', restored: true };
    const order = await derive([restored, portal], [approval]);
    expect(order.state).toBe('stale');
    expect(texts(order, 'stale')).toEqual(['P-01 Antragsbearbeitung · Nord: Freigabe der Beschreibung nicht mehr aktuell.']);
    expect(texts(order, 'open')).toEqual(['P-01 Antragsbearbeitung in Nord hat keine aktuelle Freigabe (fehlt).']);
    expect(order.notices).toEqual([{ kind: 'file-changed', text: 'Reihenfolge prüfen: Verbund Nord wurde wiederhergestellt.' }]);
  });

  it('nennt hinzugekommene und entfallene Beschreibungen sowie ein fehlendes Dokument getrennt', async () => {
    const [nord, portal] = await pair();
    const both = await member(1, 'Nord', [{ ...P1, priority: 1 }, { ...P3, priority: 3 }]);
    const approval = decide(await derive([both, portal]));
    const order = await derive([nord, await member(4, 'Neu', [{ uuid: uuid(4), id: 'P-04', title: 'Beschaffung', priority: 5 }])], [approval]);
    expect(texts(order, 'stale')).toEqual([
      'P-01 Antragsbearbeitung · Nord: Freigabe der Beschreibung am 08.11.2026 erneuert.',
      `Prozess ${P2.uuid} · SSP ${root(2)}: Dokument fehlt.`,
      `Prozess ${P3.uuid} in Nord wird nicht mehr beschrieben.`,
      'P-04 Beschaffung in Neu ist hinzugekommen.',
    ]);
    // Die Tabelle ordnet jede Änderung ihrer Zeile zu; ein nirgends mehr beschriebener Prozess hat keine.
    expect(order.causes.flatMap(cause => cause.change ? [[cause.change.processUuid, cause.change.place, cause.change.labels]] : [])).toEqual([
      [P1.uuid, 'Nord', ['Freigabe erneuert']], [P2.uuid, `SSP ${root(2)}`, ['Dokument fehlt']], [P3.uuid, 'Nord', ['Nicht mehr beschrieben']], [uuid(4), 'Neu', ['Hinzugekommen']],
    ]);
    expect(order.notices).toEqual([{ kind: 'document-missing', text: `Zu Prozess ${P2.uuid} liegt das SSP ${root(2)} im Anwendungsbereich nicht mehr vor.` }]);
  });

  it('behält die Änderungen verschiedener Prozesse, auch wenn ihr Text gleich lautet', async () => {
    const [a, b] = [{ uuid: P1.uuid, id: 'P-01', title: 'A · B' }, { uuid: P2.uuid, id: 'P-01', title: 'A' }];
    const stand = (integrity: 'hoch' | 'normal') => Promise.all([member(1, 'C', [{ ...a, priority: 1, integrity }]), member(2, 'B · C', [{ ...b, priority: 2, integrity }])]);
    const order = await derive(await stand('normal'), [decide(await derive(await stand('hoch')))]);
    expect(new Set(texts(order, 'stale')).size).toBe(1);
    expect(order.causes.flatMap(cause => cause.change ? [cause.change.processUuid] : [])).toEqual([P1.uuid, P2.uuid]);
  });

  it('nennt je Beschreibung eine Ursache und unterscheidet mehrere SSPs desselben Verbunds', async () => {
    const twins = [await member(1, 'Nord', [{ ...P1, priority: 1 }]), { ...await member(2, 'Nord', [{ ...P1, priority: 1 }]), verbundId: 'v1' }];
    const approval = decide(await derive(twins));
    const changed = await derive(twins.map(ssp => reprioritize(ssp, { [P1.uuid]: '2' })), [approval]);
    expect(changed.state).toBe('stale');
    expect(texts(changed, 'stale')).toEqual([1, 2].map(n => `P-01 Antragsbearbeitung · Nord (SSP ${root(n)}): Priorität 1 → 2.`));
    expect(changed.notices.map(row => row.text)).toEqual([1, 2].map(n => `Das SSP in Nord (SSP ${root(n)}) wurde nach der Entscheidung neu gespeichert.`));
    const open = await derive([await member(1, 'Nord', [P1]), await member(2, 'Nord', [P1])]);
    expect(texts(open).slice(1)).toEqual([1, 2].map(n => `P-01 Antragsbearbeitung in Nord (SSP ${root(n)}) hat keine Priorität.`));
  });

  it('unterscheidet SSPs mit doppelter Root-UUID im selben Verbund über die lokale ID, ohne sie in den Hash aufzunehmen', async () => {
    const nord = await member(1, 'Nord', [P1]);
    const order = await derive([nord, { ...nord, localId: 'd2' }]);
    expect(order).toMatchObject({ state: 'conflict', current: null });
    expect(texts(order, 'conflict')).toEqual(['Doppelte SSP-Root-UUID in Nord (lokale SSP-ID d1) und Nord (lokale SSP-ID d2): Die Reihenfolge ist nicht berechenbar.']);
    expect(texts(order, 'open').slice(1)).toEqual(['d1', 'd2'].map(id => `P-01 Antragsbearbeitung in Nord (lokale SSP-ID ${id}) hat keine Priorität.`));
  });

  it('unterscheidet gleichnamige Prozesse über ihre UUID', async () => {
    const order = await derive([await member(1, 'Nord', [{ ...P1, approved: false }, { ...P1, uuid: P2.uuid, approved: false }])]);
    expect(texts(order, 'open').slice(1, 3)).toEqual([P1, P2].map(row => `P-01 Antragsbearbeitung (${row.uuid}) in Nord hat keine Priorität.`));
  });

  it('nennt eine abgelaufene Geltung', async () => {
    const ssps = await pair();
    const order = await derive(ssps, [decide(await derive(ssps), { validUntil: '2026-11-30' })]);
    expect(order.state).toBe('stale');
    expect(texts(order)).toEqual(['Die Geltung der Entscheidung ist abgelaufen.']);
  });

  it('stellt Rücknahme vor offene Ursachen und Konflikt vor Rücknahme, ohne eine Ursache zu verdecken', async () => {
    const ssps = await pair();
    const approval = decide(await derive(ssps));
    const rest: Partial<Record<string, unknown>> = { ...approval };
    delete rest.boundHash;
    const withdrawal = { ...rest, decisionId: crypto.randomUUID(), sequence: 2, decision: 'withdrawn', withdraws: approval.decisionId } as unknown as MethodikDecision;
    expect(await derive(ssps, [approval, withdrawal])).toMatchObject({ state: 'withdrawn', causes: [{ kind: 'withdrawn' }] });
    const conflict = await derive([reprioritize(ssps[0], { [P1.uuid]: '2' }), ssps[1]], [approval, withdrawal]);
    expect(conflict.state).toBe('conflict');
    expect(conflict.causes.map(cause => cause.kind)).toEqual(['conflict', 'withdrawn', 'open']);
  });

  it('meldet eine fehlerhafte Entscheidungskette als Konflikt und ignoriert andere Gegenstände', async () => {
    const ssps = await pair();
    const approval = decide(await derive(ssps));
    const gap = await derive(ssps, [{ ...approval, sequence: 3 }]);
    expect(gap.state).toBe('conflict');
    expect(texts(gap)).toEqual(['Fehlerhafte Entscheidungskette: Sequenzlücke.']);
    const other = { ...approval, subject: { kind: 'scope', scopeId } } as unknown as MethodikDecision;
    expect((await derive(ssps, [other])).state).toBe('documented');
  });
});

it('vergleicht die Eingabe im Prozessformular mit anderen Prozessen und den übrigen Beschreibungen', async () => {
  const ssps = [await member(1, 'Nord', [{ ...P1, priority: 1 }]), await member(2, 'Portal', [{ ...P1, priority: 2 }, { ...P2, priority: 3 }])];
  const identities = deriveProcessIdentities(ssps);
  expect(priorityFindings(identities, P1.uuid, 'd1', '3')).toEqual({ shared: [], deviating: [{ verbundName: 'Portal', priority: '2' }] });
  expect(priorityFindings(identities, P1.uuid, 'd1', '2')).toEqual({ shared: [], deviating: [] });
  expect(priorityFindings(identities, P1.uuid, 'd1', '')).toEqual({ shared: [], deviating: [{ verbundName: 'Portal', priority: '2' }] });
});

it.each([
  ['nur eine von zwei Beschreibungen des anderen Prozesses', undefined, []],
  ['beide Beschreibungen des anderen Prozesses', 1, ['P-02 Rechnungsstellung']],
] as const)('meldet im Prozessformular Gleichstand wie die Übersicht: Priorität an %s', async (_, west, shared) => {
  const others = [await member(2, 'Süd', [{ ...P2, priority: 1 }]), await member(3, 'West', [{ ...P2, priority: west }])];
  const identities = deriveProcessIdentities([await member(1, 'Nord', [P1]), ...others]);
  expect(priorityFindings(identities, P1.uuid, 'd1', '1')).toEqual({ shared, deviating: [] });
  for (const input of ['01', '1.0', 'null']) expect(priorityFindings(identities, P1.uuid, 'd1', input).shared).toEqual([]);
  const order = await derive([await member(1, 'Nord', [{ ...P1, priority: 1 }]), ...others]);
  expect(order.state).toBe(shared.length ? 'conflict' : 'open');
});

describe('Freigabe der Gesamtreihenfolge', () => {
  it.each([
    ['documented', undefined, [{ ...P1, priority: 1 }]],
    ['open', 'open', [{ ...P1, priority: 1 }, P2]],
    ['conflict', 'conflict', [{ ...P1, priority: 1 }, { ...P2, priority: 1 }]],
  ] as const)('lässt sie im Zustand %s nur ohne offene Ursache und ohne Konflikt zu', async (state, obstacle, processes) => {
    const order = await derive([await member(1, 'Nord', processes)]);
    expect(order.state).toBe(state);
    expect(orderObstacle(order)).toBe(obstacle);
  });

  it('sperrt eine überholte Reihenfolge mit offener Ursache und nennt die gelesenen SSP-Stände', async () => {
    const before = await member(1, 'Nord', [{ ...P1, priority: 1 }]);
    const order = await derive([await member(1, 'Nord', [{ ...P1, priority: 1, approved: false }])], [decide(await derive([before]))]);
    expect(order.state).toBe('stale');
    expect(orderObstacle(order)).toBe('open');
    expect(order.documents).toEqual([{ localId: 'd1', savedAt: before.savedAt }]);
  });
});

describe('Abweichung des Starts von der Empfehlung', () => {
  const start = { ...P3, priority: 1, integrity: 'normal' } as const;
  const high = { ...P1, priority: 2 } as const;

  it('nennt den normal bewerteten Start und jeden Prozess mit hohem Schutzziel, auch nach der Freigabe', async () => {
    const ssps = [await member(1, 'Nord', [start, high, { ...P2, priority: 3, integrity: 'normal' }])];
    const order = await derive(ssps);
    const named = (row: ProcessOrder) => { const found = startDeviation(row); return found && [found.start.name, found.high.map(process => process.name)]; };
    expect(named(order)).toEqual(['P-03 Archivierung', ['P-01 Antragsbearbeitung']]);
    expect(order.state).toBe('documented');
    const approved = await derive(ssps, [decide(order)]);
    expect(approved.state).toBe('approved');
    expect(named(approved)).toEqual(named(order));
  });

  it.each([
    ['der Start selbst ein hohes Schutzziel hat', [{ ...start, integrity: 'hoch' }, high]],
    ['kein Prozess ein hohes Schutzziel hat', [start, { ...high, integrity: 'normal' }]],
    ['die Reihenfolge offen ist', [start, high, P2]],
  ] as const)('entfällt, wenn %s', async (_, processes) => {
    expect(startDeviation(await derive([await member(1, 'Nord', processes)]))).toBeUndefined();
  });

  it('entfällt, solange eine Bewertung fehlt', async () => {
    const order = await derive([await member(1, 'Nord', [start, high])]);
    const [first, ...rest] = order.processes;
    const unrated = { ...first, descriptions: first.descriptions.map(row => ({ ...row, objectives: { ...row.objectives, availability: 'unknown' as const } })) };
    expect(startDeviation({ ...order, processes: [unrated, ...rest] })).toBeUndefined();
  });
});
