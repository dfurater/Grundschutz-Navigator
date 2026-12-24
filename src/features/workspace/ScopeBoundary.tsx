import { foundationIndex } from '@/domain/scopeFoundations';
import { evidenceStateKey, itemEvidenceFindings } from '@/domain/scopeEvidence';
import { SCOPE_ITEM_DETAILS } from '@/domain/scopeItems';
import { ConflictLink } from '@/features/workspace/ScopeFoundationsSummary';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import {
  SCOPE_BOUNDARY_DETAILS, scopeBoundaryInput, scopeBoundarySourceText, scopeBoundaryState,
  boundaryDraftBase, boundaryItem, sameBoundaryInput, startBoundaryDraft, type ScopeBoundaryDraft, type ScopeBoundaryInput,
} from '@/domain/scopeBoundary';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { MethodikDecisionLine, MethodikDecisionPanel } from '@/features/workspace/MethodikDecision';
import type { DecisionTexts } from '@/features/workspace/MethodikDecisionDialog';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import type { MethodikStand } from '@/state/WorkspaceContext';
import { EvidenceSection, EvidenceSummary, ItemStateChip, ScopeStatusChip, useEvidenceFindings, useEvidencePick } from '@/features/workspace/ScopeEvidence';

const PANEL = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)]';
const LABEL = 'text-xs font-medium text-[var(--color-text-secondary)]';

function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <>
      <dt className="text-[var(--color-text-secondary)]">{term}</dt>
      <dd className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere text-[var(--color-text-primary)] sm:mb-0">{children}</dd>
    </>
  );
}

const notRecorded = (scope: WorkspaceScope) => boundaryItem(scope.items) ? undefined : 'Abgrenzung nicht erfasst.';

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Texte und Fakten der Leitungsfreigabe; sie beschreiben genau den gelesenen Stand, den die Freigabe bindet. */
function useBoundaryDecisionTexts(): DecisionTexts {
  const { evidenceStates } = useWorkspace();
  // Der gebundene Hash lässt Rollen aus (`methodikProjection()`); gezählt wird nur, was er bindet.
  const foundations = ({ scope }: MethodikStand) => foundationIndex(scope.items).active.filter(item => item.category !== 'scope' && item.category !== 'roles');
  // Der Hash bindet auch ersetzte Einträge; sie stehen deshalb getrennt im Umfang.
  const replaced = (stand: MethodikStand) => {
    const count = stand.scope.items.filter(item => item.category !== 'scope' && item.category !== 'roles').length - foundations(stand).length;
    return count ? [counted(count, 'ersetzter Eintrag', 'ersetzte Einträge')] : [];
  };
  const evidence = ({ scope }: MethodikStand) => {
    if (scope.evidence.length === 0) return 'keine';
    const findings = itemEvidenceFindings(scope.evidence.map(row => row.evidenceId), scope.evidence, row => evidenceStates?.get(evidenceStateKey(scope.scopeId, row)));
    const count = (kind: string) => findings.filter(finding => finding.kind === kind).length;
    const notes = [count('unresolved') && `${count('unresolved')} nicht auflösbar`, count('external') && `${count('external')} extern referenziert`].filter(Boolean);
    return [`${scope.evidence.length} zugeordnet`, ...(notes.length || count('pending') ? notes : ['alle auflösbar'])].join(' · ');
  };
  return {
    label: 'Abgrenzung',
    subject: 'Die Abgrenzung',
    bound: ({ scope }) => `Die Freigabe gilt für „${scope.name}“ mit Name, Abgrenzung, allen gemeinsamen Grundlagen außer Rollen, Belegen und zugeordneten Verbünden in diesem gespeicherten Stand:`,
    facts: stand => {
      const item = boundaryItem(stand.scope.items);
      const entries = foundations(stand);
      return [
        ['Abgrenzung', scopeBoundarySourceText(item?.source) || 'ohne Quelle'],
        ['Gemeinsame Grundlagen', [`${counted(entries.length, 'Eintrag', 'Einträge')} in ${new Set(entries.map(entry => entry.category)).size} von ${Object.keys(SCOPE_ITEM_DETAILS).length - 1} Kategorien`, ...replaced(stand)].join(' · ')],
        ['Belege', evidence(stand)],
        ['Informationsverbünde', stand.members.map(member => member.name).join(', ') || 'keine'],
        ['Zuständigkeit', [item?.responsibility?.role, item?.responsibility?.party].filter(Boolean).join(' · ') || 'nicht erfasst'],
      ];
    },
    summary: stand => {
      const source = boundaryItem(stand.scope.items)?.source;
      return [
        ['Abgrenzung', source?.version].filter(Boolean).join(' '),
        counted(foundations(stand).length, 'Grundlageneintrag', 'Grundlageneinträge'),
        ...replaced(stand),
        counted(stand.scope.evidence.length, 'Beleg', 'Belege'),
        counted(stand.members.length, 'Verbund', 'Verbünde'),
      ].join(' · ');
    },
  };
}

