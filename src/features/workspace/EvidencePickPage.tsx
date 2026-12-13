import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { isIssuedAt, normalizeText } from '@/domain/scopeBoundary';
import { changedExpectationParts, evidencePickDraftKey, evidenceStateKey, itemEvidenceFindings, sameExpectation, type EvidenceCandidate, type EvidenceFinding, type EvidencePickChoice, type EvidencePickDraft, type ScopeEvidence, type ScopeEvidenceExpectation, type ScopeEvidenceInput } from '@/domain/scopeEvidence';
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

function ResourceField({ resources, value, onChange }: Readonly<{ resources: EvidenceCandidate['resources']; value: string; onChange: (value: string) => void }>) {
  const id = useId();
  return (
    <div className="sm:col-span-3">
      <label htmlFor={id} className={LABEL}>Ressource</label>
      <select id={id} value={value} className={`mt-1 ${INPUT}`} onChange={event => onChange(event.target.value)}>
        <option value="">Gesamtes Dokument</option>
        {resources.map(resource => <option key={resource.uuid} value={resource.uuid}>{resource.title ?? resource.uuid}</option>)}
      </select>
    </div>
  );
}

/**
 * Ansicht „Beleg zuordnen“ als lokaler Zustand eines Editors: vorhandene Belege des Bereichs, gespeicherte Dokumente aller
 * Verbünde dieses Anwendungsbereichs, optional mit einer Ressource, oder ein externer Fundort als passiver Text. Keine
 * Vorauswahl; ein Konflikt ändert nichts. Die Auswahl hält die bei der Wahl gelesenen Vergleichswerte; weichen die aktuellen
 * ab, ist sie aufgehoben und muss erneut getroffen werden. Die Eingabe überdauert einen Routenwechsel in
 * `evidencePickDrafts`; Abbrechen und erfolgreiches Zuordnen verwerfen sie. Mit `replaces` ist es die Ansicht
 * „Beleg neu zuordnen“: Sie nennt die ersetzten Zuordnungen vor der Bestätigung und hält ihren Entwurf getrennt vom
 * Entwurf zum Hinzufügen, damit eine wiederaufgenommene Eingabe nie unbemerkt die Wirkung wechselt.
 */
