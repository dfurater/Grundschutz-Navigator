import { useLayoutEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { deriveScopeFoundations, type FoundationState } from '@/domain/scopeFoundations';
import type { ScopeItemCategory } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { FOCUS_RING } from '@/features/workspace/DocumentMarks';
import { ScopeStatusChip } from '@/features/workspace/ScopeBoundary';

export const FOUNDATION_LABELS: Record<ScopeItemCategory, string> = {
  context: 'Kontext',
  compliance: 'Compliance',
  stakeholder: 'Interessierte Parteien',
  policy: 'Leitlinie',
  roles: 'Rollen',
  communication: 'Kommunikation',
  'document-control': 'Dokumentenlenkung',
  'leadership-input': 'Leitungsvorgaben',
};

const DETAIL_LABELS: Record<string, string> = {
  side: 'Seite', influence: 'Auswirkung auf das ISMS',
  kind: 'Art der Verpflichtung', obligation: 'Verpflichtung', relevance: 'Relevanz', priority: 'Priorität',
  consultedFunction: 'Angehörte Stelle',
  party: 'Interessierte Partei', expectation: 'Erwartung', bindingDisposition: 'Vorgeschlagene Übernahme',
  objectives: 'Ziele', strategy: 'Strategie', securityOrganization: 'Sicherheitsorganisation',
  managementCommitment: 'Verpflichtung der Leitung', communication: 'Bekanntgabe',
  role: 'Rolle', duties: 'Aufgaben', authority: 'Befugnisse', qualification: 'Qualifikation', substitution: 'Vertretung',
  conflictHandling: 'Umgang mit Interessenkonflikten', interfaces: 'Schnittstellen',
  who: 'Wer', when: 'Wann', withWhom: 'Mit wem', channel: 'Kanal', securityProjectInvolvement: 'Einbindung in Projekte',
  ownership: 'Zuständigkeit', classification: 'Klassifizierung', versioning: 'Versionierung',
  publication: 'Veröffentlichung', storage: 'Ablage', retentionAndDisposal: 'Aufbewahrung und Entsorgung',
  purpose: 'Anlass', request: 'Entscheidungsbedarf', constraints: 'Rahmenbedingungen', validity: 'Gültigkeit',
  subjectTitle: 'Entscheidungsgegenstand', process: 'Geschäftsprozess',
};

const COMMON_LABELS: Record<string, string> = {
  'source.label': 'Quelle',
  'source.stand': 'Version oder Datum',
  'responsibility.role': 'Rolle',
  'responsibility.party': 'Zuständige Stelle',
};

export function foundationFieldLabel(path: string): string {
  return COMMON_LABELS[path] ?? DETAIL_LABELS[path.replace(/^details\./, '')] ?? path;
}

export const FOUNDATION_PANEL = 'rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4';
export const FOUNDATION_LINK = `inline-flex min-h-touch items-center rounded text-sm font-semibold catalog-prose-link desktop:min-h-0 ${FOCUS_RING}`;

function FoundationCount({ states }: Readonly<{ states: readonly FoundationState[] }>) {
  return <span className="text-sm tabular-nums text-[var(--color-text-secondary)]">
    {states.filter(state => state.status === 'complete').length} von {states.length} erfasst
  </span>;
}

export function FoundationSectionHead({ id, title, states }: Readonly<{
  id: string; title: string; states: readonly FoundationState[];
}>) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <h2 id={id} className="text-base font-semibold leading-snug">{title}</h2>
    <FoundationCount states={states} />
  </div>;
}

export function FoundationSummary({ state, showFields = true }: Readonly<{ state: FoundationState; showFields?: boolean }>) {
  const missing: string[] = [...new Set<string>(state.entries.flatMap(entry => entry.missing.map(path => foundationFieldLabel(path))))];
  const sides = state.missingSides.map(side => side === 'internal' ? 'innere Faktoren fehlen' : 'äußere Faktoren fehlen');
  return <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
    <ScopeStatusChip kind={state.status} />
    {state.status === 'missing' && <span className="text-[var(--color-text-secondary)]">Nicht erfasst</span>}
    {sides.length > 0 && <span className="text-[var(--color-text-secondary)]">{sides.join(' · ')}</span>}
    {showFields && missing.length > 0 && <span className="wrap-anywhere text-[var(--color-text-secondary)]">Fehlt: {missing.join(', ')}</span>}
  </div>;
}

export function ScopeFoundationsLink({ scopeId, verbundId }: Readonly<{ scopeId: string; verbundId?: string }>) {
  const location = useLocation();
  const link = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (location.state?.focusFoundations === true) link.current?.focus();
  }, [location.key, location.state]);
  return <Link ref={link} to={buildScopeFoundationsUrl(scopeId)}
    state={{ fromVerbund: verbundId }} className={FOUNDATION_LINK}>
    Grundlagen öffnen<span aria-hidden="true">&nbsp;→</span>
  </Link>;
}

export function ScopeFoundationsCard({ scope }: Readonly<{ scope: WorkspaceScope }>) {
  const states = deriveScopeFoundations(scope.items);
  return <section aria-labelledby="scope-grundlagen" className={`${FOUNDATION_PANEL} space-y-3`}>
    <FoundationSectionHead id="scope-grundlagen" title="Gemeinsame Grundlagen" states={states} />
    <dl className="grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-2">
      {states.map(state => (
        <div key={state.category} className="contents">
          <dt className="text-[var(--color-text-secondary)]">{FOUNDATION_LABELS[state.category]}</dt>
          <dd className="mb-2 min-w-0 sm:mb-0"><FoundationSummary state={state} /></dd>
        </div>
      ))}
    </dl>
    <ScopeFoundationsLink scopeId={scope.scopeId} />
  </section>;
}
