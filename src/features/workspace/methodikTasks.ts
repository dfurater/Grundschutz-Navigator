/**
 * Aufgaben der fünf Prozessschritte nach BSI-Standard 300-1 als reine Leseprojektion über Anwendungsbereich, Entscheidungen,
 * Paketstand und Dokumente. Sie speichert nichts, wertet keinen Erfüllungsgrad und schließt keine Aufgabe über Dokumentanzahl,
 * Findings oder Schemagültigkeit. Rolle und Partei einer Freigabe sind Erklärungen; ihre Vollmacht ist nicht geprüft.
 */
import { relevantItems, type LocalSubject, type MethodikResult, type MethodikStand } from '@/domain/methodikDecision';
import type { RequirementPackageState } from '@/domain/requirementPackage';
import { boundaryItem, scopeBoundarySourceText, scopeBoundaryState } from '@/domain/scopeBoundary';
import { evidenceLabel, itemEvidenceFindings, type EvidenceFinding, type EvidenceLabel, type LocalEvidenceResolution, type ScopeEvidence } from '@/domain/scopeEvidence';
import { deriveScopeFoundations, foundationIndex, type FoundationState } from '@/domain/scopeFoundations';
import { hasRiskFramework, uuidKey, type ScopeContextItem, type ScopeItem } from '@/domain/scopeItems';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import { decisionCauses, orderObstacle, type ProcessOrder } from '@/domain/sspProcessOrder';
import type { SspProcessState } from '@/domain/sspProcessStates';
import type { MeasureRoles } from '@/domain/verbundStationMetrics';
import type { LocalId, VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { ROOT_TYPE_LABELS, type WorkspaceStation } from '@/domain/workspaceStations';
import { COMPUTED_AT } from '@/features/workspace/StationCards';
import { evidenceText } from '@/features/workspace/ScopeEvidence';
import { FOUNDATION_LABELS } from '@/features/workspace/foundationOptionLabel';
import { foundationFieldLabel } from '@/features/workspace/ScopeFoundationsSummary';
import { decisionDay } from '@/features/workspace/MethodikDecisionDialog';
import { formatDecisionDate, shortHash } from '@/features/workspace/ssp/SspProcessApproval';
import type { VerbundView, WorkspaceDocumentView } from '@/state/workspaceVerbundView';

export type TaskState = EvidenceLabel | 'missing' | 'conflict' | 'withdrawn';
export type TaskTarget = { readonly label: string } & (
  | { readonly kind: 'assign' | 'package' | 'index' | 'scope' | 'order' }
  /** `focusItem`: Eintrag oder Kategorie, deren Bearbeitung auf der Zielseite den Fokus erhält. */
  | { readonly kind: 'foundations'; readonly focusItem?: string }
  | { readonly kind: 'station'; readonly station: WorkspaceStation }
  | { readonly kind: 'document'; readonly localId: LocalId });

type TaskGroup = 'decisions' | 'foundations' | 'approvals' | 'protection' | 'processes' | 'requirements' | 'measures' | 'plans' | 'findings';
/** Gleichartige Aufgaben; `target` nur, wenn diese Ansicht alle Aufgaben der Gruppe mit ihrem Stand zeigt. */
const GROUPS: Readonly<Record<TaskGroup, { readonly name: string; readonly target?: { readonly kind: 'foundations' } | { readonly kind: 'station'; readonly station: WorkspaceStation } }>> = {
  decisions: { name: 'Leitungsentscheidungen', target: { kind: 'foundations' } },
  foundations: { name: 'Grundlagen', target: { kind: 'foundations' } },
  approvals: { name: 'Prozessfreigaben' },
  protection: { name: 'Aufgaben zum Schutzbedarf' },
  processes: { name: 'Aufgaben zu Geschäftsprozessen' },
  requirements: { name: 'Aufgaben zu Umsetzungsaussagen' },
  measures: { name: 'Aufgaben zu Maßnahmen', target: { kind: 'station', station: 'poam' } },
  plans: { name: 'Aufgaben zu Prüfplänen' },
  findings: { name: 'Aufgaben zu Findings' },
};

export interface MethodikTask {
  readonly id: string;
  readonly state: TaskState;
  readonly title: string;
  readonly subject: string;
  readonly source?: string;
  readonly responsibility?: string;
  /** Fehlender Nachweis oder Ursache des Zustands. */
  readonly missing: readonly string[];
  /** Letzte erklärte Entscheidung: Ereignis und Tag, Rolle und Partei, Begründung oder Anlass. */
  readonly decision?: readonly string[];
  /** Aktueller Umfang einer Leitungsentscheidung. */
  readonly covers?: string;
  /** Gekürzter Hash des freigegebenen Stands. */
  readonly bound?: string;
  readonly target?: TaskTarget;
  /** Fachliche Arbeit, für die die App keine Bearbeitung anbietet. */
  readonly gap?: string;
  /** Ohne Gruppe bleibt die Aufgabe auch hinter den Einzelzeilen einzeln benannt. */
  readonly group?: TaskGroup;
}

export interface MethodikStep {
  readonly title: string;
  readonly tasks: readonly MethodikTask[];
  /** Aktuelle Freigaben; sie zählen nicht als offen. */
  readonly settled: readonly MethodikTask[];
  /** Kein Dokument, aus dem Aufgaben ableitbar sind. */
  readonly empty?: { readonly text: string; readonly target: TaskTarget };
}

export interface MethodikTaskInput {
  readonly verbundId: VerbundId;
  /** `null` ohne Zuordnung, `unreadable` bei einer Zuordnung ohne lesbaren Bereich. */
  readonly scope: WorkspaceScope | 'unreadable' | null;
  readonly ssps: readonly ScopeProcessSsp[] | null;
  readonly evidence: (evidence: ScopeEvidence) => LocalEvidenceResolution | undefined;
  readonly day: string;
  /** Systemzeit, gegen die die Fristen der Kennzahlen gelten. */
  readonly metricsComputedAt: string;
  /** Entscheidungsstand je `decisionKey()`; ein fehlender Stand ist nicht lesbar. */
  readonly decisions: ReadonlyMap<string, TaskDecision | null>;
  /** Gesamtreihenfolge des Bereichs mit ihrer Freigabe; `null`, wenn sie nicht zum angezeigten Stand lesbar ist. */
  readonly order: TaskOrder | null;
  readonly packageState: RequirementPackageState | null;
  readonly documents: readonly WorkspaceDocumentView[];
  readonly edges: VerbundView['edges'];
  /** Prozesse je SSP; `null`, wenn die SSP nicht lesbar ist. */
  readonly processes: ReadonlyMap<string, readonly SspProcessState[] | null>;
}

const NOT_IN_APP = 'In der App nicht verfügbar';
const UNREADABLE = ['Entscheidungsstand nicht lesbar'];
const NO_LEAD = ['Als Institutionsleitung gekennzeichnete Rolle'];
const MANAGEMENT = 'Institutionsleitung';

export function decisionKey(subject: LocalSubject): string {
  return 'itemId' in subject ? `${subject.kind}:${uuidKey(subject.itemId)}` : subject.kind;
}

/** Entscheidungsgegenstände, die der Bereich als aktive Einträge führt. */
export function decisionSubjects(scope: WorkspaceScope): readonly LocalSubject[] {
  const { scopeId } = scope;
  const { active } = foundationIndex(scope.items);
  const inputs = active.filter(item => item.category === 'leadership-input');
  return [
    ...(boundaryItem(active) ? [{ kind: 'scope', scopeId } as const] : []),
    ...active.filter(item => item.category === 'policy').map(({ itemId }) => ({ kind: 'policy', scopeId, itemId } as const)),
    ...(inputs.some(item => item.details.purpose === 'resources') ? [{ kind: 'resources', scopeId } as const] : []),
    ...inputs.filter(item => item.details.purpose === 'other' && item.details.subjectTitle?.trim())
      .map(({ itemId }) => ({ kind: 'other', scopeId, itemId } as const)),
  ];
}

type Declared = Pick<ScopeItem, 'source' | 'responsibility'>;
/** Der Risikorahmen trägt Quelle und Zuständigkeit je Abschnitt. */
const declared = (items: readonly ScopeItem[]): readonly Declared[] => items.flatMap((item): readonly Declared[] =>
  [item, ...(hasRiskFramework(item) ? Object.values(item.details.riskFramework).filter(slot => slot !== null) : [])]);
const responsibilityText = (item: Declared | undefined) => [item?.responsibility?.role, item?.responsibility?.party].filter(Boolean).join(' · ') || undefined;
const sourceText = (item: Declared) => scopeBoundarySourceText(item.source) || undefined;
const unique = (values: readonly (string | undefined)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))].join('; ') || undefined;
const EVIDENCE_STATES = { external: 'extern referenziert', stale: 'überholt', unresolved: 'nicht auflösbar', pending: 'Stand nicht gelesen', local: 'lokal geprüft' } as const;

