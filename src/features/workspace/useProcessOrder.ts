import { useCallback, useEffect, useMemo, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { deriveProcessOrder, type ProcessOrder } from '@/domain/sspProcessOrder';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { useWorkspace } from '@/hooks/useWorkspace';

const LOADING = { order: 'loading', members: 0 } as const;
const FAILED = { order: 'failed', members: 0 } as const;

/**
 * Reihenfolge der Geschäftsprozesse eines Anwendungsbereichs aus dem gespeicherten Stand. Liest neu bei geändertem Bereich, neu gelesener
 * Verbundliste, Tageswechsel (Geltungsende einer Entscheidung) und nach Schreibvorgängen in diesem (`analysisRevision`) und in anderen Tabs. Ein Ergebnis gilt nur für
 * seinen Leseauftrag; bis zum nächsten steht `loading`, damit keine überholte Freigabe als aktuell erscheint. `members` zählt die Verbünde desselben Lesestands.
 */
export function useProcessOrder(scope: WorkspaceScope): { readonly order: ProcessOrder | 'loading' | 'failed'; readonly members: number; readonly reload: () => void } {
  const { analysisRevision, readProcessOrder, verbuende } = useWorkspace();
  const day = useReviewDay();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => onWorkspaceChange(reload), [reload]);
  const request = useMemo(() => ({ scope, verbuende, day, revision, analysisRevision }), [scope, verbuende, day, revision, analysisRevision]);
  const [loaded, setLoaded] = useState<{ readonly request: unknown; readonly order: ProcessOrder | 'failed'; readonly members: number }>();
  useEffect(() => {
    let current = true;
    const read = async () => {
      const result = await readProcessOrder(request.scope.scopeId);
      if (!result.ok) return FAILED;
      const { scope: stored, members, ssps, decisions } = result.value;
      return { order: await deriveProcessOrder(stored, ssps, decisions, request.day), members };
    };
    void read().catch(() => FAILED).then(next => { if (current) setLoaded({ request, ...next }); });
    return () => { current = false; };
  }, [request, readProcessOrder]);
  return { ...(loaded?.request === request ? loaded : LOADING), reload };
}
