import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { isJsonObject, readArray } from '@/domain/jsonGuards';
import { BUSINESS_PROCESS_COMPONENT_TYPE } from '@/domain/projectProps';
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
    /** Ein Hintergrundlesen läuft; `others` ist bis zu seinem Abschluss der vorherige Stand. */
    readonly refreshing: boolean;
  };

export type ScopeFailure = 'moved' | 'unreadable';
/** Frisch gelesenes Quell-SSP; `missing`, wenn es nicht mehr im Quellverbund liegt. */
export type SourceRead = ScopeSsp | ScopeFailure | 'missing';
/** Quellverbünde der übernommenen Prozesse, die das Speichern mitschreibt, oder der Grund, nicht zu speichern. */
export type AdoptionCheck = { readonly sources: readonly VerbundId[] } | ScopeFailure;

export type ScopeSsps = ScopeSspState & {
  readonly reload: () => void;
  /** Liest im Hintergrund neu, ohne `ready` zu verlassen; ein offener Dialog bleibt stehen. */
  readonly retry: () => void;
  /** Liest Zuordnung und Quell-SSP frisch: das SSP, wenn Ziel- und Quellverbund demselben Anwendungsbereich angehören. */
  readonly readSource: (sourceVerbundId: VerbundId, sourceLocalId: LocalId) => Promise<SourceRead>;
  /** Vermerkt die Herkunft neuer Prozesse dieses Dokuments: den Quellverbund oder `null` für eine eigene Neuanlage. */
  readonly noteOrigin: (uuids: readonly string[], source: VerbundId | null) => void;
  /** Ermittelt vor dem Speichern die Quellverbünde der gegenüber dem gespeicherten Stand neuen Geschäftsprozesse. */
  readonly checkAdopted: (working: unknown, storedSource: unknown) => Promise<AdoptionCheck>;
};

/** Kleingeschriebene UUIDs der Components eines SSP, wahlweise nur der Geschäftsprozesse. */
function componentUuids(source: unknown, processesOnly = false): string[] {
  return readArray(readSspValue(source, SSP_COMPONENT_PATH)).flatMap(item =>
    isJsonObject(item) && typeof item.uuid === 'string' && (!processesOnly || item.type === BUSINESS_PROCESS_COMPONENT_TYPE) ? [item.uuid.toLowerCase()] : []);
}

type Workspace = ReturnType<typeof useWorkspace>;
type MemberSsp = ScopeSsp & { readonly scopeId?: string };

