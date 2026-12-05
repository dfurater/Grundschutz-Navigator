import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isJsonObject, readArray } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import { SSP_COMPONENT_PATH } from '@/domain/sspProcessEditing';
import type { ScopeSsp } from '@/domain/sspProcessIdentity';
import type { LocalId, VerbundId, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { useWorkspace } from '@/hooks/useWorkspace';

export type ScopeSspState =
  | { readonly status: 'loading' | 'failed' | 'no-scope' }
  | {
    readonly status: 'ready'; readonly scope: WorkspaceScope; readonly others: readonly ScopeSsp[];
    /** Das letzte Hintergrundlesen ist gescheitert; `others` ist der zuletzt gelesene, nicht erneut geprüfte Stand. */
    readonly stale: boolean;
  };

export type ScopeCheck = 'same' | 'moved' | 'unreadable';

export type ScopeSsps = ScopeSspState & {
  readonly reload: () => void;
  /** Liest im Hintergrund neu, ohne `ready` zu verlassen; ein offener Dialog bleibt stehen. */
  readonly retry: () => void;
  /** Liest die Zuordnung frisch: `same`, wenn Ziel- und Quellverbund noch demselben Anwendungsbereich angehören. */
  readonly sameScope: (sourceVerbundId: string) => Promise<ScopeCheck>;
  /**
   * Prüft vor dem Speichern die Komponenten, die `working` gegenüber dem gespeicherten Stand neu trägt: `moved`, wenn eine
   * davon nur in SSPs von Verbünden außerhalb des Anwendungsbereichs dieses Verbunds vorkommt, also aus einem fremden Bereich übernommen ist.
   */
  readonly checkAdopted: (working: unknown, storedSource: unknown) => Promise<ScopeCheck>;
};

/** Kleingeschriebene UUIDs aller Components eines SSP. */
function componentUuids(source: unknown): string[] {
  return readArray(readSspValue(source, SSP_COMPONENT_PATH)).flatMap(item =>
    isJsonObject(item) && typeof item.uuid === 'string' ? [item.uuid.toLowerCase()] : []);
}

type Workspace = ReturnType<typeof useWorkspace>;

/** Liest die gespeicherten SSPs der Verbünde außer `localId`; `unreadable`, sobald ein Lesen scheitert. */
async function readSsps(members: readonly WorkspaceVerbund[], localId: LocalId, { listDocuments, documents }: Pick<Workspace, 'listDocuments' | 'documents'>): Promise<Array<ScopeSsp & { readonly scopeId?: string }> | 'unreadable'> {
  const ssps: Array<ScopeSsp & { readonly scopeId?: string }> = [];
  for (const member of members) {
    const listed = await listDocuments(member.verbundId);
    if (!listed.ok) return 'unreadable';
    for (const summary of listed.value.filter(row => row.rootType === 'system-security-plan' && row.localId !== localId)) {
      const stored = await documents.getDocument(summary.localId);
      if (!stored.ok || !stored.value) return 'unreadable';
      ssps.push({ verbundId: member.verbundId, verbundName: member.name, localId: summary.localId, source: stored.value.source, scopeId: member.scopeId });
    }
  }
  return ssps;
}

/** Die gespeicherten SSPs der anderen Dokumente im Anwendungsbereich des Verbunds; das eigene SSP liefert der Editor. */
export function useScopeSsps(verbundId: VerbundId, localId: LocalId): ScopeSsps {
  const { verbuende, scopes, scopesFailed, listVerbuende, listDocuments, documents, refreshInventory } = useWorkspace();
  // Der Kontext liefert `refreshInventory` je Render neu; der Effekt ruft die aktuelle Fassung, ohne davon abzuhängen.
  const refreshLatest = useRef(refreshInventory);
  useEffect(() => { refreshLatest.current = refreshInventory; });
  const [loaded, setLoaded] = useState<{ readonly request: unknown; readonly others?: readonly ScopeSsp[]; readonly stale?: boolean }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  // Hintergrundaktualisierung: liest neu, ohne den Zustand auf `loading` zu setzen; ein offener Dialog bleibt stehen.
  const [refresh, setRefresh] = useState(0);
  const retry = useCallback(() => setRefresh(value => value + 1), []);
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
      // Die Mitgliedschaft wird frisch gelesen, damit ein in einem anderen Tab umgehängter Verbund nicht mitzählt.
      const members = await listVerbuende();
      if (!members.ok) return 'unreadable';
      if (members.value.find(row => row.verbundId === verbundId)?.scopeId !== scope.scopeId) return 'moved';
      return readSsps(members.value.filter(row => row.scopeId === scope.scopeId), localId, { listDocuments, documents });
    };
    void read().then(result => {
      if (!current) return;
      // Ist der Zielverbund inzwischen anders zugeordnet, liest der Kontext die Verbundliste neu; bis dahin gilt `loading`.
      if (result === 'moved') {
        setLoaded(undefined);
        refreshLatest.current();
        return;
      }
      // Ein gescheitertes Hintergrundlesen behält den Stand derselben Anfrage als `stale`, damit ein offener Dialog seine Auswahl behält.
      setLoaded(previous => (result === 'unreadable' && previous?.request === request && previous.others)
        ? { ...previous, stale: true } : { request, others: Array.isArray(result) ? result : undefined });
    });
    return () => { current = false; };
  }, [request, refresh, verbuende, scope, verbundId, localId, listVerbuende, listDocuments, documents]);

  const state = useMemo((): ScopeSspState => {
    if (scopesFailed) return { status: 'failed' };
    if (verbuende === null || scopes === null) return { status: 'loading' };
    if (!scope) return { status: 'no-scope' };
    if (loaded?.request !== request) return { status: 'loading' };
    return loaded.others ? { status: 'ready', scope, others: loaded.others, stale: loaded.stale === true } : { status: 'failed' };
  }, [scopesFailed, verbuende, scopes, scope, loaded, request]);
  const scopeKey = scope?.scopeId;
  const sameScope = useCallback(async (sourceVerbundId: string): Promise<ScopeCheck> => {
    const members = await listVerbuende();
    if (!members.ok) return 'unreadable';
    const of = (id: string) => members.value.find(row => row.verbundId === id)?.scopeId;
    return scopeKey !== undefined && of(verbundId) === scopeKey && of(sourceVerbundId) === scopeKey ? 'same' : 'moved';
  }, [listVerbuende, scopeKey, verbundId]);
  const checkAdopted = useCallback(async (working: unknown, storedSource: unknown): Promise<ScopeCheck> => {
    const known = new Set(componentUuids(storedSource));
    const added = new Set(componentUuids(working).filter(uuid => !known.has(uuid)));
    if (added.size === 0) return 'same';
    const members = await listVerbuende();
    if (!members.ok) return 'unreadable';
    const own = members.value.find(row => row.verbundId === verbundId)?.scopeId;
    const ssps = await readSsps(members.value, localId, { listDocuments, documents });
    if (ssps === 'unreadable') return ssps;
    // Je neue UUID: kommt sie in einem anderen SSP vor, muss mindestens eines davon im eigenen Anwendungsbereich liegen.
    const held = (uuid: string) => ssps.filter(ssp => componentUuids(ssp.source).includes(uuid));
    const foreign = [...added].some(uuid => {
      const holders = held(uuid);
      return holders.length > 0 && !holders.some(ssp => own !== undefined && ssp.scopeId === own);
    });
    return foreign ? 'moved' : 'same';
  }, [listVerbuende, listDocuments, documents, verbundId, localId]);
  return useMemo(() => ({ ...state, reload, retry, sameScope, checkAdopted }), [state, reload, retry, sameScope, checkAdopted]);
}
