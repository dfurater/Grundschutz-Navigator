import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StorageFailure, UNSAVED_INPUT_CODE, failure } from '@/adapters/workspaceStorageFailure';
import { onWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { isLocalIdentity } from '@/app/routes';
import type { CatalogKey } from '@/domain/sourceRegistry';
import type { CatalogDelivery } from '@/domain/workspaceCatalogPin';
import { catalogDelivery, verifiedCatalogArtifacts } from '@/state/workspaceCatalogSession';
import type { WorkspaceClass1Artifact } from '@/domain/workspaceGraphModel';
import type { LocalId, VerbundId, VerbundWriteExpectation, WorkspaceResult, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import type { RequirementPackageState } from '@/domain/requirementPackage';
import { evidenceStateKey, type EvidencePickDrafts, type LocalEvidenceResolution } from '@/domain/scopeEvidence';
import type { RiskRecordDrafts } from '@/domain/riskReviews';
import type { FoundationDraft, FoundationDrafts } from '@/domain/scopeFoundations';
import { uuidKey } from '@/domain/scopeItems';
import type { ScopeBoundaryDraft } from '@/domain/scopeBoundary';
import {
  NEW_SCOPE_DRAFT, collectRestoreInputs, discardReplacedInputs, scopeDraftKey, scopedVerbundDraftKey,
  type RestoreInput, type RestorePreview, type RestoreScope,
} from '@/state/workspaceRestore';
import { CatalogContext } from '@/state/CatalogContext';
import {
  noticeForDiagnostic, quotaNearlyExhausted, withNotice, withoutNotice, type WorkspaceNoticeEntry,
} from '@/state/workspaceNotices';
import { createWorkspaceDocuments, type PendingImportTarget, type WorkspaceDocuments } from '@/state/workspaceDocuments';
import { discardDecisionDrafts } from '@/state/processDecisionDrafts';
import type { VerbundView, WorkspacePort } from '@/state/workspaceVerbundView';
import { createWorkspaceSession, type ExclusiveEntry, type WorkspaceSession } from '@/state/workspaceSession';

/** `existing`: nur einen vorhandenen Speicher öffnen; ein fehlender ergibt `null`, statt angelegt zu werden. */
export type OpenWorkspace = (existing?: boolean) => Promise<WorkspaceResult<WorkspacePort | null>>;

async function saveFoundationVersion(session: WorkspaceSession, save: () => Promise<WorkspaceResult<WorkspaceScope>>) {
  const entry = await session.enterExclusive('foundation-version');
  if (entry.status !== 'granted') return failure(new StorageFailure('WORKSPACE_VERSION_SESSION_BLOCKED'));
  try { return await save(); }
  finally { entry.release(); }
}

// Speicher und Dokumentgraph laden als eigene Chunks: Der Katalogpfad lädt sie nie.
// Ein nicht geladener Chunk oder ein Wurf wird zur redigierten Speicherdiagnose.
const storageFailed = () => failure(new StorageFailure('WORKSPACE_STORAGE_FAILED'));
const openWorkspaceStore: OpenWorkspace = (existing) =>
  import('@/adapters/workspaceStore').then(({ WorkspaceStore }) => existing ? WorkspaceStore.openExisting() : WorkspaceStore.open());
const loadView = (port: WorkspacePort, verbundId: VerbundId, class1: readonly WorkspaceClass1Artifact[], delivery: CatalogDelivery): Promise<WorkspaceResult<VerbundView | null>> =>
  import('@/state/workspaceVerbundView')
    .then(({ loadVerbundView }) => loadVerbundView(port, verbundId, class1, delivery))
    .catch(storageFailed);

const byName = (a: { readonly name: string }, b: { readonly name: string }) => a.name.localeCompare(b.name, 'de');

function rebaseFoundationDrafts(drafts: Map<string, FoundationDraft>, written: WorkspaceScope, expected: string, changed?: ReadonlySet<string>) {
  // Der Schreibvorgang hat genau diesen Stand geprüft und die übrigen Grundlagen erhalten.
  for (const [key, draft] of drafts) {
    if (draft.base !== expected) continue;
    if (changed && [draft.input.itemId, ...draft.input.supersedes].some(id => changed.has(uuidKey(id)))) continue;
    // Beim Aufheben eines Widerspruchs kann auch der Rückverweis im Gegeneintrag entfallen.
    const stored = written.items.find(row => uuidKey(row.itemId) === uuidKey(draft.input.itemId));
    if (stored && draft.input.conflictsWith.some(id => !stored.conflictsWith.some(peer => uuidKey(peer) === uuidKey(id)))) continue;
    drafts.set(key, { ...draft, base: written.savedAt });
  }
}

/** Verwirft Namens- und Eintragsentwürfe zu Bereichen, die der gelesene Bestand nicht mehr kennt. */
function pruneScopeDrafts(scopes: readonly WorkspaceScope[], ...scopeDrafts: readonly Map<string, unknown>[]): void {
  const keys = new Set([NEW_SCOPE_DRAFT, ...scopes.flatMap(({ scopeId }) => [scopeId, scopedVerbundDraftKey(scopeId)])]);
  for (const drafts of scopeDrafts) {
    for (const key of drafts.keys()) if (!keys.has(key)) drafts.delete(key);
  }
}

/** Verwirft einen Entwurf eines Bereichs nur, wenn er seit dem Sammeln unverändert ist. */
function discardScopedDraft<K, V>(drafts: Map<string, Map<K, V>>, scopeId: string, key: K, draft: V): void {
  const scoped = drafts.get(scopeId);
  if (scoped?.get(key) !== draft) return;
  scoped.delete(key);
  if (!scoped.size) drafts.delete(scopeId);
}

/** Paketzustände je `verbundId`; ein Lesefehler wird gemeldet und ergibt `null`, nie einen leeren Bestand. */
function packageMap(
  states: Awaited<ReturnType<WorkspacePort['listRequirementPackages']>>,
  report: (diagnostic: { readonly code: string }) => void,
): ReadonlyMap<string, RequirementPackageState> | null {
  if (states.ok) return new Map(states.value.map(({ verbundId, state }) => [verbundId, state]));
  report(states.diagnostic);
  return null;
}

/** Speichert einen offenen Entwurf; Stationen registrieren ihn für den Bereichswechsel. */
export type AutosaveFlush = () => Promise<WorkspaceResult<unknown>>;


/** Anzeigezustand des Abschnitts „Aufgaben“; trägt nur Verbund- und Aufgabenkennungen. */
export interface TaskViewMemory {
  /** Je `verbundId` die aufgeklappten Prozessschritte (0 bis 4). */
  readonly open: Map<string, ReadonlySet<number>>;
  /** Je `verbundId` der ausgelöste oder fokussierte Aktionslink, ohne `taskId` der Prozessschritt; Rückkehr und neue Lesung fokussieren ihn. */
  readonly returnTo: Map<string, { readonly taskId?: string; readonly step: number }>;
  /** Letzter Seitenwechsel aus einem Aufgabenlink, dessen Zielüberschrift den Fokus schon hatte (`location.key`). */
  readonly arrived: Set<string>;
}

/** Zusammen gelesener Stand einer Leitungsentscheidung; eine Entscheidung vergleicht genau diesen Stand. */
/** Offene Eingaben eines Entscheidungsdialogs. */
export interface MethodikDecisionDraft {
  readonly roleItemId: string;
  readonly party: string;
  readonly decidedAt: string;
  readonly validUntil: string;
  readonly reason: string;
  /** Inhalt der zurückzunehmenden Freigabe oder freizugebender Hash, zu dem die Eingaben begonnen wurden. */
  readonly target: string;
}

export interface VerbundViewState {
  readonly verbundId: string;
  readonly status: 'loading' | 'ready' | 'not-found' | 'failed';
  readonly view?: VerbundView;
}

export interface WorkspaceContextValue {
  /**
   * `idle` bis zum ersten Betreten des Bereichs; der Katalogpfad öffnet den Speicher nicht.
   * `deleted`, wenn die Gesamtlöschung dieses oder eines anderen Tabs den Speicher entfernt hat: Er ist nicht geöffnet.
   */
  readonly status: 'idle' | 'opening' | 'ready' | 'unavailable' | 'deleted';
  readonly verbuende: readonly WorkspaceVerbund[] | null;
  /** Anwendungsbereiche nach Namen sortiert; `null`, solange der Bestand nicht gelesen ist. */
  readonly scopes: readonly WorkspaceScope[] | null;
  /** Der letzte Bestandslauf konnte die Anwendungsbereiche nicht lesen; `scopes` ist dann kein Beleg für einen leeren Bestand. */
  readonly scopesFailed: boolean;
  /** Paketzustand je `verbundId` mit Paket; `null`, solange er nicht gelesen ist oder nicht gelesen werden konnte. */
  readonly packages: ReadonlyMap<string, RequirementPackageState> | null;
  /** Stand lokaler Belege je `evidenceStateKey()`; `null`, solange er nicht gelesen ist oder nicht gelesen werden konnte. */
  readonly evidenceStates: ReadonlyMap<string, LocalEvidenceResolution> | null;
  readonly writable: boolean;
  /** Ausgelieferte BSI-Katalogstände dieser Sitzung; nur das Manifest, keine Katalogbytes. */
  readonly catalogDelivery: CatalogDelivery;
  readonly notices: readonly WorkspaceNoticeEntry[];
  readonly verbund: VerbundViewState | null;
  readonly activate: () => void;
  readonly selectVerbund: (verbundId: string | null) => void;
  readonly reload: () => void;
  /** Liest Verbünde und Anwendungsbereiche neu, ohne Hinweise zu verwerfen oder Analysen zu verwerfen. */
  readonly refreshInventory: () => void;
  readonly listScopes: WorkspacePort['listScopes'];
  readonly listVerbuende: WorkspacePort['listVerbuende'];
  readonly listDocuments: WorkspacePort['listDocuments'];
  readonly createScope: WorkspacePort['createScope'];
  readonly renameScope: WorkspacePort['renameScope'];
  readonly saveScopeBoundary: WorkspacePort['saveScopeBoundary'];
  readonly saveScopeItem: WorkspacePort['saveScopeItem'];
  readonly deleteScope: WorkspacePort['deleteScope'];
  readonly assignVerbuende: WorkspacePort['assignVerbuende'];
  readonly changeVerbundScope: WorkspacePort['changeVerbundScope'];
  readonly createVerbund: WorkspacePort['createVerbund'];
  readonly renameVerbund: WorkspacePort['renameVerbund'];
  readonly deleteVerbund: WorkspacePort['deleteVerbund'];
  readonly setRequirementPackage: WorkspacePort['setRequirementPackage'];
  readonly clearRequirementPackage: WorkspacePort['clearRequirementPackage'];
  readonly listEvidenceCandidates: WorkspacePort['listEvidenceCandidates'];
  readonly listScopeProcesses: WorkspacePort['listScopeProcesses'];
  readonly readProcessOrder: WorkspacePort['readProcessOrder'];
  readonly addScopeEvidence: WorkspacePort['addScopeEvidence'];
  readonly assignScopeEvidence: WorkspacePort['assignScopeEvidence'];
  readonly removeScopeEvidence: WorkspacePort['removeScopeEvidence'];
  readonly refreshScopeEvidence: WorkspacePort['refreshScopeEvidence'];
  readonly addRiskRecord: WorkspacePort['addRiskRecord'];
  readonly removeRiskRecord: WorkspacePort['removeRiskRecord'];
  readonly listScopeRiskLog: WorkspacePort['listScopeRiskLog'];
  readonly listMethodikDecisions: WorkspacePort['listMethodikDecisions'];
  readonly readMethodikStand: WorkspacePort['readMethodikStand'];
  readonly appendMethodikDecision: WorkspacePort['appendMethodikDecision'];
  /** Stand der Gesamtlöschung; `pending` heißt: Der gestartete Löschrequest wartet auf eine andere Verbindung. */
  readonly deletion: 'idle' | 'deleting' | 'pending' | 'failed';
  /** Prüft unter exklusiver Koordination auf weitere Arbeitsbereich-Tabs; `granted` sperrt neue Sitzungen bis zum Verlassen. */
  readonly enterWorkspaceDeletion: () => Promise<ExclusiveEntry['status']>;
  readonly leaveWorkspaceDeletion: () => void;
  /** Startet genau einen Löschrequest; `true` erst nach dessen endgültigem nativem Erfolg. */
  readonly deleteWorkspace: () => Promise<boolean>;
  readonly dismissDeletionFailure: () => void;
  readonly exportBackup: () => Promise<WorkspaceResult<string>>;
  readonly exportVerbundBackup: (verbundId: VerbundId) => Promise<WorkspaceResult<string>>;
  /** Prüft eine Sicherungsdatei und liest die an diesen Speicher gebundene Vorschau; schreibt nichts. */
  readonly previewRestore: (bytes: Uint8Array) => Promise<WorkspaceResult<RestorePreview>>;
  /** Ersetzt den Zielbereich mit genau dieser Vorschau und verwirft danach die ersetzten Sitzungseingaben. */
  readonly restoreBackup: (preview: RestorePreview) => Promise<WorkspaceResult<void>>;
  readonly pendingRestoreInputs: (scope: RestoreScope, rowDrafts?: ReadonlyMap<string, string>) => Promise<WorkspaceResult<readonly RestoreInput[]>>;
  readonly discardRestoreInput: (input: RestoreInput, rowDrafts?: Map<string, string>) => void;
  readonly registerAutosave: (flush: AutosaveFlush) => () => void;
  /** Speichert alle registrierten Entwürfe; `false`, wenn einer nicht gespeichert werden konnte. */
  readonly flushAutosaves: () => Promise<boolean>;
  /** Dokumentoperationen der Stationen (GSPP-292). */
  readonly documents: WorkspaceDocuments;
  /** Invalidierung nur für sitzungsgebundene Profilanalysen; Dokumentzugriff bleibt stabil. */
  readonly analysisRevision: number;
  /**
   * Offene Umbenennungen je `verbundId`, nur im Arbeitsspeicher des Tabs. Löschen
   * und ein Bestand ohne den Verbund verwerfen den Eintrag.
   */
  readonly renameDrafts: Map<string, string>;
  /** Aufgeklappte Prozessschritte und Rückkehrziel der Verbund-Übersicht, nur im Arbeitsspeicher des Tabs. */
  readonly taskView: TaskViewMemory;
  /**
   * Offene Namen im Arbeitsspeicher des Tabs: Anlage eines Bereichs, Umbenennung eines Bereichs
   * oder Anlage eines Verbunds in einem Bereich. Löschen oder Ersetzen des Bereichs verwirft seine Eingaben.
   */
  readonly scopeDrafts: Map<string, string>;
  /** Offene Abgrenzungsentwürfe je `scopeId` mit dem Vergleichsstand, auf dem sie beruhen; Löschen des Bereichs verwirft sie. */
  readonly boundaryDrafts: Map<string, ScopeBoundaryDraft>;
  readonly foundationDrafts: FoundationDrafts;
  /** Offene Eingaben der Ansicht „Beleg zuordnen“; Löschen oder Ersetzen des Bereichs verwirft sie. */
  readonly evidencePickDrafts: EvidencePickDrafts;
  /** Offene Eingaben der Abschnitte „Überprüfungen“ und „Wesentliche Änderungen“; Löschen oder Ersetzen des Bereichs verwirft sie. */
  readonly riskRecordDrafts: RiskRecordDrafts;
  /** Offene Leitungsentscheidungen je `scopeId`, darin je Gegenstand und Art; Löschen des Bereichs verwirft sie. */
  readonly methodikDecisionDrafts: Map<string, Map<string, MethodikDecisionDraft>>;
  /**
   * Laufender Schreibvorgang zu einem Schlüssel aus `scopeDrafts`; er überdauert die Formularinstanz,
   * damit ein nach Routenwechsel neu aufgebautes Formular bis zu seinem Ergebnis gesperrt bleibt.
   */
  readonly pendingScopeWrite: (key: string) => Promise<WorkspaceResult<WorkspaceScope>> | undefined;
  /** Laufende Umbenennung oder Anlage im Anwendungsbereich, mit derselben Aufgabe wie `pendingScopeWrite`. */
  readonly pendingVerbundWrite: (key: string) => Promise<WorkspaceResult<WorkspaceVerbund>> | undefined;
}


const unavailable = () => Promise.resolve(storageFailed());
const unavailableWrite = <T,>(): Promise<WorkspaceResult<T>> => Promise.resolve(storageFailed());

export const WorkspaceContext = createContext<WorkspaceContextValue>({
  status: 'idle',
  verbuende: null,
  scopes: null,
  scopesFailed: false,
  packages: null,
  evidenceStates: null,
  writable: false,
  catalogDelivery: new Map(),
  notices: [],
  verbund: null,
  activate: () => undefined,
  selectVerbund: () => undefined,
  reload: () => undefined,
  refreshInventory: () => undefined,
  listScopes: unavailable,
  listVerbuende: unavailable,
  listDocuments: unavailable,
  createScope: unavailable,
  renameScope: unavailable,
  saveScopeBoundary: unavailable,
  saveScopeItem: unavailable,
  deleteScope: unavailable,
  assignVerbuende: unavailable,
  changeVerbundScope: unavailable,
  createVerbund: unavailable,
  renameVerbund: unavailable,
  deleteVerbund: unavailable,
  setRequirementPackage: unavailable,
  clearRequirementPackage: unavailable,
  listEvidenceCandidates: unavailable,
  listScopeProcesses: unavailable,
  readProcessOrder: unavailable,
  addScopeEvidence: unavailable,
  assignScopeEvidence: unavailable,
  removeScopeEvidence: unavailable,
  refreshScopeEvidence: unavailable,
  addRiskRecord: unavailable,
  removeRiskRecord: unavailable,
  listScopeRiskLog: unavailable,
  listMethodikDecisions: unavailable,
  readMethodikStand: unavailable,
  appendMethodikDecision: unavailable,
  deletion: 'idle',
  enterWorkspaceDeletion: () => Promise.resolve('unavailable'),
  leaveWorkspaceDeletion: () => undefined,
  deleteWorkspace: () => Promise.resolve(false),
  dismissDeletionFailure: () => undefined,
  exportBackup: unavailable,
  exportVerbundBackup: unavailable,
  previewRestore: unavailable,
  restoreBackup: unavailable,
  pendingRestoreInputs: unavailable,
  discardRestoreInput: () => undefined,
  renameDrafts: new Map(),
  taskView: { open: new Map(), returnTo: new Map(), arrived: new Set() },
  scopeDrafts: new Map(),
  boundaryDrafts: new Map(),
  foundationDrafts: new Map(),
  evidencePickDrafts: new Map(),
  riskRecordDrafts: new Map(),
  methodikDecisionDrafts: new Map(),
  pendingScopeWrite: () => undefined,
  pendingVerbundWrite: () => undefined,
  registerAutosave: () => () => undefined,
  flushAutosaves: () => Promise.resolve(true),
  documents: createWorkspaceDocuments({ port: null, write: unavailableWrite, quiet: unavailableWrite, class1: [], delivery: new Map(), targets: new Map() }),
  analysisRevision: 0,
});

interface PendingWrite<T> {
  readonly name: string;
  readonly run: Promise<WorkspaceResult<T>>;
}

/** Hält `run` unter `key` in `pending`, bis sein Ergebnis da ist; ein später gestarteter Vorgang zum selben Schlüssel bleibt stehen. */
function track<T>(pending: Map<string, PendingWrite<T>>, key: string, name: string, run: Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> {
  const entry = { name, run };
  pending.set(key, entry);
  void run.finally(() => { if (pending.get(key) === entry) pending.delete(key); });
  return run;
}

export function WorkspaceProvider({ open = openWorkspaceStore, session: providedSession, children }: Readonly<{
  open?: OpenWorkspace;
  session?: WorkspaceSession;
  children: ReactNode;
}>) {
  const [session] = useState(() => providedSession ?? createWorkspaceSession());
  const [deletion, setDeletion] = useState<WorkspaceContextValue['deletion']>('idle');
  // Ab dem Start der Gesamtlöschung bis zu ihrem endgültigen Ausgang: kein Öffnen, keine Meldung überholter Rückläufe.
  const [freeze] = useState(() => {
    let active = false;
    return { active: () => active, set: (next: boolean) => { active = next; } };
  });
  const exclusive = useRef<(() => void) | null>(null);
  const entryRun = useRef(0);
  const entering = useRef<Promise<unknown>>(Promise.resolve());
  const [port, setPort] = useState<WorkspacePort | null>(null);
  const [status, setStatus] = useState<WorkspaceContextValue['status']>('idle');
  const [verbuende, setVerbuende] = useState<readonly WorkspaceVerbund[] | null>(null);
  const [scopes, setScopes] = useState<readonly WorkspaceScope[] | null>(null);
  const [packages, setPackages] = useState<ReadonlyMap<string, RequirementPackageState> | null>(null);
  const [evidenceStates, setEvidenceStates] = useState<ReadonlyMap<string, LocalEvidenceResolution> | null>(null);
  const [writable, setWritable] = useState(true);
  const [notices, setNotices] = useState<readonly WorkspaceNoticeEntry[]>([]);
  const [selectedVerbundId, setSelectedVerbundId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<VerbundViewState | null>(null);
  const [revision, setRevision] = useState(0);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [analysisEpoch] = useState(() => {
    let version = 0;
    return { read: () => version, advance: () => ++version };
  });
  const analysisVersion = analysisEpoch.read;
  const invalidateAnalysis = useCallback(() => {
    setAnalysisRevision(analysisEpoch.advance());
  }, [analysisEpoch]);
  // Nach einem Schreiben, auch in einem anderen Tab: Zieldokumente können sich geändert haben, bis zur nächsten Lesung gilt kein Belegstand.
  // Ein vor dem Schreiben begonnener Lauf veröffentlicht seinen Belegstand nicht mehr; der Cleanup des Ladeeffekts käme erst beim Commit.
  const [evidenceGeneration] = useState(() => {
    let generation = 0;
    return { read: () => generation, advance: () => ++generation };
  });
  const reread = useCallback(() => {
    evidenceGeneration.advance();
    setEvidenceStates(null);
    invalidateAnalysis();
    setRevision((value) => value + 1);
  }, [invalidateAnalysis, evidenceGeneration]);
  useEffect(() => onWorkspaceChange(reread), [reread]);
  const openRef = useRef(open);
  const opening = useRef<Promise<WorkspacePort | null> | null>(null);
  const autosaves = useRef(new Set<AutosaveFlush>());
  // Von `quiet` bereits gemeldete Diagnosen: `flushAutosaves` meldet dasselbe
  // Ergebnis nicht ein zweites Mal; jede neue Diagnose ist ein neues Objekt.
  const [quietReported] = useState(() => new WeakSet<object>());
  // Ein stabiles Objekt je Provider, nur im Arbeitsspeicher dieses Tabs.
  const [importTargets] = useState(() => new Map<LocalId, Map<string, PendingImportTarget>>());
  const [renameDrafts] = useState(() => new Map<string, string>());
  const [taskView] = useState<TaskViewMemory>(() => ({ open: new Map(), returnTo: new Map(), arrived: new Set() }));
  const [scopeDrafts] = useState(() => new Map<string, string>());
  const [boundaryDrafts] = useState(() => new Map<string, ScopeBoundaryDraft>());
  const [foundationDrafts] = useState<FoundationDrafts>(() => new Map());
  const [evidencePickDrafts] = useState<EvidencePickDrafts>(() => new Map());
  const [riskRecordDrafts] = useState<RiskRecordDrafts>(() => new Map());
  const [methodikDecisionDrafts] = useState<WorkspaceContextValue['methodikDecisionDrafts']>(() => new Map());
  const [scopesFailed, setScopesFailed] = useState(false);
  // Laufende Namensschreibvorgänge bis zu ihrem Ergebnis: je `NEW_SCOPE_DRAFT` oder `scopeId`, je `verbundId`.
  const pendingScopes = useRef(new Map<string, PendingWrite<WorkspaceScope>>());
  const pendingVerbuende = useRef(new Map<string, PendingWrite<WorkspaceVerbund>>());
  const pendingFoundationWrites = useRef(new Set<Promise<WorkspaceResult<unknown>>>());
  // Vorschau und Klärung einer Wiederherstellung warten auf diese Schreibvorgänge.
  const trackScopeWrite = useCallback(<T,>(run: Promise<WorkspaceResult<T>>) => {
    const pending = pendingFoundationWrites.current;
    pending.add(run);
    void run.finally(() => { pending.delete(run); });
    return run;
  }, []);
  const { catalogs, requestCatalog } = useContext(CatalogContext);
  const class1 = useMemo(() => verifiedCatalogArtifacts(catalogs), [catalogs]);
  const delivery = useMemo(() => catalogDelivery(catalogs), [catalogs]);

  const report = useCallback((diagnostic: { readonly code: string }) => {
    if (freeze.active()) return;
    const notice = noticeForDiagnostic(diagnostic);
    if (notice === 'write-locked') setWritable(false);
    setNotices((current) => withNotice(current, notice));
  }, [freeze]);

  // Eine nicht bestätigte Schemaversion gibt das Schreiben nicht frei; Lesen und Export bleiben.
  const checkSchema = useCallback(async (store: WorkspacePort) => {
    const schema = await store.schemaStatus().catch(storageFailed);
    if (!schema.ok) {
      setWritable(false);
      report(schema.diagnostic);
    } else if (schema.value === 'newer') {
      report({ code: 'WORKSPACE_SCHEMA_NEWER' });
    } else {
      setWritable(true);
      setNotices((current) => withoutNotice(current, 'write-locked'));
    }
  }, [report]);

  const openStore = useCallback((): Promise<WorkspacePort | null> => {
    if (freeze.active()) return Promise.resolve(null);
    opening.current ??= (async () => {
      setStatus('opening');
      // Die Anmeldung wartet, solange ein anderer Tab die Gesamtlöschung vorbereitet oder ausführt.
      let waited = false;
      await session.register(() => { waited = true; });
      // Hat der andere Tab inzwischen gelöscht, legt erst ein neuer ausdrücklicher Einstieg den Speicher wieder an.
      const opened = await openRef.current(waited).catch(storageFailed);
      if (!opened.ok) {
        setStatus('unavailable');
        report(opened.diagnostic);
        return null;
      }
      if (!opened.value) {
        opening.current = null;
        foundationDrafts.clear();
        evidencePickDrafts.clear();
        riskRecordDrafts.clear();
        methodikDecisionDrafts.clear();
        setVerbuende([]);
        setScopes([]);
        setStatus('deleted');
        return null;
      }
      await checkSchema(opened.value);
      setPort(opened.value);
      setStatus('ready');
      return opened.value;
    })();
    return opening.current;
  }, [session, report, checkSchema, freeze, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts]);
  const activate = useCallback(() => { void openStore(); }, [openStore]);

  useEffect(() => () => port?.close(), [port]);

  // Eine aus dem Seitencache zurückgeholte Seite hielte einen Arbeitsstand von vor einer möglichen Löschung.
  useEffect(() => {
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted || freeze.active()) return;
      port?.close();
      session.leave();
    };
    // shortcut: Neuladen verwirft auch offene Eingaben; ein feineres Zurücksetzen lohnt erst, wenn die Seite den Seitencache tatsächlich nutzt.
    const show = (event: PageTransitionEvent) => { if (event.persisted) globalThis.location.reload(); };
    globalThis.addEventListener('pagehide', hide);
    globalThis.addEventListener('pageshow', show);
    return () => {
      globalThis.removeEventListener('pagehide', hide);
      globalThis.removeEventListener('pageshow', show);
    };
  }, [port, session, freeze]);

  // Bestand und Speicherbelegung bei jedem Öffnen, Neuladen und Schreiben.
  useEffect(() => {
    if (!port) return;
    let current = true;
    const generation = evidenceGeneration.read();
    void port.listVerbuende().then(async (result) => {
      if (!current) return;
      if (!result.ok) {
        report(result.diagnostic);
        setScopesFailed(true);
        return;
      }
      const listed = await port.listScopes().catch(storageFailed);
      if (!current) return;
      setScopesFailed(!listed.ok);
      if (listed.ok) {
        pruneScopeDrafts(listed.value, scopeDrafts, boundaryDrafts, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts);
      } else {
        report(listed.diagnostic);
      }
      setScopes(listed.ok ? [...listed.value].sort(byName) : []);
      const states = await port.listRequirementPackages().catch(storageFailed);
      if (!current) return;
      setPackages(packageMap(states, report));
      const evidence = await port.listScopeEvidence().catch(storageFailed);
      if (!current) return;
      if (!evidence.ok) report(evidence.diagnostic);
      if (generation === evidenceGeneration.read()) {
        setEvidenceStates(evidence.ok ? new Map(evidence.value.map(row => [evidenceStateKey(row.scopeId, row), row.resolution])) : null);
      }
      // Ein anderswo gelöschter Verbund hinterlässt keinen Namensentwurf im Tab.
      for (const verbundId of renameDrafts.keys()) {
        if (!result.value.some((entry) => entry.verbundId === verbundId)) renameDrafts.delete(verbundId);
      }
      setVerbuende([...result.value].sort(byName));
    });
    void port.estimate().then((result) => {
      if (!current || !result.ok) return;
      setNotices((notices) => quotaNearlyExhausted(result.value)
        ? withNotice(notices, 'quota-warning')
        : withoutNotice(notices, 'quota-warning'));
    });
    return () => { current = false; };
  }, [port, revision, report, renameDrafts, scopeDrafts, boundaryDrafts, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts, evidenceGeneration]);

  // Nur der asynchrone Rückruf schreibt; Auswahl, Ladezustand und ungültige
  // Identitäten leitet `verbund` unten ab.
  useEffect(() => {
    if (!port || selectedVerbundId === null || !isLocalIdentity(selectedVerbundId)) return;
    let current = true;
    void loadView(port, selectedVerbundId as VerbundId, class1, delivery).then((result) => {
      if (!current) return;
      if (!result.ok) {
        report(result.diagnostic);
        setLoaded({ verbundId: selectedVerbundId, status: 'failed' });
      } else if (result.value === null) {
        setLoaded({ verbundId: selectedVerbundId, status: 'not-found' });
      } else {
        setLoaded({ verbundId: selectedVerbundId, status: 'ready', view: result.value });
      }
    });
    return () => { current = false; };
  }, [port, selectedVerbundId, revision, report, class1, delivery]);

  // Ein Katalogpaar ohne Bindung fordert seinen Katalog sonst nirgends an; nur so wird der Bezugsstand prüfbar.
  useEffect(() => {
    const pending = new Set((loaded?.view?.documents ?? []).flatMap((document) => document.catalogPin?.pending ?? []));
    for (const catalogKey of pending) requestCatalog?.(catalogKey as CatalogKey);
  }, [loaded, requestCatalog]);

  const verbund = useMemo<VerbundViewState | null>(() => {
    if (selectedVerbundId === null) return null;
    if (!isLocalIdentity(selectedVerbundId)) return { verbundId: selectedVerbundId, status: 'not-found' };
    // Ein gescheitertes Öffnen ist terminal; „Neu laden“ auf der Fehlerfläche versucht es erneut.
    if (status === 'unavailable') return { verbundId: selectedVerbundId, status: 'failed' };
    // Nach der Gesamtlöschung gibt es den Verbund nicht mehr; während sie läuft, lädt ohne Port nichts.
    if (status === 'deleted') return { verbundId: selectedVerbundId, status: 'not-found' };
    if (deletion !== 'idle') return { verbundId: selectedVerbundId, status: 'failed' };
    if (loaded?.verbundId === selectedVerbundId) return loaded;
    return { verbundId: selectedVerbundId, status: 'loading' };
  }, [selectedVerbundId, loaded, status, deletion]);

  const writeTo = useCallback(async <T,>(store: WorkspacePort | null, operation: (store: WorkspacePort) => Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> => {
    if (!store) return storageFailed();
    const result = await operation(store);
    if (result.ok) reread();
    else if (result.diagnostic.code !== 'WORKSPACE_OPERATION_CANCELLED') report(result.diagnostic);
    return result;
  }, [report, reread]);
  const write = useCallback(async <T,>(operation: (store: WorkspacePort) => Promise<WorkspaceResult<T>>) => writeTo(port, operation), [port, writeTo]);
  const writeMembership = useCallback(async <T,>(operation: (store: WorkspacePort) => Promise<WorkspaceResult<T>>) => {
    return write(async (store) => {
      const result = await operation(store).catch(storageFailed);
      if (result.ok) {
        setNotices(current => withoutNotice(current, 'conflict'));
        return result;
      }
      const { code } = result.diagnostic;
      if (code !== 'WORKSPACE_SAVE_CONFLICT' && code !== 'WORKSPACE_SCOPE_NOT_FOUND') return result;
      // Eine referenzierte Scopezeile kann seit der Auswahl auch gelöscht worden sein.
      setRevision((current) => current + 1);
      return failure(new StorageFailure('WORKSPACE_SAVE_CONFLICT'));
    });
  }, [write]);

  const enterWorkspaceDeletion = useCallback((): Promise<ExclusiveEntry['status']> => {
    const run = ++entryRun.current;
    // Nacheinander: Eine noch laufende eigene Prüfung hält das Tor und sähe sonst wie ein anderer Tab aus.
    const next = entering.current.then(async (): Promise<ExclusiveEntry['status']> => {
      if (run !== entryRun.current) return 'other-sessions';
      if (exclusive.current) return 'granted';
      const entry = await session.enterExclusive();
      if (entry.status !== 'granted') return entry.status;
      // Inzwischen abgebrochen: Diese Freigabe hält niemand mehr.
      if (run !== entryRun.current) { entry.release(); return 'other-sessions'; }
      exclusive.current = entry.release;
      return 'granted';
    });
    entering.current = next;
    return next;
  }, [session]);

  const leaveWorkspaceDeletion = useCallback(() => {
    entryRun.current++;
    // Nach dem Start endet die Koordination erst mit dem endgültigen Ausgang des Löschrequests.
    if (freeze.active()) return;
    exclusive.current?.();
    exclusive.current = null;
  }, [freeze]);

  const deleteWorkspace = useCallback((): Promise<boolean> => {
    const release = exclusive.current;
    if (!port || !release || freeze.active()) return Promise.resolve(false);
    freeze.set(true);
    setDeletion('deleting');
    // Ohne Port erreicht keine Operation des Bereichs mehr den Speicher; der Adapter schließt seine Verbindung selbst.
    setPort(null);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (result: WorkspaceResult<void>) => {
        if (settled) return;
        settled = true;
        freeze.set(false);
        exclusive.current = null;
        opening.current = null;
        if (result.ok) {
          // Keine Restkopie des gelöschten Bestands im Tab.
          importTargets.clear();
          discardDecisionDrafts();
          renameDrafts.clear();
          scopeDrafts.clear();
          boundaryDrafts.clear();
          foundationDrafts.clear();
          evidencePickDrafts.clear();
          riskRecordDrafts.clear();
          methodikDecisionDrafts.clear();
          setScopesFailed(false);
          setLoaded(null);
          setVerbuende([]);
          setScopes([]);
          setPackages(null);
          setEvidenceStates(null);
          setNotices([]);
          setWritable(true);
          invalidateAnalysis();
          setDeletion('idle');
          setStatus('deleted');
        } else {
          // Der Bestand kann fortbestehen; erst ein erneutes Öffnen zeigt ihn wieder.
          setDeletion('failed');
          setStatus('unavailable');
          setNotices((current) => withNotice(current, 'storage-failed'));
        }
        release();
        resolve(result.ok);
      };
      void port.deleteAll('delete-workspace', settle).catch(storageFailed).then((first) => {
        if (settled) return;
        if (!first.ok && first.diagnostic.code === 'WORKSPACE_DELETE_PENDING') setDeletion('pending');
        else settle(first);
      });
    });
  }, [port, importTargets, renameDrafts, scopeDrafts, boundaryDrafts, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts, invalidateAnalysis, freeze]);

  const quiet = useCallback(async <T,>(operation: (store: WorkspacePort) => Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> => {
    if (!port) return storageFailed();
    const result = await operation(port).catch(storageFailed);
    // Ein inzwischen gelöschter Bereich ist kein Speicherfehler; seine Ansicht endet mit dem nächsten Bestandslauf.
    if (!result.ok && result.diagnostic.code !== 'WORKSPACE_SCOPE_NOT_FOUND') { quietReported.add(result.diagnostic); report(result.diagnostic); }
    return result;
  }, [port, report, quietReported]);
  const listDocuments = useCallback<WorkspacePort['listDocuments']>((verbundId) => quiet(store => store.listDocuments(verbundId)), [quiet]);
  const listScopes = useCallback<WorkspacePort['listScopes']>(() => quiet(store => store.listScopes()), [quiet]);
  const listVerbuende = useCallback<WorkspacePort['listVerbuende']>(() => quiet(store => store.listVerbuende()), [quiet]);
  const listEvidenceCandidates = useCallback<WorkspacePort['listEvidenceCandidates']>((scopeId) => quiet(store => store.listEvidenceCandidates(scopeId)), [quiet]);
  const listScopeRiskLog = useCallback<WorkspacePort['listScopeRiskLog']>((scopeId) => quiet(store => store.listScopeRiskLog(scopeId)), [quiet]);
  const listScopeProcesses = useCallback<WorkspacePort['listScopeProcesses']>((scopeId) => quiet(store => store.listScopeProcesses(scopeId)), [quiet]);
  const readProcessOrder = useCallback<WorkspacePort['readProcessOrder']>((scopeId) => quiet(store => store.readProcessOrder(scopeId)), [quiet]);

  const readMethodikStand = useCallback<WorkspaceContextValue['readMethodikStand']>(async (subject, day) => {
    const result = await quiet(store => store.readMethodikStand(subject, day));
    return result.ok ? { ok: true, value: { ...result.value, members: [...result.value.members].sort(byName) } } : result;
  }, [quiet]);

  const documents = useMemo(
    () => createWorkspaceDocuments({ port, write, quiet, class1, delivery, targets: importTargets, analysisVersion }),
    [port, write, quiet, class1, delivery, importTargets, analysisVersion],
  );

  const registerAutosave = useCallback((flush: AutosaveFlush) => {
    autosaves.current.add(flush);
    return () => { autosaves.current.delete(flush); };
  }, []);

  const flushAutosaves = useCallback(async () => {
    const results = await Promise.all([...autosaves.current].map((flush) => flush().catch(storageFailed)));
    const failures = results.filter((result) => !result.ok);
    // Offene Formulareingaben sperren nur das Verlassen; der Editor zeigt den Hinweis selbst.
    // Was `quiet` schon gemeldet hat (Autosave über den Dokumentenpfad), zählt nicht doppelt.
    for (const failure of failures) {
      if (!failure.ok && failure.diagnostic.code !== UNSAVED_INPUT_CODE && !quietReported.has(failure.diagnostic)) report(failure.diagnostic);
    }
    return failures.length === 0;
  }, [report, quietReported]);

  const verbundExpectation = useCallback((verbundId: VerbundId, expected?: VerbundWriteExpectation): WorkspaceResult<readonly [] | readonly [VerbundWriteExpectation]> => {
    if (expected) return { ok: true, value: [expected] };
    const row = verbuende?.find(entry => entry.verbundId === verbundId);
    if (!row?.scopeId) return { ok: true, value: [] };
    const scope = scopes?.find(entry => entry.scopeId === row.scopeId);
    if (scope) return { ok: true, value: [{ savedAt: row.savedAt, scope: { scopeId: scope.scopeId, savedAt: scope.savedAt } }] };
    const conflict = failure(new StorageFailure('WORKSPACE_SAVE_CONFLICT'));
    if (!conflict.ok) report(conflict.diagnostic);
    return conflict;
  }, [verbuende, scopes, report]);

  // Ein bestätigt geschriebener Anwendungsbereich steht sofort im Bestand, damit die folgende Ansicht ihn ohne Zwischenzustand findet.
  const keepScope = useCallback((result: WorkspaceResult<WorkspaceScope>, expected?: string, changed?: ReadonlySet<string>) => {
    if (result.ok) {
      const written = result.value;
      setScopes((current) => [...(current ?? []).filter((entry) => entry.scopeId !== written.scopeId), written].sort(byName));
      const drafts = foundationDrafts.get(written.scopeId);
      if (drafts && expected !== undefined && expected !== written.savedAt) {
        rebaseFoundationDrafts(drafts, written, expected, changed);
      }
    }
    return result;
  }, [foundationDrafts]);

  const value = useMemo<WorkspaceContextValue>(() => ({
    status,
    verbuende,
    scopes,
    scopesFailed,
    packages,
    evidenceStates,
    writable,
    catalogDelivery: delivery,
    notices,
    verbund,
    activate,
    selectVerbund: setSelectedVerbundId,
    reload: () => {
      invalidateAnalysis();
      setNotices((current) => withoutNotice(withoutNotice(current, 'conflict'), 'storage-failed'));
      setRevision((current) => current + 1);
      // Ein gescheitertes Öffnen wird erneut versucht, eine gescheiterte Schemaprüfung
      // ebenso; eine Schreibsperre durch ein neueres Speicherschema bleibt bestehen.
      if (status === 'unavailable') {
        opening.current = null;
        activate();
      } else if (port && !writable && !notices.some((entry) => entry.notice === 'write-locked')) {
        void checkSchema(port);
      }
    },
    refreshInventory: () => setRevision((current) => current + 1),
    listScopes,
    listVerbuende,
    listDocuments,
    createScope: (name) => {
      // Eine laufende Anlage mit demselben Namen, etwa nach Verlassen und Wiederöffnen der Anlageansicht, legt keinen zweiten Anwendungsbereich an.
      const pending = pendingScopes.current.get(NEW_SCOPE_DRAFT);
      if (pending?.name === name) return pending.run;
      return track(pendingScopes.current, NEW_SCOPE_DRAFT, name, (async () => keepScope(await writeTo(status === 'deleted' ? await openStore() : port, (store) => store.createScope(name))))());
    },
    renameScope: (scopeId, name, expected) =>
      track(pendingScopes.current, scopeId, name, (async () => keepScope(await write((store) => store.renameScope(scopeId, name, expected)), expected))()),
    saveScopeBoundary: async (scopeId, expected, input) => {
      const result = keepScope(await write((store) => store.saveScopeBoundary(scopeId, expected, input)), expected);
      // Nach einem Konflikt liest der Bestand den neueren Stand, den der Editor ausdrücklich übernehmen kann.
      if (!result.ok && result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT') setRevision(current => current + 1);
      return result;
    },
    saveScopeItem: (scopeId, expected, input, expectedProcess) => {
      const changed = new Set([input.itemId, ...input.supersedes].map(id => uuidKey(id.trim())));
      const save = () => write(store => store.saveScopeItem(scopeId, expected, input, ...(expectedProcess ? [expectedProcess] : [])));
      const replacing = input.supersedes.length > 0 && !scopes?.find(scope => scope.scopeId === scopeId)?.items.some(row => uuidKey(row.itemId) === uuidKey(input.itemId));
      const run = (replacing ? saveFoundationVersion(session, save) : save()).catch(storageFailed).then(written => {
        const result = keepScope(written, expected, changed);
        if (result.ok) {
          const drafts = foundationDrafts.get(scopeId);
          if (drafts) {
            for (const [key, draft] of drafts) if (draft.input === input) drafts.delete(key);
            if (!drafts.size) foundationDrafts.delete(scopeId);
          }
          setNotices(current => withoutNotice(current, 'conflict'));
        } else if (result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT') {
          setRevision(current => current + 1);
        }
        return result;
      });
      return trackScopeWrite(run);
    },
    deleteScope: async (scopeId, expected, confirmation) => {
      const result = await write(store => store.deleteScope(scopeId, expected, confirmation).catch(storageFailed));
      if (result.ok) {
        scopeDrafts.delete(scopeId);
        scopeDrafts.delete(scopedVerbundDraftKey(scopeId));
        boundaryDrafts.delete(scopeId);
        foundationDrafts.delete(scopeId);
        evidencePickDrafts.delete(scopeId);
        riskRecordDrafts.delete(scopeId);
        methodikDecisionDrafts.delete(scopeId);
      }
      else if (result.diagnostic.code === 'WORKSPACE_SAVE_CONFLICT') setRevision(current => current + 1);
      return result;
    },
    assignVerbuende: (...args) => writeMembership((store) => store.assignVerbuende(...args)),
    changeVerbundScope: (...args) => writeMembership((store) => store.changeVerbundScope(...args)),
    // Nach einer Gesamtlöschung kann eine ausdrückliche Neuanlage den Speicher wieder öffnen.
    createVerbund: async (name, scope) => {
      if (!scope) return writeTo(status === 'deleted' ? await openStore() : port, (store) => store.createVerbund(name));
      const key = scopedVerbundDraftKey(scope.scopeId);
      const pending = pendingVerbuende.current.get(key);
      if (pending) return pending.run;
      const run = writeMembership((store) => store.createVerbund(name, scope)).then(result => {
        if (result.ok && scopeDrafts.get(key)?.trim() === name) scopeDrafts.delete(key);
        return result;
      });
      return track(pendingVerbuende.current, key, name, run);
    },
    renameVerbund: (verbundId, name, expected) => track(pendingVerbuende.current, verbundId, name, (async () => {
      const snapshot = verbundExpectation(verbundId, expected);
      return snapshot.ok ? write((store) => store.renameVerbund(verbundId, name, ...snapshot.value)) : snapshot;
    })()),
    deleteVerbund: async (verbundId, expected) => {
      const snapshot = verbundExpectation(verbundId, expected);
      if (!snapshot.ok) return snapshot;
      // Auch ungespeicherte Importziele sind Dokumentinhalt (`href`); sie fallen mit dem Verbund.
      // Ohne Mitgliederliste keine Löschung: Sonst blieben deren ungespeicherte Importziele im Tab zurück.
      const listed = port ? await port.listDocuments(verbundId) : storageFailed();
      if (!listed.ok) {
        report(listed.diagnostic);
        return listed;
      }
      const members = listed.value;
      const result = await write((store) => store.deleteVerbund(verbundId, ...snapshot.value));
      // Keine Restkopie der gelöschten Inhalte im Tab, auch nicht für Browser-Zurück.
      if (result.ok) {
        setLoaded((current) => current?.verbundId === verbundId ? null : current);
        for (const member of members) importTargets.delete(member.localId);
        discardDecisionDrafts(members.map(member => member.localId));
        renameDrafts.delete(verbundId);
      }
      return result;
    },
    setRequirementPackage: (...args) => writeMembership((store) => store.setRequirementPackage(...args)),
    clearRequirementPackage: (...args) => writeMembership((store) => store.clearRequirementPackage(...args)),
    listEvidenceCandidates,
    listScopeProcesses,
    readProcessOrder,
    // Belegwriter schreiben den Bereich fort; offene Grundlagenentwürfe auf genau diesem Stand behalten ihre Eingabe.
    // Das ist sicher, weil saveScopeItem() die gespeicherten evidenceIds übernimmt und die des Entwurfs ignoriert.
    addScopeEvidence: async (scopeId, expected, ...args) => keepScope(await writeMembership((store) => store.addScopeEvidence(scopeId, expected, ...args)), expected.savedAt),
    assignScopeEvidence: async (scopeId, expected, ...args) => keepScope(await writeMembership((store) => store.assignScopeEvidence(scopeId, expected, ...args)), expected),
    removeScopeEvidence: async (scopeId, expected, ...args) => keepScope(await writeMembership((store) => store.removeScopeEvidence(scopeId, expected, ...args)), expected),
    refreshScopeEvidence: async (scopeId, expected, ...args) => keepScope(await writeMembership((store) => store.refreshScopeEvidence(scopeId, expected, ...args)), expected.savedAt),
    // Prüfbelege und Änderungsanlässe ändern keine Einträge; offene Grundlagenentwürfe auf genau diesem Stand rücken mit.
    addRiskRecord: (scopeId, expected, record) => trackScopeWrite(writeMembership((store) => store.addRiskRecord(scopeId, expected, record)).then(written => keepScope(written, expected))),
    removeRiskRecord: (scopeId, expected, ...args) => trackScopeWrite(writeMembership((store) => store.removeRiskRecord(scopeId, expected, ...args)).then(written => keepScope(written, expected))),
    listScopeRiskLog,
    listMethodikDecisions: (scopeId) => quiet((store) => store.listMethodikDecisions(scopeId)),
    readMethodikStand,
    // Eine Entscheidung schreibt nur den Stempel des Bereichs fort, in derselben Transaktion auf ihr `recordedAt`; offene Grundlagenentwürfe auf genau diesem Stand rücken mit.
    appendMethodikDecision: (input, expected) => trackScopeWrite(writeMembership((store) => store.appendMethodikDecision(input, expected)).then(written => {
      const scope = scopes?.find(entry => entry.scopeId === input.subject.scopeId && entry.savedAt === expected.savedAt);
      if (written.ok && scope) keepScope({ ok: true, value: { ...scope, savedAt: written.value.recordedAt } }, expected.savedAt);
      return written;
    })),
    deletion,
    enterWorkspaceDeletion,
    leaveWorkspaceDeletion,
    deleteWorkspace,
    dismissDeletionFailure: () => setDeletion((current) => current === 'failed' ? 'idle' : current),
    exportBackup: async () => {
      if (port) {
        const result = await port.exportBackup();
        if (!result.ok) report(result.diagnostic);
        return result;
      }
      if (freeze.active() || !notices.some((entry) => entry.notice === 'migration-failed')) return storageFailed();
      const result = await import('@/adapters/workspaceStore')
        .then(({ WorkspaceStore }) => WorkspaceStore.exportRecoveryBackup())
        .catch(storageFailed);
      if (!result.ok) report(result.diagnostic);
      return result;
    },
    exportVerbundBackup: (verbundId) => quiet((store) => store.exportVerbundBackup(verbundId)),
    previewRestore: async (bytes) => {
      // Nach einer Gesamtlöschung ist die gewählte Sicherungsdatei ein ausdrücklicher Einstieg: Er legt den Speicher neu an.
      const store = status === 'deleted' ? await openStore() : port;
      if (!store) return storageFailed();
      // Die Vorschau muss auch gerade bestätigte Grundlagenänderungen im Zielstand erfassen.
      await Promise.all(pendingFoundationWrites.current);
      const result = await store.previewRestore(bytes).catch(storageFailed);
      // Die Ansicht zeigt jeden Fehler selbst; nur die Schreibsperre ist ein Zustand des Bereichs.
      if (!result.ok && result.diagnostic.code === 'WORKSPACE_SCHEMA_NEWER') report(result.diagnostic);
      return result;
    },
    restoreBackup: async (preview) => {
      if (!port) return storageFailed();
      // Eine erst während des Schreibens begonnene Eingabe war nicht Teil der Bestätigung und bleibt offen; ihr Vergleichsstand schützt den neuen Bestand.
      const confirmed = [...riskRecordDrafts].flatMap(([scopeId, drafts]) => [...drafts].map(([key, draft]) => ({ scopeId, key, draft })));
      const confirmedDecisions = [...methodikDecisionDrafts].flatMap(([scopeId, drafts]) => [...drafts].map(([key, draft]) => ({ scopeId, key, draft })));
      const result = await (preview.kind === 'workspace' ? port.restoreBackup(preview) : port.restoreVerbundBackup(preview)).catch(storageFailed);
      if (!result.ok) {
        if (result.diagnostic.code === 'WORKSPACE_SCHEMA_NEWER') report(result.diagnostic);
        return result;
      }
      discardReplacedInputs(preview, importTargets, renameDrafts);
      // Der Gesamt-Restore ersetzt alle Anwendungsbereiche; offene Namenseingaben dazu gelten nicht mehr.
      if (preview.kind === 'workspace') {
        scopeDrafts.clear();
        boundaryDrafts.clear();
        foundationDrafts.clear();
        evidencePickDrafts.clear();
        for (const { scopeId, key, draft } of confirmed) discardScopedDraft(riskRecordDrafts, scopeId, key, draft);
        for (const { scopeId, key, draft } of confirmedDecisions) discardScopedDraft(methodikDecisionDrafts, scopeId, key, draft);
      }
      setLoaded((current) => preview.kind === 'workspace' || current?.verbundId === preview.verbundId ? null : current);
      reread();
      return result;
    },
    pendingRestoreInputs: async (scope, rowDrafts) => {
      // Die Gesamtlöschung hat alle Sitzungseingaben verworfen; ein danach geöffneter Speicher ist leer.
      if (status === 'deleted') return { ok: true, value: [] };
      if (!port) return storageFailed();
      // Laufende Schreibvorgänge entscheiden erst mit ihrem Ergebnis, ob ihre Eingabe offen bleibt.
      const names = [...pendingScopes.current.values(), ...pendingVerbuende.current.values()].map(entry => entry.run);
      await Promise.all([...names, ...pendingFoundationWrites.current]);
      // Gespeicherte Namen frisch lesen: Eine während des Wartens abgeschlossene Umbenennung fehlt im gerenderten Stand.
      const [stored, listed, storedScopes] = await Promise.all([
        port.listVerbuende().catch(storageFailed), port.listDocuments().catch(storageFailed), port.listScopes().catch(storageFailed),
      ]);
      if (!stored.ok) return stored;
      if (!listed.ok) return listed;
      if (!storedScopes.ok) return storedScopes;
      return { ok: true, value: collectRestoreInputs({
        scope, renameDrafts, rowDrafts, scopeDrafts, boundaryDrafts, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts, scopes: storedScopes.value, importTargets, verbuende: stored.value, documents: listed.value,
      }) };
    },
    discardRestoreInput: (input, rowDrafts) => {
      if (input.kind === 'evidence') {
        discardScopedDraft(evidencePickDrafts, input.scope.scopeId, input.itemId, input.draft);
        return;
      }
      if (input.kind === 'foundation') {
        discardScopedDraft(foundationDrafts, input.scope.scopeId, input.key, input.draft);
        return;
      }
      if (input.kind === 'risk') {
        discardScopedDraft(riskRecordDrafts, input.scope.scopeId, input.key, input.draft);
        return;
      }
      if (input.kind === 'decision') {
        discardScopedDraft(methodikDecisionDrafts, input.scope.scopeId, input.key, input.draft);
        return;
      }
      if (input.kind === 'boundary') {
        // Ein während der Klärung weiterbearbeiteter Entwurf bleibt offen.
        if (boundaryDrafts.get(input.scope.scopeId) === input.draft) boundaryDrafts.delete(input.scope.scopeId);
        return;
      }
      if (input.kind === 'scope') {
        // Eine während des Speicherns weitergetippte Eingabe bleibt offen.
        if (scopeDrafts.get(scopeDraftKey(input)) === input.draft) scopeDrafts.delete(scopeDraftKey(input));
        return;
      }
      if (input.kind !== 'rename') {
        importTargets.delete(input.localId);
        return;
      }
      // Eine während des Speicherns weitergetippte Umbenennung bleibt offen.
      const drafts = input.row ? rowDrafts : renameDrafts;
      if (drafts?.get(input.verbundId) === input.draft) drafts.delete(input.verbundId);
    },
    registerAutosave,
    flushAutosaves,
    documents,
    analysisRevision,
    renameDrafts,
    taskView,
    scopeDrafts,
    boundaryDrafts,
    foundationDrafts,
    evidencePickDrafts,
    riskRecordDrafts,
    methodikDecisionDrafts,
    pendingScopeWrite: (key) => pendingScopes.current.get(key)?.run,
    pendingVerbundWrite: (key) => pendingVerbuende.current.get(key)?.run,
  }), [session, status, verbuende, scopes, scopesFailed, packages, evidenceStates, scopeDrafts, boundaryDrafts, foundationDrafts, evidencePickDrafts, riskRecordDrafts, methodikDecisionDrafts, keepScope, verbundExpectation, writable, delivery, notices, verbund, activate, openStore, checkSchema, write, writeTo, writeMembership, deletion, enterWorkspaceDeletion, leaveWorkspaceDeletion, deleteWorkspace, freeze, quiet, listDocuments, listScopes, listVerbuende, listEvidenceCandidates, listScopeRiskLog, listScopeProcesses, readProcessOrder, readMethodikStand, taskView, port, report, registerAutosave, flushAutosaves, documents, importTargets, invalidateAnalysis, trackScopeWrite, analysisRevision, renameDrafts, reread]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
