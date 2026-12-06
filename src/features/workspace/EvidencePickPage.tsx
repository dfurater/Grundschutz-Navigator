import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { isIssuedAt, normalizeText } from '@/domain/scopeBoundary';
import { evidenceStateKey, itemEvidenceFindings, type EvidenceCandidate, type EvidencePickDraft, type ScopeEvidenceInput } from '@/domain/scopeEvidence';
import { uuidKey, type ScopeItem } from '@/domain/scopeItems';
import type { LocalId, ScopeId, WorkspaceResult, WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { standText } from '@/features/workspace/RequirementPackageState';
import { Facts } from '@/features/workspace/RestoreSheetParts';
import { EvidenceFindingView } from '@/features/workspace/ScopeEvidence';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { useWorkspace } from '@/hooks/useWorkspace';

const PANEL = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)]';
const CHOICE = 'flex min-h-touch cursor-pointer items-start gap-3 px-4 py-3 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-60 has-checked:bg-[var(--color-accent-soft)]';
const CHOICE_INPUT = `mt-0.5 shrink-0 accent-[var(--color-accent-default)] ${FOCUS_RING}`;
const META = 'block text-xs tabular-nums text-[var(--color-text-secondary)]';
const LABEL = 'text-xs font-medium text-[var(--color-text-secondary)]';

const EMPTY: EvidencePickDraft = { title: '', version: '', issuedAt: '', locator: '' };

function Field({ label, value, onChange, type = 'text' }: Readonly<{ label: string; value: string; onChange: (value: string) => void; type?: 'text' | 'date' }>) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <input id={id} type={type} value={value} autoComplete="off" spellCheck={false} className={`mt-1 ${INPUT}`} onChange={event => onChange(event.target.value)} />
    </div>
  );
}

