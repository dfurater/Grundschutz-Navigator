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
  /**
   * Stabiles Unterscheidungsmerkmal, nur wenn eine weitere Option dieselbe Anzeige aus Verbund, SSP und Prozesstitel hat: der kürzeste eindeutige
   * Anfang der Prozess-UUID (mindestens acht Zeichen),
   * bei gleicher Prozess-UUID zusätzlich die SSP-ID, bei gleicher SSP-ID zusätzlich die Verbund-ID.
   */
  readonly marker?: string;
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
  // Ein gelesener SSP-Stand ist unveränderlich; Auswahl und jede Übersichtszeile teilen sich dieselbe Berechnung.
  const cached = OPTIONS.get(ssps);
  if (cached) return cached.list;
  // Sortiert nach sichtbarem Text, damit gleich angezeigte Prozesse nebeneinanderstehen.
  const text = (value: string | undefined) => visible(value ?? '');
  const options = ssps.filter(ssp => !sharedRoot(ssp, ssps))
    .flatMap(ssp => {
      const counts = new Map<string, number>();
      for (const entry of ssp.processes) counts.set(uuidKey(entry.uuid), (counts.get(uuidKey(entry.uuid)) ?? 0) + 1);
      return ssp.processes.filter(entry => counts.get(uuidKey(entry.uuid)) === 1).map(entry => {
        const process = { verbundId: ssp.verbundId, sspLocalId: ssp.localId, processUuid: entry.uuid };
        return { key: processKey(process), process, ssp, entry };
      });
    })
    .sort((a, b) => text(a.ssp.verbundName).localeCompare(text(b.ssp.verbundName), 'de')
      || text(a.ssp.title).localeCompare(text(b.ssp.title), 'de')
      || text(a.entry.title).localeCompare(text(b.entry.title), 'de')
      || a.key.localeCompare(b.key));
  const list = withMarkers(options);
  OPTIONS.set(ssps, { list, byKey: new Map(list.map(option => [option.key, option])) });
  return list;
}

const OPTIONS = new WeakMap<readonly ScopeProcessSsp[], { list: readonly ScopeProcessOption[]; byKey: ReadonlyMap<string, ScopeProcessOption> }>();

/** Wählbare Option zu einem Schlüssel aus `scopeProcessOptions(ssps)`. */
export function scopeProcessOption(ssps: readonly ScopeProcessSsp[], key: string): ScopeProcessOption | undefined {
  scopeProcessOptions(ssps);
  return OPTIONS.get(ssps)?.byKey.get(key);
}

/** Sichtbare Teile einer Option ohne Merkmal in der Reihenfolge der Auswahl (Verbund, SSP, Prozess): fehlende Titel mit Ersatztext. */
export function scopeProcessParts(option: Pick<ScopeProcessOption, 'ssp' | 'entry'>): readonly [string, string, string] {
  return [option.ssp.verbundName, option.ssp.title ?? 'SSP ohne Titel', option.entry.title ?? 'Prozess ohne Titel'];
}

/** Text der Option in der Auswahl: Verbund, SSP, Prozess und gegebenenfalls Merkmal. */
export function scopeProcessOptionText(option: ScopeProcessOption): string {
  return [...scopeProcessParts(option), option.marker].filter(Boolean).join(' · ');
}

/** Text eines aufgelösten Bezugs in der Übersicht: Prozess, SSP, Verbund und gegebenenfalls dasselbe Merkmal wie in der Auswahl. */
export function scopeProcessReferenceText(option: ScopeProcessOption): string {
  return [...scopeProcessParts(option).toReversed(), option.marker].filter(Boolean).join(' · ');
}

/**
 * Vergleichstexte der sichtbaren Anzeigen in Auswahl und Übersicht: mit Trennzeichen verbunden und mit zusammengefasstem Leerraum,
 * wie ihn eine native Auswahl darstellt. Weil Titel selbst Trennzeichen enthalten können, kann eine Kollision nur in einer der beiden
 * Reihenfolgen auftreten; beide zählen. Gespeicherte Titel und Schlüssel bleiben unverändert.
 */
function shownTexts(option: ScopeProcessOption): readonly [string, string] {
  const parts = scopeProcessParts(option);
  return [`auswahl:${visible(parts.join(' · '))}`, `uebersicht:${visible(parts.toReversed().join(' · '))}`];
}

function visible(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim();
}

function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

/** Kürzester eindeutiger Anfang der UUID innerhalb der Gruppe, mindestens acht Zeichen; sonst die vollständige UUID. */
function shortUuid(uuid: string, group: readonly string[]): string {
  const others = group.filter(value => value !== uuidKey(uuid));
  for (let length = 8; length < uuid.length; length++) {
    const prefix = uuidKey(uuid).slice(0, length);
    if (!prefix.endsWith('-') && others.every(value => !value.startsWith(prefix))) return `${uuid.slice(0, length)}…`;
  }
  return uuid;
}

function withMarkers(options: readonly ScopeProcessOption[]): readonly ScopeProcessOption[] {
  const byText = new Map<string, ScopeProcessOption[]>();
  for (const option of options) {
    for (const text of shownTexts(option)) {
      const group = byText.get(text);
      if (group) group.push(option);
      else byText.set(text, [option]);
    }
  }
  return options.map(option => {
    // Alle Optionen, die in Auswahl oder Übersicht gleich aussehen wie diese.
    const group = [...new Set(shownTexts(option).flatMap(text => byText.get(text) ?? []))];
    if (group.length < 2) return option;
    const byProcess = (row: ScopeProcessOption) => uuidKey(row.entry.uuid);
    const parts = [`Prozess-UUID ${shortUuid(option.entry.uuid, group.map(byProcess))}`];
    if (!distinct(group.map(byProcess))) {
      parts.push(`SSP-ID ${option.ssp.localId}`);
      if (!distinct(group.map(row => `${byProcess(row)}/${row.ssp.localId}`))) parts.push(`Verbund-ID ${option.ssp.verbundId}`);
    }
    return { ...option, marker: parts.join(' · ') };
  });
}
