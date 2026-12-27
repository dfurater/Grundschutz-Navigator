import { useSyncExternalStore, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { foundationIndex, type FoundationState } from '@/domain/scopeFoundations';
import { evidenceLabel, evidenceStateKey, itemEvidenceFindings, type EvidenceFinding, type EvidenceLabel, type ScopeEvidence } from '@/domain/scopeEvidence';
import { uuidKey, type ScopeItem } from '@/domain/scopeItems';
import type { DocumentStamp, WorkspaceScope } from '@/domain/workspaceModel';
import { PackageChip, RootAndVersion, standText } from '@/features/workspace/RequirementPackageState';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { useWorkspace } from '@/hooks/useWorkspace';

const MARK = 'inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs leading-4';
const META = 'text-[var(--color-text-secondary)]';

/** Statusvokabular nach Zielbild Ansicht 3: „Fehlt“ hervorgehoben, „Offen“ umrandet, „Erfasst“ zurückgenommen. */
export function ScopeStatusChip({ kind }: Readonly<{ kind: 'missing' | 'open' | 'complete' }>) {
  if (kind === 'complete') return <span className={`${MARK} border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]`}>Erfasst</span>;
  const tone = kind === 'missing' ? 'font-semibold' : 'font-medium';
  return <span className={`${MARK} border-[var(--color-border-strong)] bg-[var(--color-surface-base)] text-[var(--color-text-primary)] ${tone}`}>{kind === 'missing' ? 'Fehlt' : 'Offen'}</span>;
}


/** Ansicht „Beleg zuordnen“ als lokaler Zustand eines Editors; das Schließen gibt den Fokus an den Auslöser zurück. */
export function useEvidencePick(targetActive: boolean) {
  const [targetLost, setTargetLost] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  const returnTo = useRef<HTMLButtonElement>(undefined);
  useLayoutEffect(() => {
    if (trigger || !returnTo.current) return;
    returnTo.current.focus();
    returnTo.current = undefined;
  }, [trigger]);
  if (trigger && !targetActive) {
    setTrigger(undefined);
    setTargetLost(true);
  }
  if (targetLost && targetActive) setTargetLost(false);
  return { targetLost, picking: trigger !== undefined, open: setTrigger, close: () => { returnTo.current = trigger; setTrigger(undefined); } };
}

/** Befunde der zugeordneten Belege eines Eintrags; lokale Ziele nach dem zuletzt gelesenen Stand. */
export function useEvidenceFindings(scope: WorkspaceScope, item: Pick<ScopeItem, 'evidenceIds'> | undefined): readonly EvidenceFinding[] {
  const { evidenceStates } = useWorkspace();
  return item ? itemEvidenceFindings(item.evidenceIds, scope.evidence, evidence => evidenceStates?.get(evidenceStateKey(scope.scopeId, evidence))) : [];
}

const subscribers = new Set<() => void>();
let midnight: ReturnType<typeof globalThis.setTimeout>;

function scheduleMidnight() {
  const next = new Date();
  next.setHours(24, 0, 0, 0);
  midnight = globalThis.setTimeout(refreshDay, next.getTime() - Date.now());
}

function refreshDay() {
  globalThis.clearTimeout(midnight);
  scheduleMidnight();
  subscribers.forEach(notify => notify());
}

function subscribeDay(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) {
    scheduleMidnight();
    document.addEventListener('visibilitychange', refreshDay);
  }
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) {
      globalThis.clearTimeout(midnight);
      document.removeEventListener('visibilitychange', refreshDay);
    }
  };
}

export function useReviewDay() {
  return useSyncExternalStore(subscribeDay, reviewDay);
}

export function reviewDay() {
  return new Date().toLocaleDateString('sv-SE');
}