function findingsOf(input: MethodikTaskInput, scope: WorkspaceScope, items: readonly ScopeItem[]): readonly EvidenceFinding[] {
  return itemEvidenceFindings(items.flatMap(item => item.evidenceIds), scope.evidence, input.evidence);
}

/** Erfasste Quellen und zugeordnete Belege mit ihrem Stand. */
function sourcesText(items: readonly ScopeItem[], findings: readonly EvidenceFinding[]): string | undefined {
  return unique([...declared(items).map(sourceText), ...findings.map(finding => finding.kind === 'orphan' ? 'Beleg ohne Indexeintrag' : [
    evidenceText({ ...finding.evidence, title: `Beleg „${finding.evidence.title}“` }), EVIDENCE_STATES[finding.kind],
  ].join(' · '))]);
}
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function documentSource(document: WorkspaceDocumentView): string {
  return [ROOT_TYPE_LABELS[document.rootType], document.title, document.version && `Version ${document.version}`,
    document.lastModified && `Stand ${formatDecisionDate(document.lastModified)}`].filter(Boolean).join(' · ');
}
/** Maßnahmen mit Verantwortlichen und Fristen zeigt die Station; die POA&M-Dokumentansicht nennt nur Dokumentangaben. */
const openDocument = (document: WorkspaceDocumentView): TaskTarget => document.rootType === 'plan-of-action-and-milestones'
  ? { kind: 'station', station: 'poam', label: 'Umsetzungsplanung öffnen' }
  : { kind: 'document', localId: document.localId, label: `${ROOT_TYPE_LABELS[document.rootType]} öffnen` };

