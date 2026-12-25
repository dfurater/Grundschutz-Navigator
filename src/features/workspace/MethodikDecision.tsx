import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { Button } from '@/components/Button';
import { IconChevronDown, IconChevronRight } from '@/components/icons';
import { sameSubject, type LocalSubject, type MethodikDecision, type MethodikResult, type MethodikStand } from '@/domain/methodikDecision';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import {
  CONFLICT, DecisionDialog, FACTS, LINK, MODES, NOTE, Row, TERM, day, decisionDay, decisionRoles, type DecisionTexts, type Mode, type Obstacle,
} from '@/features/workspace/MethodikDecisionDialog';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { foundationOptionLabel } from '@/features/workspace/ScopeFoundationsSummary';
import { shortHash } from '@/features/workspace/ssp/SspProcessApproval';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { useWorkspace } from '@/hooks/useWorkspace';

const CELL = 'px-3 py-2 text-left align-top';

const TONES = {
  neutral: 'border-[var(--color-border-strong)] bg-[var(--color-surface-base)] text-[var(--color-text-primary)]',
  muted: 'border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]',
  complete: 'border-[var(--color-success)] bg-[var(--color-success-surface)] text-[var(--color-success-text)]',
  open: 'border-[var(--color-warning)] bg-[var(--color-surface-base)] text-[var(--color-warning-text)]',
  error: 'border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] text-[var(--color-danger-text)]',
} as const;
const STATES = {
  none: ['Freigabe fehlt', 'neutral'],
  approved: ['Freigegeben', 'complete'],
  stale: ['Überholt', 'open'],
  withdrawn: ['Zurückgenommen', 'neutral'],
  conflict: ['Konflikt', 'error'],
  blocked: ['Freigabe nicht möglich', 'muted'],
} as const;
const READING = 'Freigabestand wird gelesen…';
const NO_ROLE = 'Keine Rolle in den Gemeinsamen Grundlagen erfasst.';
const LOCKED = 'Schreibsperre: Änderungen sind gesperrt; Lesen und Sichern bleiben möglich.';

