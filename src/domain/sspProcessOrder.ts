import { compareStringsByCodeUnit } from '@/domain/codeUnitOrder.mjs';
import { evaluateMethodikDecision, methodikHash, sameSubject, validMethodikDecision, type DecisionStand, type MethodikDecision, type OrderDocument, type MethodikResult, type OrderProjection } from '@/domain/methodikDecision';
import { BUSINESS_PROCESS_COMPONENT_TYPE, isCanonicalPositiveInteger } from '@/domain/projectProps';
import { isJsonObject, readArray } from '@/domain/jsonGuards';
import { isUuid, uuidKey } from '@/domain/scopeItems';
import { readSspValue } from '@/domain/sspAuthoring';
import { deriveProcessApproval, uuidCounts, type ProcessApproval } from '@/domain/sspProcessApproval';
import { describeProcesses, identifyProcesses, type ProcessDescription, type ProcessIdentity, type ScopeSsp } from '@/domain/sspProcessIdentity';
import { PROCESS_GOAL_KEYS } from '@/domain/sspProcessEditing';
import type { WorkspaceScope } from '@/domain/workspaceModel';

/** Gespeichertes SSP eines Verbunds im Anwendungsbereich; Zeilen der Tabelle `drafts` zählen nicht (Scope-Vertrag §5a). */
export interface OrderSource extends ScopeSsp {
  readonly savedAt: string;
  /** Der gespeicherte Stand stammt aus einer Sicherung und wurde seitdem nicht neu geschrieben. */
  readonly restored: boolean;
}
/** Auszug eines SSP für die Reihenfolge; ohne `source`, damit nie alle Dokumentgraphen zugleich im Speicher liegen. */
export interface OrderSsp extends Omit<OrderSource, 'source'> {
  readonly rootUuid?: string;
  readonly place: string;
  /** Mindestens ein Geschäftsprozess trägt keine gültige Component-UUID und ist keinem Prozess zuordenbar. */
  readonly unidentified: boolean;
  readonly descriptions: readonly OrderDescription[];
}

export type ProcessOrderState = 'open' | 'documented' | 'approved' | 'stale' | 'withdrawn' | 'conflict';
/** Vorrang nach Scope-Vertrag §5a; ein vorrangiger Zustand verdeckt keine weitere Ursache. */
const PRECEDENCE = ['conflict', 'withdrawn', 'stale', 'open'] as const;
/** Änderung einer Beschreibung seit der Freigabe, der Zeile ihres Prozesses zuordenbar. */
export interface OrderChange { readonly processUuid: string; readonly place: string; readonly labels: readonly string[] }
export interface OrderCause { readonly kind: typeof PRECEDENCE[number]; readonly text: string; readonly change?: OrderChange }
/** Hinweise ohne Zustandswirkung: Eine geänderte Datei oder ein fehlendes Dokument verlangt für sich keine neue Leitungsentscheidung. */
export interface OrderNotice { readonly kind: 'file-changed' | 'document-missing'; readonly text: string }

export interface OrderDescription extends ProcessDescription {
  /** Verbundname für Ursachen; siehe `placeSsps()`. */
  readonly place: string;
  readonly sspUuid?: string;
  readonly approval: ProcessApproval['state'];
  readonly approvalUuid: string | null;
  /** Kalendertag der aktuellen Freigabe der Beschreibung, wie er im SSP steht. */
  readonly approvedOn?: string;
  readonly contentHash: string | null;
}
export interface OrderProcess {
  readonly uuid: string;
  readonly name: string;
  /** Effektive Priorität: alle Beschreibungen tragen denselben Wert. */
  readonly priority: number | null;
  /** Verschiedene erfasste Werte; mehr als einer ist ein Konflikt. */
  readonly priorities: readonly string[];
  readonly identity: ProcessIdentity;
  readonly descriptions: readonly OrderDescription[];
}
export interface ProcessOrder {
  readonly state: ProcessOrderState;
  readonly causes: readonly OrderCause[];
  readonly notices: readonly OrderNotice[];
  readonly processes: readonly OrderProcess[];
  readonly current: DecisionStand | null;
  readonly decision: MethodikResult;
  /** Gelesene SSP-Stände; eine Entscheidung vergleicht sie beim Schreiben (`DecisionExpectation`). */
  readonly documents: readonly OrderDocument[];
}