const DECISION_STATES = { none: 'missing', approved: 'complete', stale: 'stale', withdrawn: 'withdrawn', conflict: 'conflict' } as const;

/** Entscheidungsstand mit dem Hash, den eine zurückgenommene Freigabe gebunden hatte. */
export interface TaskDecision extends MethodikResult { readonly withdrawnHash?: string }
export function taskDecision({ result, decisions }: Pick<MethodikStand, 'result' | 'decisions'>): TaskDecision {
  const { latest } = result;
  if (latest?.decision !== 'withdrawn') return result;
  const approval = decisions.find(row => uuidKey(row.decisionId) === uuidKey(latest.withdraws));
  return { ...result, withdrawnHash: approval?.decision === 'approved' ? approval.boundHash : undefined };
}
const boundText = (hash: string | undefined) => hash && shortHash(hash);
const decisionBound = ({ withdrawnHash, latest }: TaskDecision) => boundText(withdrawnHash ?? (latest?.decision === 'approved' ? latest.boundHash : undefined));
export interface TaskOrder extends TaskDecision { readonly order: ProcessOrder }

function decisionFacts(result: MethodikResult): readonly string[] | undefined {
  const { latest } = result;
  if (!latest) return undefined;
  const [event, reason] = latest.decision === 'approved' ? ['Freigabe erklärt', 'Begründung'] : ['Rücknahme erklärt', 'Anlass'];
  return [
    `${event} am ${decisionDay(latest.decidedAt)}`,
    `${latest.role.title} · ${latest.party}`,
    ...(result.roleFinding ? [result.roleFinding] : []),
    `${reason}: ${latest.reason}`,
  ];
}

function subjectText(scope: WorkspaceScope, subject: LocalSubject): { title: string; items: readonly ScopeItem[] } {
  const active = foundationIndex(scope.items).active;
  if ('itemId' in subject) {
    const item = active.find(row => uuidKey(row.itemId) === uuidKey(subject.itemId));
    const name = item?.category === 'leadership-input' ? item.details.subjectTitle : undefined;
    return { title: subject.kind === 'policy' ? 'Leitungsfreigabe der Leitlinie' : `Leitungsentscheidung „${name}“`, items: item ? [item] : [] };
  }
  if (subject.kind === 'scope') return { title: 'Leitungsentscheidung zur Abgrenzung', items: active.filter(row => row.category === 'scope') };
  return { title: 'Leitungsentscheidung zu Ressourcen', items: relevantItems(scope, subject) };
}

/**
 * Heutiger Inhalt dessen, was der Entscheidungs-Hash bindet: Ändert sich davon etwas, gilt die Entscheidung als überholt.
 * Den Inhalt eines früheren Stands belegt der gespeicherte Hash nicht.
 */
function coversText(scope: WorkspaceScope, subject: LocalSubject): string {
  const items = relevantItems(scope, subject);
  const list = (one: string, many: string, names: readonly string[]) => names.length ? `${count(names.length, one, many)} (${[...new Set(names)].join(', ')})` : undefined;
  const parts = subject.kind === 'resources'
    ? [list('Vorlage', 'Vorlagen', items.map(item => `„${(item.category === 'leadership-input' && item.details.request?.trim()) || 'ohne Antragstext'}“`))]
    : [
      list('Grundlage', 'Grundlagen', items.map(item => item.category === 'scope' ? 'Abgrenzung' : FOUNDATION_LABELS[item.category])),
      subject.kind === 'scope' ? list('Beleg', 'Belege', scope.evidence.map(row => `„${row.title}“`)) : undefined,
    ];
  return [...parts, 'alle Verbünde des Bereichs'].filter(Boolean).join(' · ');
}

function decisionTask(input: MethodikTaskInput, scope: WorkspaceScope, subject: LocalSubject): MethodikTask {
  const result = input.decisions.get(decisionKey(subject));
  const { title, items } = subjectText(scope, subject);
  // Ohne gekennzeichnete Institutionsleitung ist die Entscheidung dokumentiert, die Leitungsfreigabe aber offen.
  const unled = result?.state === 'approved' && result.roleFinding !== undefined;
  let state: TaskState = 'unresolved';
  if (result) state = unled ? 'open' : DECISION_STATES[result.state];
  let missing = result?.causes ?? UNREADABLE;
  if (state === 'missing') missing = ['Leitungsentscheidung'];
  if (unled) missing = NO_LEAD;
  return {
    id: `decision:${decisionKey(subject)}`, state, title, subject: scope.name, source: sourcesText(items, findingsOf(input, scope, items)), responsibility: unique(declared(items).map(responsibilityText)), missing,
    decision: result ? decisionFacts(result) : undefined,
    covers: coversText(scope, subject),
    bound: result ? decisionBound(result) : undefined,
    target: subject.kind === 'scope' ? { kind: 'scope', label: 'Abgrenzung öffnen' } : { kind: 'foundations', label: 'Grundlage öffnen', focusItem: items[0]?.itemId },
    ...(subject.kind === 'scope' ? {} : { group: 'decisions' as const }),
  };
}

