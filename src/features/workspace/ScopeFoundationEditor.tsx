import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { CheckboxLabel } from '@/components/CheckboxLabel';
import { normalizeText } from '@/domain/scopeBoundary';
import { deriveScopeFoundations, foundationIndex, type FoundationDraft } from '@/domain/scopeFoundations';
import { SCOPE_ITEM_DETAILS, uuidKey, type ScopeContextItem, type ScopeItemProcess } from '@/domain/scopeItems';
import { processKey, scopeProcessOptions, scopeProcessOptionText, type ScopeProcessExpectation, type ScopeProcessOption, type ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOUNDATION_LABELS } from '@/features/workspace/foundationOptionLabel';
import {
  FOUNDATION_PANEL, FoundationEntry, foundationFieldLabel, processReferenceText,
} from '@/features/workspace/ScopeFoundationsSummary';
import { FoundationActions, VERSION_SESSION_MESSAGE, FoundationField, VersionNotice, FoundationFooter, foundationEditorTitle, foundationFormProps } from '@/features/workspace/FoundationActions';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import { EvidenceSection, useEvidencePick } from '@/features/workspace/ScopeEvidence';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { useWorkspace } from '@/hooks/useWorkspace';

export const EDITABLE_FOUNDATIONS = ['context', 'compliance', 'stakeholder', 'leadership-input', 'policy', 'roles', 'communication', 'document-control'] as const;
export type EditableCategory = typeof EDITABLE_FOUNDATIONS[number];
export type EditableFoundation = Extract<ScopeContextItem, { category: EditableCategory }>;

/** Wählbarer Prozessbezug im Formular; `expected` fehlt beim gespeicherten Bezug, den der Writer unverändert übernimmt. */
interface ProcessChoice { readonly process: ScopeItemProcess; readonly expected?: ScopeProcessExpectation }

// Prozesswahl mit Vergleichswerten und Anzeige zum Zeitpunkt der Wahl; ein Neulesen der SSPs ändert oder entfernt sie nicht still.
interface ProcessSelection { readonly key: string; readonly choice: ProcessChoice; readonly label?: string }

function processSelection(option: ScopeProcessOption): ProcessSelection {
  const expected = { savedAt: option.ssp.savedAt, verbundSavedAt: option.ssp.verbundSavedAt };
  return { key: option.key, choice: { process: option.process, expected }, label: scopeProcessOptionText(option) };
}

function processNote(options: readonly ScopeProcessOption[], ssps: readonly ScopeProcessSsp[] | null): string {
  // `null` heißt laufendes oder gescheitertes Lesen; der Hinweis gilt für beide.
  if (ssps === null) return 'Die Geschäftsprozesse des Anwendungsbereichs sind nicht gelesen.';
  if (options.length > 0) return 'Wählbar sind die Geschäftsprozesse der gespeicherten SSPs aller Verbünde dieses Anwendungsbereichs; Entwürfe zählen nicht.';
  return ssps.some(ssp => ssp.processes.length > 0)
    ? 'Kein Geschäftsprozess ist eindeutig zuordenbar: SSPs mit derselben Root-UUID und mehrfach geführte Prozess-UUIDs sind nicht wählbar.'
    : 'In den gespeicherten SSPs der Verbünde dieses Anwendungsbereichs ist kein Geschäftsprozess erfasst.';
}

function ProcessField({ selection, onChange, options, ssps, initial }: Readonly<{
  selection?: ProcessSelection; onChange: (value: string) => void; options: readonly ScopeProcessOption[]; ssps: readonly ScopeProcessSsp[] | null; initial?: ScopeItemProcess;
}>) {
  const id = useId();
  const hint = useId();
  const listed = (key: string) => options.some(option => option.key === key);
  const initialKey = initial && processKey(initial);
  // Eine neu getroffene Wahl ohne aktuelle Option bleibt als eigene Option stehen, bis die Person sie ändert.
  const kept = selection && selection.key !== initialKey && !listed(selection.key) ? selection : undefined;
  return <div className="min-w-0">
    <label htmlFor={id} className="text-xs font-medium text-[var(--color-text-secondary)]">{foundationFieldLabel('details.process')}</label>
    {/* Gesteuert: Die Prozessliste kommt nach dem Öffnen an, die Auswahl bleibt dabei stehen. */}
    <select id={id} name="process" value={selection?.key ?? ''} onChange={event => onChange(event.currentTarget.value)} aria-describedby={hint} className={`mt-1 ${INPUT}`}>
      <option value="">Bitte auswählen</option>
      {initial && initialKey && !listed(initialKey) && <option value={initialKey}>Bisheriger Bezug: {processReferenceText(initial, ssps)}</option>}
      {kept && <option value={kept.key}>Gewählt: {kept.label}</option>}
      {options.map(option => <option key={option.key} value={option.key}>{scopeProcessOptionText(option)}</option>)}
    </select>
    <p id={hint} className="mt-1 text-xs text-[var(--color-text-secondary)]">{processNote(options, ssps)}</p>
  </div>;
}

