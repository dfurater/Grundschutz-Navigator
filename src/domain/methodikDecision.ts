import { compareStringsByCodeUnit } from '@/domain/codeUnitOrder.mjs';
import { parseTimestamp } from '@/domain/evidenceReadModel';
import { isJsonObject } from '@/domain/jsonGuards';
import { foundationIndex } from '@/domain/scopeFoundations';
import { computeSHA256 } from '@/domain/integrity';
import { isIssuedAt } from '@/domain/scopeBoundary';
import type { ScopeEvidence } from '@/domain/scopeEvidence';
import { hasRiskFramework, isInstitutionManagement, isNormalizedText, isUuid, uuidKey, type ScopeItem } from '@/domain/scopeItems';
import type { ProcessOrder } from '@/domain/sspProcessOrder';
import { serializeWorkspaceJsonSorted } from '@/domain/workspaceJson';
import type { ScopeId, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';

export type LocalSubject =
  | { readonly kind: 'scope' | 'resources'; readonly scopeId: ScopeId }
  | { readonly kind: 'policy' | 'other'; readonly scopeId: ScopeId; readonly itemId: string };
type OrderSubject = { readonly kind: 'process-order'; readonly scopeId: ScopeId };
export type MethodikSubject = LocalSubject | OrderSubject;

export interface OrderProjection {
  readonly subject: OrderSubject;
  readonly processes: readonly {
    readonly processUuid: string;
    readonly priority: number | null;
    readonly descriptions: readonly {
      readonly sspUuid: string;
      readonly approvalUuid: string | null;
      readonly contentHash: string | null;
    }[];
  }[];
}

type Event = { readonly decision: 'approved'; readonly boundHash: string }
  | { readonly decision: 'withdrawn'; readonly withdraws: string };
interface Declaration {
  readonly party: string;
  readonly reason: string;
  readonly decidedAt: string;
  readonly validUntil?: string;
}
export type MethodikDecisionInput = Declaration & Event & { readonly subject: MethodikSubject; readonly roleItemId: string };
/** Gespeicherter Stand eines SSP, das in die Reihenfolge eingeht. */
export interface OrderDocument { readonly localId: string; readonly savedAt: string }
export interface DecisionExpectation {
  readonly savedAt: string;
  readonly lastSequence: number;
  /** Auch bei Rücknahme den angezeigten Stand vergleichen. */
  readonly hash: string;
  /** Nur zur Gesamtreihenfolge: die angezeigten SSP-Stände des Anwendungsbereichs. */
  readonly documents?: readonly OrderDocument[];
}
export type MethodikDecision = Declaration & Event & {
  readonly decisionId: string;
  readonly scopeId: ScopeId;
  readonly sequence: number;
  readonly recordedAt: string;
  readonly role: { readonly itemId: string; readonly title: string };
} & ({ readonly subject: LocalSubject } | { readonly subject: OrderSubject; readonly projection: OrderProjection });

function closed(value: unknown, keys: string[], optional: string[] = []): value is Record<string, unknown> {
  return isJsonObject(value)
    && keys.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => keys.includes(key) || optional.includes(key));
}

function validLocalSubject(value: unknown): value is LocalSubject {
  if (closed(value, ['kind', 'scopeId', 'itemId'])) return (value.kind === 'policy' || value.kind === 'other') && isUuid(value.itemId) && isUuid(value.scopeId);
  return closed(value, ['kind', 'scopeId']) && (value.kind === 'scope' || value.kind === 'resources') && isUuid(value.scopeId);
}

function orderSubject(value: unknown): value is OrderSubject {
  return closed(value, ['kind', 'scopeId']) && value.kind === 'process-order' && isUuid(value.scopeId);
}

export function validMethodikSubject(value: unknown): value is MethodikSubject {
  return orderSubject(value) || validLocalSubject(value);
}

/** §5a: Streng aufsteigende kanonische UUIDs schließen auch Dubletten anderer Schreibweise aus. */
function orderedRows(rows: readonly unknown[], key: 'processUuid' | 'sspUuid', valid: (row: unknown) => boolean) {
  let previous = '';
  for (const row of rows) {
    if (!isJsonObject(row) || !isUuid(row[key]) || !valid(row)) return false;
    const id = uuidKey(row[key]);
    if (compareStringsByCodeUnit(previous, id) >= 0) return false;
    previous = id;
  }
  return true;
}

