import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { buildScopeFoundationsUrl, buildScopeOrderUrl, buildScopeUrl, buildStationUrl, buildWorkspaceDocumentUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import type { MethodikStep, MethodikTask, TaskState, TaskTarget } from '@/features/workspace/methodikTasks';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { PackageChip } from '@/features/workspace/RequirementPackageState';
import { EvidenceStateChip, ScopeStatusChip } from '@/features/workspace/ScopeEvidence';
import { useMethodikSteps } from '@/features/workspace/useMethodikSteps';
import { TASK_ARRIVAL_STATE } from '@/features/workspace/useTaskArrival';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundView } from '@/state/workspaceVerbundView';

const VISIBLE_TASKS = 3;
/** Obergrenze je Aufklappen: Ein importiertes SSP kann sehr viele Prozesse tragen, und jede Zeile kostet DOM-Aufbau. */
const REVEAL_TASKS = 100;
const FIRST_STEP: ReadonlySet<number> = new Set([0]);
const META = 'text-xs tabular-nums leading-5 text-[var(--color-text-secondary)] wrap-anywhere';
const ACTION = `inline-flex min-h-touch items-center rounded text-left text-sm font-semibold text-[var(--color-accent-default)] hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:no-underline desktop:min-h-0 ${FOCUS_RING}`;
const ROW = 'grid gap-x-4 gap-y-1 border-t border-[var(--color-border-subtle)] py-2.5 md:grid-cols-[9.5rem_minmax(0,1fr)_auto] md:items-start';

type Trigger = (trigger: HTMLButtonElement) => void;

function TaskChip({ state }: Readonly<{ state: TaskState }>) {
  if (state === 'missing') return <ScopeStatusChip kind="missing" />;
  if (state === 'withdrawn') return <PackageChip>Zurückgenommen</PackageChip>;
  return <EvidenceStateChip label={state} />;
}

function EmptyChip() {
  return <span className="inline-flex items-center whitespace-nowrap rounded border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-xs font-medium leading-4 text-[var(--color-text-secondary)]">Keine Daten</span>;
}

function targetUrl(target: TaskTarget, verbundId: string, scopeId: string | undefined): string {
  switch (target.kind) {
    case 'station': return buildStationUrl(verbundId, target.station);
    case 'document': return buildWorkspaceDocumentUrl(verbundId, target.localId);
    case 'scope': return scopeId ? buildScopeUrl(scopeId) : buildWorkspaceIndexUrl();
    case 'order': return scopeId ? buildScopeOrderUrl(scopeId) : buildWorkspaceIndexUrl();
    case 'foundations': return scopeId ? buildScopeFoundationsUrl(scopeId) : buildWorkspaceIndexUrl();
    default: return buildWorkspaceIndexUrl();
  }
}

function TaskAction({ id, name, target, verbundId, scopeId, onLeave, onMembership, onPick }: Readonly<{
  id: string; name: string; target: TaskTarget; verbundId: string; scopeId: string | undefined;
  onLeave: () => void; onMembership: Trigger; onPick: Trigger;
}>) {
  const { writable, scopes, scopesFailed, verbuende } = useWorkspace();
  const label = `${target.label}, ${name}`;
  if (target.kind === 'assign' || target.kind === 'package') {
    const assign = target.kind === 'assign';
    const locked = !writable || (assign && (scopesFailed || !scopes || !verbuende));
    return <button type="button" aria-label={label} disabled={locked} className={ACTION}
      onClick={event => (assign ? onMembership : onPick)(event.currentTarget)}>{target.label}</button>;
  }
  const leave = (event: MouseEvent) => {
    // Ein neuer Tab oder ein neues Fenster verlässt diese Ansicht nicht.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onLeave();
  };
  return <Link id={id} to={targetUrl(target, verbundId, scopeId)} state={target.kind === 'foundations' ? { fromVerbund: verbundId, focusItem: target.focusItem } : TASK_ARRIVAL_STATE}
    aria-label={label} onClick={leave} className={ACTION}>
    <span>{target.label}<span aria-hidden="true">&nbsp;→</span></span>
  </Link>;
}