export function EvidencePickPage({ scope, item, label, onClose, onSaved, replaces = [] }: Readonly<{
  scope: WorkspaceScope;
  item: ScopeItem;
  label: string;
  /** Bisherige Zuordnungen, die eine neue Zuordnung in derselben Transaktion ersetzt. */
  replaces?: readonly string[];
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
  const replacing = replaces.length > 0;
  // Getrennte Entwürfe für Hinzufügen und Ersetzen desselben Eintrags.
  const draftKey = evidencePickDraftKey(item.itemId, replacing);
  const [draft, setDraft] = useState(() => evidencePickDrafts.get(scope.scopeId)?.get(draftKey) ?? EMPTY);
  useEffect(() => {
    if (draft === EMPTY) return;
    const drafts = evidencePickDrafts.get(scope.scopeId) ?? new Map<string, EvidencePickDraft>();
    evidencePickDrafts.set(scope.scopeId, drafts);
    drafts.set(draftKey, draft);
  }, [draft, evidencePickDrafts, scope.scopeId, draftKey]);
  /** Mit `sent` nur dann, wenn kein neuerer Entwurf derselben Auswahl ihn ersetzt hat. */
  const discard = (sent?: EvidencePickDraft) => {
    const drafts = evidencePickDrafts.get(scope.scopeId);
    if (sent !== undefined && drafts?.get(draftKey) !== sent) return;
    drafts?.delete(draftKey);
    if (drafts?.size === 0) evidencePickDrafts.delete(scope.scopeId);
  };
  const update = (patch: Partial<EvidencePickDraft>) => setDraft(current => ({ ...current, ...patch }));
  const { choice, title, version, issuedAt, locator } = draft;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'conflict' | 'failed'>();
  const name = useId();

  const assigned = new Set(item.evidenceIds.map(uuidKey));
  /** Ersetzte Zuordnungen, die der Eintrag noch trägt; nur diese entzieht die Bestätigung. */
  const replaced = replaces.filter(id => assigned.has(uuidKey(id)));
  const reusable = scope.evidence.filter(row => !assigned.has(uuidKey(row.evidenceId)) && row.unavailableReason === undefined);
  const findingOf = (evidence: ScopeEvidence): EvidenceFinding => itemEvidenceFindings([evidence.evidenceId], scope.evidence, row => evidenceStates?.get(evidenceStateKey(scope.scopeId, row)))[0];
  const members = (verbuende ?? []).filter(row => row.scopeId === scope.scopeId);
  const listed: readonly EvidenceCandidate[] = Array.isArray(candidates) ? candidates : [];
  const candidateOf = (localId: string) => listed.find(candidate => candidate.localId === localId && candidate.missingStand.length === 0);

  /** Aktuelle Vergleichswerte der Auswahl; `null` bei entfallenem Ziel, `undefined` solange nicht gelesen. */
  const currentExpectation = (picked: EvidencePickChoice): ScopeEvidenceExpectation | null | undefined => {
    if (picked.kind === 'external') return { savedAt: scope.savedAt };
    if (picked.kind === 'local') {
      if (!Array.isArray(candidates)) return undefined;
      const candidate = candidateOf(picked.localId);
      if (!candidate || (picked.resourceUuid !== undefined && !candidate.resources.some(row => row.uuid === picked.resourceUuid))) return null;
      return { savedAt: scope.savedAt, target: { savedAt: candidate.savedAt, verbundSavedAt: candidate.verbundSavedAt } };
    }
    const evidence = reusable.find(row => uuidKey(row.evidenceId) === uuidKey(picked.evidenceId));
    if (!evidence) return null;
    if (evidence.target.kind === 'external') return { savedAt: scope.savedAt };
    const finding = findingOf(evidence);
    if (finding.kind === 'pending') return undefined;
    return finding.kind === 'local' || finding.kind === 'stale' ? { savedAt: scope.savedAt, target: finding.expected } : null;
  };
  const current = choice && currentExpectation(choice);
  const held = choice !== undefined && current !== undefined && current !== null && sameExpectation(choice.expected, current);
  const currentTarget = current === null ? null : current?.target;
  const changed = choice !== undefined && current !== undefined && !held ? changedExpectationParts(choice.expected, scope.savedAt, currentTarget) : [];
  const chosen = held && choice.kind === 'local' ? candidateOf(choice.localId) : undefined;
  const fresh = choice?.kind === 'local' || choice?.kind === 'external';
  const standGiven = normalizeText(version) !== '' || isIssuedAt(issuedAt);
  const complete = held && (choice.kind === 'existing'
    || (normalizeText(title) !== '' && standGiven && (issuedAt === '' || isIssuedAt(issuedAt))
      && (choice.kind === 'external' ? normalizeText(locator) !== '' : chosen !== undefined)));

  const pickExisting = (evidenceId: string, target?: ScopeEvidenceExpectation['target']) =>
    update({ choice: { kind: 'existing', evidenceId, expected: { savedAt: scope.savedAt, ...(target ? { target } : {}) } } });

  const pickLocal = (candidate: EvidenceCandidate) => {
    // Vom zuvor gewählten Dokument übernommene, unveränderte Angaben folgen dem neuen Dokument; eigene Eingaben bleiben.
    // Verglichen wird mit dem damals übernommenen Wert, nicht mit dem inzwischen neu gelesenen Kandidaten.
    const follows = (value: string, taken: string | undefined) => value === '' || value === taken;
    const auto = { title: candidate.title ?? '', version: candidate.version ?? '' };
    update({
      choice: { kind: 'local', localId: candidate.localId, expected: { savedAt: scope.savedAt, target: { savedAt: candidate.savedAt, verbundSavedAt: candidate.verbundSavedAt } } },
      auto,
      ...(follows(title, draft.auto?.title) ? { title: auto.title } : {}),
      ...(follows(version, draft.auto?.version) ? { version: auto.version } : {}),
    });
  };

  const confirm = async () => {
    if (busy || !complete || !choice) return;
    setBusy(true);
    const sent = draft;
    // Gespeichert wird unter den bei der Wahl gelesenen Vergleichswerten, nie unter neu gelesenen.
    const pinned = choice.expected;
    const expected = pinned.savedAt;
    const stand = { title, ...(version ? { sourceVersion: version } : {}), ...(issuedAt ? { issuedAt } : {}) };
    let result: WorkspaceResult<WorkspaceScope>;
    if (choice.kind === 'existing') result = await assignScopeEvidence(scope.scopeId, expected, item.itemId, choice.evidenceId, true, pinned.target, replaced);
    else if (choice.kind === 'external') result = await addScopeEvidence(scope.scopeId, pinned, item.itemId, { ...stand, target: { kind: 'external', locator } }, replaced);
    else {
      const input: ScopeEvidenceInput = { ...stand, target: { kind: 'local-document', localId: choice.localId as LocalId, ...(choice.resourceUuid ? { resourceUuid: choice.resourceUuid } : {}) } };
      result = await addScopeEvidence(scope.scopeId, pinned, item.itemId, input, replaced);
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
      <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">{replacing ? 'Beleg neu zuordnen' : 'Beleg zuordnen'}</h1>
      <WorkspaceNotices />
      <form className="max-w-2xl space-y-4" onSubmit={event => { event.preventDefault(); void confirm(); }}>
        <Facts rows={[['Anwendungsbereich', scope.name], ['Eintrag', label]]} />
        {replacing && <section aria-labelledby={`${name}-ersetzt`} className={`${PANEL} space-y-2 p-4`}>
          <h2 id={`${name}-ersetzt`} className="text-base font-semibold">Wird ersetzt</h2>
          {replaced.length > 0 ? <ul className="space-y-2">
            {replaced.map(id => {
              const evidence = scope.evidence.find(row => uuidKey(row.evidenceId) === uuidKey(id));
              return <li key={id}>{evidence
                ? <EvidenceFindingView finding={findingOf(evidence)} />
                : <span className="font-mono text-xs">Verwaiste Referenz {id}</span>}</li>;
            })}
          </ul> : <p className="text-sm">Keine bisherige Zuordnung mehr vorhanden.</p>}
          <p className="text-sm text-[var(--color-text-secondary)]">
            Die Bestätigung entzieht diesem Eintrag die genannten Zuordnungen und ordnet den gewählten Beleg zu. Die Belege bleiben im Anwendungsbereich erhalten.
          </p>
        </section>}
        <fieldset disabled={!writable || busy} className="space-y-4">
          {reusable.length > 0 && <div>
            <h2 className="mb-2 text-sm font-semibold">Vorhandener Beleg</h2>
            <ul className={`${PANEL} divide-y divide-[var(--color-border-subtle)]`}>
              {reusable.map(evidence => {
                const finding = findingOf(evidence);
                const target = finding.kind === 'local' || finding.kind === 'stale' ? finding.expected : undefined;
                return <li key={evidence.evidenceId}>
                  <Radio name={name} checked={held && choice.kind === 'existing' && choice.evidenceId === evidence.evidenceId}
                    disabled={finding.kind === 'unresolved' || finding.kind === 'pending'}
                    onSelect={() => pickExisting(evidence.evidenceId, target)}>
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
                    <Radio name={name} checked={held && choice.kind === 'local' && choice.localId === candidate.localId} disabled={candidate.missingStand.length > 0} onSelect={() => pickLocal(candidate)}>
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
              <li><Radio name={name} checked={held && choice.kind === 'external'} onSelect={() => update({ choice: { kind: 'external', expected: { savedAt: scope.savedAt } } })}>
                <span className="font-semibold text-[var(--color-text-primary)]">Fundort als Text erfassen</span>
              </Radio></li>
            </ul>
          </div>
          {fresh && <section aria-labelledby={`${name}-angaben`} className={`${PANEL} grid gap-3 p-4 sm:grid-cols-3`}>
            <h2 id={`${name}-angaben`} className="text-base font-semibold sm:col-span-3">Angaben zum Beleg</h2>
            <div className="sm:col-span-3"><Field label="Titel" value={title} onChange={value => update({ title: value })} /></div>
            {choice.kind === 'external' && <div className="sm:col-span-3"><Field label="Fundort" value={locator} onChange={value => update({ locator: value })} /></div>}
            {chosen && chosen.resources.length > 0 && choice.kind === 'local' && <ResourceField resources={chosen.resources} value={choice.resourceUuid ?? ''}
              onChange={value => update({ choice: { kind: 'local', localId: choice.localId, expected: choice.expected, ...(value ? { resourceUuid: value } : {}) } })} />}
            <Field label="Version" value={version} onChange={value => update({ version: value })} />
            <Field label="Datum" type="date" value={issuedAt} onChange={value => update({ issuedAt: value })} />
          </section>}
        </fieldset>
        {changed.length > 0 && <output className="block text-sm text-[var(--color-danger-text)]">
          Seit der Auswahl geändert: {changed.join(', ')}. Auswahl erneut treffen.
        </output>}
        {failure && <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {failure === 'conflict'
            ? 'Anwendungsbereich, Dokument oder Verbund inzwischen geändert. Nichts zugeordnet. Die Eingabe bleibt erhalten.'
            : 'Beleg nicht zugeordnet. Die Eingabe bleibt erhalten.'}
        </p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className={ROW_BUTTON} disabled={!writable || busy || !complete}>{replacing ? 'Beleg ersetzen' : 'Beleg zuordnen'}</Button>
          {/* Gesperrt während des Speicherns: Ein später eintreffendes Ergebnis darf keine neu geöffnete Ansicht schließen. */}
          <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={() => { discard(); onClose(); }}>Abbrechen</Button>
        </div>
      </form>
    </div>
  );
}
