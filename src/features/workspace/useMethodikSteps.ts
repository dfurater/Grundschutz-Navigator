import { useEffect, useMemo, useState } from 'react';
import { evidenceStateKey } from '@/domain/scopeEvidence';
import { foundationIndex } from '@/domain/scopeFoundations';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { SspProcessState } from '@/domain/sspProcessStates';
import type { ScopeId } from '@/domain/workspaceModel';
import { decisionKey, decisionSubjects, deriveMethodikSteps, displayedSsps, displaysOrder, taskDecision, type MethodikStep, type TaskDecision, type TaskOrder } from '@/features/workspace/methodikTasks';
import { usePackageState } from '@/features/workspace/RequirementPackageState';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundView } from '@/state/workspaceVerbundView';

interface TaskReads {
  /** Der Bereich trägt nicht mehr den Stempel, zu dem gelesen wurde. */
  readonly outdated: boolean;
  readonly ssps: readonly ScopeProcessSsp[] | null;
  readonly decisions: ReadonlyMap<string, TaskDecision | null>;
  readonly order: TaskOrder | null;
  readonly processes: ReadonlyMap<string, readonly SspProcessState[] | null>;
}

/**
 * Die fünf Prozessschritte eines Verbunds; `null`, bis Entscheidungen und Prozesse genau zum angezeigten Stand gelesen sind.
 * Jeder neue Bestand, Belegstand oder Prüftag verwirft die bisherige Lesung.
 */
export function useMethodikSteps(view: VerbundView): readonly MethodikStep[] | null {
  const { scopes, scopesFailed, verbuende, evidenceStates, documents: port, listScopes, listScopeProcesses, readMethodikStand } = useWorkspace();
  const day = useReviewDay();
  const member = verbuende?.find(row => row.verbundId === view.verbund.verbundId) ?? view.verbund;
  const packageState = usePackageState(member);
  const found = scopes?.find(row => row.scopeId === member.scopeId);
  const scope = member.scopeId ? found ?? 'unreadable' : null;
  const ready = verbuende !== null || scopesFailed;
  const { getDocument } = port;
  const request = useMemo(() => ({ found, verbundId: view.verbund.verbundId, documents: view.documents, verbuende, evidenceStates, day }), [found, view.verbund.verbundId, view.documents, verbuende, evidenceStates, day]);
  const [loaded, setLoaded] = useState<TaskReads & { readonly request: typeof request }>();
  useEffect(() => {
    if (!ready) return;
    const reading = new AbortController();
    const { found: stored, verbundId, documents, day: reviewDay } = request;
    const read = async (): Promise<TaskReads> => {
      // Nacheinander: Jede Lesung kopiert ihr SSP in einen eigenen Worker.
      const readProcesses = async () => {
        const states = new Map<string, readonly SspProcessState[] | null>();
        for (const { localId, savedAt } of documents.filter(document => document.rootType === 'system-security-plan')) {
          if (reading.signal.aborted) break;
          // Ein scheiterndes SSP darf die Stände der übrigen nicht verwerfen.
          try {
            const { readSspProcessesInWorker } = await import('@/adapters/profileWorkbench');
            const result = await getDocument(localId);
            // Ein inzwischen neuer Stand gehört nicht zu Titel und Version der angezeigten Ansicht.
            states.set(localId, result.ok && result.value?.savedAt === savedAt ? await readSspProcessesInWorker(result.value.source, reading.signal) : null);
          } catch { states.set(localId, null); }
        }
        return states;
      };
      const readOrder = async (scopeId: ScopeId) => {
        const result = await readMethodikStand({ kind: 'process-order', scopeId }, reviewDay);
        if (!result.ok || !result.value.order) return null;
        const { order } = result.value;
        return displaysOrder(order, documents) ? { ...taskDecision(result.value), order } : null;
      };
      // Nur ein Prozessbezug braucht die Prozessliste aller Verbünde des Bereichs.
      const referenced = stored && foundationIndex(stored.items).active.some(item => item.category === 'leadership-input' && item.details.process);
      const [ssps, decisions, order, processes] = await Promise.all([
        stored && referenced ? listScopeProcesses(stored.scopeId).then(result => result.ok ? result.value : null) : null,
        Promise.all((stored ? decisionSubjects(stored) : []).map(async subject => {
          const result = await readMethodikStand(subject, reviewDay);
          return [decisionKey(subject), result.ok ? taskDecision(result.value) : null] as const;
        })),
        stored ? readOrder(stored.scopeId) : null,
        readProcesses(),
      ]);
      // Trägt der Bereich nach den Lesungen noch den angezeigten Stempel, gehören sie zu diesem Stand.
      const after = stored ? await listScopes() : undefined;
      const bound = Boolean(after?.ok && after.value.some(row => row.scopeId === stored?.scopeId && row.savedAt === stored.savedAt));
      // Ein hier nicht lesbares SSP belegt auch keinen Prozessbezug des Bereichs.
      const readable = ![...processes.values()].includes(null);
      return { outdated: Boolean(stored) && !bound, ssps: readable ? displayedSsps(ssps, verbundId, documents) : null, decisions: new Map(decisions), order, processes };
    };
    // Auch ein unerwartet abgebrochenes Lesen endet sichtbar als nicht auflösbar; der Stempel des Bereichs ist dann nicht bestätigt.
    void read().catch((): TaskReads => ({ outdated: Boolean(stored), ssps: null, decisions: new Map(), order: null, processes: new Map() })).then(reads => { if (!reading.signal.aborted) setLoaded({ request, ...reads }); });
    return () => reading.abort();
  }, [ready, request, listScopes, listScopeProcesses, readMethodikStand, getDocument]);
  if (loaded?.request !== request) return null;
  return deriveMethodikSteps({
    verbundId: view.verbund.verbundId, scope: loaded.outdated ? 'unreadable' : scope, day, metricsComputedAt: view.metricsComputedAt, packageState, documents: view.documents, edges: view.edges,
    ssps: loaded.ssps, decisions: loaded.decisions, order: loaded.order, processes: loaded.processes,
    evidence: evidence => found && evidenceStates?.get(evidenceStateKey(found.scopeId, evidence)),
  });
}
