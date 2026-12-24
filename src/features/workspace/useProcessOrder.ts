import { useCallback, useEffect, useMemo, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { deriveProcessOrder, type ProcessOrder } from '@/domain/sspProcessOrder';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useReviewDay } from '@/features/workspace/ScopeEvidence';
import { useWorkspace } from '@/hooks/useWorkspace';

/**
 * Reihenfolge der Geschäftsprozesse eines Anwendungsbereichs aus dem gespeicherten Stand. Liest neu bei geändertem Bereich, neu gelesener
 * Verbundliste, Tageswechsel (Geltungsende einer Entscheidung) und nach Schreibvorgängen in diesem (`analysisRevision`) und in anderen Tabs. Ein Ergebnis gilt nur für
 * seinen Leseauftrag; bis zum nächsten steht `loading`, damit keine überholte Freigabe als aktuell erscheint.
 */
export function useProcessOrder(scope: WorkspaceScope): { readonly order: ProcessOrder | 'loading' | 'failed'; readonly reload: () => void } {
  const { analysisRevision, readProcessOrder, verbuende } = useWorkspace();
  const day = useReviewDay();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => onWorkspaceChange(reload), [reload]);
  const request = useMemo(() => ({ scope, verbuende, day, revision, analysisRevision }), [scope, verbuende, day, revision, analysisRevision]);
  const [loaded, setLoaded] = useState<{ readonly request: unknown; readonly order: ProcessOrder | 'failed' }>();
  useEffect(() => {
    let current = true;
    const read = async () => {
      const result = await readProcessOrder(request.scope.scopeId);
      return result.ok ? deriveProcessOrder(result.value.scope, result.value.ssps, result.value.decisions, request.day) : 'failed';
    };
    void read().catch(() => 'failed' as const).then(next => { if (current) setLoaded({ request, order: next }); });
    return () => { current = false; };
  }, [request, readProcessOrder]);
  return { order: loaded?.request === request ? loaded.order : 'loading', reload };
}
