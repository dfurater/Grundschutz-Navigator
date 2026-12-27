import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import type { OrderCause, OrderNotice, ProcessOrder, ProcessOrderState } from '@/domain/sspProcessOrder';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING, UuidText } from '@/features/workspace/DocumentMarks';
import { OrderApproval } from '@/features/workspace/OrderApproval';
import { Chip, ProcessList, StartDeviation, type Tone } from '@/features/workspace/OrderPresentation';
import { plural } from '@/features/workspace/RestoreSheetParts';
import { StartRecommendation } from '@/features/workspace/StartRecommendation';
import { useProcessOrder } from '@/features/workspace/useProcessOrder';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { useWorkspace } from '@/hooks/useWorkspace';

const STATES: Readonly<Record<ProcessOrderState, { readonly text: string; readonly tone: Tone }>> = {
  open: { text: 'Offen', tone: 'neutral' },
  documented: { text: 'Dokumentiert', tone: 'neutral' },
  approved: { text: 'Freigegeben', tone: 'complete' },
  stale: { text: 'Überholt', tone: 'warning' },
  withdrawn: { text: 'Zurückgenommen', tone: 'neutral' },
  conflict: { text: 'Konflikt', tone: 'error' },
};
const CAUSES: Readonly<Record<OrderCause['kind'], string>> = { conflict: 'Konflikt', withdrawn: 'Zurückgenommen', stale: 'Freigabe überholt', open: 'Offen' };
const NOTICES: Readonly<Record<OrderNotice['kind'], string>> = { 'file-changed': 'Datei geändert', 'document-missing': 'Dokument fehlt' };

function FindingGroup({ title, hidden = false, texts, children }: Readonly<{ title: string; hidden?: boolean; texts: readonly string[]; children?: ReactNode }>) {
  const id = useId();
  return <section aria-labelledby={id} className="space-y-1">
    <p id={id} className={hidden ? 'sr-only' : 'font-semibold'}>{title}</p>
    <ul className="list-disc space-y-0.5 pl-5 wrap-anywhere">{[...new Set(texts)].map(text => <li key={text}><UuidText text={text} /></li>)}</ul>
    {children}
  </section>;
}

const BOX_TONES: Readonly<Record<'conflict' | 'open' | 'notice', string>> = {
  conflict: 'border-status-muss-border bg-status-muss-bg text-status-muss-text',
  open: 'border-status-soll-border bg-status-soll-bg text-status-soll-text',
  notice: 'border-[var(--color-border-default)] bg-[var(--color-surface-subtle)]',
};

/**
 * Ursachen, die eine Freigabe verhindern, und Hinweise auf Datei und Dokument. Zustand und Änderungen der Entscheidung zeigt der Freigabeblock;
 * im Konflikt nennt er nur die Vorbedingung, dann stehen alle Ursachen hier.
 */
function OrderFindings({ order }: Readonly<{ order: ProcessOrder }>) {
  const { state, notices } = order;
  const causes = state === 'conflict' ? order.causes : order.causes.filter(cause => cause.kind === 'open');
  if (!causes.length && !notices.length) return null;
  const blocking = state === 'conflict' ? 'conflict' : 'open';
  const tone = causes.length ? blocking : 'notice';
  const kinds = [...new Set(causes.map(cause => cause.kind))];
  const noticeKinds = [...new Set(notices.map(notice => notice.kind))];
  return <section aria-label="Zustand und Ursachen" className={`space-y-3 rounded-md border p-3 text-sm ${BOX_TONES[tone]}`}>
    {tone !== 'notice' && <p className="flex flex-wrap items-center gap-2 font-semibold">{STATES[tone].text}
      <Chip text={plural(new Set(causes.map(cause => cause.text)).size, 'Ursache', 'Ursachen')} tone={tone === 'open' ? 'warning' : 'error'} />
    </p>}
    {kinds.map(kind => <FindingGroup key={kind} title={CAUSES[kind]} hidden={kind === tone} texts={causes.filter(cause => cause.kind === kind).map(cause => cause.text)} />)}
    {noticeKinds.map(kind => <FindingGroup key={kind} title={NOTICES[kind]} texts={notices.filter(notice => notice.kind === kind).map(notice => notice.text)}>
      {kind === 'file-changed' && <p>Eine geänderte Datei allein überholt die Entscheidung nicht.</p>}
    </FindingGroup>)}
  </section>;
}

function OrderContent({ order }: Readonly<{ order: ProcessOrder }>) {
  return <>
    <StartRecommendation />
    <StartDeviation order={order} />
    <OrderFindings order={order} />
    {order.processes.length > 0 && <ProcessList order={order} />}
  </>;
}

function OrderOverview({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const { order, members, reload } = useProcessOrder(scope);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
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
      <OrderApproval scopeId={scope.scopeId} />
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
