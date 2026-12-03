import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeUrl, buildVerbundUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { deriveScopeFoundations } from '@/domain/scopeFoundations';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  EDITABLE_FOUNDATIONS, ScopeFoundationEditor, foundationOptionLabel, type EditableCategory, type EditableFoundation,
} from '@/features/workspace/ScopeFoundationEditor';
import {
  FOUNDATION_LABELS, FOUNDATION_LINK, FOUNDATION_PANEL, FoundationSectionHead, FoundationSummary, foundationFieldLabel,
} from '@/features/workspace/ScopeFoundationsSummary';
import { ScopeStatusChip } from '@/features/workspace/ScopeBoundary';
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

function FoundationEntry({ item, missing }: Readonly<{ item: EditableFoundation; missing: readonly string[] }>) {
  const fields = Object.entries(item.details).filter(([, value]) => value)
    .map(([key, value]) => [foundationFieldLabel(`details.${key}`), foundationOptionLabel(key, value)]);
  const source = scopeBoundarySourceText(item.source);
  const responsibility = [item.responsibility?.role, item.responsibility?.party].filter(Boolean).join(' · ');
  if (source) fields.push(['Quelle und Stand', source]);
  if (responsibility) fields.push(['Zuständigkeit', responsibility]);
  return <div className="min-w-0 space-y-1">
    <ScopeStatusChip kind={missing.length > 0 ? 'open' : 'complete'} />
    {item.content && <p className="whitespace-pre-line font-medium wrap-anywhere">{item.content}</p>}
    {fields.length > 0 && <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
      {fields.map(([label, value]) => <div key={label} className="contents">
        <dt className="text-[var(--color-text-secondary)]">{label}</dt>
        <dd className="whitespace-pre-line wrap-anywhere">{value}</dd>
      </div>)}
    </dl>}
    {missing.length > 0 && <p className="text-[var(--color-text-secondary)]">Offene Angaben: {missing.map((path): string => foundationFieldLabel(path)).join(', ')}</p>}
  </div>;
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
  const states = deriveScopeFoundations(scope.items);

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
          <FoundationSectionHead id="all-foundations" title="Alle Voraussetzungen" states={states} />
          <ul className="divide-y divide-[var(--color-border-subtle)] text-sm">
            {states.map(categoryState => {
              const { category, entries } = categoryState;
              const label = FOUNDATION_LABELS[category];
              return <li key={category} className="grid gap-2 py-3 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
                <h3 className="font-semibold">{label}</h3>
                <div className="min-w-0 space-y-2">
                  <FoundationSummary state={categoryState} showFields={!isEditable(category)} />
                  {isEditable(category) && <>
                    {entries.length > 0 && <ul className="divide-y divide-[var(--color-border-subtle)]">
                      {entries.map(({ item, missing }, index) => isEditableItem(item) && (
                        <li key={item.itemId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                          <FoundationEntry item={item} missing={missing} />
                          {writable && <Button variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag ${index + 1} bearbeiten`}
                            onClick={event => setEdit({ category, item: item, trigger: event.currentTarget })}>Bearbeiten</Button>}
                        </li>
                      ))}
                    </ul>}
                    {writable && <Button variant="secondary" className={ROW_BUTTON} aria-label={`${label}: Eintrag hinzufügen`}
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
