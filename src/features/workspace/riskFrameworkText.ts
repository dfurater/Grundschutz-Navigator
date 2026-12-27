import type { RiskFrameworkSlot, RiskFrameworkSlotName } from '@/domain/riskFramework';
import { scopeBoundarySourceText } from '@/domain/scopeBoundary';
import { uuidKey } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';

export const RISK_FRAMEWORK_SLOT_LABELS: Readonly<Record<RiskFrameworkSlotName, string>> = {
  identificationAssessmentProcedure: 'Verfahren zur Risikoidentifikation und -bewertung',
  treatmentProcedure: 'Verfahren zur Risikobehandlung',
  roles: 'Rollen und Risikoeigentum',
  criteria: 'Risikokriterien',
  appetite: 'Risikoappetit',
  acceptanceCriteria: 'Akzeptanzkriterien',
  identificationBasis: 'Methodische Grundlage der Identifikation',
};

/** Endet der Titel auf `(ID …)` ohne schließende Klammer in der ID? Prüft mit zwei Suchen statt eines Musters, also in linearer Zeit. */
function endsWithIdSuffix(title: string): boolean {
  const start = title.lastIndexOf('(ID ');
  return start >= 0 && title.indexOf(')', start) === title.length - 1;
}

function shownTitle(title: string): string {
  return title.replaceAll(/\s+/g, ' ').trim();
}

/**
 * Belegname für Vergleich und Auswahl. Belege mit gleichem sichtbarem Titel unterscheidet ihre vollständige `evidenceId`, ebenso jede
 * verwaiste Referenz und jeden Beleg, dessen Titel selbst auf `(ID …)` endet; so endet jeder erzeugte Name auf die eigene ID, kein Titel
 * gleicht einem erzeugten Namen, und jede ID trägt in Auswahl und Konfliktvergleich einen eigenen Namen.
 */
export function evidenceName(evidence: WorkspaceScope['evidence'], evidenceId: string): string {
  const row = evidence.find(entry => uuidKey(entry.evidenceId) === uuidKey(evidenceId));
  if (!row) return `Verwaiste Referenz (ID ${evidenceId})`;
  const title = shownTitle(row.title);
  const twins = evidence.filter(entry => shownTitle(entry.title) === title).length > 1;
  return twins || endsWithIdSuffix(title) ? `${title} (ID ${row.evidenceId})` : title;
}

/** Ein begonnener Bereich des Risikorahmens als eine Textzeile mit Belegtiteln. */
export function riskFrameworkSlotText(slot: RiskFrameworkSlot, evidence: WorkspaceScope['evidence']): string {
  const titles = slot.evidenceIds.map(id => evidenceName(evidence, id));
  return [slot.content, slot.anchoring, slot.referencePeriod, scopeBoundarySourceText(slot.source),
    slot.responsibility?.role, slot.responsibility?.party, `Belege: ${titles.join('; ') || 'keine'}`].filter(Boolean).join(' · ');
}
