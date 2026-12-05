import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScopeSsp } from '@/domain/sspProcessIdentity';
import type { LocalId, VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { useWorkspace } from '@/hooks/useWorkspace';

export type ScopeSspState =
  | { readonly status: 'loading' | 'failed' | 'no-scope' }
  | { readonly status: 'ready'; readonly scope: WorkspaceScope; readonly others: readonly ScopeSsp[] };

export type ScopeCheck = 'same' | 'moved' | 'unreadable';

export type ScopeSsps = ScopeSspState & {
  readonly reload: () => void;
  /** Liest die Zuordnung frisch: `same`, wenn Ziel- und Quellverbund noch demselben Anwendungsbereich angehören. */
  readonly sameScope: (sourceVerbundId: string) => Promise<ScopeCheck>;
};

/** Die gespeicherten SSPs der anderen Dokumente im Anwendungsbereich des Verbunds; das eigene SSP liefert der Editor. */
export function useScopeSsps(verbundId: VerbundId, localId: LocalId): ScopeSsps {
  const { verbuende, scopes, scopesFailed, listVerbuende, listDocuments, documents, refreshInventory } = useWorkspace();
  // Der Kontext liefert `refreshInventory` je Render neu; der Effekt ruft die aktuelle Fassung, ohne davon abzuhängen.
  const refreshLatest = useRef(refreshInventory);
  useEffect(() => { refreshLatest.current = refreshInventory; });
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
    const read = async (): Promise<ScopeSsp[] | 'unreadable' | 'moved'> => {
      const others: ScopeSsp[] = [];
      // Die Mitgliedschaft wird frisch gelesen, damit ein in einem anderen Tab umgehängter Verbund nicht mitzählt.
      const members = await listVerbuende();
      if (!members.ok) return 'unreadable';
      if (members.value.find(row => row.verbundId === verbundId)?.scopeId !== scope.scopeId) return 'moved';
      for (const member of members.value.filter(row => row.scopeId === scope.scopeId)) {
        const listed = await listDocuments(member.verbundId);
        if (!listed.ok) return 'unreadable';
        for (const summary of listed.value) {
          if (summary.rootType !== 'system-security-plan' || summary.localId === localId) continue;
          const stored = await documents.getDocument(summary.localId);
          if (!stored.ok || !stored.value) return 'unreadable';
          others.push({ verbundId: member.verbundId, verbundName: member.name, localId: summary.localId, source: stored.value.source });
        }
      }
      return others;
    };
    void read().then(result => {
      if (!current) return;
      // Ist der Zielverbund inzwischen anders zugeordnet, liest der Kontext die Verbundliste neu; bis dahin gilt `loading`.
      if (result === 'moved') {
        setLoaded(undefined);
        refreshLatest.current();
        return;
      }
      // Ein gescheitertes Hintergrundlesen behält den gültigen Stand derselben Anfrage, damit ein offener Dialog seine Auswahl behält.
      setLoaded(previous => (result === 'unreadable' && previous?.request === request && previous.others)
        ? previous : { request, others: Array.isArray(result) ? result : undefined });
    });
    return () => { current = false; };
  }, [request, refresh, verbuende, scope, verbundId, localId, listVerbuende, listDocuments, documents]);

  const state = useMemo((): ScopeSspState => {
    if (scopesFailed) return { status: 'failed' };
    if (verbuende === null || scopes === null) return { status: 'loading' };
    if (!scope) return { status: 'no-scope' };
    if (loaded?.request !== request) return { status: 'loading' };
    return loaded.others ? { status: 'ready', scope, others: loaded.others } : { status: 'failed' };
  }, [scopesFailed, verbuende, scopes, scope, loaded, request]);
  const scopeKey = scope?.scopeId;
  const sameScope = useCallback(async (sourceVerbundId: string): Promise<ScopeCheck> => {
    const members = await listVerbuende();
    if (!members.ok) return 'unreadable';
    const of = (id: string) => members.value.find(row => row.verbundId === id)?.scopeId;
    return scopeKey !== undefined && of(verbundId) === scopeKey && of(sourceVerbundId) === scopeKey ? 'same' : 'moved';
  }, [listVerbuende, scopeKey, verbundId]);
  return useMemo(() => ({ ...state, reload, sameScope }), [state, reload, sameScope]);
}
