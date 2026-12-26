import { useCallback, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { sameSubject, type MethodikSubject, type MethodikDecision, type MethodikStand } from '@/domain/methodikDecision';
import { isIssuedAt } from '@/domain/scopeBoundary';
import { foundationIndex } from '@/domain/scopeFoundations';
import { isInstitutionManagement, uuidKey } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING, UuidText } from '@/features/workspace/DocumentMarks';
import { shortHash } from '@/features/workspace/ssp/SspProcessApproval';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { DESKTOP_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useWorkspace } from '@/hooks/useWorkspace';
import { serializeWorkspaceJsonSorted } from '@/domain/workspaceJson';
import type { MethodikDecisionDraft } from '@/state/WorkspaceContext';

export const TERM = 'text-[var(--color-text-secondary)]';
export const NOTE = 'text-xs text-[var(--color-text-secondary)]';
const BOX = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] p-3';
export const FACTS = 'grid gap-x-6 gap-y-0.5 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:gap-y-2';
export const LINK = `inline-flex min-h-touch items-center rounded text-xs desktop:min-h-0 font-semibold catalog-prose-link ${FOCUS_RING}`;
export const MODES = {
  approved: { title: 'Freigabe dokumentieren', confirm: 'Freigabe dokumentieren', compact: 'Freigeben', date: 'Freigegeben am', reason: 'Begründung', placeholder: 'Was wurde vorgelegt und geprüft?', done: 'Freigabe dokumentiert' },
  withdrawn: { title: 'Freigabe zurücknehmen', confirm: 'Rücknahme dokumentieren', compact: 'Zurücknehmen', date: 'Zurückgenommen am', reason: 'Anlass', placeholder: 'Warum wird die Freigabe zurückgenommen?', done: 'Rücknahme dokumentiert' },
} as const;
export const CONFLICT = 'Bei Konflikt ist keine neue Entscheidung möglich. Verlauf prüfen oder eine Sicherung wiederherstellen.';

export const day = (value: string) => value.split('-').reverse().join('.');
/** Der erklärte Kalendertag, wie er geschrieben steht, ohne Umrechnung in die Zeitzone des Geräts. */
export const decisionDay = (decidedAt: string) => day(decidedAt.slice(0, 10));

export type Mode = keyof typeof MODES;
/** Grund gegen eine Freigabe des übergebenen Stands; der Dialog prüft ihn auch nach „Stand neu laden“. */
export type Obstacle = (bound: WorkspaceScope, stand: MethodikStand) => string | undefined;

export function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return <>
    <dt className={TERM}>{term}</dt>
    <dd className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 tabular-nums wrap-anywhere text-[var(--color-text-primary)] sm:mb-0">{children}</dd>
  </>;
}

/** Aktive Rollen mit Bezeichnung; nur sie nimmt der Speicher als entscheidende Rolle an. */
export function decisionRoles(scope: WorkspaceScope) {
  return foundationIndex(scope.items).active.flatMap(item =>
    item.category === 'roles' && item.details.role ? [{ itemId: item.itemId, title: item.details.role, lead: isInstitutionManagement(item) }] : []);
}

type Errors = Partial<Record<keyof MethodikDecisionDraft, string>>;

function draftErrors(draft: MethodikDecisionDraft, mode: Mode, roleKnown: boolean, unreadable: (name: keyof MethodikDecisionDraft) => boolean): Errors {
  const errors: Errors = {};
  if (!roleKnown) errors.roleItemId = 'Rolle fehlt.';
  if (!draft.party.trim()) errors.party = 'Partei fehlt.';
  if (unreadable('decidedAt') || (draft.decidedAt && !isIssuedAt(draft.decidedAt))) errors.decidedAt = 'Datum ist ungültig.';
  else if (!draft.decidedAt) errors.decidedAt = 'Datum fehlt.';
  // Ein unvollständig getipptes Datum meldet das Feld als leeren Wert; ohne diese Prüfung entstünde eine unbefristete Freigabe.
  if (mode === 'approved' && (unreadable('validUntil') || (draft.validUntil && !isIssuedAt(draft.validUntil)))) errors.validUntil = 'Datum ist ungültig.';
  if (!draft.reason.trim()) errors.reason = `${MODES[mode].reason} fehlt.`;
  return errors;
}

/** Woran die Eingaben hängen: die zurückzunehmende Freigabe oder der freizugebende Stand. */
/** Eine Rücknahme bindet den ganzen Inhalt der Freigabe: Eine Sicherung kann dieselbe ID mit anderem Inhalt führen. */
const draftTarget = ({ result }: MethodikStand, mode: Mode) => (mode === 'withdrawn' ? result.latest && serializeWorkspaceJsonSorted(result.latest) : result.current?.hash) ?? '';

