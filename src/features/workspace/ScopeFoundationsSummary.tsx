import { useLayoutEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { buildScopeUrl, buildScopeFoundationsUrl } from '@/app/routes';
import { RISK_FRAMEWORK_SLOTS, type RiskFramework, type RiskFrameworkSlotName } from '@/domain/riskFramework';
import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { foundationIndex, deriveScopeFoundations, PROCESS_CAUSES, type FoundationState } from '@/domain/scopeFoundations';
import { processKey, resolveScopeProcess, scopeProcessOption, scopeProcessReferenceText, type ScopeProcessSsp } from '@/domain/scopeProcessReference';
import { hasRiskFramework, isInstitutionManagement, uuidKey, type ScopeContextItem, type ScopeItem, type ScopeItemCategory, type ScopeItemProcess } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { evidenceStateKey } from '@/domain/scopeEvidence';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useReviewDay, EvidenceStateChip, EvidenceSummary, ItemStateChip, ScopeStatusChip, useEvidenceFindings, useFoundationLabels } from '@/features/workspace/ScopeEvidence';
import { useScopeProcesses } from '@/features/workspace/useScopeProcesses';

export const FOUNDATION_LABELS: Record<ScopeItemCategory, string> = {
  context: 'Kontext',
  compliance: 'Compliance',
  stakeholder: 'Interessierte Parteien',
  policy: 'Leitlinie',
  roles: 'Rollen',
  communication: 'Kommunikation',
  'document-control': 'Dokumentenlenkung',
  'leadership-input': 'Leitungsvorgaben',
};

const DETAIL_LABELS: Record<string, string> = {
  side: 'Seite', influence: 'Auswirkung auf das ISMS',
  kind: 'Art der Verpflichtung', obligation: 'Verpflichtung', relevance: 'Relevanz', priority: 'Priorität',
  consultedFunction: 'Angehörte Stelle',
  party: 'Interessierte Partei', expectation: 'Erwartung', bindingDisposition: 'Vorgeschlagene Übernahme',
  objectives: 'Ziele', strategy: 'Strategie', securityOrganization: 'Sicherheitsorganisation',
  managementCommitment: 'Verpflichtung der Leitung', communication: 'Bekanntgabe',
  role: 'Bezeichnung der Rolle', duties: 'Aufgaben', authority: 'Befugnisse', qualification: 'Qualifikation', substitution: 'Vertretung',
  conflictHandling: 'Umgang mit Interessenkonflikten', interfaces: 'Schnittstellen',
  who: 'Wer', when: 'Wann', withWhom: 'Mit wem', channel: 'Kanal', securityProjectInvolvement: 'Einbindung in Projekte',
  ownership: 'Zuständigkeit', classification: 'Klassifizierung', versioning: 'Versionierung',
  publication: 'Veröffentlichung', storage: 'Ablage', retentionAndDisposal: 'Aufbewahrung und Entsorgung',
  purpose: 'Anlass', request: 'Entscheidungsbedarf', constraints: 'Rahmenbedingungen', validity: 'Gültigkeit',
  subjectTitle: 'Entscheidungsgegenstand', process: 'Geschäftsprozess',
};

const COMMON_LABELS: Record<string, string> = {
  'source.label': 'Quelle',
  'source.stand': 'Version oder Datum',
  'responsibility.role': 'Rolle',
  'responsibility.party': 'Zuständige Stelle',
  [PROCESS_CAUSES.unresolved]: 'Prozess nicht auflösbar',
  [PROCESS_CAUSES.sharedRoot]: 'Prozess mehrdeutig: mehrere SSPs mit derselben Root-UUID',
  [PROCESS_CAUSES.duplicateProcess]: 'Prozess mehrdeutig: Prozess-UUID in der SSP mehrfach geführt',
  [PROCESS_CAUSES.unchecked]: 'Prozessbezug ungeprüft: Geschäftsprozesse nicht gelesen',
};

/** Slotüberschriften nach BSI-Standard 300-1 Anhang 3 Nr. 1–8 und 10. */
export const RISK_FRAMEWORK_SLOT_LABELS: Readonly<Record<RiskFrameworkSlotName, string>> = {
  identificationAssessmentProcedure: 'Verfahren zur Risikoidentifikation und -bewertung',
  treatmentProcedure: 'Verfahren zur Risikobehandlung',
  roles: 'Rollen und Risikoeigentum',
  criteria: 'Risikokriterien',
  appetite: 'Risikoappetit',
  acceptanceCriteria: 'Akzeptanzkriterien',
  identificationBasis: 'Methodische Grundlage der Identifikation',
};