function validDescription(value: unknown, approved: boolean): boolean {
  if (!closed(value, ['sspUuid', 'approvalUuid', 'contentHash'])) return false;
  if (value.approvalUuid === null) return !approved && value.contentHash === null;
  return isUuid(value.approvalUuid) && typeof value.contentHash === 'string' && /^process-cia\/3:sha-256:[a-f0-9]{64}$/.test(value.contentHash);
}

function validProcess(row: unknown, approved: boolean) {
  return closed(row, ['processUuid', 'priority', 'descriptions'])
    && (row.priority === null ? !approved : (Number.isSafeInteger(row.priority) && Number(row.priority) > 0))
    && Array.isArray(row.descriptions) && row.descriptions.length > 0
    && orderedRows(row.descriptions, 'sspUuid', entry => validDescription(entry, approved));
}

function validOrder(value: unknown, scopeId: string, approved: boolean): boolean {
  return closed(value, ['subject', 'processes']) && orderSubject(value.subject) && value.subject.scopeId === scopeId
    && Array.isArray(value.processes) && (!approved || value.processes.length > 0)
    && orderedRows(value.processes, 'processUuid', row => validProcess(row, approved));
}

function validEvent(row: Record<string, unknown>): boolean {
  if (row.decision === 'approved') return !Object.hasOwn(row, 'withdraws') && typeof row.boundHash === 'string'
    && /^methodik-subject\/1:sha-256:[a-f0-9]{64}$/.test(row.boundHash);
  return row.decision === 'withdrawn' && !Object.hasOwn(row, 'boundHash') && isUuid(row.withdraws);
}

export function validMethodikDecision(row: unknown): row is MethodikDecision {
  if (!closed(row, ['decisionId', 'scopeId', 'sequence', 'subject', 'decision', 'role', 'party', 'reason', 'decidedAt', 'recordedAt'],
    ['validUntil', 'projection', 'boundHash', 'withdraws'])) return false;
  const subject = row.subject;
  if (orderSubject(subject)) {
    if (!validOrder(row.projection, subject.scopeId, row.decision === 'approved')) return false;
  } else if (!validLocalSubject(subject) || Object.hasOwn(row, 'projection')) return false;
  return row.scopeId === subject.scopeId && isUuid(row.decisionId) && Number.isSafeInteger(row.sequence) && Number(row.sequence) > 0
    && closed(row.role, ['itemId', 'title']) && isUuid(row.role.itemId) && isNormalizedText(row.role.title, false)
    && typeof row.party === 'string' && !!row.party.trim() && typeof row.reason === 'string' && !!row.reason.trim()
    && Number.isFinite(parseTimestamp(row.decidedAt)) && Number.isFinite(parseTimestamp(row.recordedAt)) && (!Object.hasOwn(row, 'validUntil') || isIssuedAt(row.validUntil)) && validEvent(row);
}

export function sameSubject(a: MethodikSubject, b: MethodikSubject): boolean {
  return a.scopeId === b.scopeId && a.kind === b.kind && (!('itemId' in a) || ('itemId' in b && uuidKey(a.itemId) === uuidKey(b.itemId)));
}

export function activeRole(scope: WorkspaceScope, itemId: string) {
  const role = foundationIndex(scope.items).active.find(item => item.category === 'roles' && uuidKey(item.itemId) === uuidKey(itemId));
  return role?.category === 'roles' ? role : undefined;
}

/** Einträge, die eine Entscheidung zum Gegenstand bindet; Hash und Anzeige lesen dieselbe Auswahl. */
export function relevantItems(scope: WorkspaceScope, subject: LocalSubject) {
  if (subject.kind === 'scope') return scope.items.filter(item => item.category !== 'roles');
  return foundationIndex(scope.items).active.filter(item => {
    if ('itemId' in subject && uuidKey(subject.itemId) !== uuidKey(item.itemId)) return false;
    if (subject.kind === 'policy') return item.category === 'policy';
    return item.category === 'leadership-input' && item.details.purpose === subject.kind
      && (subject.kind !== 'other' || !!item.details.subjectTitle?.trim());
  });
}

function projectDetails(item: ScopeItem) {
  if (!hasRiskFramework(item)) return item.details;
  const riskFramework = Object.fromEntries(Object.entries(item.details.riskFramework).map(([name, slot]) =>
    [name, slot && { ...slot, evidenceIds: [...slot.evidenceIds].sort(compareStringsByCodeUnit) }]));
  return { ...item.details, riskFramework };
}

