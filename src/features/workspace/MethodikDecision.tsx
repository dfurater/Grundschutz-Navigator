import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Link, useLocation } from 'react-router';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { Button } from '@/components/Button';
import { IconChevronDown, IconChevronRight } from '@/components/icons';
import { sameSubject, type MethodikSubject, type MethodikDecision, type MethodikResult, type MethodikStand } from '@/domain/methodikDecision';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import {
  CONFLICT, DecisionDialog, FACTS, LINK, MODES, NOTE, Row, TERM, day, decisionDay, decisionRoles, type DecisionTexts, type Mode, type Obstacle,
} from '@/features/workspace/MethodikDecisionDialog';
import { reviewDay, useReviewDay } from '@/features/workspace/ScopeEvidence';
import { foundationOptionLabel } from '@/features/workspace/foundationOptionLabel';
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
export const READING = 'Freigabestand wird gelesen…';
export const UNREADABLE = 'Freigabestand nicht lesbar';
const NO_ROLE = 'Keine Rolle in den Gemeinsamen Grundlagen erfasst.';
const LOCKED = 'Schreibsperre: Änderungen sind gesperrt; Lesen und Sichern bleiben möglich.';

function Chip({ text, tone }: Readonly<{ text: string; tone: keyof typeof TONES }>) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium leading-4 ${TONES[tone]}`}>{text}</span>;
}

/** Freigabestand von Gegenständen; liest nach jedem Bestandslauf, auch aus einem anderen Tab, und zum Tageswechsel neu. */
export function useMethodikStands(subjects: readonly MethodikSubject[]) {
  const { scopes, verbuende, analysisRevision, readMethodikStand } = useWorkspace();
  const today = useReviewDay();
  const identity = JSON.stringify(subjects);
  const target = useMemo(() => JSON.parse(identity) as readonly MethodikSubject[], [identity]);
  // Wozu eine Lesung gehört: Gegenstand, Prüftag (eine gestern gültige Freigabe erscheint nach Mitternacht erst nach neuer Bewertung)
  // und Bestandslauf (auch ein gelöschtes Belegziel ändert die Bewertung, schreibt aber `savedAt` nicht fort).
  const pass = useMemo(() => ({ target, today, scopes, verbuende, analysisRevision }), [target, today, scopes, verbuende, analysisRevision]);
  const currentPass = useRef(pass);
  useLayoutEffect(() => { currentPass.current = pass; }, [pass]);
  const [read, setRead] = useState<{ pass: typeof pass; stands: readonly MethodikStand[] | null }>();
  const runs = useRef<{ started: number; applied: number; stands?: readonly MethodikStand[] }>({ started: 0, applied: 0 });
  const mounted = useRef(false);
  const refresh = useCallback(async () => {
    let run: number;
    let started: typeof pass;
    let results: Awaited<ReturnType<typeof readMethodikStand>>[];
    // Wechselt während der Lesung, wozu sie gehört, zählt erst die passende Lesung, ohne Zwischenanzeige; Ansicht und Dialog erhalten nie eine frühere.
    do {
      run = ++runs.current.started;
      started = currentPass.current;
      // Ohne Zeile erneuert niemand den Prüftag; der von der Seite gehaltene Dialog liest zum heutigen.
      const day = mounted.current ? started.today : reviewDay();
      results = await Promise.all(started.target.map(subject => readMethodikStand(subject, day)));
    } while (started !== currentPass.current);
    // Eine ältere Lesung überschreibt nie eine jüngere; der Dialog erhält dann ebenfalls die jüngere.
    // Auch nach dem Verlassen der Ansicht: Ein Dialog, den die Seite offen hält, liest über diese Zeile weiter.
    if (run > runs.current.applied) {
      const stands = results.flatMap(result => result.ok ? [result.value] : []);
      const complete = stands.length === results.length;
      runs.current = { ...runs.current, applied: run, stands: complete ? stands : undefined };
      if (mounted.current) setRead({ pass: started, stands: complete ? stands : null });
    }
    return runs.current.stands;
  }, [readMethodikStand]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { void refresh(); }, [refresh, pass]);
  const stands = read?.pass.target === target && read.pass.today === today ? read.stands : undefined;
  return { stands, outdated: Boolean(stands) && read?.pass !== pass, refresh, today };
}

function useMethodikStand(subject: MethodikSubject) {
  const { stands, refresh: refreshAll, ...rest } = useMethodikStands([subject]);
  const refresh = useCallback(async () => (await refreshAll())?.[0], [refreshAll]);
  return { ...rest, stand: stands === null ? null : stands?.[0], refresh };
}

/** Ursachen in Anzeigeform; `missing` nennt eine fehlende Vorbedingung des Gegenstands. */
function decisionView({ result, scope, order }: MethodikStand, missing: string | undefined) {
  const { state, latest } = result;
  if (state === 'none') {
    const blocked = missing ?? (decisionRoles(scope).length ? undefined : NO_ROLE);
    return { chip: blocked ? 'blocked' : 'none', causes: blocked ? [blocked] : [] } as const;
  }
  // Ohne Vorbedingung ist der Gegenstand nicht auflösbar; genannt wird, was fehlt, nicht ein Konflikt der Entscheidungen.
  if (missing && (!result.current || order?.state === 'conflict')) return { chip: 'blocked', causes: [missing] } as const;
  if (state === 'conflict') return { chip: state, causes: result.causes.map(cause => `${cause}.`) } as const;
  if (state !== 'stale') return { chip: state, causes: [] } as const;
  // Die Reihenfolge benennt jede Änderung selbst (`deriveProcessOrder()`).
  if (order) return { chip: state, causes: [...new Set(order.causes.filter(cause => cause.kind === 'stale').map(cause => cause.text))] } as const;
  return { chip: state, causes: result.causes.map(cause => cause === 'Geltung abgelaufen' && latest?.validUntil
    ? `Geltung abgelaufen am ${day(latest.validUntil)}.` : 'Gebundener Stand weicht vom gespeicherten Stand ab.') } as const;
}

export const roleFindingText = (finding: string) => finding === 'Rolle nicht mehr in den Grundlagen' ? finding : 'Rolle nicht Institutionsleitung';

function StateChips({ stand, chip }: Readonly<{ stand: MethodikStand; chip: keyof typeof STATES }>) {
  const { state, roleFinding } = stand.result;
  const [text, tone] = STATES[chip];
  return <>
    <Chip text={text} tone={tone} />
    {roleFinding && state !== 'conflict' && <Chip text={roleFindingText(roleFinding)} tone="open" />}
  </>;
}

/** Kompakte Zeile für Karten und Listen: Zustand, Ursache, Datum, Rolle und Partei der letzten Entscheidung. */
export function MethodikDecisionLine({ subject, missing }: Readonly<{ subject: MethodikSubject; missing?: Obstacle }>) {
  const { stand, outdated } = useMethodikStand(subject);
  if (!stand || outdated) return <span className={TERM}>{stand === null ? UNREADABLE : READING}</span>;
  const { chip, causes } = decisionView(stand, missing?.(stand.scope, stand));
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
  if (current === null) return '–';
  return row.boundHash === current.hash ? 'stimmt überein' : 'weicht ab';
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
export function History({ rows, current, initiallyOpen = false }: Readonly<{ rows: readonly MethodikDecision[]; current: MethodikResult['current'] | undefined; initiallyOpen?: boolean }>) {
  const [open, setOpen] = useState(initiallyOpen);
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

const obstacle = (check: Obstacle | undefined, stand: MethodikStand | null | undefined) => stand ? check?.(stand.scope, stand) : undefined;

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

interface DecisionProps {
  readonly subject: MethodikSubject;
  readonly title: string;
  readonly texts: DecisionTexts;
  /** Fehlende Vorbedingung des Gegenstands, etwa „Abgrenzung nicht erfasst.“; sperrt nur die Freigabe. */
  readonly missing?: Obstacle;
}

/**
 * Eine Seite mit Freigabezeilen hält deren offenen Dialog selbst. Entfernt ein anderer Tab den Gegenstand und damit seine Zeile,
 * bleiben Meldung und Eingaben stehen, bis die Person den Dialog schließt. Auch die Bestätigung gehört der Seite, nicht der Zeile. `visible`
 * steht beim Abschluss fest: nur wenn dieselbe Zeile genau diese Entscheidung schon zeigt, geht sie allein an assistive Technik.
 */
export interface HostedDecision {
  readonly dialog?: ReactNode;
  readonly notice?: { readonly text: string; readonly boundHash?: string; readonly visible: boolean };
}
export const DecisionDialogHost = createContext<Dispatch<SetStateAction<HostedDecision>> | undefined>(undefined);

/** Zustand, Sperren und Dialoge eines Gegenstands für Freigabeblock und Freigabezeile. */
function useDecision({ subject, texts, missing, unsaved, busy = false }: Omit<DecisionProps, 'title'> & Readonly<{ unsaved?: Obstacle; busy?: boolean }>) {
  const { writable } = useWorkspace();
  const location = useLocation();
  const { stand, outdated, refresh, today } = useMethodikStand(subject);
  const host = useContext(DecisionDialogHost);
  const [dialog, setDialog] = useState<{ readonly mode: Mode; readonly stand: MethodikStand }>();
  const [done, setDone] = useState<{ readonly mode: Mode; readonly savedAt: string; readonly hash?: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const actionRow = useRef<HTMLDivElement>(null);
  // Nach der Rückgabe des Fokus durch den Dialog: neue Hauptaktion, sonst die Überschrift, falls sie gesperrt ist.
  useLayoutEffect(() => { if (done) (actionRow.current?.querySelector<HTMLElement>('button:enabled') ?? heading.current)?.focus(); }, [done]);

  const absent = obstacle(missing, stand);
  const view = stand && decisionView(stand, absent);
  // Die Meldung gilt bis zur nächsten Änderung des Bereichs oder der Reihenfolge, auch wenn das Nachlesen scheitert oder die Freigabe schon abgelaufen ist. Einmal erledigt, erscheint sie nicht erneut.
  if (done && stand && (stand.scope.savedAt > done.savedAt || (stand.order && stand.result.current?.hash !== done.hash))) setDone(undefined);
  const message = done && MODES[done.mode].done;
  const rows = stand?.decisions.filter(row => sameSubject(row.subject, subject)) ?? [];
  const differs = obstacle(unsaved, stand);
  // „Freigabe nicht möglich“ bietet nur die gesperrte Freigabe an; frühere Entscheidungen stehen im Verlauf.
  const state = view?.chip === 'blocked' ? 'none' : stand?.result.state;
  const actions = state ? decisionActions(state) : [];
  let lock: ReactNode;
  if (!writable) lock = LOCKED;
  else if (view?.chip === 'conflict') lock = CONFLICT;
  else if (stand && !decisionRoles(stand.scope).length) lock = <><span className="block desktop:inline">Die Rolle der entscheidenden Stelle wird aus den erfassten Rollen gewählt.</span> <Link to={buildScopeFoundationsUrl(subject.scopeId)} state={{ ...location.state, focusItem: 'roles' }} className={LINK}>Rollen erfassen<span aria-hidden="true">&nbsp;→</span></Link></>;
  const approval = actions.find(action => action.mode === 'approved');
  // Als „Freigabe nicht möglich“ steht die fehlende Vorbedingung schon am Zustand.
  const hindrance = view?.chip === 'blocked' ? undefined : absent ?? differs;
  const reason = lock ?? (approval && hindrance && `${approval.label}: ${hindrance}`);
  const disabled = (action: Action) => busy || lock !== undefined || (action.mode === 'approved' && (absent !== undefined || differs !== undefined));
  const element = (mode: Mode, opened: MethodikStand, close: (notice?: HostedDecision['notice']) => void) => <DecisionDialog mode={mode} subject={subject} texts={texts} opened={opened} missing={missing} unsaved={unsaved}
    today={today} refresh={refresh}
    onClose={() => close()}
    onDone={async (saved, bound) => {
      const read = await refresh();
      const boundHash = [saved, bound.result.latest].find(row => row?.decision === 'approved')?.boundHash;
      const shown = heading.current && read?.result.state === mode && read.result.latest?.decisionId === saved.decisionId;
      close({ text: `${texts.label(bound)}: ${MODES[mode].done}`, boundHash, visible: !shown });
      setDone({ mode, savedAt: saved.recordedAt, hash: bound.result.current?.hash });
    }} />;
  const start = (mode: Mode) => {
    if (!stand) return;
    setDone(undefined);
    if (!host) { setDialog({ mode, stand }); return; }
    // Ein später Abschluss schließt nur den eigenen Dialog.
    const own: ReactNode = element(mode, stand, notice => host(current => ({ dialog: current.dialog === own ? undefined : current.dialog, notice: notice ?? current.notice })));
    host({ dialog: own });
  };
  return { stand, outdated, view, message, rows, actions, reason, disabled, start, heading, actionRow, dialog: dialog && element(dialog.mode, dialog.stand, () => setDialog(undefined)) };
}

/**
 * Freigabeblock genau eines lokalen Gegenstands mit Verlauf und den Dialogen für Freigabe und Rücknahme (GSPP-750).
 * Er schreibt ausschließlich über `appendMethodikDecision()`; Zustand und Ursachen stammen aus `evaluateMethodikDecision()`.
 */
export function MethodikDecisionPanel({ title, ...props }: DecisionProps & Readonly<{
  /** Warum die Ansicht den Gegenstand anders zeigt als gespeichert; eine Freigabe bindet nur den gespeicherten Stand. */
  unsaved?: Obstacle;
  /** Ein anderer Schreibvorgang derselben Ansicht läuft. */
  busy?: boolean;
}>) {
  const id = useId();
  const { stand, outdated, view, message, rows, actions, reason, disabled, start, heading, actionRow, dialog } = useDecision(props);

  return <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4 text-sm">
    <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-base font-semibold leading-snug focus:outline-none">{title}</h2>
    <output className={message ? 'block font-semibold text-[var(--color-success-text)]' : 'sr-only'}>{message}</output>
    {!stand && <p className={TERM}>{stand === null ? UNREADABLE : READING}</p>}
    {stand && view && <>
      {/* Während der neuen Lesung bleiben die Schaltflächen und damit der Fokus stehen; Schreiben vergleicht den Stand selbst. */}
      {outdated ? <p className={TERM}>{READING}</p> : <dl className={FACTS}>
        <Row term="Stand"><StateChips stand={stand} chip={view.chip} />{view.causes.length === 1 && <span>{view.causes[0]}</span>}</Row>
        {view.causes.length > 1 && <Row term="Ursachen"><ul className="list-disc pl-4">{view.causes.map(cause => <li key={cause}>{cause}</li>)}</ul></Row>}
        {view.chip !== 'blocked' && <DecisionRows result={stand.result} summary={props.texts.summary(stand)} />}
      </dl>}
      <div ref={actionRow} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {actions.map(action => <Button key={action.mode} variant={action.variant} className={ROW_BUTTON} disabled={disabled(action)}
          aria-describedby={reason && disabled(action) ? `${id}-lock` : undefined}
          onClick={() => start(action.mode)}>{action.label}…</Button>)}
      </div>
      {reason && <p id={`${id}-lock`} className={NOTE}>{reason}</p>}
      {rows.length > 0 && <History rows={rows} current={outdated ? undefined : stand.result.current} />}
    </>}
    <p className={NOTE}>Die Anwendung dokumentiert die erklärte Entscheidung der Institutionsleitung. Identität und Befugnis werden nicht geprüft.</p>
    {dialog}
  </section>;
}

/** Text hinter den Zustandschips einer Freigabezeile. */
function barText({ result }: MethodikStand, { chip, causes }: ReturnType<typeof decisionView>): string {
  const { latest, roleFinding } = result;
  if (!latest || chip === 'blocked' || chip === 'conflict') return causes.join(' ');
  const date = decisionDay(latest.decidedAt);
  if (chip === 'stale') return [...causes.map(cause => cause.startsWith('Geltung') ? cause.slice(0, -1) : 'Gebundener Stand weicht ab'), `freigegeben ${date}`].join(' · ');
  if (roleFinding) return `${date} · Rolle ${latest.role.title}`;
  if (latest.decision === 'withdrawn') return `${date} · ${latest.party}`;
  return [date, latest.party, latest.validUntil ? `gilt bis ${day(latest.validUntil)}` : 'unbefristet'].join(' · ');
}

export const BAR = 'flex flex-col gap-x-3 gap-y-2 border border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] px-3 py-2 text-sm sm:flex-row sm:flex-wrap sm:items-center';
export const BAR_TITLE = 'text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] focus:outline-none';
const BAR_LABELS: Partial<Record<Mode, string>> = { withdrawn: 'Zurücknehmen' };

/** Freigabezeile unter einem Eintrag der Gemeinsamen Grundlagen; „Details“ öffnet Angaben und Verlauf (GSPP-755). */
export function MethodikDecisionBar({ title, ...props }: DecisionProps) {
  const { writable } = useWorkspace();
  const id = useId();
  const [open, setOpen] = useState(false);
  const { stand, outdated, view, rows, actions, reason, disabled, start, heading, actionRow, dialog } = useDecision(props);
  const expandable = stand && (rows.length > 0 || view?.chip === 'none');
  const Chevron = open ? IconChevronDown : IconChevronRight;
  const pending = stand === null ? UNREADABLE : READING;
  const causeId = `${id}-${reason ? 'lock' : 'text'}`;
  return <section aria-label={`Leitungsfreigabe · ${title}`} className="w-full min-w-0">
    <div className={`${BAR} ${expandable && open ? 'rounded-t-md' : 'rounded-md'}`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span ref={heading} tabIndex={-1} className={BAR_TITLE}>Leitungsfreigabe</span>
        <span className="flex min-w-0 flex-wrap items-center gap-2 compact:contents">
          {stand && view && !outdated
            ? <><StateChips stand={stand} chip={view.chip} /><span id={`${id}-text`} className="min-w-0 tabular-nums wrap-anywhere">{barText(stand, view)}</span></>
            : <span className={TERM}>{pending}</span>}
        </span>
      </div>
      {/* Ohne Schreibrecht nennt die Seite die Sperre einmal; die Zeilen bleiben lesbar. */}
      {writable && actions.length > 0 && <div ref={actionRow} className="grid auto-cols-fr grid-flow-col gap-2 sm:flex">
        {actions.map(action => <Button key={action.mode} variant="secondary" size="sm" className={`${ROW_BUTTON} compact:px-2 compact:text-sm`} disabled={disabled(action)}
          aria-label={`${BAR_LABELS[action.mode] ?? action.label}… · ${title}`} aria-describedby={disabled(action) ? causeId : undefined}
          onClick={() => start(action.mode)}>{BAR_LABELS[action.mode] ?? action.label}…</Button>)}
      </div>}
      {expandable && <Button variant="ghost" size="sm" icon={Chevron} className={`${ROW_BUTTON} justify-start compact:text-sm`} aria-label={`Details · ${title}`}
        aria-expanded={open} aria-controls={open ? `${id}-details` : undefined} onClick={() => setOpen(!open)}>Details</Button>}
    </div>
    {expandable && open && <div id={`${id}-details`} className="space-y-3 rounded-b-md border border-t-0 border-[var(--color-border-default)] p-3">
      {!outdated && view?.chip !== 'blocked' && view?.chip !== 'conflict' && <dl className={FACTS}>
        {stand.result.latest ? <DecisionRows result={stand.result} summary={props.texts.summary(stand)} /> : <Row term="Gespeicherter Stand">
          <span className="font-mono text-xs">{shortHash(stand.result.current?.hash)}</span><span className={NOTE}>{props.texts.summary(stand)}</span>
        </Row>}
      </dl>}
      {rows.length > 0 && <History rows={rows} current={outdated ? undefined : stand.result.current} initiallyOpen />}
    </div>}
    {writable && reason && <p id={`${id}-lock`} className={`${NOTE} mt-1`}>{reason}</p>}
    {dialog}
  </section>;
}