const ORDER_STATES = { open: 'open', documented: 'missing', approved: 'complete', stale: 'stale', withdrawn: 'withdrawn', conflict: 'conflict' } as const;
const ORDER_OBSTACLES = { conflict: 'Widerspruchsfreie Prozessreihenfolge', open: 'Vollständige Prozessreihenfolge' } as const;

function orderMissing(result: TaskOrder): readonly string[] {
  if (result.order.state === 'approved') return result.roleFinding ? NO_LEAD : [];
  // Eine fehlerhafte Entscheidungskette ist kein Widerspruch der Reihenfolge selbst.
  const chain = new Set(decisionCauses(result).map(cause => cause.text));
  const obstacle = orderObstacle({ causes: result.order.causes.filter(cause => !chain.has(cause.text)) });
  const undecided = !result.latest && !chain.size;
  return [...(obstacle ? [ORDER_OBSTACLES[obstacle]] : []), ...(undecided ? ['Leitungsfreigabe'] : result.causes)];
}

function orderTask({ order: result }: MethodikTaskInput, scope: WorkspaceScope): MethodikTask {
  const base = { subject: scope.name, responsibility: MANAGEMENT, target: { kind: 'order', label: 'Reihenfolge öffnen' } } as const;
  const decision = { ...base, id: 'decision:process-order', title: 'Leitungsfreigabe der Gesamtreihenfolge' };
  if (!result) return { ...decision, state: 'unresolved', missing: UNREADABLE };
  const { state, processes } = result.order;
  const missing = orderMissing(result);
  // Vor der ersten Entscheidung ist eine lückenhafte Reihenfolge Bearbeitung, noch keine Vorlage an die Leitung.
  if (state === 'open' && !result.latest) return { ...base, id: 'order', state, title: 'Prozessreihenfolge festlegen und freigeben', missing };
  return {
    ...decision, state: state === 'approved' && result.roleFinding ? 'open' : ORDER_STATES[state], missing,
    decision: decisionFacts(result), covers: count(processes.length, 'Prozess', 'Prozesse'), bound: decisionBound(result),
  };
}

function foundationTitle(label: string, state: TaskState): string {
  switch (state) {
    case 'missing': return `${label} erfassen`;
    case 'conflict': return `${label}: Widerspruch klären`;
    case 'unresolved': return `${label}: Beleg nicht auflösbar`;
    case 'stale': return `${label}: Beleg oder Stand überholt`;
    case 'external': return `${label}: Beleg extern referenziert`;
    default: return `${label} vervollständigen`;
  }
}

function foundationMissing(state: TaskState, fields: readonly string[]): readonly string[] {
  if (state === 'stale') return ['Nachweis zum aktuellen Stand', ...fields];
  if (state === 'unresolved') return ['Auflösbarer Beleg', ...fields];
  return fields;
}

function itemLabel(input: MethodikTaskInput, scope: WorkspaceScope, items: readonly ScopeItem[], findings: readonly EvidenceFinding[], missing: number): TaskState {
  return foundationIndex(scope.items).label(items, evidenceLabel(findings, missing), input.day);
}

function boundaryTask(input: MethodikTaskInput, scope: WorkspaceScope): MethodikTask {
  const item = boundaryItem(scope.items);
  const boundary = scopeBoundaryState(item);
  const fields = boundary.kind === 'open' ? boundary.missing : [];
  const items = item ? [item] : [];
  const findings = findingsOf(input, scope, items);
  const state = item ? itemLabel(input, scope, items, findings, fields.length) : 'missing';
  return {
    id: 'boundary', state, title: foundationTitle('Abgrenzung', state), subject: scope.name, source: sourcesText(items, findings), responsibility: responsibilityText(item),
    missing: item ? foundationMissing(state, fields) : ['Abgrenzung', 'Quelle', 'Zuständigkeit', 'Leitungsentscheidung'], target: { kind: 'scope', label: 'Abgrenzung öffnen' },
  };
}