function draftItem(category: EditableCategory, item: ScopeContextItem | undefined, itemId: string, form: FormData, process?: ScopeItemProcess): EditableFoundation {
  const read = (field: string) => {
    const value = form.get(field);
    return typeof value === 'string' ? normalizeText(value) : '';
  };
  const purpose = read('purpose'); // Bedingte Felder folgen dem Anlass: Ein Anlasswechsel merkt den Entwurf vor dem Ausblenden.
  const shown = (key: string) => category !== 'leadership-input' || key !== 'subjectTitle' || purpose === 'other';
  const details = {
    ...Object.fromEntries(Object.keys(SCOPE_ITEM_DETAILS[category]).filter(shown).map(key => [key, read(key)]).filter(([, value]) => value)),
    ...(process && purpose === 'process-protection' ? { process } : {}),
  };
  const content = read('content');
  const label = read('sourceLabel');
  const version = read('sourceVersion');
  const issuedAt = read('sourceIssuedAt');
  // Eigener Feldname: Die Kategorie „Rollen“ führt `role` als Detailfeld.
  const role = read('responsibilityRole');
  const party = read('responsibleParty');
  return {
    itemId,
    category,
    details,
    ...(content ? { content } : {}),
    ...(label || version || issuedAt ? { source: { label, ...(version ? { version } : {}), ...(issuedAt ? { issuedAt } : {}) } } : {}),
    ...(role || party ? { responsibility: { role, party } } : {}),
    ...(read('reviewDueAt') ? { reviewDueAt: read('reviewDueAt') } : {}),
    evidenceIds: item?.evidenceIds ?? [],
    conflictsWith: item?.conflictsWith ?? [],
    supersedes: item?.supersedes ?? [],
  };
}

function foundationComparison(scope: WorkspaceScope, ssps: readonly ScopeProcessSsp[] | null, category: EditableCategory,
  item: EditableFoundation | undefined, conflict: boolean, base: string, version = false) {
  if (!conflict || scope.savedAt === base) return { latest: undefined, canCompare: false };
  const id = version ? item?.supersedes[0] : item?.itemId;
  const latest = deriveScopeFoundations(scope.items, ssps).find(state => state.category === category)?.entries
    .find(entry => id && uuidKey(entry.item.itemId) === uuidKey(id));
  return { latest, canCompare: !item || latest !== undefined };
}

