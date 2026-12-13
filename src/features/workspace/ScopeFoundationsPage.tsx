import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, buildVerbundUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import { deriveScopeFoundations } from '@/domain/scopeFoundations';
import { isSingletonCategory, uuidKey, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  EDITABLE_FOUNDATIONS, ScopeFoundationEditor, type EditableCategory, type EditableFoundation,
} from '@/features/workspace/ScopeFoundationEditor';
import {
  EntryEvidence, FOUNDATION_LABELS, FOUNDATION_LINK, FOUNDATION_PANEL, FoundationEntry, FoundationSectionHead, FoundationSummary,
} from '@/features/workspace/ScopeFoundationsSummary';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import { DocumentControlPanel, PolicyPanel, hasPanel } from '@/features/workspace/ScopeFoundationPanels';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { useWorkspace } from '@/hooks/useWorkspace';

interface Edit {
  readonly category: EditableCategory;
  readonly item?: EditableFoundation;
  readonly trigger: HTMLButtonElement;
}

function isEditable(category: string): category is EditableCategory {
  const editable: readonly string[] = EDITABLE_FOUNDATIONS;
  return editable.includes(category);
}

function isEditableItem(item: ScopeContextItem): item is EditableFoundation {
  return isEditable(item.category);
}

function Foundations({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const { writable, verbuende, assignScopeEvidence } = useWorkspace();
  const { state } = useLocation();
  const from = verbuende?.find(row => row.verbundId === state?.fromVerbund && row.scopeId === scope.scopeId);
  const [edit, setEdit] = useState<Edit>();
  const [pick, setPick] = useState<{ readonly itemId: string; readonly trigger: HTMLButtonElement; readonly previous: readonly string[] }>();
  const [replaceFailed, setReplaceFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (edit || pick) return;
    if (returnTo.current?.isConnected && !returnTo.current.disabled) returnTo.current.focus();
    else heading.current?.focus();
    returnTo.current = null;
  }, [edit, pick]);
  const closeEditor = () => {
    returnTo.current = edit?.trigger ?? null;
    setEdit(undefined);
  };
  const states = deriveScopeFoundations(scope.items);
  const stateOf = (category: EditableCategory) => states.find(row => row.category === category) ?? { category, status: 'missing', entries: [], missingSides: [] } as const;
  const openEditor = (category: EditableCategory) => (trigger: HTMLButtonElement, item?: ScopeContextItem) =>
    setEdit({ category, trigger, ...(item && isEditableItem(item) ? { item } : {}) });
  // Die Belegauswahl gilt dem gespeicherten Stand des Eintrags; entfällt er, etwa durch einen Restore in einem anderen Tab, endet sie.
  const picked = pick && scope.items.find((row): row is ScopeContextItem => uuidKey(row.itemId) === uuidKey(pick.itemId) && row.category !== 'scope');
  if (pick && !picked) setPick(undefined);
  const closePick = () => {
    returnTo.current = pick?.trigger ?? null;
    setPick(undefined);
  };
  /**
   * „Beleg neu zuordnen…“ ersetzt die bisherige Zuordnung: Ob ein Beleg hinzukam, entscheidet der Stand des Eintrags unmittelbar
   * vor dem Zuordnen (`base`). Kam einer hinzu, entzieht die Seite danach die beim Öffnen zugeordneten Belege, sofern sie noch
   * zugeordnet und nicht der gerade gewählte sind, jeden in einem eigenen Schreibvorgang unter CAS auf den zuletzt geschriebenen Stand.
   */
  const replaced = async (base: readonly string[], written: WorkspaceScope) => {
    const target = pick;
    closePick();
    if (!target) return;
    const item = written.items.find(row => uuidKey(row.itemId) === uuidKey(target.itemId));
    if (!item) return;
    const before = new Set(base.map(uuidKey));
    const added = new Set(item.evidenceIds.map(uuidKey).filter(id => !before.has(id)));
    if (added.size === 0) return;
    const assigned = new Set(item.evidenceIds.map(uuidKey));
    let current = written;
    for (const id of target.previous.filter(id => assigned.has(uuidKey(id)) && !added.has(uuidKey(id)))) {
      const result = await assignScopeEvidence(current.scopeId, current.savedAt, target.itemId, id, false);
      if (!result.ok) { setReplaceFailed(true); return; }
      current = result.value;
    }
    setReplaceFailed(false);
  };

  return <>
    <PageTitle title={PAGE_TITLES.scopeFoundations} />
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
      {picked && <EvidencePickPage scope={scope} item={picked} label={FOUNDATION_LABELS[picked.category]} onClose={closePick} onSaved={(_, written) => void replaced(picked.evidenceIds, written)} />}
      <div hidden={Boolean(edit) || Boolean(picked)} className="space-y-4">
        <header className="space-y-1">
          <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">Gemeinsame Grundlagen</h1>
          <p className="text-sm wrap-anywhere text-[var(--color-text-secondary)]">{scope.name}</p>
          <Link to={from ? buildVerbundUrl(from.verbundId) : buildScopeUrl(scope.scopeId)}
            state={{ focusFoundations: true }} className={`${FOUNDATION_LINK} gap-1`}>
            <span aria-hidden="true">‹</span> {from ? <>Zurück zu <span className="wrap-anywhere">{from.name}</span></> : 'Zurück zum Anwendungsbereich'}
          </Link>
        </header>
        {!edit && !picked && <WorkspaceNotices />}
        {replaceFailed && <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          Der neue Beleg ist zugeordnet, die bisherige Zuordnung besteht noch. Heben Sie sie im Editor der Dokumentenlenkung auf.
        </p>}
        <div className="grid gap-4 desktop:grid-cols-2">
          <PolicyPanel scope={scope} state={stateOf('policy')} onEdit={openEditor('policy')} />
          <DocumentControlPanel scope={scope} state={stateOf('document-control')} onEdit={openEditor('document-control')}
            onPick={(trigger, item) => { setReplaceFailed(false); setPick({ itemId: item.itemId, trigger, previous: item.evidenceIds }); }} />
        </div>
        <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="all-foundations">
          <FoundationSectionHead id="all-foundations" title="Alle Voraussetzungen" scope={scope} states={states} />
          <ul className="divide-y divide-[var(--color-border-subtle)] text-sm">
            {states.map(categoryState => {
              const { category, entries } = categoryState;
              const label = FOUNDATION_LABELS[category];
              const listed = isEditable(category) && !hasPanel(category);
              // Bei einer Singleton-Kategorie bietet die Ansicht neben dem aktiven Eintrag keinen zweiten an.
              const addable = writable && listed && !(isSingletonCategory(category) && entries.length > 0);
              return <li key={category} className="grid gap-2 py-3 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
                <h3 className="font-semibold">{label}</h3>
                <div className="min-w-0 space-y-2">
                  <FoundationSummary scope={scope} state={categoryState} showFields={!listed} showSources={hasPanel(category)} />
                  {!isEditable(category) && entries.map(({ item }) => <EntryEvidence key={item.itemId} scope={scope} item={item} />)}
                  {listed && <>
                    {entries.length > 0 && <ul className="divide-y divide-[var(--color-border-subtle)]">
                      {entries.map(({ item, missing }, index) => isEditableItem(item) && (
                        <li key={item.itemId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                          <FoundationEntry scope={scope} item={item} missing={missing} />
                          {writable && <Button variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag ${index + 1} bearbeiten`}
                            onClick={event => setEdit({ category, item: item, trigger: event.currentTarget })}>Bearbeiten</Button>}
                        </li>
                      ))}
                    </ul>}
                    {addable && <Button variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag hinzufügen`}
                      onClick={event => setEdit({ category, trigger: event.currentTarget })}>Hinzufügen</Button>}
                  </>}
                </div>
              </li>;
            })}
          </ul>
        </section>
      </div>
      {edit && <ScopeFoundationEditor scope={scope} category={edit.category} item={edit.item} onClose={closeEditor} />}
    </div>
  </>;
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
