/**
 * Belegindex eines Anwendungsbereichs (Scope-Vertrag §3 „Belegträger“, §6, §7 Nr. 5; BSI-Standard 300-1 § 2.9).
 * Ein Beleg ist eine ausdrückliche Referenz auf ein lokales OSCAL-Dokument oder einen externen Fundort; er weist weder
 * Umsetzung noch Freigabe nach, und ein externer Fundort wird nie abgerufen.
 */
import { CONTENT_HASH_ALGORITHM, CONTENT_HASH_VERSION } from '@/domain/reviewTrail';
import { isIssuedAt } from '@/domain/scopeBoundary';
import { isNormalizedText, uuidKey } from '@/domain/scopeItems';
import { OSCAL_ROOT_KEYS, type OscalRootKey } from '@/domain/oscalVersionMatrix';
import type { DocumentSnapshot, DocumentStamp, LocalId, VerbundId } from '@/domain/workspaceModel';

export type ScopeEvidenceTarget =
  | { readonly kind: 'external'; readonly locator: string; readonly checkedAt?: string }
  | { readonly kind: 'local-document'; readonly localId: LocalId; readonly stand: DocumentSnapshot; readonly resourceUuid?: string };

export interface ScopeEvidence {
  /** Zufällige UUID, im Anwendungsbereich eindeutig. */
  readonly evidenceId: string;
  readonly title: string;
  /** Mindestens eines von `sourceVersion` und `issuedAt` trägt den erklärten Quellenstand. */
  readonly sourceVersion?: string;
  readonly issuedAt?: string;
  readonly recordedAt: string;
  readonly target: ScopeEvidenceTarget;
  /** Nur bei externen Belegen: ausdrücklich als verloren markiert. */
  readonly unavailableReason?: string;
}

/** Eingabe einer neuen Indexzeile; ein lokaler Stand entsteht im Speicher aus dem Zieldokument. */
export interface ScopeEvidenceInput {
  readonly title: string;
  readonly sourceVersion?: string;
  readonly issuedAt?: string;
  readonly target:
    | { readonly kind: 'external'; readonly locator: string }
    | { readonly kind: 'local-document'; readonly localId: LocalId; readonly resourceUuid?: string };
}

/** Vergleichswerte einer Belegänderung: `savedAt` des Bereichs, bei lokalem Ziel auch Dokument und dessen Verbund. */
export interface ScopeEvidenceExpectation {
  readonly savedAt: string;
  readonly target?: { readonly savedAt: string; readonly verbundSavedAt: string };
}

/** Ein lokales Dokument eines Verbunds im Anwendungsbereich, das als Beleg wählbar ist, sofern `missingStand` leer ist. */
export interface EvidenceCandidate {
  readonly localId: LocalId;
  readonly verbundId: VerbundId;
  readonly savedAt: string;
  readonly verbundSavedAt: string;
  readonly rootType: OscalRootKey;
  readonly title?: string;
  readonly version?: string;
  readonly lastModified?: string;
  readonly missingStand: readonly string[];
  /** Genau einmal vorhandene Ressourcen unter `back-matter/resources` mit UUID-Form, optional wählbar. */
  readonly resources: readonly { readonly uuid: string; readonly title?: string }[];
}

type TargetExpectation = NonNullable<ScopeEvidenceExpectation['target']>;

/**
 * Aufgelöster Stand eines lokalen Ziels, gelesen im Speicher. `expected` sind die gelesenen Vergleichswerte von Dokument und
 * Verbund für „Stand übernehmen“ und eine erneute Zuordnung; `resource` ist der Titel der gebundenen Ressource.
 */
export type LocalEvidenceResolution =
  | { readonly kind: 'current'; readonly title?: string; readonly resource?: string; readonly expected: TargetExpectation }
  | { readonly kind: 'stale'; readonly title?: string; readonly resource?: string; readonly current?: DocumentStamp; readonly expected: TargetExpectation }
  | { readonly kind: 'unresolved' };

export type EvidenceFinding =
  | { readonly kind: 'orphan'; readonly evidenceId: string }
  | { readonly kind: 'unresolved'; readonly evidence: ScopeEvidence }
  | { readonly kind: 'stale'; readonly evidence: ScopeEvidence; readonly title?: string; readonly resource?: string; readonly current?: DocumentStamp; readonly expected: TargetExpectation }
  | { readonly kind: 'external'; readonly evidence: ScopeEvidence }
  | { readonly kind: 'local'; readonly evidence: ScopeEvidence; readonly title?: string; readonly resource?: string; readonly expected: TargetExpectation }
  /** Der Stand des lokalen Ziels ist noch nicht gelesen. */
  | { readonly kind: 'pending'; readonly evidence: ScopeEvidence };

