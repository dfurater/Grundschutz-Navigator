import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, isLocalIdentity } from '@/app/routes';
import { Badge, type BadgeVariant } from '@/components/Badge';
import { Button } from '@/components/Button';
import type { OrderCause, OrderNotice, OrderProcess, ProcessOrder, ProcessOrderState } from '@/domain/sspProcessOrder';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { plural } from '@/features/workspace/RestoreSheetParts';
import { objectivesLabel } from '@/features/workspace/ssp/SspProcessAdoptDialog';
import { StartRecommendation } from '@/features/workspace/StartRecommendation';
import { useProcessOrder } from '@/features/workspace/useProcessOrder';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { DESKTOP_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useWorkspace } from '@/hooks/useWorkspace';

type Tone = 'neutral' | 'warning' | 'error' | 'complete';
const TONES: Readonly<Record<Tone, BadgeVariant>> = { neutral: 'outline', warning: 'soll', error: 'muss', complete: 'kann' };
function Chip({ text, tone }: Readonly<{ text: string; tone: Tone }>) {
  return <Badge variant={TONES[tone]} className="shrink-0">{text}</Badge>;
}
const STATES: Readonly<Record<ProcessOrderState, { readonly text: string; readonly tone: Tone }>> = {
  open: { text: 'Offen', tone: 'neutral' },
  documented: { text: 'Dokumentiert', tone: 'neutral' },
  approved: { text: 'Freigegeben', tone: 'complete' },
  stale: { text: 'Überholt', tone: 'warning' },
  withdrawn: { text: 'Zurückgenommen', tone: 'neutral' },
  conflict: { text: 'Konflikt', tone: 'error' },
};
const APPROVALS = {
  current: { text: 'Freigabe aktuell', tone: 'complete' },
  missing: { text: 'Freigabe fehlt', tone: 'neutral' },
  stale: { text: 'Freigabe überholt', tone: 'warning' },
  withdrawn: { text: 'Freigabe zurückgenommen', tone: 'neutral' },
  invalid: { text: 'Freigabe ungültig', tone: 'error' },
} as const;
const CAUSES: Readonly<Record<OrderCause['kind'], string>> = { conflict: 'Konflikt', withdrawn: 'Zurückgenommen', stale: 'Freigabe überholt', open: 'Offen' };
const NOTICES: Readonly<Record<OrderNotice['kind'], string>> = { 'file-changed': 'Datei geändert', 'document-missing': 'Dokument fehlt' };
const LIST_NAME = 'Geschäftsprozesse nach Priorität';
const DATE = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });
const TH = 'px-3 py-2 text-left text-xs font-medium text-[var(--color-text-secondary)]';
const TD = 'px-3 py-2.5 align-top';

const UUID = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/;

function FindingGroup({ title, hidden = false, texts, children }: Readonly<{ title: string; hidden?: boolean; texts: readonly string[]; children?: ReactNode }>) {
  const id = useId();
  return <section aria-labelledby={id} className="space-y-1">
    <p id={id} className={hidden ? 'sr-only' : 'font-semibold'}>{title}</p>
    <ul className="list-disc space-y-0.5 pl-5 wrap-anywhere">{texts.map(text => <li key={text}>{text.split(UUID).map((part, index) => index % 2 ? <span key={part} className="font-mono text-xs">{part}</span> : part)}</li>)}</ul>
    {children}
  </section>;
}

function stateText({ state, processes, decision: { latest } }: ProcessOrder): string | undefined {
  if (state === 'documented') return 'Alle Voraussetzungen erfüllt; die Institutionsleitung hat die Gesamtreihenfolge noch nicht entschieden.';
  if (!latest) return undefined;
  const date = DATE.format(new Date(latest.decidedAt));
  if (state === 'approved') return `Die Institutionsleitung hat die Gesamtreihenfolge am ${date} entschieden; Startprozess ist ${processes[0].name}. Begründung: ${latest.reason}`;
  return latest.decision === 'withdrawn' ? `Rücknahme vom ${date}. Anlass: ${latest.reason}` : `Letzte Entscheidung vom ${date}. Begründung: ${latest.reason}`;
}

