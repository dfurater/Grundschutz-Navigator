import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, buildVerbundUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import { deriveScopeFoundations } from '@/domain/scopeFoundations';
import { hasRiskFramework, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  EDITABLE_FOUNDATIONS, ScopeFoundationEditor, type EditableCategory, type EditableFoundation,
} from '@/features/workspace/ScopeFoundationEditor';
import {
  EntryEvidence, FOUNDATION_LABELS, FOUNDATION_LINK, FOUNDATION_PANEL, FoundationEntry, FoundationSectionHead, FoundationSummary,
} from '@/features/workspace/ScopeFoundationsSummary';
import { RiskFrameworkEditor } from '@/features/workspace/RiskFrameworkEditor';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { useScopeProcesses } from '@/features/workspace/useScopeProcesses';
import { useWorkspace } from '@/hooks/useWorkspace';

interface Edit {
  readonly category: EditableCategory;
  readonly item?: EditableFoundation;
  readonly trigger: HTMLButtonElement;
  /** Editoransicht „Risikorahmen“ statt des allgemeinen Eintragseditors. */
  readonly riskFramework?: boolean;
}

function isEditable(category: string): category is EditableCategory {
  const editable: readonly string[] = EDITABLE_FOUNDATIONS;
  return editable.includes(category);
}

function isEditableItem(item: ScopeContextItem): item is EditableFoundation {
  return isEditable(item.category);
}

function Foundations({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const { writable, verbuende } = useWorkspace();
  const { state } = useLocation();
  const from = verbuende?.find(row => row.verbundId === state?.fromVerbund && row.scopeId === scope.scopeId);
  const [edit, setEdit] = useState<Edit>();
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (edit) return;
    if (returnTo.current?.isConnected && !returnTo.current.disabled) returnTo.current.focus();
    else heading.current?.focus();
    returnTo.current = null;
  }, [edit]);
  const closeEditor = () => {
    returnTo.current = edit?.trigger ?? null;
    setEdit(undefined);
  };
  const ssps = useScopeProcesses(scope);
  const states = deriveScopeFoundations(scope.items, ssps);

  return <>
    <PageTitle title={PAGE_TITLES.scopeFoundations} />
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
      <div hidden={Boolean(edit)} className="space-y-4">
        <header className="space-y-1">
          <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">Gemeinsame Grundlagen</h1>
          <p className="text-sm wrap-anywhere text-[var(--color-text-secondary)]">{scope.name}</p>
          <Link to={from ? buildVerbundUrl(from.verbundId) : buildScopeUrl(scope.scopeId)}
            state={{ focusFoundations: true }} className={`${FOUNDATION_LINK} gap-1`}>
            <span aria-hidden="true">‹</span> {from ? <>Zurück zu <span className="wrap-anywhere">{from.name}</span></> : 'Zurück zum Anwendungsbereich'}
          </Link>
        </header>
        {!edit && <WorkspaceNotices />}
        <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="all-foundations">
          <FoundationSectionHead id="all-foundations" title="Alle Voraussetzungen" scope={scope} states={states} />
          <ul className="divide-y divide-[var(--color-border-subtle)] text-sm">
            {states.map(categoryState => {
              const { category, entries } = categoryState;
              const label = FOUNDATION_LABELS[category];
              return <li key={category} className="grid gap-2 py-3 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
                <h3 className="font-semibold">{label}</h3>
                <div className="min-w-0 space-y-2">
                  <FoundationSummary scope={scope} state={categoryState} showFields={!isEditable(category)} />
                  {!isEditable(category) && entries.map(({ item }) => <EntryEvidence key={item.itemId} scope={scope} item={item} />)}
                  {isEditable(category) && <>
                    {entries.length > 0 && <ul className="divide-y divide-[var(--color-border-subtle)]">
                      {entries.map(({ item, missing }, index) => isEditableItem(item) && (
                        <li key={item.itemId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                          <FoundationEntry scope={scope} item={item} missing={missing} ssps={ssps} />
                          {writable && <Button variant="secondary" className={ROW_BUTTON}
                            aria-label={hasRiskFramework(item) ? 'Risikorahmen bearbeiten' : `${label}: Eintrag ${index + 1} bearbeiten`}
                            onClick={event => setEdit({ category, item: item, trigger: event.currentTarget, riskFramework: hasRiskFramework(item) })}>Bearbeiten</Button>}
                        </li>
                      ))}
                    </ul>}
                    <div className="flex flex-wrap gap-2">
                      {writable && <Button variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag hinzufügen`}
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
      {edit?.riskFramework && <RiskFrameworkEditor scope={scope} item={edit.item?.category === 'leadership-input' ? edit.item : undefined} onClose={closeEditor} />}
      {edit && !edit.riskFramework && <ScopeFoundationEditor scope={scope} category={edit.category} item={edit.item} ssps={ssps} onClose={closeEditor} />}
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
