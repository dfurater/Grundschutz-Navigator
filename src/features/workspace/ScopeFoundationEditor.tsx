import { useId, useLayoutEffect, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { CheckboxLabel } from '@/components/CheckboxLabel';
import { normalizeText } from '@/domain/scopeBoundary';
import { deriveScopeFoundations, type FoundationDraft } from '@/domain/scopeFoundations';
import { SCOPE_ITEM_DETAILS, uuidKey, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import {
  FOUNDATION_LABELS, FOUNDATION_PANEL, FoundationEntry, foundationFieldLabel, foundationOptionLabel,
} from '@/features/workspace/ScopeFoundationsSummary';
import { EvidencePickPage } from '@/features/workspace/EvidencePickPage';
import { EvidenceSection, useEvidencePick } from '@/features/workspace/ScopeEvidence';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { useWorkspace } from '@/hooks/useWorkspace';

export const EDITABLE_FOUNDATIONS = ['context', 'compliance', 'stakeholder', 'policy', 'roles', 'communication', 'document-control'] as const;
export type EditableCategory = typeof EDITABLE_FOUNDATIONS[number];
export type EditableFoundation = Extract<ScopeContextItem, { category: EditableCategory }>;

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

function draftItem(category: EditableCategory, item: ScopeContextItem | undefined, itemId: string, form: FormData): EditableFoundation {
  const read = (field: string) => {
    const value = form.get(field);
    return typeof value === 'string' ? normalizeText(value) : '';
  };
  const details = Object.fromEntries(Object.keys(SCOPE_ITEM_DETAILS[category]).map(key => [key, read(key)]).filter(([, value]) => value));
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
    ...(item?.reviewDueAt ? { reviewDueAt: item.reviewDueAt } : {}),
    evidenceIds: item?.evidenceIds ?? [],
    conflictsWith: item?.conflictsWith ?? [],
    supersedes: item?.supersedes ?? [],
  };
}

export function ScopeFoundationEditor({ scope, category, item, onClose }: Readonly<{
  scope: WorkspaceScope; category: EditableCategory; item?: EditableFoundation; onClose: () => void;
}>) {
  const { writable, saveScopeItem, foundationDrafts } = useWorkspace();
  const key = item?.itemId ?? category;
  const [opened] = useState(() => {
    const draft = foundationDrafts.get(scope.scopeId)?.get(key);
    const input = draft?.input ?? item;
    return { base: draft?.base ?? scope.savedAt, input, itemId: input?.itemId ?? crypto.randomUUID() };
  });
  const [comparison, setComparison] = useState({ base: opened.base, input: opened.input });
  const remember = (form: HTMLFormElement, compared = comparison): FoundationDraft => {
    const draft = {
      base: compared.base,
      input: draftItem(category, compared.input, opened.itemId, new FormData(form)),
    };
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
  const [busy, setBusy] = useState(false);
  // Formular- und Belegschreiben schließen einander aus; beide schreiben denselben Bereich unter CAS.
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [failure, setFailure] = useState<{ kind: 'conflict' | 'failed' }>();
  const conflict = failure?.kind === 'conflict';
  const latest = conflict && scope.savedAt !== comparison.base
    ? deriveScopeFoundations(scope.items).find(state => state.category === category)?.entries
      .find(entry => uuidKey(entry.item.itemId) === uuidKey(opened.itemId))
    : undefined;
  const canCompare = conflict && scope.savedAt !== comparison.base && (!item || latest !== undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (failure) error.current?.focus(); }, [failure]);

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!writable || busy || evidenceBusy || conflict) return;
    const draft = remember(event.currentTarget);
    setBusy(true);
    const result = await saveScopeItem(scope.scopeId, draft.base, draft.input);
    setBusy(false);
    if (result.ok) onClose();
    else setFailure({ kind: result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed' });
  }

  const formRef = useRef<HTMLFormElement>(null);
  const acceptComparison = () => {
    if (!writable || !canCompare || !formRef.current) return;
    const updated = { base: scope.savedAt, input: latest?.item };
    remember(formRef.current, updated);
    setComparison(updated);
    setFailure(undefined);
    heading.current?.focus();
  };
  // Belege gehören zum gespeicherten Eintrag. Ein Belegschreibvorgang schreibt den Bereich fort; war er auf dem Vergleichsstand, rückt dieser nach.
  const stored = item && scope.items.find(row => uuidKey(row.itemId) === uuidKey(item.itemId));
  const pick = useEvidencePick();
  const rebase = (expected: string, written: WorkspaceScope) => {
    if (comparison.base !== expected) return;
    // Ohne erneutes Lesen des Formulars: Ein gesperrtes Feld fehlt in `FormData`.
    const drafts = foundationDrafts.get(scope.scopeId);
    const current = drafts?.get(key);
    if (drafts && current) drafts.set(key, { ...current, base: written.savedAt });
    setComparison({ ...comparison, base: written.savedAt });
  };
  const closePick = (expected?: string, written?: WorkspaceScope) => {
    if (expected !== undefined && written) rebase(expected, written);
    pick.close();
  };
  const initial = opened.input;
  const details: Readonly<Record<string, unknown>> = initial?.details ?? {};
  // Gesteuert, damit der Haken über einen erneuten Render erhalten bleibt; `FormData` liest ihn über `name`.
  const [designated, setDesignated] = useState(details.designation === 'institution-management');
  return <>
    {pick.picking && stored && <EvidencePickPage scope={scope} item={stored} label={FOUNDATION_LABELS[category]} onClose={() => closePick()} onSaved={closePick} />}
    <div hidden={pick.picking} className="space-y-4">
    <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">
      {FOUNDATION_LABELS[category]} {item ? 'bearbeiten' : 'erfassen'}
    </h1>
    <WorkspaceNotices />
    <form ref={formRef} className="max-w-3xl space-y-4" onSubmit={event => void save(event)}
      onChange={event => { if (writable && !busy) remember(event.currentTarget); }}>
      <fieldset disabled={!writable || busy} className="space-y-4">
        <section className={`${FOUNDATION_PANEL} space-y-3`} aria-labelledby="foundation-content">
          <h2 id="foundation-content" className="text-base font-semibold">Eintrag</h2>
          <Field name="content" label="Zusammenfassung" value={initial?.content} type="multiline" />
          {Object.entries(SCOPE_ITEM_DETAILS[category]).map(([key, options]) => {
            if (key === 'designation') {
              return <CheckboxLabel key={key} name={key} value="institution-management" label="Gehört zur Institutionsleitung"
                checked={designated} onChange={setDesignated} />;
            }
            const value = details[key];
            return <Field key={key} name={key} label={foundationFieldLabel(`details.${key}`)}
              value={typeof value === 'string' ? value : undefined} type="multiline" options={options ?? undefined} />;
          })}
        </section>
        <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-3`} aria-labelledby="foundation-source">
          <h2 id="foundation-source" className="text-base font-semibold sm:col-span-3">Quelle und Stand</h2>
          <Field name="sourceLabel" label="Quelle" value={initial?.source?.label} />
          <Field name="sourceVersion" label="Version" value={initial?.source?.version} />
          <Field name="sourceIssuedAt" label="Datum" type="date" value={initial?.source?.issuedAt} />
        </section>
        <section className={`${FOUNDATION_PANEL} grid gap-3 sm:grid-cols-2`} aria-labelledby="foundation-responsibility">
          <h2 id="foundation-responsibility" className="text-base font-semibold sm:col-span-2">Zuständigkeit</h2>
          <Field name="responsibilityRole" label="Rolle" value={initial?.responsibility?.role} />
          <Field name="responsibleParty" label="Zuständige Stelle" value={initial?.responsibility?.party} />
        </section>
      </fieldset>
      {stored && <EvidenceSection scope={scope} item={stored} label={FOUNDATION_LABELS[category]} onPick={pick.open} onWritten={rebase} locked={busy} onBusy={setEvidenceBusy} />}
      {failure && <p ref={error} role="alert" tabIndex={-1} className="text-sm text-[var(--color-danger-text)]">
        {failure.kind === 'conflict'
          ? 'Der Anwendungsbereich wurde zwischenzeitlich geändert. Die Eingabe bleibt erhalten. Prüfen Sie den aktuellen Speicherstand vor dem nächsten Speichern.'
          : 'Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.'}
      </p>}
      {conflict && <section aria-labelledby="foundation-current" className={`${FOUNDATION_PANEL} space-y-3 text-sm`}>
        <h2 id="foundation-current" className="text-base font-semibold">Aktueller Speicherstand</h2>
        {latest && <FoundationEntry scope={scope} item={latest.item} missing={latest.missing} />}
        {!latest && canCompare && <p>Der neue Eintrag ist noch offen.</p>}
        {!canCompare && <p>Ein neuerer aktiver Stand ist für diesen Eintrag noch nicht verfügbar.</p>}
        {canCompare && <Button variant="secondary" className={ROW_BUTTON} disabled={!writable} onClick={acceptComparison}>
          Als Vergleichsstand übernehmen
        </Button>}
      </section>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={ROW_BUTTON} disabled={!writable || busy || evidenceBusy || conflict}>Speichern</Button>
        <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={() => { discard(); onClose(); }}>Abbrechen</Button>
      </div>
    </form>
    </div>
  </>;
}