export const SLOT_FIELD_LABELS: Readonly<Record<string, string>> = {
  content: 'Inhalt', 'source.label': 'Quelle', 'source.stand': 'Version oder Datum', 'responsibility.role': 'Rolle',
  'responsibility.party': 'Zuständige Stelle', anchoring: 'Verankerung', evidenceIds: 'Verfahrensbeleg', referencePeriod: 'Bezugszeitraum',
};

/** Anzeige einer fehlenden Rahmenangabe `riskFramework.<slot>[.<feld>]` als „Slot: Feld“. */
function riskFrameworkFieldLabel(path: string): string | undefined {
  const match = /^riskFramework\.([A-Za-z]+)(?:\.(.+))?$/.exec(path);
  if (!match || !Object.hasOwn(RISK_FRAMEWORK_SLOT_LABELS, match[1])) return undefined;
  const slot = RISK_FRAMEWORK_SLOT_LABELS[match[1] as RiskFrameworkSlotName];
  return match[2] ? `${slot}: ${SLOT_FIELD_LABELS[match[2]] ?? match[2]}` : `${slot}: nicht erfasst`;
}

export function foundationFieldLabel(path: string): string {
  return COMMON_LABELS[path] ?? riskFrameworkFieldLabel(path) ?? DETAIL_LABELS[path.replace(/^details\./, '')] ?? path;
}

const OPTIONS: Readonly<Record<string, string>> = {
  internal: 'Intern', external: 'Extern', legal: 'Gesetzlich', regulatory: 'Regulatorisch', contractual: 'Vertraglich',
};

/** Anlässe einer Leitungsvorgabe nach BSI-Standard 300-1 § 2.10; `other` ist ein weiterer benannter ISMS-Gegenstand. */
const PURPOSES: Readonly<Record<string, string>> = {
  scope: 'Anwendungsbereich', 'process-protection': 'Schutzbedarf eines Geschäftsprozesses', 'process-order': 'Reihenfolge der Prozesse',
  resources: 'Ressourcen', policy: 'Leitlinie', other: 'Weiterer ISMS-Gegenstand',
};

export function foundationOptionLabel(key: string, value: string): string {
  if (key === 'purpose') return Object.hasOwn(PURPOSES, value) ? PURPOSES[value] : value;
  if (key !== 'side' && key !== 'kind') return value;
  if (key === 'kind' && value === 'internal') return 'Internes Regelwerk';
  return Object.hasOwn(OPTIONS, value) ? OPTIONS[value] : value;
}

/** Anzeige eines Prozessbezugs: Prozess, SSP und Verbund, sonst die Ursache; der gespeicherte Bezug bleibt in jedem Fall erhalten. */
export function processReferenceText(process: ScopeItemProcess, ssps: readonly ScopeProcessSsp[] | null): string {
  // `null` heißt laufendes oder gescheitertes Lesen; die Anzeige gilt für beide.
  if (ssps === null) return 'Ungeprüft · Bezug bleibt gespeichert';
  const resolution = resolveScopeProcess(process, ssps);
  if (resolution.kind === 'missing') return 'Nicht auflösbar · Bezug bleibt gespeichert';
  if (resolution.kind === 'ambiguous') return 'Mehrdeutig · Bezug bleibt gespeichert';
  // Ein aufgelöster Bezug ist immer wählbar; Text und Merkmal kommen aus derselben Option wie in der Auswahl.
  const key = processKey({ verbundId: resolution.ssp.verbundId, sspLocalId: resolution.ssp.localId, processUuid: resolution.process.uuid });
  const option = scopeProcessOption(ssps, key);
  return option ? scopeProcessReferenceText(option) : scopeProcessReferenceText({ key, process, ssp: resolution.ssp, entry: resolution.process });
}

/** Endet der Titel auf `(ID …)` ohne schließende Klammer in der ID? Prüft mit zwei Suchen statt eines Musters, also in linearer Zeit. */
function endsWithIdSuffix(title: string): boolean {
  const start = title.lastIndexOf('(ID ');
  return start >= 0 && title.indexOf(')', start) === title.length - 1;
}

