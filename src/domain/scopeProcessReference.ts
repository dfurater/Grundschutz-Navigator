/**
 * Prozessbezug einer Leitungsvorgabe zum Schutzbedarf (Scope-Vertrag §5a „Erfasste Prozesse eines Scopes“): Auflösung gegen die
 * gespeicherten SSPs der Verbünde eines Anwendungsbereichs. Entwürfe zählen nicht; CIA-Werte werden weder gelesen noch kopiert.
 */
import { uuidKey, type ScopeItemProcess } from '@/domain/scopeItems';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';

/** Geschäftsprozess-Component einer SSP: `uuid` in gespeicherter Schreibweise, Titel nur für die Anzeige. */
export interface ScopeProcessEntry { readonly uuid: string; readonly title?: string }

/** Gespeicherte SSP eines Verbunds im Anwendungsbereich mit den Vergleichswerten für einen neuen Prozessbezug. */
export interface ScopeProcessSsp {
  readonly verbundId: VerbundId;
  readonly verbundName: string;
  readonly verbundSavedAt: string;
  readonly localId: LocalId;
  readonly savedAt: string;
  readonly title?: string;
  /** Root-UUID `system-security-plan/uuid`; fehlt, wenn die Quelle keine trägt. */
  readonly rootUuid?: string;
  readonly processes: readonly ScopeProcessEntry[];
}

/** Vergleichswerte von Ziel-SSP und Zielverbund, unter denen ein neuer oder geänderter Prozessbezug geschrieben wird. */
export interface ScopeProcessExpectation { readonly savedAt: string; readonly verbundSavedAt: string }

export type ScopeProcessResolution =
  | { readonly kind: 'resolved'; readonly ssp: ScopeProcessSsp; readonly process: ScopeProcessEntry }
  /** Verbund nicht mehr im Bereich, SSP oder Component gelöscht. */
  | { readonly kind: 'missing' }
  /** `shared-root`: Ein weiteres Dokument des Bereichs trägt dieselbe SSP-Root-UUID; `duplicate-process`: Die SSP führt die Prozess-UUID mehrfach. */
  | { readonly kind: 'ambiguous'; readonly reason: 'shared-root' | 'duplicate-process' };

/** Auswählbarer Prozess: Adresse, Anzeige und Vergleichswerte. */
export interface ScopeProcessOption {
  readonly key: string;
  readonly process: ScopeItemProcess;
  readonly ssp: ScopeProcessSsp;
  readonly entry: ScopeProcessEntry;
}

/** Schlüssel einer Prozessadresse aus den exakten gespeicherten Schlüsseln; schreibungsverschiedene Dokumente bleiben getrennt. */
export function processKey(process: ScopeItemProcess): string {
  return [process.verbundId, process.sspLocalId, process.processUuid].join('/');
}

/** Geschäftsprozesse einer SSP mit dieser UUID ohne Rücksicht auf die Schreibweise; mehr als einer heißt mehrdeutig. */
function processMatches(ssp: ScopeProcessSsp, uuid: string): readonly ScopeProcessEntry[] {
  return ssp.processes.filter(row => uuidKey(row.uuid) === uuidKey(uuid));
}

function sharedRoot(ssp: ScopeProcessSsp, ssps: readonly ScopeProcessSsp[]): boolean {
  const root = ssp.rootUuid;
  return root !== undefined && ssps.some(other => other !== ssp && other.rootUuid !== undefined && uuidKey(other.rootUuid) === uuidKey(root));
}

/**
 * Löst einen gespeicherten Prozessbezug gegen die gespeicherten SSPs der Bereichsverbünde auf. Verbund und SSP gelten nur über ihre
 * exakten gespeicherten Schlüssel, nie über eine Arrayposition oder eine andere Schreibweise: Fehlt die benannte SSP, bleibt der Bezug
 * `missing`, auch wenn eine schreibungsverschiedene SSP besteht. Mehrdeutig ist ein Bezug, wenn ein weiteres Bereichsdokument dieselbe
 * SSP-Root-UUID trägt oder die SSP mehrere Geschäftsprozesse mit der Prozess-UUID führt.
 */
export function resolveScopeProcess(process: ScopeItemProcess, ssps: readonly ScopeProcessSsp[]): ScopeProcessResolution {
  const ssp = ssps.find(row => row.verbundId === process.verbundId && row.localId === process.sspLocalId);
  if (!ssp) return { kind: 'missing' };
  if (sharedRoot(ssp, ssps)) return { kind: 'ambiguous', reason: 'shared-root' };
  const entries = processMatches(ssp, process.processUuid);
  if (entries.length > 1) return { kind: 'ambiguous', reason: 'duplicate-process' };
  return entries.length === 1 ? { kind: 'resolved', ssp, process: entries[0] } : { kind: 'missing' };
}

/**
 * Wählbare Prozesse: alle Geschäftsprozesse der gespeicherten SSPs ohne mehrdeutige Root-UUID und ohne mehrfach geführte Prozess-UUID,
 * nach Verbund, SSP und Prozess sortiert.
 */
export function scopeProcessOptions(ssps: readonly ScopeProcessSsp[]): readonly ScopeProcessOption[] {
  const text = (value: string | undefined) => value ?? '';
  return ssps.filter(ssp => !sharedRoot(ssp, ssps))
    .flatMap(ssp => ssp.processes.filter(entry => processMatches(ssp, entry.uuid).length === 1).map(entry => {
      const process = { verbundId: ssp.verbundId, sspLocalId: ssp.localId, processUuid: entry.uuid };
      return { key: processKey(process), process, ssp, entry };
    }))
    .sort((a, b) => a.ssp.verbundName.localeCompare(b.ssp.verbundName, 'de')
      || text(a.ssp.title).localeCompare(text(b.ssp.title), 'de')
      || text(a.entry.title).localeCompare(text(b.entry.title), 'de')
      || a.key.localeCompare(b.key));
}