function foundationTask(input: MethodikTaskInput, scope: WorkspaceScope, foundation: FoundationState): MethodikTask {
  const label = FOUNDATION_LABELS[foundation.category];
  const items: readonly ScopeContextItem[] = foundation.entries.map(entry => entry.item);
  const fields = [
    ...new Set(foundation.entries.flatMap(entry => entry.missing.map(path => foundationFieldLabel(path)))),
    ...foundation.missingSides.map(side => side === 'internal' ? 'Innere Faktoren' : 'Äußere Faktoren'),
  ];
  const findings = findingsOf(input, scope, items);
  const state = foundation.status === 'missing' ? 'missing' : itemLabel(input, scope, items, findings, fields.length);
  return {
    id: `foundation:${foundation.category}`, state, title: foundationTitle(label, state), subject: `Gemeinsame Grundlagen · ${scope.name}`,
    source: sourcesText(items, findings), responsibility: unique(declared(items).map(responsibilityText)),
    missing: foundation.status === 'missing' ? [`Eintrag ${label}`] : foundationMissing(state, fields),
    target: { kind: 'foundations', label: 'Grundlage öffnen' }, group: 'foundations',
  };
}

function scopeTasks(input: MethodikTaskInput): readonly MethodikTask[] {
  const { scope } = input;
  if (scope === null) {
    return [{ id: 'assign', state: 'open', title: 'Anwendungsbereich zuordnen', subject: 'Kein Anwendungsbereich', missing: ['Gemeinsame Grundlagen'], target: { kind: 'assign', label: 'Zuordnen…' } }];
  }
  if (scope === 'unreadable') {
    return [{ id: 'scope-unreadable', state: 'unresolved', title: 'Anwendungsbereich prüfen', subject: 'Zugeordneter Anwendungsbereich', missing: ['Anwendungsbereich nicht lesbar'], target: { kind: 'index', label: 'Arbeitsbereich öffnen' } }];
  }
  const order = orderTask(input, scope);
  if (scope.items.length === 0) {
    return [boundaryTask(input, scope), {
      id: 'foundations', state: 'missing', title: 'Gemeinsame Grundlagen erfassen', subject: scope.name,
      missing: ['Einträge mit Quelle und Zuständigkeit', 'Leitungsentscheidungen zu Leitlinie und Ressourcen'], target: { kind: 'foundations', label: 'Grundlagen öffnen' },
    }, order];
  }
  const subjects = decisionSubjects(scope);
  return [
    ...subjects.map(subject => decisionTask(input, scope, subject)),
    // Ohne Gruppe: Die Gemeinsamen Grundlagen zeigen die Ressourcenfreigabe erst mit einer Vorlage.
    ...(subjects.some(subject => subject.kind === 'resources') ? [] : [{
      id: 'decision:resources', state: 'missing', title: 'Leitungsentscheidung zu Ressourcen', subject: scope.name,
      missing: ['Entscheidungsvorlage', 'Leitungsentscheidung'], target: { kind: 'foundations', label: 'Grundlagen öffnen', focusItem: 'leadership-input' },
    } as const]),
    boundaryTask(input, scope),
    ...deriveScopeFoundations(scope.items, input.ssps).map(foundation => foundationTask(input, scope, foundation)),
    order,
  ];
}

const APPROVAL_STATES = { missing: 'missing', current: 'complete', stale: 'stale', withdrawn: 'withdrawn', invalid: 'conflict' } as const;
const APPROVAL_CAUSES = {
  missing: 'Leitungsfreigabe', current: '', stale: 'Freigabe zum aktuellen Prozessstand', withdrawn: 'Neue Freigabe nach Rücknahme', invalid: 'Gültige Entscheidungskette',
} as const;

/** Bearbeitungsstand und Freigabe eines Prozesses als getrennte Zeilen; Überholung und Rücknahme bleiben bei offenen Angaben sichtbar. */
function processRows(document: WorkspaceDocumentView, process: SspProcessState): readonly MethodikTask[] {
  const base = { subject: `Geschäftsprozess ${process.title}`, source: documentSource(document), responsibility: process.owner, target: openDocument(document) };
  const { approval, context, cia } = process;
  const conflict = cia === 'conflict' || context === 'invalid';
  const incomplete = context !== 'context-complete' || cia !== 'complete';
  const { last } = approval;
  return [
    ...(incomplete ? [{
      ...base, id: `process:${document.localId}:${process.uuid}`, state: conflict ? 'conflict' : 'open', title: `Schutzbedarf „${process.title}“ vervollständigen`, group: 'protection',
      missing: [...(context === 'context-complete' ? [] : ['Prozesskontext']), ...(cia === 'complete' ? [] : ['Vertraulichkeit, Integrität und Verfügbarkeit mit Begründung'])],
    } as const] : []),
    {
      ...base, id: `decision:process:${document.localId}:${process.uuid}`, state: APPROVAL_STATES[approval.state], title: `Leitungsfreigabe Schutzbedarf „${process.title}“`, group: 'approvals',
      missing: approval.state === 'current' ? [] : [APPROVAL_CAUSES[approval.state]],
      decision: last && [
        `${approval.state === 'withdrawn' ? 'Rücknahme' : 'Freigabe'} erklärt am ${formatDecisionDate(last.date)}`, `${MANAGEMENT} · ${last.parties.join(', ')}`,
        `${approval.state === 'withdrawn' ? 'Anlass' : 'Begründung'}: ${last.remarks}`,
      ],
      bound: boundText(approval.withdrawnHash ?? last?.hash),
    },
  ];
}

