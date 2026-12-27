import { describe, expect, it, vi } from 'vitest';
import type { MethodikDecision, MethodikResult } from '@/domain/methodikDecision';
import type { RequirementPackageState } from '@/domain/requirementPackage';
import { emptyRiskFramework } from '@/domain/riskFramework';
import type { ScopeEvidence } from '@/domain/scopeEvidence';
import type { ScopeItem } from '@/domain/scopeItems';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { ProcessOrder } from '@/domain/sspProcessOrder';
import type { SspProcessState } from '@/domain/sspProcessStates';
import type { LocalId, ScopeId, VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { decisionKey, decisionSubjects, deriveMethodikSteps, displayedSsps, summarize, taskDecision, type MethodikTaskInput } from '@/features/workspace/methodikTasks';
import type { WorkspaceDocumentView, WorkspaceEdgeView } from '@/state/workspaceVerbundView';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scopeId = id(1) as ScopeId;
const lists = { evidenceIds: [], conflictsWith: [], supersedes: [] } as const;
const source = { label: 'Richtlinie', version: 'v1.3', issuedAt: '2026-09-15' };
const responsibility = { role: 'ISB', party: 'Stabsstelle' };
const boundary = {
  ...lists, itemId: id(10), category: 'scope', source, responsibility,
  details: { organization: 'a', processCoverage: 'b', infrastructure: 'c', externalParties: 'd', interfaces: 'e', exclusions: 'f' },
} as const satisfies ScopeItem;
const policy = {
  ...lists, itemId: id(11), category: 'policy', source, responsibility,
  details: { objectives: 'a', strategy: 'b', securityOrganization: 'c', managementCommitment: 'd', communication: 'e' },
} as const satisfies ScopeItem;
const resources = { ...lists, itemId: id(12), category: 'leadership-input', source, responsibility, details: { purpose: 'resources', request: 'Zwei Stellen' } } as const satisfies ScopeItem;

function scopeWith(items: readonly ScopeItem[], evidence: readonly ScopeEvidence[] = []): WorkspaceScope {
  return { scopeId, name: 'Netzbetrieb', createdAt: '2026-10-01T00:00:00.000Z', savedAt: '2026-10-01T00:00:00.000Z', items, evidence };
}
function documentView(n: number, rootType: WorkspaceDocumentView['rootType'], metric?: WorkspaceDocumentView['metric']): WorkspaceDocumentView {
  return { localId: id(n) as LocalId, rootType, oscalVersion: '1.2.2', documentState: 'export-ready', title: `Dokument ${n}`, version: 'v4',
    lastModified: '2026-10-24T08:00:00Z', savedAt: '2026-10-24T08:00:00.000Z', ...(metric ? { metric } : {}) };
}
/** Gesamtreihenfolge mit zwei Prozessen, soweit die Aufgabe sie liest. */
const orderRead = (state: ProcessOrder['state'], decision: MethodikResult = { state: 'none', causes: ['Keine Entscheidung'], current: { hash: 'x' } }, causes: ProcessOrder['causes'] = []) => ({
  ...decision, order: { state, causes, processes: [{}, {}] } as unknown as ProcessOrder,
});
const openOrder = orderRead('open', undefined, [{ kind: 'open', text: 'Kein Geschäftsprozess erfasst.' }]);
function input(overrides: Partial<MethodikTaskInput> = {}): MethodikTaskInput {
  return {
    verbundId: id(2) as VerbundId, scope: null, ssps: [], evidence: () => undefined, day: '2026-11-01', metricsComputedAt: '2026-11-01T09:30:00.000Z', decisions: new Map(), order: openOrder,
    packageState: { kind: 'missing' }, documents: [], edges: new Map(), processes: new Map(), ...overrides,
  };
}
const approvedBy = (state: MethodikResult['state'], causes: string[] = []): MethodikResult => ({
  state, causes, current: { hash: 'x' }, roleFinding: undefined,
  latest: {
    decisionId: id(90), scopeId, sequence: 1, subject: { kind: 'scope', scopeId }, decision: 'approved', reason: 'Beschluss',
    boundHash: `methodik-subject/1:sha-256:${'a'.repeat(64)}`, role: { itemId: id(20), title: 'Vorstand' }, party: 'Stadtwerke',
    decidedAt: '2026-10-23T09:00:00.000Z', recordedAt: '2026-10-23T10:00:00.000Z',
  },
});
const scopeKey = decisionKey({ kind: 'scope', scopeId });
const policyKey = decisionKey({ kind: 'policy', scopeId, itemId: policy.itemId });
const step = (value: MethodikTaskInput, index: number) => deriveMethodikSteps(value)[index - 1];
const titles = (value: MethodikTaskInput, index: number) => step(value, index).tasks.map(task => `${task.state}: ${task.title}`);

describe('deriveMethodikSteps', () => {
  it('nennt die fünf Prozessschritte und trennt fehlende Datengrundlage von null offenen Aufgaben', () => {
    const steps = deriveMethodikSteps(input());
    expect(steps.map(row => row.title)).toEqual(['Erhebung und Planung', 'Anforderungsanalyse', 'Realisierung', 'Überwachung', 'Kontinuierliche Verbesserung']);
    expect(steps.map(row => row.empty?.text)).toEqual([undefined, undefined, '0 SSP-Dokumente', '0 Prüfergebnisse', '0 Findings · 0 Maßnahmen']);
    expect(titles(input(), 1)).toEqual(['open: Anwendungsbereich zuordnen']);
    expect(titles(input(), 2)).toContain('missing: Anforderungspaket festlegen');
  });

  it('gibt jeder Aufgabe ein Arbeitsziel oder eine benannte fehlende App-Fähigkeit', () => {
    const full = input({
      scope: scopeWith([boundary, policy, resources]),
      documents: [documentView(30, 'system-security-plan'), documentView(31, 'assessment-results'), documentView(32, 'plan-of-action-and-milestones')],
    });
    for (const value of [input(), input({ scope: scopeWith([]) }), full]) {
      const tasks = deriveMethodikSteps(value).flatMap(row => row.tasks);
      expect(new Set(tasks.map(task => task.id)).size).toBe(tasks.length);
      for (const task of tasks) expect(task.target ?? task.gap, task.title).toBeTruthy();
    }
    const gaps = deriveMethodikSteps(full).map(row => row.tasks.filter(task => task.gap && !task.target).map(task => task.title));
    expect(gaps).toEqual([
      [],
      [],
      ['Umsetzung und Risiko je Anforderung entscheiden'],
      ['Internes Audit durchführen und bewerten', 'Managementbewertung durchführen'],
      ['Wirksamkeit der Maßnahmen evaluieren'],
    ]);
  });

  it('zeigt den Zustand der Gesamtreihenfolge und erledigt nur ihre aktuelle Freigabe', () => {
    const read = (order: MethodikTaskInput['order']) => {
      const { tasks, settled } = step(input({ scope: scopeWith([boundary]), order }), 1);
      const own = (rows: typeof tasks) => rows.filter(task => task.target?.kind === 'order');
      return { open: own(tasks), settled: own(settled) };
    };
    const target = { kind: 'order', label: 'Reihenfolge öffnen' };
    const conflict = [{ kind: 'conflict', text: 'Gleiche Priorität 1: A und B.' }] as const;
    const chain = [{ kind: 'conflict', text: 'Fehlerhafte Entscheidungskette: Sequenzlücke.' }] as const;
    for (const [order, task] of [
      [openOrder, { state: 'open', title: 'Prozessreihenfolge festlegen und freigeben', missing: ['Vollständige Prozessreihenfolge', 'Leitungsfreigabe'] }],
      [orderRead('documented'), { state: 'missing', missing: ['Leitungsfreigabe'], covers: '2 Prozesse' }],
      [orderRead('conflict', undefined, conflict), { state: 'conflict', missing: ['Widerspruchsfreie Prozessreihenfolge', 'Leitungsfreigabe'] }],
      [orderRead('conflict', approvedBy('conflict', ['Sequenzlücke']), chain), { state: 'conflict', missing: ['Sequenzlücke'] }],
      [orderRead('conflict', approvedBy('conflict', ['Sequenzlücke']), [...chain, ...conflict]), { state: 'conflict', missing: ['Widerspruchsfreie Prozessreihenfolge', 'Sequenzlücke'] }],
      [orderRead('conflict', { ...approvedBy('conflict', ['Ungültiger Beleg']), latest: undefined }, [{ kind: 'conflict', text: 'Fehlerhafte Entscheidungskette: Ungültiger Beleg.' }]), { state: 'conflict', missing: ['Ungültiger Beleg'] }],
      [orderRead('stale', approvedBy('stale', ['Freigabe überholt'])), { state: 'stale', missing: ['Freigabe überholt'], decision: ['Freigabe erklärt am 23.10.2026', 'Vorstand · Stadtwerke', 'Begründung: Beschluss'] }],
      [orderRead('withdrawn', approvedBy('withdrawn', ['Freigabe zurückgenommen'])), { state: 'withdrawn', missing: ['Freigabe zurückgenommen'] }],
      [orderRead('approved', { ...approvedBy('approved'), roleFinding: 'Rolle nicht vorhanden' }), { state: 'open', missing: ['Als Institutionsleitung gekennzeichnete Rolle'] }],
      [null, { state: 'unresolved', missing: ['Entscheidungsstand nicht lesbar'] }],
    ] as const) {
      expect(read(order)).toMatchObject({ open: [{ title: 'Leitungsfreigabe der Gesamtreihenfolge', responsibility: 'Institutionsleitung', target, ...task }], settled: [] });
      expect(read(order).open[0].gap).toBeUndefined();
    }
    expect(read(orderRead('approved', approvedBy('approved')))).toMatchObject({
      open: [], settled: [{ state: 'complete', title: 'Leitungsfreigabe der Gesamtreihenfolge', missing: [], bound: 'methodik-subject/1:sha-256:aaaa…aaaa', target }],
    });
  });

  it('fasst einen Bereich ohne Grundlagen zusammen und trennt unvollständige Angaben von der Leitungsentscheidung', () => {
    expect(titles(input({ scope: scopeWith([]) }), 1)).toEqual([
      'missing: Abgrenzung erfassen', 'missing: Gemeinsame Grundlagen erfassen', 'open: Prozessreihenfolge festlegen und freigeben',
    ]);
    const [first, foundations] = step(input({ scope: scopeWith([]) }), 1).tasks;
    expect(first).toMatchObject({ target: { kind: 'scope', label: 'Abgrenzung öffnen' }, missing: ['Abgrenzung', 'Quelle', 'Zuständigkeit', 'Leitungsentscheidung'] });
    expect(foundations.target).toMatchObject({ kind: 'foundations' });
    const open = { ...boundary, responsibility: undefined } as unknown as ScopeItem;
    const tasks = step(input({ scope: scopeWith([open]), decisions: new Map([[scopeKey, { state: 'none', causes: [], current: { hash: 'x' } }]]) }), 1).tasks;
    expect(tasks[0]).toMatchObject({ state: 'missing', title: 'Leitungsentscheidung zur Abgrenzung', missing: ['Leitungsentscheidung'] });
    expect(tasks.find(task => task.title === 'Abgrenzung vervollständigen')).toMatchObject({ state: 'open', missing: ['Rolle', 'Zuständige Stelle'] });
    expect(tasks.filter(task => task.state === 'missing').map(task => task.title)).toContain('Interessierte Parteien erfassen');
  });

  it('zeigt eine externe Leitlinie ohne Freigabe mit Quelle und getrennt vom Dokumentationsstand', () => {
    const external: ScopeEvidence = { evidenceId: id(40), title: 'Leitlinie', sourceVersion: 'v1.3', recordedAt: '2026-10-01T00:00:00.000Z', target: { kind: 'external', locator: 'DMS / Leitlinie' } };
    const scope = scopeWith([boundary, { ...policy, evidenceIds: [external.evidenceId] }], [external]);
    const tasks = step(input({ scope, decisions: new Map([[policyKey, { state: 'none', causes: [], current: { hash: 'x' } }]]) }), 1).tasks;
    expect(tasks.find(task => task.title === 'Leitungsfreigabe der Leitlinie')).toMatchObject({ state: 'missing', source: 'Richtlinie · v1.3 · 15.09.2026; Beleg „Leitlinie“ · v1.3 · extern referenziert', responsibility: 'ISB · Stabsstelle' });
    // Ein benannter externer Beleg ist zulässig; er begründet keine Pflicht zu einem lokalen Nachweis.
    expect(tasks.find(task => task.title === 'Leitlinie: Beleg extern referenziert')).toMatchObject({ state: 'external', missing: [] });
    const incomplete = scopeWith([{ ...policy, details: {}, evidenceIds: [external.evidenceId] }], [external]);
    const open = step(input({ scope: incomplete }), 1).tasks.find(task => task.title === 'Leitlinie vervollständigen');
    expect(open).toMatchObject({ state: 'open', source: expect.stringContaining('extern referenziert') });
    expect(open?.missing).not.toContain('Lokaler Nachweis');
    expect(open?.missing).toHaveLength(5);
  });

  it('nennt zur Entscheidung über Ressourcen jede gebundene Vorlage', () => {
    const second = { ...resources, itemId: id(16), source: { ...source, label: 'Haushaltsplan' }, responsibility: { role: 'Finanzen', party: 'Kämmerei' } };
    const task = step(input({ scope: scopeWith([resources, second]) }), 1).tasks.find(row => row.id === 'decision:resources');
    expect(task).toMatchObject({ source: 'Richtlinie · v1.3 · 15.09.2026; Haushaltsplan · v1.3 · 15.09.2026', responsibility: 'ISB · Stabsstelle; Finanzen · Kämmerei' });
  });

  it('nennt den aktuellen Umfang aus der Auswahl, die der Entscheidungs-Hash bindet, auch bei gleicher Herkunft', () => {
    const covers = (...items: ScopeItem[]) => Object.fromEntries(step(input({ scope: scopeWith(items, [
      { evidenceId: id(40), title: 'Beschluss', recordedAt: '2026-10-01T00:00:00.000Z', target: { kind: 'external', locator: 'DMS' } },
    ]) }), 1).tasks.map(task => [task.id, task.covers]));
    const second = { ...resources, itemId: id(16), details: { purpose: 'resources', request: 'Budget 2027' } } as const satisfies ScopeItem;
    const role = { ...lists, itemId: id(17), category: 'roles', details: {} } as const satisfies ScopeItem;
    const found = covers(boundary, policy, resources, second, role);
    expect(found[`decision:${scopeKey}`]).toBe('4 Grundlagen (Abgrenzung, Leitlinie, Leitungsvorgaben) · 1 Beleg („Beschluss“) · alle Verbünde des Bereichs');
    expect(found['decision:resources']).toBe('2 Vorlagen („Zwei Stellen“, „Budget 2027“) · alle Verbünde des Bereichs');
    expect(found[`decision:${policyKey}`]).toBe('1 Grundlage (Leitlinie) · alle Verbünde des Bereichs');
    expect(found['foundation:policy']).toBeUndefined();
  });

  it('verlangt Prüfergebnisse je Prüfplan, bis ein Ergebnis an genau diesen Plan gebunden ist', () => {
    const documents = [documentView(34, 'assessment-plan'), documentView(35, 'assessment-plan'), documentView(31, 'assessment-results', { kind: 'assessment-results', assessed: 1, notSatisfied: 0, unknown: 0 })];
    const edge = (state: WorkspaceEdgeView['state'], plan: number): WorkspaceEdgeView => ({ kind: 'ar-import-ap', path: '/assessment-results/import-ap/href', state, targetLocalId: id(plan) as LocalId });
    const open = (...edges: WorkspaceEdgeView[]) => step(input({ documents, edges: new Map([[id(31) as LocalId, edges]]) }), 4).tasks
      .filter(task => task.title === 'Prüfergebnisse zum Prüfplan aufnehmen').map(task => task.source?.split(' · ')[1]);
    expect(open(edge('resolved', 35))).toEqual(['Dokument 34']);
    expect(open(edge('missing-source', 35))).toEqual(['Dokument 34', 'Dokument 35']);
    expect(open()).toEqual(['Dokument 34', 'Dokument 35']);
  });

  it('ordnet geänderte Belege vor übrige Aufgaben und nennt Widersprüche', () => {
    const local: ScopeEvidence = {
      evidenceId: id(41), title: 'Verfahren', recordedAt: '2026-10-01T00:00:00.000Z', issuedAt: '2026-10-01',
      target: { kind: 'local-document', localId: id(30) as LocalId, stand: { rootType: 'system-security-plan', uuid: id(50), lastModified: 'x', version: '1', oscalVersion: '1.2.2', contentHash: 'h' } as never },
    };
    const rival = { ...policy, itemId: id(13), conflictsWith: [policy.itemId] };
    const scope = scopeWith([{ ...boundary, evidenceIds: [local.evidenceId] }, policy, rival], [local]);
    const found = titles(input({ scope, evidence: () => ({ kind: 'stale', expected: { savedAt: 'a', verbundSavedAt: 'b' } }) }), 1);
    expect(found).toContain('stale: Abgrenzung: Beleg oder Stand überholt');
    expect(found).toContain('conflict: Leitlinie: Widerspruch klären');
    expect(step(input({ scope, evidence: () => ({ kind: 'stale', expected: { savedAt: 'a', verbundSavedAt: 'b' } }) }), 1).tasks
      .find(task => task.id === 'boundary')?.source).toContain('Beleg „Verfahren“ · 01.10.2026 · überholt');
    expect(found.indexOf('stale: Abgrenzung: Beleg oder Stand überholt')).toBeLessThan(found.indexOf('missing: Kontext erfassen'));
  });

  it('nennt Quellen und Zuständigkeiten der Abschnitte des Risikorahmens', () => {
    const slot = (label: string, party: string) => ({ content: 'Verfahren', source: { label, issuedAt: '2026-09-15' }, responsibility: { role: 'Risikomanagement', party }, evidenceIds: [] });
    const frame = { ...lists, itemId: id(15), category: 'leadership-input', details: { purpose: 'other', subjectTitle: 'Risikorahmen',
      riskFramework: { ...emptyRiskFramework(), roles: slot('Rollenkonzept', 'Stabsstelle'), criteria: slot('Kriterien', 'Stabsstelle'), appetite: slot('Kriterien', 'Vorstand') } } } as const satisfies ScopeItem;
    const { tasks } = step(input({ scope: scopeWith([boundary, frame]) }), 1);
    for (const taskId of [`decision:${decisionKey({ kind: 'other', scopeId, itemId: frame.itemId })}`, 'foundation:leadership-input']) {
      expect(tasks.find(task => task.id === taskId)).toMatchObject({
        source: 'Rollenkonzept · 15.09.2026; Kriterien · 15.09.2026', responsibility: 'Risikomanagement · Stabsstelle; Risikomanagement · Vorstand',
      });
    }
  });

  it('nennt das Datum eines Belegs in jeder Zeitzone als denselben Kalendertag', async () => {
    vi.stubEnv('TZ', 'America/New_York');
    vi.resetModules();
    try {
      const { deriveMethodikSteps: derive } = await import('@/features/workspace/methodikTasks');
      const evidence: ScopeEvidence = { evidenceId: id(41), title: 'Verfahren', recordedAt: '2026-10-01T00:00:00.000Z', issuedAt: '2026-10-01', target: { kind: 'external', locator: 'Ablage' } as never };
      const scope = scopeWith([{ ...boundary, evidenceIds: [evidence.evidenceId] }], [evidence]);
      expect(derive(input({ scope }))[0].tasks.find(task => task.id === 'boundary')?.source).toContain('Beleg „Verfahren“ · 01.10.2026');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('zeigt gebundenen Stand, erklärte Rolle und Partei und erledigt nur eine aktuelle Freigabe', () => {
    const scope = scopeWith([boundary]);
    const read = (result: MethodikResult & { withdrawnHash?: string } | null) => step(input({ scope, decisions: new Map([[scopeKey, result]]) }), 1);
    const current = read(approvedBy('approved'));
    expect(current.tasks.map(task => task.title)).not.toContain('Leitungsentscheidung zur Abgrenzung');
    expect(current.settled[0]).toMatchObject({ state: 'complete', decision: ['Freigabe erklärt am 23.10.2026', 'Vorstand · Stadtwerke', 'Begründung: Beschluss'], bound: 'methodik-subject/1:sha-256:aaaa…aaaa' });
    expect(read(approvedBy('stale', ['Freigabe überholt'])).tasks[0]).toMatchObject({ state: 'stale', missing: ['Freigabe überholt'] });
    const withdrawn = { ...approvedBy('withdrawn', ['Freigabe zurückgenommen']), withdrawnHash: `methodik-subject/1:sha-256:${'b'.repeat(64)}` };
    expect(read(withdrawn).tasks[0]).toMatchObject({ state: 'withdrawn', bound: 'methodik-subject/1:sha-256:bbbb…bbbb' });
    expect(read(approvedBy('conflict', ['Sequenzlücke'])).tasks[0]).toMatchObject({ state: 'conflict', missing: ['Sequenzlücke'] });
    expect(read(null).tasks[0]).toMatchObject({ state: 'unresolved', missing: ['Entscheidungsstand nicht lesbar'] });
    for (const task of read(approvedBy('stale')).tasks.filter(row => row.id.startsWith('decision:'))) expect(task.gap, task.title).toBeUndefined();
    expect(current.settled[0].gap).toBeUndefined();
    expect(read(null).tasks[0].gap).toBeUndefined();
  });

  it('nennt den erklärten Tag einer Freigabe und einer Rücknahme in jeder Zeitzone wie der Verlauf', async () => {
    vi.stubEnv('TZ', 'Pacific/Auckland');
    vi.resetModules();
    try {
      const { deriveMethodikSteps: derive } = await import('@/features/workspace/methodikTasks');
      for (const [state, text] of [['approved', 'Freigabe'], ['withdrawn', 'Rücknahme']] as const) {
        const result = approvedBy(state);
        const latest = { ...result.latest, decision: state, decidedAt: '2026-10-23T12:00:00Z' } as MethodikDecision;
        const { tasks, settled } = derive(input({ scope: scopeWith([boundary]), decisions: new Map([[scopeKey, { ...result, latest }]]) }))[0];
        expect([...settled, ...tasks][0].decision?.[0]).toBe(`${text} erklärt am 23.10.2026`);
      }
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('fasst nur gleichartige Aufgaben zusammen und zählt die ganze Gruppe', () => {
    const doc = (n: number) => documentView(n, 'system-security-plan', { kind: 'ssp', documented: 2, baseline: 5 });
    const open = (documents: readonly WorkspaceDocumentView[]) => {
      const { tasks, settled } = step(input({ documents }), 3);
      return summarize([...tasks, ...settled], 1);
    };
    expect(open([doc(30), doc(31), doc(32)]).shown).toHaveLength(1);
    expect(open([doc(30), doc(31), doc(32)]).more).toMatchObject([
      { text: 'Insgesamt 3 offene Aufgaben zu Umsetzungsaussagen', target: undefined },
      { task: { title: 'Umsetzung und Risiko je Anforderung entscheiden' } },
    ]);
    const process = (n: number, state: 'missing' | 'current') => ({ uuid: id(n), title: `P${n}`, context: 'context-complete', cia: 'complete', approval: { state } }) as SspProcessState;
    const read = (...ssps: number[]) => {
      const { tasks, settled } = step(input({ documents: ssps.map(n => documentView(n, 'system-security-plan')),
        processes: new Map(ssps.map(n => [id(n), [process(60, 'missing'), process(61, 'missing'), process(62, 'current'), process(63, 'current')]])) }), 1);
      return summarize([...tasks, ...settled], 1).more.filter(row => 'id' in row);
    };
    // Ein SSP zeigt seine Prozesse mit Freigabestand; über mehrere SSPs zeigt sie keine Ansicht gemeinsam.
    expect(read(30)).toMatchObject([
      { target: { kind: 'document', localId: id(30), label: 'Alle 2 offenen Prozessfreigaben anzeigen' } },
      { target: { kind: 'document', localId: id(30), label: 'Alle 2 erfassten Prozessfreigaben anzeigen' } },
    ]);
    expect(read(30, 31)).toMatchObject([
      { text: 'Insgesamt 4 offene Prozessfreigaben', target: undefined },
      { text: 'Insgesamt 4 erfasste Prozessfreigaben', target: undefined },
    ]);
  });

  it('führt nur zu einer Station, die alle Aufgaben der Gruppe zeigt', () => {
    const groups = (documents: readonly WorkspaceDocumentView[], index: number) =>
      summarize(step(input({ documents }), index).tasks, 1).more.filter(row => 'id' in row);
    const roles = { names: [], unnamed: 1 };
    const poam = (n: number) => documentView(n, 'plan-of-action-and-milestones', { kind: 'poam', open: 1, overdue: 1, unknownDeadline: 0, openRoles: roles, overdueRoles: roles });
    for (const index of [3, 5]) {
      expect(groups([poam(40), poam(41)], index)).toMatchObject([{ target: { kind: 'station', station: 'poam', label: 'Alle 2 offenen Aufgaben zu Maßnahmen anzeigen' } }]);
      // Die Maßnahmenliste der Station enthält kein POA&M ohne lesbare Maßnahmen.
      expect(groups([poam(40), documentView(41, 'plan-of-action-and-milestones')], index)).toMatchObject([{ text: 'Insgesamt 2 offene Aufgaben zu Maßnahmen', target: undefined }]);
    }
    expect(groups([documentView(50, 'assessment-plan'), documentView(51, 'assessment-plan')], 4)).toMatchObject([{ text: 'Insgesamt 2 offene Aufgaben zu Prüfplänen', target: undefined }]);
    expect(groups([documentView(52, 'assessment-results'), documentView(53, 'assessment-results')], 4)).toMatchObject([{ text: 'Insgesamt 2 offene Aufgaben zu Findings', target: undefined }]);
  });

  it('führt jede Entscheidung zu Leitlinie, Ressourcen und weiterer Vorlage zu ihrem Eintrag', () => {
    const other = { ...resources, itemId: id(14), details: { purpose: 'other', subjectTitle: 'Risikorahmen' } } as const satisfies ScopeItem;
    const targets = (items: readonly ScopeItem[]) => Object.fromEntries(step(input({ scope: scopeWith(items) }), 1).tasks
      .filter(task => task.id.startsWith('decision:')).map(task => [task.id, task.target?.kind === 'foundations' && task.target.focusItem]));
    expect(targets([policy, resources, other])).toEqual({ [`decision:${policyKey}`]: policy.itemId, 'decision:resources': resources.itemId, [`decision:other:${other.itemId}`]: other.itemId });
    expect(targets([boundary])).toMatchObject({ 'decision:resources': 'leadership-input' });
  });

  it('lässt eine Freigabe ohne gekennzeichnete Institutionsleitung offen', () => {
    const roleFinding = 'Rolle nicht als Institutionsleitung gekennzeichnet';
    const { tasks, settled } = step(input({ scope: scopeWith([boundary]), decisions: new Map([[scopeKey, { ...approvedBy('approved'), roleFinding }]]) }), 1);
    expect(settled).toEqual([]);
    expect(tasks[0]).toMatchObject({ state: 'open', missing: ['Als Institutionsleitung gekennzeichnete Rolle'], bound: 'methodik-subject/1:sha-256:aaaa…aaaa' });
    expect(tasks[0].decision).toContain(roleFinding);
  });

  it('findet zur Rücknahme den Stand der Freigabe, die sie nennt', () => {
    const { latest } = approvedBy('approved');
    const withdrawal = { ...latest, sequence: 2, decisionId: id(91), decision: 'withdrawn', withdraws: latest!.decisionId.toUpperCase(), boundHash: undefined } as unknown as MethodikDecision;
    const result = { ...approvedBy('withdrawn'), latest: withdrawal };
    expect(taskDecision({ result, decisions: [latest!, withdrawal] }).withdrawnHash).toBe((latest as { boundHash: string }).boundHash);
    expect(taskDecision({ result: approvedBy('approved'), decisions: [latest!] }).withdrawnHash).toBeUndefined();
    expect(step(input({ scope: scopeWith([boundary]), decisions: new Map([[scopeKey, result]]) }), 1).tasks[0].decision).toContain('Anlass: Beschluss');
  });

  it('liest nur Gegenstände, die der Bereich führt', () => {
    const other = { ...resources, itemId: id(14), details: { purpose: 'other', subjectTitle: 'Risikorahmen' } } as const satisfies ScopeItem;
    expect(decisionSubjects(scopeWith([])).map(row => row.kind)).toEqual([]);
    expect(decisionSubjects(scopeWith([boundary, policy, resources, other])).map(row => row.kind)).toEqual(['scope', 'policy', 'resources', 'other']);
  });

  it('trennt Schutzbedarf, Prozessfreigabe und Schemazustand', () => {
    const process = (approval: SspProcessState['approval'], cia: SspProcessState['cia'] = 'complete'): SspProcessState =>
      ({ uuid: id(60), title: 'Versorgung', owner: 'Prozessverantwortung · Betrieb', context: 'context-complete', cia, approval });
    const read = (rows: readonly SspProcessState[] | null) =>
      step(input({ documents: [documentView(30, 'system-security-plan')], processes: new Map([[id(30), rows]]) }), 1);
    expect(read([]).tasks.map(task => task.title)).toContain('Geschäftsprozesse mit Schutzbedarf erfassen');
    expect(read([process({ state: 'missing' }, 'partial')]).tasks.map(task => task.title)).toContain('Schutzbedarf „Versorgung“ vervollständigen');
    expect(read([process({ state: 'missing' })]).tasks[0]).toMatchObject({ state: 'missing', title: 'Leitungsfreigabe Schutzbedarf „Versorgung“', responsibility: 'Prozessverantwortung · Betrieb' });
    const last = { date: '2026-10-23T10:00:00Z', partyUuids: [], parties: ['Vorstand'], remarks: 'ok', hash: `process-cia/3:sha-256:${'b'.repeat(64)}` };
    expect(read([process({ state: 'stale', last })]).tasks[0]).toMatchObject({ state: 'stale' });
    expect(read([process({ state: 'current', last })]).settled[0]).toMatchObject({ decision: ['Freigabe erklärt am 23.10.2026', 'Institutionsleitung · Vorstand', 'Begründung: ok'], bound: 'process-cia/3:sha-256:bbbb…bbbb' });
    // Unvollständige Angaben verdrängen weder eine überholte Freigabe noch eine Rücknahme.
    const [stale, edit] = read([process({ state: 'stale', last }, 'partial')]).tasks.filter(task => task.id.includes(id(60)));
    expect(stale).toMatchObject({ state: 'stale', title: 'Leitungsfreigabe Schutzbedarf „Versorgung“', bound: 'process-cia/3:sha-256:bbbb…bbbb' });
    expect(edit).toMatchObject({ state: 'open', title: 'Schutzbedarf „Versorgung“ vervollständigen', missing: ['Vertraulichkeit, Integrität und Verfügbarkeit mit Begründung'] });
    expect(titles(input({ documents: [documentView(30, 'system-security-plan')], processes: new Map([[id(30), [process({ state: 'withdrawn', last }, 'unknown')]]]) }), 1))
      .toContain('withdrawn: Leitungsfreigabe Schutzbedarf „Versorgung“');
    const withdrawnHash = `process-cia/3:sha-256:${'c'.repeat(64)}`;
    expect(step(input({ documents: [documentView(30, 'system-security-plan')], processes: new Map([[id(30), [process({ state: 'withdrawn', last, withdrawnHash }, 'unknown')]]]) }), 1).tasks
      .find(task => task.state === 'withdrawn')).toMatchObject({ bound: 'process-cia/3:sha-256:cccc…cccc', decision: ['Rücknahme erklärt am 23.10.2026', 'Institutionsleitung · Vorstand', 'Anlass: ok'] });
    expect(read(null).tasks.map(task => task.state)).toContain('unresolved');
  });

  it('leitet Paketstände ab, ohne ein festgelegtes Paket als abgeglichen zu werten', () => {
    const stand = { rootType: 'profile', uuid: id(70), version: 'v3', lastModified: '2026-10-22T08:00:00Z', oscalVersion: '1.2.2', contentHash: 'h' };
    const requirementPackage = { packageId: id(71), baseline: { localId: id(33), stand }, sourcePins: [] } as never;
    const read = (packageState: RequirementPackageState | null) => titles(input({ packageState, documents: [documentView(33, 'profile')] }), 2);
    expect(read({ kind: 'set', requirementPackage, title: 'RZ' })).toEqual(['open: Paket „RZ“ mit Prozessen, Assets und Verpflichtungen abgleichen']);
    expect(read({ kind: 'stale', requirementPackage, title: 'RZ' })[0]).toBe('stale: Anforderungspaket neu festlegen');
    expect(read({ kind: 'unresolvable', requirementPackage })[0]).toBe('unresolved: Anforderungspaket neu festlegen');
    expect(read(null)[0]).toBe('unresolved: Paketstand prüfen');
  });

  it('schließt mit Kennzahlen, Findings oder gültigem Schema keine Aufgabe', () => {
    const value = input({ documents: [
      documentView(30, 'system-security-plan', { kind: 'ssp', documented: 5, baseline: 5 }),
      documentView(31, 'assessment-results', { kind: 'assessment-results', assessed: 4, notSatisfied: 2, unknown: 1 }),
      documentView(32, 'plan-of-action-and-milestones', { kind: 'poam', open: 3, overdue: 1, unknownDeadline: 0, openRoles: { names: ['ISB', 'IT-Betrieb'], unnamed: 1 }, overdueRoles: { names: ['ISB'], unnamed: 0 } }),
    ] });
    expect(titles(value, 3)).toEqual(['open: 3 Maßnahmen ohne erklärte Umsetzung', 'open: Umsetzung und Risiko je Anforderung entscheiden']);
    expect(titles(value, 4)).toEqual(['open: 1 Finding ohne Prüfaussage klären', 'open: Internes Audit durchführen und bewerten', 'missing: Managementbewertung durchführen']);
    expect(titles(value, 5)).toEqual([
      'open: Ursache zu 2 nicht erfüllten Findings untersuchen', 'open: 1 Maßnahme mit überschrittener Frist nachsteuern',
      'open: Erkenntnisse in die erneute Planung übernehmen', 'open: Wirksamkeit der Maßnahmen evaluieren',
    ]);
    expect([step(value, 3).tasks[0].responsibility, step(value, 5).tasks[1].responsibility]).toEqual(['ISB, IT-Betrieb; bei 1 Maßnahme nicht erfasst', 'ISB']);
    // Maßnahmen zeigt nur die Station, Findings das Dokument selbst.
    const measures = { kind: 'station', station: 'poam', label: 'Umsetzungsplanung öffnen' };
    expect([step(value, 3).tasks[0].target, step(value, 5).tasks[1].target]).toEqual([measures, measures]);
    expect(step(value, 5).tasks[0].target).toMatchObject({ kind: 'document', localId: id(31) });
    expect(step(value, 5).tasks[1].source).toMatch(/ · Fristlage berechnet am 01\.11\.2026/);
    const gap = input({ documents: [documentView(30, 'system-security-plan', { kind: 'ssp', documented: 2, baseline: 5 })] });
    expect(titles(gap, 3)[0]).toBe('missing: 3 Anforderungen ohne Umsetzungsaussage');
    expect(titles(input({ documents: [documentView(30, 'system-security-plan')] }), 3)[0]).toBe('unresolved: Umsetzungsstand prüfen');
    expect(titles(input({ documents: [documentView(34, 'assessment-plan')] }), 4)[0]).toBe('missing: Prüfergebnisse zum Prüfplan aufnehmen');
  });

  it('meldet Ergebnisse und Maßnahmen ohne lesbare Kennzahl auch in der Verbesserung', () => {
    const documents = [documentView(31, 'assessment-results'), documentView(32, 'plan-of-action-and-milestones')];
    expect(titles(input({ documents }), 5).slice(0, 2)).toEqual(['unresolved: Nicht erfüllte Findings prüfen', 'unresolved: Fristlage der Maßnahmen prüfen']);
  });

  it('wertet Prozessbezüge nur gegen die angezeigten SSP-Stände aus', () => {
    const verbundId = id(2) as VerbundId;
    const shown = documentView(30, 'system-security-plan');
    const row = { verbundId, localId: shown.localId, savedAt: shown.savedAt } as ScopeProcessSsp;
    const foreign = { verbundId: id(38), localId: id(39), savedAt: '2099-01-01T00:00:00.000Z' } as ScopeProcessSsp;
    expect(displayedSsps([row, foreign], verbundId, [shown])).toEqual([row, foreign]);
    expect(displayedSsps([{ ...row, savedAt: '2099-01-01T00:00:00.000Z' }], verbundId, [shown])).toBeNull();
    // Ein nach der Ansicht importiertes SSP desselben Verbunds gehört noch nicht zum angezeigten Bestand.
    expect(displayedSsps([row, { ...foreign, verbundId }], verbundId, [shown])).toBeNull();
    expect(displayedSsps(null, verbundId, [shown])).toBeNull();
  });

  it('meldet einen nicht lesbaren Anwendungsbereich statt eines fehlenden', () => {
    expect(titles(input({ scope: 'unreadable' }), 1)).toEqual(['unresolved: Anwendungsbereich prüfen']);
  });
});
