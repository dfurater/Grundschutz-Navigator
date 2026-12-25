import { useEffect, useMemo, useState } from 'react';
import type { MethodikResult } from '@/domain/methodikDecision';
import { evidenceStateKey } from '@/domain/scopeEvidence';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { SspProcessState } from '@/domain/sspProcessStates';
import { decisionKey, decisionSubjects, deriveMethodikSteps, type MethodikStep } from '@/features/workspace/methodikTasks';
import { usePackageState } from '@/features/workspace/RequirementPackageState';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundView } from '@/state/workspaceVerbundView';

interface TaskReads {
  readonly ssps: readonly ScopeProcessSsp[] | null;
  readonly decisions: ReadonlyMap<string, MethodikResult | null>;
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
  const request = useMemo(() => ({ found, documents: view.documents, verbuende, evidenceStates, day }), [found, view.documents, verbuende, evidenceStates, day]);
  const [loaded, setLoaded] = useState<TaskReads & { readonly request: typeof request }>();
  useEffect(() => {
    if (!ready) return;
    const reading = new AbortController();
    const { found: stored, documents, day: reviewDay } = request;
    const read = async (): Promise<TaskReads> => {
      const { readSspProcessesInWorker } = await import('@/adapters/profileWorkbench');
      const [ssps, decisions, processes] = await Promise.all([
        stored ? listScopeProcesses(stored.scopeId).then(result => result.ok ? result.value : null) : null,
        Promise.all((stored ? decisionSubjects(stored) : []).map(async subject => {
          const result = await readMethodikStand(subject, reviewDay);
          return [decisionKey(subject), result.ok ? result.value.result : null] as const;
        })),
        Promise.all(documents.filter(document => document.rootType === 'system-security-plan').map(async ({ localId, savedAt }) => {
          const result = await getDocument(localId);
          // Ein inzwischen neuer Stand gehört nicht zu Titel und Version der angezeigten Ansicht.
          return [localId, result.ok && result.value?.savedAt === savedAt ? await readSspProcessesInWorker(result.value.source, reading.signal) : null] as const;
        })),
      ]);
      // Trägt der Bereich nach den Lesungen noch den angezeigten Stempel, gehören sie zu diesem Stand.
      const after = stored ? await listScopes() : undefined;
      const bound = Boolean(after?.ok && after.value.some(row => row.scopeId === stored?.scopeId && row.savedAt === stored.savedAt));
      return { ssps: bound ? ssps : null, decisions: new Map(bound ? decisions : []), processes: new Map(processes) };
    };
    // Auch ein abgebrochenes Lesen, etwa ein nicht ladbarer Chunk, endet sichtbar als nicht auflösbar.
    void read().catch((): TaskReads => ({ ssps: null, decisions: new Map(), processes: new Map() })).then(reads => { if (!reading.signal.aborted) setLoaded({ request, ...reads }); });
    return () => reading.abort();
  }, [ready, request, listScopes, listScopeProcesses, readMethodikStand, getDocument]);
  if (loaded?.request !== request) return null;
  return deriveMethodikSteps({
    verbundId: view.verbund.verbundId, scope, day, metricsComputedAt: view.metricsComputedAt, packageState, documents: view.documents, edges: view.edges,
    ssps: loaded.ssps, decisions: loaded.decisions, processes: loaded.processes,
    evidence: evidence => found && evidenceStates?.get(evidenceStateKey(found.scopeId, evidence)),
  });
}