function shownTitle(title: string): string {
  return title.replaceAll(/\s+/g, ' ').trim();
}

/**
 * Belegname für Vergleich und Auswahl. Belege mit gleichem sichtbarem Titel unterscheidet ihre vollständige `evidenceId`, ebenso jede
 * verwaiste Referenz und jeden Beleg, dessen Titel selbst auf `(ID …)` endet; so endet jeder erzeugte Name auf die eigene ID, kein Titel
 * gleicht einem erzeugten Namen, und jede ID trägt in Auswahl und Konfliktvergleich einen eigenen Namen.
 */
export function evidenceName(evidence: WorkspaceScope['evidence'], evidenceId: string): string {
  const row = evidence.find(entry => uuidKey(entry.evidenceId) === uuidKey(evidenceId));
  if (!row) return `Verwaiste Referenz (ID ${evidenceId})`;
  const title = shownTitle(row.title);
  const twins = evidence.filter(entry => shownTitle(entry.title) === title).length > 1;
  return twins || endsWithIdSuffix(title) ? `${title} (ID ${row.evidenceId})` : title;
}

function historicalSlots(framework: RiskFramework, evidence: WorkspaceScope['evidence']) {
  return RISK_FRAMEWORK_SLOTS.flatMap(key => {
    const slot = framework[key];
    if (!slot) return [];
    const titles = slot.evidenceIds.map(id => evidenceName(evidence, id));
    const value = [slot.content, slot.anchoring, slot.referencePeriod, scopeBoundarySourceText(slot.source),
      slot.responsibility?.role, slot.responsibility?.party, `Belege: ${titles.join('; ') || 'keine'}`];
    return [[RISK_FRAMEWORK_SLOT_LABELS[key], value.filter(Boolean).join(' · ')]];
  });
}

export function FoundationEntry({ scope, item, missing, ssps, historical }: Readonly<{ historical?: boolean;
  scope: WorkspaceScope; item: ScopeContextItem; missing: readonly string[]; ssps: readonly ScopeProcessSsp[] | null;
}>) {
  const findings = useEvidenceFindings(scope, item);
  const designated = isInstitutionManagement(item);
  // Die Kennzeichnung steht als Text hinter dem Rollennamen, nicht als eigene Zeile.
  const fields = Object.entries(item.details).filter((entry): entry is [string, string] => entry[0] !== 'designation' && typeof entry[1] === 'string' && entry[1] !== '')
    .map(([key, value]) => [foundationFieldLabel(`details.${key}`), key === 'role' && designated ? `${value} (Institutionsleitung)` : foundationOptionLabel(key, value)]);
  if (designated && !fields.some(([label]) => label === foundationFieldLabel('details.role'))) fields.unshift([foundationFieldLabel('details.role'), '(Institutionsleitung)']);
  const leadership = item.category === 'leadership-input';
  if (leadership && item.details.process) fields.push([foundationFieldLabel('details.process'), processReferenceText(item.details.process, ssps)]);
  if (historical && hasRiskFramework(item)) fields.push(...historicalSlots(item.details.riskFramework, scope.evidence));
  const source = scopeBoundarySourceText(item.source);
  const responsibility = [item.responsibility?.role, item.responsibility?.party].filter(Boolean).join(' · ');
  if (source) fields.push(['Quelle und Stand', source]);
  if (responsibility) fields.push(['Zuständigkeit', responsibility]);
  return <div className="min-w-0 space-y-1">
    {historical ? <EvidenceStateChip label="stale" /> : <ItemStateChip scope={scope} item={item} findings={findings} missing={missing.length} />}
    <FoundationReasons scope={scope} item={item} />
    {item.content && <p className="whitespace-pre-line font-medium wrap-anywhere">{item.content}</p>}
    {fields.length > 0 && <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
      {fields.map(([label, value]) => <div key={label} className="contents">
        <dt className="text-[var(--color-text-secondary)]">{label}</dt>
        <dd className="whitespace-pre-line wrap-anywhere">{value}</dd>
      </div>)}
    </dl>}
    {missing.length > 0 && <p className="text-[var(--color-text-secondary)]">Offene Angaben: {missing.map((path): string => foundationFieldLabel(path)).join(', ')}</p>}
    {leadership && <p className="text-[var(--color-text-secondary)]">{hasRiskFramework(item) ? 'Rahmenautorisierung' : 'Leitungsentscheidung'}: nicht nachgewiesen</p>}
    <EvidenceSummary findings={findings} />
  </div>;
}

