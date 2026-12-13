import { useEffect, useMemo, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import type { ScopeProcessSsp } from '@/domain/scopeProcessReference';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';

/**
 * Gespeicherte SSPs der Verbünde eines Anwendungsbereichs mit ihren Geschäftsprozessen; `null`, solange für diesen Bereich nichts
 * gelesen ist oder das letzte Lesen scheiterte. Liest neu bei geändertem Bereich, geänderter Verbundliste (Zuordnung, Restore) und nach Schreibvorgängen anderer Tabs.
 */
export function useScopeProcesses(scope: WorkspaceScope): readonly ScopeProcessSsp[] | null {
  const { listScopeProcesses, verbuende } = useWorkspace();
  const [external, setExternal] = useState(0);
  useEffect(() => onWorkspaceChange(() => setExternal(value => value + 1)), []);
  const request = useMemo(() => ({ scopeId: scope.scopeId, savedAt: scope.savedAt, verbuende, external }), [scope.scopeId, scope.savedAt, verbuende, external]);
  const [loaded, setLoaded] = useState<{ readonly request: typeof request; readonly ssps: readonly ScopeProcessSsp[] | null }>();
  useEffect(() => {
    let current = true;
    void listScopeProcesses(request.scopeId).then(result => {
      if (current) setLoaded({ request, ssps: result.ok ? result.value : null });
    });
    return () => { current = false; };
  }, [request, listScopeProcesses]);
  // Bis zum nächsten Lesen gilt der zuletzt gelesene Stand desselben Bereichs, damit ein Speichern den Zustand nicht kurz verdeckt.
  return loaded?.request.scopeId === request.scopeId ? loaded.ssps : null;
}
