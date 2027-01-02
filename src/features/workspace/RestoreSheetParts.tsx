import { FOUNDATION_LABELS } from '@/features/workspace/foundationOptionLabel';
import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { ROOT_TYPE_LABELS } from '@/domain/workspaceStations';
import { isVerbundName, type VerbundRestoreScope } from '@/domain/workspaceModel';
import { scopeDraftKey, type NamedInput, type RestoreInput, type RestorePreview, type RestoreScope } from '@/state/workspaceRestore';

/** Gelesene Angaben einer geprüften Sicherungsdatei. */
export interface FileInfo {
  readonly kind: RestorePreview['kind'];
  readonly savedAt: string;
  readonly version: number;
}

const PART_LABELS = {
  verbuende: 'Informationsverbünde',
  documents: 'Dokumente',
  drafts: 'Entwürfe',
  bindings: 'Verknüpfungen',
  reviewTrail: 'Prüfspur-Einträge',
  reviewBaseline: 'Baselines',
} as const;

const DATE_TIME = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDate = (value: string) => DATE_TIME.format(new Date(value));
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
export const BUTTON = 'min-h-touch desktop:min-h-0';
export const SAVED_INPUTS_NOTICE = 'Bereits gespeicherte Eingaben bleiben erhalten.';

/** Feste Meldung je allowlistetem Ablehnungscode der Dateiprüfung. */
export const REJECTION_TEXT: Readonly<Record<string, string>> = {
  WORKSPACE_BACKUP_INVALID: 'Die Datei ist keine Sicherung, die diese Version wiederherstellen kann.',
  WORKSPACE_BACKUP_INPUT_REJECTED: 'Die Datei ist kein lesbares JSON oder größer als zulässig.',
  WORKSPACE_BACKUP_RESOURCE_REJECTED: 'Die Datei überschreitet die Verarbeitungsgrenzen.',
  WORKSPACE_BACKUP_DOCUMENT_REJECTED: 'Ein enthaltenes Dokument besteht die Dokumentprüfung nicht.',
};

export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

export function fileInfo(preview: RestorePreview): FileInfo {
  const savedAt = preview.kind === 'workspace' ? preview.backup.workspaceMeta[0].savedAt : preview.backup.verbuende[0].savedAt;
  return { kind: preview.kind, savedAt, version: preview.backup.storageSchemaVersion };
}

/** Stabiler Schlüssel einer Klärungszeile; Zeilen- und Sitzungsumbenennung desselben Verbunds bleiben getrennt. */
export function inputKey(entry: RestoreInput): string {
  if (entry.kind === 'scope') return `scope-${scopeDraftKey(entry)}`;
  if (entry.kind === 'boundary') return `boundary-${entry.scope.scopeId}`;
  if (entry.kind === 'foundation') return `foundation-${entry.scope.scopeId}-${entry.key}`;
  if (entry.kind === 'evidence') return `evidence-${entry.scope.scopeId}-${entry.itemId}`;
  if (entry.kind === 'risk') return `risk-${entry.scope.scopeId}-${entry.key}`;
  if (entry.kind === 'decision') return `decision-${entry.scope.scopeId}-${entry.key}`;
  if (entry.kind !== 'rename') return `import-${entry.localId}`;
  return entry.row ? `rename-row-${entry.verbundId}` : `rename-${entry.verbundId}`;
}

export function scopeOf(preview: RestorePreview): RestoreScope {
  const documents = preview.backup.documents.map(({ localId, verbundId, rootType }) => ({ localId, verbundId, rootType }));
  return preview.kind === 'workspace' ? { kind: 'workspace', documents } : { kind: 'verbund', verbundId: preview.verbundId, documents };
}

/** Eine abweichende Zuordnung blockiert jeden Verbund-Restore; die Vorschau zeigt dann nur den Konflikt. */
export const scopeConflict = (preview: RestorePreview): boolean => preview.kind === 'verbund' && preview.scope.kind === 'conflict';