export function ScopeFoundationEditor({ version, onVersion, scope, category, item, ssps, onClose }: Readonly<{
  scope: WorkspaceScope; category: EditableCategory; item?: EditableFoundation; ssps: readonly ScopeProcessSsp[] | null; version?: boolean; onVersion?: () => void; onClose: (savedId?: string) => void;
}>) {
  const { writable, saveScopeItem, foundationDrafts } = useWorkspace();
  const key = item?.itemId ?? category;
  const [opened] = useState(() => {
    const draft = foundationDrafts.get(scope.scopeId)?.get(key);
    const input = draft?.input ?? item;
    return { base: draft?.base ?? scope.savedAt, input, itemId: input?.itemId ?? crypto.randomUUID(), process: draft?.process };
  });
  const options = useMemo(() => scopeProcessOptions(ssps ?? []), [ssps]);
  const initialProcess = opened.input?.category === 'leadership-input' ? opened.input.details.process : undefined;
  // `stored`: der Eintrag im Vergleichsstand. Sein Prozessbezug übernimmt der Writer ohne Vergleichswerte; er rückt mit einer Vergleichsübernahme nach.
  const [comparison, setComparison] = useState({ base: opened.base, input: opened.input, stored: version ? undefined : item as ScopeContextItem | undefined });
  const storedProcess = comparison.stored?.category === 'leadership-input' ? comparison.stored.details.process : undefined;
  const [selection, setSelection] = useState<ProcessSelection | undefined>(() => {
    if (!initialProcess) return undefined;
    const unchanged = storedProcess && processKey(storedProcess) === processKey(initialProcess);
    return { key: processKey(initialProcess), choice: unchanged ? { process: storedProcess } : { process: initialProcess, ...(opened.process ? { expected: opened.process } : {}) } };
  });
  // Die erste passende Lesung bindet nur einen noch ungestempelten Versionsbezug.
  if (version && selection && !selection.choice.expected) {
    const option = options.find(row => row.key === selection.key);
    if (option) setSelection(processSelection(option));
  }
  // Das Formular merkt sich den Entwurf im selben Änderungsereignis, in dem die Wahl fällt; der State ist dann noch nicht nachgerückt.
  const selectionRef = useRef(selection);
  useLayoutEffect(() => {
    selectionRef.current = selection;
    const expected = selection?.choice.expected;
    if (!version || !expected) return;
    const drafts = foundationDrafts.get(scope.scopeId);
    const draft = drafts?.get(key);
    const process = draft?.input.category === 'leadership-input' && draft.input.details.process;
    if (draft && !draft.process && process && processKey(process) === selection.key) drafts?.set(key, { ...draft, process: expected });
  }, [selection, version, foundationDrafts, scope.scopeId, key]);
  const choose = (next: ProcessSelection | undefined) => { selectionRef.current = next; setSelection(next); };
  // Ausdrückliche Wahl: der Bezug des Vergleichsstands ohne Vergleichswerte, sonst die aktuelle Option mit ihren Stempeln zum Zeitpunkt der Wahl;
  // nur der nicht mehr gelistete bisherige Bezug behält die Vergleichswerte seines Entwurfs.
  const select = (key: string) => {
    const option = options.find(row => row.key === key);
    if (storedProcess && processKey(storedProcess) === key) choose({ key, choice: { process: storedProcess } });
    else if (option) choose(processSelection(option));
    else if (initialProcess && processKey(initialProcess) === key) {
      choose({ key, choice: { process: initialProcess, ...(opened.process ? { expected: opened.process } : {}) } });
    } else if (key !== selectionRef.current?.key) choose(undefined);
  };
  // Der Entscheidungsgegenstand überdauert einen Anlasswechsel, auch wenn sein Feld ausgeblendet und nicht mitgespeichert wird.
  const [subjectDraft, setSubjectDraft] = useState(() => opened.input?.category === 'leadership-input' ? opened.input.details.subjectTitle : undefined);
  const [purpose, setPurpose] = useState(() => opened.input?.category === 'leadership-input' ? opened.input.details.purpose : undefined);
  const remember = (form: HTMLFormElement, compared = comparison): FoundationDraft => {
    setDirty(true);
    const data = new FormData(form);
    // Ohne Prozessfeld (anderer Anlass) oder nach verworfener Wahl trägt das Formular keinen Bezug.
    const current = selectionRef.current;
    const choice = current?.key === data.get('process') ? current.choice : undefined;
    const input = draftItem(category, compared.input, opened.itemId, data, choice?.process);
    const draft = { base: compared.base, input, ...(choice?.expected && 'process' in input.details ? { process: choice.expected } : {}) };
    const drafts = foundationDrafts.get(scope.scopeId) ?? new Map<string, FoundationDraft>();
    drafts.set(key, draft);
    foundationDrafts.set(scope.scopeId, drafts);
    return draft;
  };
  const discard = () => {
    const drafts = foundationDrafts.get(scope.scopeId);
    drafts?.delete(key);
    if (drafts?.size === 0) foundationDrafts.delete(scope.scopeId);
  };
  const [choosing, setChoosing] = useState(false);
  const [dirty, setDirty] = useState(() => foundationDrafts.get(scope.scopeId)?.has(key) ?? false);
  const [busy, setBusy] = useState(false);
  // Formular- und Belegschreiben schließen einander aus; beide schreiben denselben Bereich unter CAS.
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  // `chosen`: die beim Speichern gesendete Prozesswahl, deren SSP oder Verbund sich geändert haben kann.
  const [failure, setFailure] = useState<{ kind: 'conflict' | 'failed' | 'session'; chosen?: ProcessSelection }>();
  // Ein Konflikt bei unverändertem Bereich betrifft nur das Prozessziel: Die Person wählt neu und speichert erneut, ohne Vergleichsübernahme.
  // Ob der Bereich unverändert ist, zeigt erst der nachgelesene Stand, nicht der Schnappschuss beim Speichern.
  const targetConflict = failure?.kind === 'conflict' && failure.chosen !== undefined && scope.savedAt === comparison.base;
  const conflict = failure?.kind === 'conflict' && !targetConflict;
  // Nach einem Zielkonflikt gilt die gesendete Wahl nicht mehr, bis die Person neu wählt; bei einem Bereichskonflikt bleibt sie stehen.
  const shown = targetConflict && selection === failure.chosen ? undefined : selection;
  const { latest, canCompare } = foundationComparison(scope, ssps, category, item, conflict, comparison.base, version);
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (failure) error.current?.focus(); }, [failure]);

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choosing || !writable || busy || evidenceBusy || conflict) return;
    const draft = remember(event.currentTarget);
    setBusy(true);
    const result = await saveScopeItem(scope.scopeId, draft.base, draft.input, ...(draft.process ? [draft.process] : []));
    setBusy(false);
    if (result.ok) onClose(opened.itemId);
    else if (result.diagnostic.code === 'WORKSPACE_VERSION_SESSION_BLOCKED') setFailure({ kind: 'session' });
    else {
      const chosen = draft.input.category === 'leadership-input' && draft.input.details.process ? selectionRef.current : undefined;
      setFailure({ kind: result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed', ...(chosen ? { chosen } : {}) });
    }
  }

  const formRef = useRef<HTMLFormElement>(null);
  const acceptComparison = () => {
    if (!writable || !canCompare || !formRef.current) return;
    const updated = version ? { ...comparison, base: scope.savedAt } : { base: scope.savedAt, input: latest?.item, stored: latest?.item };
    remember(formRef.current, updated);
    setComparison(updated);
    setFailure(undefined);
    heading.current?.focus();
  };
  // Belege gehören zum gespeicherten Eintrag. Ein Belegschreibvorgang schreibt den Bereich fort; war er auf dem Vergleichsstand, rückt dieser nach.
  const stored = item && foundationIndex(scope.items).active.find(row => uuidKey(row.itemId) === uuidKey(item.itemId));
  if (choosing && !stored) setChoosing(false);
  const pick = useEvidencePick(Boolean(stored));
  const lostNotice = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { if (pick.targetLost) lostNotice.current?.focus(); }, [pick.targetLost]);
  const rebase = (expected: string, written: WorkspaceScope) => {
    if (comparison.base !== expected) return;
    // Ohne erneutes Lesen des Formulars: Ein gesperrtes Feld fehlt in `FormData`.
    const drafts = foundationDrafts.get(scope.scopeId);
    const current = drafts?.get(key);
    const row = written.items.find(entry => entry.itemId === opened.itemId);
    if (!row || row.category === 'scope') return;
    if (drafts && current) drafts.set(key, { ...current, base: written.savedAt, input: { ...current.input, evidenceIds: row.evidenceIds, conflictsWith: row.conflictsWith } });
    setComparison({ ...comparison, base: written.savedAt, input: row });
  };
  const closePick = (expected?: string, written?: WorkspaceScope) => {
    if (expected !== undefined && written) rebase(expected, written);
    pick.close();
  };
  const initial = opened.input;
  const details: Readonly<Record<string, unknown>> = initial?.details ?? {};
  const [designated, setDesignated] = useState(details.designation === 'institution-management'); // gesteuert, `FormData` liest ihn über `name`
  return <>
    {pick.picking && stored && <EvidencePickPage scope={scope} item={stored} label={FOUNDATION_LABELS[category]} onClose={() => closePick()} onSaved={closePick} />}
    <div hidden={pick.picking} className="space-y-4">
      <div hidden={choosing} className="space-y-4">
        <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">
          {foundationEditorTitle(FOUNDATION_LABELS[category], Boolean(item), version)}
        </h1>
        <WorkspaceNotices />
        {pick.targetLost && <p ref={lostNotice} tabIndex={-1} role="alert" className="text-sm text-[var(--color-warning-text)]">
          Der Eintrag ist nicht mehr aktiv. Die Belegauswahl wurde beendet. Die Eingabe bleibt erhalten.
        </p>}
      </div>
      <form ref={formRef} {...foundationFormProps(choosing, version)} onSubmit={event => void save(event)}
        onChange={event => { if (writable && !busy) remember(event.currentTarget); }}>
        <div hidden={choosing} className="space-y-4">
          {version && item && <VersionNotice item={item} />}
          <fieldset disabled={!writable || busy} className="space-y-4">
            <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="foundation-content">
              <h2 id="foundation-content" className="text-base font-semibold">Eintrag</h2>
              <FoundationField name="content" label="Zusammenfassung" value={initial?.content} type="multiline" />
              {Object.entries(SCOPE_ITEM_DETAILS[category]).map(([key, values]) => {
                // Formular je Anlass: Entscheidungsgegenstand nur bei „Weiterer ISMS-Gegenstand“, Geschäftsprozess nur beim Prozessschutzbedarf.
                if (key === 'subjectTitle' && purpose !== 'other') return null;
                if (key === 'designation') {
                  return <CheckboxLabel key={key} name={key} value="institution-management" label="Gehört zur Institutionsleitung"
                    checked={designated} onChange={setDesignated} />;
                }
                const stored = key === 'subjectTitle' ? subjectDraft : details[key];
                let onValueChange: ((next: string) => void) | undefined;
                if (key === 'purpose') onValueChange = next => setPurpose(next as typeof purpose);
                else if (key === 'subjectTitle') onValueChange = setSubjectDraft;
                return <Fragment key={key}>
                  <FoundationField name={key} label={foundationFieldLabel(`details.${key}`)} value={typeof stored === 'string' ? stored : undefined}
                    type="multiline" options={values ?? undefined} onValueChange={onValueChange} />
                  {key === 'purpose' && purpose === 'process-protection'
                    && <ProcessField selection={shown} onChange={select} options={options} ssps={ssps} initial={initialProcess} />}
                </Fragment>;
              })}
            </section>
            <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-3`} aria-labelledby="foundation-source">
              <h2 id="foundation-source" className="text-base font-semibold sm:col-span-3">Quelle und Stand</h2>
              <FoundationField name="sourceLabel" label="Quelle" value={initial?.source?.label} />
              <FoundationField name="sourceVersion" label="Version" value={initial?.source?.version} />
              <FoundationField name="sourceIssuedAt" label="Datum" type="date" value={initial?.source?.issuedAt} />
              <FoundationField name="reviewDueAt" label="Prüfen bis (optional)" type="date" value={initial?.reviewDueAt} />
            </section>
            <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-2`} aria-labelledby="foundation-responsibility">
              <h2 id="foundation-responsibility" className="text-base font-semibold sm:col-span-2">Zuständigkeit</h2>
              <FoundationField name="responsibilityRole" label="Rolle" value={initial?.responsibility?.role} />
              <FoundationField name="responsibleParty" label="Zuständige Stelle" value={initial?.responsibility?.party} />
            </section>
          </fieldset>
          {version && <section className={FOUNDATION_PANEL}><h2 className="font-semibold">Belege</h2>Belege werden nach dem Speichern zugeordnet.</section>}
          {stored && <EvidenceSection scope={scope} item={stored} label={FOUNDATION_LABELS[category]} onPick={pick.open} onWritten={rebase} locked={busy} onBusy={setEvidenceBusy} />}
        </div>
        {stored && stored.category !== 'scope' && onVersion && <FoundationActions scope={scope} item={stored} base={comparison.base}
          dirty={dirty} locked={busy || evidenceBusy || conflict} onBusy={setEvidenceBusy} onWritten={rebase}
          picking={choosing} setPicking={setChoosing} onVersion={onVersion} />}
        <FoundationFooter choosing={choosing} version={version} busy={busy || evidenceBusy} conflict={conflict}
          onCancel={() => { discard(); onClose(); }}>
          {failure && <p ref={error} role="alert" tabIndex={-1} className="text-sm text-[var(--color-danger-text)]">
            {targetConflict && 'Die gewählte SSP oder ihr Verbund wurde zwischenzeitlich geändert. Die Eingabe bleibt erhalten. Wählen Sie den Geschäftsprozess erneut und speichern Sie.'}
            {conflict && 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Die Eingabe bleibt erhalten. Prüfen Sie den aktuellen Speicherstand vor dem nächsten Speichern.'}
            {failure.kind === 'session' && VERSION_SESSION_MESSAGE}
            {failure.kind === 'failed' && 'Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.'}
          </p>}
          {conflict && <section aria-labelledby="foundation-current" className={`${FOUNDATION_PANEL} space-y-3 text-sm`}>
            <h2 id="foundation-current" className="text-base font-semibold">Aktueller Speicherstand</h2>
            {latest && <FoundationEntry scope={scope} item={latest.item} missing={latest.missing} ssps={ssps} />}
            {!latest && canCompare && <p>Der neue Eintrag ist noch offen.</p>}
            {!canCompare && <p>Ein neuerer aktiver Stand ist für diesen Eintrag noch nicht verfügbar.</p>}
            {canCompare && <Button variant="secondary" className={ROW_BUTTON} disabled={!writable} onClick={acceptComparison}>
              Als Vergleichsstand übernehmen
            </Button>}
          </section>}
        </FoundationFooter>
      </form>
    </div>
  </>;
}