function processTasks({ documents, processes }: MethodikTaskInput): readonly MethodikTask[] {
  return documents.filter(document => document.rootType === 'system-security-plan').flatMap((document): readonly MethodikTask[] => {
    const rows = processes.get(document.localId);
    if (rows?.length) return rows.flatMap(process => processRows(document, process));
    const base = { id: `processes:${document.localId}`, subject: 'Geschäftsprozesse', source: documentSource(document), target: openDocument(document), group: 'processes' } as const;
    return [rows
      ? { ...base, state: 'missing', title: 'Geschäftsprozesse mit Schutzbedarf erfassen', missing: ['Geschäftsprozess', 'Schutzbedarf', 'Leitungsfreigabe'] }
      : { ...base, state: 'unresolved', title: 'Geschäftsprozesse prüfen', missing: ['SSP nicht lesbar'] }];
  });
}

function packageTasks({ packageState, documents }: MethodikTaskInput): readonly MethodikTask[] {
  const base = { id: 'package', subject: 'Anforderungspaket' };
  const pick = { kind: 'package', label: 'Paket festlegen…' } as const;
  if (!packageState) return [{ ...base, state: 'unresolved', title: 'Paketstand prüfen', missing: ['Paketstand nicht lesbar'], target: { kind: 'station', station: 'profile', label: 'Profile öffnen' } }];
  if (packageState.kind === 'missing') {
    const selectable = documents.some(({ rootType }) => rootType === 'profile' || rootType === 'catalog');
    return [{ ...base, state: 'missing', title: 'Anforderungspaket festlegen', missing: [selectable ? 'Festgelegtes Paket' : 'Profile im Informationsverbund'],
      target: selectable ? pick : { kind: 'station', station: 'profile', label: 'Anforderungspaket anlegen' } }];
  }
  const { stand, localId } = packageState.requirementPackage.baseline;
  const source = `${ROOT_TYPE_LABELS[stand.rootType]} · Version ${stand.version} · Stand ${formatDecisionDate(stand.lastModified)}`;
  if (packageState.kind !== 'set') {
    const stale = packageState.kind === 'stale';
    return [{ ...base, source, state: stale ? 'stale' : 'unresolved', title: 'Anforderungspaket neu festlegen', missing: [stale ? 'Festlegung zum aktuellen Dokumentstand' : 'Dokument des festgelegten Pakets'], target: pick }];
  }
  return [{
    ...base, source, state: 'open', title: `Paket „${packageState.title ?? ROOT_TYPE_LABELS[stand.rootType]}“ mit Prozessen, Assets und Verpflichtungen abgleichen`,
    missing: ['Vollständigkeitsnachweis'], target: { kind: 'document', localId, label: 'Anforderungspaket öffnen' }, gap: 'Abgleich in der App nicht dokumentierbar',
  }];
}

const METRIC_GROUPS = { 'Umsetzungsaussagen': 'requirements', 'Maßnahmen': 'measures', 'Findings': 'findings' } as const;
/** Aufgabe aus der Kennzahl eines Dokuments. */
function metricTask(document: WorkspaceDocumentView, id: string, state: TaskState, title: string, missing: string, subject: keyof typeof METRIC_GROUPS, roles?: MeasureRoles): MethodikTask {
  return { id: `${id}:${document.localId}`, state, title, subject, source: documentSource(document), responsibility: roles && rolesText(roles), missing: [missing], target: openDocument(document), group: METRIC_GROUPS[subject] };
}

/** Erfasste Rollen; fehlt die Angabe nur bei einem Teil der Maßnahmen, steht dessen Anzahl daneben. */
function rolesText({ names, unnamed }: MeasureRoles): string | undefined {
  if (names.length === 0) return undefined;
  return names.join(', ') + (unnamed > 0 ? `; bei ${count(unnamed, 'Maßnahme', 'Maßnahmen')} nicht erfasst` : '');
}

function realisationTasks(documents: readonly WorkspaceDocumentView[]): readonly MethodikTask[] {
  return [
    ...documents.flatMap((document): readonly MethodikTask[] => {
      const { rootType, metric } = document;
      if (rootType === 'system-security-plan') {
        if (metric?.kind !== 'ssp') return [metricTask(document, 'ssp', 'unresolved', 'Umsetzungsstand prüfen', 'Auflösbare Anforderungsbasis', 'Umsetzungsaussagen')];
        const gap = metric.baseline - metric.documented;
        return gap > 0 ? [metricTask(document, 'requirements', 'missing', `${count(gap, 'Anforderung', 'Anforderungen')} ohne Umsetzungsaussage`, 'Umsetzungsaussage je Anforderung', 'Umsetzungsaussagen')] : [];
      }
      if (rootType !== 'plan-of-action-and-milestones') return [];
      if (metric?.kind !== 'poam') return [metricTask(document, 'poam', 'unresolved', 'Umsetzungsplanung prüfen', 'Lesbare Maßnahmen', 'Maßnahmen')];
      return metric.open > 0 ? [metricTask(document, 'poam', 'open', `${count(metric.open, 'Maßnahme', 'Maßnahmen')} ohne erklärte Umsetzung`, 'Umsetzungserklärung', 'Maßnahmen', metric.openRoles)] : [];
    }),
    { id: 'gap:risk', state: 'open', title: 'Umsetzung und Risiko je Anforderung entscheiden', subject: 'Nicht umgesetzte Anforderungen', responsibility: MANAGEMENT, missing: ['Risikobewertung', 'Entscheidung oder Maßnahme'], gap: NOT_IN_APP },
  ];
}