function projectItem(item: ScopeItem) {
  return {
    itemId: item.itemId, category: item.category, content: item.content ?? null, details: projectDetails(item),
    source: item.source ?? null, responsibility: item.responsibility ?? null,
    evidenceIds: [...(item.evidenceIds ?? [])].sort(compareStringsByCodeUnit),
    conflictsWith: [...(item.conflictsWith ?? [])].sort(compareStringsByCodeUnit),
    supersedes: [...(item.supersedes ?? [])].sort(compareStringsByCodeUnit),
    reviewDueAt: 'reviewDueAt' in item ? item.reviewDueAt ?? null : null,
  };
}

export type EvidenceResolution = 'present' | 'missing' | 'ambiguous';
/** §5/F16: Vom lokalen Snapshot gehört ausschließlich die Root-UUID zur Zielidentität, auch bei Root-Typwechsel. */
function projectEvidence(row: ScopeEvidence, resolution: EvidenceResolution) {
  const { target } = row;
  return {
    evidenceId: row.evidenceId, title: row.title, sourceVersion: row.sourceVersion ?? null,
    issuedAt: row.issuedAt ?? null, unavailableReason: row.unavailableReason ?? null,
    target: target.kind === 'external' ? { kind: target.kind, locator: target.locator } : {
      kind: target.kind, localId: target.localId, rootUuid: target.stand.uuid, resourceUuid: target.resourceUuid ?? null, resolution,
    },
  };
}

/** Scope-Vertrag §5. Lokale Zielauflösung je Beleg-ID, ohne Byte-Stand und technische Zeiten. */
export function methodikProjection(scope: WorkspaceScope, subject: LocalSubject, members: readonly string[], resolutions: ReadonlyMap<string, EvidenceResolution> = new Map()) {
  if (scope.scopeId !== subject.scopeId) return null;
  const rows = relevantItems(scope, subject);
  if (subject.kind !== 'scope' && !rows.length) return null;
  const items = rows.map(projectItem).sort((a, b) => compareStringsByCodeUnit(a.itemId, b.itemId));
  const ids = new Set(items.flatMap(item => item.evidenceIds.map(uuidKey)));
  const evidenceTargets = scope.evidence.filter(row => subject.kind === 'scope' || ids.has(uuidKey(row.evidenceId)))
    .map(row => projectEvidence(row, resolutions.get(row.evidenceId) ?? 'missing'))
    .sort((a, b) => compareStringsByCodeUnit(a.evidenceId, b.evidenceId));
  return {
    subject: 'itemId' in subject ? { ...subject, itemId: rows[0].itemId } : subject,
    scope: { scopeId: scope.scopeId, ...(subject.kind === 'scope' && { name: scope.name }), items },
    members: [...members].sort(compareStringsByCodeUnit), evidenceTargets,
  };
}

export async function methodikHash(projection: NonNullable<ReturnType<typeof methodikProjection>> | OrderProjection): Promise<string> {
  const bytes = new TextEncoder().encode(serializeWorkspaceJsonSorted(projection));
  return 'methodik-subject/1:sha-256:' + await computeSHA256(bytes.buffer);
}

export function decisionConflicts(subject: MethodikSubject, ordered: readonly MethodikDecision[]): string[] {
  const causes = new Set<string>();
  const seen = new Set<string>();
  for (const [index, row] of ordered.entries()) {
    if (!validMethodikDecision(row)) { causes.add('Ungültige Entscheidungszeile'); continue; }
    if (!sameSubject(subject, row.subject)) causes.add('Falscher Gegenstand');
    const id = uuidKey(row.decisionId);
    if (seen.has(id)) causes.add('Doppelte Entscheidungs-ID');
    seen.add(id);
    const previous = ordered[index - 1];
    if (row.sequence === previous?.sequence) causes.add('Doppelte Sequenz');
    else if (row.sequence !== (previous?.sequence ?? 0) + 1) causes.add('Sequenzlücke');
    if (row.decision === 'withdrawn' && (previous?.decision !== 'approved' || !isUuid(previous.decisionId)
      || uuidKey(previous.decisionId) !== uuidKey(row.withdraws))) causes.add('Rücknahme ohne aktuelle Freigabe');
  }
  return [...causes];
}