/** Warum der gelesene Stand die gewählte Entscheidung nicht zulässt, etwa nach „Stand neu laden“. */
function refusal({ result, order }: MethodikStand, mode: Mode, absent?: string): string | undefined {
  if (!result.current || (absent && order?.state === 'conflict')) return `${absent ?? 'Kein aktiver Eintrag trägt diesen Gegenstand mehr.'} Eine ${mode === 'approved' ? 'Freigabe' : 'Rücknahme'} ist nicht möglich.`;
  if (result.state === 'conflict') return CONFLICT;
  if (mode === 'approved') return result.state === 'approved' ? 'Für diesen Stand liegt inzwischen eine Freigabe vor.' : undefined;
  return result.latest?.decision === 'approved' ? undefined : 'Die Freigabe ist inzwischen zurückgenommen.';
}

function Field({ label, optional = false, error, hint, warning, link, children }: Readonly<{
  label: string; optional?: boolean; error?: string; hint?: string; warning?: string; link?: ReactNode;
  children: (props: Pick<HTMLAttributes<HTMLElement>, 'id' | 'className' | 'aria-invalid' | 'aria-required' | 'aria-describedby'>) => ReactNode;
}>) {
  const id = useId();
  const note = warning ?? hint;
  const described = [note && `${id}-note`, error && `${id}-error`].filter(Boolean).join(' ');
  return <div className="min-w-0 space-y-1">
    <label htmlFor={id} className="block text-sm font-semibold">{label}{optional && <span className="font-normal text-[var(--color-text-secondary)]"> (optional)</span>}</label>
    {children({ id, className: `${INPUT} aria-invalid:border-[var(--color-danger-text)]`, 'aria-invalid': error ? true : undefined, 'aria-required': !optional, 'aria-describedby': described || undefined })}
    {note && <p className={warning ? 'text-xs font-medium text-[var(--color-warning-text)]' : NOTE}><span id={`${id}-note`}>{note}</span></p>}
    {error && <p id={`${id}-error`} className="text-xs font-medium text-[var(--color-danger-text)]">{error}</p>}
    {link}
  </div>;
}

function roleWarning(roles: ReturnType<typeof decisionRoles>, chosen: { readonly lead: boolean } | undefined): string | undefined {
  if (!roles.some(role => role.lead)) return 'Keine erfasste Rolle ist als Institutionsleitung gekennzeichnet. Die Entscheidung wird mit Befund gespeichert.';
  return chosen && !chosen.lead ? 'Diese Rolle ist nicht als Institutionsleitung gekennzeichnet. Die Entscheidung wird mit diesem Befund gespeichert.' : undefined;
}

export function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Belege im Umfang einer Freigabe; `unresolvedTargets` zählt lokale Ziele aus derselben Lesung wie der gebundene Hash und fehlt ohne ihn.
 * Referenzen der Einträge ohne Belegzeile bindet der Hash mit; sie zählen als nicht auflösbar.
 */
export function boundEvidenceText(rows: WorkspaceScope['evidence'], items: WorkspaceScope['items'], unresolvedTargets?: number): string {
  const known = new Set(rows.map(row => uuidKey(row.evidenceId)));
  const orphaned = new Set(items.flatMap(item => item.evidenceIds.map(uuidKey)).filter(id => !known.has(id))).size;
  const total = rows.length + orphaned;
  if (total === 0) return 'keine';
  const external = rows.filter(row => row.target.kind === 'external');
  const unavailable = external.filter(row => row.unavailableReason).length;
  const unresolved = unavailable + (unresolvedTargets ?? 0) + orphaned;
  const referenced = external.length - unavailable;
  const unknown = unresolvedTargets === undefined && rows.length > external.length;
  const notes = [unresolved && `${unresolved} nicht auflösbar`, referenced && `${referenced} extern referenziert`, unknown && 'Auflösung unbekannt'].filter(Boolean);
  return [`${total} zugeordnet`, ...(notes.length ? notes : ['alle auflösbar'])].join(' · ');
}

