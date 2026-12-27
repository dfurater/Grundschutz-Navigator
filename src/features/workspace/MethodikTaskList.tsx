import { useEffect, useRef, useState, type FocusEvent, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { buildScopeFoundationsUrl, buildScopeOrderUrl, buildScopeUrl, buildStationUrl, buildWorkspaceDocumentUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import { summarize, type MethodikStep, type MethodikTask, type TaskState, type TaskTarget } from '@/features/workspace/methodikTasks';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { PackageChip } from '@/features/workspace/RequirementPackageState';
import { EvidenceStateChip, ScopeStatusChip } from '@/features/workspace/ScopeEvidence';
import { useMethodikSteps } from '@/features/workspace/useMethodikSteps';
import { TASK_ARRIVAL_STATE } from '@/features/workspace/useTaskArrival';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundView } from '@/state/workspaceVerbundView';

const VISIBLE_TASKS = 3;
const FIRST_STEP: ReadonlySet<number> = new Set([0]);
const META = 'text-xs tabular-nums leading-5 text-[var(--color-text-secondary)] wrap-anywhere';
const ACTION = `inline-flex min-h-touch items-center rounded text-left text-sm font-semibold text-[var(--color-accent-default)] hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:no-underline desktop:min-h-0 ${FOCUS_RING}`;
const ROW = 'grid gap-x-4 gap-y-1 border-t border-[var(--color-border-subtle)] py-2.5 md:grid-cols-[9.5rem_minmax(0,1fr)_auto] md:items-start';

/** Zustand als Wort in den Zeilen hinter den Einzelzeilen; dieselben Wörter tragen die Chips. */
const STATE_WORDS: Readonly<Record<TaskState, string>> = {
  missing: 'Fehlt', open: 'Offen', complete: 'Erfasst', stale: 'Überholt', external: 'Extern referenziert', unresolved: 'Nicht auflösbar', conflict: 'Widerspruch', withdrawn: 'Zurückgenommen',
};

const MORE = 'flex flex-wrap items-center justify-between gap-x-4 border-t border-[var(--color-border-subtle)] py-2';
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

function TaskAction({ id, name, target, verbundId, scopeId, onRemember, onMembership, onPick }: Readonly<{
  id: string; name?: string; target: TaskTarget; verbundId: string; scopeId: string | undefined;
  onRemember: () => void; onMembership: Trigger; onPick: Trigger;
}>) {
  const { writable, scopes, scopesFailed, verbuende } = useWorkspace();
  const label = name ? `${target.label}, ${name}` : target.label;
  if (target.kind === 'assign' || target.kind === 'package') {
    const assign = target.kind === 'assign';
    const locked = !writable || (assign && (scopesFailed || !scopes || !verbuende));
    return <button type="button" aria-label={label} disabled={locked} className={ACTION}
      onClick={event => (assign ? onMembership : onPick)(event.currentTarget)}>{target.label}</button>;
  }
  const leave = (event: MouseEvent) => {
    // Ein neuer Tab oder ein neues Fenster verlässt diese Ansicht nicht.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onRemember();
  };
  return <Link id={id} onFocus={onRemember} to={targetUrl(target, verbundId, scopeId)} state={target.kind === 'foundations' ? { fromVerbund: verbundId, focusItem: target.focusItem } : TASK_ARRIVAL_STATE}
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

function summaryFacts(task: MethodikTask): string {
  return [STATE_WORDS[task.state], task.subject, task.source, `Zuständig: ${task.responsibility ?? 'nicht erfasst'}`, task.missing.length > 0 && `Fehlt: ${task.missing.join(', ')}`,
    ...(task.decision ?? []), task.bound && `Gebundener Stand: ${task.bound}`, task.target && task.gap].filter(Boolean).join(' · ');
}

function StepPanel({ step, index, view, scopeId, open, onToggle, onMembership, onPick }: Readonly<{
  step: MethodikStep; index: number; view: VerbundView; scopeId: string | undefined; open: boolean;
  onToggle: (open: boolean) => void; onMembership: Trigger; onPick: Trigger;
}>) {
  const { taskView } = useWorkspace();
  const { verbundId } = view.verbund;
  const { shown, more } = summarize([...step.tasks, ...step.settled], VISIBLE_TASKS);
  const { empty } = step;
  const lead = empty ? empty.text : step.tasks.slice(0, 2).map(task => task.title).join(' · ') || 'Keine offene Aufgabe erkannt';
  const remember = (taskId?: string) => { taskView.returnTo.set(verbundId, { taskId, step: index }); };
  const action = (id: string, name: string | undefined, target: TaskTarget) => <TaskAction id={`aufgabe-${id}`} name={name} target={target} verbundId={verbundId} scopeId={scopeId}
    onRemember={() => remember(id)} onMembership={onMembership} onPick={onPick} />;
  return (
    <li>
      <details open={open} onToggle={event => onToggle(event.currentTarget.open)} className="group">
        <summary id={`schritt-${index}`} onFocus={() => remember()} className={`grid min-h-touch cursor-pointer list-none grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-4 py-3 hover:bg-[var(--color-surface-subtle)] [&::-webkit-details-marker]:hidden ${FOCUS_RING} focus-visible:ring-inset focus-visible:ring-offset-0`}>
          <span aria-hidden="true" className="text-[var(--color-text-muted)] transition-[rotate] group-open:rotate-90">›</span>
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">{index + 1} · {step.title}</h3>
          {empty ? <EmptyChip /> : <span className="text-xs font-semibold tabular-nums">{step.tasks.length} offen</span>}
          <span className={`${META} col-start-2 col-end-4`}>{lead}</span>
        </summary>
        <ul className="px-4 pb-3 md:pl-10">
          {empty && <li className={ROW}>
            <span><EmptyChip /></span>
            <p className={META}>{empty.text}</p>
            {action(`leer-${index}`, step.title, empty.target)}
          </li>}
          {shown.map(task => (
            <li key={task.id} className={ROW}>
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
          {more.map(row => 'id' in row ? (
            <li key={row.id} className={MORE}>{row.target ? action(`${index}-${row.id}`, undefined, row.target) : <p className="text-sm tabular-nums text-[var(--color-text-primary)] wrap-anywhere">{row.text}</p>}</li>
          ) : (
            <li key={row.task.id} className={MORE}>
              <div className="min-w-0">
                <p className="text-sm tabular-nums text-[var(--color-text-primary)] wrap-anywhere">{row.task.title}</p>
                <p className={META}>{summaryFacts(row.task)}</p>
              </div>
              {row.task.target ? action(row.task.id, row.task.title, row.task.target) : <span className={META}>{row.task.gap}</span>}
            </li>
          ))}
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
  const ready = steps !== null;
  // Element, das beim ersten Aufbau den Fokus hat, etwa der Link, der hierher zurückführt.
  const origin = useRef<Element | null>(null);
  useEffect(() => { origin.current = document.activeElement; }, []);
  useEffect(() => {
    if (!ready) return;
    const returnTo = taskView.returnTo.get(verbundId);
    // Wer zwischendurch einen anderen Verbund öffnet, kehrt nicht mehr zurück; dessen Ziele verfallen.
    taskView.returnTo.clear();
    const { activeElement } = document;
    const free = activeElement?.tagName === 'BODY' || activeElement === origin.current;
    origin.current = null;
    // Ein inzwischen gewähltes Element behält den Fokus, bei der Rückkehr wie bei jeder neuen Lesung.
    if (!returnTo || !free) return;
    // Das Ziel bleibt bis zum Verlassen gemerkt, damit auch die nächste Lesung den Fokus erhält.
    taskView.returnTo.set(verbundId, returnTo);
    // Ist die Aufgabe erledigt, bleibt ihr Prozessschritt das nächste Ziel.
    const task = returnTo.taskId === undefined ? null : document.getElementById(`aufgabe-${returnTo.taskId}`);
    (task ?? document.getElementById(`schritt-${returnTo.step}`))?.focus();
  }, [ready, taskView, verbundId]);
  const forget = (event: FocusEvent) => {
    // Verliert nur das Fenster den Fokus, bleibt das Element aktiv und das Ziel gemerkt.
    if (document.activeElement !== event.target) taskView.returnTo.delete(verbundId);
  };
  const toggle = (index: number, next: boolean) => {
    const value = new Set(open);
    if (next) value.add(index);
    else value.delete(index);
    taskView.open.set(verbundId, value);
    setOpen(value);
  };
  const total = steps?.reduce((sum, step) => sum + (step.empty ? 0 : step.tasks.length), 0);
  return (
    <section aria-labelledby="verbund-aufgaben" onBlur={forget} className="space-y-3">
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