const APPROVAL_TEXT: Readonly<Record<ProcessApproval['state'], string>> = {
  current: 'aktuell', missing: 'fehlt', stale: 'überholt', withdrawn: 'zurückgenommen', invalid: 'ungültig',
};
const IDENTITY_TEXT = { 'duplicate-uuid': 'UUID in einem SSP mehrfach vergeben', 'process-id': 'Prozess-ID weicht ab', objectives: 'Schutzziele weichen ab' } as const;

function nameOf(description: Pick<ProcessDescription, 'processId' | 'title'>): string {
  return [description.processId, description.title].filter(Boolean).join(' ') || 'Geschäftsprozess ohne Namen';
}
/** Nur ein kanonischer Wert ist eine Priorität; alles andere gilt als offen. */
function priorityValue(description: ProcessDescription): string {
  return isCanonicalPositiveInteger(description.priority) ? description.priority : '';
}
/** Effektive Priorität eines Prozesses: Alle Beschreibungen tragen denselben kanonischen Wert. */
function effectivePriority(descriptions: readonly ProcessDescription[]): number | null {
  const [first = '', ...rest] = descriptions.map(priorityValue);
  return first && rest.every(value => value === first) ? Number(first) : null;
}
/** Kleinster Name statt des ersten: Benennung und Sortierung hängen nicht von der Reihenfolge der SSPs ab. */
function processName(descriptions: readonly ProcessDescription[]): string {
  return descriptions.map(nameOf).sort(compareStringsByCodeUnit)[0];
}
function groupBy<T>(rows: readonly T[], key: (row: T) => string | number | null | undefined): T[][] {
  const groups = new Map<string | number, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (id === null || id === undefined) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return [...groups.values()];
}

export async function readOrderSsp(ssp: OrderSource): Promise<OrderSsp> {
  const { source, ...row } = ssp;
  const uuid = readSspValue(source, ['uuid']);
  const rootUuid = isUuid(uuid) ? uuidKey(uuid) : undefined;
  const counts = uuidCounts(source);
  const actions = readArray(readSspValue(source, ['metadata', 'actions'])).filter(isJsonObject);
  const descriptions = await Promise.all(describeProcesses(ssp).map(async (description): Promise<OrderDescription> => {
    const approval = await deriveProcessApproval(source, description.uuid, counts);
    const current = approval.state === 'current';
    return { ...description, place: ssp.verbundName, sspUuid: rootUuid, approval: approval.state,
      approvalUuid: current ? uuidKey(approval.actionUuid!) : null, contentHash: current ? approval.hash! : null,
      ...(current && { approvedOn: String(actions.find(action => action.uuid === approval.actionUuid)?.date).slice(0, 10) }) };
  }));
  const unidentified = readArray(readSspValue(source, ['system-implementation', 'components']))
    .some(item => isJsonObject(item) && item.type === BUSINESS_PROCESS_COMPONENT_TYPE && !isUuid(item.uuid));
  return { ...row, rootUuid, place: ssp.verbundName, unidentified, descriptions };
}

/**
 * Tragen mehrere SSPs denselben Verbundnamen, unterscheidet sie der Zusatz ihrer Root-UUID; ist diese doppelt oder ungültig, der ihrer lokalen ID.
 * Der Zusatz dient nur der Anzeige und steht nicht in der Projektion.
 */