function Chip({ text, tone }: Readonly<{ text: string; tone: keyof typeof TONES }>) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium leading-4 ${TONES[tone]}`}>{text}</span>;
}

/** Freigabestand eines Gegenstands; liest nach jedem Bestandslauf, auch aus einem anderen Tab, und zum Tageswechsel neu. */
function useMethodikStand(subject: LocalSubject) {
  const { scopes, verbuende, analysisRevision, readMethodikStand } = useWorkspace();
  const today = useReviewDay();
  const identity = JSON.stringify(subject);
  const target = useMemo(() => JSON.parse(identity) as LocalSubject, [identity]);
  // Wozu eine Lesung gehört: Gegenstand, Prüftag (eine gestern gültige Freigabe erscheint nach Mitternacht erst nach neuer Bewertung)
  // und Bestandslauf (auch ein gelöschtes Belegziel ändert die Bewertung, schreibt aber `savedAt` nicht fort).
  const pass = useMemo(() => ({ target, today, scopes, verbuende, analysisRevision }), [target, today, scopes, verbuende, analysisRevision]);
  const currentPass = useRef(pass);
  useLayoutEffect(() => { currentPass.current = pass; }, [pass]);
  const [read, setRead] = useState<{ pass: typeof pass; stand: MethodikStand | null }>();
  const runs = useRef<{ started: number; applied: number; stand?: MethodikStand }>({ started: 0, applied: 0 });
  const refresh = useCallback(async () => {
    let run: number;
    let started: typeof pass;
    let result: Awaited<ReturnType<typeof readMethodikStand>>;
    // Wechselt während der Lesung, wozu sie gehört, zählt erst die passende Lesung, ohne Zwischenanzeige; Ansicht und Dialog erhalten nie eine frühere.
    do {
      run = ++runs.current.started;
      started = currentPass.current;
      result = await readMethodikStand(started.target, started.today);
    } while (started !== currentPass.current);
    // Eine ältere Lesung überschreibt nie eine jüngere; der Dialog erhält dann ebenfalls die jüngere.
    if (run > runs.current.applied) {
      runs.current = { ...runs.current, applied: run, stand: result.ok ? result.value : undefined };
      setRead({ pass: started, stand: result.ok ? result.value : null });
    }
    return runs.current.stand;
  }, [readMethodikStand]);
  useEffect(() => { void refresh(); }, [refresh, pass]);
  const stand = read?.pass.target === target && read.pass.today === today ? read.stand : undefined;
  return { stand, outdated: Boolean(stand) && read?.pass !== pass, refresh, today };
}

/** Ursachen in Anzeigeform; `missing` nennt eine fehlende Vorbedingung des Gegenstands. */
function decisionView({ result, scope }: MethodikStand, missing: string | undefined) {
  const { state, latest } = result;
  if (state === 'none') {
    const blocked = missing ?? (decisionRoles(scope).length ? undefined : NO_ROLE);
    return { chip: blocked ? 'blocked' : 'none', causes: blocked ? [blocked] : [] } as const;
  }
  if (state === 'conflict') return { chip: state, causes: result.causes.map(cause => `${cause}.`) } as const;
  if (state !== 'stale') return { chip: state, causes: [] } as const;
  return { chip: state, causes: result.causes.map(cause => cause === 'Geltung abgelaufen' && latest?.validUntil
    ? `Geltung abgelaufen am ${day(latest.validUntil)}.` : 'Gebundener Stand weicht vom gespeicherten Stand ab.') } as const;
}

function StateChips({ stand, chip }: Readonly<{ stand: MethodikStand; chip: keyof typeof STATES }>) {
  const { state, roleFinding } = stand.result;
  const [text, tone] = STATES[chip];
  return <>
    <Chip text={text} tone={tone} />
    {roleFinding && state !== 'conflict' && <Chip text={roleFinding === 'Rolle nicht mehr in den Grundlagen' ? roleFinding : 'Rolle nicht Institutionsleitung'} tone="open" />}
  </>;
}

/** Kompakte Zeile für Karten und Listen: Zustand, Ursache, Datum, Rolle und Partei der letzten Entscheidung. */
export function MethodikDecisionLine({ subject, missing }: Readonly<{ subject: LocalSubject; missing?: Obstacle }>) {
  const { stand, outdated } = useMethodikStand(subject);
  if (!stand || outdated) return <span className={TERM}>{stand === null ? 'Freigabestand nicht lesbar' : READING}</span>;
  const { chip, causes } = decisionView(stand, missing?.(stand.scope));
  const { state, latest } = stand.result;
  const short = state === 'stale' ? causes.map(cause => cause.startsWith('Geltung') ? 'Geltung abgelaufen' : 'weicht ab') : causes;
  const last = latest && state !== 'conflict'
    ? [`${latest.decision === 'approved' ? 'freigegeben' : 'zurückgenommen'} ${decisionDay(latest.decidedAt)}`, latest.role.title, latest.party] : [];
  return <><StateChips stand={stand} chip={chip} /><span className="min-w-0 tabular-nums wrap-anywhere">{[...short, ...last].join(' · ')}</span></>;
}

function DecisionRows({ result, summary }: Readonly<{ result: MethodikResult; summary?: string }>) {
  const { state, latest, current } = result;
  if (!latest || state === 'conflict') return null;
  const text = MODES[latest.decision];
  return <>
    <Row term={text.date}><span className="tabular-nums">{decisionDay(latest.decidedAt)}</span></Row>
    <Row term="Rolle"><span>{latest.role.title}{!result.roleFinding && <span className={NOTE}> · Institutionsleitung</span>}</span></Row>
    <Row term="Partei">{latest.party}</Row>
    <Row term={text.reason}><span className="whitespace-pre-line">{latest.reason}</span></Row>
    {latest.decision === 'approved' && <>
      <Row term="Gilt bis">{latest.validUntil ? <span className="tabular-nums">{day(latest.validUntil)}</span> : <span className={TERM}>unbefristet</span>}</Row>
      <Row term="Gebundener Stand">
        <span className="font-mono text-xs">{shortHash(latest.boundHash)}</span>
        <span className={NOTE}>{latest.boundHash === current?.hash ? summary : <>heute: <span className="font-mono">…{current?.hash.slice(-4)}</span></>}</span>
      </Row>
    </>}
  </>;
}

function binding(row: MethodikDecision, current: MethodikResult['current'] | undefined): string {
  if (row.decision === 'withdrawn') return '–';
  if (current === undefined) return '…';
  return row.boundHash === current?.hash ? 'stimmt überein' : 'weicht ab';
}

/** Ein Rahmen ist nur dann ein Tabstopp, wenn er scrollt; am Desktop passt die Tabelle meist ganz hinein. */
function focusIfScrolling(frame: HTMLElement | null) {
  if (!frame) return undefined;
  const measure = () => {
    if (frame.scrollWidth > frame.clientWidth) frame.tabIndex = 0;
    else frame.removeAttribute('tabindex');
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(frame);
  if (frame.firstElementChild) observer.observe(frame.firstElementChild);
  return () => observer.disconnect();
}

/** Unveränderliche Ereignisfolge des Gegenstands, neueste zuerst. */
function History({ rows, current }: Readonly<{ rows: readonly MethodikDecision[]; current: MethodikResult['current'] | undefined }>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Icon = open ? IconChevronDown : IconChevronRight;
  return <div className="space-y-2">
    <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
      className={`inline-flex min-h-touch items-center gap-2 rounded text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] desktop:min-h-0 desktop:py-1 ${FOCUS_RING}`}>
      <Icon className="h-3.5 w-3.5" />Verlauf <span className="text-xs tabular-nums">{rows.length} {rows.length === 1 ? 'Eintrag' : 'Einträge'}</span>
    </button>
    {/* Auf schmalen Breiten scrollt nur die Tabelle; der Rahmen ist dafür per Tastatur erreichbar. */}
    {open && <section id={id} aria-label="Verlauf der Entscheidungen" ref={focusIfScrolling} className={`overflow-x-auto rounded-md border border-[var(--color-border-default)] ${FOCUS_RING}`}>
      <table className="w-full min-w-3xl text-sm">
        <thead className="bg-[var(--color-surface-subtle)] text-xs uppercase tracking-wide text-[var(--color-text-secondary)]">
          <tr>{['Nr.', 'Entscheidung', 'Datum', 'Rolle', 'Partei', 'Bindung heute', 'Begründung oder Anlass'].map(head => <th key={head} scope="col" className={`${CELL} font-semibold`}>{head}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border-subtle)]">
          {rows.toReversed().map(row => <tr key={row.decisionId}>
            <td className={`${CELL} tabular-nums`}>{row.sequence}</td>
            <td className={CELL}><Chip text={row.decision === 'approved' ? 'Freigabe' : 'Rücknahme'} tone="neutral" /></td>
            <td className={`${CELL} tabular-nums`}>{decisionDay(row.decidedAt)}</td>
            <td className={`${CELL} wrap-break-word`}>{row.role.title}</td>
            <td className={`${CELL} wrap-break-word`}>{row.party}</td>
            <td className={CELL}>{binding(row, current)}</td>
            <td className={`${CELL} whitespace-pre-line wrap-break-word`}>{row.reason}</td>
          </tr>)}
        </tbody>
      </table>
    </section>}
  </div>;
}

/** Betroffene Leitungsentscheidungen mit ihren Gegenständen, etwa „3 Leitungsentscheidungen zu Abgrenzung und Leitlinie“. */
export function deletedDecisions(decisions: readonly MethodikDecision[]): string {
  const subjects = new Set(decisions.map(({ subject }) => subject.kind === 'scope' ? 'Abgrenzung' : foundationOptionLabel('purpose', subject.kind)));
  return `${decisions.length} ${decisions.length === 1 ? 'Leitungsentscheidung' : 'Leitungsentscheidungen'} zu ${new Intl.ListFormat('de').format(subjects)}`;
}

const obstacle = (check: Obstacle | undefined, stand: MethodikStand | null | undefined) => stand ? check?.(stand.scope) : undefined;

interface Action {
  readonly mode: Mode;
  readonly label: string;
  readonly variant: 'primary' | 'secondary';
}

function decisionActions(state: MethodikResult['state']): readonly Action[] {
  const withdraw: Action = { mode: 'withdrawn', label: 'Freigabe zurücknehmen', variant: 'secondary' };
  if (state === 'approved') return [withdraw];
  if (state === 'stale') return [{ mode: 'approved', label: 'Erneut freigeben', variant: 'primary' }, withdraw];
  return [{ mode: 'approved', label: 'Freigabe dokumentieren', variant: 'primary' }];
}

/**
 * Freigabeblock genau eines lokalen Gegenstands mit Verlauf und den Dialogen für Freigabe und Rücknahme (GSPP-750).
 * Er schreibt ausschließlich über `appendMethodikDecision()`; Zustand und Ursachen stammen aus `evaluateMethodikDecision()`.
 */
export function MethodikDecisionPanel({ subject, title, texts, missing, unsaved, busy = false }: Readonly<{
  subject: LocalSubject;
  title: string;
  texts: DecisionTexts;
  /** Fehlende Vorbedingung des Gegenstands, etwa „Abgrenzung nicht erfasst.“; sperrt nur die Freigabe. */
  missing?: Obstacle;
  /** Warum die Ansicht den Gegenstand anders zeigt als gespeichert; eine Freigabe bindet nur den gespeicherten Stand. */
  unsaved?: Obstacle;
  /** Ein anderer Schreibvorgang derselben Ansicht läuft. */
  busy?: boolean;
}>) {
  const { writable } = useWorkspace();
  const { stand, outdated, refresh, today } = useMethodikStand(subject);
  const id = useId();
  const [dialog, setDialog] = useState<{ readonly mode: Mode; readonly stand: MethodikStand }>();
  const [done, setDone] = useState<{ readonly mode: Mode; readonly savedAt: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const actionRow = useRef<HTMLDivElement>(null);
  // Nach der Rückgabe des Fokus durch den Dialog: neue Hauptaktion, sonst die Überschrift, falls sie gesperrt ist.
  useLayoutEffect(() => { if (done) (actionRow.current?.querySelector<HTMLElement>('button:enabled') ?? heading.current)?.focus(); }, [done]);

  const absent = obstacle(missing, stand);
  const view = stand && decisionView(stand, absent);
  // Die Meldung gilt bis zur nächsten Änderung des Bereichs, auch wenn das Nachlesen scheitert.
  const message = done && (!stand || stand.scope.savedAt <= done.savedAt) ? MODES[done.mode].done : undefined;
  const rows = stand?.decisions.filter(row => sameSubject(row.subject, subject)) ?? [];
  const differs = obstacle(unsaved, stand);
  const actions = stand ? decisionActions(stand.result.state) : [];
  let lock: ReactNode;
  if (!writable) lock = LOCKED;
  else if (stand?.result.state === 'conflict') lock = CONFLICT;
  else if (stand && !decisionRoles(stand.scope).length) lock = <><span className="block desktop:inline">Die Rolle der entscheidenden Stelle wird aus den erfassten Rollen gewählt.</span> <Link to={buildScopeFoundationsUrl(subject.scopeId)} className={LINK}>Rollen erfassen<span aria-hidden="true">&nbsp;→</span></Link></>;
  const approval = actions.find(action => action.mode === 'approved');
  const reason = lock ?? (approval && !absent && differs ? `${approval.label}: ${differs}` : undefined);
  const disabled = (action: Action) => busy || lock !== undefined || (action.mode === 'approved' && (absent !== undefined || differs !== undefined));

  return <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4 text-sm">
    <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-base font-semibold leading-snug focus:outline-none">{title}</h2>
    <output className={message ? 'block font-semibold text-[var(--color-success-text)]' : 'sr-only'}>{message}</output>
    {!stand && <p className={TERM}>{stand === null ? 'Freigabestand nicht lesbar' : READING}</p>}
    {stand && view && <>
      {/* Während der neuen Lesung bleiben die Schaltflächen und damit der Fokus stehen; Schreiben vergleicht den Stand selbst. */}
      {outdated ? <p className={TERM}>{READING}</p> : <dl className={FACTS}>
        <Row term="Stand"><StateChips stand={stand} chip={view.chip} />{view.causes.length === 1 && <span>{view.causes[0]}</span>}</Row>
        {view.causes.length > 1 && <Row term="Ursachen"><ul className="list-disc pl-4">{view.causes.map(cause => <li key={cause}>{cause}</li>)}</ul></Row>}
        <DecisionRows result={stand.result} summary={texts.summary(stand)} />
      </dl>}
      <div ref={actionRow} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {actions.map(action => <Button key={action.mode} variant={action.variant} className={ROW_BUTTON} disabled={disabled(action)}
          aria-describedby={reason && disabled(action) ? `${id}-lock` : undefined}
          onClick={() => { setDone(undefined); setDialog({ mode: action.mode, stand }); }}>{action.label}…</Button>)}
      </div>
      {reason && <p id={`${id}-lock`} className={NOTE}>{reason}</p>}
      {rows.length > 0 && <History rows={rows} current={outdated ? undefined : stand.result.current} />}
    </>}
    <p className={NOTE}>Die Anwendung dokumentiert die erklärte Entscheidung der Institutionsleitung. Identität und Befugnis werden nicht geprüft.</p>
    {dialog && <DecisionDialog mode={dialog.mode} subject={subject} texts={texts} opened={dialog.stand} missing={missing} unsaved={unsaved}
      today={today} refresh={refresh}
      onClose={() => setDialog(undefined)}
      onDone={async savedAt => {
        await refresh();
        setDialog(undefined);
        setDone({ mode: dialog.mode, savedAt });
      }} />}
  </section>;
}
