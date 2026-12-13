import { useEffect, useMemo, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';

/**
 * Gespeicherte SSPs der Verbünde eines Anwendungsbereichs mit ihren Geschäftsprozessen. Liest neu bei anderem Bereich, neu gelesener
 * Verbundliste (Zuordnung, Restore, Konflikt) und nach Schreibvorgängen anderer Tabs. Bis das Ergebnis genau dieser Anfrage vorliegt
 * oder wenn das Lesen scheiterte, ist der Stand `null`: Ein Bezug gilt dann als ungeprüft, nie als aufgelöst gegen einen veralteten Stand.
 * Ein Speichern im Bereich selbst ändert die SSPs nicht und löst kein neues Lesen aus.
 */
export function useScopeProcesses(scope: WorkspaceScope): readonly ScopeProcessSsp[] | null {
  const { listScopeProcesses, verbuende } = useWorkspace();
  const [external, setExternal] = useState(0);
  useEffect(() => onWorkspaceChange(() => setExternal(value => value + 1)), []);
  const request = useMemo(() => ({ scopeId: scope.scopeId, verbuende, external }), [scope.scopeId, verbuende, external]);
  const [loaded, setLoaded] = useState<{ readonly request: typeof request; readonly ssps: readonly ScopeProcessSsp[] | null }>();
  useEffect(() => {
    let current = true;
    void listScopeProcesses(request.scopeId).then(result => {
      if (current) setLoaded({ request, ssps: result.ok ? result.value : null });
    });
    return () => { current = false; };
  }, [request, listScopeProcesses]);
  return loaded?.request === request ? loaded.ssps : null;
}
