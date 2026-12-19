/**
 * Gesamtprüfungen der Risikobetrachtung und wesentliche Änderungsanlässe eines Anwendungsbereichs (BSI-Standard 300-1 § 4.2.3,
 * Anhang 3 Nr. 35; Risikorahmenvertrag §6, Transport S; ADR-15). Beide Listen sind lokale Träger ohne OSCAL-Schreibbezug.
 * Ein Prüfbeleg ersetzt keine Einzelfreigabe und überholt keine Autorisierung.
 */
import { documentBody } from '@/domain/documentContent';
import { parseTimestamp } from '@/domain/evidenceReadModel';
import { isJsonObject, readArray, readString } from '@/domain/jsonGuards';
import { normalizeText } from '@/domain/scopeBoundary';
import type { RiskFramework } from '@/domain/riskFramework';
import { sha1Bytes } from '@/domain/sha1.mjs';
import { hasRiskFramework, isNormalizedText, isUuid, uuidKey, validItemSource, type ScopeItem } from '@/domain/scopeItems';
import type { OscalRootKey } from '@/domain/oscalVersionMatrix';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';

/** Adresse eines Risikoprotokolleintrags; `resultUuid` ist `null` bei POA&M, dessen `risks[]` direkt am Root stehen. */
export interface RiskLogAddress {
  readonly rootUuid: string;
  readonly resultUuid: string | null;
  readonly riskUuid: string;
  readonly logEntryUuid: string;
}

export interface RiskResponsibility { readonly role: string; readonly party: string }

export interface RiskReview {
  readonly reviewId: string;
  /** RFC 3339 mit dokumentiertem Offset; angezeigt wird der gespeicherte Wert ohne Umrechnung. */
  readonly reviewedAt: string;
  readonly responsibility: RiskResponsibility;
  /** Beschreibung über alle Phasen; bei `frameworkItemId: null` mit Erklärung des fehlenden Rahmens, bei leerem `riskReviews` mit Suchumfang und Ergebnis. */
  readonly description: string;
  /** `itemId` eines Risikorahmeneintrags desselben Bereichs, auch einer ersetzten Version, oder `null`. */
  readonly frameworkItemId: string | null;
  /** Prüfsumme des geprüften Rahmenstands (`riskFrameworkDigest`); `null` genau bei `frameworkItemId: null`. */
  readonly frameworkDigest: string | null;
  /** Lokale `changeId` oder Adressen von Risikoprotokolleinträgen. */
  readonly coveredChanges: readonly (string | RiskLogAddress)[];
  readonly riskReviews: readonly RiskLogAddress[];
}

export const RISK_CHANGE_TYPES = ['planned-material-change', 'occurred-material-change'] as const;
export type RiskChangeType = typeof RISK_CHANGE_TYPES[number];

export interface RiskChange {
  readonly changeId: string;
  readonly occurredAt: string;
  readonly type: RiskChangeType;
  readonly description: string;
  /** Quelle in der Form der Rahmenslots: Bezeichnung, optional Version und Kalenderdatum. */
  readonly source: { readonly label: string; readonly version?: string; readonly issuedAt?: string };
  readonly responsibility: RiskResponsibility;
}

/** Offene Eingabe eines Formulars „Prüfbeleg erfassen“ oder „Änderungsanlass erfassen“: Formularwerte, Auswahl der Protokolleinträge und Vergleichsstand. */
export interface RiskRecordDraft {
  readonly base: string;
  readonly values: readonly (readonly [string, string])[];
  readonly picked?: ReadonlyMap<string, RiskLogAddress>;
}
/** Offene Eingaben je `scopeId` und Abschnitt. */
export type RiskRecordDrafts = Map<string, Map<'review' | 'change', RiskRecordDraft>>;

/** Die beiden Listen einer Scopezeile; eine fehlende Liste ist leer. */
export interface RiskRecords {
  readonly riskReviews?: readonly RiskReview[];
  readonly riskChanges?: readonly RiskChange[];
}

