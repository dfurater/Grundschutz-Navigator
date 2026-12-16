import { riskFrameworkMissing } from '@/domain/riskFramework';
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
  const replaced = new Set(items.flatMap(item => item.supersedes.map(uuidKey)));
  const active = items.filter((item): item is ScopeContextItem => item.category !== 'scope' && !replaced.has(uuidKey(item.itemId)));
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
