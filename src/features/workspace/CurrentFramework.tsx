import { RISK_FRAMEWORK_SLOTS, type RiskFramework } from '@/domain/riskFramework';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { RISK_FRAMEWORK_SLOT_LABELS, evidenceName } from '@/features/workspace/ScopeFoundationsSummary';

/** Der gespeicherte Rahmen im aktuellen Stand des Bereichs, ohne Eingabefelder; Slotbelege mit Titel. */
export function CurrentFramework({ framework, evidence }: Readonly<{ framework: RiskFramework; evidence: WorkspaceScope['evidence'] }>) {
  const title = (evidenceId: string) => evidenceName(evidence, evidenceId);
  return <dl className="space-y-2">
    {RISK_FRAMEWORK_SLOTS.map(name => {
      const slot = framework[name];
      // Jede Angabe, die die eigene Eingabe beim Speichern ersetzen würde, steht hier.
      const parts = slot === null ? ['Nicht begonnen'] : [
        `Inhalt: ${slot.content ?? 'keiner'}`,
        ...(slot.anchoring ? [`Verankerung: ${slot.anchoring}`] : []),
        ...(slot.referencePeriod ? [`Bezugszeitraum: ${slot.referencePeriod}`] : []),
        ...(slot.source ? [`Quelle: ${[slot.source.label, slot.source.version, slot.source.issuedAt?.split('-').reverse().join('.')].filter(Boolean).join(', ')}`] : []),
        ...(slot.responsibility ? [`Zuständigkeit: ${[slot.responsibility.role, slot.responsibility.party].filter(Boolean).join(', ')}`] : []),
        slot.evidenceIds.length === 0 ? 'Belege: keine' : `Belege: ${slot.evidenceIds.map(title).join('; ')}`,
      ];
      return <div key={name}>
        <dt className="font-medium">{RISK_FRAMEWORK_SLOT_LABELS[name]}</dt>
        <dd className="wrap-anywhere whitespace-pre-line text-[var(--color-text-secondary)]">{parts.join(' · ')}</dd>
      </div>;
    })}
  </dl>;
}