function closed(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  return isJsonObject(value) && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

const text = (value: unknown): value is string => isNormalizedText(value, false);

/** RFC 3339 mit Sekunden eines existierenden Kalendertags und einem Offset, den `DateTimeWithTimezoneDatatype` der gepinnten OSCAL-Schemas zulässt. */
export function isOffsetDateTime(value: unknown): value is string {
  return !Number.isNaN(parseTimestamp(value));
}

export function isRiskLogAddress(value: unknown): value is RiskLogAddress {
  return closed(value, ['rootUuid', 'resultUuid', 'riskUuid', 'logEntryUuid']) && isUuid(value.rootUuid)
    && (value.resultUuid === null || isUuid(value.resultUuid)) && isUuid(value.riskUuid) && isUuid(value.logEntryUuid);
}

/** Identität einer Adresse ohne Rücksicht auf die Schreibweise der UUIDs. */
export function addressKey(address: RiskLogAddress): string {
  return [address.rootUuid, address.resultUuid ?? '', address.riskUuid, address.logEntryUuid].map(part => uuidKey(part)).join('/');
}

function validResponsibility(value: unknown): value is RiskResponsibility {
  return closed(value, ['role', 'party']) && text(value.role) && text(value.party);
}

function uniqueKeys(keys: readonly string[]): boolean {
  return new Set(keys).size === keys.length;
}

const DIGEST = /^[0-9a-f]{40}$/;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isJsonObject(value)) {
    // Ordnung nach UTF-16-Codeeinheiten, unabhängig von Gebietsschema und Laufzeit.
    const keys = Object.keys(value).sort((a, b) => Number(a > b) - Number(a < b));
    return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/**
 * Prüfsumme eines Rahmeninhalts (`details.riskFramework`): SHA-1 über kanonisches JSON mit sortierten Schlüsseln, 40 Hexzeichen.
 * Sie erkennt eine Änderung des geprüften Stands, ist aber kein Manipulationsschutz.
 */
export function riskFrameworkDigest(framework: RiskFramework): string {
  return Array.from(sha1Bytes(new TextEncoder().encode(canonicalJson(framework))), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Prüfsumme des Risikorahmeneintrags `frameworkItemId` in `items`, auch einer ersetzten Version; `undefined` ohne solchen Eintrag. */
export function frameworkDigestOf(items: readonly ScopeItem[], frameworkItemId: string): string | undefined {
  const item = items.filter(hasRiskFramework).find(row => uuidKey(row.itemId) === uuidKey(frameworkItemId));
  return item && riskFrameworkDigest(item.details.riskFramework);
}

function validReview(value: unknown): value is RiskReview {
  if (!closed(value, ['reviewId', 'reviewedAt', 'responsibility', 'description', 'frameworkItemId', 'frameworkDigest', 'coveredChanges', 'riskReviews'])) return false;
  const { coveredChanges, riskReviews } = value;
  return isUuid(value.reviewId) && isOffsetDateTime(value.reviewedAt) && validResponsibility(value.responsibility) && text(value.description)
    && (value.frameworkItemId === null ? value.frameworkDigest === null : isUuid(value.frameworkItemId) && typeof value.frameworkDigest === 'string' && DIGEST.test(value.frameworkDigest))
    && Array.isArray(coveredChanges) && coveredChanges.every(entry => isUuid(entry) || isRiskLogAddress(entry))
    && uniqueKeys(coveredChanges.map(entry => typeof entry === 'string' ? uuidKey(entry) : addressKey(entry as RiskLogAddress)))
    && Array.isArray(riskReviews) && riskReviews.every(isRiskLogAddress) && uniqueKeys(riskReviews.map(addressKey));
}

function validChange(value: unknown): value is RiskChange {
  return closed(value, ['changeId', 'occurredAt', 'type', 'description', 'source', 'responsibility']) && isUuid(value.changeId)
    && isOffsetDateTime(value.occurredAt) && RISK_CHANGE_TYPES.includes(value.type as RiskChangeType) && text(value.description)
    && value.source !== undefined && validItemSource(value.source) && text((value.source as { label: unknown }).label)
    && validResponsibility(value.responsibility);
}

/**
 * Beide Listen in geschlossener Form mit ihren Querregeln, IDs ohne Rücksicht auf die Schreibweise: `reviewId` und `changeId`
 * gemeinsam eindeutig; jede lokale `changeId` in `coveredChanges` steht in `riskChanges`; `frameworkItemId` benennt einen Risikorahmeneintrag
 * aus `items`. Adressen von Risikoprotokolleinträgen prüft die Form nur auf UUIDs; ihr Ziel darf fehlen.
 */
export function validRiskRecords(reviews: unknown, changes: unknown, items: readonly ScopeItem[]): boolean {
  if (!Array.isArray(reviews) || !Array.isArray(changes) || !reviews.every(validReview) || !changes.every(validChange)) return false;
  const changeIds = new Set(changes.map(change => uuidKey(change.changeId)));
  const frameworks = new Set(items.filter(hasRiskFramework).map(item => uuidKey(item.itemId)));
  return uniqueKeys([...reviews.map(review => uuidKey(review.reviewId)), ...changes.map(change => uuidKey(change.changeId))])
    && reviews.every(review => (review.frameworkItemId === null || frameworks.has(uuidKey(review.frameworkItemId)))
      && review.coveredChanges.every(entry => typeof entry !== 'string' || changeIds.has(uuidKey(entry))));
}

function normalizeValue<T>(value: T): T {
  if (typeof value === 'string') return normalizeText(value) as T;
  if (Array.isArray(value)) return value.map(normalizeValue) as T;
  if (isJsonObject(value)) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeValue(entry)])) as T;
  return value;
}

