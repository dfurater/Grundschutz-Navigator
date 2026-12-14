import { isIssuedAt } from '@/domain/scopeBoundary';
import { SCOPE_ITEM_DETAILS, uuidKey, type ScopeContextItem, type ScopeItem, type ScopeItemCategory } from '@/domain/scopeItems';

export interface FoundationDraft {
  readonly base: string;
  readonly input: ScopeContextItem;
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

function missingFields(item: ScopeContextItem): string[] {
  const details: Readonly<Record<string, unknown>> = item.details;
  const missing = Object.keys(SCOPE_ITEM_DETAILS[item.category])
    .filter(key => requiredDetail(item, key))
    .filter(key => !hasText(details[key]))
    .map(key => `details.${key}`);
  if (item.category === 'leadership-input' && item.details.purpose === 'process-protection' && !item.details.process) {
    missing.push('details.process');
  }
  if (!hasText(item.source?.label)) missing.push('source.label');
  if (!hasText(item.source?.version) && !isIssuedAt(item.source?.issuedAt)) missing.push('source.stand');
  if (!hasText(item.responsibility?.role)) missing.push('responsibility.role');
  if (!hasText(item.responsibility?.party)) missing.push('responsibility.party');
  return missing;
}

/** Dokumentationsstand der acht Grundlagenkategorien aus den aktiven Einträgen des Anwendungsbereichs. */
export function deriveScopeFoundations(items: readonly ScopeItem[]): readonly FoundationState[] {
  const replaced = new Set(items.flatMap(item => item.supersedes.map(uuidKey)));
  const active = items.filter((item): item is ScopeContextItem => item.category !== 'scope' && !replaced.has(uuidKey(item.itemId)));
  const categories = Object.keys(SCOPE_ITEM_DETAILS) as ScopeItemCategory[];
  return categories.map(category => {
    const entries = active.filter(item => item.category === category).map(item => ({ item, missing: missingFields(item) }));
    if (entries.length === 0) return { category, status: 'missing', entries, missingSides: [] };
    const missingSides = category === 'context'
      ? SCOPE_ITEM_DETAILS.context.side.filter(side => !entries.some(({ item, missing }) =>
        item.category === 'context' && item.details.side === side && missing.length === 0))
      : [];
    const complete = missingSides.length === 0 && entries.every(entry => entry.missing.length === 0);
    return { category, status: complete ? 'complete' : 'open', entries, missingSides };
  });
}