/** Liest die gespeicherten SSPs der Verbünde außer `localId`; ein zwischen Auflisten und Lesen gelöschtes Dokument entfällt. */
async function readSsps(members: readonly WorkspaceVerbund[], localId: LocalId, { listDocuments, documents }: Pick<Workspace, 'listDocuments' | 'documents'>): Promise<MemberSsp[] | 'unreadable'> {
  const ssps: MemberSsp[] = [];
  for (const member of members) {
    const listed = await listDocuments(member.verbundId);
    if (!listed.ok) return 'unreadable';
    for (const summary of listed.value.filter(row => row.rootType === 'system-security-plan' && row.localId !== localId)) {
      const stored = await documents.getDocument(summary.localId);
      if (!stored.ok) return 'unreadable';
      if (stored.value) ssps.push({ verbundId: member.verbundId, verbundName: member.name, localId: summary.localId, source: stored.value.source, scopeId: member.scopeId });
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
  const [loaded, setLoaded] = useState<{ readonly request: unknown; readonly others?: readonly ScopeSsp[]; readonly stale?: boolean; readonly refresh: number }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  // Hintergrundaktualisierung: liest neu, ohne den Zustand auf `loading` zu setzen; ein offener Dialog bleibt stehen.
  const [refresh, setRefresh] = useState(0);
  const retry = useCallback(() => setRefresh(value => value + 1), []);
  // Herkunft neuer Prozesse je Dokument; sie gilt nur, solange dieser Editor geöffnet ist, und entfällt mit dem Verlassen.
  const origins = useRef(new Map<LocalId, Map<string, VerbundId | null>>());
  const scopeId = verbuende?.find(row => row.verbundId === verbundId)?.scopeId;
  const scope = scopes?.find(row => row.scopeId === scopeId);
  // Ein Ergebnis gilt nur für genau diese Anfrage: Bereich, Mitgliederliste, eigenes Dokument und Neuladeanforderung.
  const request = useMemo(() => ({ scope, verbuende, localId, revision }), [scope, verbuende, localId, revision]);

  // Ein anderer Tab kann SSPs oder Zuordnungen geändert haben: Er meldet jedes Schreiben, und beim Zurückkehren wird ebenfalls neu gelesen.
  useGlobalEventListener('window', 'focus', retry);
  useGlobalEventListener('document', 'visibilitychange', () => { if (document.visibilityState === 'visible') retry(); });
  // Ohne Bereich gibt es nichts neu zu lesen; eine Zuordnung aus einem anderen Tab erreicht den Tab erst über das Inventar.
  useEffect(() => onWorkspaceChange(scope ? retry : () => refreshLatest.current()), [retry, scope]);

  useEffect(() => {
    if (!scope || !verbuende) return;
    let current = true;
    const read = async (): Promise<ScopeSsp[] | ScopeFailure> => {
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
        ? { ...previous, stale: true, refresh } : { request, others: Array.isArray(result) ? result : undefined, refresh });
    });
    return () => { current = false; };
  }, [request, refresh, verbuende, scope, verbundId, localId, listVerbuende, listDocuments, documents]);

  const state = useMemo((): ScopeSspState => {
    if (scopesFailed) return { status: 'failed' };
    if (verbuende === null || scopes === null) return { status: 'loading' };
    if (!scope) return { status: 'no-scope' };
    if (loaded?.request !== request) return { status: 'loading' };
    return loaded.others
      ? { status: 'ready', scope, others: loaded.others, stale: loaded.stale === true, refreshing: loaded.refresh !== refresh }
      : { status: 'failed' };
  }, [scopesFailed, verbuende, scopes, scope, loaded, request, refresh]);

  const readSource = useCallback(async (sourceVerbundId: VerbundId, sourceLocalId: LocalId): Promise<SourceRead> => {
    const members = await listVerbuende();
    if (!members.ok) return 'unreadable';
    const of = (id: VerbundId) => members.value.find(row => row.verbundId === id);
    const own = of(verbundId)?.scopeId;
    const source = of(sourceVerbundId);
    if (own === undefined || own !== scope?.scopeId || source?.scopeId !== own) return 'moved';
    const stored = await documents.getDocument(sourceLocalId);
    if (!stored.ok) return 'unreadable';
    if (stored.value?.verbundId !== sourceVerbundId) return 'missing';
    return { verbundId: sourceVerbundId, verbundName: source.name, localId: sourceLocalId, source: stored.value.source };
  }, [listVerbuende, documents, scope, verbundId]);

  const noteOrigin = useCallback((uuids: readonly string[], source: VerbundId | null) => {
    const noted = origins.current.get(localId) ?? new Map<string, VerbundId | null>();
    for (const uuid of uuids) noted.set(uuid.toLowerCase(), source);
    origins.current.set(localId, noted);
  }, [localId]);

  const checkAdopted = useCallback(async (working: unknown, storedSource: unknown): Promise<AdoptionCheck> => {
    const known = new Set(componentUuids(storedSource));
    const added = componentUuids(working, true).filter(uuid => !known.has(uuid));
    if (added.length === 0) return { sources: [] };
    const noted = origins.current.get(localId);
    const sources = new Set(added.flatMap(uuid => noted?.get(uuid) ?? []));
    // Ohne Vermerk (nach Verlassen des Editors oder aus einem Entwurf eines anderen Tabs) gilt jedes SSP, das die UUID führt, als mögliche Quelle.
    const unknown = added.filter(uuid => !noted?.has(uuid));
    if (unknown.length === 0) return { sources: [...sources] };
    const members = await listVerbuende();
    if (!members.ok) return 'unreadable';
    const own = members.value.find(row => row.verbundId === verbundId)?.scopeId;
    const ssps = await readSsps(members.value, localId, { listDocuments, documents });
    if (ssps === 'unreadable') return ssps;
    for (const uuid of unknown) {
      const holders = ssps.filter(ssp => componentUuids(ssp.source, true).includes(uuid));
      if (holders.length === 0) continue;
      // Führt auch ein Verbund außerhalb des Bereichs die UUID, ist die Herkunft nicht eindeutig: abweisen statt raten.
      if (holders.some(ssp => own === undefined || ssp.scopeId !== own)) return 'moved';
      for (const holder of holders) sources.add(holder.verbundId as VerbundId);
    }
    return { sources: [...sources] };
  }, [listVerbuende, listDocuments, documents, verbundId, localId]);

  return useMemo(() => ({ ...state, reload, retry, readSource, noteOrigin, checkAdopted }),
    [state, reload, retry, readSource, noteOrigin, checkAdopted]);
}
