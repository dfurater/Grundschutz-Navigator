import type { ReactNode } from 'react';
import { Button } from '@/components/Button';
import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import type { FoundationState } from '@/domain/scopeFoundations';
import type { EvidenceFinding } from '@/domain/scopeEvidence';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { PolicyApproval } from '@/features/workspace/FoundationApproval';
import { PackageChip } from '@/features/workspace/RequirementPackageState';
import { EvidenceStateChip, ScopeStatusChip, Stand, evidenceText, useEvidenceFindings, useFoundationLabels } from '@/features/workspace/ScopeEvidence';
import { FOUNDATION_LABELS } from '@/features/workspace/foundationOptionLabel';
import { FoundationReasons, foundationFieldLabel } from '@/features/workspace/ScopeFoundationsSummary';
import { ROW_BUTTON } from '@/features/workspace/WorkspaceForms';
import { useWorkspace } from '@/hooks/useWorkspace';

/** Kategoriezeilen mit eigenen Belegangaben innerhalb von „Alle Voraussetzungen“. */
export const PANEL_FOUNDATIONS = ['policy', 'document-control'] as const;
type PanelCategory = typeof PANEL_FOUNDATIONS[number];

export function hasPanel(category: string): category is PanelCategory {
  const panels: readonly string[] = PANEL_FOUNDATIONS;
  return panels.includes(category);
}

function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return <div className="contents">
    <dt className="text-[var(--color-text-secondary)]">{term}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>;
}

function StatusRow({ scope, state }: Readonly<{ scope: WorkspaceScope; state: FoundationState }>) {
  const [label] = useFoundationLabels(scope, [state]);
  return <Row term="Status">{label === 'missing' ? <ScopeStatusChip kind="missing" /> : <EvidenceStateChip label={label} />}</Row>;
}

function MissingRow({ missing }: Readonly<{ missing: readonly string[] }>) {
  if (missing.length === 0) return null;
  return <Row term="Offene Angaben">Fehlt: <span>{missing.map(path => foundationFieldLabel(path)).join(', ')}</span></Row>;
}

interface PanelProps {
  readonly scope: WorkspaceScope;
  readonly state: FoundationState;
  /** Öffnet den Editor; ohne Eintrag zum Erfassen. */
  readonly onEdit: (trigger: HTMLButtonElement, item?: ScopeContextItem) => void;
}

function EditButton({ category, item, onEdit }: Readonly<{ category: PanelCategory; item?: ScopeContextItem; onEdit: PanelProps['onEdit'] }>) {
  const { writable } = useWorkspace();
  if (!writable) return null;
  const label = FOUNDATION_LABELS[category];
  return <Button id={`edit-${item?.itemId ?? category}`} variant="secondary" className={ROW_BUTTON} aria-label={`${label} ${item ? 'bearbeiten' : 'erfassen'}`}
    onClick={event => onEdit(event.currentTarget, item)}>{item ? 'Bearbeiten' : 'Erfassen'}</Button>;
}

/** Zeile „Leitlinie“: Status, Quelle und Stand, Zuständigkeit und zugeordnete Belege mit Fundort; ein Fundort bleibt passiver Text. */
export function PolicyPanel({ scope, state, onEdit }: PanelProps) {
  const entry = state.entries[0];
  const item = entry?.item;
  const findings = useEvidenceFindings(scope, item);
  const source = scopeBoundarySourceText(item?.source);
  const responsibility = [item?.responsibility?.role, item?.responsibility?.party].filter(Boolean).join(' · ');
  return <section aria-labelledby="panel-policy" className="grid gap-2 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
    <h3 id="panel-policy" className="font-semibold">{FOUNDATION_LABELS.policy}</h3>
    <div className="min-w-0 space-y-2">
      {item && <FoundationReasons scope={scope} item={item} />}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">
        <StatusRow scope={scope} state={state} />
        {source && <Row term="Quelle und Stand">{source}</Row>}
        {responsibility && <Row term="Zuständigkeit">{responsibility}</Row>}
        <Findings item={item} findings={findings} />
        {entry && <MissingRow missing={entry.missing} />}
      </dl>
      <EditButton category="policy" item={item} onEdit={onEdit} />
      {item && <PolicyApproval scope={scope} itemId={item.itemId} />}
    </div>
  </section>;
}