export type DecisionStand = {
  hash: string;
  projection?: OrderProjection;
  /** Belege, deren lokales Ziel der Hash als fehlend oder mehrdeutig bindet, nach Beleg-ID. */
  unresolvedEvidence?: ReadonlyMap<string, Exclude<EvidenceResolution, 'present'>>;
};
export interface MethodikResult {
  /** Stand der erklärten Entscheidung nach GSPP-753, unabhängig von den Rollenbefunden. */
  state: 'none' | 'approved' | 'stale' | 'withdrawn' | 'conflict';
  causes: string[];
  latest?: MethodikDecision;
  /** Heutige Auflösung. Die Zeile speichert nur Rollen-ID und damaligen Titel, keine historische Kennzeichnung. */
  roleFinding?: string;
  current: DecisionStand | null;
}
/** Bewertung eines Gegenstands mit dem Bereich, aus dem sie stammt; alles aus einer Lesetransaktion. */
export interface MethodikStand {
  readonly scope: WorkspaceScope;
  readonly members: readonly WorkspaceVerbund[];
  /** Alle Entscheidungen des Bereichs, auch zu anderen Gegenständen. */
  readonly decisions: readonly MethodikDecision[];
  readonly result: MethodikResult;
  /** Nur zum Gegenstand `process-order`: die Reihenfolge, aus der `result` stammt. */
  readonly order?: ProcessOrder;
}

function roleFinding(scope: WorkspaceScope, row?: MethodikDecision) {
  if (!row || !validMethodikDecision(row)) return undefined;
  const role = activeRole(scope, row.role.itemId);
  if (!role?.details.role) return 'Rolle nicht mehr in den Grundlagen';
  return isInstitutionManagement(role) ? undefined : 'Rolle nicht als Institutionsleitung gekennzeichnet';
}

function standChanged(row: Extract<MethodikDecision, { decision: 'approved' }>, current: DecisionStand) {
  if (row.boundHash !== current.hash) return true;
  // Die externe Reihenfolge muss auch inhaltlich passen, etwa nach einem Teil-Restore mit weniger Beschreibungen.
  if (!('projection' in row) || !validMethodikDecision(row) || !validOrder(current.projection, row.scopeId, false)) return false;
  return serializeWorkspaceJsonSorted(row.projection) !== serializeWorkspaceJsonSorted(current.projection);
}

function eventCauses(latest: MethodikDecision | undefined, current: DecisionStand | null, day: string): string[] {
  const causes: string[] = [];
  if (latest?.decision === 'approved') {
    if (current && standChanged(latest, current)) causes.push('Freigabe überholt');
    if (latest.validUntil && latest.validUntil < day) causes.push('Geltung abgelaufen');
  }
  if (latest?.decision === 'withdrawn') causes.push('Freigabe zurückgenommen');
  return causes;
}

/**
 * GSPP-753 AK 4–6: Zustand der letzten dokumentierten Erklärung je Gegenstand.
 * Standidentität ist Inhaltsgleichheit nach §5/F16. Eine spätere Rücknahme hat auch beim gleichen Inhalt Vorrang.
 * Der Prüftag prüft ausschließlich validUntil. Die Sequenz ordnet die Erklärungen, decidedAt dokumentiert die Angabe.
 * Der heutige Rollenbefund bleibt separat. Aus state allein folgt keine aktuelle Leitungszuständigkeit.
 */
export function evaluateMethodikDecision(scope: WorkspaceScope, subject: MethodikSubject, rows: readonly MethodikDecision[],
  current: DecisionStand | null, day: string): MethodikResult {
  const ordered = [...rows].sort((a, b) => a.sequence - b.sequence);
  const latest = ordered.at(-1);
  const causes = decisionConflicts(subject, ordered);
  if (!isIssuedAt(day)) causes.push('Ungültiger Prüftag');
  if (!current || scope.scopeId !== subject.scopeId || (subject.kind === 'process-order'
    && !validOrder(current.projection, subject.scopeId, false))) causes.push('Gegenstand nicht auflösbar');
  const conflict = causes.length > 0;
  causes.push(...eventCauses(latest, current, day));
  const result = { causes, latest, current, roleFinding: roleFinding(scope, latest) };
  if (conflict) return { ...result, state: 'conflict' };
  if (!latest) return { ...result, state: 'none', causes: ['Keine Entscheidung'] };
  if (latest.decision === 'withdrawn') return { ...result, state: 'withdrawn' };
  if (causes.length) return { ...result, state: 'stale' };
  return { ...result, state: 'approved' };
}