/** Datensatz eines Schreibvorgangs mit getrimmten, NFC-normalisierten Texten. */
export function normalizeRiskRecord<T extends RiskReview | RiskChange>(record: T): T {
  return normalizeValue(record);
}

/** Risikoprotokolleintrag eines gespeicherten Dokuments des Anwendungsbereichs als kleine Projektion für Auswahl und Auflösung. */
export interface RiskLogRow {
  readonly verbundId: VerbundId;
  readonly verbundName: string;
  readonly localId: LocalId;
  readonly rootType: 'assessment-results' | 'plan-of-action-and-milestones';
  readonly documentTitle?: string;
  readonly address: RiskLogAddress;
  readonly riskTitle?: string;
  readonly entryTitle?: string;
  readonly start?: string;
}

type RowOrigin = Pick<RiskLogRow, 'verbundId' | 'verbundName' | 'localId'>;

function entriesOf(risk: unknown): { riskUuid: string; riskTitle?: string; entries: readonly Record<string, unknown>[] } | undefined {
  if (!isJsonObject(risk) || !isUuid(risk.uuid)) return undefined;
  const log = risk['risk-log'];
  return { riskUuid: risk.uuid, riskTitle: readString(risk.title), entries: readArray(isJsonObject(log) ? log.entries : undefined).filter(isJsonObject) };
}

/**
 * Risikoprotokolleinträge (`risk/risk-log/entries[]`) eines gespeicherten Assessment-Results- oder POA&M-Dokuments in Quellreihenfolge;
 * jedes andere Root-Element und jeder Eintrag ohne UUID ergibt keine Zeile.
 */
export function riskLogRows(origin: RowOrigin, document: { readonly rootType: OscalRootKey; readonly source: unknown }): RiskLogRow[] {
  const { rootType } = document;
  if (rootType !== 'assessment-results' && rootType !== 'plan-of-action-and-milestones') return [];
  const body = documentBody(document.source, rootType);
  if (!body || !isUuid(body.uuid)) return [];
  const rootUuid = body.uuid;
  const metadata = body.metadata;
  const documentTitle = readString(isJsonObject(metadata) ? metadata.title : undefined);
  const groups = rootType === 'assessment-results'
    ? readArray(body.results).filter(isJsonObject).filter(result => isUuid(result.uuid)).map(result => ({ resultUuid: result.uuid as string, risks: readArray(result.risks) }))
    : [{ resultUuid: null, risks: readArray(body.risks) }];
  return groups.flatMap(({ resultUuid, risks }) => risks.map(entriesOf).flatMap(risk => risk ? risk.entries.filter(entry => isUuid(entry.uuid)).map(entry => ({
    ...origin, rootType, ...(documentTitle === undefined ? {} : { documentTitle }),
    address: { rootUuid, resultUuid, riskUuid: risk.riskUuid, logEntryUuid: entry.uuid as string },
    ...(risk.riskTitle === undefined ? {} : { riskTitle: risk.riskTitle }),
    ...(typeof entry.title === 'string' ? { entryTitle: entry.title } : {}),
    ...(typeof entry.start === 'string' ? { start: entry.start } : {}),
  })) : []));
}

export type RiskLogResolution =
  | { readonly kind: 'resolved'; readonly row: RiskLogRow }
  /** Dokument, Ergebnis, Risiko oder Eintrag fehlt, auch nach Löschen oder Umhängen des Dokuments. */
  | { readonly kind: 'missing' }
  /** Mehrere gespeicherte Dokumente des Bereichs tragen dieselbe Adresse. */
  | { readonly kind: 'ambiguous' };

const indexes = new WeakMap<readonly RiskLogRow[], ReadonlyMap<string, RiskLogRow[]>>();

/** Zeilen je Adresse, einmal je gelesenem Bestand gebildet. */
function riskLogIndex(rows: readonly RiskLogRow[]): ReadonlyMap<string, RiskLogRow[]> {
  const known = indexes.get(rows);
  if (known) return known;
  const index = new Map<string, RiskLogRow[]>();
  for (const row of rows) {
    const key = addressKey(row.address);
    const matches = index.get(key);
    if (matches) matches.push(row);
    else index.set(key, [row]);
  }
  indexes.set(rows, index);
  return index;
}

export function resolveRiskLogAddress(address: RiskLogAddress, rows: readonly RiskLogRow[]): RiskLogResolution {
  const matches = riskLogIndex(rows).get(addressKey(address)) ?? [];
  if (matches.length === 0) return { kind: 'missing' };
  return matches.length === 1 ? { kind: 'resolved', row: matches[0] } : { kind: 'ambiguous' };
}