/**
 * Auswahl der Ansicht „Beleg zuordnen“ mit den bei der Wahl gelesenen Vergleichswerten von Anwendungsbereich und, bei lokalem
 * Ziel, Dokument und Verbund. Gespeichert wird nur unter diesen Werten; weichen die aktuellen ab, gilt die Auswahl als aufgehoben.
 */
export type EvidencePickChoice = (
  | { readonly kind: 'existing'; readonly evidenceId: string }
  | { readonly kind: 'local'; readonly localId: string; readonly resourceUuid?: string }
  | { readonly kind: 'external' }
) & { readonly expected: ScopeEvidenceExpectation };

/** Gleiche Vergleichswerte von Anwendungsbereich und gegebenenfalls Zieldokument und Verbund. */
export function sameExpectation(a: ScopeEvidenceExpectation, b: ScopeEvidenceExpectation): boolean {
  return a.savedAt === b.savedAt && a.target?.savedAt === b.target?.savedAt && a.target?.verbundSavedAt === b.target?.verbundSavedAt;
}

/** Seit der Wahl geänderte Teile des Vergleichssatzes; `target` ist `null`, wenn das Ziel entfallen ist. */
export function changedExpectationParts(held: ScopeEvidenceExpectation, scopeSavedAt: string, target: ScopeEvidenceExpectation['target'] | null): string[] {
  const parts = held.savedAt === scopeSavedAt ? [] : ['Anwendungsbereich'];
  if (target === null) return [...parts, held.target ? 'Dokument' : 'Beleg'];
  if (held.target?.savedAt !== target?.savedAt) parts.push('Dokument');
  if (held.target?.verbundSavedAt !== target?.verbundSavedAt) parts.push('Verbund');
  return parts;
}

/** Offene Eingabe der Ansicht „Beleg zuordnen“ eines Eintrags. */
export interface EvidencePickDraft {
  readonly choice?: EvidencePickChoice;
  readonly title: string;
  readonly version: string;
  readonly issuedAt: string;
  readonly locator: string;
  /** Vom zuletzt gewählten lokalen Dokument übernommene Angaben; unveränderte folgen einem neu gewählten Dokument. */
  readonly auto?: { readonly title: string; readonly version: string };
}

/**
 * Offene Eingaben der Ansicht „Beleg zuordnen“ je `scopeId` und Entwurfsschlüssel (`evidencePickDraftKey()`), nur im
 * Arbeitsspeicher des Tabs.
 */
export type EvidencePickDrafts = Map<string, Map<string, EvidencePickDraft>>;

const REPLACE_SUFFIX = '#ersetzen';

/** Entwurfsschlüssel: `itemId` zum Hinzufügen, mit Zusatz für „Beleg neu zuordnen“, damit beide Entwürfe getrennt bleiben. */
export function evidencePickDraftKey(itemId: string, replacing: boolean): string {
  return replacing ? `${itemId}${REPLACE_SUFFIX}` : itemId;
}

/** Eintrag und Wirkung eines Entwurfsschlüssels. */
export function evidencePickDraftTarget(key: string): { readonly itemId: string; readonly replacing: boolean } {
  return key.endsWith(REPLACE_SUFFIX) ? { itemId: key.slice(0, -REPLACE_SUFFIX.length), replacing: true } : { itemId: key, replacing: false };
}

/** Listenlabel nach Scope-Vertrag §6: `unresolved > stale > missing > referenced > documented`; alle Befunde bleiben sichtbar. */
export type EvidenceLabel = 'unresolved' | 'stale' | 'open' | 'external' | 'complete';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SNAPSHOT_FIELDS = ['rootType', 'uuid', 'lastModified', 'version', 'oscalVersion'] as const;

