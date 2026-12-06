import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { isJsonObject, readArray } from '@/domain/jsonGuards';
import { BUSINESS_PROCESS_COMPONENT_TYPE } from '@/domain/projectProps';
import { readSspValue } from '@/domain/sspAuthoring';
import { SSP_COMPONENT_PATH } from '@/domain/sspProcessEditing';
import type { ScopeSsp } from '@/domain/sspProcessIdentity';
import type { AdoptionOrigins, LocalId, VerbundId, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { useWorkspace } from '@/hooks/useWorkspace';

export type ScopeSspState =
  | { readonly status: 'loading' | 'failed' | 'no-scope' }
  | {
    readonly status: 'ready'; readonly scope: WorkspaceScope; readonly others: readonly ScopeSsp[];
    /** Die SSPs aus `others`, die anderen Verbünden gehören: die zulässigen Quellen einer Übernahme. */
    readonly sources: readonly ScopeSsp[];
    /** Das letzte Hintergrundlesen ist gescheitert; `others` ist der zuletzt gelesene, nicht erneut geprüfte Stand. */
    readonly stale: boolean;
    /** Ein Hintergrundlesen läuft; `others` ist bis zu seinem Abschluss der vorherige Stand. */
    readonly refreshing: boolean;
  };

export type ScopeFailure = 'moved' | 'unreadable';
/** Frisch gelesenes Quell-SSP; `missing`, wenn es nicht mehr im Quellverbund liegt; `own`, wenn der Quellverbund der Zielverbund ist. */
export type SourceRead = ScopeSsp | ScopeFailure | 'missing' | 'own';
/** Quellverbünde der übernommenen Prozesse, die das Speichern mitschreibt, oder der Grund, nicht zu speichern; `unproven`: ein neuer Prozess ohne Herkunftsvermerk steht auch in einem anderen SSP. */
export type AdoptionCheck = { readonly sources: readonly VerbundId[] } | ScopeFailure | 'unproven';

/** Die Herkunftsvermerke eines Speicherns, festgehalten zusammen mit dem Arbeitsstand, den es schreibt. */
export interface AdoptionRound {
  /** Ermittelt die Quellverbünde der vermerkten Übernahmen im Arbeitsstand und prüft neue Geschäftsprozesse ohne Vermerk. */
  readonly check: (working: unknown, storedSource: unknown) => Promise<AdoptionCheck>;
  /** Verwirft nach erfolgreichem Schreiben die Vermerke dieses Speicherns; später gesetzte bleiben. */
  readonly settle: () => void;
}

export type ScopeSsps = ScopeSspState & {
  readonly reload: () => void;
  /** Liest im Hintergrund neu, ohne `ready` zu verlassen; ein offener Dialog bleibt stehen. */
  readonly retry: () => void;
  /** Liest Zuordnung und Quell-SSP frisch: das SSP, wenn Ziel- und Quellverbund verschieden sind und demselben Anwendungsbereich angehören. */
  readonly readSource: (sourceVerbundId: VerbundId, sourceLocalId: LocalId) => Promise<SourceRead>;
  /** Vermerkt die Herkunft neuer Prozesse dieses Dokuments: den Quellverbund oder `null` für eine eigene Neuanlage. */
  readonly noteOrigin: (uuids: readonly string[], source: VerbundId | null) => void;
  /** Die Vermerke dieses Dokuments für den Autosave in den Entwurf; `undefined` ohne Vermerk. */
  readonly origins: () => AdoptionOrigins | undefined;
  /** Übernimmt die Vermerke eines geladenen Entwurfs; sie ersetzen Vermerke derselben UUID. */
  readonly loadOrigins: (origins: AdoptionOrigins | undefined) => void;
  /** Hält beim Beginn eines Speicherns die Vermerke dieses Dokuments fest. */
  readonly beginAdoption: () => AdoptionRound;
};

/** Kleingeschriebene UUIDs der Geschäftsprozess-Components eines SSP. */
function processUuids(source: unknown): string[] {
  return readArray(readSspValue(source, SSP_COMPONENT_PATH)).flatMap(item =>
    isJsonObject(item) && typeof item.uuid === 'string' && item.type === BUSINESS_PROCESS_COMPONENT_TYPE ? [item.uuid.toLowerCase()] : []);
}

type Workspace = ReturnType<typeof useWorkspace>;
/** `sequence` unterscheidet einen später gesetzten Vermerk derselben UUID von dem eines laufenden Speicherns. */
type NotedOrigin = { readonly source: VerbundId | null; readonly sequence: number };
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
  // Herkunft neuer Prozesse je Dokument; der Autosave schreibt sie mit dem Entwurf, ein geladener Entwurf bringt sie zurück.
  const originMap = useRef(new Map<LocalId, Map<string, NotedOrigin>>());
  const noteSequence = useRef(0);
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
      ? { status: 'ready', scope, others: loaded.others, sources: loaded.others.filter(ssp => ssp.verbundId !== verbundId), stale: loaded.stale === true, refreshing: loaded.refresh !== refresh }
      : { status: 'failed' };
  }, [scopesFailed, verbuende, scopes, scope, loaded, request, refresh, verbundId]);

  const readSource = useCallback(async (sourceVerbundId: VerbundId, sourceLocalId: LocalId): Promise<SourceRead> => {
    if (sourceVerbundId === verbundId) return 'own';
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
    const noted = originMap.current.get(localId) ?? new Map<string, NotedOrigin>();
    for (const uuid of uuids) noted.set(uuid.toLowerCase(), { source, sequence: ++noteSequence.current });
    originMap.current.set(localId, noted);
  }, [localId]);

  const origins = useCallback((): AdoptionOrigins | undefined => {
    const noted = originMap.current.get(localId);
    return noted && noted.size > 0 ? Object.fromEntries([...noted].map(([uuid, { source }]) => [uuid, source])) : undefined;
  }, [localId]);

  const loadOrigins = useCallback((loaded: AdoptionOrigins | undefined) => {
    for (const [uuid, source] of Object.entries(loaded ?? {})) noteOrigin([uuid], source);
  }, [noteOrigin]);

  const beginAdoption = useCallback((): AdoptionRound => {
    const noted = new Map(originMap.current.get(localId));
    const check = async (working: unknown, storedSource: unknown): Promise<AdoptionCheck> => {
      // Jede vermerkte Übernahme im Arbeitsstand bindet ihren Quellverbund, auch unter einer bereits gespeicherten UUID.
      const current = processUuids(working);
      const sources = new Set(current.flatMap(uuid => noted.get(uuid)?.source ?? []));
      // Nur gespeicherte Geschäftsprozesse gelten als bekannt; eine entfernte technische Component derselben UUID deckt keine Übernahme.
      const known = new Set(processUuids(storedSource));
      // Ohne Vermerk (etwa aus einem Entwurf, der ohne Vermerk gespeichert wurde) ist die Herkunft nicht belegt:
      // Führt ein anderes SSP die UUID, speichert der Editor nicht; sonst ist es eine eigene Neuanlage.
      const unknown = current.filter(uuid => !known.has(uuid) && !noted.has(uuid));
      if (unknown.length === 0) return { sources: [...sources] };
      const members = await listVerbuende();
      if (!members.ok) return 'unreadable';
      const ssps = await readSsps(members.value, localId, { listDocuments, documents });
      if (ssps === 'unreadable') return ssps;
      return ssps.some(ssp => processUuids(ssp.source).some(uuid => unknown.includes(uuid))) ? 'unproven' : { sources: [...sources] };
    };
    const settle = () => {
      const live = originMap.current.get(localId);
      for (const [uuid, { sequence }] of noted) if (live?.get(uuid)?.sequence === sequence) live.delete(uuid);
    };
    return { check, settle };
  }, [listVerbuende, listDocuments, documents, localId]);

  return useMemo(() => ({ ...state, reload, retry, readSource, noteOrigin, origins, loadOrigins, beginAdoption }),
    [state, reload, retry, readSource, noteOrigin, origins, loadOrigins, beginAdoption]);
}
