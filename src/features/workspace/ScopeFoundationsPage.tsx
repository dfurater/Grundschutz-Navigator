import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, buildVerbundUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import { deriveScopeFoundations, nextFoundationVersion } from '@/domain/scopeFoundations';
import { hasRiskFramework, isInstitutionManagement, isSingletonCategory, uuidKey, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  EDITABLE_FOUNDATIONS, ScopeFoundationEditor, type EditableCategory, type EditableFoundation,
} from '@/features/workspace/ScopeFoundationEditor';
import { FOUNDATION_LABELS } from '@/features/workspace/foundationOptionLabel';
import {
  EntryEvidence, PreviousVersions, FOUNDATION_LINK, FOUNDATION_PANEL, FoundationEntry, FoundationSectionHead, FoundationSummary,
} from '@/features/workspace/ScopeFoundationsSummary';
import { FormerDecisions, LeadershipApproval, ResourcesApproval, isResource } from '@/features/workspace/FoundationApproval';
import { DecisionDialogHost, type HostedDecision } from '@/features/workspace/MethodikDecision';
import { shortHash } from '@/features/workspace/ssp/SspProcessApproval';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import { DocumentControlPanel, PolicyPanel, hasPanel } from '@/features/workspace/ScopeFoundationPanels';
import { RiskFrameworkEditor } from '@/features/workspace/RiskFrameworkEditor';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { useScopeProcesses } from '@/features/workspace/useScopeProcesses';
import { useWorkspace } from '@/hooks/useWorkspace';

function readOnlyTarget(writable: boolean, id?: string) {
  if (!writable && id) return { id: `edit-${id}`, tabIndex: -1 };
  return {};
}

interface Edit {
  readonly version?: boolean;
  readonly category: EditableCategory;
  readonly item?: EditableFoundation;
  readonly trigger: HTMLButtonElement;
  /** Editoransicht „Risikorahmen“ statt des allgemeinen Eintragseditors. */
  readonly riskFramework?: boolean;
  /** Die Eingabe eines neuen Rahmens wurde in den vorhandenen Rahmen übertragen und ist noch nicht verglichen. */
  readonly transferred?: boolean;
}

function isEditable(category: string): category is EditableCategory {
  const editable: readonly string[] = EDITABLE_FOUNDATIONS;
  return editable.includes(category);
}

function isEditableItem(item: ScopeContextItem): item is EditableFoundation {
  return isEditable(item.category);
}