function TaskFacts({ task }: Readonly<{ task: MethodikTask }>) {
  return <>
    <p className={META}>{[task.subject, task.source].filter(Boolean).join(' · ')}</p>
    <p className={META}>Zuständig: {task.responsibility ?? 'nicht erfasst'}</p>
    {task.missing.length > 0 && <p className={META}>Fehlt: {task.missing.join(', ')}</p>}
    {task.decision && <p className={META}>{task.decision.join(' · ')}</p>}
    {task.covers && <p className={META}>Aktueller Umfang: {task.covers}</p>}
    {task.bound && <p className={META}>Gebundener Stand: <span className="font-mono">{task.bound}</span></p>}
  </>;
}

function StepPanel({ step, index, view, scopeId, open, onToggle, onMembership, onPick }: Readonly<{
  step: MethodikStep; index: number; view: VerbundView; scopeId: string | undefined; open: boolean;
  onToggle: (open: boolean) => void; onMembership: Trigger; onPick: Trigger;
}>) {
  const { taskView } = useWorkspace();
  const { verbundId } = view.verbund;
  const rows = [...step.tasks, ...step.settled];
  const [limit, setLimit] = useState(() => {
    const returnTo = taskView.returnTo.get(verbundId);
    if (returnTo?.step !== index) return VISIBLE_TASKS;
    // Neue Aufgaben davor dürfen die Ausgangsaufgabe nicht verdecken; weiter als ein Aufklappen wächst die Liste dafür nicht.
    const needed = rows.findIndex(task => task.id === returnTo.taskId) + 1;
    return needed > returnTo.limit + REVEAL_TASKS ? returnTo.limit : Math.max(returnTo.limit, needed);
  });
  const list = useRef<HTMLUListElement>(null);
  // Position des ersten neu gezeigten Eintrags; er erhält den Fokus.
  const [revealed, setRevealed] = useState<number>();
  useLayoutEffect(() => {
    if (revealed !== undefined) list.current?.querySelector<HTMLElement>('[data-first-revealed]')?.focus();
  }, [revealed]);
  const shown = rows.slice(0, limit);
  const more = rows.length - shown.length > REVEAL_TASKS ? `${REVEAL_TASKS} weitere Aufgaben anzeigen` : `Alle ${rows.length} Aufgaben anzeigen`;
  const { empty } = step;
  const lead = empty ? empty.text : step.tasks.slice(0, 2).map(task => task.title).join(' · ') || 'Keine offene Aufgabe erkannt';
  const action = (id: string, name: string, target: TaskTarget) => <TaskAction id={`aufgabe-${id}`} name={name} target={target} verbundId={verbundId} scopeId={scopeId}
    onLeave={() => { taskView.returnTo.set(verbundId, { taskId: id, step: index, limit }); }} onMembership={onMembership} onPick={onPick} />;
  return (
    <li>
      <details open={open} onToggle={event => onToggle(event.currentTarget.open)} className="group">
        <summary id={`schritt-${index}`} className={`grid min-h-touch cursor-pointer list-none grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-4 py-3 hover:bg-[var(--color-surface-subtle)] [&::-webkit-details-marker]:hidden ${FOCUS_RING} focus-visible:ring-inset focus-visible:ring-offset-0`}>
          <span aria-hidden="true" className="text-[var(--color-text-muted)] transition-[rotate] group-open:rotate-90">›</span>
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">{index + 1} · {step.title}</h3>
          {empty ? <EmptyChip /> : <span className="text-xs font-semibold tabular-nums">{step.tasks.length} offen</span>}
          <span className={`${META} col-start-2 col-end-4`}>{lead}</span>
        </summary>
        <ul ref={list} className="px-4 pb-3 md:pl-10">
          {empty && <li className={ROW}>
            <span><EmptyChip /></span>
            <p className={META}>{empty.text}</p>
            {action(`leer-${index}`, step.title, empty.target)}
          </li>}
          {shown.map((task, position) => (
            <li key={task.id} className={`${ROW} ${FOCUS_RING}`} {...(position === revealed ? { 'data-first-revealed': true, tabIndex: -1 } : {})}>
              <span><TaskChip state={task.state} /></span>
              <div className="min-w-0">
                <p className="text-sm font-semibold tabular-nums text-[var(--color-text-primary)] wrap-anywhere">{task.title}</p>
                <TaskFacts task={task} />
              </div>
              <div className="flex flex-col items-start md:max-w-60 md:items-end">
                {task.target && action(task.id, task.title, task.target)}
                {task.gap && <span className={`${META} md:text-right`}>{task.gap}</span>}
              </div>
            </li>
          ))}
          {shown.length < rows.length && <li className="border-t border-[var(--color-border-subtle)] pt-2">
            <button type="button" aria-label={`${more}, ${step.title}`} className={`${ACTION} tabular-nums`}
              onClick={() => { setRevealed(shown.length); setLimit(shown.length + REVEAL_TASKS); }}>{more}</button>
          </li>}
        </ul>
      </details>
    </li>
  );
}