/** Ein bestehender Zielbereich wird ersetzt; ein fehlender Verbund wird nur angelegt. */
export function replacesTarget(preview: RestorePreview): boolean {
  return preview.kind === 'workspace'
    ? preview.counts.verbuende.target > 0 || preview.counts.methodikScopes.target > 0
    : preview.existingVerbund !== null;
}

export function doneText(preview: RestorePreview): string {
  const parts = [
    plural(preview.counts.documents.file, 'Dokument', 'Dokumente'),
    plural(preview.counts.drafts.file, 'Entwurf', 'Entwürfe'),
    `Stand der Datei ${formatDate(fileInfo(preview).savedAt)}`,
  ];
  const scope = preview.kind === 'workspace'
    ? ['Gesamter Bestand', plural(preview.counts.verbuende.file, 'Informationsverbund', 'Informationsverbünde')]
    : [`„${preview.name}“`];
  const created = preview.kind === 'verbund' && preview.scope.kind === 'created' ? [`Anwendungsbereich „${preview.scope.file.name}“ angelegt`] : [];
  return [...scope, ...parts, ...created].join(' · ');
}

export function replacementText(preview: RestorePreview): string {
  const documents = plural(preview.counts.documents.target, 'Dokument', 'Dokumenten');
  const drafts = plural(preview.counts.drafts.target, 'gespeicherten Entwurf', 'gespeicherten Entwürfen');
  if (preview.kind === 'verbund') {
    return preview.existingVerbund
      ? `Ersetzt „${preview.existingVerbund.name}“ mit ${documents} und ${drafts}.`
      : `Legt „${preview.name}“ neu an. Kein vorhandener Bestand wird ersetzt.`;
  }
  if (!replacesTarget(preview)) return 'Der lokale Bestand ist leer. Nichts wird ersetzt.';
  const scopes = preview.counts.methodikScopes.target;
  if (scopes > 0) return `Ersetzt den gesamten Bestand einschließlich ${plural(scopes, 'Anwendungsbereich', 'Anwendungsbereichen')}.`;
  const verbuende = preview.counts.verbuende.target === 1 ? 'den einen Informationsverbund' : `alle ${preview.counts.verbuende.target} Informationsverbünde`;
  return `Ersetzt ${verbuende} mit ${documents} und ${drafts}.`;
}

