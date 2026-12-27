import type { MethodikStand } from '@/domain/methodikDecision';
import { orderObstacle } from '@/domain/sspProcessOrder';
import type { ScopeId } from '@/domain/workspaceModel';
import { MethodikDecisionPanel } from '@/features/workspace/MethodikDecision';
import { counted, type DecisionTexts, type Obstacle } from '@/features/workspace/MethodikDecisionDialog';
import { PresentedOrder } from '@/features/workspace/OrderPresentation';

const OBSTACLES = { conflict: 'Gesamtreihenfolge im Konflikt.', open: 'Gesamtreihenfolge ist offen.' } as const;

/** Nur Ursachen der Reihenfolge selbst; eine fehlerhafte Entscheidungskette nennt der Freigabeblock als eigenen Konflikt. */
const missing: Obstacle = (_, { order, result }) => {
  if (!order || (result.state === 'conflict' && result.current)) return undefined;
  const obstacle = orderObstacle(order);
  return obstacle && OBSTACLES[obstacle];
};

const TEXTS: DecisionTexts = {
  label: () => 'Reihenfolge der Prozesse',
  subject: 'Die Gesamtreihenfolge',
  conflict: 'Ein SSP im Anwendungsbereich oder die Entscheidungen zur Reihenfolge wurden inzwischen geändert.',
  bound: ({ scope }) => `Die Freigabe gilt für die Gesamtreihenfolge von „${scope.name}“ in diesem gespeicherten Stand:`,
  outdated: 'Ändern sich die Prozesse, ihre Prioritäten, ihre Beschreibungen oder deren Freigaben, wird sie „überholt“.',
  content: ({ order }) => order && <PresentedOrder order={order} />,
  facts: () => [],
  // Die Freigabe bindet keine Verbünde; ihre Zahl ist der heutige Bestand des Anwendungsbereichs.
  summary: ({ order, members }: MethodikStand) => `${counted(order?.processes.length ?? 0, 'Prozess', 'Prozesse')} · heute ${counted(members.length, 'Verbund', 'Verbünde')}`,
};

/** Leitungsfreigabe der Gesamtreihenfolge eines Anwendungsbereichs (GSPP-754). */
export function OrderApproval({ scopeId }: Readonly<{ scopeId: ScopeId }>) {
  return <MethodikDecisionPanel subject={{ kind: 'process-order', scopeId }} title="Leitungsfreigabe der Gesamtreihenfolge" texts={TEXTS} missing={missing} />;
}
