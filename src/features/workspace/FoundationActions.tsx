import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { changeConflict, foundationIndex } from '@/domain/scopeFoundations';
import type { ScopeContextItem, ScopeItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOUNDATION_LABELS, FOUNDATION_PANEL, foundationName } from '@/features/workspace/ScopeFoundationsSummary';
import { foundationOptionLabel } from '@/features/workspace/foundationOptionLabel';
import { INPUT, ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { useWorkspace } from '@/hooks/useWorkspace';

export const VERSION_SESSION_MESSAGE = 'Die neue Version wurde nicht gespeichert. Schließen Sie ältere Tabs des Navigators und versuchen Sie es erneut. Der Browser muss die Prüfung offener Tabs unterstützen. Ihre Eingabe bleibt erhalten.';

const VERSION_BAR = 'sticky bottom-0 z-10 mt-auto flex flex-wrap gap-2 bg-[var(--color-surface-base)] py-2 pb-safe sm:[&>button]:w-auto [&>button]:w-full desktop:static';

const ACTION = `${ROW_BUTTON} w-full sm:w-auto`;

export function foundationEditorTitle(label: string, editing: boolean, version = false) {
  if (version) return `Neue Version · ${label}`;
  return `${label} ${editing ? 'bearbeiten' : 'erfassen'}`;
}

export function foundationFormProps(choosing: boolean, version = false) {
  return {
    'aria-describedby': version ? 'version-note' : undefined,
    className: choosing ? 'flex min-h-[calc(100dvh-6rem)] max-w-3xl flex-col gap-4 desktop:min-h-0' : 'max-w-3xl space-y-4',
  };
}

export function FoundationFooter({ choosing, version, busy, conflict, onCancel, children }: Readonly<{
  choosing: boolean; version?: boolean; busy: boolean; conflict: boolean; onCancel: () => void; children: ReactNode;
}>) {
  const { writable } = useWorkspace();
  return <div hidden={choosing} className={version && !choosing ? 'contents' : 'space-y-4'}>
    {children}
    <div className={version ? VERSION_BAR : 'flex flex-wrap gap-2'}>
      {writable && <Button type="submit" className={ROW_BUTTON} disabled={busy || conflict}>{version ? 'Neue Version speichern' : 'Speichern'}</Button>}
      <Button variant="secondary" className={ROW_BUTTON} disabled={busy} onClick={onCancel}>Abbrechen</Button>
    </div>
  </div>;
}

export function FoundationField({ name, label, value = '', type = 'text', options, onValueChange }: Readonly<{
  name: string; label: string; value?: string; type?: 'text' | 'date' | 'multiline'; options?: readonly string[];
  onValueChange?: (value: string) => void;
}>) {
  const id = useId();
  const common = {
    id, name, defaultValue: value, autoComplete: 'off', spellCheck: false, className: `mt-1 ${INPUT}`,
    onChange: (event: { readonly currentTarget: { readonly value: string } }) => onValueChange?.(event.currentTarget.value),
  };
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

export function VersionNotice({ item }: Readonly<{ item: ScopeContextItem }>) {
  const source = scopeBoundarySourceText(item.source);
  return <div id="version-note" className={`${FOUNDATION_PANEL} wrap-anywhere`}>
    <strong>Neue Version von {foundationName(item)}</strong>
    <p>{source && `Vorbelegt aus ${source}. `}Nicht übernommen: Widerspruchskennzeichnungen, Belege und „Prüfen bis“.
      Die bisherige Version bleibt lesbar und zeigt danach „Überholt“.</p>
  </div>;
}

export function FoundationActions({ scope, item, base, dirty, locked, onBusy, onWritten, onVersion, picking, setPicking }: Readonly<{
  scope: WorkspaceScope; item: ScopeContextItem; base: string; dirty: boolean; locked: boolean;
  onBusy: (busy: boolean) => void; onWritten: (expected: string, written: WorkspaceScope) => void;
  onVersion: () => void; picking: boolean; setPicking: (open: boolean) => void;
}>) {
  const { writable, saveScopeItem } = useWorkspace();
  const [choice, setChoice] = useState<ScopeItem>();
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (picking) title.current?.focus();
    else if (restore.current && !locked) {
      trigger.current?.focus();
      restore.current = false;
    }
  }, [picking, locked]);
  const index = foundationIndex(scope.items);
  const previous = index.history(item).size;
  const { conflicts, former } = index.findings(item);
  const close = () => {
    restore.current = true;
    setChoice(undefined);
    setError('');
    setPicking(false);
  };
  async function write(peer: ScopeItem, remove: boolean) {
    if (!writable || locked) return;
    onBusy(true);
    const result = await saveScopeItem(scope.scopeId, base, changeConflict(item, peer, remove));
    onBusy(false);
    if (result.ok) {
      onWritten(base, result.value);
      close();
    } else setError(result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT'
      ? 'Anwendungsbereich inzwischen geändert. Nichts gespeichert.'
      : 'Kennzeichnung nicht gespeichert: Der gewählte Gegeneintrag ist nicht zulässig.');
  }
  const alert = error && <p role="alert" className="text-[var(--color-danger-text)]">{error}</p>;
  if (picking) {
    const groups = new Map<ScopeItem['category'], ScopeItem[]>();
    for (const row of index.active) {
      if (row === item) continue;
      const group = groups.get(row.category) ?? [];
      group.push(row);
      groups.set(row.category, group);
    }
    return <>
      <h1 ref={title} tabIndex={-1} className="type-page-title">Widerspruch kennzeichnen</h1>
      <p className="wrap-anywhere">{foundationName(item)}</p>
      <h2 className="font-semibold">Gegeneintrag</h2>
      {Array.from(groups, ([category, rows]) => <fieldset key={category} className={FOUNDATION_PANEL} disabled={!writable || locked}>
        <legend>{category === 'scope' ? 'Abgrenzung' : FOUNDATION_LABELS[category]} · {rows.length}</legend>
        {rows.map(peer => <label key={peer.itemId} className="flex min-h-touch items-center gap-2 wrap-anywhere">
          <input type="radio" name="peer" disabled={conflicts.includes(peer)} checked={choice === peer}
            onChange={event => { event.stopPropagation(); setChoice(peer); }} />
          <span>{foundationName(peer)}
            <span className="block text-sm text-[var(--color-text-secondary)]">
              {conflicts.includes(peer) ? 'bereits gekennzeichnet' : scopeBoundarySourceText(peer.source)}
            </span>
          </span>
        </label>)}
      </fieldset>)}
      <p>Beide Einträge bleiben unverändert und zeigen „Widerspruch“, bis einer durch eine neue Version ersetzt oder die Kennzeichnung aufgehoben wird.</p>
      {alert}
      <div className={VERSION_BAR}>
        {writable && <Button className={ACTION} disabled={!choice || !index.active.includes(choice) || locked} onClick={() => choice && void write(choice, false)}>Widerspruch kennzeichnen</Button>}
        <Button className={ACTION} variant="secondary" disabled={locked} onClick={close}>Abbrechen</Button>
      </div>
    </>;
  }
  return <>
    <section className={`${FOUNDATION_PANEL} space-y-2 wrap-anywhere`}>
      <h2 className="font-semibold">Widersprüche</h2>
      {!conflicts.length && <p>Kein Widerspruch gekennzeichnet</p>}
      {conflicts.map(peer => <div key={peer.itemId} className="flex flex-wrap items-center justify-between gap-2">
        <div>{foundationName(peer)}<p className="text-sm">Widerspruch{peer.source && ` · ${scopeBoundarySourceText(peer.source)}`}</p></div>
        {writable && <Button variant="secondary" className={ACTION} disabled={locked} aria-label={`${foundationName(peer)}: Kennzeichnung aufheben`}
          onClick={() => void write(peer, true)}>Kennzeichnung aufheben</Button>}
      </div>)}
      {former.map(peer => <p key={peer.itemId}>Frühere Kennzeichnung: Widerspruch mit {foundationName(peer)} · nicht mehr wirksam</p>)}
      {alert}
      {writable && <Button ref={trigger} className={ACTION} variant="secondary" disabled={locked}
        onClick={() => { setError(''); setPicking(true); }}>Widerspruch kennzeichnen…</Button>}
    </section>
    <section className={`${FOUNDATION_PANEL} space-y-2`}>
      <h2 className="font-semibold">Versionen</h2>
      <p>{previous ? `Frühere Versionen: ${previous}` : 'Keine früheren Versionen'}</p>
      {writable && <Button className={ACTION} variant="secondary" disabled={locked || dirty || base !== scope.savedAt} onClick={onVersion}>Neue Version anlegen…</Button>}
      {dirty && <p>Ungespeicherte Änderungen: erst speichern oder abbrechen.</p>}
    </section>
  </>;
}