export function Section({ number, title, children }: Readonly<{ number: number; title: string; children: ReactNode }>) {
  return (
    <section className="space-y-3 px-4 py-4 sm:px-6">
      <h2 className="flex items-baseline gap-2 text-base font-semibold leading-snug tabular-nums">
        <span aria-hidden="true" className="tabular-nums text-[var(--color-text-muted)]">{number}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Facts({ rows }: Readonly<{ rows: readonly (readonly [string, ReactNode])[] }>) {
  return (
    <dl className="space-y-2 text-sm md:grid md:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] md:gap-x-4 md:gap-y-1.5 md:space-y-0">
      {rows.map(([term, value]) => (
        <div key={term} className="md:contents">
          <dt className="text-[var(--color-text-secondary)]">{term}</dt>
          <dd className="min-w-0 break-words tabular-nums text-[var(--color-text-primary)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Meldung mit Titel und Text; Fehler sind Alarm, Prüf- und Ergebnisstand Status. */
export function Message({ title, tone, children }: Readonly<{ title: string; tone: 'alert' | 'status'; children?: ReactNode }>) {
  const danger = tone === 'alert';
  return (
    <div
      role={tone}
      className={`rounded-md border p-4 text-sm ${danger
        ? 'border-[var(--color-danger-border)] bg-[var(--color-danger-surface)]'
        : 'border-[var(--color-border-strong)] bg-[var(--color-surface-base)]'}`}
    >
      <p className={`font-semibold ${danger ? 'text-[var(--color-danger-text)]' : 'text-[var(--color-text-primary)]'}`}>{title}</p>
      {children && <p className="mt-1 leading-relaxed text-[var(--color-text-primary)]">{children}</p>}
    </div>
  );
}

export function Mark({ children, danger = false }: Readonly<{ children: ReactNode; danger?: boolean }>) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium leading-4 ${danger
      ? 'border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] text-[var(--color-danger-text)]'
      : 'border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]'}`}
    >
      {children}
    </span>
  );
}

export function Actions({ children }: Readonly<{ children: ReactNode }>) {
  // Mobil volle Breite, die Hauptaktion oben; ab Tablet rechtsbündig in Lesereihenfolge.
  return <div className="flex flex-col-reverse gap-2 md:flex-row md:flex-wrap md:justify-end">{children}</div>;
}

export function PreviewTable({ preview }: Readonly<{ preview: RestorePreview }>) {
  const parts = (Object.keys(PART_LABELS) as (keyof typeof PART_LABELS)[])
    .filter((part) => preview.kind === 'workspace' || part !== 'verbuende');
  const counts = preview.counts as Readonly<Record<keyof typeof PART_LABELS, { readonly file: number; readonly target: number }>>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-[var(--color-border-subtle)] text-xs font-semibold text-[var(--color-text-secondary)]">
          <th scope="col" className="py-2 text-left">Bestandteil</th>
          <th scope="col" className="py-2 pl-3 text-right">Aus der Datei</th>
          <th scope="col" className="py-2 pl-3 text-right">{replacesTarget(preview) ? 'Heute · wird ersetzt' : 'Heute'}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--color-border-subtle)]">
        {preview.kind === 'workspace' && (['methodikScopes', 'methodikDecisions'] as const).map(part => {
          const { file, target } = preview.counts[part];
          if (!file && !target) return null;
          return (
            <tr key={part}>
              <th scope="row" className="wrap-anywhere py-2 text-left font-normal">{part === 'methodikScopes' ? 'Anwendungsbereiche' : 'Entscheidungen der Leitung'}</th>
              <td className="py-2 pl-3 text-right tabular-nums">{file}</td>
              <td className="py-2 pl-3 text-right font-semibold tabular-nums">{target}</td>
            </tr>
          );
        })}
        {parts.map((part) => (
          <tr key={part}>
            <th scope="row" className="py-2 text-left font-normal">{PART_LABELS[part]}</th>
            <td className="py-2 pl-3 text-right tabular-nums">{counts[part].file}</td>
            <td className="py-2 pl-3 text-right font-semibold tabular-nums">{counts[part].target}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Zeile einer Klärungsliste: Beschriftung, Aktionen und die Meldung einer gescheiterten Speicherung. */
export function ClarifyItem({ label, failed, children }: Readonly<{ label: ReactNode; failed: boolean; children: ReactNode }>) {
  const labelId = useId();
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={labelId} className="min-w-0 break-words text-sm text-[var(--color-text-primary)]">{label}</p>
        {/* Die Gruppe nennt Screenreadern beim Betreten, zu welcher Eingabe die Aktionen gehören. */}
        <fieldset aria-labelledby={labelId} className="flex gap-1">{children}</fieldset>
      </div>
      {failed && <Message tone="alert" title="Nicht gespeichert">Die Eingabe bleibt offen.</Message>}
    </li>
  );
}

function categoryLabel(category: Extract<RestoreInput, { kind: 'evidence' }>['category'], position?: number): string {
  if (category === 'scope') return 'Abgrenzung';
  if (!category) return 'Eintrag';
  return position ? `${FOUNDATION_LABELS[category]}, Eintrag ${position}` : FOUNDATION_LABELS[category];
}

/** Name einer begonnenen Belegauswahl; ein Entwurf von „Beleg neu zuordnen“ heißt „Neuzuordnung“. */
function evidenceInputName(entry: Extract<RestoreInput, { kind: 'evidence' }>): string {
  const kind = entry.replacing ? 'Neuzuordnung' : 'Belegauswahl';
  return `${kind} · ${categoryLabel(entry.category, entry.position)} · ${entry.scope.name}`;
}

/** Zugänglicher Name einer offenen Entwurfseingabe für ihre Aktionen; Namen und Importe tragen keinen. */
function draftInputName(entry: RestoreInput): string | undefined {
  if (entry.kind === 'foundation') return `Grundlagenentwurf ${entry.position} · ${FOUNDATION_LABELS[entry.draft.input.category]} · ${entry.scope.name}`;
  if (entry.kind === 'evidence') return evidenceInputName(entry);
  if (entry.kind === 'decision') return `${entry.key.startsWith('approved') ? 'Freigabe' : 'Rücknahme'} · ${entry.scope.name}`;
  if (entry.kind !== 'risk') return undefined;
  const kind = entry.key === 'review' ? 'Prüfbeleg' : 'Änderungsanlass';
  return `${kind} · ${entry.scope.name}`;
}

function draftLabel(name: string | undefined, summary: string | undefined): ReactNode {
  return <>
    <span className="font-semibold wrap-anywhere">{name}</span>
    {summary && <span className="wrap-anywhere"> · {summary}</span>}
  </>;
}

function inputLabel(entry: RestoreInput, verbundName: string, name: string | undefined): ReactNode {
  if (entry.kind === 'rename') return <><span className="font-semibold">Umbenennung</span> · „{entry.name}“ → „{entry.draft}“</>;
  if (entry.kind === 'import') return <><span className="font-semibold">Importzuordnung</span> · {ROOT_TYPE_LABELS[entry.rootType]} in „{verbundName}“ · {plural(entry.count, 'Verweis', 'Verweise')}</>;
  if (entry.kind === 'orphan') return <><span className="font-semibold">Importzuordnung</span> · Dokument nicht mehr vorhanden · {plural(entry.count, 'Verweis', 'Verweise')}</>;
  if (entry.kind === 'evidence') return draftLabel(name, [entry.draft.title, entry.draft.locator].map(text => text.trim()).find(text => text !== ''));
  if (entry.kind === 'risk' || entry.kind === 'decision') return <><span className="font-semibold wrap-anywhere">{name}</span> · nicht gespeichert</>;
  if (entry.kind === 'boundary') return <><span className="font-semibold">Abgrenzung</span> · „{entry.scope.name}“ · nicht gespeichert</>;
  if (entry.kind === 'foundation') {
    const { input } = entry.draft;
    const details: Readonly<Record<string, unknown>> = input.details;
    const topic = [details.influence, details.obligation, details.party].find((value): value is string => typeof value === 'string' && value !== '');
    return draftLabel(name, input.content ?? topic ?? input.source?.label);
  }
  if (entry.newVerbund) return <><span className="font-semibold">Neuer Informationsverbund</span> · „{entry.draft}“ in „{entry.scope.name}“</>;
  if (entry.scope) return <><span className="font-semibold">Umbenennung Anwendungsbereich</span> · „{entry.scope.name}“ → „{entry.draft}“</>;
  return <><span className="font-semibold">Neuer Anwendungsbereich</span> · „{entry.draft}“</>;
}

export function ClarifyRow({ entry, verbundName, failed, writable, onSave, onDiscard, onOpen }: Readonly<{
  entry: RestoreInput;
  verbundName: string;
  failed: boolean;
  writable: boolean;
  onSave: (entry: NamedInput) => Promise<void>;
  onDiscard: () => void;
  onOpen: (entry: Extract<RestoreInput, { kind: 'import' }>) => void;
}>) {
  const [saving, setSaving] = useState(false);
  const named = entry.kind === 'rename' || entry.kind === 'scope' || entry.kind === 'boundary' || entry.kind === 'foundation' ? entry : null;
  const actionName = draftInputName(entry);
  const foundationName = entry.kind === 'foundation' ? actionName : undefined;
  const label = inputLabel(entry, verbundName, actionName);
  return (
    <ClarifyItem label={label} failed={failed}>
      {named && (
        <Button variant="secondary" size="sm" className={BUTTON} aria-label={foundationName && `Speichern: ${foundationName}`} disabled={!writable || saving || ((named.kind === 'rename' || named.kind === 'scope') && !isVerbundName(named.draft))} onClick={() => { setSaving(true); void onSave(named).finally(() => setSaving(false)); }}>
          {named.kind === 'scope' && (!named.scope || named.newVerbund) ? 'Anlegen' : 'Speichern'}
        </Button>
      )}
      {entry.kind === 'import' && (
        <Button variant="secondary" size="sm" className={BUTTON} onClick={() => onOpen(entry)}>Zum Dokument</Button>
      )}
      <Button variant="ghost" size="sm" className={BUTTON} aria-label={actionName && `Verwerfen: ${actionName}`} disabled={saving} onClick={onDiscard}>Verwerfen</Button>
    </ClarifyItem>
  );
}

/** Stand von „Vorher sichern“; erst eine übergebene Datei zählt als gestarteter Download. */
export type BackupState = 'idle' | 'running' | 'started' | 'failed';

/** Wert der Vorschauzeile „Anwendungsbereich“ nach Restoreregel R2; `conflict` zeigt die Vorschau ohne diese Zeile. */
function scopeFact(scope: Exclude<VerbundRestoreScope, { kind: 'conflict' }>): ReactNode {
  if (scope.kind === 'none') return 'keiner';
  if (scope.kind === 'created') return `${scope.file.name} · wird angelegt`;
  return (
    <>
      {scope.current.name} · bleibt unverändert{scope.assigns && ' · Verbund wird zugeordnet'}
      <span className="block text-xs text-[var(--color-text-secondary)]">In der Datei: „{scope.file.name}“ · Stand {formatDate(scope.file.savedAt)} · wird nicht übernommen</span>
      <span className="block text-xs text-[var(--color-text-secondary)]">Gespeicherte Leitungsentscheidungen bleiben erhalten. Ändern sich Belegziele oder die Verbundzuordnung, kann eine Freigabe für den gesamten Anwendungsbereich überholt sein.</span>
    </>
  );
}

/** Die ID bestimmt das Ziel: Ein umbenannter Verbund steht mit heutigem Namen, der Name in der Datei darunter. */
function verbundFact({ name, existingVerbund }: Extract<RestorePreview, { kind: 'verbund' }>): ReactNode {
  if (!existingVerbund || existingVerbund.name === name) return `Verbund „${name}“`;
  return (
    <>
      Verbund „{existingVerbund.name}“
      <span className="block text-xs text-[var(--color-text-secondary)]">In der Datei: „{name}“</span>
    </>
  );
}

function targetText(preview: RestorePreview): string {
  if (preview.kind === 'verbund') {
    return preview.existingVerbund ? `Vorhanden · geändert ${formatDate(preview.existingVerbund.savedAt)}` : 'Fehlt · wird neu angelegt';
  }
  if (!replacesTarget(preview)) return 'Leer · kein Informationsverbund';
  const scopes = preview.counts.methodikScopes.target;
  const verbuende = plural(preview.counts.verbuende.target, 'Informationsverbund', 'Informationsverbünde');
  const stand = `Stand ${formatDate(preview.target.savedAt)}`;
  return scopes > 0 ? [plural(scopes, 'Anwendungsbereich', 'Anwendungsbereiche'), verbuende, stand].join(' · ') : `${verbuende} · ${stand}`;
}

export function PreviewBody({ preview, verbundCount, phase, quota, writable, backup, cancel, otherFile, onBackup, onConfirm }: Readonly<{
  preview: RestorePreview;
  verbundCount: number;
  phase: 'preview' | 'running' | 'write-failed';
  quota: boolean;
  writable: boolean;
  backup: BackupState;
  cancel: ReactNode;
  otherFile: ReactNode;
  onBackup: (trigger: HTMLButtonElement) => void;
  onConfirm: () => void;
}>) {
  const running = phase === 'running';
  const replaces = replacesTarget(preview);
  if (preview.kind === 'verbund' && preview.scope.kind === 'conflict') {
    // Ein Verbund-Restore ändert keine Zuordnung; ohne Bestätigung bleiben nur Abbruch und Dateiwechsel.
    return (
      <>
        <Facts rows={[
          ['Umfang', verbundFact(preview)],
          ['Ziel', targetText(preview)],
          ['Zuordnung heute', preview.scope.current?.name ?? 'keiner'],
          ['Zuordnung in der Datei', preview.scope.file?.name ?? 'keiner'],
        ]}
        />
        <Message tone="alert" title="Zuordnung weicht ab">Nichts wird überschrieben. Eine Wiederherstellung ändert keine Zuordnung.</Message>
        <Actions>{cancel}{otherFile}</Actions>
      </>
    );
  }
  const scopeRow = preview.kind === 'verbund' && preview.scope.kind !== 'conflict' ? scopeFact(preview.scope) : null;
  const facts: (readonly [string, ReactNode])[] = preview.kind === 'workspace'
    ? [
      ['Umfang', 'Gesamter lokaler Bestand'],
      ['Ziel', targetText(preview)],
    ]
    : [
      ['Umfang', verbundFact(preview)],
      ['Ziel', targetText(preview)],
      ['Anwendungsbereich', scopeRow],
      ['Andere Verbünde', `${verbundCount - (preview.existingVerbund ? 1 : 0)} · bleiben unverändert`],
    ];
  const target = preview.kind === 'workspace' ? 'gesamter Bestand' : preview.existingVerbund?.name ?? preview.name;
  const subject = preview.kind === 'workspace' ? 'Gesamten Bestand' : `„${target}“`;
  const confirmLabel = `${subject} ${replaces ? 'ersetzen' : 'wiederherstellen'}`;
  return (
    <>
      {replaces && <p className="wrap-anywhere text-balance rounded-md bg-[var(--color-danger-surface)] px-3 py-2 text-sm font-semibold tabular-nums text-[var(--color-danger-text)]">{replacementText(preview)}</p>}
      <Facts rows={facts} />
      <PreviewTable preview={preview} />
      {!replaces && <p className="wrap-anywhere text-sm font-semibold text-[var(--color-text-primary)]">{replacementText(preview)}</p>}
      {running && <Message tone="status" title="Wiederherstellung läuft…">Alle Aktionen sind bis zum Abschluss gesperrt.</Message>}
      {phase === 'write-failed' && (
        <Message tone="alert" title={quota ? 'Speicher voll' : 'Speicher nicht verfügbar'}>Die Wiederherstellung wurde nicht gespeichert. {SAVED_INPUTS_NOTICE}</Message>
      )}
      {/* S6819: <output> trägt die implizite Rolle "status". */}
      {backup === 'started' && <output className="block text-right text-xs text-[var(--color-text-secondary)]">Download gestartet</output>}
      {backup === 'failed' && <Message tone="alert" title="Sicherung nicht erstellt">Es wurde keine Datei heruntergeladen. {SAVED_INPUTS_NOTICE}</Message>}
      <Actions>
        {cancel}
        {replaces && (
          <Button variant="secondary" className={BUTTON} disabled={running || backup === 'running'} aria-label={`Vorher sichern: ${target}`} onClick={(event) => onBackup(event.currentTarget)}>Vorher sichern</Button>
        )}
        {/* Auch die Wiederholung nennt den Umfang im zugänglichen Namen. */}
        <Button
          variant={replaces ? 'danger' : 'primary'}
          className={`${BUTTON} max-w-full wrap-anywhere`}
          disabled={running || !writable || backup === 'running'}
          aria-label={phase === 'write-failed' ? `Erneut versuchen: ${confirmLabel}` : undefined}
          onClick={onConfirm}
        >
          {phase === 'write-failed' ? 'Erneut versuchen' : confirmLabel}
        </Button>
      </Actions>
    </>
  );
}