const WARNING_BOX = 'border-status-soll-border bg-status-soll-bg text-status-soll-text';
const NEUTRAL_BOX = 'border-[var(--color-border-default)] bg-[var(--color-surface-subtle)]';
const BOX_TONES: Readonly<Record<ProcessOrderState, string>> = {
  conflict: 'border-status-muss-border bg-status-muss-bg text-status-muss-text',
  stale: WARNING_BOX, open: WARNING_BOX,
  documented: NEUTRAL_BOX, approved: NEUTRAL_BOX, withdrawn: NEUTRAL_BOX,
};

/** Zustand mit jeder zutreffenden Ursache; Hinweise auf Datei und Dokument stehen getrennt von „Freigabe überholt“. */
function OrderFindings({ order }: Readonly<{ order: ProcessOrder }>) {
  const { state, causes, notices, decision } = order;
  const text = stateText(order);
  const kinds = [...new Set(causes.map(cause => cause.kind))];
  const noticeKinds = [...new Set(notices.map(notice => notice.kind))];
  return <section aria-label="Zustand und Ursachen" className={`space-y-3 rounded-md border p-3 text-sm ${BOX_TONES[state]}`}>
    <p className="flex flex-wrap items-center gap-2 font-semibold">{STATES[state].text}
      {causes.length > 0 && <Chip text={plural(causes.length, 'Ursache', 'Ursachen')} tone={state === 'open' ? 'warning' : STATES[state].tone} />}
    </p>
    {text && <p className="wrap-anywhere">{text}</p>}
    {decision.latest && decision.roleFinding && <p>{decision.roleFinding}.</p>}
    {kinds.map(kind => <FindingGroup key={kind} title={CAUSES[kind]} hidden={CAUSES[kind] === STATES[state].text} texts={causes.filter(cause => cause.kind === kind).map(cause => cause.text)}>
      {kind === 'stale' && <p>Neue Leitungsentscheidung erforderlich.</p>}
    </FindingGroup>)}
    {noticeKinds.map(kind => <FindingGroup key={kind} title={NOTICES[kind]} texts={notices.filter(notice => notice.kind === kind).map(notice => notice.text)}>
      {kind === 'file-changed' && <p>Eine geänderte Datei allein überholt die Entscheidung nicht.</p>}
    </FindingGroup>)}
  </section>;
}

const distinct = (values: readonly string[]) => [...new Set(values)];
const priorityText = (process: OrderProcess) => process.priorities.join(' / ') || '—';
const verbundText = (process: OrderProcess) => distinct(process.descriptions.map(row => row.verbundName)).sort((a, b) => a.localeCompare(b, 'de')).join(', ');

function Objectives({ process }: Readonly<{ process: OrderProcess }>) {
  return distinct(process.descriptions.map(objectivesLabel)).map(text => <Chip key={text} text={text} tone="neutral" />);
}

function ProcessChips({ process }: Readonly<{ process: OrderProcess }>) {
  const { priorities, priority, identity, descriptions } = process;
  return <>
    {priorities.length > 1 && <Chip text="Priorität weicht ab" tone="error" />}
    {priorities.length < 2 && priority === null && <Chip text="Priorität fehlt" tone="warning" />}
    {identity.conflict && <Chip text="Identitätskonflikt" tone="error" />}
    {[...new Set(descriptions.map(row => row.approval))].map(state => <Chip key={state} {...APPROVALS[state]} />)}
  </>;
}

function ProcessTable({ processes }: Readonly<{ processes: readonly OrderProcess[] }>) {
  return <table aria-label={LIST_NAME} className="w-full border-collapse text-sm">
    <thead className="border-b border-[var(--color-border-default)] bg-[var(--color-surface-subtle)]">
      <tr>{['Priorität', 'Prozess', 'Verbund', 'Schutzziele', 'Freigabe der Beschreibung'].map(title => <th key={title} scope="col" className={TH}>{title}</th>)}</tr>
    </thead>
    <tbody className="divide-y divide-[var(--color-border-subtle)]">
      {processes.map(process => <tr key={process.uuid}>
        <td className={`${TD} font-mono tabular-nums`}>{priorityText(process)}</td>
        <th scope="row" className={`${TD} text-left font-semibold wrap-anywhere`}>{process.name}</th>
        <td className={`${TD} wrap-anywhere`}>{verbundText(process)}</td>
        <td className={TD}><span className="flex flex-wrap gap-1.5"><Objectives process={process} /></span></td>
        <td className={TD}><span className="flex flex-wrap gap-1.5"><ProcessChips process={process} /></span></td>
      </tr>)}
    </tbody>
  </table>;
}