/** Statuswort je Grundlagenkategorie: „Fehlt“ ohne Eintrag, sonst die Rangfolge über die Belege aller Einträge der Kategorie. */
export function useFoundationLabels(scope: WorkspaceScope, states: readonly FoundationState[]): readonly ('missing' | 'conflict' | EvidenceLabel)[] {
  const { evidenceStates } = useWorkspace();
  const day = useReviewDay();
  return states.map(state => {
    if (state.status === 'missing') return 'missing';
    const findings = itemEvidenceFindings(state.entries.flatMap(entry => entry.item.evidenceIds), scope.evidence, evidence => evidenceStates?.get(evidenceStateKey(scope.scopeId, evidence)));
    return foundationIndex(scope.items).label(state.entries.map(row => row.item), evidenceLabel(findings, state.status === 'open' ? 1 : 0), day);
  });
}

/** Statuswort eines Eintrags mit Belegstand; „Extern referenziert“ gestrichelt, „Überholt“ im Warnton (Zielbild Ansicht 12). */
export function EvidenceStateChip({ label }: Readonly<{ label: EvidenceLabel | 'conflict' }>) {
  switch (label) {
    case 'conflict': return <PackageChip>Widerspruch</PackageChip>;
    case 'unresolved': return <PackageChip>Nicht auflösbar</PackageChip>;
    case 'stale': return <PackageChip stale>Überholt</PackageChip>;
    case 'external': return <span className={`${MARK} border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-base)] font-medium text-[var(--color-text-secondary)]`}>Extern referenziert</span>;
    case 'open': return <ScopeStatusChip kind="open" />;
    case 'complete': return <ScopeStatusChip kind="complete" />;
  }
}

/** Chip eines vorhandenen Eintrags aus Belegbefunden und fehlenden Feldern. */
export function ItemStateChip({ findings, missing, scope, item }: Readonly<{ scope?: WorkspaceScope; item?: ScopeItem; findings: readonly EvidenceFinding[]; missing: number }>) {
  const day = useReviewDay();
  const label = evidenceLabel(findings, missing);
  return <EvidenceStateChip label={scope && item ? foundationIndex(scope.items).label([item], label, day) : label} />;
}

/** Titel und erklärter Quellenstand eines Belegs. */
export function evidenceText(evidence: ScopeEvidence): string {
  return scopeBoundarySourceText({ label: evidence.title, ...(evidence.sourceVersion ? { version: evidence.sourceVersion } : {}), ...(evidence.issuedAt ? { issuedAt: evidence.issuedAt } : {}) });
}

/** Wurzeltyp, Version und Änderungsstand eines lokalen Dokuments. */
export function Stand({ stamp }: Readonly<{ stamp: DocumentStamp }>) {
  return <><RootAndVersion stamp={stamp} /> · {standText(stamp.lastModified)}</>;
}