/** Von der Freigabe gemeinsam gebundene Einträge; lange Texte brechen in den drei Spalten um. */
function BoundTable({ rows: [head, ...rows] }: Readonly<{ rows: readonly (readonly string[])[] }>) {
  return <table className="w-full table-fixed border border-[var(--color-border-default)] text-left">
    <thead className="bg-[var(--color-surface-subtle)] text-xs uppercase tracking-wide text-[var(--color-text-secondary)]">
      <tr>{head.map(cell => <th key={cell} scope="col" className="px-3 py-2 font-semibold wrap-break-word hyphens-auto">{cell}</th>)}</tr>
    </thead>
    <tbody className="divide-y divide-[var(--color-border-subtle)]">
      {rows.map(([itemId, ...cells]) => <tr key={itemId}>{cells.map((cell, index) => <td key={head[index]} className="px-3 py-2 align-top whitespace-pre-wrap wrap-break-word hyphens-auto"><UuidText text={cell} /></td>)}</tr>)}
    </tbody>
  </table>;
}

export interface DecisionTexts {
  /** Gegenstand in Dialogtitel und Bestätigung, benannt nach dem vorgelegten Stand. */
  readonly label: (stand: MethodikStand) => string;
  /** Gegenstand mit Artikel am Satzanfang. */
  readonly subject: string;
  /** Was die Freigabe bindet, vor dem gebundenen Hash. */
  readonly bound: (stand: MethodikStand) => string;
  /** Wodurch die Freigabe überholt wird, falls genauer benennbar als „der Stand“. */
  readonly outdated?: string;
  /** Meldung beim Speicherkonflikt, falls andere Daten als der Gegenstand selbst sie auslösen. */
  readonly conflict?: string;
  /** Eigene Darstellung der Vorlage zwischen gebundenem Stand und Angaben; der Dialog ist dafür breiter. */
  readonly content?: (stand: MethodikStand) => ReactNode;
  readonly facts: (stand: MethodikStand) => readonly (readonly [string, string])[];
  /** Mehrere gemeinsam gebundene Einträge: zuerst die Spaltenköpfe, dann je Eintrag seine ID und die Zellen. */
  readonly table?: (stand: MethodikStand) => readonly (readonly string[])[];
  /** Umfang des gebundenen Stands, solange er dem gespeicherten entspricht. */
  readonly summary: (stand: MethodikStand) => string;
}

