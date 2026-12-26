import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { buildScopeFoundationsUrl, buildScopeOrderUrl, buildScopeUrl, buildWorkspaceDocumentUrl } from '@/app/routes';
import { sameSubject, type LocalSubject, type MethodikStand } from '@/domain/methodikDecision';
import { RISK_FRAMEWORK_SLOTS, type RiskFrameworkSlot } from '@/domain/riskFramework';
import { boundaryItem } from '@/domain/scopeBoundary';
import { foundationIndex } from '@/domain/scopeFoundations';
import { uuidKey, type ScopeContextItem, type ScopeItem } from '@/domain/scopeItems';
import { resolveScopeProcess, type ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { ScopeEvidence } from '@/domain/scopeEvidence';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { BAR, BAR_TITLE, History, MethodikDecisionBar, READING, UNREADABLE, roleFindingText, useMethodikStands } from '@/features/workspace/MethodikDecision';
import { boundEvidenceText, counted, day, decisionDay, type DecisionTexts } from '@/features/workspace/MethodikDecisionDialog';
import { foundationName } from '@/features/workspace/foundationOptionLabel';
import { RISK_FRAMEWORK_SLOT_LABELS, evidenceName } from '@/features/workspace/riskFrameworkText';

type LeadershipItem = Extract<ScopeContextItem, { category: 'leadership-input' }>;

const SUMMARY = 'text-xs tabular-nums text-[var(--color-text-secondary)]';

const isLeadership = (item: ScopeItem): item is LeadershipItem => item.category === 'leadership-input';
export const isResource = (item: ScopeItem) => isLeadership(item) && item.details.purpose === 'resources';
const activeResources = ({ scope }: MethodikStand) => foundationIndex(scope.items).active.filter(isLeadership).filter(isResource);
const activeItem = (scope: WorkspaceScope, itemId: string) => foundationIndex(scope.items).active.find(item => uuidKey(item.itemId) === uuidKey(itemId));

/** Der Hash bindet jede Referenz über ihre ID; gleichnamige Belege, Einträge und Verbünde unterscheidet nur sie. */
const withId = (name: string, id: string) => `${name} (ID ${id})`;

/** Ein Wert, der selbst wie eine Trennstelle oder Lücke aussieht, steht in Anführungszeichen; so bleibt jede Folge eindeutig lesbar. */
const quoted = (value: string) => /[·"\n\r\u2028\u2029]|^ohne /.test(value) ? JSON.stringify(value) : value;
/** Angaben in fester Folge; vor einer erfassten steht jede fehlende als Lücke, damit kein Wert wie der eines anderen Felds aussieht. */
function inOrder(parts: readonly (readonly [string | undefined, string])[]): string {
  const end = parts.findLastIndex(([value]) => value) + 1;
  return parts.slice(0, end).map(([value, name]) => value ? quoted(value) : `ohne ${name}`).join(' · ');
}
const sourceText = (source?: ScopeItem['source']) => inOrder([[source?.label, 'Bezeichnung'], [source?.version, 'Version'], [source?.issuedAt && day(source.issuedAt), 'Datum']]);

/** Ein gebundener Beleg mit allem, was ihn von einem anderen unterscheidet; ein lokales Ziel bindet nur seine UUIDs. */
function boundEvidenceLine(row: ScopeEvidence, resolution?: 'missing' | 'ambiguous'): string {
  const { target } = row;
  const place = target.kind === 'external' ? [`Fundort ${quoted(target.locator)}`] : [`Lokales Dokument ${target.localId}`, `Dokument ${target.stand.uuid}`, target.resourceUuid && `Ressource ${target.resourceUuid}`,
    resolution && (resolution === 'missing' ? 'Ziel fehlt' : 'Ziel mehrdeutig')];
  const source = { label: withId(row.title, row.evidenceId), version: row.sourceVersion, issuedAt: row.issuedAt };
  return [sourceText(source), ...place, row.unavailableReason && `Nicht verfügbar: ${quoted(row.unavailableReason)}`].filter(Boolean).join(' · ');
}

/** Der Hash jeder Freigabe bindet auch die zugeordneten Verbünde (`methodikProjection()`). */
function boundContext(stand: MethodikStand, items: readonly ScopeItem[]): (readonly [string, string])[] {
  const { evidence } = stand.scope;
  const ids = new Set(items.flatMap(item => item.evidenceIds.map(uuidKey)));
  const rows = evidence.filter(row => ids.has(uuidKey(row.evidenceId)));
  const unresolved = stand.result.current?.unresolvedEvidence;
  const orphans = [...ids].filter(id => !rows.some(row => uuidKey(row.evidenceId) === id));
  return [
    ['Belege', boundEvidenceText(rows, items, unresolved?.size)],
    ...captured([['Zugeordnete Belege', [...rows.map(row => boundEvidenceLine(row, unresolved?.get(row.evidenceId))), ...orphans.map(id => evidenceName(evidence, id))].join('\n')]]),
    ['Informationsverbünde', stand.members.map(member => withId(member.name, member.verbundId)).join('\n') || 'keine'],
  ];
}

const responsibilityText = (row?: Pick<ScopeItem, 'responsibility'>) => inOrder([[row?.responsibility?.role, 'Rolle'], [row?.responsibility?.party, 'Stelle']]);
const reviewDay = (item?: ScopeContextItem) => item?.reviewDueAt && day(item.reviewDueAt);
/** Nur erfasste Angaben; auch sie sind gebunden, und eine Änderung muss im neu geladenen Stand sichtbar sein. */
const captured = (rows: readonly (readonly [string, string | undefined])[]) => rows.flatMap(([term, value]) => value ? [[term, value] as const] : []);
/** Zuständigkeit, Prüffrist und Bezüge zu anderen Einträgen, wie der Eintrag selbst sie trägt. */
function itemFacts(scope: WorkspaceScope, item?: ScopeContextItem) {
  const names = (ids: readonly string[] = []) => ids.map(id => {
    const peer = scope.items.find(row => uuidKey(row.itemId) === uuidKey(id));
    return peer ? withId(foundationName(peer), id) : id;
  }).join('\n');
  return captured([
    ['Zuständigkeit', responsibilityText(item)], ['Prüfen bis', reviewDay(item)],
    ['Widerspruch mit', names(item?.conflictsWith)], ['Ersetzt', names(item?.supersedes)],
  ]);
}

/** Jede Angabe eines Eintrags oder Rahmenbereichs auf eigener Zeile unter ihrem Namen; Folgezeilen eines Werts sind eingerückt und so von Namen zu unterscheiden. */
const lines = (rows: Parameters<typeof captured>[0]) => captured(rows).map(([name, value]) => `${name}: ${value.replaceAll(/\r\n|[\n\r\u2028\u2029]/g, '\n  ')}`).join('\n');

function slotText(slot: RiskFrameworkSlot, evidence: WorkspaceScope['evidence']): string {
  return lines([
    ['Inhalt', slot.content], ['Verankerung', slot.anchoring], ['Bezugszeitraum', slot.referencePeriod], ['Quelle', sourceText(slot.source)], ['Zuständigkeit', responsibilityText(slot)],
    ['Belege', slot.evidenceIds.map(id => evidenceName(evidence, id)).join('\n') || 'keine'],
  ]);
}

/** Name eines Eintrags ohne Zusammenfassung: Die Quelle an ihrer Stelle ist als solche benannt. */
const entryTitle = (item: ScopeContextItem | undefined, fallback: string) => item?.content || (item?.source?.label && `Quelle ${item.source.label}`) || fallback;

export function policyTexts(itemId: string): DecisionTexts {
  const policy = ({ scope }: MethodikStand) => {
    const item = activeItem(scope, itemId);
    return item?.category === 'policy' ? item : undefined;
  };
  return {
    label: 'Leitlinie',
    subject: 'Die Leitlinie',
    bound: stand => `Die Freigabe gilt für die Leitlinienzeile „${entryTitle(policy(stand), 'Leitlinie')}“ in diesem gespeicherten Stand:`,
    facts: stand => {
      const item = policy(stand);
      return [
        ['Leitlinie', sourceText(item?.source) || 'ohne Quelle'],
        ...captured([
          ['Ziele', item?.details.objectives], ['Strategie', item?.details.strategy],
          ['Sicherheitsorganisation', item?.details.securityOrganization], ['Verpflichtung der Leitung', item?.details.managementCommitment],
        ]),
        ['Bekanntgabe', item?.details.communication || 'nicht erfasst'],
        ...itemFacts(stand.scope, item),
        ...boundContext(stand, item ? [item] : []),
      ];
    },
    summary: stand => ['Leitlinie', policy(stand)?.source?.version].filter(Boolean).join(' '),
  };
}

export const RESOURCES: DecisionTexts = {
  label: 'Ressourcen',
  subject: 'Die Ressourcen',
  bound: ({ scope }) => `Die Freigabe gilt für alle Einträge mit Anlass „Ressourcen“ von „${scope.name}“ in diesem gespeicherten Stand:`,
  table: stand => [
    ['Eintrag', 'Entscheidungsbedarf', 'Rahmen und Gültigkeit'],
    ...activeResources(stand).map((item, index) => [
      item.itemId, entryTitle(item, `Eintrag ${index + 1}`), item.details.request || '–',
      lines([
        ['Rahmenbedingungen', item.details.constraints], ['Gültigkeit', item.details.validity], ['Quelle', sourceText(item.source)], ...itemFacts(stand.scope, item),
        ['Belege', item.evidenceIds.map(id => evidenceName(stand.scope.evidence, id)).join('\n')], ['ID', item.itemId],
      ]),
    ]),
  ],
  facts: stand => boundContext(stand, activeResources(stand)),
  summary: stand => counted(activeResources(stand).length, 'Eintrag', 'Einträge'),
};

function otherItem(scope: WorkspaceScope, itemId: string) {
  const item = activeItem(scope, itemId);
  return item && isLeadership(item) && item.details.purpose === 'other' ? item : undefined;
}

export function otherTexts(itemId: string, title: string): DecisionTexts {
  const name = ({ scope }: MethodikStand) => otherItem(scope, itemId)?.details.subjectTitle ?? title;
  return {
    label: title,
    subject: 'Die Vorlage',
    bound: stand => `Die Freigabe gilt für die Vorlage „${name(stand)}“ in diesem gespeicherten Stand:`,
    facts: stand => {
      const item = otherItem(stand.scope, itemId);
      const framework = item?.details.riskFramework;
      const request = item?.details.request;
      const source = sourceText(item?.source);
      return [
        ['Anlass', 'Weitere Vorlage'],
        ...captured([['Zusammenfassung', item?.content]]),
        // Der Rahmeneditor führt Bedarf und Quelle je Bereich; am Eintrag selbst sind sie dort keine Lücke.
        ...(request || !framework ? [['Entscheidungsbedarf', request || 'nicht erfasst'] as const] : []),
        ...captured([['Rahmenbedingungen', item?.details.constraints], ['Gültigkeit', item?.details.validity]]),
        ...(source || !framework ? [['Quelle', source || 'ohne Quelle'] as const] : []),
        ...itemFacts(stand.scope, item),
        ...(framework ? RISK_FRAMEWORK_SLOTS.map(name => {
          const slot = framework[name];
          return [RISK_FRAMEWORK_SLOT_LABELS[name], slot ? slotText(slot, stand.scope.evidence) : 'nicht erfasst'] as const;
        }) : []),
        ...boundContext(stand, item ? [item] : []),
      ];
    },
    summary: stand => [name(stand), otherItem(stand.scope, itemId)?.source?.version].filter(Boolean).join(' '),
  };
}

/** Gegenstand der eigenen Freigabe eines Eintrags; Ressourcen teilen sich eine, andere Anlässe haben hier keine. */
function itemSubject(scope: WorkspaceScope, item: ScopeItem): LocalSubject | undefined {
  if (item.category === 'policy') return { kind: 'policy', scopeId: scope.scopeId, itemId: item.itemId };
  if (!isLeadership(item)) return undefined;
  if (item.details.purpose === 'other') return { kind: 'other', scopeId: scope.scopeId, itemId: item.itemId };
  return isResource(item) ? { kind: 'resources', scopeId: scope.scopeId } : undefined;
}

/** Trägt noch ein aktiver Eintrag den Gegenstand und damit seine Freigabezeile? */
export function hasApproval(scope: WorkspaceScope, subject: LocalSubject): boolean {
  return foundationIndex(scope.items).active.some(item => {
    const own = itemSubject(scope, item);
    return own !== undefined && sameSubject(own, subject);
  });
}

export function PolicyApproval({ scope, itemId }: Readonly<{ scope: WorkspaceScope; itemId: string }>) {
  // Eine ersetzte Leitlinie ist ein anderer Gegenstand; Meldung und Details der Zeile gelten nicht für die neue.
  return <MethodikDecisionBar key={itemId} subject={{ kind: 'policy', scopeId: scope.scopeId, itemId }} title="Leitlinie" texts={policyTexts(itemId)} />;
}

export function ResourcesApproval({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  return <MethodikDecisionBar subject={{ kind: 'resources', scopeId: scope.scopeId }} title="Ressourcen" texts={RESOURCES} />;
}

/** Verweis eines Anlasses, dessen Freigabe an einem eigenen Ort steht; hier gibt es dafür keine Aktion. */
function ApprovalPlace({ to, focusItem, children }: Readonly<{ to?: string; focusItem?: string; children: ReactNode }>) {
  const location = useLocation();
  return <div className={`${BAR} w-full rounded-md`}>
    <span className={BAR_TITLE}>Leitungsfreigabe</span>
    {to ? <Link to={to} state={{ fromVerbund: location.state?.fromVerbund, focusItem }}
      className={`inline-flex min-h-touch items-center rounded font-semibold catalog-prose-link desktop:min-h-0 ${FOCUS_RING}`}>{children}<span aria-hidden="true">&nbsp;→</span></Link>
      : <span>{children}</span>}
  </div>;
}

/** Freigabezeile oder Verweis unter einer Leitungsvorgabe; Ressourcen tragen ihre Zeile an der Gruppe. */
export function LeadershipApproval({ scope, item, ssps }: Readonly<{ scope: WorkspaceScope; item: ScopeContextItem; ssps: readonly ScopeProcessSsp[] | null }>) {
  if (!isLeadership(item)) return null;
  const { purpose, process } = item.details;
  if (purpose === 'other') {
    const { itemId } = item;
    const title = item.details.subjectTitle?.trim() || 'Weitere Vorlage';
    return <MethodikDecisionBar subject={{ kind: 'other', scopeId: scope.scopeId, itemId }} title={title} texts={otherTexts(itemId, title)}
      missing={bound => { const row = otherItem(bound, itemId); return row && !row.details.subjectTitle?.trim() ? 'Entscheidungsgegenstand fehlt.' : undefined; }} />;
  }
  if (purpose === 'scope') return <ApprovalPlace to={buildScopeUrl(scope.scopeId)} focusItem={boundaryItem(scope.items)?.itemId}>Freigabe in der Abgrenzung</ApprovalPlace>;
  if (purpose === 'policy') {
    const policy = foundationIndex(scope.items).active.find(row => row.category === 'policy');
    return <ApprovalPlace to={buildScopeFoundationsUrl(scope.scopeId)} focusItem={policy?.itemId ?? 'policy'}>Freigabe an der Leitlinie</ApprovalPlace>;
  }
  if (purpose === 'process-order') return <ApprovalPlace to={buildScopeOrderUrl(scope.scopeId)}>Freigabe in der Reihenfolge der Prozesse</ApprovalPlace>;
  if (purpose !== 'process-protection') return null;
  const resolved = process && ssps ? resolveScopeProcess(process, ssps) : undefined;
  return <ApprovalPlace to={resolved?.kind === 'resolved' ? buildWorkspaceDocumentUrl(resolved.ssp.verbundId, resolved.ssp.localId) : undefined}>Freigabe am Geschäftsprozess der SSP</ApprovalPlace>;
}

/** Entscheidungen zu einer ersetzten Version, ausschließlich lesend. */
export function PastDecisions({ scope, item }: Readonly<{ scope: WorkspaceScope; item: ScopeItem }>) {
  const subject = itemSubject(scope, item);
  return subject && 'itemId' in subject ? <PastHistory subject={subject} /> : null;
}

function PastHistory({ subject }: Readonly<{ subject: LocalSubject }>) {
  const { stands } = useMethodikStands([subject]);
  if (!stands) return <p className={SUMMARY}>{stands === null ? UNREADABLE : READING}</p>;
  const rows = stands[0].decisions.filter(row => sameSubject(row.subject, subject));
  return rows.length > 0 && <div><p className={BAR_TITLE}>Leitungsfreigabe</p><History rows={rows} current={null} /></div>;
}

/** Entscheidungen, deren Gegenstand nach einem Wechsel des Anlasses kein Eintrag mehr trägt, ausschließlich lesend. */
export function FormerDecisions({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  // Jede Lesung enthält alle Entscheidungen des Bereichs; der Gegenstand `scope` besteht immer.
  const { stands } = useMethodikStands([{ kind: 'scope', scopeId: scope.scopeId }]);
  if (!stands) return stands === null && <p className={SUMMARY}>{UNREADABLE}</p>;
  const [{ scope: read, decisions }] = stands;
  const { active } = foundationIndex(read.items);
  // Ressourcen zeigt nur ihre Gruppe aktiver Einträge, eine weitere Vorlage auch „Frühere Versionen“.
  const shown = [...active.filter(isResource), ...read.items.filter(item => !isResource(item))].flatMap(item => itemSubject(read, item) ?? []);
  const former = decisions.map(row => row.subject).filter((subject, index, all) => (subject.kind === 'resources' || subject.kind === 'other')
    && all.findIndex(other => sameSubject(other, subject)) === index && !shown.some(other => sameSubject(other, subject)));
  return former.map(subject => {
    const item = subject.kind === 'other' ? read.items.find(row => uuidKey(row.itemId) === uuidKey(subject.itemId)) : undefined;
    const title = subject.kind === 'resources' ? 'Ressourcen' : item?.content || 'Weitere Vorlage';
    const label = `Frühere Leitungsfreigabe · ${title}`;
    return <section key={'itemId' in subject ? subject.itemId : subject.kind} aria-label={label}>
      <p className={BAR_TITLE}>{label}</p>
      <History rows={decisions.filter(row => sameSubject(row.subject, subject))} current={null} />
    </section>;
  });
}

const POLICY_STATES = { none: 'fehlt', stale: 'überholt', withdrawn: 'zurückgenommen', conflict: 'im Konflikt' } as const;

/** Leitungsfreigabe der Leitlinie in der Karte „Gemeinsame Grundlagen“. */
export function PolicyApprovalSummary({ scope, itemId }: Readonly<{ scope: WorkspaceScope; itemId: string }>) {
  const { stands, outdated } = useMethodikStands([{ kind: 'policy', scopeId: scope.scopeId, itemId }]);
  if (!stands || outdated) return <p className={SUMMARY}>{stands === null ? UNREADABLE : READING}</p>;
  const { state, latest, roleFinding, causes } = stands[0].result;
  const text = state === 'approved' && latest ? decisionDay(latest.decidedAt) : POLICY_STATES[state as keyof typeof POLICY_STATES];
  const findings = [state === 'stale' && causes.find(cause => cause === 'Geltung abgelaufen'), state !== 'conflict' && roleFinding && roleFindingText(roleFinding)];
  return <p className={SUMMARY}>{[`Leitungsfreigabe ${text}`, ...findings].filter(Boolean).join(' · ')}</p>;
}

/** Zahl der Leitungsvorgaben und ihrer offenen Freigaben; Anlässe mit eigenem Freigabeort zählen nur als Eintrag. */
export function LeadershipApprovalSummary({ scope, items }: Readonly<{ scope: WorkspaceScope; items: readonly ScopeContextItem[] }>) {
  const subjects = items.flatMap(item => itemSubject(scope, item) ?? []);
  const distinct = subjects.filter((subject, index) => subjects.findIndex(other => sameSubject(other, subject)) === index);
  const { stands, outdated } = useMethodikStands(distinct);
  const parts = [counted(items.length, 'Eintrag', 'Einträge')];
  if (stands && !outdated) {
    const approved = stands.filter(({ result }) => result.state === 'approved');
    // Ohne gekennzeichnete Institutionsleitung ist die Entscheidung dokumentiert, die Leitungsfreigabe aber offen.
    const findings = approved.filter(({ result }) => result.roleFinding).length;
    if (distinct.length) parts.push(counted(distinct.length - approved.length + findings, 'Freigabe offen', 'Freigaben offen'));
    // Ein nicht auflösbarer Gegenstand (Entscheidungsgegenstand fehlt) heißt in seiner Zeile „Freigabe nicht möglich“, nicht Konflikt.
    const conflicts = stands.filter(({ result }) => result.state === 'conflict' && result.current).length;
    if (conflicts) parts.push(`${conflicts} im Konflikt`);
    if (findings) parts.push(`${findings} mit Rollenbefund`);
  } else parts.push(stands === null ? UNREADABLE : READING);
  return <p className={SUMMARY}>{parts.join(' · ')}</p>;
}