function boundaryAction(writable: boolean, present: boolean): string {
  if (!present) return 'Abgrenzung erfassen';
  return writable ? 'Abgrenzung bearbeiten' : 'Abgrenzung ansehen';
}

/** Karte „Abgrenzung“ der Anwendungsbereichsübersicht; der Quellenstand stammt nur aus `source`, nie aus `savedAt`. */
export function ScopeBoundaryCard({ scope, writable, onEdit }: Readonly<{ scope: WorkspaceScope; writable: boolean; onEdit: (trigger: HTMLButtonElement) => void }>) {
  const item = boundaryItem(scope.items);
  const state = scopeBoundaryState(item);
  const conflicts = item ? foundationIndex(scope.items).findings(item).conflicts : [];
  const findings = useEvidenceFindings(scope, item);
  const source = scopeBoundarySourceText(item?.source);
  const responsibility = [item?.responsibility?.role, item?.responsibility?.party].filter(Boolean).join(' · ');
  return (
    <section aria-labelledby="scope-abgrenzung" className={`${PANEL} space-y-3 p-4`}>
      <h2 id="scope-abgrenzung" className="text-base font-semibold leading-snug text-[var(--color-text-primary)]">Abgrenzung</h2>
      {item?.content && <p className="whitespace-pre-line break-words text-sm text-[var(--color-text-primary)]">{item.content}</p>}
      <dl className="grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-2">
        <Row term="Abgrenzung">
          {state.kind === 'missing' ? <ScopeStatusChip kind="missing" /> : <ItemStateChip scope={scope} item={item} findings={findings} missing={state.kind === 'open' ? state.missing.length : 0} />}
          {source && <span>{source}</span>}
        </Row>
        {state.kind === 'open' && <Row term="Noch offen">{state.missing.join(', ')}</Row>}
        {conflicts.length > 0 && <Row term="Widerspruch mit">{conflicts.map(peer => <ConflictLink key={peer.itemId} scope={scope} peer={peer} short />)}</Row>}
        {item && <Row term="Belege"><div className="w-full"><EvidenceSummary findings={findings} /></div></Row>}
        <Row term="Zuständigkeit">{responsibility ? <span>{responsibility}</span> : <ScopeStatusChip kind="missing" />}</Row>
        <Row term="Leitungsfreigabe"><MethodikDecisionLine subject={{ kind: 'scope', scopeId: scope.scopeId }} missing={notRecorded} /></Row>
      </dl>
      {/* Bei Schreibsperre bleibt eine vorhandene Abgrenzung im schreibgeschützten Editor lesbar. */}
      <button type="button" id={item && `edit-${item.itemId}`} disabled={!writable && !item} onClick={(event) => onEdit(event.currentTarget)}
        className={`flex min-h-touch items-center rounded text-sm font-semibold catalog-prose-link disabled:cursor-not-allowed disabled:opacity-60 desktop:min-h-0 ${FOCUS_RING}`}>
        {boundaryAction(writable, item !== undefined)}<span aria-hidden="true">&nbsp;→</span>
      </button>
    </section>
  );
}

function Field({ label, value, onChange, multiline = false, type = 'text' }: Readonly<{
  label: string; value: string; onChange: (value: string) => void; multiline?: boolean; type?: 'text' | 'date';
}>) {
  const id = useId();
  const common = { id, value, autoComplete: 'off', spellCheck: false, className: `mt-1 ${INPUT}` } as const;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {multiline
        ? <textarea {...common} rows={3} onChange={(event) => onChange(event.target.value)} />
        : <input {...common} type={type} onChange={(event) => onChange(event.target.value)} />}
    </div>
  );
}

/**
 * Ansicht „Abgrenzung erfassen“ als lokaler Zustand der Übersicht. Konflikt, Speicherfehler und Routenwechsel
 * behalten die Eingabe; „Abbrechen“ verwirft sie ohne Schreibvorgang.
 */