function placeSsps(ssps: readonly OrderSsp[]): OrderSsp[] {
  const shared = (pick: (ssp: OrderSsp) => string | undefined, ssp: OrderSsp) => ssps.filter(other => pick(other) === pick(ssp)).length > 1;
  return ssps.map(ssp => {
    if (!shared(row => row.verbundName, ssp)) return ssp;
    const id = ssp.rootUuid && !shared(row => row.rootUuid, ssp) ? `SSP ${ssp.rootUuid}` : `lokale SSP-ID ${ssp.localId}`;
    const place = `${ssp.verbundName} (${id})`;
    return { ...ssp, place, descriptions: ssp.descriptions.map(row => ({ ...row, place })) };
  });
}

function readProcesses(ssps: readonly OrderSsp[]): OrderProcess[] {
  const all = ssps.flatMap(ssp => ssp.descriptions);
  const identities = identifyProcesses(all);
  const groups = groupBy(all, row => row.uuid);
  const names = groups.map(processName);
  const processes = groups.map((descriptions, index): OrderProcess => {
    const [{ uuid }] = descriptions;
    const name = names[index];
    const priorities = [...new Set(descriptions.map(priorityValue).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
    return { uuid, name: names.indexOf(name) !== names.lastIndexOf(name) ? `${name} (${uuid})` : name,
      identity: identities.get(uuid)!, descriptions, priorities, priority: effectivePriority(descriptions) };
  });
  return processes.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || compareStringsByCodeUnit(a.name, b.name) || compareStringsByCodeUnit(a.uuid, b.uuid));
}

/** Ohne `verbundId` und `localId`: Der Umzug einer unveränderten Beschreibung ändert den Hash nicht (Scope-Vertrag §5a). */
function orderProjection(scope: WorkspaceScope, processes: readonly OrderProcess[]): OrderProjection {
  return {
    subject: { kind: 'process-order', scopeId: scope.scopeId },
    processes: processes.map(({ uuid, priority, descriptions }) => ({
      processUuid: uuid, priority,
      // Mehrere Components derselben UUID in einem SSP sind eine Beschreibung; der Identitätskonflikt steht als Ursache daneben.
      descriptions: groupBy(descriptions, row => row.sspUuid).map(([{ sspUuid, approvalUuid, contentHash }]) => ({ sspUuid: sspUuid!, approvalUuid, contentHash }))
        .sort((a, b) => compareStringsByCodeUnit(a.sspUuid, b.sspUuid)),
    })).sort((a, b) => compareStringsByCodeUnit(a.processUuid, b.processUuid)),
  };
}

const placed = (process: OrderProcess, row: OrderDescription) => `${process.name} in ${row.place}`;

function processConflicts(processes: readonly OrderProcess[]): string[] {
  const deviating = processes.filter(row => row.priorities.length > 1).map(row => {
    const values = row.descriptions.map(entry => `${priorityValue(entry) || 'keine'} in ${entry.place}`).join(', ');
    return `${row.name} trägt abweichende Prioritäten: ${values}.`;
  });
  const ambiguous = processes.flatMap(process => process.descriptions.filter(row => row.ambiguousPriority)
    .map(row => `${placed(process, row)} trägt mehrere Prioritäten: ${row.priority}.`));
  const shared = groupBy(processes, row => row.priority).filter(group => group.length > 1)
    .map(group => `Gleiche Priorität ${group[0].priority}: ${group.map(row => row.name).join(' und ')}.`);
  const identities = processes.flatMap(({ name, identity, descriptions }) => identity.conflict
    ? [`Identitätskonflikt bei ${name}: ${IDENTITY_TEXT[identity.conflict]} (${[...new Set<string>(descriptions.map(row => row.place))].join(', ')}).`] : []);
  return [...deviating, ...ambiguous, ...shared, ...identities];
}

function openCauses(processes: readonly OrderProcess[]): string[] {
  if (!processes.length) return ['Kein Geschäftsprozess erfasst.'];
  return [
    ...(processes.some(row => row.priority === 1) ? [] : ['Kein Startprozess: Kein Prozess trägt die Priorität 1.']),
    ...processes.flatMap(process => process.descriptions.filter(row => !priorityValue(row) && !row.ambiguousPriority)
      .map(row => row.priority ? `${placed(process, row)} trägt eine ungültige Priorität: ${row.priority}.` : `${placed(process, row)} hat keine Priorität.`)),
    ...processes.flatMap(process => process.descriptions.filter(row => row.approval !== 'current')
      .map(row => `${placed(process, row)} hat keine aktuelle Freigabe (${APPROVAL_TEXT[row.approval]}).`)),
  ];
}

type StoredProcess = OrderProjection['processes'][number];
type StaleCause = Pick<OrderCause, 'text' | 'change'>;

function changedDescriptions(process: OrderProcess, before: StoredProcess | undefined): StaleCause[] {
  return process.descriptions.flatMap((row): StaleCause[] => {
    const change = (labels: readonly string[]) => ({ processUuid: process.uuid, place: row.place, labels });
    const previous = before?.descriptions.find(entry => entry.sspUuid === row.sspUuid);
    if (!previous) return [{ text: `${placed(process, row)} ist hinzugekommen.`, change: change(['Hinzugekommen']) }];
    const labels: string[] = [];
    const texts: string[] = [];
    if (priorityValue(row) !== String(before!.priority)) {
      labels.push(`Priorität ${before!.priority} → ${priorityValue(row) || 'keine'}`);
      texts.push(labels[0]);
    }
    if (row.approvalUuid !== previous.approvalUuid || row.contentHash !== previous.contentHash) {
      labels.push(row.approvedOn ? 'Freigabe erneuert' : 'Freigabe nicht mehr aktuell');
      const renewed = row.approvedOn?.split('-').reverse().join('.');
      texts.push(renewed ? `Freigabe der Beschreibung am ${renewed} erneuert` : 'Freigabe der Beschreibung nicht mehr aktuell');
    }
    return labels.length ? [{ text: `${process.name} · ${row.place}: ${texts.join(', ')}.`, change: change(labels) }] : [];
  });
}

/** Vergleicht die gespeicherte mit der aktuellen Projektion nur für die Anzeige; über die Geltung entscheidet `evaluateMethodikDecision()`. */
function compareStand(stored: OrderProjection, processes: readonly OrderProcess[], ssps: readonly OrderSsp[]) {
  const roots = new Map(ssps.map(ssp => [ssp.rootUuid, ssp]));
  const changes: StaleCause[] = [];
  const notices: OrderNotice[] = [];
  for (const before of stored.processes) {
    const process = processes.find(row => row.uuid === before.processUuid);
    // Die Projektion speichert keine Namen; ein nirgends mehr beschriebener Prozess ist nur über seine UUID benennbar.
    const name = process?.name ?? `Prozess ${before.processUuid}`;
    if (process) changes.push(...changedDescriptions(process, before));
    for (const { sspUuid } of before.descriptions) {
      const ssp = roots.get(sspUuid);
      if (!ssp) {
        const place = `SSP ${sspUuid}`;
        notices.push({ kind: 'document-missing', text: `Zu ${name} liegt das ${place} im Anwendungsbereich nicht mehr vor.` });
        changes.push({ text: `${name} · ${place}: Dokument fehlt.`, change: { processUuid: before.processUuid, place, labels: ['Dokument fehlt'] } });
      } else if (!process?.descriptions.some(row => row.sspUuid === sspUuid)) {
        changes.push({ text: `${name} in ${ssp.place} wird nicht mehr beschrieben.`, change: { processUuid: before.processUuid, place: ssp.place, labels: ['Nicht mehr beschrieben'] } });
      }
    }
  }
  const known = new Set(stored.processes.map(row => row.processUuid));
  for (const process of processes) if (!known.has(process.uuid)) changes.push(...changedDescriptions(process, undefined));
  return { changes, notices };
}

/** Der Entscheidungsbeleg trägt keinen Byte-Stand; der lokale Speicherzeitpunkt zeigt ein Schreiben nach der Entscheidung. */
function changedFiles(stored: OrderProjection, recordedAt: string, ssps: readonly OrderSsp[]): OrderNotice[] {
  const bound = new Set(stored.processes.flatMap(row => row.descriptions.map(entry => entry.sspUuid)));
  const written = ssps.filter(ssp => bound.has(ssp.rootUuid ?? '') && Date.parse(ssp.savedAt) > Date.parse(recordedAt));
  return [...new Set(written.map(ssp => ssp.restored
    ? `Reihenfolge prüfen: Verbund ${ssp.verbundName} wurde wiederhergestellt.`
    : `Das SSP in ${ssp.place} wurde nach der Entscheidung neu gespeichert.`))].map(text => ({ kind: 'file-changed', text }));
}

/** Ursachen aus der Entscheidung selbst; alle übrigen in `ProcessOrder.causes` stammen aus Reihenfolge und Standvergleich. */
export function decisionCauses({ causes, current }: MethodikResult): OrderCause[] {
  return causes.flatMap((cause): OrderCause[] => {
    if (cause === 'Freigabe zurückgenommen') return [{ kind: 'withdrawn', text: 'Die Entscheidung zur Gesamtreihenfolge wurde zurückgenommen.' }];
    if (cause === 'Geltung abgelaufen') return [{ kind: 'stale', text: 'Die Geltung der Entscheidung ist abgelaufen.' }];
    if (cause === 'Freigabe überholt' || cause === 'Keine Entscheidung') return [];
    // Eine doppelte, fehlende oder ungültige UUID nennt `sspConflicts`.
    if (cause === 'Gegenstand nicht auflösbar' && !current) return [];
    return [{ kind: 'conflict', text: `Fehlerhafte Entscheidungskette: ${cause}.` }];
  });
}

function decisionFindings(decision: MethodikResult, processes: readonly OrderProcess[], ssps: readonly OrderSsp[]) {
  const causes = decisionCauses(decision);
  const notices: OrderNotice[] = [];
  const { latest, current } = decision;
  if (latest?.decision === 'approved' && 'projection' in latest) {
    const outdated = decision.causes.includes('Freigabe überholt');
    // Ohne berechenbaren Stand gibt es keinen Hashvergleich; Abweichungen und fehlende Dokumente bleiben benennbar.
    if (outdated || !current) {
      const compared = compareStand(latest.projection, processes, ssps);
      const changes = outdated && !compared.changes.length ? [{ text: 'Der Stand der Entscheidung weicht ab.' }] : compared.changes;
      causes.push(...changes.map((change): OrderCause => ({ kind: 'stale', ...change })));
      notices.push(...compared.notices);
    }
    notices.push(...changedFiles(latest.projection, latest.recordedAt, ssps));
  }
  return { causes, notices };
}

function sspConflicts(ssps: readonly OrderSsp[]): string[] {
  return [
    ...groupBy(ssps, ssp => ssp.rootUuid).filter(group => group.length > 1)
      .map(group => `Doppelte SSP-Root-UUID in ${group.map(ssp => ssp.place).join(' und ')}: Die Reihenfolge ist nicht berechenbar.`),
    ...ssps.filter(ssp => !ssp.rootUuid).map(ssp => `Das SSP in ${ssp.place} trägt keine gültige Root-UUID: Die Reihenfolge ist nicht berechenbar.`),
    ...ssps.filter(ssp => ssp.unidentified).map(ssp => `Das SSP in ${ssp.place} enthält einen Geschäftsprozess ohne gültige UUID: Die Reihenfolge ist nicht berechenbar.`),
  ];
}

/**
 * Scopeweite Reihenfolge der Geschäftsprozesse (Scope-Vertrag §5a) über die Auszüge aller gespeicherten SSPs des Anwendungsbereichs.
 * Sie entsteht ausschließlich aus den erfassten Prioritäten, nie aus CIA-Werten oder Arraypositionen.
 */
export async function deriveProcessOrder(scope: WorkspaceScope, extracts: readonly OrderSsp[], decisions: readonly MethodikDecision[], day: string): Promise<ProcessOrder> {
  const ssps = placeSsps(extracts);
  const processes = readProcesses(ssps);
  const roots = sspConflicts(ssps);
  const projection = roots.length ? undefined : orderProjection(scope, processes);
  const current = projection ? { hash: await methodikHash(projection), projection } : null;
  const subject = { kind: 'process-order', scopeId: scope.scopeId } as const;
  // Eine heute fehlende Leitungsrolle steht in `roleFinding` und lässt den Zustand der Erklärung unverändert (docs/PERSISTENCE.md).
  const evaluated = evaluateMethodikDecision(scope, subject, decisions.filter(row => sameSubject(subject, row.subject)), current, day);
  // Ein beschädigter Beleg bleibt über seine Ursache ein Konflikt; seine Felder sind nicht anzeigbar.
  const decision = { ...evaluated, latest: validMethodikDecision(evaluated.latest) ? evaluated.latest : undefined };
  const findings = decisionFindings(decision, processes, ssps);
  const all: OrderCause[] = [
    ...[...roots, ...processConflicts(processes)].map((text): OrderCause => ({ kind: 'conflict', text })),
    ...findings.causes,
    ...openCauses(processes).map((text): OrderCause => ({ kind: 'open', text })),
  ];
  // Gleiche Ursachen stammen aus mehreren Components derselben UUID in einem SSP; sie sind eine Beschreibung. Verschiedene Prozesse können gleich lauten.
  const causes = PRECEDENCE.flatMap(kind => [...new Map(all.filter(cause => cause.kind === kind).map(cause => [JSON.stringify(cause), cause])).values()]);
  const settled = decision.latest ? 'approved' : 'documented';
  return { state: causes[0]?.kind ?? settled, causes, notices: findings.notices, processes, current, decision,
    documents: extracts.map(({ localId, savedAt }) => ({ localId, savedAt })) };
}

/** Warum die Gesamtreihenfolge nicht freigegeben werden kann, auch wenn ein vorrangiger Zustand die Ursache überlagert. */
export function orderObstacle({ causes }: Pick<ProcessOrder, 'causes'>): 'conflict' | 'open' | undefined {
  return (['conflict', 'open'] as const).find(kind => causes.some(cause => cause.kind === kind));
}

/**
 * Startprozess ohne hohes Schutzziel, während ein anderer Prozess eines hat (GS++-Mapping „hoch“ vor „normal“).
 * Welcher Prozess der wichtigste ist, bewertet die Anwendung nicht; ohne vollständige Bewertung gibt es keinen Hinweis.
 */
export function startDeviation(order: Pick<ProcessOrder, 'causes' | 'processes'>): { readonly start: OrderProcess; readonly high: readonly OrderProcess[] } | undefined {
  const { processes } = order;
  const values = (process: OrderProcess) => process.descriptions.flatMap(row => PROCESS_GOAL_KEYS.map(goal => row.objectives[goal]));
  if (orderObstacle(order) || processes.some(process => values(process).some(value => value !== 'normal' && value !== 'hoch'))) return undefined;
  const start = processes.find(process => process.priority === 1);
  const high = processes.filter(process => values(process).includes('hoch'));
  return start && high.length && !high.includes(start) ? { start, high } : undefined;
}

/** Vergleich der Eingabe eines Prozesses mit dem Anwendungsbereich: gleiche effektive Priorität anderer Prozesse, Abweichung in anderen SSPs. */
export function priorityFindings(identities: ReadonlyMap<string, ProcessIdentity>, uuid: string, localId: string, priority: string) {
  const own = uuidKey(uuid);
  const deviating = (identities.get(own)?.descriptions ?? []).filter(row => row.localId !== localId && row.priority !== priority)
    .map(({ verbundName, priority: value }) => ({ verbundName, priority: value }));
  // Mit einer abweichenden Beschreibung hat der eigene Prozess keine effektive Priorität und damit keinen Gleichstand.
  const shared = priority && !deviating.length
    ? [...identities].filter(([other, { descriptions }]) => other !== own && descriptions.every(row => priorityValue(row) === priority)).map(([, { descriptions }]) => processName(descriptions))
    : [];
  return { shared, deviating };
}