/** Zugeordnete Belege eines Eintrags ohne Editor; ohne Zuordnung nichts. */
export function EntryEvidence({ scope, item }: Readonly<{ scope: WorkspaceScope; item: ScopeItem }>) {
  const findings = useEvidenceFindings(scope, item);
  return findings.length > 0 ? <EvidenceSummary findings={findings} /> : null;
}

export const FOUNDATION_PANEL = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4';
export const FOUNDATION_LINK = `inline-flex min-h-touch items-center rounded text-sm font-semibold catalog-prose-link desktop:min-h-0 ${FOCUS_RING}`;

function FoundationCount({ scope, states }: Readonly<{ scope: WorkspaceScope; states: readonly FoundationState[] }>) {
  const day = useReviewDay();
  const labels = useFoundationLabels(scope, states);
  const { evidenceStates } = useWorkspace();
  // Ohne gelesenen Stand eines zugeordneten lokalen Belegs ist die Zählbasis unbekannt.
  const local = new Map(scope.evidence.filter(row => row.target.kind === 'local-document').map(row => [uuidKey(row.evidenceId), row]));
  const { count, active } = foundationIndex(scope.items);
  const unread = active.some(item => item.evidenceIds.some(id => {
    const row = local.get(uuidKey(id));
    return row !== undefined && !evidenceStates?.has(evidenceStateKey(scope.scopeId, row));
  }));
  if (unread) return null;
  return <span className="text-sm tabular-nums text-[var(--color-text-secondary)]">
    {labels.filter(label => label === 'complete').length} von {states.length} erfasst{count > 0 && ` · ${count} ${count === 1 ? 'Widerspruch' : 'Widersprüche'}`}
    {active.some(row => row.category !== 'scope' && row.reviewDueAt) && <span> · Stand {day.split('-').reverse().join('.')}</span>}
  </span>;
}

export function FoundationSectionHead({ id, title, scope, states }: Readonly<{
  id: string; title: string; scope: WorkspaceScope; states: readonly FoundationState[];
}>) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <h2 id={id} className="text-base font-semibold leading-snug">{title}</h2>
    <FoundationCount scope={scope} states={states} />
  </div>;
}

function foundationSourceSummaries(entries: FoundationState['entries']) {
  const rolesBySource = new Map<string, Set<string>>();
  for (const { item } of entries) {
    const source = scopeBoundarySourceText(item.source);
    const role = item.responsibility?.role?.trim();
    if (!source && !role) continue;

    const roles = rolesBySource.get(source) ?? new Set<string>();
    if (role) roles.add(role);
    rolesBySource.set(source, roles);
  }
  return Array.from(rolesBySource, ([source, roles]) => ({
    source,
    text: [source, [...roles].join(', ')].filter(Boolean).join(' · '),
  }));
}

export function FoundationSummary({ scope, state, showFields = true, showSources = false }: Readonly<{
  scope: WorkspaceScope; state: FoundationState; showFields?: boolean; showSources?: boolean;
}>) {
  const [label] = useFoundationLabels(scope, [state]);
  const missing: string[] = [...new Set<string>(state.entries.flatMap(entry => entry.missing.map(path => foundationFieldLabel(path))))];
  const sides = state.missingSides.map(side => side === 'internal' ? 'innere Faktoren fehlen' : 'äußere Faktoren fehlen');
  return <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
    {label === 'missing' ? <ScopeStatusChip kind="missing" /> : <EvidenceStateChip label={label} />}
    {showFields && state.entries.map(({ item }) => <FoundationReasons key={item.itemId} scope={scope} item={item} compact />)}
    {showSources && foundationSourceSummaries(state.entries).map(({ source, text }) =>
      <span key={source} className="min-w-0 wrap-anywhere text-xs text-[var(--color-text-secondary)]">{text}</span>)}
    {state.status === 'missing' && <span className="text-[var(--color-text-secondary)]">Nicht erfasst</span>}
    {sides.length > 0 && <span className="text-[var(--color-text-secondary)]">{sides.join(' · ')}</span>}
    {showFields && missing.length > 0 && <span className="wrap-anywhere text-[var(--color-text-secondary)]">Fehlt: {missing.join(', ')}</span>}
  </div>;
}

