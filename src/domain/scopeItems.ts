/**
 * Kontexteinträge eines Anwendungsbereichs nach BSI-Standard 300-1 §§ 2.1, 2.2, 2.4 und 2.7–2.10 (Scope-Vertrag §4).
 * Ein vollständig erfasster Eintrag ist dokumentiert, nicht von der Institutionsleitung festgelegt oder freigegeben.
 */
import { validRiskFramework, type RiskFramework, type RiskFrameworkChecks } from '@/domain/riskFramework';
import { isIssuedAt, normalizeText, type ScopeBoundaryItem } from '@/domain/scopeBoundary';

const SIDES = ['internal', 'external'] as const;

/** Detailfelder je Kategorie; ein Feld mit Werteliste nimmt nur diese Werte an, jedes andere einen Text. */
export const SCOPE_ITEM_DETAILS = {
  context: { side: SIDES, influence: null },
  compliance: { kind: ['legal', 'regulatory', 'contractual', 'internal'], obligation: null, relevance: null, priority: null, consultedFunction: null },
  stakeholder: { side: SIDES, party: null, expectation: null, relevance: null, priority: null, bindingDisposition: null },
  policy: { objectives: null, strategy: null, securityOrganization: null, managementCommitment: null, communication: null },
  /** `designation` kennzeichnet eine Rolle als Teil der Institutionsleitung (BSI-Standard 300-1 Anhang 1); optional, ab Schemaversion 10. */
  roles: { role: null, designation: ['institution-management'], duties: null, authority: null, qualification: null, substitution: null, conflictHandling: null, interfaces: null },
  communication: { who: null, when: null, withWhom: null, channel: null, securityProjectInvolvement: null },
  'document-control': { ownership: null, classification: null, versioning: null, publication: null, storage: null, retentionAndDisposal: null },
  'leadership-input': {
    purpose: ['scope', 'process-protection', 'process-order', 'resources', 'policy', 'other'],
    request: null, constraints: null, validity: null, subjectTitle: null,
  },
} as const satisfies Record<string, Record<string, readonly string[] | null>>;

type DetailSpec = typeof SCOPE_ITEM_DETAILS;
export type ScopeItemCategory = keyof DetailSpec;
type DetailValue<V> = V extends readonly (infer E)[] ? E : string;

/** Prozess einer Leitungsvorgabe zum Schutzbedarf: Verbund, SSP und Prozess-UUID. */
export interface ScopeItemProcess { readonly verbundId: string; readonly sspLocalId: string; readonly processUuid: string }

/** Im Entwurf darf jedes Detailfeld fehlen. */
export type ScopeItemDetails<C extends ScopeItemCategory> = { readonly [K in keyof DetailSpec[C]]?: DetailValue<DetailSpec[C][K]> }
  & (C extends 'leadership-input' ? { readonly process?: ScopeItemProcess; readonly riskFramework?: RiskFramework } : unknown);

interface ScopeItemOf<C extends ScopeItemCategory> {
  /** Zufällige UUID; bleibt bei jeder Überarbeitung stabil. */
  readonly itemId: string;
  readonly category: C;
  readonly content?: string;
  readonly details: ScopeItemDetails<C>;
  readonly source?: NonNullable<ScopeBoundaryItem['source']>;
  readonly responsibility?: NonNullable<ScopeBoundaryItem['responsibility']>;
  /** Zugeordnete Zeilen des Belegindexes; eine ID ohne Indexzeile ist eine verwaiste Referenz. */
  readonly evidenceIds: readonly string[];
  readonly conflictsWith: readonly string[];
  /** Ersetzte Einträge derselben Kategorie; ein ersetzter Eintrag ist nicht mehr aktiv. */
  readonly supersedes: readonly string[];
  readonly reviewDueAt?: string;
}

export type ScopeContextItem = { [C in ScopeItemCategory]: ScopeItemOf<C> }[ScopeItemCategory];
export type ScopeItem = ScopeBoundaryItem | ScopeContextItem;

