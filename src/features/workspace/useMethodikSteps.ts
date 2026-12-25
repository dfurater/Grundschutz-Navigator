import { useEffect, useMemo, useState } from 'react';
import { isJsonObject, readArray, readString } from '@/domain/jsonGuards';
import type { MethodikResult } from '@/domain/methodikDecision';
import { evidenceStateKey } from '@/domain/scopeEvidence';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import { readSspValue } from '@/domain/sspAuthoring';
import { processOwnerReferences } from '@/domain/sspProcessProjection';
import { deriveSspProcessProtection } from '@/domain/sspProcessProtection';
import { decisionKey, decisionSubjects, deriveMethodikSteps, type MethodikStep, type SspProcessState } from '@/features/workspace/methodikTasks';
import { usePackageState } from '@/features/workspace/RequirementPackageState';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { readProcessApproval, type ProcessApprovalView } from '@/features/workspace/ssp/SspProcessApproval';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundView } from '@/state/workspaceVerbundView';

function ownerText(source: unknown, component: unknown): string | undefined {
  if (!isJsonObject(component)) return undefined;
  try {
    const { roles, parties } = processOwnerReferences(source, component);
    return [...roles.map(role => readString(role.title)), ...parties.map(party => readString(party.name))].filter(Boolean).join(' · ') || undefined;
  } catch { return undefined; }
}

/** Schutzbedarf und Freigabestand je Geschäftsprozess aus dem gespeicherten SSP. */
async function readSspProcesses(source: unknown): Promise<readonly SspProcessState[]> {
  const components = readArray(readSspValue(source, ['system-implementation', 'components'])).filter(isJsonObject);
  return Promise.all(deriveSspProcessProtection(source).processes.map(async ({ uuid, path, context, cia }) => {
    const component = components.find(row => uuid !== undefined && readString(row.uuid)?.toLowerCase() === uuid.toLowerCase());
    return {
      uuid: uuid ?? path, title: readString(component?.title) ?? 'ohne Titel', owner: ownerText(source, component), context, cia,
      approval: uuid ? await readProcessApproval(source, uuid).catch((): ProcessApprovalView => ({ state: 'invalid' })) : { state: 'invalid' } as const,
    };
  }));
}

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
  const { scopes, scopesFailed, verbuende, evidenceStates, documents: port, listScopes, listScopeProcesses, readMethodikDecision } = useWorkspace();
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
    let current = true;
    const { found: stored, documents, day: reviewDay } = request;
    const read = async (): Promise<TaskReads> => {
      const [ssps, decisions, processes] = await Promise.all([
        stored ? listScopeProcesses(stored.scopeId).then(result => result.ok ? result.value : null) : null,
        Promise.all((stored ? decisionSubjects(stored) : []).map(async subject => {
          const result = await readMethodikDecision(subject, reviewDay);
          return [decisionKey(subject), result.ok ? result.value : null] as const;
        })),
        Promise.all(documents.filter(document => document.rootType === 'system-security-plan').map(async ({ localId, savedAt }) => {
          const result = await getDocument(localId);
          // Ein inzwischen neuer Stand gehört nicht zu Titel und Version der angezeigten Ansicht.
          return [localId, result.ok && result.value?.savedAt === savedAt ? await readSspProcesses(result.value.source).catch(() => null) : null] as const;
        })),
      ]);
      // Trägt der Bereich nach den Lesungen noch den angezeigten Stempel, gehören sie zu diesem Stand.
      const after = stored ? await listScopes() : undefined;
      const bound = Boolean(after?.ok && after.value.some(row => row.scopeId === stored?.scopeId && row.savedAt === stored.savedAt));
      return { ssps: bound ? ssps : null, decisions: new Map(bound ? decisions : []), processes: new Map(processes) };
    };
    void read().then(reads => { if (current) setLoaded({ request, ...reads }); });
    return () => { current = false; };
  }, [ready, request, listScopes, listScopeProcesses, readMethodikDecision, getDocument]);
  if (loaded?.request !== request) return null;
  return deriveMethodikSteps({
    verbundId: view.verbund.verbundId, scope, day, metricsComputedAt: view.metricsComputedAt, packageState, documents: view.documents,
    ssps: loaded.ssps, decisions: loaded.decisions, processes: loaded.processes,
    evidence: evidence => found && evidenceStates?.get(evidenceStateKey(found.scopeId, evidence)),
  });
}