/** Abschnitt „Aufgaben“ der Verbund-Übersicht: fünf aufklappbare Prozessschritte vor den Stationen (GSPP-669, Ansichten 1 und 2). */
export function MethodikTaskList({ view, onMembership, onPick }: Readonly<{ view: VerbundView; onMembership: Trigger; onPick: Trigger }>) {
  const { verbuende, taskView } = useWorkspace();
  const { verbundId } = view.verbund;
  const steps = useMethodikSteps(view);
  const scopeId = (verbuende?.find(row => row.verbundId === verbundId) ?? view.verbund).scopeId;
  const [open, setOpen] = useState<ReadonlySet<number>>(() => taskView.open.get(verbundId) ?? FIRST_STEP);
  // Nur der erste Aufbau löst das Rückkehrziel ein; danach gesetzte Ziele gelten der nächsten Rückkehr.
  const ready = steps !== null;
  const arrived = useRef(false);
  useEffect(() => {
    if (!ready || arrived.current) return;
    arrived.current = true;
    const returnTo = taskView.returnTo.get(verbundId);
    // Wer zwischendurch einen anderen Verbund öffnet, kehrt nicht mehr zurück; alle Ziele verfallen.
    taskView.returnTo.clear();
    if (!returnTo) return;
    // Ist die Aufgabe erledigt, bleibt ihr Prozessschritt das nächste Ziel.
    (document.getElementById(`aufgabe-${returnTo.taskId}`) ?? document.getElementById(`schritt-${returnTo.step}`))?.focus();
  }, [ready, taskView, verbundId]);
  const toggle = (index: number, next: boolean) => {
    const value = new Set(open);
    if (next) value.add(index);
    else value.delete(index);
    taskView.open.set(verbundId, value);
    setOpen(value);
  };
  const total = steps?.reduce((sum, step) => sum + (step.empty ? 0 : step.tasks.length), 0);
  return (
    <section aria-labelledby="verbund-aufgaben" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="verbund-aufgaben" className="text-base font-semibold leading-snug">Aufgaben</h2>
        {total !== undefined && <span className="text-xs tabular-nums text-[var(--color-text-secondary)]">{total} offen</span>}
      </div>
      {steps ? (
        <ul className="divide-y divide-[var(--color-border-default)] overflow-hidden rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)]">
          {steps.map((step, index) => <StepPanel key={step.title} step={step} index={index} view={view} scopeId={scopeId}
            open={open.has(index)} onToggle={next => toggle(index, next)} onMembership={onMembership} onPick={onPick} />)}
        </ul>
      ) : <output className="block text-sm text-[var(--color-text-secondary)]">Aufgaben werden gelesen…</output>}
    </section>
  );
}