export function ScopeBoundaryEditor({ scopeId, onClose, onSaved }: Readonly<{ scopeId: string; onClose: () => void; onSaved: () => void }>) {
  const { writable, scopes, saveScopeBoundary, boundaryDrafts } = useWorkspace();
  const scope = scopes?.find((entry) => entry.scopeId === scopeId);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  // Eingabe und Vergleichsstand bleiben ein Paar und überdauern Routenwechsel; nur „Abbrechen“ oder Speichern verwirft sie.
  const [draft, setDraft] = useState<ScopeBoundaryDraft | undefined>(() => boundaryDrafts.get(scopeId) ?? (scope && startBoundaryDraft(scope)));
  // Jedes Ergebnis ist ein neues Objekt, damit auch ein wiederholter Fehlschlag den Fokus erneut setzt.
  const [failure, setFailure] = useState<{ kind: 'conflict' | 'failed' } | null>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  // Während des Speicherns ist „Speichern“ gesperrt und verliert den Fokus; er geht auf die Fehlerstelle, von der Tab zur Wiederherstellungsaktion führt.
  useLayoutEffect(() => { if (failure) failureRef.current?.focus(); }, [failure]);
  const [busy, setBusy] = useState(false);
  // Formular- und Belegschreiben schließen einander aus; beide schreiben denselben Bereich unter CAS.
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const input = draft?.input ?? scopeBoundaryInput(undefined);
  const change = (next: ScopeBoundaryDraft) => { boundaryDrafts.set(scopeId, next); setDraft(next); };
  const set = (key: keyof ScopeBoundaryInput) => (value: string) => { if (draft) change({ ...draft, input: { ...draft.input, [key]: value } }); };
  // Neuerer Inhalt gilt erst nach ausdrücklichem Laden und ersetzt dann die Eingabe; ein nur fortgeschriebener Stempel gilt sofort.
  const base = scope && draft ? boundaryDraftBase(draft, scope) : null;
  const newer = scope && draft && base === null ? scope : undefined;
  const loadCurrent = () => {
    if (!newer) return;
    change(startBoundaryDraft(newer));
    setFailure(null);
    // Die Aktion verschwindet mit dem Laden; der Fokus geht an den Anfang der Ansicht.
    heading.current?.focus();
  };

  const save = async () => {
    if (busy || evidenceBusy || !scope || !draft) return;
    setBusy(true);
    const saved = draft;
    const result = await saveScopeBoundary(scope.scopeId, base ?? saved.base, saved.input);
    setBusy(false);
    if (result.ok) {
      // Ein nach einem Routenwechsel neu begonnener Entwurf ersetzt den Eintrag und bleibt erhalten.
      if (boundaryDrafts.get(scopeId) === saved) boundaryDrafts.delete(scopeId);
      onSaved();
    } else setFailure({ kind: result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed' });
  };
  const cancel = () => {
    boundaryDrafts.delete(scopeId);
    onClose();
  };
  // Belege gehören zur gespeicherten Abgrenzung; ihre Writer schreiben den Bereich fort, `boundaryDraftBase` übernimmt den neuen Stempel.
  const stored = scope && boundaryItem(scope.items);
  const pick = useEvidencePick(Boolean(stored));
  const decisionTexts = useBoundaryDecisionTexts();
  // Freigegeben wird nur, was das Formular zeigt; geprüft wird genau der Stand, den die Freigabe binden würde.
  const unsaved = (bound: WorkspaceScope) => {
    if (!draft) return undefined;
    if (boundaryDraftBase(draft, bound) === null) return 'die Abgrenzung ist inzwischen geändert; erst abbrechen und erneut öffnen.';
    return sameBoundaryInput(draft.input, draft.baseInput) ? undefined : 'erst die Änderungen der Abgrenzung speichern oder verwerfen.';
  };
  useLayoutEffect(() => { if (pick.targetLost) heading.current?.focus(); }, [pick.targetLost]);

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
      {pick.picking && scope && stored && <EvidencePickPage scope={scope} item={stored} label="Abgrenzung" onClose={pick.close} onSaved={pick.close} />}
      <div hidden={pick.picking} className="space-y-4">
      <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">{boundaryAction(writable, scope !== undefined && boundaryItem(scope.items) !== undefined)}</h1>
      <WorkspaceNotices />
      {pick.targetLost && <output>Die Abgrenzung ist nicht mehr vorhanden. Die Belegauswahl wurde beendet.</output>}
      {scope && <MethodikDecisionPanel subject={{ kind: 'scope', scopeId: scope.scopeId }} title="Leitungsfreigabe der Abgrenzung" texts={decisionTexts}
        missing={notRecorded} unsaved={unsaved} busy={busy || evidenceBusy} />}
      <form className="max-w-3xl space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={!writable || busy || !draft} className="space-y-4">
          <section aria-labelledby="abgrenzung-inhalt" className={`${PANEL} space-y-3 p-4`}>
            <h2 id="abgrenzung-inhalt" className="text-base font-semibold">Abgrenzung</h2>
            <Field label="Zusammenfassung" value={input.content} onChange={set('content')} multiline />
            {SCOPE_BOUNDARY_DETAILS.map(([key, label]) => (
              <Field key={key} label={label} value={input[key]} onChange={set(key)} multiline />
            ))}
          </section>
          <section aria-labelledby="abgrenzung-quelle" className={`${PANEL} grid gap-3 p-4 sm:grid-cols-3`}>
            <h2 id="abgrenzung-quelle" className="text-base font-semibold sm:col-span-3">Quelle und Stand</h2>
            <Field label="Quelle" value={input.sourceLabel} onChange={set('sourceLabel')} />
            <Field label="Version" value={input.sourceVersion} onChange={set('sourceVersion')} />
            <Field label="Datum" type="date" value={input.sourceIssuedAt} onChange={set('sourceIssuedAt')} />
          </section>
          <section aria-labelledby="abgrenzung-zustaendigkeit" className={`${PANEL} grid gap-3 p-4 sm:grid-cols-2`}>
            <h2 id="abgrenzung-zustaendigkeit" className="text-base font-semibold sm:col-span-2">Zuständigkeit</h2>
            <Field label="Rolle" value={input.role} onChange={set('role')} />
            <Field label="Zuständige Stelle" value={input.party} onChange={set('party')} />
          </section>
        </fieldset>
        {scope && stored && <EvidenceSection scope={scope} item={stored} label="Abgrenzung" onPick={pick.open} onWritten={() => undefined} locked={busy} onBusy={setEvidenceBusy} />}
        {failure && (
          <div ref={failureRef} tabIndex={-1} className="space-y-2 focus:outline-none">
            {failure.kind === 'failed' && <p role="alert" className="text-sm text-[var(--color-danger-text)]">Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.</p>}
            {failure.kind === 'conflict' && (
              <>
                <p role="alert" className="text-sm text-[var(--color-danger-text)]">
                  {newer
                    ? 'Abgrenzung inzwischen geändert. Nichts gespeichert. Die Eingabe bleibt erhalten; „Aktuellen Stand laden“ ersetzt sie durch die gespeicherte Abgrenzung.'
                    : 'Anwendungsbereich inzwischen geändert. Nichts gespeichert. Die Eingabe bleibt erhalten.'}
                </p>
                {newer && <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={loadCurrent}>Aktuellen Stand laden</Button>}
              </>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className={ROW_BUTTON} disabled={!writable || busy || evidenceBusy || !draft}>Speichern</Button>
          {/* Gesperrt während des Speicherns: Ein später eintreffendes Ergebnis darf keine neu geöffnete Ansicht schließen. */}
          <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={cancel}>Abbrechen</Button>
        </div>
      </form>
      </div>
    </div>
  );
}

/**
 * Übersicht mit der Ansicht „Abgrenzung erfassen“ als lokalem Zustand, keine Route. Die Rückkehr fokussiert
 * den Auslöser, nach dem Speichern die Seitenüberschrift.
 */
export function ScopeBoundaryArea({ scopeId, title, children }: Readonly<{
  scopeId: string;
  title: ReactNode;
  children: (edit: (trigger: HTMLButtonElement) => void, editing: boolean) => ReactNode;
}>) {
  const [edit, setEdit] = useState<{ open: boolean; trigger: HTMLButtonElement; saved?: boolean }>();
  const overview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!edit || edit.open) return;
    if (!edit.saved) edit.trigger.focus();
    if (edit.saved || document.activeElement !== edit.trigger) overview.current?.querySelector('h1')?.focus();
  }, [edit]);
  const editing = edit?.open === true;
  return (
    <>
      {title}
      {editing && (
        <ScopeBoundaryEditor scopeId={scopeId}
          onClose={() => setEdit((current) => current && { ...current, open: false })}
          onSaved={() => setEdit((current) => current && { ...current, open: false, saved: true })} />
      )}
      <div ref={overview} hidden={editing}>{children((trigger) => setEdit({ open: true, trigger }), editing)}</div>
    </>
  );
}