function Foundations({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const { writable, verbuende, foundationDrafts } = useWorkspace();
  const { state, key } = useLocation();
  const from = verbuende?.find(row => row.verbundId === state?.fromVerbund && row.scopeId === scope.scopeId);
  const [edit, setEdit] = useState<Edit>();
  const [pick, setPick] = useState<{ readonly itemId: string; readonly trigger: HTMLButtonElement; readonly previous: readonly string[] }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const savedVersion = useRef<string>(undefined);
  const returnTo = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (edit || pick) return;
    const saved = savedVersion.current && document.getElementById(`edit-${savedVersion.current}`);
    savedVersion.current = undefined;
    if (saved) saved.focus();
    else if (returnTo.current?.isConnected && !returnTo.current.disabled) returnTo.current.focus();
    else heading.current?.focus();
    returnTo.current = null;
  }, [edit, pick]);
  useLayoutEffect(() => {
    if (state?.focusItem) document.getElementById(`edit-${state.focusItem}`)?.focus();
  }, [key, state]);
  const [{ dialog: decision, notice }, setDecision] = useState<HostedDecision>({});
  const hadDecision = useRef(false);
  useLayoutEffect(() => {
    // Eine sichtbare Bestätigung und eine entfallene auslösende Zeile geben den Fokus an die Überschrift.
    const lost = hadDecision.current && document.activeElement?.tagName === 'BODY';
    if (!decision && (notice?.visible || lost)) heading.current?.focus();
    hadDecision.current = Boolean(decision);
  }, [decision, notice]);
  const closeEditor = (savedId?: string) => {
    if (edit?.version) savedVersion.current = savedId;
    returnTo.current = edit?.trigger ?? null;
    setEdit(undefined);
  };
  const ssps = useScopeProcesses(scope);
  const states = deriveScopeFoundations(scope.items, ssps);
  const openEditor = (category: EditableCategory) => (trigger: HTMLButtonElement, item?: ScopeContextItem) =>
    setEdit({ category, trigger, ...(item && isEditableItem(item) ? { item } : {}) });
  // Die Belegauswahl gilt dem gespeicherten Stand des Eintrags; entfällt er, etwa durch einen Restore in einem anderen Tab, endet sie.
  // „Beleg neu zuordnen…“ ersetzt die beim Öffnen zugeordneten Belege in derselben Transaktion wie die neue Zuordnung.
  const picked = pick && states.flatMap(state => state.entries).find(({ item }) => uuidKey(item.itemId) === uuidKey(pick.itemId))?.item;
  if (pick && !picked) setPick(undefined);
  const closePick = () => {
    returnTo.current = pick?.trigger ?? null;
    setPick(undefined);
  };
  const onVersion = () => {
    if (!edit?.item) return;
    const original = scope.items.find(row => row.itemId === edit.item?.itemId);
    if (!original || original.category === 'scope') return;
    const drafts = foundationDrafts.get(scope.scopeId);
    const pending = Array.from(drafts?.values() ?? []).find(({ input }) =>
      input.supersedes.some(id => uuidKey(id) === uuidKey(original.itemId)) &&
      !scope.items.some(row => uuidKey(row.itemId) === uuidKey(input.itemId)));
    setEdit({ ...edit, version: true, item: pending?.input ?? nextFoundationVersion(original, crypto.randomUUID()) });
  };
  return <DecisionDialogHost value={setDecision}>
    <PageTitle title={PAGE_TITLES.scopeFoundations} />
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
      {picked && <EvidencePickPage scope={scope} item={picked} label={FOUNDATION_LABELS[picked.category]} onClose={closePick} onSaved={closePick}
        replaces={pick.previous} />}
      <div hidden={Boolean(edit) || Boolean(picked)} className="space-y-4">
        <header className="space-y-1">
          <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">Gemeinsame Grundlagen</h1>
          <p className="text-sm wrap-anywhere text-[var(--color-text-secondary)]">{scope.name}</p>
          <Link to={from ? buildVerbundUrl(from.verbundId) : buildScopeUrl(scope.scopeId)}
            state={{ focusFoundations: true }} className={`${FOUNDATION_LINK} gap-1`}>
            <span aria-hidden="true">‹</span> {from ? <>Zurück zu <span className="wrap-anywhere">{from.name}</span></> : 'Zurück zum Anwendungsbereich'}
          </Link>
        </header>
        <output className={notice?.visible ? 'block text-sm font-semibold text-[var(--color-success-text)]' : 'sr-only'}>{notice && <>{notice.text} · Stand <span className="font-mono text-xs">{shortHash(notice.boundHash)}</span></>}</output>
        {!edit && !picked && <WorkspaceNotices />}
        <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="all-foundations">
          <FoundationSectionHead id="all-foundations" title="Alle Voraussetzungen" scope={scope} states={states} />
          <ul className="divide-y divide-[var(--color-border-subtle)] text-sm">
            {states.map(categoryState => {
              const { category, entries } = categoryState;
              const label = FOUNDATION_LABELS[category];
              if (hasPanel(category)) return <li key={category} {...readOnlyTarget(writable, entries[0]?.item.itemId)} className="space-y-2 py-3">
                {category === 'policy'
                  ? <PolicyPanel scope={scope} state={categoryState} onEdit={openEditor(category)} />
                  : <DocumentControlPanel scope={scope} state={categoryState} onEdit={openEditor(category)}
                      onPick={(trigger, item) => setPick({ itemId: item.itemId, trigger, previous: item.evidenceIds })} />}
                {entries.map(({ item }) => <PreviousVersions key={item.itemId} scope={scope} item={item} ssps={ssps} />)}
              </li>;
              const listed = isEditable(category);
              // Bei einer Singleton-Kategorie bietet die Ansicht neben dem aktiven Eintrag keinen zweiten an.
              const addable = writable && listed && !(isSingletonCategory(category) && entries.length > 0);
              // Ressourcen stehen als Gruppe mit einer gemeinsamen Freigabe voran; die Zählung der Einträge folgt der Anzeige.
              const resources = entries.filter(({ item }) => isResource(item));
              const ordered = [...resources, ...entries.filter(({ item }) => !isResource(item))];
              const entryRow = ({ item, missing }: (typeof entries)[number], index: number) => isEditableItem(item) && (
                <li key={item.itemId} {...readOnlyTarget(writable, item.itemId)} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <FoundationEntry scope={scope} item={item} missing={missing} ssps={ssps} />
                  {writable && <Button id={`edit-${item.itemId}`} variant="secondary" className={ROW_BUTTON}
                    aria-label={hasRiskFramework(item) ? 'Risikorahmen bearbeiten' : `${label}: Eintrag ${index + 1} bearbeiten`}
                    onClick={event => setEdit({ category: item.category, item, trigger: event.currentTarget, riskFramework: hasRiskFramework(item) })}>Bearbeiten</Button>}
                  <LeadershipApproval scope={scope} item={item} ssps={ssps} />
                  <PreviousVersions scope={scope} item={item} ssps={ssps} />
                </li>
              );
              return <li key={category} className="grid gap-2 py-3 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
                <h3 className="font-semibold">{label}</h3>
                <div className="min-w-0 space-y-2">
                  <FoundationSummary scope={scope} state={categoryState} showFields={!listed} />
                  {category === 'roles' && entries.length > 0 && !entries.some(({ item }) => isInstitutionManagement(item)) &&
                    <p className="text-[var(--color-warning-text)]">Keine Rolle als Institutionsleitung gekennzeichnet</p>}
                  {!isEditable(category) && entries.map(({ item }) => <EntryEvidence key={item.itemId} scope={scope} item={item} />)}
                  {listed && <>
                    {entries.length > 0 && <ul className="divide-y divide-[var(--color-border-subtle)]">
                      {resources.length > 0 && <li className="space-y-1 py-2">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <h4 className="font-semibold">Ressourcen</h4>
                          <span className="text-xs tabular-nums text-[var(--color-text-secondary)]">{resources.length} {resources.length === 1 ? 'Eintrag' : 'Einträge'} · eine gemeinsame Freigabe</span>
                        </div>
                        <ul className="divide-y divide-[var(--color-border-subtle)]">{resources.map((entry, index) => entryRow(entry, index))}</ul>
                        <ResourcesApproval scope={scope} />
                      </li>}
                      {ordered.slice(resources.length).map((entry, index) => entryRow(entry, resources.length + index))}
                    </ul>}
                    {category === 'leadership-input' && <FormerDecisions scope={scope} />}
                    <div className="flex flex-wrap gap-2">
                      {addable && <Button id={`edit-${category}`} variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag hinzufügen`}
                        onClick={event => setEdit({ category, trigger: event.currentTarget })}>Hinzufügen</Button>}
                      {writable && category === 'leadership-input' && !entries.some(({ item }) => hasRiskFramework(item))
                        && <Button variant="secondary" className={ROW_BUTTON}
                          onClick={event => setEdit({ category, trigger: event.currentTarget, riskFramework: true })}>Risikorahmen erfassen</Button>}
                    </div>
                  </>}
                </div>
              </li>;
            })}
          </ul>
        </section>
      </div>
      {edit?.riskFramework && <RiskFrameworkEditor version={edit.version} onVersion={onVersion} key={edit.item?.itemId ?? 'new'} scope={scope}
        item={edit.item?.category === 'leadership-input' ? edit.item : undefined} transferred={edit.transferred} onClose={closeEditor}
        onSwitch={item => setEdit(previous => previous && { ...previous, item, transferred: true })} />}
      {edit && !edit.riskFramework && <ScopeFoundationEditor key={edit.item?.itemId ?? 'new'} version={edit.version} onVersion={onVersion} scope={scope} category={edit.category} item={edit.item} ssps={ssps} onClose={closeEditor} />}
      {decision}
    </div>
  </DecisionDialogHost>;
}

export function ScopeFoundationsPage() {
  const { scopeId } = useParams();
  const { status, scopes, scopesFailed } = useWorkspace();
  if (!isLocalIdentity(scopeId)) return <WorkspaceStatePage state="scope-not-found" />;
  if (status === 'unavailable' || scopesFailed) return <WorkspaceStatePage state="scope-failed" />;
  if (scopes === null) return <WorkspaceStatePage state="scope-loading" />;
  const scope = scopes.find(entry => entry.scopeId === scopeId);
  return scope ? <Foundations key={scopeId} scope={scope} /> : <WorkspaceStatePage state="scope-not-found" />;
}