function closed(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
const uuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const text = (value: unknown): value is string => isNormalizedText(value, false);

function validSnapshot(value: unknown): boolean {
  return closed(value, [...SNAPSHOT_FIELDS, 'contentHash']) && SNAPSHOT_FIELDS.every(key => typeof value[key] === 'string' && value[key] !== '')
    && (OSCAL_ROOT_KEYS as readonly unknown[]).includes(value.rootType)
    && closed(value.contentHash, ['version', 'algorithm', 'value']) && value.contentHash.version === CONTENT_HASH_VERSION
    && value.contentHash.algorithm === CONTENT_HASH_ALGORITHM && typeof value.contentHash.value === 'string' && SHA256.test(value.contentHash.value);
}

function validTarget(target: unknown): boolean {
  if (closed(target, ['kind', 'locator'], ['checkedAt']) && target.kind === 'external') {
    return text(target.locator) && (target.checkedAt === undefined || isIssuedAt(target.checkedAt));
  }
  return closed(target, ['kind', 'localId', 'stand'], ['resourceUuid']) && target.kind === 'local-document'
    && uuid(target.localId) && validSnapshot(target.stand) && (target.resourceUuid === undefined || uuid(target.resourceUuid));
}

/** Indexzeile in geschlossener Form; Eindeutigkeit prüft `scopeEvidenceConsistent`. */
export function validScopeEvidence(value: unknown): value is ScopeEvidence {
  if (!closed(value, ['evidenceId', 'title', 'recordedAt', 'target'], ['sourceVersion', 'issuedAt', 'unavailableReason'])) return false;
  const { sourceVersion, issuedAt, recordedAt, unavailableReason, target } = value;
  return uuid(value.evidenceId) && text(value.title)
    && (sourceVersion === undefined || text(sourceVersion)) && (issuedAt === undefined || isIssuedAt(issuedAt))
    && (sourceVersion !== undefined || issuedAt !== undefined)
    && typeof recordedAt === 'string' && TIMESTAMP.test(recordedAt) && Number.isFinite(Date.parse(recordedAt))
    // Date.parse rollt einen nicht existierenden Tag weiter; die Rückkonvertierung muss den Eingabewert ergeben.
    && new Date(recordedAt).toISOString().slice(0, 19) === recordedAt.slice(0, 19)
    && validTarget(target)
    && (unavailableReason === undefined || (text(unavailableReason) && (target as { kind: string }).kind === 'external'));
}

/** Schlüssel eines gelesenen lokalen Belegstands je Anwendungsbereich, Beleg und gebundenem Ziel; ein anders gebundener Beleg findet keinen gelesenen Stand. */
export function evidenceStateKey(scopeId: string, evidence: Pick<ScopeEvidence, 'evidenceId' | 'target'>): string {
  const { target } = evidence;
  // Der Content-Hash schließt UUID und `last-modified` aus; der Schlüssel nennt deshalb jedes Snapshotfeld.
  const bound = target.kind === 'local-document'
    ? JSON.stringify([target.localId, target.resourceUuid ?? '', ...SNAPSHOT_FIELDS.map(key => target.stand[key]), target.stand.contentHash.value])
    : '';
  return `${scopeId}:${uuidKey(evidence.evidenceId)}:${bound}`;
}

/** Eindeutige `evidenceId` im Index ohne Rücksicht auf die Schreibweise. */
export function scopeEvidenceConsistent(evidence: readonly ScopeEvidence[]): boolean {
  return new Set(evidence.map(row => uuidKey(row.evidenceId))).size === evidence.length;
}

/** Befunde eines Eintrags in Zuordnungsreihenfolge; eine ID ohne Indexzeile ist eine verwaiste Referenz. */
export function itemEvidenceFindings(
  evidenceIds: readonly string[],
  index: readonly ScopeEvidence[],
  resolve: (evidence: ScopeEvidence) => LocalEvidenceResolution | undefined,
): EvidenceFinding[] {
  const byId = new Map(index.map(row => [uuidKey(row.evidenceId), row]));
  return evidenceIds.map((evidenceId): EvidenceFinding => {
    const evidence = byId.get(uuidKey(evidenceId));
    if (!evidence) return { kind: 'orphan', evidenceId };
    if (evidence.target.kind === 'external') return evidence.unavailableReason ? { kind: 'unresolved', evidence } : { kind: 'external', evidence };
    const resolution = resolve(evidence);
    if (!resolution) return { kind: 'pending', evidence };
    if (resolution.kind === 'unresolved') return { kind: 'unresolved', evidence };
    return resolution.kind === 'current' ? { ...resolution, kind: 'local', evidence } : { ...resolution, evidence };
  });
}

/** Ein Listenlabel aus Belegbefunden und der Zahl fehlender Pflichtfelder; ein noch nicht gelesener lokaler Beleg bleibt offen. */
export function evidenceLabel(findings: readonly EvidenceFinding[], missingFields: number): EvidenceLabel {
  if (findings.some(finding => finding.kind === 'orphan' || finding.kind === 'unresolved')) return 'unresolved';
  if (findings.some(finding => finding.kind === 'stale')) return 'stale';
  if (missingFields > 0 || findings.some(finding => finding.kind === 'pending')) return 'open';
  const external = findings.some(finding => finding.kind === 'external');
  return external && !findings.some(finding => finding.kind === 'local') ? 'external' : 'complete';
}