export function DecisionDialog({ mode, subject, texts, opened, missing, unsaved, today, refresh, onClose, onDone }: Readonly<{
  mode: Mode;
  subject: MethodikSubject;
  texts: DecisionTexts;
  /** Beim Öffnen gezeigter Stand; er wechselt nur durch „Stand neu laden“, nie unbemerkt. */
  opened: MethodikStand;
  /** Fehlende Vorbedingung des Gegenstands. */
  missing?: Obstacle;
  /** Warum die Ansicht hinter dem Dialog den Gegenstand anders zeigt als der zu bindende Stand. */
  unsaved?: Obstacle;
  today: string;
  refresh: () => Promise<MethodikStand | undefined>;
  onClose: () => void;
  /** Die gespeicherte Entscheidung und der Stand, der ihr im Dialog zugrunde lag. */
  onDone: (saved: MethodikDecision, stand: MethodikStand) => Promise<void>;
}>) {
  const { writable, appendMethodikDecision, methodikDecisionDrafts } = useWorkspace();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const location = useLocation();
  const text = MODES[mode];
  const [stand, setStand] = useState(opened);
  const roles = decisionRoles(stand.scope);
  // Begonnene Eingaben überdauern jeden Weg aus dem Dialog außer Abbrechen und Speichern, auch den zu den Rollen.
  const draftKey = `${mode} ${JSON.stringify(subject)}`;
  const [draft, setDraft] = useState<MethodikDecisionDraft>(() => {
    const leads = roles.filter(role => role.lead);
    return methodikDecisionDrafts.get(subject.scopeId)?.get(draftKey) ?? { roleItemId: leads.length === 1 ? leads[0].itemId : '', party: '', decidedAt: today, validUntil: '', reason: '', target: draftTarget(opened, mode) };
  });
  const role = roles.find(entry => uuidKey(entry.itemId) === uuidKey(draft.roleItemId));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly conflict: boolean; readonly limit: boolean }>();
  const form = useRef<HTMLDivElement>(null);
  const reload = useRef<HTMLButtonElement>(null);
  const first = mode === 'approved' ? 'party' : 'reason';
  const focusField = useCallback((name: string) => form.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus(), []);
  const takeOver = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (takeOver.current) takeOver.current.focus(); else focusField(first); }, [focusField, first, stand]);
  useLayoutEffect(() => { if (failure) (failure.conflict ? reload.current : form.current?.querySelector<HTMLElement>(`[name="${first}"]`))?.focus(); }, [failure, first]);
  const [invalid, setInvalid] = useState(0);
  useLayoutEffect(() => { if (invalid) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [invalid]);

  /** Nur Tippen und „Eingaben übernehmen“ ändern den Entwurf, nie das Ergebnis einer Lesung. */
  const keep = (next: MethodikDecisionDraft) => {
    methodikDecisionDrafts.set(subject.scopeId, new Map(methodikDecisionDrafts.get(subject.scopeId)).set(draftKey, next));
    setDraft(next);
  };
  const set = (name: keyof MethodikDecisionDraft) => (event: { readonly target: { readonly value: string } }) => {
    const { value } = event.target;
    keep({ ...draft, [name]: value });
    setErrors(current => ({ ...current, [name]: undefined }));
  };
  const discard = () => {
    const scoped = methodikDecisionDrafts.get(subject.scopeId);
    if (scoped?.get(draftKey) !== draft) return;
    scoped.delete(draftKey);
    if (!scoped.size) methodikDecisionDrafts.delete(subject.scopeId);
  };
  // Nach einem Speicherkonflikt, bei erreichter Sicherungsgrenze, ohne Gegenstand und bis zur erneuten Vorlage bleibt die Eingabe auch beim Abbrechen erhalten.
  const cancel = () => {
    if (!failure?.conflict && !failure?.limit && !differs && stand.result.current) discard();
    onClose();
  };
  const warning = roleWarning(roles, role);
  const differs = mode === 'approved' ? unsaved?.(stand.scope, stand) : undefined;
  const obstacle = missing?.(stand.scope, stand);
  const absent = mode === 'approved' ? obstacle : undefined;
  const refused = absent ?? refusal(stand, mode, obstacle) ?? (differs && `${text.title}: ${differs}`);
  // Wieder geöffnete oder neu vorgelegte Eingaben können zu einer anderen Freigabe oder einem anderen Stand gehören; sie gelten erst nach ausdrücklicher Übernahme.
  const moved = draft.target !== draftTarget(stand, mode);
  const adopt = () => {
    keep({ ...draft, target: draftTarget(stand, mode) });
    focusField(first);
  };
  const { latest, current } = stand.result;
  const facts = texts.facts(stand);

  const confirm = async () => {
    const found = draftErrors(draft, mode, role !== undefined, name =>
      form.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.validity.badInput === true);
    setErrors(found);
    if (Object.keys(found).length) { setInvalid(count => count + 1); return; }
    if (!role || !current || refused || moved) return;
    setBusy(true);
    setFailure(undefined);
    const declaration = {
      subject, roleItemId: role.itemId, party: draft.party.trim(), reason: draft.reason.trim(),
      // Erklärt wird ein Kalendertag; den Zeitpunkt der Erfassung hält `recordedAt` fest.
      decidedAt: `${draft.decidedAt}T12:00:00Z`,
    };
    const result = await appendMethodikDecision(latest && mode === 'withdrawn'
      ? { ...declaration, decision: 'withdrawn', withdraws: latest.decisionId }
      : { ...declaration, decision: 'approved', boundHash: current.hash, ...(draft.validUntil ? { validUntil: draft.validUntil } : {}) }, {
      savedAt: stand.scope.savedAt, lastSequence: stand.decisions.filter(row => sameSubject(row.subject, subject)).length, hash: current.hash,
      documents: stand.order?.documents,
    });
    if (result.ok) { discard(); await onDone(result.value, stand); return; }
    setBusy(false);
    setFailure({ conflict: result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT', limit: result.diagnostic.code === 'WORKSPACE_BACKUP_LIMIT_EXCEEDED' });
  };
  const [reloading, setReloading] = useState(false);
  const reloadStand = async () => {
    if (reloading) return;
    setReloading(true);
    const next = await refresh();
    setReloading(false);
    if (!next) return;
    setStand(next);
    setFailure(undefined);
  };

  return <ConfirmDialog open form wide={mode === 'approved' && texts.content !== undefined} title={`${text.title} · ${texts.label(stand)}`} confirmLabel={desktop ? text.confirm : text.compact} confirmVariant="primary"
    busy={busy} confirmDisabled={!writable || refused !== undefined || moved || failure?.conflict === true} onCancel={cancel} onDismiss={onClose} onConfirm={() => { void confirm(); }}>
    <div ref={form} className="space-y-4 p-1 text-[var(--color-text-primary)]">
      {failure && <div role="alert" className="space-y-1 rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] p-3 text-[var(--color-danger-text)]">
        <p className="font-semibold">Nicht gespeichert</p>
        <p>{failure.conflict && (texts.conflict ?? `${texts.subject} oder ihre Entscheidungen wurden inzwischen geändert, etwa in einem anderen Tab.`)}
          {failure.limit && `Die Sicherung würde die zulässige Größe überschreiten.${mode === 'withdrawn' ? ' Die Freigabe ist nicht zurückgenommen.' : ''} Bestand verkleinern, etwa Dokumente löschen, und erneut speichern.`}
          {!failure.conflict && !failure.limit && 'Lokal speichern fehlgeschlagen.'} Ihre Eingaben bleiben erhalten.</p>
        {failure.conflict && <Button ref={reload} variant="secondary" size="sm" className={`mt-1 ${ROW_BUTTON}`} onClick={() => { void reloadStand(); }}>Stand neu laden</Button>}
      </div>}
      {refused && <p role="alert" className="font-medium text-[var(--color-danger-text)]">{refused}</p>}
      {moved && !refused && !failure && <div role="alert" className={`${BOX} space-y-1`}>
        <p className="font-semibold">Diese Eingaben wurden zu einem anderen Stand begonnen.</p>
        <Button ref={takeOver} variant="secondary" size="sm" className={ROW_BUTTON} onClick={adopt}>Eingaben übernehmen</Button>
      </div>}
      {mode === 'approved' ? (current || absent) && <>
        <div className={BOX}>
          <p className="font-semibold">Gebundener Stand</p>
          <p className="whitespace-pre-wrap">{texts.bound(stand)} <span className="inline-block max-w-full break-all font-mono text-xs">{shortHash(current?.hash)}</span>. {texts.outdated ?? 'Ändert sich der Stand, wird sie „überholt“.'}</p>
        </div>
        {texts.table && <BoundTable rows={texts.table(stand)} />}
        {texts.content?.(stand)}
        {facts.length > 0 && <dl className={FACTS}>{facts.map(([term, value]) => <Row key={term} term={term}><span className="min-w-0 whitespace-pre-wrap"><UuidText text={value} /></span></Row>)}</dl>}
      </> : latest?.decision === 'approved' && <div className={`${BOX} space-y-1`}>
        <p className="font-semibold">Zurückgenommen wird</p>
        <dl className={FACTS}>
          {subject.kind === 'other' && <Row term="Vorlage">{texts.label(stand)}</Row>}
          <Row term="Freigabe"><span className="tabular-nums">Nr. {latest.sequence} · {decisionDay(latest.decidedAt)}</span></Row>
          <Row term="Partei">{latest.party}</Row>
          <Row term="Gebundener Stand"><span className="font-mono text-xs">{shortHash(latest.boundHash)}</span></Row>
        </dl>
      </div>}
      <fieldset disabled={busy || reloading} className="min-w-0 space-y-4">
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label="Rolle" error={errors.roleItemId} hint="Aus den Rollen der Gemeinsamen Grundlagen" warning={warning}
          link={warning && <Link to={buildScopeFoundationsUrl(subject.scopeId)} state={{ ...location.state, focusItem: role?.itemId ?? roles[0]?.itemId }}
            aria-disabled={busy || undefined} onClick={event => { if (busy) event.preventDefault(); else onClose(); }} className={LINK}>Rollen bearbeiten<span aria-hidden="true">&nbsp;→</span></Link>}>
          {props => <select {...props} name="roleItemId" value={role?.itemId ?? ''} onChange={set('roleItemId')}>
            <option value="">Rolle wählen</option>
            {roles.map(entry => <option key={entry.itemId} value={entry.itemId}>{entry.title}{entry.lead ? ' · Institutionsleitung' : ''}</option>)}
          </select>}
        </Field>
        <Field label="Partei" error={errors.party}>
          {props => <input {...props} name="party" autoComplete="off" placeholder="Name der entscheidenden Stelle" value={draft.party} onChange={set('party')} />}
        </Field>
        <Field label={text.date} error={errors.decidedAt}>
          {props => <input {...props} name="decidedAt" type="date" value={draft.decidedAt} onChange={set('decidedAt')} />}
        </Field>
        {mode === 'approved' && <Field label="Gilt bis" optional error={errors.validUntil}>
          {props => <input {...props} name="validUntil" type="date" value={draft.validUntil} onChange={set('validUntil')} />}
        </Field>}
      </div>
      <Field label={text.reason} error={errors.reason}>
        {props => <textarea {...props} name="reason" rows={3} placeholder={text.placeholder} value={draft.reason} onChange={set('reason')} />}
      </Field>
      </fieldset>
      <div className={BOX}>
        <p className="font-semibold">Hinweis</p>
        <p>Die Anwendung dokumentiert die erklärte Entscheidung der Institutionsleitung. Weder Identität noch Befugnis werden geprüft; es entsteht keine Signatur.</p>
      </div>
    </div>
  </ConfirmDialog>;
}