function ProcessCards({ processes }: Readonly<{ processes: readonly OrderProcess[] }>) {
  return <ul aria-label={LIST_NAME} className="space-y-3">
    {processes.map(process => <li key={process.uuid} className="space-y-1.5 rounded-md border border-[var(--color-border-default)] p-3 text-sm">
      <p className="font-semibold wrap-anywhere"><span className="font-mono tabular-nums">{priorityText(process)}</span> · {process.name}</p>
      <p className="text-[var(--color-text-secondary)] wrap-anywhere">{verbundText(process)}</p>
      <p className="flex flex-wrap gap-1.5"><Objectives process={process} /><ProcessChips process={process} /></p>
    </li>)}
  </ul>;
}

function OrderContent({ order }: Readonly<{ order: ProcessOrder }>) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  return <>
    <StartRecommendation />
    <OrderFindings order={order} />
    {order.processes.length > 0 && (desktop
      ? <div className="overflow-hidden rounded-md border border-[var(--color-border-default)]"><ProcessTable processes={order.processes} /></div>
      : <ProcessCards processes={order.processes} />)}
    <p className="text-xs text-[var(--color-text-secondary)]">
      Diese Ansicht bereitet die Entscheidung der Institutionsleitung vor und zeigt ihren Stand. Sie belegt nicht, dass alle Geschäftsprozesse der Institution erfasst sind.
    </p>
  </>;
}

function OrderOverview({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const { verbuende } = useWorkspace();
  const { order, reload } = useProcessOrder(scope);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const members = verbuende?.filter(row => row.scopeId === scope.scopeId).length ?? 0;
  const ready = typeof order === 'object';
  return <>
    <PageTitle title={PAGE_TITLES.scopeOrder} />
    <div className="mx-auto w-full max-w-screen-2xl space-y-3 p-4 desktop:px-7 desktop:py-6">
      <Link to={buildScopeUrl(scope.scopeId)} className={`inline-flex min-h-touch items-center gap-1 rounded text-sm font-semibold catalog-link-color desktop:min-h-0 ${FOCUS_RING}`}>
        <span aria-hidden="true">‹</span> <span className="wrap-anywhere">{scope.name}</span>
      </Link>
      <WorkspaceNotices />
      <div className="rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)]">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--color-border-default)] px-4 py-3">
          <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">{PAGE_TITLES.scopeOrder}</h1>
          {ready && <p className="text-xs tabular-nums text-[var(--color-text-secondary)]">
            {plural(order.processes.length, 'Prozess', 'Prozesse')} · {plural(members, 'Verbund', 'Verbünde')}
          </p>}
          {ready && <p className="flex w-full items-center gap-2 text-xs font-semibold text-[var(--color-text-secondary)] sm:ml-auto sm:w-auto">
            <span className="uppercase tracking-wide">Gesamtreihenfolge</span> <Chip {...STATES[order.state]} />
          </p>}
        </header>
        <div className="space-y-3 p-3 sm:p-4">
          {order === 'loading' && <output className="block text-sm text-[var(--color-text-secondary)]">Reihenfolge wird geladen…</output>}
          {order === 'failed' && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-danger-text)]">
            <p>Die Reihenfolge konnte nicht gelesen werden.</p>
            <Button variant="secondary" className={ROW_BUTTON} onClick={reload}>Erneut lesen</Button>
          </div>}
          {ready && <OrderContent order={order} />}
        </div>
      </div>
    </div>
  </>;
}

/** Reihenfolge der Geschäftsprozesse über alle Verbünde eines Anwendungsbereichs (GSPP-686, Ansichten 2, 3 und 5). */
export function OrderOverviewPage() {
  const { scopeId } = useParams();
  const { status, scopes, scopesFailed } = useWorkspace();
  if (!isLocalIdentity(scopeId)) return <WorkspaceStatePage state="scope-not-found" />;
  if (status === 'unavailable' || scopesFailed) return <WorkspaceStatePage state="scope-failed" />;
  if (scopes === null) return <WorkspaceStatePage state="scope-loading" />;
  const scope = scopes.find(entry => entry.scopeId === scopeId);
  return scope ? <OrderOverview key={scopeId} scope={scope} /> : <WorkspaceStatePage state="scope-not-found" />;
}
