import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { parseTimestamp } from '@/domain/evidenceReadModel';
import {
  RISK_CHANGE_TYPES, addressKey, isOffsetDateTime, riskFrameworkDigest, type RiskRecordDraft, resolveRiskLogAddress, validRiskRecords,
  type RiskChange, type RiskChangeType, type RiskLogAddress, type RiskLogRow, type RiskReview,
} from '@/domain/riskReviews';
import type { RiskFramework } from '@/domain/riskFramework';
import { normalizeText, scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { foundationIndex } from '@/domain/scopeFoundations';
import { hasRiskFramework, uuidKey, type ScopeItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { CurrentFramework } from '@/features/workspace/CurrentFramework';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { FOUNDATION_PANEL } from '@/features/workspace/ScopeFoundationsSummary';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { useWorkspace } from '@/hooks/useWorkspace';

const CHANGE_TYPE_LABELS: Readonly<Record<RiskChangeType, string>> = {
  'planned-material-change': 'Geplante wesentliche Änderung',
  'occurred-material-change': 'Eingetretene wesentliche Änderung',
};
const ROOT_LABELS: Readonly<Record<RiskLogRow['rootType'], string>> = { 'assessment-results': 'Assessment Results', 'plan-of-action-and-milestones': 'POA&M' };
const CHOICE = 'flex min-h-touch items-start gap-2 py-1 text-sm desktop:min-h-0';
const CHOICE_INPUT = `mt-0.5 shrink-0 accent-[var(--color-accent-default)] ${FOCUS_RING}`;
const MUTED = 'text-[var(--color-text-secondary)]';
const OFFSET = /^(Z|[+-]\d{2}:\d{2})$/;

/** Der gespeicherte Zeitpunkt im dokumentierten Offset, ohne Umrechnung in die Zeitzone des Geräts. */
export function offsetDateTimeText(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return value;
  const [, year, month, day, time, fraction, offset] = match;
  const zone = offset === 'Z' ? 'UTC' : 'UTC' + offset;
  return `${day}.${month}.${year}, ${time}${fraction ? ',' + fraction : ''} (${zone})`;
}

/** Offset der Gerätezeit zum Zeitpunkt `at` als Vorbelegung; die ISB kann ihn überschreiben. */
function deviceOffset(at = new Date()): string {
  const minutes = -at.getTimezoneOffset();
  const abs = Math.abs(minutes);
  const sign = minutes < 0 ? '-' : '+';
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Offset der Gerätezeit zur Ortszeit `local`; leer in der Lücke der Zeitumstellung, weil es diese Ortszeit auf dem Gerät nicht gibt. */
function localOffset(local: string): string {
  const at = new Date(local);
  const [, , day, hour, minute] = local.split(/[-T:]/).map(Number);
  return at.getDate() === day && at.getHours() === hour && at.getMinutes() === minute ? deviceOffset(at) : '';
}

function raw(form: FormData, name: string): string {
  const entry = form.get(name);
  return typeof entry === 'string' ? entry : '';
}

/** Zeitpunkt aus Datum/Uhrzeit und Offset; ein fehlender oder ungültiger Offset ergibt `undefined`. */
function readDateTime(form: FormData): string | undefined {
  const local = raw(form, 'at');
  const offset = normalizeText(raw(form, 'offset'));
  const seconds = /T\d{2}:\d{2}$/.test(local) ? ':00' : '';
  const value = local + seconds + offset;
  return OFFSET.test(offset) && !Number.isNaN(parseTimestamp(value)) ? value : undefined;
}

function text(form: FormData, name: string): string {
  return normalizeText(raw(form, name));
}

function addressText(address: RiskLogAddress): string {
  return [address.rootUuid, address.resultUuid ?? '–', address.riskUuid, address.logEntryUuid].join(' / ');
}

function rowText(row: RiskLogRow): string {
  const start = row.start ? ` (Beginn ${row.start})` : '';
  return `${row.riskTitle ?? 'Risiko ohne Titel'} · ${row.entryTitle ?? 'Protokolleintrag'}${start}`;
}

function documentText(row: RiskLogRow): string {
  return `${row.documentTitle ?? 'Dokument ohne Titel'} (${ROOT_LABELS[row.rootType]}, ${row.verbundName})`;
}

type RiskLog = readonly RiskLogRow[] | 'loading' | 'failed';

/** Auflösung einer Adresse gegen die gelesenen Risikoprotokolle; die Adresse bleibt bei Verlust sichtbar. */
function AddressState({ address, log }: Readonly<{ address: RiskLogAddress; log: RiskLog }>) {
  const shown = <span className="font-mono">{addressText(address)}</span>;
  if (log === 'loading') return <>Wird geprüft: {shown}</>;
  if (log === 'failed') return <>Nicht prüfbar: {shown}</>;
  const resolution = resolveRiskLogAddress(address, log);
  if (resolution.kind === 'resolved') return <>Vorhanden: {documentText(resolution.row)} · {rowText(resolution.row)}</>;
  return <>{resolution.kind === 'missing' ? 'Nicht auflösbar' : 'Mehrdeutig'}: Adresse {shown}</>;
}

type FieldErrors = Readonly<Record<string, string>>;

/** Fehlertext je abgelehntem Feld: leere Pflichtfelder, dazu Zeitpunkt und Offset außerhalb der zulässigen Form. */
function fieldErrors(form: FormData, required: readonly string[]): FieldErrors {
  const errors: Record<string, string> = {};
  for (const name of ['at', 'offset', ...required]) if (!text(form, name)) errors[name] = 'Angabe fehlt.';
  const offsetValid = isOffsetDateTime(`2026-01-01T00:00:00${text(form, 'offset')}`);
  if (!errors.offset && !offsetValid) errors.offset = 'Kein gültiger Offset.';
  if (!errors.at && offsetValid && !isOffsetDateTime(readDateTime(form))) errors.at = 'Kein gültiger Zeitpunkt.';
  return errors;
}

/** Fehler des letzten Absendens; eine Änderung am Feld nimmt seinen Fehler zurück, ein neuer Zeitpunkt auch den des dadurch vorbelegten Offsets. */
function useFieldErrors() {
  const [errors, setErrors] = useState<FieldErrors>({});
  const clear = (event: ChangeEvent<HTMLFormElement>) => {
    const { name } = event.target as EventTarget as HTMLInputElement;
    const form = new FormData(event.currentTarget);
    const changed = name === 'at' && raw(form, 'offsetManual') !== '1' && text(form, 'offset') ? ['at', 'offset'] : [name];
    if (changed.some(key => errors[key])) setErrors(Object.fromEntries(Object.entries(errors).filter(([key]) => !changed.includes(key))));
  };
  return { errors, setErrors, clear };
}

function FieldError({ id, error }: Readonly<{ id: string; error?: string }>) {
  return error ? <p id={id} className="mt-1 text-xs text-[var(--color-danger-text)]">{error}</p> : null;
}

function Field({ name, label, type = 'text', value, hint, required = false, error }: Readonly<{
  name: string; label: string; type?: 'text' | 'date' | 'datetime-local' | 'multiline'; value?: string; hint?: string; required?: boolean; error?: string;
}>) {
  const id = useId();
  const hintId = useId();
  const errorId = useId();
  const describedBy = [...(error ? [errorId] : []), ...(hint ? [hintId] : [])].join(' ');
  const common = { id, name, defaultValue: value, autoComplete: 'off', spellCheck: false, className: `mt-1 ${INPUT}`, 'aria-required': required || undefined, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy || undefined };
  return <div className="min-w-0">
    <label htmlFor={id} className={`text-xs font-medium ${MUTED}`}>{label}</label>{required && <RequiredMark />}
    {type === 'multiline' ? <textarea {...common} rows={3} /> : <input {...common} type={type} step={type === 'datetime-local' ? 1 : undefined} />}
    <FieldError id={errorId} error={error} />
    {hint && <p id={hintId} className={`mt-1 text-xs ${MUTED}`}>{hint}</p>}
  </div>;
}

/** Sichtbare Pflichtkennzeichnung neben der Beschriftung; `aria-required` am Feld trägt sie für Screenreader. */
function RequiredMark() {
  return <span aria-hidden="true" className={`text-xs ${MUTED}`}> (Pflicht)</span>;
}

function TimeFields({ label, draft, errors }: Readonly<{ label: string; draft?: SectionDraft; errors: FieldErrors }>) {
  // Der vorbelegte Offset folgt dem eingegebenen Zeitpunkt (Sommer- oder Winterzeit), bis die Person ihn selbst ändert.
  // Das Merkmal steht im Entwurf (`offsetManual`), damit es Routenwechsel übersteht.
  const manual = draftValue(draft, 'offsetManual') === '1';
  // Das Feld gehört nach dem Einsetzen allein dem DOM, damit kein Rendern eine manuelle Wahl zurücksetzt.
  const flagRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (flagRef.current) flagRef.current.value = manual ? '1' : ''; }, []); // eslint-disable-line react-hooks/exhaustive-deps -- nur der Anfangswert aus dem Entwurf
  const follow = (event: ChangeEvent<HTMLDivElement>) => {
    const target = event.target as HTMLInputElement;
    const elements = target.form?.elements;
    const offset = elements?.namedItem('offset');
    const flag = elements?.namedItem('offsetManual');
    if (!(offset instanceof HTMLInputElement) || !(flag instanceof HTMLInputElement)) return;
    if (target === offset) flag.value = '1';
    else if (target.name === 'at' && flag.value !== '1' && !Number.isNaN(new Date(target.value).getTime())) offset.value = localOffset(target.value);
  };
  return <div className="grid gap-3 sm:grid-cols-[2fr_1fr]" onChange={follow}>
    <Field name="at" label={label} type="datetime-local" value={draftValue(draft, 'at')} required error={errors.at} />
    <Field name="offset" label="Offset zu UTC" value={draftValue(draft, 'offset') ?? deviceOffset()} hint="Z oder ±hh:mm, zum Beispiel +01:00." required error={errors.offset} />
    <input ref={flagRef} type="hidden" name="offsetManual" />
  </div>;
}

type SectionDraft = RiskRecordDraft;
/** Ausgang eines Schreibvorgangs: der geschriebene Stand oder die Ablehnung, die der Abschnitt meldet, mit der Angabe, ob eine Eingabe abgesendet war; deren Inhalt bleibt allein im Entwurfsspeicher. */
type Outcome = { readonly expected: string; readonly scope: WorkspaceScope } | { readonly failure: Failure; readonly submitted: boolean };

const RUNNING = new WeakMap<object, Map<string, Promise<Outcome>>>();
/** Laufende und abgelehnte, noch nicht gemeldete Schreibvorgänge je Bereich und Abschnitt einer Sitzung; sie überdauern wie die Entwürfe das Verlassen der Ansicht. */
function runningWrites(session: object): Map<string, Promise<Outcome>> {
  const writes = RUNNING.get(session) ?? new Map<string, Promise<Outcome>>();
  RUNNING.set(session, writes);
  return writes;
}

function draftValue(draft: SectionDraft | undefined, name: string): string | undefined {
  return draft?.values.find(([key]) => key === name)?.[1];
}
function formValues(form: HTMLFormElement): [string, string][] {
  return [...new FormData(form)].flatMap(([key, entry]) => typeof entry === 'string' ? [[key, entry] as [string, string]] : []);
}

type Failure = 'invalid' | 'conflict' | 'removeConflict' | 'failed' | 'framework';
const FAILURE_TEXT: Readonly<Record<Failure, string>> = {
  invalid: 'Angaben unvollständig oder ungültig. Nichts gespeichert. Die Eingabe bleibt erhalten.',
  conflict: 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Nichts gespeichert. Prüfen Sie den aktuellen Stand und speichern Sie erneut.',
  removeConflict: 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Nichts entfernt. Prüfen Sie den aktuellen Stand und wählen Sie den Eintrag erneut.',
  failed: 'Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.',
  framework: 'Der gewählte Risikorahmen wurde seit der Auswahl geändert. Nichts gespeichert. Prüfen Sie den aktuellen Stand und wählen Sie den Rahmen erneut.',
};
function failureOf(code: string): Failure {
  if (code === 'WORKSPACE_SAVE_CONFLICT') return 'conflict';
  return code === 'WORKSPACE_SCOPE_INVALID' ? 'invalid' : 'failed';
}

type FocusTarget = 'form' | 'trigger' | 'heading' | 'confirm' | `remove:${string}`;

/** Gemeinsamer Ablauf beider Abschnitte: Formular öffnen und schließen, Schreiben unter CAS, Entfernen mit Bestätigung. */
function useRecordSection(scope: WorkspaceScope, kind: 'review' | 'change', onWritten: (expected: string, written: WorkspaceScope) => void, locked: boolean) {
  const { writable, addRiskRecord, removeRiskRecord, riskRecordDrafts } = useWorkspace();
  // Offene Eingaben liegen in der Sitzungsablage des Arbeitsbereichs: Sie überdauern das Verlassen der Ansicht,
  // enden mit Speichern oder Abbrechen und gehen mit Löschen oder Ersetzen des Bereichs.
  const stored = () => riskRecordDrafts.get(scope.scopeId)?.get(kind);
  const store = (next: SectionDraft) => {
    const drafts = riskRecordDrafts.get(scope.scopeId) ?? new Map<'review' | 'change', SectionDraft>();
    drafts.set(kind, next);
    riskRecordDrafts.set(scope.scopeId, drafts);
  };
  // Verwirft nur den angegebenen Inhalt; eine inzwischen weitergeführte Eingabe bleibt offen.
  const forget = (content = stored()) => {
    const drafts = riskRecordDrafts.get(scope.scopeId);
    const current = drafts?.get(kind);
    if (!drafts || !current || !content || current.values !== content.values || current.picked !== content.picked) return;
    drafts.delete(kind);
    if (!drafts.size) riskRecordDrafts.delete(scope.scopeId);
  };
  // Eine erhaltene Eingabe öffnet das Formular wieder auf ihrem Vergleichsstand; ein neuer Vorgang beginnt leer.
  const [draft, setDraft] = useState(stored);
  const [open, setOpen] = useState(draft !== undefined);
  const runningKey = `${scope.scopeId}:${kind}`;
  // Beim ersten Rendern festgehalten: Ein bis zum Effekt beendeter Schreibvorgang meldet seinen Ausgang noch.
  const [running] = useState(() => runningWrites(riskRecordDrafts).get(runningKey));
  const [busy, setBusy] = useState(running !== undefined);
  const mounted = useRef(false);
  // Jede Meldung ist ein neues Objekt, damit auch eine wiederholte gleiche Ablehnung den Fokus erneut setzt.
  const [failed, setFailed] = useState<{ readonly kind: Failure }>();
  const failure = failed?.kind;
  const setFailure = (kind?: Failure) => setFailed(kind && { kind });
  const [removing, setRemoving] = useState<string>();
  const [base, setBase] = useState(draft?.base ?? scope.savedAt);
  // Eine Konfliktmeldung gibt nur den ersten danach gelesenen Stand frei; ein weiterer Stand, etwa nach einer Wiederherstellung, meldet erneut.
  const [accepted, setAccepted] = useState<string>();
  if (failure === 'conflict' && accepted === undefined && scope.savedAt !== base) setAccepted(scope.savedAt);
  // Jede Anforderung ist ein neues Objekt, damit derselbe Fokusort erneut greift.
  const [focus, setFocus] = useState<{ readonly target: FocusTarget }>();
  const remember = (next: Partial<SectionDraft>) => { store({ base, values: [], ...stored(), ...next }); };
  // Ein Schreibvorgang eines Abschnitts auf genau diesem Stand rückt den Vergleichsstand des anderen mit.
  const advance = (expected: string, savedAt: string) => {
    if (base !== expected) return;
    setBase(savedAt);
    if (stored()) remember({ base: savedAt });
  };
  const start = () => {
    const fresh = { base: scope.savedAt, values: [] };
    store(fresh);
    setDraft(fresh); setBase(scope.savedAt); setFailure(); setOpen(true); setFocus({ target: 'form' });
  };
  const close = () => { forget(); setDraft(undefined); setOpen(false); setFailure(); setFocus({ target: 'trigger' }); };
  const beginRemove = (id: string) => { setBase(scope.savedAt); setFailure(); setRemoving(id); setFocus({ target: 'confirm' }); };
  // Abbrechen oder eine inzwischen entstandene Sperre beendet die Bestätigung; der Fokus kehrt zum Auslöser der Zeile zurück.
  const cancelRemove = (id: string) => { setRemoving(undefined); setFocus({ target: `remove:${id}` }); };
  // Endet die Bestätigung ohne bedienbaren Auslöser, weil die Zeile gesperrt oder entfernt ist, geht der Fokus auf die Überschrift.
  const endRemove = () => { setRemoving(undefined); setFocus({ target: 'heading' }); };
  const ids = kind === 'review' ? (scope.riskReviews ?? []).map(row => row.reviewId) : (scope.riskChanges ?? []).map(row => row.changeId);
  const confirmedGone = removing !== undefined && !busy && !ids.some(id => uuidKey(id) === uuidKey(removing));
  // Anpassung während des Renderns: Die Bestätigung endet im selben Durchlauf, in dem der Datensatz aus dem Bestand fällt.
  if (confirmedGone) endRemove();
  function run(...args: Parameters<typeof execute>): Promise<Outcome> {
    const writes = runningWrites(riskRecordDrafts);
    const task = execute(...args);
    writes.set(runningKey, task);
    // Eine Ablehnung, die niemand mehr sieht, bleibt für die nächste Ansicht stehen.
    void task.then(outcome => { if (mounted.current || !('failure' in outcome)) settle(task); });
    return task;
  }
  function settle(task: Promise<Outcome>) {
    const writes = runningWrites(riskRecordDrafts);
    if (writes.get(runningKey) === task) writes.delete(runningKey);
  }
  // Nach einem Seitenwechsel übernimmt die neue Ansicht den Ausgang des Schreibvorgangs; sonst bliebe die gespeicherte Eingabe absendbar und eine Ablehnung ungemeldet.
  useEffect(() => {
    mounted.current = true;
    let live = true;
    void running?.then(outcome => {
      if (!live) return;
      settle(running);
      setBusy(false);
      // Eine inzwischen verworfene Eingabe, etwa nach einer Gesamtwiederherstellung, hat nichts mehr zu melden.
      if (!('failure' in outcome)) onWritten(outcome.expected, outcome.scope);
      else if (!outcome.submitted || stored()) setFailure(outcome.failure);
      if (!stored()) { setDraft(undefined); setOpen(false); }
    });
    return () => { live = false; mounted.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- gilt nur dem beim Einsetzen laufenden Schreibvorgang
  async function execute(write: (expected: string) => Promise<{ ok: true; value: WorkspaceScope } | { ok: false; diagnostic: { code: string } }>, done: (submitted?: SectionDraft) => void): Promise<Outcome> {
    // Nach einem Konflikt speichert erst ein erneutes Absenden auf dem dazu gelesenen Stand.
    const compared = failure === 'conflict' ? accepted ?? base : base;
    setBase(compared);
    setAccepted(undefined);
    if (stored()) remember({ base: compared });
    const submitted = stored();
    setBusy(true);
    const result = await write(compared);
    setBusy(false);
    if (!result.ok) {
      const kind = failureOf(result.diagnostic.code);
      // Eine Löschbestätigung gilt nur für den Stand, auf dem sie geöffnet wurde.
      const ended = kind === 'conflict' && removing !== undefined;
      if (ended) setRemoving(undefined);
      const reported = ended ? 'removeConflict' : kind;
      setFailure(reported);
      return { failure: reported, submitted: submitted !== undefined };
    }
    onWritten(compared, result.value);
    setFailure();
    done(submitted);
    setFocus({ target: 'heading' });
    return { expected: compared, scope: result.value };
  }
  const add = (record: { review: RiskReview } | { change: RiskChange }) => run(compared => addRiskRecord(scope.scopeId, compared, record), submitted => { forget(submitted); setDraft(undefined); setOpen(false); });
  const remove = (kind: 'review' | 'change', id: string) => run(compared => removeRiskRecord(scope.scopeId, compared, kind, id), () => setRemoving(undefined));
  return { writable, locked, draft, remember, advance, open, busy, failed, failure, setFailure, removing, beginRemove, cancelRemove, endRemove, focus, start, close, add, remove };
}

function Section({ id, title, count, section, addLabel, children, form }: Readonly<{
  id: string; title: string; count: number; section: ReturnType<typeof useRecordSection>; addLabel: string; children: ReactNode; form: ReactNode;
}>) {
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const { focus, failed, failure } = section;
  useLayoutEffect(() => {
    const target = focus?.target;
    if (target === 'form') root.current?.querySelector<HTMLElement>('form input, form select, form textarea')?.focus();
    else if (target === 'trigger') trigger.current?.focus();
    else if (target === 'heading') heading.current?.focus();
    else if (target === 'confirm') root.current?.querySelector<HTMLElement>('[data-remove-cancel]')?.focus();
    else if (target?.startsWith('remove:')) root.current?.querySelector<HTMLElement>(`[data-remove="${CSS.escape(target.slice('remove:'.length))}"]`)?.focus();
  }, [focus]);
  useLayoutEffect(() => { if (failed) alert.current?.focus(); }, [failed]);
  return <section ref={root} className={`${FOUNDATION_PANEL} max-w-3xl space-y-3 text-sm`} aria-labelledby={id}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} ref={heading} tabIndex={-1} className="rounded text-base font-semibold focus:outline-none kbd-focus:ring-2 kbd-focus:ring-offset-1 kbd-focus:ring-[var(--color-focus-ring)]">{title}</h2>
      <span className={`text-xs font-medium tabular-nums ${MUTED}`}>{count}</span>
    </div>
    {children}
    {failure && <p ref={alert} role="alert" tabIndex={-1} className="text-sm text-[var(--color-danger-text)]">{FAILURE_TEXT[failure]}</p>}
    {section.open ? form : section.writable && <Button ref={trigger} variant="secondary" className={ROW_BUTTON} disabled={section.busy || section.locked || section.removing !== undefined}
      onClick={section.start}>{addLabel}</Button>}
  </section>;
}

function RemoveControl({ section, kind, id, label, blocked }: Readonly<{
  section: ReturnType<typeof useRecordSection>; kind: 'review' | 'change'; id: string; label: string; blocked?: boolean;
}>) {
  const confirming = section.removing !== undefined && uuidKey(section.removing) === uuidKey(id);
  const { cancelRemove, endRemove, busy } = section;
  // Deckt inzwischen ein Prüfbeleg den Anlass ab, endet die offene Bestätigung.
  useEffect(() => { if (confirming && blocked && !busy) endRemove(); }, [confirming, blocked, busy]); // eslint-disable-line react-hooks/exhaustive-deps -- endRemove setzt nur Abschnittszustand
  if (!section.writable) return null;
  if (!confirming) {
    return <Button variant="secondary" className={ROW_BUTTON} data-remove={id} disabled={section.busy || section.locked || section.open || section.removing !== undefined || blocked} aria-label={`${label} entfernen`}
      onClick={() => section.beginRemove(id)}>Entfernen</Button>;
  }
  return <span className="flex flex-wrap items-center gap-2">
    <span>{label} endgültig entfernen?</span>
    <Button variant="secondary" className={ROW_BUTTON} disabled={section.busy || section.locked || blocked} onClick={() => void section.remove(kind, id)}>Entfernen bestätigen</Button>
    <Button variant="secondary" className={ROW_BUTTON} data-remove-cancel disabled={section.busy} onClick={() => cancelRemove(id)}>Abbrechen</Button>
  </span>;
}

function FormButtons({ section, submit }: Readonly<{ section: ReturnType<typeof useRecordSection>; submit: string }>) {
  return <div className="flex flex-wrap gap-2">
    <Button type="submit" className={ROW_BUTTON} disabled={section.busy}>{submit}</Button>
    <Button variant="secondary" className={ROW_BUTTON} disabled={section.busy} onClick={section.close}>Abbrechen</Button>
  </div>;
}

function byTime<T>(rows: readonly T[], time: (row: T) => string): T[] {
  // Der Parser rechnet in Millisekunden; feinere Sekundenbruchteile entscheiden danach als Ziffern ohne Endnullen.
  const fraction = (row: T) => /\.\d*[1-9]/.exec(time(row))?.[0] ?? '';
  const order = (a: string, b: string) => Number(a > b) - Number(a < b);
  return [...rows].sort((a, b) => parseTimestamp(time(a)) - parseTimestamp(time(b)) || order(fraction(a), fraction(b)));
}

function changeText(change: RiskChange): string {
  return `${CHANGE_TYPE_LABELS[change.type]} vom ${offsetDateTimeText(change.occurredAt)}`;
}

type FrameworkState = Readonly<{ framework: RiskFramework; active: boolean; digest: string }>;

/** Inhalt, Aktivstatus und Prüfsumme je gespeichertem Risikorahmen, auch ersetzter Versionen, unter dem `uuidKey` seiner `itemId`. */
function frameworkStates(items: readonly ScopeItem[]): ReadonlyMap<string, FrameworkState> {
  const active = new Set(foundationIndex(items).active);
  return new Map(items.filter(hasRiskFramework).map(item => {
    const framework = item.details.riskFramework;
    return [uuidKey(item.itemId), { framework, active: active.has(item), digest: riskFrameworkDigest(framework) }];
  }));
}

function ReviewForm({ scope, states, shown, log, section }: Readonly<{
  scope: WorkspaceScope; states: ReadonlyMap<string, FrameworkState>; shown?: RiskFramework; log: RiskLog; section: ReturnType<typeof useRecordSection>;
}>) {
  const frameworks = foundationIndex(scope.items).active.filter(hasRiskFramework);
  const { draft, remember } = section;
  const { errors, setErrors, clear } = useFieldErrors();
  // Rahmenbezug und Auswahl gehören zur Eingabe: Ein inzwischen ersetzter Rahmen oder ein nicht mehr gelesener Eintrag bleibt gewählt.
  const [framework, setFramework] = useState(() => draftValue(draft, 'framework') ?? frameworks[0]?.itemId ?? '');
  // Geprüft ist der Rahmenstand bei der Auswahl; ein danach geänderter Rahmen muss erneut gewählt werden.
  const [chosenDigest, setChosenDigest] = useState(() => draftValue(draft, 'frameworkDigest') ?? states.get(uuidKey(framework))?.digest ?? '');
  const choose = (itemId: string) => { setFramework(itemId); setChosenDigest(states.get(uuidKey(itemId))?.digest ?? ''); };
  const selected = states.get(uuidKey(framework));
  const stale = framework !== '' && selected?.digest !== chosenDigest;
  // Weicht der gespeicherte Rahmen von den Feldern des Editors ab, steht sein Inhalt neben der Auswahl; sonst bestätigte sie einen ungesehenen Stand.
  const editorDigest = useMemo(() => shown && riskFrameworkDigest(shown), [shown]);
  const unseen = selected && editorDigest !== selected.digest ? selected.framework : undefined;
  const storedId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // Das verborgene Prüfsummenfeld ändert sich erst nach dem Rendern; der Entwurf übernimmt es danach.
  const shownDigest = useRef(chosenDigest);
  useEffect(() => {
    if (shownDigest.current === chosenDigest || !formRef.current) return;
    shownDigest.current = chosenDigest;
    remember({ values: formValues(formRef.current) });
  }, [chosenDigest]); // eslint-disable-line react-hooks/exhaustive-deps -- remember schreibt nur den Entwurfsspeicher
  const [picked, setPicked] = useState<ReadonlyMap<string, RiskLogAddress>>(() => draft?.picked ?? new Map());
  useEffect(() => { remember({ picked }); }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps -- remember schreibt nur den Entwurfsspeicher
  const keptFramework = framework !== '' && !frameworks.some(item => uuidKey(item.itemId) === uuidKey(framework));
  const keptNotes = [...(keptFramework ? ['frühere Version'] : []), ...(stale ? ['seit der Auswahl geändert'] : [])].join(', ');
  const changes = scope.riskChanges ?? [];
  // Ein ausgewählter, inzwischen entfernter Änderungsanlass bleibt sichtbar gewählt, bis die Person ihn abwählt.
  const [covered, setCovered] = useState<ReadonlySet<string>>(() => new Set(draft?.values.flatMap(([key, value]) => key === 'change' ? [uuidKey(value)] : [])));
  const changeIds = new Set(changes.map(change => uuidKey(change.changeId)));
  const removedChanges = [...covered].filter(id => !changeIds.has(id));
  const cover = (changeId: string) => setCovered(previous => {
    const next = new Set(previous);
    if (!next.delete(uuidKey(changeId))) next.add(uuidKey(changeId));
    return next;
  });
  const rows = Array.isArray(log) ? log : [];
  const unread = [...picked.entries()].filter(([, address]) => resolveRiskLogAddress(address, rows).kind === 'missing');
  const toggle = (address: RiskLogAddress) => setPicked(previous => {
    const next = new Map(previous);
    const key = addressKey(address);
    if (!next.delete(key)) next.set(key, address);
    return next;
  });
  const groups = new Map<string, RiskLogRow[]>();
  rows.forEach(row => {
    const group = groups.get(row.localId);
    if (group) group.push(row);
    else groups.set(row.localId, [row]);
  });
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (section.busy) return;
    const form = new FormData(event.currentTarget);
    const reviewedAt = readDateTime(form);
    const found = fieldErrors(form, ['role', 'party', 'description']);
    setErrors(found);
    if (stale) { section.setFailure('framework'); return; }
    const review: RiskReview = {
      reviewId: crypto.randomUUID(), reviewedAt: reviewedAt ?? '',
      responsibility: { role: text(form, 'role'), party: text(form, 'party') }, description: text(form, 'description'),
      frameworkItemId: framework || null,
      frameworkDigest: chosenDigest || null,
      coveredChanges: form.getAll('change').map(String),
      riskReviews: [...picked.values()],
    };
    if (Object.keys(found).length > 0 || !validRiskRecords([...(scope.riskReviews ?? []), review], changes, scope.items)) { section.setFailure('invalid'); return; }
    void section.add({ review });
  }
  return <form ref={formRef} noValidate onSubmit={submit} onChange={event => { clear(event); remember({ values: formValues(event.currentTarget) }); }} className="space-y-3" aria-label="Prüfbeleg erfassen">
    <fieldset disabled={section.busy} className="space-y-3">
      <TimeFields label="Zeitpunkt der Prüfung" draft={draft} errors={errors} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="role" label="Rolle" value={draftValue(draft, 'role')} required error={errors.role} />
        <Field name="party" label="Zuständige Stelle" value={draftValue(draft, 'party')} required error={errors.party} />
      </div>
      <Field name="description" label="Beschreibung" type="multiline" value={draftValue(draft, 'description')} required error={errors.description}
        hint="Alle Phasen: Rahmen, Identifikation, Bewertung, Behandlung. Ohne Einzelprüfung Suchumfang und Ergebnis nennen, ohne Rahmen erklären, warum keiner erfasst ist." />
      <fieldset className="space-y-1">
        <legend className={`text-xs font-medium ${MUTED}`}>Bezug auf den Risikorahmen</legend>
        {frameworks.map(item => <label key={item.itemId} className={CHOICE}>
          <input type="radio" name="framework" value={item.itemId} checked={framework !== '' && uuidKey(framework) === uuidKey(item.itemId) && !stale} onChange={() => choose(item.itemId)} className={CHOICE_INPUT} />
          <span>Institutioneller Risikorahmen (erfasster Stand)</span>
        </label>)}
        {keptNotes && <label className={CHOICE}>
          <input type="radio" name="framework" value={framework} checked readOnly className={CHOICE_INPUT} />
          <span>Institutioneller Risikorahmen ({keptNotes})</span>
        </label>}
        <input type="hidden" name="frameworkDigest" value={chosenDigest} />
        <label className={CHOICE}>
          <input type="radio" name="framework" value="" checked={framework === ''} onChange={() => choose('')} className={CHOICE_INPUT} />
          <span>Ohne Rahmen</span>
        </label>
        {unseen && <section aria-labelledby={storedId} className="space-y-2 pt-1">
          <h3 id={storedId} className="font-medium">Gespeicherter Stand des Risikorahmens</h3>
          <CurrentFramework framework={unseen} evidence={scope.evidence} />
        </section>}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className={`text-xs font-medium ${MUTED}`}>Abgedeckte wesentliche Änderungen</legend>
        {changes.length === 0 && <p className={MUTED}>Keine Änderungsanlässe erfasst.</p>}
        {byTime(changes, change => change.occurredAt).map(change => <label key={change.changeId} className={CHOICE}>
          <input type="checkbox" name="change" value={change.changeId} checked={covered.has(uuidKey(change.changeId))} onChange={() => cover(change.changeId)} className={CHOICE_INPUT} />
          <span className="wrap-anywhere">{changeText(change)}: {change.description}</span>
        </label>)}
        {removedChanges.map(changeId => <label key={changeId} className={CHOICE}>
          <input type="checkbox" name="change" value={changeId} checked onChange={() => cover(changeId)} className={CHOICE_INPUT} />
          <span>Ausgewählt, nicht mehr erfasst</span>
        </label>)}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className={`text-xs font-medium ${MUTED}`}>Einzelprüfungen im Risikoprotokoll</legend>
        {log === 'loading' && <p className={MUTED}>Risikoprotokolle werden gelesen.</p>}
        {log === 'failed' && <p className={MUTED}>Risikoprotokolle konnten nicht gelesen werden.</p>}
        {Array.isArray(log) && log.length === 0 && <p className={MUTED}>Keine auswählbaren Risikoprotokolleinträge in den gespeicherten Assessment-Results- und POA&amp;M-Dokumenten des Anwendungsbereichs.</p>}
        {[...groups.values()].map(group => <fieldset key={group[0].localId} className="space-y-1 pt-1">
          <legend className="wrap-anywhere font-medium">{documentText(group[0])}</legend>
          {group.map(row => <label key={addressKey(row.address)} className={CHOICE}>
            <input type="checkbox" name="entry" value={addressKey(row.address)} checked={picked.has(addressKey(row.address))} onChange={() => toggle(row.address)} className={CHOICE_INPUT} />
            <span className="wrap-anywhere">{rowText(row)}{resolveRiskLogAddress(row.address, rows).kind === 'ambiguous' && ' · Mehrdeutig'}</span>
          </label>)}
        </fieldset>)}
        {unread.length > 0 && <fieldset className="space-y-1 pt-1">
          <legend className="font-medium">Ausgewählt, im aktuellen Stand nicht gelesen</legend>
          {unread.map(([key, address]) => <label key={key} className={CHOICE}>
            <input type="checkbox" name="entry" value={key} checked onChange={() => toggle(address)} className={CHOICE_INPUT} />
            <span className="wrap-anywhere"><AddressState address={address} log={log} /></span>
          </label>)}
        </fieldset>}
      </fieldset>
    </fieldset>
    <FormButtons section={section} submit="Prüfbeleg speichern" />
  </form>;
}

function ChangeForm({ scope, section }: Readonly<{ scope: WorkspaceScope; section: ReturnType<typeof useRecordSection> }>) {
  const typeId = useId();
  const { draft, remember } = section;
  const { errors, setErrors, clear } = useFieldErrors();
  const typeErrorId = useId();
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (section.busy) return;
    const form = new FormData(event.currentTarget);
    const found = fieldErrors(form, ['type', 'description', 'sourceLabel', 'role', 'party']);
    setErrors(found);
    const version = text(form, 'sourceVersion');
    const issuedAt = text(form, 'sourceIssuedAt');
    const change: RiskChange = {
      changeId: crypto.randomUUID(), occurredAt: readDateTime(form) ?? '', type: raw(form, 'type') as RiskChangeType,
      description: text(form, 'description'),
      source: { label: text(form, 'sourceLabel'), ...(version ? { version } : {}), ...(issuedAt ? { issuedAt } : {}) },
      responsibility: { role: text(form, 'role'), party: text(form, 'party') },
    };
    if (Object.keys(found).length > 0 || !validRiskRecords(scope.riskReviews ?? [], [...(scope.riskChanges ?? []), change], scope.items)) { section.setFailure('invalid'); return; }
    void section.add({ change });
  }
  return <form noValidate onSubmit={submit} onChange={event => { clear(event); remember({ values: formValues(event.currentTarget) }); }} className="space-y-3" aria-label="Änderungsanlass erfassen">
    <fieldset disabled={section.busy} className="space-y-3">
      <div className="min-w-0">
        <label htmlFor={typeId} className={`text-xs font-medium ${MUTED}`}>Art</label><RequiredMark />
        <select id={typeId} name="type" defaultValue={draftValue(draft, 'type') ?? ''} aria-required aria-invalid={errors.type ? true : undefined} aria-describedby={errors.type ? typeErrorId : undefined} className={`mt-1 ${INPUT}`}>
          <option value="">Bitte auswählen</option>
          {RISK_CHANGE_TYPES.map(type => <option key={type} value={type}>{CHANGE_TYPE_LABELS[type]}</option>)}
        </select>
        <FieldError id={typeErrorId} error={errors.type} />
      </div>
      <TimeFields label="Zeitpunkt (geplant oder eingetreten)" draft={draft} errors={errors} />
      <Field name="description" label="Beschreibung" type="multiline" value={draftValue(draft, 'description')} required error={errors.description} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="sourceLabel" label="Quelle" value={draftValue(draft, 'sourceLabel')} required error={errors.sourceLabel} />
        <Field name="sourceVersion" label="Version" value={draftValue(draft, 'sourceVersion')} />
        <Field name="sourceIssuedAt" label="Datum" type="date" value={draftValue(draft, 'sourceIssuedAt')} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="role" label="Rolle" value={draftValue(draft, 'role')} required error={errors.role} />
        <Field name="party" label="Zuständige Stelle" value={draftValue(draft, 'party')} required error={errors.party} />
      </div>
    </fieldset>
    <FormButtons section={section} submit="Änderungsanlass speichern" />
  </form>;
}

/** Risikoprotokolleinträge der gespeicherten Dokumente des Bereichs; neu gelesen bei jedem Bereichs- oder Verbundstand. */
function useRiskLog(scopeId: string, savedAt: string): RiskLog {
  const { listScopeRiskLog, verbuende } = useWorkspace();
  // Ein Ergebnis gilt nur für den Stand, für den es gelesen wurde; bis zum neuen Ergebnis bestätigt die Anzeige keine Auflösung.
  const [read, setRead] = useState<{ readonly stand: readonly unknown[]; readonly log: RiskLog }>();
  useEffect(() => {
    let live = true;
    const stand = [scopeId, savedAt, verbuende];
    void listScopeRiskLog(scopeId as WorkspaceScope['scopeId']).then(result => { if (live) setRead({ stand, log: result.ok ? result.value : 'failed' }); });
    return () => { live = false; };
  }, [listScopeRiskLog, scopeId, savedAt, verbuende]);
  const [readScope, readSavedAt, readVerbuende] = read?.stand ?? [];
  return read && readScope === scopeId && readSavedAt === savedAt && readVerbuende === verbuende ? read.log : 'loading';
}

function coveredChangeText(change: RiskChange | undefined): string {
  return change ? `${changeText(change)}: ${change.description}` : 'Anlass';
}

function coverageText(covering: readonly RiskReview[]): string {
  if (covering.length === 0) return 'Noch durch keinen Prüfbeleg abgedeckt';
  return 'Abgedeckt durch: ' + covering.map(review => 'Prüfbeleg vom ' + offsetDateTimeText(review.reviewedAt)).join('; ');
}

function frameworkText(states: ReadonlyMap<string, FrameworkState>, review: RiskReview): string {
  if (review.frameworkItemId === null) return 'Ohne Rahmen';
  const current = states.get(uuidKey(review.frameworkItemId));
  const notes = [...(current?.active ? [] : ['frühere Version']), ...(!current || current.digest === review.frameworkDigest ? [] : ['seit der Prüfung geändert'])];
  return 'Institutioneller Risikorahmen' + (notes.length === 0 ? '' : ` (${notes.join(', ')})`);
}

/**
 * Abschnitte „Überprüfungen“ und „Wesentliche Änderungen“ der Editoransicht „Risikorahmen“ (BSI-Standard 300-1 Anhang 3 Nr. 35):
 * Listen mit Formular zum Anlegen und Entfernen unter CAS auf den Anwendungsbereich. `onWritten` meldet jeden erfolgreichen Schreibvorgang,
 * `onPending` ein offenes Formular oder einen laufenden Schreibvorgang; `locked` sperrt das Öffnen und Entfernen, solange der Rahmen speichert;
 * `shown` ist der Rahmeninhalt in den Feldern des Editors.
 */
export function RiskReviewSections({ scope, shown, onWritten, onPending, locked }: Readonly<{
  scope: WorkspaceScope; shown?: RiskFramework; onWritten: (expected: string, written: WorkspaceScope) => void; onPending: (pending: boolean) => void; locked: boolean;
}>) {
  const log = useRiskLog(scope.scopeId, scope.savedAt);
  const reviews = useRecordSection(scope, 'review', written, locked);
  const changes = useRecordSection(scope, 'change', written, locked);
  function written(expected: string, scopeRow: WorkspaceScope) {
    onWritten(expected, scopeRow);
    reviews.advance(expected, scopeRow.savedAt);
    changes.advance(expected, scopeRow.savedAt);
  }
  // Ein offenes Formular oder ein laufender Schreibvorgang hält den Editor offen, damit keine Eingabe ungespeichert verloren geht.
  const pending = reviews.open || reviews.busy || reviews.removing !== undefined || changes.open || changes.busy || changes.removing !== undefined;
  useEffect(() => { onPending(pending); }, [onPending, pending]);
  const changeRows = scope.riskChanges ?? [];
  const reviewRows = scope.riskReviews ?? [];
  // Einmal je Bestand indexiert; `coveredChanges` ist je Prüfbeleg eindeutig, die Reihenfolge der Prüfbelege bleibt erhalten.
  const changeById = useMemo(() => new Map(scope.riskChanges?.map(change => [uuidKey(change.changeId), change])), [scope.riskChanges]);
  // Eingaben im Rahmen rendern diese Abschnitte neu; die Prüfsummen hängen nur am gespeicherten Bestand.
  const states = useMemo(() => frameworkStates(scope.items), [scope.items]);
  const coveringReviews = useMemo(() => {
    const index = new Map<string, RiskReview[]>();
    for (const review of scope.riskReviews ?? []) for (const entry of review.coveredChanges) {
      if (typeof entry !== 'string') continue;
      const covering = index.get(uuidKey(entry));
      if (covering) covering.push(review); else index.set(uuidKey(entry), [review]);
    }
    return index;
  }, [scope.riskReviews]);
  return <>
    <Section id="risk-reviews" title="Überprüfungen" count={reviewRows.length} section={reviews} addLabel="Prüfbeleg erfassen"
      form={<ReviewForm scope={scope} states={states} shown={shown} log={log} section={reviews} />}>
      {reviewRows.length === 0 && <p className={MUTED}>Noch kein Prüfbeleg erfasst.</p>}
      <ul className="space-y-3">
        {byTime(reviewRows, review => review.reviewedAt).map(review => <li key={review.reviewId} className="space-y-1 border-t border-[var(--color-border-default)] pt-2 first:border-t-0 first:pt-0">
          <p className="font-medium">Gesamtprüfung vom {offsetDateTimeText(review.reviewedAt)}</p>
          <p className={MUTED}>Zuständigkeit: {review.responsibility.role}, {review.responsibility.party} · Rahmen: {frameworkText(states, review)}</p>
          <p className="wrap-anywhere whitespace-pre-line">{review.description}</p>
          <p className={MUTED}>Abgedeckte Änderungen{review.coveredChanges.length === 0 ? ': keine' : ':'}</p>
          {review.coveredChanges.length > 0 && <ul className="list-disc pl-5">
            {review.coveredChanges.map(entry => typeof entry === 'string'
              ? <li key={entry} className="wrap-anywhere">{coveredChangeText(changeById.get(uuidKey(entry)))}</li>
              : <li key={addressKey(entry)} className="wrap-anywhere"><AddressState address={entry} log={log} /></li>)}
          </ul>}
          <p className={MUTED}>Einzelprüfungen im Risikoprotokoll{review.riskReviews.length === 0 ? ': keine' : ':'}</p>
          {review.riskReviews.length > 0 && <ul className="list-disc pl-5">
            {review.riskReviews.map(address => <li key={addressKey(address)} className="wrap-anywhere"><AddressState address={address} log={log} /></li>)}
          </ul>}
          <RemoveControl section={reviews} kind="review" id={review.reviewId} label={`Prüfbeleg vom ${offsetDateTimeText(review.reviewedAt)}`} />
        </li>)}
      </ul>
    </Section>
    <Section id="risk-changes" title="Wesentliche Änderungen" count={changeRows.length} section={changes} addLabel="Änderungsanlass erfassen"
      form={<ChangeForm scope={scope} section={changes} />}>
      {changeRows.length === 0 && <p className={MUTED}>Noch kein Änderungsanlass erfasst.</p>}
      <ul className="space-y-3">
        {byTime(changeRows, change => change.occurredAt).map(change => {
          const covering = coveringReviews.get(uuidKey(change.changeId)) ?? [];
          return <li key={change.changeId} className="space-y-1 border-t border-[var(--color-border-default)] pt-2 first:border-t-0 first:pt-0">
            <p className="font-medium">{changeText(change)}</p>
            <p className="wrap-anywhere whitespace-pre-line">{change.description}</p>
            <p className={MUTED}>
              Quelle: {scopeBoundarySourceText(change.source)} ·
              Zuständigkeit: {change.responsibility.role}, {change.responsibility.party}
            </p>
            <p className={MUTED}>{coverageText(covering)}</p>
            <RemoveControl section={changes} kind="change" id={change.changeId} label={changeText(change)} blocked={covering.length > 0} />
          </li>;
        })}
      </ul>
    </Section>
  </>;
}
