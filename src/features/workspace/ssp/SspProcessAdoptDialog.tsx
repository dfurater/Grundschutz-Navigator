import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { readArray, isJsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import { PROCESS_GOAL_KEYS, SSP_COMPONENT_PATH } from '@/domain/sspProcessEditing';
import type { TargetCategoryContext } from '@/domain/sspTargetObjects';
import { adoptProcesses, describeProcesses, type ProcessAdoptResult, type ProcessDescription, type ScopeSsp } from '@/domain/sspProcessIdentity';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { ProcessSelect, StatusChip } from '@/features/workspace/ssp/SspProcessFields';
import type { ScopeCheck } from '@/features/workspace/ssp/useScopeSsps';

type Failure = Extract<ProcessAdoptResult, { ok: false }>;

const BOX = 'rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-subtle)] p-3';
const TERM = 'text-[var(--color-text-secondary)]';
const FACTS = 'grid gap-x-4 gap-y-1 sm:grid-cols-[12rem_minmax(0,1fr)]';
const CHOICE = 'flex min-h-touch cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-60 has-checked:bg-[var(--color-accent-soft)]';
const CHOICE_INPUT = `shrink-0 accent-[var(--color-accent-default)] ${FOCUS_RING}`;
const SCOPE_FAILURES = {
  unreadable: { title: 'Zuordnung nicht lesbar', text: 'Die Verbundzuordnung ließ sich nicht aus dem Speicher lesen.' },
  moved: { title: 'Zuordnung geändert', text: 'Ziel- oder Quellverbund gehört nicht mehr diesem Anwendungsbereich an.' },
  stale: { title: 'Quellstand nicht lesbar', text: 'Die Quell-SSPs ließen sich nicht erneut lesen; der angezeigte Stand ist nicht aktuell geprüft.' },
} as const;

/** Ergebnis der Zuordnungsprüfung; ein währenddessen gescheitertes Lesen lässt den Quellstand ungeprüft. */
function scopeFailure(member: ScopeCheck, stale: boolean) {
  if (member !== 'same') return SCOPE_FAILURES[member];
  return stale ? SCOPE_FAILURES.stale : undefined;
}
const GOAL_LETTERS = { confidentiality: 'C', integrity: 'I', availability: 'A' } as const;
const VALUE_LABELS = { normal: 'normal', hoch: 'hoch', unknown: 'offen', conflict: 'Konflikt' } as const;

export function shortUuid(uuid: string): string {
  return `${uuid.slice(0, 4)}…${uuid.slice(-4)}`;
}

export function objectivesLabel(description: ProcessDescription): string {
  return PROCESS_GOAL_KEYS.map(goal => `${GOAL_LETTERS[goal]} ${VALUE_LABELS[description.objectives[goal]]}`).join(' · ');
}

export function processName(description: Pick<ProcessDescription, 'processId' | 'title'>): string {
  return [description.processId, description.title].filter(Boolean).join(' ') || 'Geschäftsprozess ohne Namen';
}

/** Je Ursache eine Meldung; jede nennt, dass nichts geändert wurde. */
export function adoptFailureText({ code, subject }: Failure, label: string): { readonly title: string; readonly text: string } {
  const name = subject ? `„${subject}“` : 'aus der Quelle';
  const affected = subject ? `; betroffen: ${name}` : '';
  switch (code) {
    case 'SSP_PROCESS_ADOPT_AMBIGUOUS':
      return { title: 'UUID in der Quelle mehrdeutig', text: `Im Quell-SSP tragen mehrere Components die UUID von ${label}.` };
    case 'SSP_PROCESS_ADOPT_EXISTS':
      return { title: 'Prozess im Ziel vorhanden', text: `Im Ziel besteht bereits ein Prozess mit der UUID von ${label}.` };
    case 'SSP_PROCESS_ADOPT_PROCESS_ID_TAKEN':
      return { title: 'Prozess-ID im Ziel vergeben', text: `Im Ziel führt bereits ein anderer Geschäftsprozess die Prozess-ID ${name}.` };
    case 'SSP_PROCESS_ADOPT_RESULT_INVALID':
      return { title: 'Projektregeln verletzt', text: `Nach der Übernahme von ${label} wären die Projektregeln des Ziels verletzt (${subject ?? 'unbekannter Befund'}).` };
    case 'SSP_PROCESS_ADOPT_OWNER_UNRESOLVED':
      return { title: 'Verantwortung nicht berechenbar', text: `Die Parteien der Rolle process-owner von ${label} lassen sich im Quell-SSP nicht vollständig auflösen (fehlende, doppelte oder zyklisch verknüpfte Partei oder fehlender beziehungsweise mehrdeutiger Standort)${affected}.` };
    case 'SSP_PROCESS_ADOPT_ROLE_DIFFERS':
      return { title: 'Rolle oder Partei weicht ab', text: `Im Ziel besteht die Rolle ${name} mit anderem Inhalt als in der Quelle.` };
    case 'SSP_PROCESS_ADOPT_PARTY_DIFFERS':
      return { title: 'Rolle oder Partei weicht ab', text: `Im Ziel besteht die Partei ${name} mit anderem Inhalt als in der Quelle.` };
    case 'SSP_PROCESS_ADOPT_LOCATION_DIFFERS':
      return { title: 'Standort weicht ab', text: `Im Ziel besteht der Standort ${name} mit anderem Inhalt als in der Quelle.` };
    case 'SSP_PROCESS_ADOPT_RESOURCE_UNRESOLVED':
      return { title: 'Ressource fehlt im Ziel', text: `${name} verweist auf eine Ressource, die im Ziel fehlt oder anders lautet.` };
    case 'SSP_PROCESS_ADOPT_CATEGORY_DIFFERS':
      return { title: 'Kategoriedefinition weicht ab', text: `Die Kategorie ${name} ist im Ziel anders definiert oder zugeordnet als in der Quelle.` };
    case 'SSP_PROCESS_ADOPT_CATEGORY_LABEL_TAKEN':
      return { title: 'Kategoriebezeichnung vergeben', text: `Im Ziel trägt eine andere Kategorie bereits die Bezeichnung ${name}.` };
    default:
      return { title: 'Prozess nicht gefunden', text: `${label} ist im gespeicherten Quell-SSP nicht mehr vorhanden.` };
  }
}

function sspOptions(others: readonly ScopeSsp[]) {
  const counts = new Map<string, number>();
  for (const ssp of others) counts.set(ssp.verbundId, (counts.get(ssp.verbundId) ?? 0) + 1);
  return others.map(ssp => {
    const title = readSspValue(ssp.source, ['metadata', 'title']);
    const suffix = (counts.get(ssp.verbundId) ?? 0) > 1 && typeof title === 'string' ? ` · ${title}` : '';
    return { value: ssp.localId, label: `${ssp.verbundName}${suffix}` };
  });
}

/** Kleingeschriebene UUIDs aller Components, auch Anwendungen; eine UUID darf je SSP nur einmal vorkommen. */
function componentUuids(source: unknown): string[] {
  return readArray(readSspValue(source, SSP_COMPONENT_PATH)).flatMap(item =>
    isJsonObject(item) && typeof item.uuid === 'string' ? [item.uuid.toLowerCase()] : []);
}

export function SspProcessAdoptDialog({ targetName, scopeName, others, working, categories, sameScope, stale, onRetry, onAdopt, onClose }: Readonly<{
  targetName: string;
  scopeName: string;
  others: readonly ScopeSsp[];
  working: unknown;
  /** Kategoriekontext des Editors, damit die Vorprüfung dieselben Projektregeln anwendet wie das Anwenden. */
  categories?: TargetCategoryContext;
  /** Wendet die Übernahme auf den Arbeitsstand an; `false`, wenn der Editor sie abgewiesen hat. */
  onAdopt: (source: unknown, uuids: readonly string[]) => boolean;
  /** Prüft die Zuordnung von Ziel- und Quellverbund frisch vor dem Anwenden. */
  sameScope: (sourceVerbundId: string) => Promise<ScopeCheck>;
  /** Das letzte Lesen der Quell-SSPs ist gescheitert; die angezeigten Quellen sind nicht aktuell geprüft. */
  stale: boolean;
  /** Liest die Quell-SSPs erneut, ohne den Dialog zu schließen. */
  onRetry: () => void;
  onClose: () => void;
}>) {
  const options = sspOptions(others);
  const [sourceId, setSourceId] = useState(options.length === 1 ? options[0].value : '');
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<{ readonly title: string; readonly text: string }>();
  const source = others.find(ssp => ssp.localId === sourceId);
  const processes = source ? describeProcesses(source) : [];
  const present = new Set(componentUuids(working));
  const sourceUuids = componentUuids(source?.source);
  const ambiguous = new Set(sourceUuids.filter((uuid, index) => sourceUuids.indexOf(uuid) !== index));
  // Jede Änderung der Auswahl und das Schließen machen eine laufende Zuordnungsprüfung ungültig.
  const attempt = useRef(0);
  useEffect(() => {
    const current = attempt;
    return () => { current.current += 1; };
  }, []);
  // Die Bestätigung liest nach der Zuordnungsprüfung den dann aktuellen Quellstand, nicht den beim Klick.
  const latest = useRef({ others, stale });
  useEffect(() => { latest.current = { others, stale }; }, [others, stale]);
  const choose = (id: string) => { attempt.current += 1; setSourceId(id); setSelected([]); setFailure(undefined); };
  const toggle = (uuid: string, checked: boolean) => {
    attempt.current += 1;
    setFailure(undefined);
    setSelected(current => checked ? [...current, uuid] : current.filter(value => value !== uuid));
  };
  // Eine in einem anderen Tab entfernte Quellzeile bleibt nicht unsichtbar ausgewählt.
  const chosen = selected.filter(uuid => processes.some(process => process.uuid === uuid));
  const [checking, setChecking] = useState(false);
  const confirm = async () => {
    if (!source || chosen.length === 0 || checking || stale) return;
    const mine = ++attempt.current;
    setChecking(true);
    const member = await sameScope(source.verbundId);
    setChecking(false);
    if (mine !== attempt.current) return;
    const stop = scopeFailure(member, latest.current.stale);
    if (stop) {
      setFailure(stop);
      return;
    }
    const fresh = latest.current.others.find(ssp => ssp.localId === source.localId);
    const picked = fresh ? chosen.filter(uuid => describeProcesses(fresh).some(process => process.uuid === uuid)) : [];
    if (!fresh || picked.length !== chosen.length) {
      setFailure({ title: 'Quelle geändert', text: 'Das Quell-SSP oder ein ausgewählter Prozess ist inzwischen nicht mehr vorhanden.' });
      return;
    }
    let result: ProcessAdoptResult;
    try {
      result = adoptProcesses(fresh.source, picked, working, categories);
    } catch {
      setFailure({ title: 'Arbeitsstand nicht auswertbar', text: 'Der Arbeitsstand dieses SSP ließ sich für die Übernahme nicht lesen.' });
      return;
    }
    if (!result.ok) {
      const description = processes.find(item => item.uuid === result.processUuid.toLowerCase());
      setFailure(adoptFailureText(result, description ? processName(description) : result.processUuid));
      return;
    }
    if (onAdopt(fresh.source, picked)) onClose();
    else setFailure({ title: 'Arbeitsstand geändert', text: 'Der Arbeitsstand hat die Übernahme abgewiesen.' });
  };
  return <ConfirmDialog open form title={`Prozess aus anderem Verbund übernehmen · Ziel: ${targetName}`} confirmLabel="Prozess übernehmen" confirmVariant="primary"
    confirmDisabled={!source || chosen.length === 0 || checking || stale} onCancel={onClose} onConfirm={() => { void confirm(); }}>
    <div className="min-w-0 space-y-3 text-[var(--color-text-primary)]">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1 max-sm:hidden">
          <p className="text-sm font-medium">Anwendungsbereich</p>
          <p className="min-h-touch break-words rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-subtle)] px-3 py-2 text-sm desktop:min-h-0">{scopeName}</p>
        </div>
        <ProcessSelect label="Quellverbund" value={sourceId} options={options} onChange={choose} emptyLabel="Verbund wählen" />
      </div>
      {options.length === 0 && <p className={BOX}>Kein anderer Verbund dieses Anwendungsbereichs hat ein gespeichertes SSP.</p>}
      {source && <fieldset className="rounded-md border border-[var(--color-border-default)]">
        <legend className="sr-only">Prozesse im Quellverbund</legend>
        <p aria-hidden="true" className="border-b border-[var(--color-border-subtle)] px-3 py-2 text-sm font-semibold">Prozesse im Quellverbund <span className="ml-1 font-normal tabular-nums text-[var(--color-text-secondary)]">{processes.length}</span></p>
        {processes.length === 0 && <p className="px-3 py-2 text-sm text-[var(--color-text-secondary)]">Das gespeicherte SSP enthält keinen Geschäftsprozess.</p>}
        {processes.map((process, index) => {
          const exists = present.has(process.uuid);
          const blocked = exists || ambiguous.has(process.uuid);
          return <label key={`${process.uuid}:${index}`} className={`${CHOICE} border-b border-[var(--color-border-subtle)] last:border-0`}>
            <input type="checkbox" className={CHOICE_INPUT} disabled={blocked} checked={selected.includes(process.uuid)}
              onChange={event => toggle(process.uuid, event.currentTarget.checked)} />
            {process.processId && <span className="break-all font-mono text-xs">{process.processId}</span>}
            <span className="min-w-40 flex-1 break-words font-medium">{process.title || 'Geschäftsprozess ohne Namen'}</span>
            <span className="font-mono text-xs text-[var(--color-text-secondary)] max-sm:hidden" title={process.uuid}>{shortUuid(process.uuid)}</span>
            <span className="flex flex-wrap gap-1.5">
              {blocked
                ? <StatusChip text={exists ? 'bereits im Ziel · nicht wählbar' : 'UUID mehrfach vergeben · nicht wählbar'} tone="open" />
                : <>
                  <StatusChip text={process.priority ? `Priorität ${process.priority}` : 'ohne Priorität'} tone="neutral" />
                  <StatusChip text={objectivesLabel(process)} tone="neutral" />
                </>}
            </span>
          </label>;
        })}
      </fieldset>}
      <dl className={`${FACTS} text-sm`}>
        <dt className={TERM}>Wird übernommen</dt>
        <dd>Kennung (UUID), Prozess-ID, Name, Beschreibung, Zweck, Status, drei Schutzziele mit Begründung, Kategorien mit Definition, Priorität, Prozessverantwortung mit zugehörigen Parteien</dd>
        <dt className={TERM}>Wird nicht übernommen</dt>
        <dd>Anwendungen, begründeter Nullfall, Leitungsfreigaben</dd>
        <dt className={TERM}>Danach im Ziel</dt>
        <dd>Kontext offen, bis Anwendungen zugeordnet sind; Freigabe fehlt</dd>
      </dl>
      <div className={BOX}>
        <p className="font-medium">Hinweis</p>
        <p className="text-sm">Die Übernahme erzeugt keine Freigabe und löst keine Verschmelzung aus. Identitätskonflikte bereinigen Menschen.</p>
      </div>
      {stale && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] p-3 text-sm text-[var(--color-danger-text)]">
        <p className="min-w-0 flex-1">Die Quell-SSPs ließen sich nicht erneut lesen. Die Übernahme ist gesperrt, bis das Lesen gelingt; die Auswahl bleibt erhalten.</p>
        <Button variant="secondary" size="sm" className="min-h-touch desktop:min-h-0" onClick={onRetry}>Erneut lesen</Button>
      </div>}
      {failure && <div role="alert" className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-surface)] p-3 text-sm text-[var(--color-danger-text)]">
        <p className="flex flex-wrap items-center gap-2 font-semibold">Abgebrochen: {failure.title}
          <StatusChip text="Quelle unverändert" tone="neutral" /><StatusChip text="Ziel unverändert" tone="neutral" />
        </p>
        <p>{failure.text} Es wurde nichts geändert.</p>
      </div>}
    </div>
  </ConfirmDialog>;
}