function monitoringTasks({ documents, edges }: MethodikTaskInput): readonly MethodikTask[] {
  const results = documents.filter(document => document.rootType === 'assessment-results');
  // Nur die aufgelöste Bindung ordnet ein Ergebnis seinem Prüfplan zu, nicht die Anzahl der Ergebnisse.
  const assessed = new Set(results.flatMap(({ localId }) => edges.get(localId) ?? [])
    .filter(edge => edge.kind === 'ar-import-ap' && edge.state === 'resolved').map(edge => edge.targetLocalId));
  const plans = documents.filter(document => document.rootType === 'assessment-plan' && !assessed.has(document.localId));
  return [
    ...plans.map(plan => ({
      id: `plan:${plan.localId}`, state: 'missing', title: 'Prüfergebnisse zum Prüfplan aufnehmen', subject: 'Prüfplan', source: documentSource(plan), missing: ['Prüfergebnisse'],
      target: { kind: 'station', station: 'assessment', label: 'Prüfung öffnen' }, group: 'plans',
    } as const)),
    ...results.flatMap((document): readonly MethodikTask[] => {
      const { metric } = document;
      if (metric?.kind !== 'assessment-results') return [metricTask(document, 'results', 'unresolved', 'Prüfergebnisse prüfen', 'Lesbare Findings', 'Findings')];
      return metric.unknown > 0 ? [metricTask(document, 'results', 'open', `${count(metric.unknown, 'Finding', 'Findings')} ohne Prüfaussage klären`, 'Prüfaussage', 'Findings')] : [];
    }),
    { id: 'gap:audit', state: 'open', title: 'Internes Audit durchführen und bewerten', subject: 'Internes Audit', missing: ['Auditprogramm', 'Auditbericht'], gap: NOT_IN_APP },
    { id: 'gap:management', state: 'missing', title: 'Managementbewertung durchführen', subject: 'Managementbericht', responsibility: MANAGEMENT, missing: ['Managementbericht', 'Bewertung der Institutionsleitung'], gap: NOT_IN_APP },
  ];
}

function improvementTasks({ documents, scope, metricsComputedAt }: MethodikTaskInput): readonly MethodikTask[] {
  const assigned = scope !== null && scope !== 'unreadable';
  return [
    ...documents.flatMap(({ metric, ...document }): readonly MethodikTask[] => {
      if (metric?.kind === 'assessment-results' && metric.notSatisfied > 0) {
        return [metricTask(document, 'cause', 'open', `Ursache zu ${count(metric.notSatisfied, 'nicht erfülltem Finding', 'nicht erfüllten Findings')} untersuchen`, 'Ursache und Wirksamkeitskriterium', 'Findings')];
      }
      if (metric?.kind === 'poam' && metric.overdue > 0) {
        const task = metricTask(document, 'overdue', 'open', `${count(metric.overdue, 'Maßnahme', 'Maßnahmen')} mit überschrittener Frist nachsteuern`, 'Umsetzungserklärung oder neue Frist', 'Maßnahmen', metric.overdueRoles);
        return [{ ...task, source: `${task.source} · Fristlage berechnet am ${COMPUTED_AT.format(new Date(metricsComputedAt))}` }];
      }
      if (document.rootType === 'assessment-results' && metric?.kind !== 'assessment-results') return [metricTask(document, 'cause', 'unresolved', 'Nicht erfüllte Findings prüfen', 'Lesbare Findings', 'Findings')];
      if (document.rootType === 'plan-of-action-and-milestones' && metric?.kind !== 'poam') return [metricTask(document, 'overdue', 'unresolved', 'Fristlage der Maßnahmen prüfen', 'Lesbare Maßnahmen', 'Maßnahmen')];
      return [];
    }),
    {
      id: 'replan', state: 'open', title: 'Erkenntnisse in die erneute Planung übernehmen', subject: assigned ? `Gemeinsame Grundlagen · ${scope.name}` : 'Gemeinsame Grundlagen', missing: ['Geprüfte Grundlagen und Ziele'],
      target: assigned ? { kind: 'foundations', label: 'Grundlagen öffnen' } : { kind: 'index', label: 'Arbeitsbereich öffnen' },
    },
    { id: 'gap:evaluation', state: 'open', title: 'Wirksamkeit der Maßnahmen evaluieren', subject: 'Maßnahmen', missing: ['Evaluation'], gap: NOT_IN_APP },
  ];
}

