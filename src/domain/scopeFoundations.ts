import type { EvidenceLabel } from '@/domain/scopeEvidence';
import { riskFrameworkMissing, withoutSlotEvidence } from '@/domain/riskFramework';
import { isIssuedAt } from '@/domain/scopeBoundary';
import { SCOPE_ITEM_DETAILS, hasRiskFramework, uuidKey, type ScopeContextItem, type ScopeItem, type ScopeItemCategory } from '@/domain/scopeItems';
import { resolveScopeProcess, type ScopeProcessExpectation, type ScopeProcessSsp } from '@/domain/scopeProcessReference';

export interface FoundationDraft {
  readonly base: string;
  readonly input: ScopeContextItem;
  /** Vergleichswerte von Ziel-SSP und Zielverbund eines neu gewählten Prozessbezugs. */
  readonly process?: ScopeProcessExpectation;
}

export type FoundationDrafts = Map<string, Map<string, FoundationDraft>>;

type FoundationStatus = 'missing' | 'open' | 'complete';
type Side = 'internal' | 'external';

export interface FoundationState {
  readonly category: ScopeItemCategory;
  readonly status: FoundationStatus;
  readonly entries: readonly { readonly item: ScopeContextItem; readonly missing: readonly string[] }[];
  readonly missingSides: readonly Side[];
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** Optionale Detailfelder: Entscheidungsgegenstand nur beim Anlass „Sonstiges“ Pflicht, die Kennzeichnung als Institutionsleitung nie. */
function requiredDetail(item: ScopeContextItem, key: string): boolean {
  if (key === 'designation') return false;
  return key !== 'subjectTitle' || (item.category === 'leadership-input' && item.details.purpose === 'other');
}

/** Ursachen eines nicht auflösbaren Prozessbezugs; sie halten eine Leitungsvorgabe offen wie ein fehlendes Feld. */
export const PROCESS_CAUSES = {
  unresolved: 'process.unresolved', sharedRoot: 'process.shared-root', duplicateProcess: 'process.duplicate-process', unchecked: 'process.unchecked',
} as const;

/**
 * `ssps`: gespeicherte SSPs der Bereichsverbünde; `null`, solange sie nicht gelesen sind. Dann gilt ein vorhandener Prozessbezug als
 * ungeprüft und hält die Vorlage offen, damit kein nicht geprüfter Bezug als erfasst erscheint.
 */
function processCause(item: ScopeContextItem, ssps: readonly ScopeProcessSsp[] | null): string | undefined {
  if (item.category !== 'leadership-input' || item.details.purpose !== 'process-protection' || !item.details.process) return undefined;
  if (ssps === null) return PROCESS_CAUSES.unchecked;
  const resolution = resolveScopeProcess(item.details.process, ssps);
  if (resolution.kind === 'ambiguous') return resolution.reason === 'shared-root' ? PROCESS_CAUSES.sharedRoot : PROCESS_CAUSES.duplicateProcess;
  return resolution.kind === 'missing' ? PROCESS_CAUSES.unresolved : undefined;
}

function missingFields(item: ScopeContextItem, ssps: readonly ScopeProcessSsp[] | null): string[] {
  // Der Risikorahmen trägt seine Angaben in den sieben Slots; Quelle und Zuständigkeit stehen je Slot.
  if (hasRiskFramework(item)) return riskFrameworkMissing(item.details.riskFramework);
  const details: Readonly<Record<string, unknown>> = item.details;
  const missing = Object.keys(SCOPE_ITEM_DETAILS[item.category])
    .filter(key => requiredDetail(item, key))
    .filter(key => !hasText(details[key]))
    .map(key => `details.${key}`);
  if (item.category === 'leadership-input' && item.details.purpose === 'process-protection' && !item.details.process) {
    missing.push('details.process');
  }
  const cause = processCause(item, ssps);
  if (cause) missing.push(cause);
  if (!hasText(item.source?.label)) missing.push('source.label');
  if (!hasText(item.source?.version) && !isIssuedAt(item.source?.issuedAt)) missing.push('source.stand');
  if (!hasText(item.responsibility?.role)) missing.push('responsibility.role');
  if (!hasText(item.responsibility?.party)) missing.push('responsibility.party');
  return missing;
}

/**
 * Dokumentationsstand der acht Grundlagenkategorien aus den aktiven Einträgen des Anwendungsbereichs. Prozessbezüge von
 * Leitungsvorgaben lösen gegen `ssps` auf (siehe `processCause`).
 */
export function deriveScopeFoundations(items: readonly ScopeItem[], ssps: readonly ScopeProcessSsp[] | null): readonly FoundationState[] {
  const active = foundationIndex(items).active.filter((item): item is ScopeContextItem => item.category !== 'scope');
  const categories = Object.keys(SCOPE_ITEM_DETAILS) as ScopeItemCategory[];
  return categories.map(category => {
    const entries = active.filter(item => item.category === category).map(item => ({ item, missing: missingFields(item, ssps) }));
    if (entries.length === 0) return { category, status: 'missing', entries, missingSides: [] };
    const missingSides = category === 'context'
      ? SCOPE_ITEM_DETAILS.context.side.filter(side => !entries.some(({ item, missing }) =>
        item.category === 'context' && item.details.side === side && missing.length === 0))
      : [];
    const complete = missingSides.length === 0 && entries.every(entry => entry.missing.length === 0);
    return { category, status: complete ? 'complete' : 'open', entries, missingSides };
  });
}

/** Alle gespeicherten Kanten einlesen, auch die ersetzter Versionen. So enthält
 * replaced auch mittelbar ersetzte Einträge. Konflikte sind ungerichtet. */
function indexFoundations(items: readonly ScopeItem[]) {
  const byId = new Map(items.map(item => [uuidKey(item.itemId), item]));
  const replaced = new Set(items.flatMap(item => item.supersedes.map(uuidKey)));
  const active = items.filter(item => !replaced.has(uuidKey(item.itemId)));
  const peers = new Map(items.map(item => [item, new Set<ScopeItem>()]));
  let count = 0;
  for (const item of items) {
    for (const id of item.conflictsWith) {
      const peer = byId.get(uuidKey(id));
      if (!peer || peers.get(item)?.has(peer)) continue;
      peers.get(item)?.add(peer);
      peers.get(peer)?.add(item);
      if (!replaced.has(uuidKey(item.itemId)) && !replaced.has(uuidKey(id))) count++;
    }
  }
  function findings(item: ScopeItem, day?: string) {
    const historical = replaced.has(uuidKey(item.itemId));
    const conflicts: ScopeItem[] = [];
    const former: ScopeItem[] = [];
    for (const peer of peers.get(item) ?? []) {
      if (historical || replaced.has(uuidKey(peer.itemId))) former.push(peer);
      else conflicts.push(peer);
    }
    const overdue = Boolean(day && item.category !== 'scope' && item.reviewDueAt && item.reviewDueAt < day);
    return { historical, conflicts, former, overdue };
  }
  function history(item: ScopeItem) {
    const result = new Map<ScopeContextItem, ScopeItem>();
    const queue = [item];
    for (const successor of queue) {
      for (const id of successor.supersedes) {
        const old = byId.get(uuidKey(id));
        if (old && old.category !== 'scope' && !result.has(old)) {
          result.set(old, successor);
          queue.push(old);
        }
      }
    }
    return result;
  }
  function label(entries: readonly ScopeItem[], evidence: EvidenceLabel, day?: string): EvidenceLabel | 'conflict' {
    const results = entries.map(item => findings(item, day));
    if (results.some(row => row.conflicts.length)) return 'conflict';
    if (evidence !== 'unresolved' && results.some(row => row.overdue || row.historical)) return 'stale';
    return evidence;
  }
  return { active, count, findings, history, label };
}

const indexes = new WeakMap<readonly ScopeItem[], ReturnType<typeof indexFoundations>>();
export function foundationIndex(items: readonly ScopeItem[]) {
  const index = indexes.get(items) ?? indexFoundations(items);
  indexes.set(items, index);
  return index;
}

/** Immer am speichernden Ende ändern, auch bei eingehender Kennzeichnung. */
export function changeConflict(item: ScopeContextItem, peer: ScopeItem, remove: boolean): ScopeContextItem {
  const incoming = peer.category !== 'scope' && peer.conflictsWith.some(id => uuidKey(id) === uuidKey(item.itemId));
  const owner = incoming ? peer : item;
  const target = incoming ? item : peer;
  const conflictsWith = remove
    ? owner.conflictsWith.filter(id => uuidKey(id) !== uuidKey(target.itemId))
    : [...owner.conflictsWith, target.itemId];
  return { ...owner, conflictsWith };
}

/** Nur explizit neu zugeordnete Belege dürfen für die neue Version gelten. */
export function nextFoundationVersion(item: ScopeContextItem, itemId: string): ScopeContextItem {
  const next = { ...item, itemId, supersedes: [item.itemId], evidenceIds: [], conflictsWith: [] };
  delete next.reviewDueAt;
  if (!hasRiskFramework(item)) return next;
  const riskFramework = item.evidenceIds.reduce((slots, id) => withoutSlotEvidence(slots, id, uuidKey), item.details.riskFramework);
  return { ...next, category: 'leadership-input', details: { ...item.details, riskFramework } };
}
