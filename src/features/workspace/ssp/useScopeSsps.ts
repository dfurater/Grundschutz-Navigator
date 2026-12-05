import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ScopeSsp } from '@/domain/sspProcessIdentity';
import type { LocalId, VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { useWorkspace } from '@/hooks/useWorkspace';

export type ScopeSspState =
  | { readonly status: 'loading' | 'failed' | 'no-scope' }
  | { readonly status: 'ready'; readonly scope: WorkspaceScope; readonly others: readonly ScopeSsp[] };

export type ScopeSsps = ScopeSspState & { readonly reload: () => void };

/** Die gespeicherten SSPs der anderen Dokumente im Anwendungsbereich des Verbunds; das eigene SSP liefert der Editor. */
export function useScopeSsps(verbundId: VerbundId, localId: LocalId): ScopeSsps {
  const { verbuende, scopes, scopesFailed, listVerbuende, listDocuments, documents } = useWorkspace();
  const [loaded, setLoaded] = useState<{ readonly request: unknown; readonly others?: readonly ScopeSsp[] }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  // Hintergrundaktualisierung: liest neu, ohne den Zustand auf `loading` zu setzen; ein offener Dialog bleibt stehen.
  const [refresh, setRefresh] = useState(0);
  const scopeId = verbuende?.find(row => row.verbundId === verbundId)?.scopeId;
  const scope = scopes?.find(row => row.scopeId === scopeId);
  // Ein Ergebnis gilt nur für genau diese Anfrage: Bereich, Mitgliederliste, eigenes Dokument und Neuladeanforderung.
  const request = useMemo(() => ({ scope, verbuende, localId, revision }), [scope, verbuende, localId, revision]);

  // Ein anderer Tab kann SSPs oder Zuordnungen geändert haben; beim Zurückkehren wird im Hintergrund neu gelesen.
  useGlobalEventListener('window', 'focus', () => setRefresh(value => value + 1));
  useGlobalEventListener('document', 'visibilitychange', () => { if (document.visibilityState === 'visible') setRefresh(value => value + 1); });

  useEffect(() => {
    if (!scope || !verbuende) return;
    let current = true;
    const read = async (): Promise<ScopeSsp[] | undefined> => {
      const others: ScopeSsp[] = [];
      // Die Mitgliedschaft wird frisch gelesen, damit ein in einem anderen Tab umgehängter Verbund nicht mitzählt.
      const members = await listVerbuende();
      if (!members.ok) return undefined;
      for (const member of members.value.filter(row => row.scopeId === scope.scopeId)) {
        const listed = await listDocuments(member.verbundId);
        if (!listed.ok) return undefined;
        for (const summary of listed.value) {
          if (summary.rootType !== 'system-security-plan' || summary.localId === localId) continue;
          const stored = await documents.getDocument(summary.localId);
          if (!stored.ok || !stored.value) return undefined;
          others.push({ verbundId: member.verbundId, verbundName: member.name, localId: summary.localId, source: stored.value.source });
        }
      }
      return others;
    };
    void read().then(others => { if (current) setLoaded({ request, others }); });
    return () => { current = false; };
  }, [request, refresh, verbuende, scope, localId, listVerbuende, listDocuments, documents]);

  const state = useMemo((): ScopeSspState => {
    if (scopesFailed) return { status: 'failed' };
    if (verbuende === null || scopes === null) return { status: 'loading' };
    if (!scope) return { status: 'no-scope' };
    if (loaded?.request !== request) return { status: 'loading' };
    return loaded.others ? { status: 'ready', scope, others: loaded.others } : { status: 'failed' };
  }, [scopesFailed, verbuende, scopes, scope, loaded, request]);
  return useMemo(() => ({ ...state, reload }), [state, reload]);
}