/** Prozessbestand der SSPs; `null`, sobald ein SSP dieses Verbunds darin einen anderen Stand trägt als in der Ansicht oder ihr fehlt. */
export function displayedSsps(ssps: readonly ScopeProcessSsp[] | null, verbundId: VerbundId, documents: readonly WorkspaceDocumentView[]): readonly ScopeProcessSsp[] | null {
  const shown = new Map(documents.map(document => [document.localId, document.savedAt]));
  return ssps?.every(ssp => ssp.verbundId !== verbundId || shown.get(ssp.localId) === ssp.savedAt) ? ssps : null;
}

/** Ob die Reihenfolge jedes angezeigte SSP in seinem angezeigten Stand gelesen hat. */
export function displaysOrder({ documents: read }: ProcessOrder, documents: readonly WorkspaceDocumentView[]): boolean {
  const stamps = new Map(read.map(row => [row.localId, row.savedAt]));
  return documents.every(({ rootType, localId, savedAt }) => rootType !== 'system-security-plan' || stamps.get(localId) === savedAt);
}

/** Leitungsentscheidungen, fehlende Umsetzungsaussagen, Überholtes und Widersprüche, Übriges, fehlende App-Fähigkeiten. */
function rank(task: MethodikTask): number {
  if (task.id.startsWith('decision:')) return 0;
  if (task.id.startsWith('requirements:')) return 1;
  if (task.state === 'conflict' || task.state === 'unresolved' || task.state === 'stale') return 2;
  return task.target ? 3 : 4;
}

/** Zeile hinter den Einzelzeilen: eine Gruppe mit Anzahl oder eine Aufgabe ohne gleichartige. Ohne Ansicht, die die ganze Gruppe zeigt, fehlt `target`. */
export type TaskSummary = { readonly task: MethodikTask } | { readonly id: string; readonly text: string; readonly target?: TaskTarget };

/** Höchstens `limit` Einzelzeilen; weitere gleichartige Aufgaben stehen je Gruppe in einer Zeile. Ihre Anzahl umfasst auch die einzeln gezeigten. */
export function summarize(rows: readonly MethodikTask[], limit: number): { readonly shown: readonly MethodikTask[]; readonly more: readonly TaskSummary[] } {
  const status = ({ state }: MethodikTask) => state === 'complete' ? 'erfasst' : 'offen';
  const keyOf = (task: MethodikTask) => task.group ? `${status(task)}-${task.group}` : task.id;
  const groups = new Map<string, MethodikTask[]>();
  for (const task of rows) {
    const members = groups.get(keyOf(task));
    if (members) members.push(task);
    else groups.set(keyOf(task), [task]);
  }
  const more = [...new Map(rows.slice(limit).map(task => [keyOf(task), task]))].map(([key, task]): TaskSummary => {
    const members = groups.get(key) ?? [];
    if (!task.group || members.length < 2) return { task };
    const { name, target } = GROUPS[task.group];
    const [first] = members;
    const document = first.target?.kind === 'document' ? first.target : undefined;
    const shared = document && members.every(member => member.target?.kind === 'document' && member.target.localId === document.localId);
    // Die Maßnahmenliste der Station enthält keine Maßnahmen eines nicht lesbaren POA&M.
    const listed = task.group === 'measures' && members.some(member => member.state === 'unresolved') ? undefined : target;
    const all = shared ? document : listed;
    return { id: `gruppe-${key}`, text: `Insgesamt ${members.length} ${status(task)}e ${name}`,
      target: all && { ...all, label: `Alle ${members.length} ${status(task)}en ${name} anzeigen` } };
  });
  return { shown: rows.slice(0, limit), more };
}

function step(title: string, rows: readonly MethodikTask[], empty?: MethodikStep['empty']): MethodikStep {
  const tasks = rows.filter(task => task.state !== 'complete').sort((a, b) => rank(a) - rank(b));
  const settled = rows.filter(task => task.state === 'complete' && task.id.startsWith('decision:'));
  return { title, tasks, settled, ...(empty ? { empty } : {}) };
}

export function deriveMethodikSteps(input: MethodikTaskInput): readonly MethodikStep[] {
  const { documents } = input;
  const has = (...roots: WorkspaceDocumentView['rootType'][]) => documents.some(document => roots.includes(document.rootType));
  return [
    step('Erhebung und Planung', [...scopeTasks(input), ...processTasks(input)]),
    step('Anforderungsanalyse', packageTasks(input)),
    step('Realisierung', realisationTasks(documents), has('system-security-plan', 'plan-of-action-and-milestones') ? undefined
      : { text: '0 SSP-Dokumente', target: { kind: 'station', station: 'ssp', label: 'SSP-Station öffnen' } }),
    step('Überwachung', monitoringTasks(input), has('assessment-plan', 'assessment-results') ? undefined
      : { text: '0 Prüfergebnisse', target: { kind: 'station', station: 'assessment', label: 'Prüfergebnisse importieren' } }),
    step('Kontinuierliche Verbesserung', improvementTasks(input), has('assessment-results', 'plan-of-action-and-milestones') ? undefined
      : { text: '0 Findings · 0 Maßnahmen', target: { kind: 'station', station: 'poam', label: 'Umsetzungsplanung öffnen' } }),
  ];
}