function Radio({ name, checked, disabled = false, onSelect, children }: Readonly<{ name: string; checked: boolean; disabled?: boolean; onSelect: () => void; children: ReactNode }>) {
  return (
    <label className={CHOICE}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onSelect} className={CHOICE_INPUT} />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

function Candidate({ candidate }: Readonly<{ candidate: EvidenceCandidate }>) {
  return <>
    <span className="block break-words font-semibold text-[var(--color-text-primary)]">{candidate.title ?? candidate.rootType}</span>
    <span className={META}>
      <span className="font-mono">{candidate.rootType}</span>
      {candidate.version ? ` · Version ${candidate.version}` : ''}
      {candidate.lastModified ? ` · ${standText(candidate.lastModified)}` : ''}
    </span>
    {candidate.missingStand.length > 0 && <span className={META}>Fehlt: {candidate.missingStand.join(', ')}</span>}
  </>;
}

/**
 * Ansicht „Beleg zuordnen“ als lokaler Zustand eines Editors: vorhandene Belege des Bereichs, gespeicherte Dokumente aller
 * Verbünde dieses Anwendungsbereichs oder ein externer Fundort als passiver Text. Keine Vorauswahl; ein Konflikt ändert nichts.
 * Die Eingabe überdauert einen Routenwechsel in `evidencePickDrafts`; Abbrechen und erfolgreiches Zuordnen verwerfen sie.
 */
export function EvidencePickPage({ scope, item, label, onClose, onSaved }: Readonly<{
  scope: WorkspaceScope;
  item: ScopeItem;
  label: string;
  onClose: () => void;
  onSaved: (expected: string, written: WorkspaceScope) => void;
}>) {
  const { writable, verbuende, evidenceStates, evidencePickDrafts, listEvidenceCandidates, addScopeEvidence, assignScopeEvidence } = useWorkspace();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  const [reads, setReads] = useState(0);
  const [candidates, setCandidates] = useState<readonly EvidenceCandidate[] | 'failed' | null>(null);
  // Neu gelesen nach jedem Schreiben im Bereich: Die Vergleichswerte stammen aus der jeweils letzten Lesung.
  useEffect(() => {
    let current = true;
    void listEvidenceCandidates(scope.scopeId as ScopeId).then(result => { if (current) setCandidates(result.ok ? result.value : 'failed'); });
    return () => { current = false; };
  }, [listEvidenceCandidates, scope.scopeId, scope.savedAt, verbuende, reads]);
  const [draft, setDraft] = useState(() => evidencePickDrafts.get(scope.scopeId)?.get(item.itemId) ?? EMPTY);
  useEffect(() => {
    if (draft === EMPTY) return;
    const drafts = evidencePickDrafts.get(scope.scopeId) ?? new Map<string, EvidencePickDraft>();
    evidencePickDrafts.set(scope.scopeId, drafts);
    drafts.set(item.itemId, draft);
  }, [draft, evidencePickDrafts, scope.scopeId, item.itemId]);
  /** Mit `sent` nur dann, wenn kein neuerer Entwurf derselben Auswahl ihn ersetzt hat. */
  const discard = (sent?: EvidencePickDraft) => {
    const drafts = evidencePickDrafts.get(scope.scopeId);
    if (sent !== undefined && drafts?.get(item.itemId) !== sent) return;
    drafts?.delete(item.itemId);
    if (drafts?.size === 0) evidencePickDrafts.delete(scope.scopeId);
  };
  const update = (patch: Partial<EvidencePickDraft>) => setDraft(current => ({ ...current, ...patch }));
  const { choice, title, version, issuedAt, locator } = draft;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'conflict' | 'failed'>();
  const name = useId();

  const assigned = new Set(item.evidenceIds.map(uuidKey));
  const reusable = scope.evidence.filter(row => !assigned.has(uuidKey(row.evidenceId)) && row.unavailableReason === undefined);
  const members = (verbuende ?? []).filter(row => row.scopeId === scope.scopeId);
  const listed = Array.isArray(candidates) ? candidates : [];
  const chosen = choice?.kind === 'local' ? listed.find(candidate => candidate.localId === choice.localId && candidate.missingStand.length === 0) : undefined;
  const fresh = choice?.kind === 'local' || choice?.kind === 'external';
  const standGiven = normalizeText(version) !== '' || isIssuedAt(issuedAt);
  const complete = (choice?.kind === 'existing' && reusable.some(row => uuidKey(row.evidenceId) === uuidKey(choice.evidenceId)))
    || (fresh && normalizeText(title) !== '' && standGiven && (issuedAt === '' || isIssuedAt(issuedAt))
      && (choice.kind === 'external' ? normalizeText(locator) !== '' : chosen !== undefined));

  const pickLocal = (candidate: EvidenceCandidate) => {
    // Vom zuvor gewählten Dokument übernommene, unveränderte Angaben folgen dem neuen Dokument; eigene Eingaben bleiben.
    // Verglichen wird mit dem damals übernommenen Wert, nicht mit dem inzwischen neu gelesenen Kandidaten.
    const follows = (value: string, taken: string | undefined) => value === '' || value === taken;
    const auto = { title: candidate.title ?? '', version: candidate.version ?? '' };
    update({
      choice: { kind: 'local', localId: candidate.localId },
      auto,
      ...(follows(title, draft.auto?.title) ? { title: auto.title } : {}),
      ...(follows(version, draft.auto?.version) ? { version: auto.version } : {}),
    });
  };

  const confirm = async () => {
    if (busy || !complete || !choice) return;
    setBusy(true);
    const sent = draft;
    const expected = scope.savedAt;
    const stand = { title, ...(version ? { sourceVersion: version } : {}), ...(issuedAt ? { issuedAt } : {}) };
    let result: WorkspaceResult<WorkspaceScope>;
    if (choice.kind === 'existing') result = await assignScopeEvidence(scope.scopeId, expected, item.itemId, choice.evidenceId, true);
    else if (choice.kind === 'external') result = await addScopeEvidence(scope.scopeId, { savedAt: expected }, item.itemId, { ...stand, target: { kind: 'external', locator } });
    else {
      const input: ScopeEvidenceInput = { ...stand, target: { kind: 'local-document', localId: choice.localId as LocalId } };
      result = await addScopeEvidence(scope.scopeId, { savedAt: expected, target: { savedAt: chosen?.savedAt ?? '', verbundSavedAt: chosen?.verbundSavedAt ?? '' } }, item.itemId, input);
    }
    setBusy(false);
    if (result.ok) {
      discard(sent);
      onSaved(expected, result.value);
    }
    else setFailure(result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed');
  };

  return (
    <div className="space-y-4">
      <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">Beleg zuordnen</h1>
      <WorkspaceNotices />
      <form className="max-w-2xl space-y-4" onSubmit={event => { event.preventDefault(); void confirm(); }}>
        <Facts rows={[['Anwendungsbereich', scope.name], ['Eintrag', label]]} />
        <fieldset disabled={!writable || busy} className="space-y-4">
          {reusable.length > 0 && <div>
            <h2 className="mb-2 text-sm font-semibold">Vorhandener Beleg</h2>
            <ul className={`${PANEL} divide-y divide-[var(--color-border-subtle)]`}>
              {reusable.map(evidence => {
                const [finding] = itemEvidenceFindings([evidence.evidenceId], scope.evidence, row => evidenceStates?.get(evidenceStateKey(scope.scopeId, row)));
                return <li key={evidence.evidenceId}>
                  <Radio name={name} checked={choice?.kind === 'existing' && choice.evidenceId === evidence.evidenceId} disabled={finding.kind === 'unresolved'}
                    onSelect={() => update({ choice: { kind: 'existing', evidenceId: evidence.evidenceId } })}>
                    <EvidenceFindingView finding={finding} />
                  </Radio>
                </li>;
              })}
            </ul>
          </div>}
          <div>
            <h2 className="mb-2 text-sm font-semibold">Lokales Dokument</h2>
            {candidates === null && <p className="text-sm text-[var(--color-text-secondary)]">Dokumente werden gelesen…</p>}
            {candidates === 'failed' && <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-[var(--color-danger-text)]">Dokumente nicht lesbar.</p>
              <Button variant="secondary" className={ROW_BUTTON} onClick={() => { setCandidates(null); setReads(value => value + 1); }}>Erneut lesen</Button>
            </div>}
            {Array.isArray(candidates) && candidates.length === 0 && <p className="text-sm text-[var(--color-text-secondary)]">Kein Dokument in den Informationsverbünden dieses Anwendungsbereichs</p>}
            {members.map(verbund => {
              const own = listed.filter(candidate => candidate.verbundId === verbund.verbundId);
              return own.length > 0 && <div key={verbund.verbundId} className="mb-2">
                <p className={`${META} mb-1 wrap-anywhere`}>{verbund.name}</p>
                <ul className={`${PANEL} divide-y divide-[var(--color-border-subtle)]`}>
                  {own.map(candidate => <li key={candidate.localId}>
                    <Radio name={name} checked={choice?.kind === 'local' && choice.localId === candidate.localId} disabled={candidate.missingStand.length > 0} onSelect={() => pickLocal(candidate)}>
                      <Candidate candidate={candidate} />
                    </Radio>
                  </li>)}
                </ul>
              </div>;
            })}
          </div>
          <div>
            <h2 className="mb-2 text-sm font-semibold">Externer Fundort</h2>
            <ul className={PANEL}>
              <li><Radio name={name} checked={choice?.kind === 'external'} onSelect={() => update({ choice: { kind: 'external' } })}>
                <span className="font-semibold text-[var(--color-text-primary)]">Fundort als Text erfassen</span>
              </Radio></li>
            </ul>
          </div>
          {fresh && <section aria-labelledby={`${name}-angaben`} className={`${PANEL} grid gap-3 p-4 sm:grid-cols-3`}>
            <h2 id={`${name}-angaben`} className="text-base font-semibold sm:col-span-3">Angaben zum Beleg</h2>
            <div className="sm:col-span-3"><Field label="Titel" value={title} onChange={value => update({ title: value })} /></div>
            {choice.kind === 'external' && <div className="sm:col-span-3"><Field label="Fundort" value={locator} onChange={value => update({ locator: value })} /></div>}
            <Field label="Version" value={version} onChange={value => update({ version: value })} />
            <Field label="Datum" type="date" value={issuedAt} onChange={value => update({ issuedAt: value })} />
          </section>}
        </fieldset>
        {failure && <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {failure === 'conflict'
            ? 'Anwendungsbereich, Dokument oder Verbund inzwischen geändert. Nichts zugeordnet. Die Eingabe bleibt erhalten.'
            : 'Beleg nicht zugeordnet. Die Eingabe bleibt erhalten.'}
        </p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className={ROW_BUTTON} disabled={!writable || busy || !complete}>Beleg zuordnen</Button>
          {/* Gesperrt während des Speicherns: Ein später eintreffendes Ergebnis darf keine neu geöffnete Ansicht schließen. */}
          <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={() => { discard(); onClose(); }}>Abbrechen</Button>
        </div>
      </form>
    </div>
  );
}