function AssignedEvidence({ finding }: Readonly<{ finding: EvidenceFinding }>) {
  if (finding.kind === 'orphan') return <Row term="Verwaiste Referenz"><span className="font-mono text-xs leading-5">{finding.evidenceId}</span></Row>;
  const { evidence } = finding;
  const target = evidence.target;
  const resource = (finding.kind === 'local' || finding.kind === 'stale') ? finding.resource : undefined;
  return <>
    <Row term="Zugeordneter Beleg">
      {evidenceText(evidence)}
      {finding.kind === 'local' && finding.title ? ` · ${finding.title}` : ''}
      {target.kind === 'local-document' && <> · <Stand stamp={target.stand} /></>}
      {finding.kind === 'stale' && <> <PackageChip stale>Überholt</PackageChip></>}
      {finding.kind === 'unresolved' && ' · Belegziel nicht auflösbar'}
    </Row>
    {target.kind === 'local-document' && target.resourceUuid !== undefined && <Row term="Ressource">
      {resource ?? <span className="font-mono text-xs leading-5">{target.resourceUuid}</span>}
    </Row>}
    {target.kind === 'external' && <Row term="Fundort"><span className="font-mono text-xs leading-5">{target.locator}</span></Row>}
    {finding.kind === 'stale' && finding.current && <Row term="Aktuelle Quelle">
      {finding.title ? `${finding.title} · ` : ''}<Stand stamp={finding.current} />
    </Row>}
  </>;
}

/** Alle zugeordneten Belege eines Eintrags, verwaiste Referenzen eingeschlossen; ohne Zuordnung „Beleg fehlt“. */
function Findings({ item, findings }: Readonly<{ item?: ScopeContextItem; findings: readonly EvidenceFinding[] }>) {
  if (!item) return null;
  if (findings.length === 0) return <Row term="Zugeordneter Beleg">Beleg fehlt</Row>;
  return findings.map(finding => <AssignedEvidence key={finding.kind === 'orphan' ? finding.evidenceId : finding.evidence.evidenceId} finding={finding} />);
}

/** Zeile „Dokumentenlenkung“: Status, zugeordneter Beleg und aktuelle Quelle, Neuzuordnung über die Belegauswahl. */
export function DocumentControlPanel({ scope, state, onEdit, onPick }: PanelProps & Readonly<{
  /** Öffnet die Belegauswahl für den gespeicherten Eintrag. */
  onPick: (trigger: HTMLButtonElement, item: ScopeContextItem) => void;
}>) {
  const { writable } = useWorkspace();
  const entry = state.entries[0];
  const item = entry?.item;
  const findings = useEvidenceFindings(scope, item);
  return <section aria-labelledby="panel-document-control" className="grid gap-2 sm:grid-cols-[11rem_1fr] sm:gap-x-5">
    <h3 id="panel-document-control" className="font-semibold">{FOUNDATION_LABELS['document-control']}</h3>
    <div className="min-w-0 space-y-2">
      {item && <FoundationReasons scope={scope} item={item} />}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">
        <StatusRow scope={scope} state={state} />
        <Findings item={item} findings={findings} />
        {entry && <MissingRow missing={entry.missing} />}
      </dl>
      <div className="flex flex-wrap gap-2">
        {writable && item && <Button variant="secondary" className={ROW_BUTTON}
          onClick={event => onPick(event.currentTarget, item)}>{findings.length > 0 ? 'Beleg neu zuordnen…' : 'Beleg zuordnen…'}</Button>}
        <EditButton category="document-control" item={item} onEdit={onEdit} />
      </div>
    </div>
  </section>;
}
