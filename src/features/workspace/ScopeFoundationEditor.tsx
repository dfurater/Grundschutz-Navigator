import { useId, useLayoutEffect, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { normalizeText } from '@/domain/scopeBoundary';
import { SCOPE_ITEM_DETAILS, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  FOUNDATION_LABELS, FOUNDATION_PANEL, foundationFieldLabel,
} from '@/features/workspace/ScopeFoundationsSummary';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { useWorkspace } from '@/hooks/useWorkspace';

export const EDITABLE_FOUNDATIONS = ['context', 'compliance', 'stakeholder'] as const;
export type EditableCategory = typeof EDITABLE_FOUNDATIONS[number];
export type EditableFoundation = Extract<ScopeContextItem, { category: EditableCategory }>;

const OPTIONS: Readonly<Record<string, string>> = {
  internal: 'Intern', external: 'Extern', legal: 'Gesetzlich', regulatory: 'Regulatorisch', contractual: 'Vertraglich',
};

export function foundationOptionLabel(key: string, value: string): string {
  if (key !== 'side' && key !== 'kind') return value;
  if (key === 'kind' && value === 'internal') return 'Internes Regelwerk';
  return Object.hasOwn(OPTIONS, value) ? OPTIONS[value] : value;
}

function Field({ name, label, value = '', type = 'text', options }: Readonly<{
  name: string; label: string; value?: string; type?: 'text' | 'date' | 'multiline'; options?: readonly string[];
}>) {
  const id = useId();
  const common = { id, name, defaultValue: value, autoComplete: 'off', spellCheck: false, className: `mt-1 ${INPUT}` };
  let control;
  if (options) {
    control = <select {...common}>
      <option value="">Bitte auswählen</option>
      {options.map(option => <option key={option} value={option}>{foundationOptionLabel(name, option)}</option>)}
    </select>;
  } else if (type === 'multiline') {
    control = <textarea {...common} rows={3} />;
  } else {
    control = <input {...common} type={type} />;
  }
  return <div className="min-w-0">
    <label htmlFor={id} className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</label>
    {control}
  </div>;
}

function draftItem(category: EditableCategory, item: EditableFoundation | undefined, form: FormData): EditableFoundation {
  const read = (field: string) => {
    const value = form.get(field);
    return typeof value === 'string' ? normalizeText(value) : '';
  };
  const details = Object.fromEntries(Object.keys(SCOPE_ITEM_DETAILS[category]).map(key => [key, read(key)]).filter(([, value]) => value));
  const content = read('content');
  const label = read('sourceLabel');
  const version = read('sourceVersion');
  const issuedAt = read('sourceIssuedAt');
  const role = read('role');
  const party = read('responsibleParty');
  return {
    itemId: item?.itemId ?? crypto.randomUUID(),
    category,
    details,
    ...(content ? { content } : {}),
    ...(label || version || issuedAt ? { source: { label, ...(version ? { version } : {}), ...(issuedAt ? { issuedAt } : {}) } } : {}),
    ...(role || party ? { responsibility: { role, party } } : {}),
    ...(item?.reviewDueAt ? { reviewDueAt: item.reviewDueAt } : {}),
    evidenceIds: item?.evidenceIds ?? [],
    conflictsWith: item?.conflictsWith ?? [],
    supersedes: item?.supersedes ?? [],
  };
}

export function ScopeFoundationEditor({ scope, category, item, onClose }: Readonly<{
  scope: WorkspaceScope; category: EditableCategory; item?: EditableFoundation; onClose: () => void;
}>) {
  const { writable, saveScopeItem } = useWorkspace();
  // Der Vergleichsstand wird beim Öffnen eingefroren, auch wenn der Bestand inzwischen neu geladen wird.
  const [base] = useState(scope.savedAt);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ kind: 'conflict' | 'failed' }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (failure) error.current?.focus(); }, [failure]);

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!writable || busy) return;
    const input = draftItem(category, item, new FormData(event.currentTarget));
    setBusy(true);
    const result = await saveScopeItem(scope.scopeId, base, input);
    setBusy(false);
    if (result.ok) onClose();
    else setFailure({ kind: result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed' });
  }

  return <>
    <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">
      {FOUNDATION_LABELS[category]} {item ? 'bearbeiten' : 'erfassen'}
    </h1>
    <WorkspaceNotices />
    <form className="max-w-3xl space-y-4" onSubmit={event => void save(event)}>
      <fieldset disabled={!writable || busy} className="space-y-4">
        <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="foundation-content">
          <h2 id="foundation-content" className="text-base font-semibold">Eintrag</h2>
          <Field name="content" label="Zusammenfassung" value={item?.content} type="multiline" />
          {Object.entries(SCOPE_ITEM_DETAILS[category]).map(([key, options]) => (
            <Field key={key} name={key} label={foundationFieldLabel(`details.${key}`)}
              value={Object.entries(item?.details ?? {}).find(([name]) => name === key)?.[1]}
              type="multiline" options={options ?? undefined} />
          ))}
        </section>
        <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-3`} aria-labelledby="foundation-source">
          <h2 id="foundation-source" className="text-base font-semibold sm:col-span-3">Quelle und Stand</h2>
          <Field name="sourceLabel" label="Quelle" value={item?.source?.label} />
          <Field name="sourceVersion" label="Version" value={item?.source?.version} />
          <Field name="sourceIssuedAt" label="Datum" type="date" value={item?.source?.issuedAt} />
        </section>
        <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-2`} aria-labelledby="foundation-responsibility">
          <h2 id="foundation-responsibility" className="text-base font-semibold sm:col-span-2">Zuständigkeit</h2>
          <Field name="role" label="Rolle" value={item?.responsibility?.role} />
          <Field name="responsibleParty" label="Zuständige Stelle" value={item?.responsibility?.party} />
        </section>
      </fieldset>
      {failure && <p ref={error} role="alert" tabIndex={-1} className="text-sm text-[var(--color-danger-text)]">
        {failure.kind === 'conflict'
          ? 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Die Eingabe bleibt erhalten. Öffnen Sie den Eintrag erneut, um den gespeicherten Stand zu bearbeiten.'
          : 'Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.'}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={ROW_BUTTON} disabled={!writable || busy || failure?.kind === 'conflict'}>Speichern</Button>
        <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={onClose}>Abbrechen</Button>
      </div>
    </form>
  </>;
}