function Line({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return <span className="block"><span className={META}>{term}</span> <span className="wrap-anywhere">{children}</span></span>;
}

/** Ein Befund als Text; ein Fundort bleibt passiver Text ohne Link. */
export function EvidenceFindingView({ finding }: Readonly<{ finding: EvidenceFinding }>) {
  if (finding.kind === 'orphan') {
    return <div className="space-y-1"><PackageChip>Nicht auflösbar</PackageChip><Line term="Verwaiste Referenz"><span className="font-mono text-xs">{finding.evidenceId}</span></Line></div>;
  }
  const { evidence } = finding;
  const target = evidence.target;
  const chip = {
    unresolved: <PackageChip>Nicht auflösbar</PackageChip>,
    stale: <><PackageChip stale>Überholt</PackageChip> <span>Datei geändert</span></>,
    external: <EvidenceStateChip label="external" />,
    local: null,
    pending: null,
  }[finding.kind];
  return (
    <div className="min-w-0 space-y-1">
      {chip && <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{chip}</div>}
      <span className="block font-medium wrap-anywhere">{evidenceText(evidence)}</span>
      {target.kind === 'external' && <Line term="Fundort">{target.locator}</Line>}
      {target.kind === 'local-document' && <>
        <Line term={finding.kind === 'stale' || finding.kind === 'unresolved' ? 'Zugeordneter Beleg' : 'Dokument'}>
          {finding.kind === 'local' && finding.title ? `${finding.title} · ` : ''}<Stand stamp={target.stand} />
          {finding.kind === 'unresolved' ? ' · Belegziel nicht auflösbar' : ''}
        </Line>
        {target.resourceUuid !== undefined && <Line term="Ressource">
          {(finding.kind === 'local' || finding.kind === 'stale') && finding.resource ? finding.resource : <span className="font-mono text-xs">{target.resourceUuid}</span>}
        </Line>}
        {finding.kind === 'stale' && finding.current && <Line term="Aktuelle Quelle"><Stand stamp={finding.current} /></Line>}
      </>}
    </div>
  );
}

/** Belegstand eines Eintrags zum Lesen; ohne Zuordnung „Beleg fehlt“. */
export function EvidenceSummary({ findings }: Readonly<{ findings: readonly EvidenceFinding[] }>) {
  if (findings.length === 0) return <p className={META}>Beleg fehlt</p>;
  return <ul className="space-y-2">{findings.map(finding => <li key={findingId(finding)}><EvidenceFindingView finding={finding} /></li>)}</ul>;
}

function findingId(finding: EvidenceFinding): string {
  return finding.kind === 'orphan' ? finding.evidenceId : finding.evidence.evidenceId;
}

/**
 * Abschnitt „Belege“ im Editor eines gespeicherten Eintrags. Jede Aktion ist ein eigener Speichervorgang unter CAS auf
 * den Anwendungsbereich; `onWritten` meldet den geprüften und den neuen Vergleichswert.
 */
export function EvidenceSection({ scope, item, label, onPick, onWritten, locked = false, onBusy }: Readonly<{
  scope: WorkspaceScope;
  item: ScopeItem;
  label: string;
  onPick: (trigger: HTMLButtonElement) => void;
  onWritten: (expected: string, written: WorkspaceScope) => void;
  /** Sperrt die Aktionen, solange das Formular des Editors schreibt. */
  locked?: boolean;
  /** Meldet dem Editor einen laufenden Belegschreibvorgang. */
  onBusy?: (busy: boolean) => void;
}>) {
  const { writable, assignScopeEvidence, removeScopeEvidence, refreshScopeEvidence } = useWorkspace();
  const findings = useEvidenceFindings(scope, item);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'conflict' | 'failed'>();
  const [removing, setRemoving] = useState<ScopeEvidence>();
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const pickTrigger = useRef<HTMLButtonElement | null>(null);
  // Nach Entfernen, Aufheben oder Stand übernehmen fehlt der auslösende Knopf; der Fokus geht an „Beleg zuordnen…“.
  const focusPick = useRef(false);
  useEffect(() => {
    if (!focusPick.current || removing) return;
    focusPick.current = false;
    pickTrigger.current?.focus();
  });
  const run = async (write: (expected: string) => Promise<{ ok: true; value: WorkspaceScope } | { ok: false; diagnostic: { code: string } }>) => {
    if (busy || locked) return false;
    setBusy(true);
    onBusy?.(true);
    const expected = scope.savedAt;
    const result = await write(expected);
    setBusy(false);
    onBusy?.(false);
    if (result.ok) { setFailure(undefined); onWritten(expected, result.value); }
    else setFailure(result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT' ? 'conflict' : 'failed');
    return result.ok;
  };
  const users = removing ? scope.items.filter(row => row.evidenceIds.some(id => uuidKey(id) === uuidKey(removing.evidenceId))).length : 0;
  return (
    <section aria-labelledby={`belege-${item.itemId}`} className="space-y-3 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4 text-sm">
      <h2 id={`belege-${item.itemId}`} className="text-base font-semibold">Belege</h2>
      {findings.length === 0 && <p className={META}>Beleg fehlt</p>}
      {findings.length > 0 && <ul className="divide-y divide-[var(--color-border-subtle)]">
        {findings.map(finding => {
          const id = findingId(finding);
          const name = finding.kind === 'orphan' ? 'Verwaiste Referenz' : finding.evidence.title;
          return <li key={id} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <EvidenceFindingView finding={finding} />
            {writable && <div className="flex flex-wrap gap-2">
              {finding.kind === 'stale' && <Button variant="secondary" className={ROW_BUTTON} disabled={busy || locked} aria-label={`${name}: Stand übernehmen`}
                onClick={() => void run(expected => refreshScopeEvidence(scope.scopeId, { savedAt: expected, target: finding.expected }, id)).then(ok => { focusPick.current = ok; })}>Stand übernehmen</Button>}
              <Button variant="secondary" className={ROW_BUTTON} disabled={busy || locked} aria-label={`${name}: Zuordnung aufheben`}
                onClick={() => void run(expected => assignScopeEvidence(scope.scopeId, expected, item.itemId, id, false)).then(ok => { focusPick.current = ok; })}>Zuordnung aufheben</Button>
              {finding.kind !== 'orphan' && <Button variant="secondary" className={ROW_BUTTON} disabled={busy || locked} aria-label={`${name}: Beleg entfernen…`}
                onClick={event => { removeTrigger.current = event.currentTarget; setRemoving(finding.evidence); }}>Beleg entfernen…</Button>}
            </div>}
          </li>;
        })}
      </ul>}
      {failure && <p role="alert" className="text-[var(--color-danger-text)]">
        {failure === 'conflict' ? 'Anwendungsbereich oder Dokument inzwischen geändert. Nichts gespeichert.' : 'Lokal speichern fehlgeschlagen.'}
      </p>}
      {writable && <Button ref={pickTrigger} variant="secondary" className={ROW_BUTTON} disabled={busy || locked} aria-label={`${label}: Beleg zuordnen…`}
        onClick={event => onPick(event.currentTarget)}>Beleg zuordnen…</Button>}
      <ConfirmDialog open={removing !== undefined} title={`Beleg „${removing?.title ?? ''}“ entfernen`} confirmLabel="Beleg entfernen" busy={busy}
        returnFocus={removeTrigger}
        onCancel={() => setRemoving(undefined)}
        onConfirm={() => {
          const evidenceId = removing?.evidenceId;
          if (!evidenceId) return;
          void run(expected => removeScopeEvidence(scope.scopeId, expected, evidenceId, 'remove-evidence')).then(ok => { focusPick.current = ok; setRemoving(undefined); });
        }}>
        <p>Der Beleg verschwindet aus dem Belegindex des Anwendungsbereichs. {users === 1 ? 'Ein Eintrag behält' : `${users} Einträge behalten`} die Zuordnung als verwaiste Referenz und {users === 1 ? 'zeigt' : 'zeigen'} „Nicht auflösbar“.</p>
        <p className="mt-3 text-[var(--color-text-primary)]">
          <strong className="font-semibold">Zu entfernender Beleg:</strong>
          <span className="block">„{removing?.title}“</span>
        </p>
      </ConfirmDialog>
    </section>
  );
}

/** Abschnitt „Wird ersetzt“: die Zuordnungen, die die Bestätigung entzieht, und ihre Wirkung. */
export function ReplacedSection({ ids, evidence, findingOf }: Readonly<{
  ids: readonly string[];
  evidence: readonly ScopeEvidence[];
  findingOf: (evidence: ScopeEvidence) => EvidenceFinding;
}>) {
  const name = useId();
  return <section aria-labelledby={name} className="space-y-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4">
    <h2 id={name} className="text-base font-semibold">Wird ersetzt</h2>
    {ids.length === 0 && <p className="text-sm">Keine bisherige Zuordnung mehr vorhanden.</p>}
    {ids.length > 0 && <ul className="space-y-2">
      {ids.map(id => {
        const row = evidence.find(candidate => uuidKey(candidate.evidenceId) === uuidKey(id));
        return <li key={id}>{row ? <EvidenceFindingView finding={findingOf(row)} /> : <span className="font-mono text-xs">Verwaiste Referenz {id}</span>}</li>;
      })}
    </ul>}
    <p className="text-sm text-[var(--color-text-secondary)]">
      Die Bestätigung entzieht diesem Eintrag die genannten Zuordnungen und ordnet den gewählten Beleg zu. Die Belege bleiben im Anwendungsbereich erhalten.
    </p>
  </section>;
}