/** Kategorien mit höchstens einem aktiven Eintrag je Anwendungsbereich. */
const SINGLETON_CATEGORIES: ReadonlySet<ScopeItem['category']> = new Set(['scope', 'policy', 'communication', 'document-control']);
/** Kategorie mit höchstens einem aktiven Eintrag je Anwendungsbereich. */
export function isSingletonCategory(category: ScopeItem['category']): boolean { return SINGLETON_CATEGORIES.has(category); }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function closed(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
export function isUuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
/** Identität einer UUID unabhängig von der Schreibweise (RFC 9562 §4: Vergleich ohne Groß-/Kleinschreibung). */
export function uuidKey(id: string): string { return id.toLowerCase(); }
/** Gespeicherter Text ist getrimmt und NFC-normalisiert; leer nur, wo das Feld leer sein darf. */
export function isNormalizedText(value: unknown, allowEmpty = true): value is string {
  return typeof value === 'string' && value === normalizeText(value) && (allowEmpty || value !== '');
}
/** Liste eindeutiger UUIDs ohne Rücksicht auf die Schreibweise. */
export function uuidSet(value: unknown): boolean {
  return Array.isArray(value) && value.every(isUuid) && new Set(value.map(uuidKey)).size === value.length;
}

/** Quelle und Stand: Bezeichnung, optional nichtleere Version und Kalenderdatum. */
export function validItemSource(source: unknown): boolean {
  return source === undefined || (closed(source, ['label'], ['version', 'issuedAt']) && isNormalizedText(source.label)
    && (source.version === undefined || isNormalizedText(source.version, false)) && (source.issuedAt === undefined || isIssuedAt(source.issuedAt)));
}

/** Zuständigkeit aus Rolle und zuständiger Stelle. */
export function validItemResponsibility(responsibility: unknown): boolean {
  return responsibility === undefined || (closed(responsibility, ['role', 'party']) && isNormalizedText(responsibility.role) && isNormalizedText(responsibility.party));
}

const RISK_FRAMEWORK_CHECKS: RiskFrameworkChecks = {
  text: value => isNormalizedText(value, false), uuidSet, source: validItemSource, responsibility: validItemResponsibility, key: uuidKey,
};

function validDetails(category: ScopeItemCategory, details: unknown, evidenceIds: readonly string[]): boolean {
  const spec: Record<string, readonly string[] | null> = SCOPE_ITEM_DETAILS[category];
  const leadership = category === 'leadership-input';
  const keys = Object.keys(spec);
  if (!closed(details, [], leadership ? [...keys, 'process', 'riskFramework'] : keys)) return false;
  const valuesValid = keys.every(key => {
    if (!Object.hasOwn(details, key)) return true;
    const allowed = spec[key];
    return allowed ? allowed.includes(details[key] as string) : isNormalizedText(details[key]);
  });
  if (!valuesValid || !leadership) return valuesValid;
  const { purpose, subjectTitle, process, riskFramework } = details;
  return (subjectTitle === undefined || purpose === 'other')
    && (riskFramework === undefined || (purpose === 'other' && validRiskFramework(riskFramework, evidenceIds, RISK_FRAMEWORK_CHECKS)))
    && (process === undefined || (purpose === 'process-protection' && closed(process, ['verbundId', 'sspLocalId', 'processUuid'])
      && isUuid(process.verbundId) && isUuid(process.sspLocalId) && isUuid(process.processUuid)));
}

/** Kontexteintrag in geschlossener Form; Querverweise prüft `scopeItemsConsistent`. */
export function validScopeItem(value: unknown): value is ScopeContextItem {
  if (!closed(value, ['itemId', 'category', 'details', 'evidenceIds', 'conflictsWith', 'supersedes'], ['content', 'source', 'responsibility', 'reviewDueAt'])) return false;
  const category = value.category;
  return typeof category === 'string' && Object.hasOwn(SCOPE_ITEM_DETAILS, category) && isUuid(value.itemId)
    && (value.content === undefined || isNormalizedText(value.content, false))
    && uuidSet(value.evidenceIds)
    && validDetails(category as ScopeItemCategory, value.details, value.evidenceIds as string[])
    && validItemSource(value.source) && validItemResponsibility(value.responsibility)
    && uuidSet(value.conflictsWith) && uuidSet(value.supersedes)
    && (value.reviewDueAt === undefined || isIssuedAt(value.reviewDueAt));
}

/** Rolleneintrag, den die ISB als Teil der Institutionsleitung gekennzeichnet hat; eine Angabe, keine geprüfte Befugnis. */
export function isInstitutionManagement(item: ScopeContextItem): boolean {
  return item.category === 'roles' && item.details.designation === 'institution-management';
}

/** Gleicher Prozessbezug: alle drei UUIDs stimmen ohne Rücksicht auf Groß-/Kleinschreibung überein. */
export function sameProcess(a: ScopeItemProcess, b: ScopeItemProcess): boolean {
  return (['verbundId', 'sspLocalId', 'processUuid'] as const).every(key => uuidKey(a[key]) === uuidKey(b[key]));
}

/** Anzahl ersetzender Einträge je ersetzter `itemId`; `null` bei Selbstbezug, fremder ID oder fremder Kategorie. */
function replacementCounts(items: readonly ScopeItem[], byId: ReadonlyMap<string, ScopeItem>): Map<string, number> | null {
  const counts = new Map<string, number>();
  for (const item of items) {
    const self = uuidKey(item.itemId);
    if (item.conflictsWith.some(id => uuidKey(id) === self || !byId.has(uuidKey(id)))) return null;
    for (const id of item.supersedes.map(uuidKey)) {
      if (id === self || byId.get(id)?.category !== item.category) return null;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Kahn: Ein Zyklus lässt Einträge übrig, deren ersetzende Einträge nie alle abgearbeitet sind. */
function acyclic(items: readonly ScopeItem[], byId: ReadonlyMap<string, ScopeItem>, counts: ReadonlyMap<string, number>): boolean {
  const pending = new Map(counts);
  const queue = items.filter(item => !pending.has(uuidKey(item.itemId)));
  for (const item of queue) {
    for (const id of item.supersedes.map(uuidKey)) {
      const left = (pending.get(id) ?? 0) - 1;
      if (left === 0) { pending.delete(id); queue.push(byId.get(id) as ScopeItem); } else pending.set(id, left);
    }
  }
  return queue.length === items.length;
}

/**
 * Querregeln der Einträge eines Anwendungsbereichs, IDs ohne Rücksicht auf Groß-/Kleinschreibung: eindeutige `itemId`; `conflictsWith` und `supersedes` zeigen nur auf
 * andere Einträge desselben Bereichs, `supersedes` nur auf dieselbe Kategorie und ohne Zyklus; je Singleton-Kategorie
 * höchstens ein aktiver, also von keinem Eintrag ersetzter Eintrag; höchstens ein aktiver Risikorahmen.
 */
export function scopeItemsConsistent(items: readonly ScopeItem[]): boolean {
  const byId = new Map(items.map(item => [uuidKey(item.itemId), item]));
  if (byId.size !== items.length) return false;
  const counts = replacementCounts(items, byId);
  if (!counts || !acyclic(items, byId, counts)) return false;
  const active = items.filter(item => SINGLETON_CATEGORIES.has(item.category) && !counts.has(uuidKey(item.itemId))).map(item => item.category);
  const frameworks = items.filter(item => hasRiskFramework(item) && !counts.has(uuidKey(item.itemId)));
  return new Set(active).size === active.length && frameworks.length <= 1;
}

/** Leitungsvorgabe mit institutionellem Risikorahmen; erkannt an `details.riskFramework`, nicht am Gegenstandstitel. */
export function hasRiskFramework(item: ScopeItem): item is Extract<ScopeContextItem, { category: 'leadership-input' }> & {
  readonly details: { readonly riskFramework: RiskFramework };
} {
  return item.category === 'leadership-input' && item.details.riskFramework !== undefined;
}

function normalizeValue(value: unknown): unknown {
  if (typeof value === 'string') return normalizeText(value);
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeValue(entry)]));
  return value;
}

/** Eintrag eines Schreibvorgangs mit getrimmten, NFC-normalisierten Texten; Lesen normalisiert nichts. */
export function normalizeScopeItem(item: ScopeContextItem): ScopeContextItem {
  return normalizeValue(item) as ScopeContextItem;
}