export function ScopeFoundationsLink({ scopeId, verbundId }: Readonly<{ scopeId: string; verbundId?: string }>) {
  const location = useLocation();
  const link = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (location.state?.focusFoundations === true) link.current?.focus();
  }, [location.key, location.state]);
  return <Link ref={link} to={buildScopeFoundationsUrl(scopeId)}
    state={{ fromVerbund: verbundId }} className={FOUNDATION_LINK}>
    Grundlagen öffnen<span aria-hidden="true">&nbsp;→</span>
  </Link>;
}

export function ScopeFoundationsCard({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const ssps = useScopeProcesses(scope);
  const states = deriveScopeFoundations(scope.items, ssps);
  return <section aria-labelledby="scope-grundlagen" className={`${FOUNDATION_PANEL} space-y-3`}>
    <FoundationSectionHead id="scope-grundlagen" title="Gemeinsame Grundlagen" scope={scope} states={states} />
    <dl className="grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-2">
      {states.map(state => (
        <div key={state.category} className="contents">
          <dt className="text-[var(--color-text-secondary)]">{FOUNDATION_LABELS[state.category]}</dt>
          <dd className="mb-2 min-w-0 sm:mb-0"><FoundationSummary scope={scope} state={state} showSources /></dd>
        </div>
      ))}
    </dl>
    <ScopeFoundationsLink scopeId={scope.scopeId} />
  </section>;
}

export function foundationName(item: ScopeItem) {
  const category = item.category === 'scope' ? 'Abgrenzung' : FOUNDATION_LABELS[item.category];
  const detail = Object.entries(item.details).find(([key, value]) =>
    !['side', 'kind', 'purpose', 'designation'].includes(key) && typeof value === 'string' && value)?.[1];
  const title = item.content || (typeof detail === 'string' && detail) || item.source?.label || item.itemId;
  return `${category} · ${title}`;
}

export function ConflictLink({ scope, peer, short }: Readonly<{ scope: WorkspaceScope; peer: ScopeItem; short?: boolean }>) {
  const to = peer.category === 'scope' ? buildScopeUrl(scope.scopeId) : buildScopeFoundationsUrl(scope.scopeId);
  const location = useLocation();
  return <Link className={`${FOUNDATION_LINK} wrap-anywhere`} to={to}
    state={{ focusItem: peer.itemId, fromVerbund: location.state?.fromVerbund }}>
    {!short && 'Widerspruch mit '}{foundationName(peer)}
  </Link>;
}

export function FoundationReasons({ scope, item, compact }: Readonly<{ scope: WorkspaceScope; item: ScopeItem; compact?: boolean }>) {
  const { conflicts, former, overdue } = foundationIndex(scope.items).findings(item, useReviewDay());
  return <>
    {conflicts.map(peer => <div key={peer.itemId}><ConflictLink scope={scope} peer={peer} /></div>)}
    {!compact && former.map(peer => <p key={peer.itemId}>Frühere Kennzeichnung: Widerspruch mit {foundationName(peer)} · nicht mehr wirksam</p>)}
    {item.category !== 'scope' && item.reviewDueAt && (!compact || overdue) &&
      <p>{overdue && 'Prüffrist überschritten · '}Prüfen bis {item.reviewDueAt.split('-').reverse().join('.')}</p>}
  </>;
}

export function PreviousVersions({ scope, item, ssps }: Readonly<{ scope: WorkspaceScope; item: ScopeItem; ssps: readonly ScopeProcessSsp[] | null }>) {
  const history = foundationIndex(scope.items).history(item);
  if (!history.size) return null;
  return <details className="w-full space-y-2 wrap-anywhere">
    <summary className="min-h-touch cursor-pointer font-semibold desktop:min-h-0">Frühere Versionen {history.size}</summary>
    {Array.from(history, ([old, successor]) => <div key={old.itemId} className="space-y-1 border-l pl-3">
      <p>Ersetzt durch {foundationName(successor)} {successor.source?.version}</p>
      <FoundationEntry scope={scope} item={old} missing={[]} ssps={ssps} historical />
    </div>)}
  </details>;
}
