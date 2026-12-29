import {
  activeRole, decisionConflicts, evaluateMethodikDecision, methodikHash, methodikProjection, sameSubject, validMethodikDecision, validMethodikSubject,
  type DecisionExpectation, type DecisionStand, type LocalSubject, type MethodikDecision, type MethodikDecisionInput, type MethodikStand, type MethodikSubject, type OrderDocument, type OrderProjection,
} from '@/domain/methodikDecision';
import Dexie, { type Table } from 'dexie';
import { enforceClass2ObjectGraphInvariants } from '@/domain/oscalObjectGraph';
import { listArtifacts } from '@/domain/sourceRegistry';
import type { Class2OscalImportedDocument } from '@/domain/oscalClass2Import';
import {
  STORAGE_SCHEMA_VERSION, isVerbundName,
  type DocumentState, type LocalId, type VerbundId, type WorkspaceBinding,
  type AdoptionOrigins, type WorkspaceDraft, type WorkspaceEnvelope, type WorkspaceMeta, type WorkspaceDocumentSummary,
  type WorkspaceResult, type WorkspaceVerbund, type WorkspaceRestorePreview, type WorkspaceVerbundRestorePreview,
  type WorkspaceBackupFile, type WorkspaceVerbundBackup,
  type ScopeId, type ScopeSnapshot, type WorkspaceScope, type VerbundWriteExpectation, type ScopeMembershipExpectation,
  type ReviewBaseline, type ReviewCheckpoint, type ReviewDecision, type ReviewDecisionKind, type ReviewTrailRow,
  type ReviewTrailView, type DocumentSnapshot, type RequirementPackageExpectation,
} from '@/domain/workspaceModel';
import { buildRequirementPackage, isRequirementPackageRoot, missingStandFields, packageTitle, requirementPackageState, sameStamp, type RequirementPackageState } from '@/domain/requirementPackage';
import { snapshotDocument, assertAdmissible, assertState, pointerValue } from '@/adapters/workspaceDocumentAdmission';
import { parseAnyBackup, parseBackupFile, parseWorkspaceBackup, parseVerbundBackup, type BackupReadOptions } from '@/adapters/workspaceBackup';
import { CLASS_2_IMPORT_LIMITS } from '@/domain/oscalImportContract';
import { serializeWorkspaceJson } from '@/domain/workspaceJson';
import { exportNewerWorkspaceBackup } from '@/adapters/workspaceRecoveryStorage';
import { checkDecisionBackup, decisionsForRestore, exportWorkspaceBackupSnapshot, restoreWorkspaceBackupSnapshot, exportVerbundBackupSnapshot, restoreVerbundBackupSnapshot, readVerbundRestorePreviewSnapshot, touchedScope, writtenRow } from '@/adapters/workspaceBackupStorage';
import { exportVerbundBackupFile, exportWorkspaceBackupFile, type WorkspaceBackupExport } from '@/adapters/workspaceBackupPartExport';
import { StorageFailure, failure, reject, timestamp } from '@/adapters/workspaceStorageFailure';
import { announceWorkspaceChange } from '@/adapters/workspaceChangeSignal';
import { deleteDatabase, storedDatabaseShape, withinDeadline } from '@/adapters/workspaceDatabaseLifecycle';
import { migrateWorkspaceStorage } from '@/adapters/workspaceMigration';
import { boundaryItem, buildScopeBoundary, normalizeText, type ScopeBoundaryInput } from '@/domain/scopeBoundary';
import { validScopeEvidence, type LocalEvidenceResolution, type ScopeEvidence, type ScopeEvidenceExpectation, type ScopeEvidenceInput, type ScopeEvidenceTarget, type EvidenceCandidate } from '@/domain/scopeEvidence';
import { RISK_FRAMEWORK_SUBJECT, filterSlotEvidence } from '@/domain/riskFramework';
import { frameworkDigestOf, normalizeRiskRecord, riskLogRows, type RiskChange, type RiskLogRow, type RiskReview } from '@/domain/riskReviews';
import { hasRiskFramework, isUuid, normalizeScopeItem, sameProcess, uuidKey, validScopeItem, type ScopeContextItem, type ScopeItem, type ScopeItemProcess } from '@/domain/scopeItems';
import { BUSINESS_PROCESS_COMPONENT_TYPE } from '@/domain/projectProps';
import type { ScopeProcessExpectation, ScopeProcessSsp } from '@/domain/scopeProcessReference';
import { readSspValue } from '@/domain/sspAuthoring';
import { deriveProcessOrder, orderObstacle, readOrderSsp, type OrderSsp } from '@/domain/sspProcessOrder';
import { validAdoptionOrigins, validWorkspaceScope } from '@/adapters/workspaceBackupStructure';
import { reviewTrailInWorker } from '@/adapters/reviewTrailWork';
import { appendDecisionError, deriveReviewState, documentStamp, resolveActionReferences, sameStand, REVIEW_ACTIONS_SYSTEM, REVIEW_ACTION_TYPE_APPROVED } from '@/domain/reviewTrail';
import { documentBody } from '@/domain/documentContent';
import { isJsonObject, readArray, type JsonObject } from '@/domain/jsonGuards';
import { hasSspTargetDeletion, sspDeletionBlocked } from '@/domain/sspTargetDeletion';
import { appendProcessDecision, type ProcessDecisionInput } from '@/domain/sspProcessApproval';
import { commitSspSave, sspReadinessBlocker } from '@/domain/sspSave';
import { validateSspTargets, type TargetCategoryContext } from '@/domain/sspTargetObjects';
import { isPinnedOscalVersion } from '@/domain/oscalVersionMatrix';

export const WORKSPACE_DATABASE_NAME = 'gspp-workspace';
export const WORKSPACE_DELETE_BLOCKED_TIMEOUT_MS = 2_000;
export const WORKSPACE_OPEN_TIMEOUT_MS = 2_000;

/** Shared layout of v2 and v3. */
export const WORKSPACE_SCHEMA_V3 = Object.freeze({
  verbuende: 'verbundId',
  documents: 'localId, verbundId, rootType, oscalVersion, savedAt',
  drafts: 'localId',
  bindings: '[fromLocalId+pointer], target.localId',
  reviewTrail: '[localId+sequence], localId',
  reviewBaseline: 'localId',
  workspaceMeta: 'id',
});

/** Layout v4–v12; v5 adds only the optional `requirementPackage` field of `verbuende`, v6 only the boundary entry, v7 only the context entries in `methodikScopes.items`, v8 only the optional `adoptionOrigins` field of `drafts`, v9 only the evidence index `methodikScopes.evidence` with the item assignments `evidenceIds`, v10 only the optional institution-management designation `details.designation` of a roles entry, v11 only the optional risk framework `details.riskFramework` of a leadership input and v12 only the optional lists `riskReviews` and `riskChanges` of `methodikScopes`. */
export const WORKSPACE_SCHEMA_V12 = Object.freeze({ ...WORKSPACE_SCHEMA_V3, methodikScopes: 'scopeId' });
export const WORKSPACE_SCHEMA = Object.freeze({ ...WORKSPACE_SCHEMA_V12, methodikDecisions: 'decisionId, scopeId' });

export const WORKSPACE_SCHEMA_V1 = Object.freeze({
  verbuende: 'verbundId',
  documents: 'localId, verbundId, rootType, oscalVersion, savedAt',
  drafts: 'localId',
  bindings: '[fromLocalId+pointer], target.localId',
  workspaceMeta: 'id',
});

/** Die native Freigabe wird mit dem Dokumentenschreibvorgang atomar geschrieben. */
function schemaForVersion(version: number) {
  if (version >= 13) return WORKSPACE_SCHEMA;
  if (version >= 4) return WORKSPACE_SCHEMA_V12;
  return version >= 2 ? WORKSPACE_SCHEMA_V3 : WORKSPACE_SCHEMA_V1;
}

export interface ReviewApprovalRequest {
  /** UUID der Aktion, die der Aufrufer bereits in `metadata.actions` eingetragen hat. */
  readonly actionUuid: string;
  /** Trail-Sequenz, gegen die der Aufrufer gelesen hat; ein anderer Wert ist ein Konflikt. */
  readonly expectedSequence: number;
  readonly roleId: string;
  readonly partyUuids: readonly string[];
  readonly reason?: string;
}

/** Freigabe und Katalogsperre eines Speichervorgangs; der Guard läuft in derselben Transaktion. */
export interface ReviewApprovalWrite {
  readonly request: ReviewApprovalRequest;
  readonly guard?: ReviewGuard;
}

/** Zusätze eines expliziten Speicherns: Freigabe samt Katalogsperre und die Quellverbünde übernommener Prozesse. */
export type SaveDocumentOptions = Partial<ReviewApprovalWrite> & { readonly adoptionSources?: readonly VerbundId[] };

interface StoreDocumentOptions {
  readonly changedBindings?: readonly WorkspaceBinding[];
  readonly state?: DocumentState;
  readonly approval?: ReviewApprovalRequest;
  readonly guard?: ReviewGuard;
  readonly resetBaseline?: boolean;
  readonly adoptionSources?: readonly VerbundId[];
}

/**
 * Sperre einer Prüf- oder Freigabeaktion aus dem Verbundstand (GSPP-362). Läuft in der
 * Schreibtransaktion mit den Dokumenten und Bindungen des Verbunds und liefert einen
 * Ablehnungscode oder `null`.
 */
export type ReviewGuard = (localId: LocalId, members: readonly WorkspaceEnvelope[], bindings: readonly WorkspaceBinding[]) => string | null;

/** `approved` läuft ausschließlich über `saveDocument`; hier bleiben die Workspace-Entscheidungen. */
export interface ReviewDecisionRequest {
  readonly decision: Exclude<ReviewDecisionKind, 'approved'>;
  readonly expectedSequence: number;
  readonly withdraws?: { readonly sequence: number; readonly actionUuid: string };
  readonly roleId?: string;
  readonly partyUuids?: readonly string[];
  readonly reason?: string;
}

/** Einziger Treffer einer Suche; mehrdeutige Treffer gelten als nicht aufgelöst. */
function onlyMatch<T>(rows: readonly T[]): T | undefined { return rows.length === 1 ? rows[0] : undefined; }
/** Kleingeschriebene Root-UUID einer SSP-Quelle; `undefined` ohne gültige UUID. */
function sspRootUuid(source: unknown): string | undefined {
  const uuid = readSspValue(source, ['uuid']);
  return isUuid(uuid) ? uuidKey(uuid) : undefined;
}

/** Eintragsfelder außerhalb von `details`, die der Rahmen-Writer nicht bearbeitet; fehlende Felder entfallen. */
const ENTRY_FIELDS = ['content', 'source', 'responsibility', 'reviewDueAt'] as const;

/** Der Eintrag ohne die Eintragsfelder außerhalb von `details`. */
function withoutEntryFields(item: ScopeContextItem): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([key]) => !(ENTRY_FIELDS as readonly string[]).includes(key)));
}

function pickEntryFields(item: ScopeContextItem): Partial<Pick<ScopeContextItem, 'content' | 'source' | 'responsibility' | 'reviewDueAt'>> {
  return Object.fromEntries(ENTRY_FIELDS
    .filter(key => item[key] !== undefined).map(key => [key, item[key]]));
}

/** Der Eintrag eines Bereichs über seine `itemId` ohne Rücksicht auf die Schreibweise. */
/** Entzieht den Slots eines Risikorahmens die genannten Belege; andere Einträge bleiben unverändert. */
function withoutRiskSlotEvidence(item: ScopeItem, removed: ReadonlySet<string>): ScopeItem {
  if (removed.size === 0 || !hasRiskFramework(item)) return item;
  const riskFramework = filterSlotEvidence(item.details.riskFramework, id => !removed.has(uuidKey(id)));
  return { ...item, details: { ...item.details, riskFramework } };
}

// Ein importiertes Paar kann an beiden Enden gespeichert sein. Beim Aufheben
// entfernt derselbe CAS-Schreibvorgang auch eine spiegelbildliche Kante.
function updatedScopeItems(items: readonly ScopeItem[], current: ScopeItem | undefined, input: ScopeContextItem): ScopeItem[] {
  if (!current) return [...items, input];
  const remaining = new Set(input.conflictsWith.map(uuidKey));
  const removed = new Set(current.conflictsWith.map(uuidKey).filter(id => !remaining.has(id)));
  return items.map(row => {
    if (row === current) return input;
    if (row.category === 'scope' || !removed.has(uuidKey(row.itemId))) return row;
    return { ...row, conflictsWith: row.conflictsWith.filter(id => uuidKey(id) !== uuidKey(current.itemId)) };
  });
}

function scopeItemOf(scope: WorkspaceScope, itemId: string): ScopeItem {
  const item = scope.items.find(row => uuidKey(row.itemId) === uuidKey(itemId));
  if (!item || scope.items.some(row => row.supersedes.some(id => uuidKey(id) === uuidKey(itemId)))) reject('WORKSPACE_SCOPE_INVALID');
  return item;
}

function resourcesOf(document: WorkspaceEnvelope): JsonObject[] {
  const backMatter = documentBody(document.source, document.rootType)?.['back-matter'];
  return readArray(isJsonObject(backMatter) ? backMatter.resources : undefined).filter(isJsonObject);
}

/** Genau eine Ressource mit dieser UUID unter `back-matter/resources` des Dokuments. */
function oneResource(document: WorkspaceEnvelope, resourceUuid: string): JsonObject | undefined {
  return onlyMatch(resourcesOf(document).filter(entry => typeof entry.uuid === 'string' && uuidKey(entry.uuid) === uuidKey(resourceUuid)));
}

function hasOneResource(document: WorkspaceEnvelope, resourceUuid: string): boolean { return oneResource(document, resourceUuid) !== undefined; }

function resourceCounts(resources: readonly JsonObject[]) {
  const counts = new Map<string, number>();
  for (const { uuid } of resources) if (typeof uuid === 'string') counts.set(uuidKey(uuid), (counts.get(uuidKey(uuid)) ?? 0) + 1);
  return counts;
}

type DecisionTarget = NonNullable<ReturnType<typeof methodikProjection>>['evidenceTargets'][number]['target'];
type LocalDecisionTarget = Extract<DecisionTarget, { kind: 'local-document' }>;

/** §5/F16 bindet localId, Root- und Ressourcen-UUID. Der Root-Typ gehört zum ausgeschlossenen Byte-Stand. */
function resolveDecisionTargets(document: WorkspaceEnvelope, targets: LocalDecisionTarget[]) {
  const root = documentBody(document.source, document.rootType)?.uuid;
  if (typeof root !== 'string') return;
  const counts = resourceCounts(resourcesOf(document));
  for (const target of targets) {
    if (uuidKey(root) !== uuidKey(target.rootUuid)) continue;
    const count = target.resourceUuid ? counts.get(uuidKey(target.resourceUuid)) : 1;
    if (count) target.resolution = count === 1 ? 'present' : 'ambiguous';
  }
}

/** Als Beleg wählbare Ressourcen: UUID-Form und genau einmal vorhanden; ein Durchlauf zählt die Schlüssel. */
function selectableResources(document: WorkspaceEnvelope): EvidenceCandidate['resources'] {
  const resources = resourcesOf(document);
  const counts = resourceCounts(resources);
  return resources
    .filter((entry): entry is JsonObject & { uuid: string } => isUuid(entry.uuid) && counts.get(uuidKey(entry.uuid)) === 1)
    .map(entry => ({ uuid: entry.uuid, ...(typeof entry.title === 'string' ? { title: entry.title } : {}) }));
}

function approvalMatches(action: JsonObject, approval: ReviewApprovalRequest): boolean {
  if (action.type !== REVIEW_ACTION_TYPE_APPROVED || action.system !== REVIEW_ACTIONS_SYSTEM) return false;
  const responsible = readArray(action['responsible-parties']).filter(isJsonObject);
  if (responsible.length !== 1) return false;
  const parties = readArray(responsible[0]['party-uuids']);
  const expected = new Set(approval.partyUuids);
  return responsible[0]['role-id'] === approval.roleId && expected.size > 0 && expected.size === parties.length
    && approval.partyUuids.length === parties.length
    && parties.every(uuid => typeof uuid === 'string' && expected.has(uuid));
}

/** Checks an approval before any write and computes the stand it binds; a rejected gate throws. */
async function approvalStandFor(document: Class2OscalImportedDocument, schemaValid: boolean, state: DocumentState | undefined, approval: ReviewApprovalRequest): Promise<WorkspaceResult<DocumentSnapshot>> {
  // The approval gate holds for every caller: a schema-valid source and a stored state that is not draft.
  if (state === 'draft') reject('REVIEW_APPROVAL_BLOCKED');
  if (!schemaValid) reject('REVIEW_APPROVAL_SCHEMA');
  // Schema validity is no reference resolution: a missing or ambiguous role/party stops before any write.
  const metadata = documentBody(document.source, document.rootType)?.metadata;
  const action = readArray(isJsonObject(metadata) ? metadata.actions : undefined)
    .find(entry => isJsonObject(entry) && entry.uuid === approval.actionUuid);
  if (!isJsonObject(action) || !approvalMatches(action, approval)) reject('REVIEW_APPROVAL_INVALID');
  const findings = resolveActionReferences(action, metadata);
  if (findings.length) reject(findings[0].code);
  const work = await reviewTrailInWorker({ source: document.source, rootType: document.rootType, previous: null, baseSequence: null, diff: false });
  return work.ok ? { ok: true, value: work.value.snapshot } : work;
}

/** No singleton, cached sources, search index or document-content event payloads. */
export class WorkspaceStore {
  private readonly db: Dexie;
  private readonly restorePreviews = new WeakSet<WorkspaceRestorePreview | WorkspaceVerbundRestorePreview>();
  // Bound on use: a newer schema without one of these stores still opens for the global export.
  private get documents(): Table<WorkspaceEnvelope, LocalId> { return this.db.table('documents'); }
  private get verbuende(): Table<WorkspaceVerbund, VerbundId> { return this.db.table('verbuende'); }
  private get decisions(): Table<MethodikDecision, string> { return this.db.table('methodikDecisions'); }
  private get scopes(): Table<WorkspaceScope, ScopeId> { return this.db.table('methodikScopes'); }
  private get drafts(): Table<WorkspaceDraft, LocalId> { return this.db.table('drafts'); }
  private get bindings(): Table<WorkspaceBinding, [LocalId, string]> { return this.db.table('bindings'); }
  private get reviewTrail(): Table<ReviewTrailRow, [LocalId, number]> { return this.db.table('reviewTrail'); }
  private get reviewBaseline(): Table<ReviewBaseline, LocalId> { return this.db.table('reviewBaseline'); }
  private get meta(): Table<WorkspaceMeta, string> { return this.db.table('workspaceMeta'); }

  /** Dexie reports a fallback version for an undeclared open, so the newer path is decided once from the native version. */
  private readonly newerSchema: boolean;
  private constructor(db: Dexie, newerSchema: boolean) { this.db = db; this.newerSchema = newerSchema; }

  /** IndexedDB queues every open behind a pending `deleteDatabase`; the deadline keeps that wait terminal. */
  static open(): Promise<WorkspaceResult<WorkspaceStore>> {
    // A connection that opens after the deadline is never handed out and must not hold the database open.
    return withinDeadline(WORKSPACE_OPEN_TIMEOUT_MS, 'WORKSPACE_OPEN_TIMEOUT', expired => WorkspaceStore.openDatabase(expired), late => { if (late.ok) late.value.close(); });
  }

  /** Opens like `open()` only if the database exists; otherwise `null`, without creating it. */
  static openExisting(): Promise<WorkspaceResult<WorkspaceStore | null>> {
    return withinDeadline<WorkspaceStore | null>(WORKSPACE_OPEN_TIMEOUT_MS, 'WORKSPACE_OPEN_TIMEOUT', async expired => {
      try {
        if (!await Dexie.exists(WORKSPACE_DATABASE_NAME)) return { ok: true, value: null };
      } catch (error) { return failure(error); }
      return WorkspaceStore.openDatabase(expired);
    }, late => { if (late.ok) late.value?.close(); });
  }

  private static async openDatabase(expired: () => boolean): Promise<WorkspaceResult<WorkspaceStore>> {
    let db = new Dexie(WORKSPACE_DATABASE_NAME);
    let newerSchema = false;
    try {
      // Dynamic opening keeps newer databases readable without a downgrade.
      const exists = await Dexie.exists(WORKSPACE_DATABASE_NAME);
      // After the deadline nobody receives the store, so a late open must not recreate a deleted database.
      if (expired()) reject('WORKSPACE_OPEN_TIMEOUT');
      // A database deleted between the check and the shape read is reported as absent.
      const stored = exists ? await storedDatabaseShape(WORKSPACE_DATABASE_NAME) : undefined;
      if (!stored) {
        if (expired()) reject('WORKSPACE_OPEN_TIMEOUT');
        this.declareVersions(db);
        await db.open();
      } else {
        // Declared versions would reconcile and rewrite an unknown schema, so the stored shape decides the path.
        newerSchema = stored.version > STORAGE_SCHEMA_VERSION;
        const known = Object.keys(schemaForVersion(stored.version));
        if (newerSchema || known.some(store => !stored.stores.includes(store))) {
          if (expired()) reject('WORKSPACE_OPEN_TIMEOUT');
          db = new Dexie(WORKSPACE_DATABASE_NAME);
          await db.open();
        } else {
          this.declareVersions(db);
          await db.open();
        }
      }
      return { ok: true, value: new WorkspaceStore(db, newerSchema) };
    } catch (error) { db.close(); return failure(error); }
  }

  /**
   * Declared steps share one atomic versionchange transaction. `populate` also covers a database deleted after the shape
   * read: `open()` then creates it anew, and without its metadata row every write would fail.
   */
  private static declareVersions(db: Dexie): void {
    db.on('populate', transaction => {
      const now = timestamp();
      return transaction.table('workspaceMeta').add({ id: 'workspace', databaseId: crypto.randomUUID(), storageSchemaVersion: STORAGE_SCHEMA_VERSION, createdAt: now, savedAt: now });
    });
    db.version(1).stores(WORKSPACE_SCHEMA_V1);
    for (let version = 2; version <= STORAGE_SCHEMA_VERSION; version++) {
      db.version(version).stores(schemaForVersion(version)).upgrade(async transaction => {
        try { await migrateWorkspaceStorage(transaction, version - 1, version); }
        catch { reject('WORKSPACE_MIGRATION_FAILED'); }
      });
    }
  }

  /** Read-only rescue export after a failed migration; never creates a missing database. */
  static exportRecoveryBackup(): Promise<WorkspaceResult<string>> {
    return withinDeadline(WORKSPACE_OPEN_TIMEOUT_MS, 'WORKSPACE_OPEN_TIMEOUT', expired => WorkspaceStore.readRecoveryBackup(expired), () => undefined);
  }

  private static async readRecoveryBackup(expired: () => boolean): Promise<WorkspaceResult<string>> {
    try {
      if (!await Dexie.exists(WORKSPACE_DATABASE_NAME)) reject('WORKSPACE_STORAGE_FAILED');
      if (expired()) reject('WORKSPACE_OPEN_TIMEOUT');
      const db = new Dexie(WORKSPACE_DATABASE_NAME);
      try {
        await db.open();
        if (expired()) reject('WORKSPACE_OPEN_TIMEOUT');
        return await exportNewerWorkspaceBackup(db);
      } finally { db.close(); }
    } catch (error) { return failure(error); }
  }

  close(): void { this.db.close(); }

  private async read<T>(stores: readonly string[], operation: () => Promise<T>): Promise<WorkspaceResult<T>> {
    try {
      const present = new Set(this.db.tables.map(table => table.name));
      if (stores.some(store => !present.has(store))) reject(this.newerSchema ? 'WORKSPACE_SCHEMA_NEWER' : 'WORKSPACE_SCHEMA_INVALID');
      return { ok: true, value: await this.db.transaction('r', [...stores], operation) };
    } catch (error) { return failure(error); }
  }

  /** Every savedAt written in one transaction is its stamp; workspaceMeta.savedAt therefore bounds every issued comparison value. Without `touchMeta` the operation is a restore and issues its own stamp (`restoredStamp()`). */
  private async write<T>(operation: (stamp: string) => Promise<T>, options: {
    touchMeta?: boolean;
    announce?: boolean;
    beforeCommit?: () => Promise<void>;
  } = {}): Promise<WorkspaceResult<T>> {
    const { touchMeta = true, announce = true, beforeCommit } = options;
    try {
      if (this.newerSchema) reject('WORKSPACE_SCHEMA_NEWER');
      const value = await this.db.transaction('rw', this.db.tables, async () => {
        const meta = await this.meta.get('workspace');
        if (!meta || !Number.isInteger(meta.storageSchemaVersion) || meta.storageSchemaVersion < 1) reject('WORKSPACE_SCHEMA_INVALID');
        if (meta.storageSchemaVersion > STORAGE_SCHEMA_VERSION) reject('WORKSPACE_SCHEMA_NEWER');
        const stamp = touchMeta ? timestamp(meta.savedAt) : meta.savedAt;
        const result = await operation(stamp);
        if (touchMeta) await this.meta.put({ ...meta, savedAt: stamp });
        if (beforeCommit) await beforeCommit();
        return result;
      });
      if (announce) announceWorkspaceChange();
      return { ok: true, value };
    } catch (error) { return failure(error); }
  }

  /** `newer`: the stored schema is above this build's version; writes stay locked, reading and the global export remain. */
  async schemaStatus(): Promise<WorkspaceResult<'current' | 'newer'>> {
    if (this.newerSchema) return { ok: true, value: 'newer' };
    const meta = await this.read(['workspaceMeta'], () => this.meta.get('workspace'));
    if (!meta.ok) return meta;
    return { ok: true, value: (meta.value?.storageSchemaVersion ?? 0) > STORAGE_SCHEMA_VERSION ? 'newer' : 'current' };
  }

  listVerbuende(): Promise<WorkspaceResult<WorkspaceVerbund[]>> { return this.read(['verbuende'], () => this.verbuende.toArray()); }
  listMethodikDecisions(scopeId: ScopeId): Promise<WorkspaceResult<MethodikDecision[]>> {
    return this.read(['methodikDecisions'], () => this.decisions.where('scopeId').equals(scopeId).sortBy('sequence'));
  }

  private decisionChain(subject: MethodikSubject) {
    return this.decisions.where('scopeId').equals(subject.scopeId).filter(row => sameSubject(row.subject, subject)).sortBy('sequence');
  }

  private async decisionStand(scope: WorkspaceScope, subject: LocalSubject) {
    const members = await this.verbuende.filter(row => row.scopeId === scope.scopeId).primaryKeys();
    const memberIds = new Set(members);
    const projection = methodikProjection(scope, subject, members);
    if (!projection) return null;
    // Nur benötigte Dokumente laden, jedes einmal. Den Quellgraphen nach dem Zählen freigeben.
    const targets = new Map<LocalId, LocalDecisionTarget[]>();
    for (const { target } of projection.evidenceTargets) {
      if (target.kind !== 'local-document') continue;
      const group = targets.get(target.localId) ?? [];
      group.push(target);
      targets.set(target.localId, group);
    }
    for (const [id, group] of targets) {
      const document = await this.documents.get(id);
      if (!document || !memberIds.has(document.verbundId)) continue;
      resolveDecisionTargets(document, group);
    }
    const unresolvedEvidence = new Map(projection.evidenceTargets.flatMap(({ evidenceId, target }) =>
      target.kind === 'local-document' && target.resolution !== 'present' ? [[evidenceId, target.resolution] as const] : []));
    // Web Crypto läuft außerhalb von IndexedDB. Die Transaktion muss während des Hashens offen bleiben.
    return { hash: await Dexie.waitFor(methodikHash(projection)), unresolvedEvidence };
  }

  readMethodikStand(requested: MethodikSubject, day: string): Promise<WorkspaceResult<MethodikStand>> {
    const subject = { ...requested };
    return this.read(['methodikScopes', 'methodikDecisions', 'verbuende', 'documents'], async () => {
      if (!validMethodikSubject(subject)) reject('WORKSPACE_SCOPE_INVALID');
      const scope = await this.scopes.get(subject.scopeId);
      if (!scope) reject('WORKSPACE_SCOPE_NOT_FOUND');
      const decisions = await this.decisions.where('scopeId').equals(scope.scopeId).sortBy('sequence');
      if (subject.kind === 'process-order') {
        const { members, ssps } = await this.orderSources(scope.scopeId);
        const order = await Dexie.waitFor(deriveProcessOrder(scope, ssps, decisions, day));
        return { scope, members, decisions, result: order.decision, order };
      }
      const members = await this.verbuende.filter(row => row.scopeId === scope.scopeId).toArray();
      const chain = decisions.filter(row => sameSubject(row.subject, subject));
      const stand = await this.decisionStand(scope, subject);
      return { scope, members, decisions, result: evaluateMethodikDecision(scope, subject, chain, stand, day) };
    });
  }

  /** Gesamtreihenfolge zum Schreibzeitpunkt; ein seit der Vorlage neu gespeichertes SSP ist auch bei gleichem Hash ein anderer Lesestand. */
  private async expectedOrder(scope: WorkspaceScope, chain: readonly MethodikDecision[], documents: readonly OrderDocument[], decision: MethodikDecision['decision'], recordedAt: string) {
    const { ssps } = await this.orderSources(scope.scopeId);
    const order = await Dexie.waitFor(deriveProcessOrder(scope, ssps, chain, recordedAt.slice(0, 10)));
    const read = new Map(documents.map(row => [row.localId, row.savedAt]));
    if (read.size !== order.documents.length || order.documents.some(row => read.get(row.localId) !== row.savedAt)) reject('WORKSPACE_SAVE_CONFLICT');
    const obstacle = orderObstacle(order);
    if (obstacle === 'conflict' || (obstacle && decision === 'approved')) reject('WORKSPACE_SCOPE_INVALID');
    if (!order.current?.projection) reject('WORKSPACE_SAVE_CONFLICT');
    return { hash: order.current.hash, projection: order.current.projection };
  }

  /**
   * Dokumentiert die Erklärung mit jeder aktiven, benannten Rolle (GSPP-753, AK 5 und 6).
   * Die heutige Leitungskennzeichnung dient ausschließlich dem Rollenbefund beim Lesen.
   * Die Gesamtreihenfolge entsteht in derselben Transaktion neu aus den gespeicherten SSPs; ihre Zeile trägt die vollständige Projektion.
   */
  appendMethodikDecision(input: MethodikDecisionInput, expected: DecisionExpectation): Promise<WorkspaceResult<MethodikDecision>> {
    const { subject: requested, roleItemId, ...declaration } = input;
    const subject = { ...requested };
    const { savedAt, lastSequence, hash: expectedHash, documents = [] } = expected;
    return this.write(async recordedAt => {
      if (!validMethodikSubject(subject) || !isUuid(roleItemId)) reject('WORKSPACE_SCOPE_INVALID');
      const scope = await this.expectedScope({ scopeId: subject.scopeId, savedAt });
      const role = activeRole(scope, roleItemId);
      if (!role?.details.role) reject('WORKSPACE_SCOPE_INVALID');
      const chain = await this.decisionChain(subject);
      if (chain.length !== lastSequence) reject('WORKSPACE_SAVE_CONFLICT');
      let stand: DecisionStand | null;
      let target: { subject: LocalSubject } | { subject: Extract<MethodikSubject, { kind: 'process-order' }>; projection: OrderProjection };
      if (subject.kind === 'process-order') {
        const order = await this.expectedOrder(scope, chain, documents, declaration.decision, recordedAt);
        stand = order;
        target = { subject, projection: order.projection };
      } else {
        stand = await this.decisionStand(scope, subject);
        target = { subject };
      }
      const hash = stand?.hash;
      if (!hash || hash !== expectedHash || (declaration.decision === 'approved' && hash !== declaration.boundHash)) reject('WORKSPACE_SAVE_CONFLICT');
      const row: MethodikDecision = {
        ...declaration, ...target, scopeId: scope.scopeId, sequence: chain.length + 1, decisionId: crypto.randomUUID(), recordedAt,
        role: { itemId: role.itemId, title: normalizeText(role.details.role) },
      };
      if (!validMethodikDecision(row)) reject('WORKSPACE_SCOPE_INVALID');
      if (decisionConflicts(subject, [...chain, row]).length) reject('WORKSPACE_SAVE_CONFLICT');
      // Eine offen gebliebene Lösch- oder Restorebestätigung darf die neue Entscheidung nicht übergehen.
      await this.scopes.put(touchedScope(scope, recordedAt));
      await this.decisions.add(row);
      return row;
    }, { beforeCommit: () => checkDecisionBackup(this.db, subject.scopeId, 'append') });
  }

  listScopes(): Promise<WorkspaceResult<WorkspaceScope[]>> { return this.read(['methodikScopes'], () => this.scopes.toArray()); }
  listDocuments(verbundId?: VerbundId): Promise<WorkspaceResult<WorkspaceDocumentSummary[]>> {
    return this.read(['documents'], async () => {
      const summaries: WorkspaceDocumentSummary[] = [];
      const collection = verbundId === undefined ? this.documents.toCollection() : this.documents.where('verbundId').equals(verbundId);
      await collection.each(row => {
        const summary = writtenRow({ ...row });
        delete summary.source;
        summaries.push(summary);
      });
      return summaries;
    });
  }
  getDocument(localId: LocalId): Promise<WorkspaceResult<WorkspaceEnvelope | undefined>> { return this.read(['documents'], () => this.documents.get(localId)); }
  getDraft(localId: LocalId): Promise<WorkspaceResult<WorkspaceDraft | undefined>> { return this.read(['drafts'], () => this.drafts.get(localId)); }
  listBindings(): Promise<WorkspaceResult<WorkspaceBinding[]>> { return this.read(['bindings'], () => this.bindings.toArray()); }

  createScope(name: string): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope: WorkspaceScope = { scopeId: crypto.randomUUID() as ScopeId, name, createdAt: stamp, savedAt: stamp, items: [], evidence: [] };
      if (!validWorkspaceScope(scope)) reject('WORKSPACE_SCOPE_INVALID');
      await this.scopes.add(scope);
      return scope;
    });
  }

  renameScope(scopeId: ScopeId, name: string, expectedSavedAt: string): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      if (scope.name === name) return scope;
      const updated = { ...writtenRow(scope), name, savedAt: stamp };
      if (!validWorkspaceScope(updated)) reject('WORKSPACE_SCOPE_INVALID');
      await this.scopes.put(updated);
      return updated;
    });
  }

  /** Speichert die Abgrenzung unter CAS auf `savedAt` des Anwendungsbereichs; die `itemId` bleibt über Überarbeitungen stabil. */
  saveScopeBoundary(scopeId: ScopeId, expectedSavedAt: string, input: ScopeBoundaryInput): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const current = boundaryItem(scope.items);
      const item = buildScopeBoundary(current?.itemId ?? crypto.randomUUID(), input, current?.evidenceIds);
      if (!item) reject('WORKSPACE_SCOPE_INVALID');
      return this.putScopeItems(scope, current ? scope.items.map(row => row === current ? item : row) : [item, ...scope.items], stamp);
    });
  }

  /**
   * Legt einen Kontexteintrag an oder überarbeitet ihn unter derselben `itemId` und Kategorie, unter CAS auf `savedAt`
   * des Anwendungsbereichs. Einzelne Einträge werden nie entfernt; Korrekturen ersetzen über `supersedes`.
   */
  saveScopeItem(scopeId: ScopeId, expectedSavedAt: string, input: ScopeContextItem, expectedProcess?: ScopeProcessExpectation): Promise<WorkspaceResult<WorkspaceScope>> {
    if (hasRiskFramework(input)) return this.writeFramework(scopeId, expectedSavedAt, input, true);
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const normalized = normalizeScopeItem(input);
      if (!validScopeItem(normalized)) reject('WORKSPACE_SCOPE_INVALID');
      const current = scope.items.find(row => uuidKey(row.itemId) === uuidKey(normalized.itemId));
      // Ein Rahmeneintrag ändert sich nur über `saveRiskFramework`; ein Eintrag ohne Rahmen verlöre sonst die sieben Slots.
      if (current && (current.category !== normalized.category || hasRiskFramework(current))) reject('WORKSPACE_SCOPE_INVALID');
      // Die gespeicherte Schreibweise der `itemId` bleibt die Identität des Eintrags; Belegzuordnungen ändern nur die Beleg-Writer.
      const stored = current ? { ...normalized, itemId: current.itemId, evidenceIds: current.evidenceIds } : { ...normalized, evidenceIds: [] };
      const item = await this.resolvedProcess(scopeId, current, stored, expectedProcess);
      return this.putScopeItems(scope, updatedScopeItems(scope.items, current, item), stamp);
    });
  }

  /**
   * Legt den institutionellen Risikorahmen des Anwendungsbereichs an oder überarbeitet ihn unter derselben `itemId`, unter CAS auf
   * `savedAt` des Bereichs. Der Eintrag ist eine Leitungsvorgabe mit Anlass „Weiterer ISMS-Gegenstand“ und dem Gegenstand
   * „Institutioneller Risikorahmen“. Die Belegzuordnung des Eintrags bleibt die gespeicherte; jede Slot-Beleg-ID muss in ihr stehen.
   * Ein zweiter aktiver Rahmen im Bereich wird abgelehnt.
   */
  saveRiskFramework(scopeId: ScopeId, expectedSavedAt: string, input: ScopeContextItem): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.writeFramework(scopeId, expectedSavedAt, input, false);
  }

  private writeFramework(scopeId: ScopeId, expectedSavedAt: string, input: ScopeContextItem, editEntry: boolean): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const normalized = normalizeScopeItem(input);
      if (!hasRiskFramework(normalized)) reject('WORKSPACE_SCOPE_INVALID');
      const current = scope.items.find(row => uuidKey(row.itemId) === uuidKey(normalized.itemId));
      if (current && !hasRiskFramework(current)) reject('WORKSPACE_SCOPE_INVALID');
      const replaced = new Set(scope.items.flatMap(row => row.supersedes.map(id => uuidKey(id))));
      if (editEntry && !current) normalized.supersedes.forEach(id => replaced.add(uuidKey(id)));
      if (!current && scope.items.some(row => hasRiskFramework(row) && !replaced.has(uuidKey(row.itemId)))) reject('WORKSPACE_RISK_FRAMEWORK_EXISTS');
      // Der Slot-Writer erhält die Eintragsfelder. Über saveScopeItem sind auch Prüffrist und Kennzeichnung änderbar.
      const kept = { ...pickEntryFields(current ?? normalized) };
      if (editEntry) {
        delete kept.reviewDueAt;
        if (normalized.reviewDueAt) kept.reviewDueAt = normalized.reviewDueAt;
      }
      const item = {
        ...withoutEntryFields(normalized),
        ...kept,
        itemId: current?.itemId ?? normalized.itemId,
        // Nur die Slots kommen aus der Eingabe; übrige Detailfelder eines bestehenden Rahmens bleiben die gespeicherten.
        details: {
          ...(current?.category === 'leadership-input' ? current.details : normalized.details),
          riskFramework: normalized.details.riskFramework, purpose: 'other', subjectTitle: RISK_FRAMEWORK_SUBJECT,
        },
        evidenceIds: current?.evidenceIds ?? [],
        conflictsWith: editEntry ? normalized.conflictsWith : current?.conflictsWith ?? [],
        supersedes: current?.supersedes ?? (editEntry ? normalized.supersedes : []),
      } as ScopeContextItem;
      if (!validScopeItem(item)) reject('WORKSPACE_SCOPE_INVALID');
      return this.putScopeItems(scope, updatedScopeItems(scope.items, current, item), stamp);
    });
  }

  /**
   * Prozessbezug einer Leitungsvorgabe in Store-Schreibweise. Ein unveränderter Bezug bleibt in seiner gespeicherten Form erhalten,
   * auch wenn sein Ziel fehlt (offene Referenz, Scope-Vertrag §7 Nr. 5); ein neuer oder geänderter muss im Bestand auflösen.
   * Ein anders geschriebener Schlüssel, unter dem exakt eine andere Verbund- oder Dokumentzeile steht, ist ein geänderter Bezug.
   * Ein neuer oder geänderter Bezug verlangt die Vergleichswerte von Ziel-SSP und Zielverbund (Scope-Vertrag §7 Nr. 2).
   */
  private async resolvedProcess(scopeId: ScopeId, current: ScopeItem | undefined, item: ScopeContextItem, expected: ScopeProcessExpectation | undefined): Promise<ScopeContextItem> {
    if (item.category !== 'leadership-input' || !item.details.process) return item;
    const requested = item.details.process;
    const stored = current?.category === 'leadership-input' ? current.details.process : undefined;
    const unchanged = stored && sameProcess(stored, requested)
      && (requested.verbundId === stored.verbundId || !await this.verbuende.get(requested.verbundId as VerbundId))
      && (requested.sspLocalId === stored.sspLocalId || !await this.documents.get(requested.sspLocalId as LocalId));
    const process = unchanged ? stored : await this.processInScope(scopeId, requested, expected);
    if (!process) reject('WORKSPACE_SCOPE_INVALID');
    return { ...item, details: { ...item.details, process } };
  }

  /**
   * Löst einen Prozessbezug auf: Verbund und SSP über den exakten Schlüssel, sonst über den einzigen Treffer ohne Rücksicht
   * auf die Schreibweise; danach gehört der Verbund exakt zum Bereich, die SSP exakt zu diesem Verbund, und sie enthält eine
   * `business-process`-Komponente mit der Prozess-UUID, und kein weiteres Dokument des Bereichs trägt ihre Root-UUID. Die SSP und
   * der Verbund, dem sie gehört, müssen den Vergleichswerten gleichen, sonst `WORKSPACE_SAVE_CONFLICT`, auch wenn die SSP fehlt. Liefert den Bezug mit den
   * gespeicherten Schlüsseln und der Komponenten-UUID.
   */
  private async processInScope(scopeId: ScopeId, process: ScopeItemProcess, expected: ScopeProcessExpectation | undefined): Promise<ScopeItemProcess | undefined> {
    const verbund = await this.verbuende.get(process.verbundId as VerbundId)
      ?? onlyMatch(await this.verbuende.filter(row => uuidKey(row.verbundId) === uuidKey(process.verbundId)).toArray());
    const loose = await this.documents.filter(row => uuidKey(row.localId) === uuidKey(process.sspLocalId)).toArray();
    const ssp = await this.documents.get(process.sspLocalId as LocalId) ?? onlyMatch(loose);
    // Ein Schlüssel, der ohne Schreibweise mehrere Dokumente trifft, benennt kein Ziel.
    if (!ssp && loose.length > 1) return undefined;
    // Vergleichssatz: die gewählte SSP und der Verbund, dem sie gehört; ein seit dem Lesen gelöschtes Ziel ist ein Konflikt.
    if (!expected || ssp?.savedAt !== expected.savedAt || (await this.verbuende.get(ssp.verbundId))?.savedAt !== expected.verbundSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    if (verbund?.scopeId !== scopeId || ssp.verbundId !== verbund.verbundId || ssp.rootType !== 'system-security-plan') return undefined;
    const root = sspRootUuid(ssp.source);
    if (root !== undefined && (await this.scopeSspRows(scopeId)).some(row => row.localId !== ssp.localId && row.rootUuid === root)) return undefined;
    // Genau eine Geschäftsprozess-Component mit dieser UUID; eine doppelt geführte UUID benennt keinen Prozess.
    const component = onlyMatch(readArray(readSspValue(ssp.source, ['system-implementation', 'components'])).filter(entry => isJsonObject(entry)
      && entry.type === BUSINESS_PROCESS_COMPONENT_TYPE && typeof entry.uuid === 'string' && uuidKey(entry.uuid) === uuidKey(process.processUuid)));
    return isJsonObject(component) ? { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: component.uuid as string } : undefined;
  }

  private async putScopeItems(scope: WorkspaceScope, items: readonly ScopeItem[], stamp: string, evidence = scope.evidence): Promise<WorkspaceScope> {
    const updated: WorkspaceScope = { ...writtenRow(scope), items, evidence, savedAt: stamp };
    if (!validWorkspaceScope(updated)) reject('WORKSPACE_SCOPE_INVALID');
    await this.scopes.put(updated);
    return updated;
  }

  /**
   * Stand jedes lokalen Belegs aller Anwendungsbereiche. Ein fehlendes Dokument, ein Dokument eines Verbunds außerhalb des
   * Anwendungsbereichs oder eine nicht genau einmal vorhandene Ressource ist nicht auflösbar; der Content-Hash entsteht im Worker nur bei gleichem Stempel wie beim Anforderungspaket.
   */
  async listScopeEvidence(): Promise<WorkspaceResult<{ scopeId: ScopeId; evidenceId: string; target: ScopeEvidenceTarget; resolution: LocalEvidenceResolution }[]>> {
    try {
      const listed = await this.read(['methodikScopes'], () => this.scopes.toArray());
      if (!listed.ok) return listed;
      const rows: { scopeId: ScopeId; evidenceId: string; target: ScopeEvidenceTarget; resolution: LocalEvidenceResolution }[] = [];
      // Je Ziel eine eigene Lesung: Höchstens eine Quelle ist zugleich im Speicher. Derselbe Dokumentstand wird je Lauf einmal gehasht.
      const hashed = new Map<string, WorkspaceResult<DocumentSnapshot>>();
      for (const scope of listed.value) {
        for (const { evidenceId, target } of scope.evidence) {
          if (target.kind !== 'local-document') continue;
          const resolution = await this.localEvidenceResolution(scope.scopeId, target, hashed);
          if (!resolution.ok) return resolution;
          rows.push({ scopeId: scope.scopeId, evidenceId, target, resolution: resolution.value });
        }
      }
      return { ok: true, value: rows };
    } catch (error) { return failure(error); }
  }

  private async localEvidenceResolution(scopeId: ScopeId, target: Extract<ScopeEvidenceTarget, { kind: 'local-document' }>, hashed: Map<string, WorkspaceResult<DocumentSnapshot>>): Promise<WorkspaceResult<LocalEvidenceResolution>> {
    const read = await this.read(['documents', 'verbuende'], async () => {
      const document = await this.documents.get(target.localId);
      return { document, verbund: document && await this.verbuende.get(document.verbundId) };
    });
    if (!read.ok) return read;
    const { document, verbund } = read.value;
    if (!document || verbund?.scopeId !== scopeId || (target.resourceUuid !== undefined && !hasOneResource(document, target.resourceUuid))) return { ok: true, value: { kind: 'unresolved' } };
    const current = await this.currentStand(document, target.stand, hashed);
    if (!current.ok) return current;
    const title = packageTitle(document);
    const resource = target.resourceUuid === undefined ? undefined : oneResource(document, target.resourceUuid)?.title;
    const named = { ...(title === undefined ? {} : { title }), ...(typeof resource === 'string' ? { resource } : {}) };
    const expected = { savedAt: document.savedAt, verbundSavedAt: verbund.savedAt };
    if (current.value && 'contentHash' in current.value && sameStand(target.stand, current.value)) return { ok: true, value: { kind: 'current', ...named, expected } };
    return { ok: true, value: { kind: 'stale', ...named, ...(current.value ? { current: current.value } : {}), expected } };
  }

  /** Gespeicherte Dokumente der Verbünde dieses Anwendungsbereichs als Belegkandidaten mit Stempelangaben und Vergleichswerten; liest nichts außerhalb. */
  listEvidenceCandidates(scopeId: ScopeId): Promise<WorkspaceResult<EvidenceCandidate[]>> {
    return this.read(['verbuende', 'documents'], async () => {
      const candidates: EvidenceCandidate[] = [];
      for (const verbund of await this.verbuende.filter(row => row.scopeId === scopeId).toArray()) {
        await this.documents.where('verbundId').equals(verbund.verbundId).each(document => {
          const stamp = documentBody(document.source, document.rootType)?.metadata;
          const metadata = isJsonObject(stamp) ? stamp : {};
          const title = packageTitle(document);
          candidates.push({
            localId: document.localId, verbundId: verbund.verbundId, savedAt: document.savedAt, verbundSavedAt: verbund.savedAt, rootType: document.rootType,
            ...(title === undefined ? {} : { title }),
            ...(typeof metadata.version === 'string' ? { version: metadata.version } : {}),
            ...(typeof metadata['last-modified'] === 'string' ? { lastModified: metadata['last-modified'] } : {}),
            missingStand: missingStandFields(document),
            resources: selectableResources(document),
          });
        });
      }
      return candidates;
    });
  }

  /**
   * Gespeicherte SSPs der Verbünde eines Anwendungsbereichs als kleine Projektion, im Cursor gebildet, damit nie alle Quellgraphen
   * gleichzeitig gehalten werden; Entwürfe und CIA-Werte zählen nicht.
   */
  private async scopeSspRows(scopeId: ScopeId): Promise<ScopeProcessSsp[]> {
    const rows: ScopeProcessSsp[] = [];
    for (const verbund of await this.verbuende.filter(row => row.scopeId === scopeId).toArray()) {
      await this.documents.where('verbundId').equals(verbund.verbundId).each(document => {
        if (document.rootType !== 'system-security-plan') return;
        const title = packageTitle(document);
        const rootUuid = sspRootUuid(document.source);
        const processes = readArray(readSspValue(document.source, ['system-implementation', 'components'])).filter(isJsonObject)
          .filter(entry => entry.type === BUSINESS_PROCESS_COMPONENT_TYPE && isUuid(entry.uuid))
          .map(entry => ({ uuid: entry.uuid as string, ...(typeof entry.title === 'string' ? { title: entry.title } : {}) }));
        rows.push({
          verbundId: verbund.verbundId, verbundName: verbund.name, verbundSavedAt: verbund.savedAt,
          localId: document.localId, savedAt: document.savedAt, ...(title === undefined ? {} : { title }),
          ...(rootUuid === undefined ? {} : { rootUuid }), processes,
        });
      });
    }
    return rows;
  }

  /**
   * Gespeicherte SSPs der Verbünde dieses Anwendungsbereichs mit ihren Geschäftsprozessen und Vergleichswerten (Scope-Vertrag §5a);
   * liest nichts außerhalb und weder Entwürfe noch CIA-Werte.
   */
  listScopeProcesses(scopeId: ScopeId): Promise<WorkspaceResult<ScopeProcessSsp[]>> {
    // Dexie erkennt nur eine async-Funktion als Transaktionsrumpf mit nativen awaits; sonst endet die Lesetransaktion vorzeitig.
    return this.read(['verbuende', 'documents'], async () => this.scopeSspRows(scopeId));
  }

  /** Verbünde des Anwendungsbereichs und die Auszüge ihrer gespeicherten SSPs, innerhalb der Transaktion des Aufrufers. */
  private async orderSources(scopeId: ScopeId): Promise<{ members: WorkspaceVerbund[]; ssps: OrderSsp[] }> {
    const ssps: OrderSsp[] = [];
    const members = await this.verbuende.filter(row => row.scopeId === scopeId).toArray();
    for (const { verbundId, name } of members) {
      // Einzeln gelesen: Höchstens eine Dokumentquelle ist zugleich im Speicher; `waitFor` hält die Transaktion über das Hashen offen.
      for (const localId of await this.documents.where('verbundId').equals(verbundId).primaryKeys()) {
        const document = await this.documents.get(localId);
        if (document?.rootType !== 'system-security-plan') continue;
        const { source, savedAt, backupSavedAt } = document;
        ssps.push(await Dexie.waitFor(readOrderSsp({ verbundId, verbundName: name, localId, source, savedAt, restored: backupSavedAt !== undefined })));
      }
    }
    return { members, ssps };
  }

  /** Grundlage der Gesamtreihenfolge (Scope-Vertrag §5a) aus einer Lesetransaktion: der Anwendungsbereich, die Anzahl seiner Verbünde, seine gespeicherten SSPs, auch mit `documentState: 'draft'`, und seine Entscheidungen; ohne die Tabelle `drafts`. */
  readProcessOrder(scopeId: ScopeId): Promise<WorkspaceResult<{ readonly scope: WorkspaceScope; readonly members: number; readonly ssps: OrderSsp[]; readonly decisions: MethodikDecision[] }>> {
    return this.read(['methodikScopes', 'verbuende', 'documents', 'methodikDecisions'], async () => {
      const scope = await this.scopes.get(scopeId);
      if (!scope) reject('WORKSPACE_SCOPE_NOT_FOUND');
      const { members, ssps } = await this.orderSources(scopeId);
      return { scope, members: members.length, ssps, decisions: await this.decisions.where('scopeId').equals(scopeId).sortBy('sequence') };
    });
  }

  /** Aktueller Stand eines Dokuments gegenüber einem gebundenen: vollständig bei gleichem Stempel, sonst nur sein Stempel. */
  private async currentStand(document: WorkspaceEnvelope, bound: DocumentSnapshot, hashed: Map<string, WorkspaceResult<DocumentSnapshot>>): Promise<WorkspaceResult<DocumentSnapshot | ReturnType<typeof documentStamp>>> {
    const stamp = documentStamp(document.source, document.rootType);
    if (!stamp || !sameStamp(stamp, bound)) return { ok: true, value: stamp };
    const key = `${document.localId}\u0000${document.savedAt}`;
    const known = hashed.get(key);
    if (known) return known;
    const work = await reviewTrailInWorker({ source: document.source, rootType: document.rootType, previous: null, baseSequence: null, diff: false });
    const result: WorkspaceResult<DocumentSnapshot> = work.ok ? { ok: true, value: work.value.snapshot } : work;
    hashed.set(key, result);
    return result;
  }

  /**
   * Zieldokument einer neuen lokalen Bindung unter den Vergleichswerten: Dokument und Verbund unverändert (sonst Konflikt, auch nach
   * einer Löschung), Verbund im Anwendungsbereich, vollständiger Stempel und gegebenenfalls genau eine Ressource.
   */
  private async evidenceTarget(scopeId: ScopeId, expected: ScopeEvidenceExpectation, localId: LocalId, resourceUuid?: string): Promise<WorkspaceEnvelope> {
    const document = await this.documents.get(localId);
    if (!expected.target || document?.savedAt !== expected.target.savedAt) reject('WORKSPACE_SAVE_CONFLICT');
    const verbund = await this.verbuende.get(document.verbundId);
    if (verbund?.savedAt !== expected.target.verbundSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    if (verbund.scopeId !== scopeId || (resourceUuid !== undefined && !hasOneResource(document, resourceUuid))) reject('WORKSPACE_EVIDENCE_INVALID');
    if (missingStandFields(document).length > 0) reject('WORKSPACE_EVIDENCE_STAND_INCOMPLETE');
    return document;
  }

  /** Stand des Zieldokuments aus dem Worker; die Schreibtransaktion prüft danach dieselben Vergleichswerte erneut. */
  private async evidenceStand(scopeId: ScopeId, expected: ScopeEvidenceExpectation, localId: LocalId, resourceUuid?: string): Promise<WorkspaceResult<DocumentSnapshot>> {
    const read = await this.read(['verbuende', 'documents'], () => this.evidenceTarget(scopeId, expected, localId, resourceUuid));
    if (!read.ok) return read;
    const work = await reviewTrailInWorker({ source: read.value.source, rootType: read.value.rootType, previous: null, baseSequence: null, diff: false });
    return work.ok ? { ok: true, value: work.value.snapshot } : work;
  }

  /**
   * Legt eine Belegindexzeile an und ordnet sie dem Eintrag zu, in einer Transaktion unter CAS auf `savedAt` des Bereichs, bei
   * lokalem Ziel auch auf Zieldokument und dessen Verbund. Ein externer Fundort bleibt passiver Text. `replaces` entzieht dem
   * Eintrag in derselben Transaktion die genannten bisherigen Zuordnungen.
   */
  async addScopeEvidence(scopeId: ScopeId, expected: ScopeEvidenceExpectation, itemId: string, input: ScopeEvidenceInput, replaces: readonly string[] = []): Promise<WorkspaceResult<WorkspaceScope>> {
    try {
      const target = input.target;
      const stand = target.kind === 'local-document' ? await this.evidenceStand(scopeId, expected, target.localId, target.resourceUuid) : undefined;
      if (stand && !stand.ok) return stand;
      return await this.write(async stamp => {
        const scope = await this.expectedScope({ scopeId, savedAt: expected.savedAt });
        const item = scopeItemOf(scope, itemId);
        if (target.kind === 'local-document') await this.evidenceTarget(scopeId, expected, target.localId, target.resourceUuid);
        const [title, sourceVersion, issuedAt] = [input.title, input.sourceVersion ?? '', input.issuedAt ?? ''].map(normalizeText);
        const evidence: ScopeEvidence = {
          evidenceId: crypto.randomUUID(), title, recordedAt: stamp,
          ...(sourceVersion ? { sourceVersion } : {}), ...(issuedAt ? { issuedAt } : {}),
          target: target.kind === 'external'
            ? { kind: 'external', locator: normalizeText(target.locator) }
            : { kind: 'local-document', localId: target.localId, stand: (stand as { value: DocumentSnapshot }).value, ...(target.resourceUuid ? { resourceUuid: target.resourceUuid } : {}) },
        };
        if (!validScopeEvidence(evidence)) reject('WORKSPACE_EVIDENCE_INVALID');
        const replaced = new Set(replaces.map(id => uuidKey(id)));
        const kept = (id: string) => !replaced.has(uuidKey(id));
        const items = scope.items.map(row => row === item ? { ...withoutRiskSlotEvidence(row, replaced), evidenceIds: [...row.evidenceIds.filter(kept), evidence.evidenceId] } : row);
        return this.putScopeItems(scope, items, stamp, [...scope.evidence, evidence]);
      });
    } catch (error) { return failure(error); }
  }

  /**
   * Ordnet eine vorhandene Indexzeile einem Eintrag zu oder entzieht sie ihm, unter CAS auf `savedAt` des Bereichs. Neue
   * Zuordnungen verlangen eine vorhandene Zeile mit erreichbarem Ziel im Anwendungsbereich, bei lokalem Ziel zusätzlich
   * unveränderte Vergleichswerte `target` von Zieldokument und Verbund; entzogen werden darf auch eine verwaiste Referenz.
   * Eine neue Zuordnung entzieht in derselben Transaktion die in `replaces` genannten bisherigen Zuordnungen.
   */
  assignScopeEvidence(scopeId: ScopeId, expectedSavedAt: string, itemId: string, evidenceId: string, assigned: boolean, target?: ScopeEvidenceExpectation['target'], replaces: readonly string[] = []): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const item = scopeItemOf(scope, itemId);
      const key = uuidKey(evidenceId);
      const present = item.evidenceIds.some(id => uuidKey(id) === key);
      if (present === assigned) return scope;
      const removed = new Set(assigned ? replaces.map(id => uuidKey(id)) : [key]);
      const evidenceIds = item.evidenceIds.filter(id => !removed.has(uuidKey(id)));
      // Ein entzogener oder ersetzter Beleg verlässt mit dem Eintrag auch jeden Slot des Risikorahmens (Mengeninvariante);
      // der neue Beleg kommt in keinen Slot.
      const updated = withoutRiskSlotEvidence(item, removed);
      if (assigned) {
        const evidence = scope.evidence.find(row => uuidKey(row.evidenceId) === key);
        if (!evidence || evidence.unavailableReason !== undefined) reject('WORKSPACE_EVIDENCE_INVALID');
        if (evidence.target.kind === 'local-document') await this.reassignableTarget(scopeId, evidence.target, target);
        evidenceIds.push(evidence.evidenceId);
      }
      return this.putScopeItems(scope, scope.items.map(row => row === item ? { ...updated, evidenceIds } : row), stamp);
    });
  }

  /**
   * Lokales Ziel einer erneuten Zuordnung: vorhanden, Dokument und Verbund unverändert seit `expected`, erst dann im
   * Anwendungsbereich und mit eindeutiger Ressource. Die Stempel zuerst, damit eine Änderung seit der Wahl als Konflikt gilt.
   */
  private async reassignableTarget(scopeId: ScopeId, target: Extract<ScopeEvidenceTarget, { kind: 'local-document' }>, expected: ScopeEvidenceExpectation['target']): Promise<void> {
    const document = await this.documents.get(target.localId);
    if (!document) reject('WORKSPACE_EVIDENCE_TARGET_MISSING');
    const verbund = await this.verbuende.get(document.verbundId);
    if (document.savedAt !== expected?.savedAt || verbund?.savedAt !== expected.verbundSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    if (verbund.scopeId !== scopeId || (target.resourceUuid !== undefined && !hasOneResource(document, target.resourceUuid))) reject('WORKSPACE_EVIDENCE_INVALID');
  }

  /** Entfernt eine Indexzeile nach ausdrücklicher Bestätigung; zugeordnete Einträge behalten die ID als verwaiste Referenz (Scope-Vertrag §7 Nr. 5). */
  removeScopeEvidence(scopeId: ScopeId, expectedSavedAt: string, evidenceId: string, confirmation: 'remove-evidence'): Promise<WorkspaceResult<WorkspaceScope>> {
    if (confirmation !== 'remove-evidence') return Promise.resolve(failure(new StorageFailure('WORKSPACE_CONFIRMATION_REQUIRED')));
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const evidence = scope.evidence.filter(row => uuidKey(row.evidenceId) !== uuidKey(evidenceId));
      if (evidence.length === scope.evidence.length) reject('WORKSPACE_EVIDENCE_INVALID');
      return this.putScopeItems(scope, scope.items, stamp, evidence);
    });
  }

  /**
   * Legt einen Prüfbeleg (`review`) oder einen Änderungsanlass (`change`) unter CAS auf `savedAt` des Anwendungsbereichs an.
   * Eine vorhandene ID in beliebiger Schreibweise, eine unbekannte lokale `changeId`, ein unbekannter Rahmenbezug und eine
   * `frameworkDigest`, die nicht dem gespeicherten Stand des benannten Rahmens entspricht, melden
   * `WORKSPACE_SCOPE_INVALID`; Einträge und Belegindex bleiben unverändert.
   */
  addRiskRecord(scopeId: ScopeId, expectedSavedAt: string, record: { readonly review: RiskReview } | { readonly change: RiskChange }): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const reviews = scope.riskReviews ?? [];
      const changes = scope.riskChanges ?? [];
      // Ein neuer Prüfbeleg hält den Rahmenstand fest, der beim Schreiben gespeichert ist.
      if ('review' in record && record.review.frameworkItemId !== null
        && frameworkDigestOf(scope.items, record.review.frameworkItemId) !== record.review.frameworkDigest) reject('WORKSPACE_SCOPE_INVALID');
      return 'review' in record
        ? this.putRiskRecords(scope, [...reviews, normalizeRiskRecord(record.review)], changes, stamp)
        : this.putRiskRecords(scope, reviews, [...changes, normalizeRiskRecord(record.change)], stamp);
    });
  }

  /**
   * Entfernt einen Prüfbeleg oder einen Änderungsanlass unter CAS auf `savedAt` des Anwendungsbereichs. Eine unbekannte ID und ein
   * Anlass, den ein Prüfbeleg über `coveredChanges` abdeckt, melden `WORKSPACE_SCOPE_INVALID`.
   */
  removeRiskRecord(scopeId: ScopeId, expectedSavedAt: string, kind: 'review' | 'change', id: string): Promise<WorkspaceResult<WorkspaceScope>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expectedSavedAt });
      const reviews = scope.riskReviews ?? [];
      const changes = scope.riskChanges ?? [];
      const keptReviews = kind === 'review' ? reviews.filter(row => uuidKey(row.reviewId) !== uuidKey(id)) : reviews;
      const keptChanges = kind === 'change' ? changes.filter(row => uuidKey(row.changeId) !== uuidKey(id)) : changes;
      if (keptReviews.length + keptChanges.length === reviews.length + changes.length) reject('WORKSPACE_SCOPE_INVALID');
      return this.putRiskRecords(scope, keptReviews, keptChanges, stamp);
    });
  }

  private async putRiskRecords(scope: WorkspaceScope, riskReviews: readonly RiskReview[], riskChanges: readonly RiskChange[], stamp: string): Promise<WorkspaceScope> {
    const updated: WorkspaceScope = { ...writtenRow(scope), riskReviews, riskChanges, savedAt: stamp };
    if (!validWorkspaceScope(updated)) reject('WORKSPACE_SCOPE_INVALID');
    await this.scopes.put(updated);
    return updated;
  }

  /** Risikoprotokolleinträge der gespeicherten Assessment-Results- und POA&M-Dokumente der Verbünde dieses Anwendungsbereichs; Entwürfe zählen nicht. */
  listScopeRiskLog(scopeId: ScopeId): Promise<WorkspaceResult<RiskLogRow[]>> {
    return this.read(['verbuende', 'documents'], async () => {
      const rows: RiskLogRow[] = [];
      for (const verbund of await this.verbuende.filter(row => row.scopeId === scopeId).toArray()) {
        await this.documents.where('verbundId').equals(verbund.verbundId).each(document => {
          for (const row of riskLogRows({ verbundId: verbund.verbundId, verbundName: verbund.name, localId: document.localId }, document)) rows.push(row);
        });
      }
      return rows;
    });
  }

  /** Bindet einen lokalen Beleg bewusst an den aktuellen Stand seines Zieldokuments; Vergleichswerte wie bei der Neuanlage. */
  async refreshScopeEvidence(scopeId: ScopeId, expected: ScopeEvidenceExpectation, evidenceId: string): Promise<WorkspaceResult<WorkspaceScope>> {
    try {
      const listed = await this.read(['methodikScopes'], () => this.scopes.get(scopeId));
      if (!listed.ok) return listed;
      const row = listed.value?.evidence.find(entry => uuidKey(entry.evidenceId) === uuidKey(evidenceId));
      if (row?.target.kind !== 'local-document') return failure(new StorageFailure('WORKSPACE_EVIDENCE_INVALID'));
      const { localId, resourceUuid } = row.target;
      const stand = await this.evidenceStand(scopeId, expected, localId, resourceUuid);
      if (!stand.ok) return stand;
      return await this.write(async stamp => {
        const scope = await this.expectedScope({ scopeId, savedAt: expected.savedAt });
        await this.evidenceTarget(scopeId, expected, localId, resourceUuid);
        const evidence = scope.evidence.map(entry => entry.evidenceId === row.evidenceId && entry.target.kind === 'local-document'
          ? { ...entry, target: { ...entry.target, stand: stand.value } } : entry);
        return this.putScopeItems(scope, scope.items, stamp, evidence);
      });
    } catch (error) { return failure(error); }
  }

  private async expectedScope(expected: ScopeSnapshot): Promise<WorkspaceScope> {
    const scope = await this.scopes.get(expected.scopeId);
    if (!scope) reject('WORKSPACE_SCOPE_NOT_FOUND');
    if (scope.savedAt !== expected.savedAt) reject('WORKSPACE_SAVE_CONFLICT');
    return scope;
  }

  private async expectedVerbund(verbundId: VerbundId, expected?: VerbundWriteExpectation): Promise<WorkspaceVerbund> {
    const verbund = await this.verbuende.get(verbundId);
    if (!verbund) reject(expected ? 'WORKSPACE_SAVE_CONFLICT' : 'WORKSPACE_VERBUND_NOT_FOUND');
    // Legacy callers operate on unassigned rows. Assigned rows require both snapshots.
    if (verbund.scopeId !== expected?.scope?.scopeId || (expected && verbund.savedAt !== expected.savedAt)) reject('WORKSPACE_SAVE_CONFLICT');
    return verbund;
  }

  deleteScope(scopeId: ScopeId, expected: ScopeMembershipExpectation, confirmation: 'delete-scope'): Promise<WorkspaceResult<void>> {
    if (confirmation !== 'delete-scope') return Promise.resolve(failure(new StorageFailure('WORKSPACE_CONFIRMATION_REQUIRED')));
    return this.write(async stamp => {
      const savedAt = (await this.scopes.get(scopeId))?.savedAt;
      if (!savedAt || savedAt !== expected.scopeSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
      const members = await this.verbuende.filter(row => row.scopeId === scopeId).toArray();
      const expectedStamps = new Map(expected.verbuende.map(row => [row.verbundId, row.savedAt]));
      if (expectedStamps.size !== expected.verbuende.length || members.length !== expectedStamps.size
        || members.some(row => expectedStamps.get(row.verbundId) !== row.savedAt)) reject('WORKSPACE_SAVE_CONFLICT');

      await this.verbuende.bulkPut(members.map(member => {
        const updated = writtenRow({ ...member, savedAt: stamp });
        delete updated.scopeId;
        return updated;
      }));
      await this.decisions.where('scopeId').equals(scopeId).delete();
      await this.scopes.delete(scopeId);
    });
  }

  assignVerbuende(scopeId: ScopeId, expected: ScopeMembershipExpectation): Promise<WorkspaceResult<void>> {
    return this.write(async stamp => {
      const scope = await this.expectedScope({ scopeId, savedAt: expected.scopeSavedAt });
      if (new Set(expected.verbuende.map(row => row.verbundId)).size !== expected.verbuende.length) reject('WORKSPACE_VERBUND_INVALID');
      const updates: WorkspaceVerbund[] = [];
      for (const row of expected.verbuende) {
        const verbund = await this.expectedVerbund(row.verbundId, { savedAt: row.savedAt, scope: null });
        updates.push({ ...writtenRow(verbund), scopeId, savedAt: stamp });
      }
      if (updates.length === 0) return;
      await this.verbuende.bulkPut(updates);
      await this.scopes.put(touchedScope(scope, stamp));
      await checkDecisionBackup(this.db, scopeId, { joining: updates.map(row => row.verbundId) });
    });
  }

  changeVerbundScope(verbundId: VerbundId, expectedFrom: ScopeSnapshot | null, to: ScopeSnapshot | null, expectedSavedAt: string): Promise<WorkspaceResult<WorkspaceVerbund>> {
    const from = expectedFrom && { ...expectedFrom };
    const target = to && { ...to };
    return this.write(async stamp => {
      const verbund = await this.expectedVerbund(verbundId, { savedAt: expectedSavedAt, scope: from });
      const oldScope = from && await this.expectedScope(from);
      const newScope = target && await this.expectedScope(target);
      if (oldScope?.scopeId === newScope?.scopeId) return verbund;
      const updated = writtenRow({ ...verbund, savedAt: stamp, scopeId: newScope?.scopeId });
      if (!newScope) delete updated.scopeId;
      await this.verbuende.put(updated);
      for (const scope of [oldScope, newScope]) {
        if (scope) await this.scopes.put(touchedScope(scope, stamp));
      }
      if (newScope) await checkDecisionBackup(this.db, newScope.scopeId, { joining: [verbundId] });
      return updated;
    }, { beforeCommit: from && from.scopeId !== target?.scopeId ? () => checkDecisionBackup(this.db, from.scopeId, 'leave') : undefined });
  }

  createVerbund(name: string, scope?: ScopeSnapshot): Promise<WorkspaceResult<WorkspaceVerbund>> {
    return this.write(async stamp => {
      if (!isVerbundName(name)) reject('WORKSPACE_VERBUND_INVALID');
      const current = scope && await this.expectedScope(scope);
      const verbund = { verbundId: crypto.randomUUID() as VerbundId, name, createdAt: stamp, savedAt: stamp, ...(current && { scopeId: current.scopeId }) };
      await this.verbuende.add(verbund);
      if (current) {
        await this.scopes.put(touchedScope(current, stamp));
        await checkDecisionBackup(this.db, current.scopeId, { joining: [verbund.verbundId] });
      }
      return verbund;
    });
  }

  renameVerbund(verbundId: VerbundId, name: string, expected?: VerbundWriteExpectation): Promise<WorkspaceResult<WorkspaceVerbund>> {
    return this.write(async stamp => {
      const verbund = await this.expectedVerbund(verbundId, expected);
      if (expected?.scope) await this.expectedScope(expected.scope);
      if (!isVerbundName(name)) reject('WORKSPACE_VERBUND_INVALID');
      if (verbund.name === name) return verbund;
      const updated = { ...writtenRow(verbund), name, savedAt: stamp };
      await this.verbuende.put(updated);
      return updated;
    });
  }

  /**
   * Paketzustand jedes Verbunds mit Paket; Verbünde ohne Eintrag haben keines. Der Content-Hash entsteht
   * im Worker und nur, wenn der Stempel des Baselinedokuments noch dem festgelegten Stand gleicht.
   */
  async listRequirementPackages(): Promise<WorkspaceResult<{ verbundId: VerbundId; state: RequirementPackageState }[]>> {
    try {
      const listed = await this.read(['verbuende'], () => this.verbuende.filter(row => row.requirementPackage !== undefined).toArray());
      if (!listed.ok) return listed;
      const states: { verbundId: VerbundId; state: RequirementPackageState }[] = [];
      // Je Baseline eine eigene Lesung: Höchstens eine Quelle ist zugleich im Speicher.
      for (const verbund of listed.value) {
        const state = await this.requirementPackageStateOf(verbund);
        if (!state.ok) return state;
        states.push({ verbundId: verbund.verbundId, state: state.value });
      }
      return { ok: true, value: states };
    } catch (error) { return failure(error); }
  }

  private async requirementPackageStateOf(verbund: WorkspaceVerbund): Promise<WorkspaceResult<RequirementPackageState>> {
    const requirementPackage = verbund.requirementPackage;
    if (!requirementPackage) return { ok: true, value: requirementPackageState(undefined, undefined) };
    const read = await this.read(['documents'], () => this.documents.get(requirementPackage.baseline.localId));
    if (!read.ok) return read;
    const document = read.value;
    if (document?.verbundId !== verbund.verbundId) return { ok: true, value: requirementPackageState(requirementPackage, undefined) };
    const stamp = documentStamp(document.source, document.rootType);
    let current: DocumentSnapshot | typeof stamp = stamp;
    if (stamp && sameStamp(stamp, requirementPackage.baseline.stand)) {
      const work = await reviewTrailInWorker({ source: document.source, rootType: document.rootType, previous: null, baseSequence: null, diff: false });
      if (!work.ok) return work;
      current = work.value.snapshot;
    }
    return { ok: true, value: requirementPackageState(requirementPackage, { title: packageTitle(document), ...(current ? { current } : {}) }) };
  }

  /** Liest Verbund und Baseline unter den Vergleichswerten; jede Abweichung, auch ein gelöschtes Dokument, ist ein Konflikt. */
  private async packageInputs(verbundId: VerbundId, expected: RequirementPackageExpectation, baselineLocalId: LocalId): Promise<{ verbund: WorkspaceVerbund; document: WorkspaceEnvelope }> {
    const verbund = await this.verbuende.get(verbundId);
    if (verbund?.savedAt !== expected.savedAt) reject('WORKSPACE_SAVE_CONFLICT');
    const document = await this.documents.get(baselineLocalId);
    if (document?.savedAt !== expected.baselineSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    if (document.verbundId !== verbundId || !isRequirementPackageRoot(document.rootType)) reject('WORKSPACE_PACKAGE_INVALID');
    if (missingStandFields(document).length > 0) reject('WORKSPACE_PACKAGE_STAND_INCOMPLETE');
    return { verbund, document };
  }

  /** Legt Profile oder Catalog des Verbunds als aktives Paket fest; eine Neufestlegung behält die `packageId`. */
  async setRequirementPackage(verbundId: VerbundId, expected: RequirementPackageExpectation, baselineLocalId: LocalId): Promise<WorkspaceResult<WorkspaceVerbund>> {
    try {
      const read = await this.read(['verbuende', 'documents'], () => this.packageInputs(verbundId, expected, baselineLocalId));
      if (!read.ok) return read;
      const { document } = read.value;
      const work = await reviewTrailInWorker({ source: document.source, rootType: document.rootType, previous: null, baseSequence: null, diff: false });
      if (!work.ok) return work;
      return await this.write(async stamp => {
        // `documents.savedAt` wechselt mit jedem Inhaltsschreiben: Gleicher Wert heißt gleiche Quelle wie im Worker.
        const { verbund, document: current } = await this.packageInputs(verbundId, expected, baselineLocalId);
        const packageId = verbund.requirementPackage?.packageId ?? crypto.randomUUID();
        if (await this.verbuende.filter(row => row.verbundId !== verbundId && row.requirementPackage?.packageId === packageId).count()) reject('WORKSPACE_PACKAGE_INVALID');
        const updated: WorkspaceVerbund = { ...writtenRow(verbund), requirementPackage: buildRequirementPackage(packageId, current, work.value.snapshot), savedAt: stamp };
        await this.verbuende.put(updated);
        return updated;
      });
    } catch (error) { return failure(error); }
  }

  /** Hebt die Festlegung auf; der Vergleich gilt dem Verbund, dessen `savedAt` jede Festlegung fortschreibt. */
  clearRequirementPackage(verbundId: VerbundId, expected: Pick<RequirementPackageExpectation, 'savedAt'>): Promise<WorkspaceResult<WorkspaceVerbund>> {
    return this.write(async stamp => {
      const verbund = await this.verbuende.get(verbundId);
      if (verbund?.savedAt !== expected.savedAt) reject('WORKSPACE_SAVE_CONFLICT');
      if (!verbund.requirementPackage) return verbund;
      const updated = { ...writtenRow(verbund), savedAt: stamp };
      delete updated.requirementPackage;
      await this.verbuende.put(updated);
      return updated;
    });
  }

  /** `outgoing` binds the new document in the same transaction; an invalid binding stores nothing. */
  async addDocument(verbundId: VerbundId, input: Class2OscalImportedDocument, state: DocumentState = 'imported', outgoing: readonly Omit<WorkspaceBinding, 'fromLocalId'>[] = [], signal?: AbortSignal): Promise<WorkspaceResult<WorkspaceEnvelope>> {
    try {
      assertState(state);
      const bindingSnapshot = structuredClone(outgoing);
      const { document } = await snapshotDocument(input, state);
      if (signal?.aborted) reject('WORKSPACE_OPERATION_CANCELLED');
      return this.write(async stamp => {
        if (!await this.verbuende.get(verbundId)) reject('WORKSPACE_VERBUND_NOT_FOUND');
        if (signal?.aborted) reject('WORKSPACE_OPERATION_CANCELLED');
        const envelope: WorkspaceEnvelope = {
          localId: crypto.randomUUID() as LocalId, verbundId, storageSchemaVersion: STORAGE_SCHEMA_VERSION,
          source: document.source, rootType: document.rootType, oscalVersion: document.oscalVersion,
          trustClass: 'class-2-local-user', documentState: state, createdAt: stamp, savedAt: stamp,
        };
        if ((document.source as Record<string, { uuid?: string }>)[document.rootType]?.uuid === envelope.localId) reject('WORKSPACE_DOCUMENT_INVALID');
        await this.documents.add(envelope);
        for (const binding of bindingSnapshot) await this.putBinding({ ...binding, fromLocalId: envelope.localId });
        return envelope;
      });
    } catch (error) { return failure(error); }
  }

  private async current(localId: LocalId, expectedSavedAt?: string, expectedDraftSavedAt?: string | null): Promise<WorkspaceEnvelope> {
    const current = await this.documents.get(localId);
    if (!current) reject('WORKSPACE_DOCUMENT_NOT_FOUND');
    if (expectedSavedAt !== undefined && current.savedAt !== expectedSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    // null: no stored draft expected. Autosave leaves documents.savedAt unchanged, so the draft needs its own check.
    if (expectedDraftSavedAt !== undefined && ((await this.drafts.get(localId))?.savedAt ?? null) !== expectedDraftSavedAt) reject('WORKSPACE_SAVE_CONFLICT');
    return current;
  }

  private async assertSspTargetDeletionAllowed(current: WorkspaceEnvelope, next: unknown): Promise<void> {
    if (current.rootType !== 'system-security-plan' || !hasSspTargetDeletion(current.source, next)) return;
    // Bereits jede direkte eingehende Bindung sperrt; eine transitive Kette beginnt ebenfalls damit.
    const bindings = await this.bindings.where('target.localId').equals(current.localId).toArray();
    if (sspDeletionBlocked(current.source, next, current.localId, [], bindings)) reject('SSP_TARGET_DELETE_BLOCKED');
  }

  /** `adoptionSources`: Quellverbünde übernommener Prozesse; sie müssen beim Schreiben andere Verbünde im Anwendungsbereich des Dokumentverbunds sein. */
  async saveDocument(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, input: Class2OscalImportedDocument, changedBindings?: readonly WorkspaceBinding[], state?: DocumentState, options?: SaveDocumentOptions): Promise<WorkspaceResult<WorkspaceEnvelope>> {
    return this.storeDocument(localId, expectedSavedAt, expectedDraftSavedAt, input, { changedBindings, state, approval: options?.request, guard: options?.guard, adoptionSources: options?.adoptionSources });
  }

  /** Läuft in der Schreibtransaktion: Eine zwischen Prüfung und Schreiben geänderte Zuordnung weist das Speichern ab. */
  private async assertAdoptionScope(verbundId: VerbundId, sources: readonly VerbundId[]): Promise<void> {
    const scopeId = (await this.verbuende.get(verbundId))?.scopeId;
    for (const source of sources) {
      if (scopeId === undefined || source === verbundId || (await this.verbuende.get(source))?.scopeId !== scopeId) reject('SSP_PROCESS_ADOPT_SCOPE_CHANGED');
    }
  }

  /** Prozessentscheidung nur zum gespeicherten Stand; keine lokale Prüfspur und keine Entwurfsübernahme. */
  async saveProcessDecision(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, input: ProcessDecisionInput, categories?: TargetCategoryContext, guard?: ReviewGuard): Promise<WorkspaceResult<WorkspaceEnvelope>> {
    try {
      const decision = structuredClone(input);
      if (typeof expectedSavedAt !== 'string' || !expectedSavedAt || (expectedDraftSavedAt !== null && typeof expectedDraftSavedAt !== 'string')) reject('WORKSPACE_SAVE_CONFLICT');
      const categoryContext = categories === undefined ? undefined : structuredClone(categories);
      const read = await this.read(['documents', 'drafts'], () => this.current(localId, expectedSavedAt, expectedDraftSavedAt));
      if (!read.ok) return read;
      const stored = read.value;
      if (stored.rootType !== 'system-security-plan' || !isPinnedOscalVersion(stored.oscalVersion) || stored.documentState === 'draft' || expectedDraftSavedAt !== null) reject('SSP_PROCESS_DECISION_BLOCKED');
      const source = structuredClone(stored.source);
      let hash: string | undefined;
      if (decision.type === 'approved') {
        const work = await reviewTrailInWorker({ source, rootType: 'system-security-plan', previous: null, baseSequence: null, diff: false,
          processBinding: { processUuid: decision.processUuid, decisionParties: [{ 'role-id': 'institution-management', 'party-uuids': decision.partyUuids }] } });
        if (!work.ok) return work;
        hash = work.value.processHash;
      }
      let next: unknown;
      try { next = appendProcessDecision(source, decision, hash); }
      catch { reject('SSP_PROCESS_BINDING_INVALID'); }
      next = commitSspSave(source, next, new Date().toISOString()).source;
      const blocker = validateSspTargets(next, categoryContext) ?? sspReadinessBlocker(next);
      if (blocker) reject(blocker.code);
      const { document } = await snapshotDocument({ source: next, rootType: 'system-security-plan', oscalVersion: stored.oscalVersion, context: { trustClass: 'class-2-local-user' } }, stored.documentState);
      return await this.write(async stamp => {
        const current = await this.current(localId, expectedSavedAt, expectedDraftSavedAt);
        if (serializeWorkspaceJson(current.source) !== serializeWorkspaceJson(source)) reject('WORKSPACE_SAVE_CONFLICT');
        await this.enforceReviewGuard(localId, guard);
        const updated: WorkspaceEnvelope = { ...writtenRow(current), source: document.source, savedAt: stamp };
        await this.documents.put(updated);
        await this.drafts.delete(localId);
        return updated;
      });
    } catch (error) { return failure(error); }
  }

  private async storeDocument(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, input: Class2OscalImportedDocument, options: StoreDocumentOptions): Promise<WorkspaceResult<WorkspaceEnvelope>> {
    const { changedBindings, state, approval, guard, resetBaseline = false, adoptionSources } = options;
    const sources = adoptionSources === undefined ? [] : [...adoptionSources];
    try {
      const bindingSnapshot = changedBindings === undefined ? undefined : structuredClone(changedBindings);
      if (state !== undefined) assertState(state);
      const { document, schemaValid } = await snapshotDocument(input, state);
      let approvalStand: DocumentSnapshot | undefined;
      if (approval) {
        const prepared = await approvalStandFor(document, schemaValid, state, approval);
        if (!prepared.ok) return prepared;
        approvalStand = prepared.value;
      }
      return await this.write(async stamp => {
        const current = await this.current(localId, expectedSavedAt, expectedDraftSavedAt);
        await this.assertAdoptionScope(current.verbundId, sources);
        await this.assertSspTargetDeletionAllowed(current, document.source);
        assertAdmissible(state ?? current.documentState, schemaValid);
        if (approval && (state ?? current.documentState) === 'draft') reject('REVIEW_APPROVAL_BLOCKED');
        if ((document.source as Record<string, { uuid?: string }>)[document.rootType]?.uuid === localId) reject('WORKSPACE_DOCUMENT_INVALID');
        const updated: WorkspaceEnvelope = { ...writtenRow(current), source: document.source, rootType: document.rootType, oscalVersion: document.oscalVersion, savedAt: stamp, documentState: state ?? current.documentState };
        await this.documents.put(updated);
        if (bindingSnapshot !== undefined) {
          // Replaces this document's outgoing set, keeping incoming bindings.
          await this.bindings.where('[fromLocalId+pointer]').between([localId, Dexie.minKey], [localId, Dexie.maxKey]).delete();
          for (const binding of bindingSnapshot) {
            if (binding.fromLocalId !== localId) reject('WORKSPACE_BINDING_INVALID');
            await this.putBinding(binding);
          }
        }
        await this.drafts.delete(localId);
        // A replaced document starts a new comparison line; older checkpoints stay history.
        if (resetBaseline) await this.reviewBaseline.delete(localId);
        if (approval && approvalStand) {
          // Nach dem Schreiben der Bindungen: Die Freigabe gilt dem Verbundstand, den dieses Speichern hinterlässt.
          await this.enforceReviewGuard(localId, guard);
          await this.appendDecisionRow(localId, 'approved', approval.expectedSequence, approvalStand, stamp, {
            actionUuid: approval.actionUuid, roleId: approval.roleId, partyUuids: [...approval.partyUuids], reason: approval.reason,
          });
        }
        return updated;
      });
    } catch (error) { return failure(error); }
  }

  replaceDocument(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, input: Class2OscalImportedDocument): Promise<WorkspaceResult<WorkspaceEnvelope>> {
    return this.storeDocument(localId, expectedSavedAt, expectedDraftSavedAt, input, { resetBaseline: true });
  }

  /** `adoptionOrigins` wird mit dem Entwurf geschrieben; eine leere Abbildung entfällt. */
  async autosaveDraft(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, source: unknown, adoptionOrigins?: AdoptionOrigins): Promise<WorkspaceResult<WorkspaceDraft>> {
    try {
      if (enforceClass2ObjectGraphInvariants(source)) reject('WORKSPACE_DRAFT_INVALID');
      if (new TextEncoder().encode(serializeWorkspaceJson(source)).byteLength > CLASS_2_IMPORT_LIMITS.maxBytes) reject('WORKSPACE_DRAFT_INVALID');
      if (adoptionOrigins !== undefined && !isJsonObject(adoptionOrigins)) reject('WORKSPACE_DRAFT_INVALID');
      const origins = adoptionOrigins && Object.keys(adoptionOrigins).length > 0 ? { ...adoptionOrigins } : undefined;
      if (origins && !validAdoptionOrigins(origins)) reject('WORKSPACE_DRAFT_INVALID');
      const snapshot = structuredClone(source);
      return this.write(async stamp => {
        await this.current(localId, expectedSavedAt, expectedDraftSavedAt);
        const draft: WorkspaceDraft = { localId, source: snapshot, savedAt: stamp, ...(origins ? { adoptionOrigins: origins } : {}) };
        await this.drafts.put(draft);
        return draft;
      }, { announce: false });
    } catch (error) { return failure(error); }
  }

  /** Trail plus Stand des gespeicherten Dokuments; der Hash entsteht im Worker. */
  async listReviewTrail(localId: LocalId): Promise<WorkspaceResult<ReviewTrailView>> {
    try {
      const read = await this.read(['documents', 'drafts', 'reviewTrail'], async () => {
        const document = await this.documents.get(localId);
        if (!document) reject('WORKSPACE_DOCUMENT_NOT_FOUND');
        return {
          document,
          draftSavedAt: (await this.drafts.get(localId))?.savedAt ?? null,
          trail: await this.reviewTrail.where('localId').equals(localId).toArray(),
        };
      });
      if (!read.ok) return read;
      const work = await reviewTrailInWorker({ source: read.value.document.source, rootType: read.value.document.rootType, previous: null, baseSequence: null, diff: false });
      if (!work.ok) return work;
      return { ok: true, value: { trail: read.value.trail, stand: work.value.snapshot, document: read.value.document, draftSavedAt: read.value.draftSavedAt } };
    } catch (error) { return failure(error); }
  }

  /** Ein Checkpoint schreibt nur Trail und Baseline, nie das Dokument. */
  async appendCheckpoint(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, expectedSequence: number, guard?: ReviewGuard): Promise<WorkspaceResult<ReviewCheckpoint>> {
    try {
      const read = await this.read(['documents', 'reviewBaseline'], async () => {
        const document = await this.documents.get(localId);
        if (!document) reject('WORKSPACE_DOCUMENT_NOT_FOUND');
        return { document, baseline: await this.reviewBaseline.get(localId) };
      });
      if (!read.ok) return read;
      const { document, baseline } = read.value;
      const work = await reviewTrailInWorker({
        source: document.source, rootType: document.rootType,
        previous: baseline?.source ?? null, baseSequence: baseline?.sequence ?? null, diff: true,
      });
      if (!work.ok) return work;
      const diff = work.value.diff;
      if (!diff) reject('REVIEW_TRAIL_WORK_FAILED');
      return await this.write(async stamp => {
        const current = await this.current(localId, expectedSavedAt, expectedDraftSavedAt);
        await this.enforceReviewGuard(localId, guard);
        // A checkpoint binds a saved stand; an ungespeicherter Entwurf wäre sofort überholt.
        if (current.documentState === 'draft' || await this.drafts.get(localId)) reject('REVIEW_CHECKPOINT_NOT_ALLOWED');
        const last = await this.lastSequence(localId);
        if (last !== expectedSequence) reject('WORKSPACE_SAVE_CONFLICT');
        const checkpoint: ReviewCheckpoint = {
          localId, sequence: last + 1, kind: 'checkpoint', createdAt: stamp,
          documentState: current.documentState, stand: work.value.snapshot, diff,
        };
        await this.reviewTrail.add(checkpoint);
        await this.reviewBaseline.put({ localId, sequence: checkpoint.sequence, stand: checkpoint.stand, source: document.source });
        return checkpoint;
      });
    } catch (error) { return failure(error); }
  }

  /** Prüfung, Änderungsanforderung und Rücknahme; `approved` läuft über `saveDocument`. */
  async appendDecision(localId: LocalId, expectedSavedAt: string, expectedDraftSavedAt: string | null, request: ReviewDecisionRequest, guard?: ReviewGuard): Promise<WorkspaceResult<ReviewDecision>> {
    try {
      const read = await this.read(['documents', 'reviewTrail'], async () => {
        const document = await this.documents.get(localId);
        if (!document) reject('WORKSPACE_DOCUMENT_NOT_FOUND');
        const trail = await this.reviewTrail.where('localId').equals(localId).toArray();
        const error = appendDecisionError(deriveReviewState(trail), request);
        if (error) reject(error);
        return document;
      });
      if (!read.ok) return read;
      const work = await reviewTrailInWorker({ source: read.value.source, rootType: read.value.rootType, previous: null, baseSequence: null, diff: false });
      if (!work.ok) return work;
      return await this.write(async stamp => {
        await this.current(localId, expectedSavedAt, expectedDraftSavedAt);
        await this.enforceReviewGuard(localId, guard);
        return this.appendDecisionRow(localId, request.decision, request.expectedSequence, work.value.snapshot, stamp, request);
      });
    } catch (error) { return failure(error); }
  }

  /** Läuft in der Schreibtransaktion: Der Verbundstand, gegen den die Sperre geprüft wird, ist der, auf den geschrieben wird. */
  private async enforceReviewGuard(localId: LocalId, guard: ReviewGuard | undefined): Promise<void> {
    if (!guard) return;
    const document = await this.documents.get(localId);
    if (!document) reject('WORKSPACE_DOCUMENT_NOT_FOUND');
    const members = await this.documents.where('verbundId').equals(document.verbundId).toArray();
    const ids = new Set<string>(members.map(member => member.localId));
    const bindings = (await this.bindings.toArray()).filter(binding => ids.has(binding.fromLocalId));
    const code = guard(localId, members, bindings);
    if (code !== null) reject(code);
  }

  private async lastSequence(localId: LocalId): Promise<number> {
    const last = await this.reviewTrail.where('localId').equals(localId).last();
    return last?.sequence ?? 0;
  }

  /** Läuft in der Schreibtransaktion; Übergang und Ziel der Rücknahme werden dort erneut geprüft. */
  private async appendDecisionRow(localId: LocalId, decision: ReviewDecisionKind, expectedSequence: number, stand: DocumentSnapshot, createdAt: string, extra: Partial<Pick<ReviewDecision, 'actionUuid' | 'withdraws' | 'roleId' | 'partyUuids' | 'reason'>>): Promise<ReviewDecision> {
    const last = await this.lastSequence(localId);
    if (last !== expectedSequence) reject('WORKSPACE_SAVE_CONFLICT');
    const trail = await this.reviewTrail.where('localId').equals(localId).toArray();
    const error = appendDecisionError(deriveReviewState(trail), { decision, withdraws: extra.withdraws });
    if (error) reject(error);
    if (extra.withdraws) {
      const target = await this.reviewTrail.get([localId, extra.withdraws.sequence]);
      if (target?.kind !== 'decision' || target.actionUuid !== extra.withdraws.actionUuid) reject('REVIEW_WITHDRAWAL_TARGET_UNKNOWN');
    }
    const row: ReviewDecision = {
      localId, sequence: last + 1, kind: 'decision', createdAt, decision, stand,
      ...(extra.actionUuid === undefined ? {} : { actionUuid: extra.actionUuid }),
      ...(extra.withdraws === undefined ? {} : { withdraws: extra.withdraws }),
      ...(extra.roleId === undefined ? {} : { roleId: extra.roleId }),
      ...(extra.partyUuids === undefined ? {} : { partyUuids: extra.partyUuids }),
      ...(extra.reason === undefined || extra.reason === '' ? {} : { reason: extra.reason }),
    };
    await this.reviewTrail.add(row);
    return row;
  }

  private async putBinding(binding: WorkspaceBinding, expectedSavedAt?: string): Promise<void> {
    const from = await this.current(binding.fromLocalId, expectedSavedAt);
    if (typeof binding.pointer !== 'string' || typeof binding.href !== 'string' || pointerValue(from.source, binding.pointer) !== binding.href) reject('WORKSPACE_BINDING_INVALID');
    if (binding.target?.kind === 'local') {
      const target = await this.current(binding.target.localId);
      if (from.verbundId !== target.verbundId) reject('WORKSPACE_BINDING_CROSS_VERBUND');
    } else if (binding.target?.kind === 'class-1') {
      const artifactKey = binding.target.artifactKey;
      if (!listArtifacts({ lifecycle: 'supported' }).some(artifact => artifact.artifactKey === artifactKey)) reject('WORKSPACE_ARTIFACT_UNSUPPORTED');
    } else reject('WORKSPACE_BINDING_INVALID');
    // Explicit construction prevents callers attaching content to the target.
    const target = binding.target.kind === 'local'
      ? { kind: 'local' as const, localId: binding.target.localId }
      : { kind: 'class-1' as const, artifactKey: binding.target.artifactKey };
    await this.bindings.put({ fromLocalId: binding.fromLocalId, pointer: binding.pointer, href: binding.href, target });
  }

  async setBinding(binding: WorkspaceBinding, expectedSavedAt: string): Promise<WorkspaceResult<void>> {
    try {
      const snapshot = structuredClone(binding);
      return this.write(async stamp => { await this.putBinding(snapshot, expectedSavedAt ?? ''); await this.touchDocument(snapshot.fromLocalId, stamp); });
    }
    catch (error) { return failure(error); }
  }
  removeBinding(fromLocalId: LocalId, pointer: string, expectedSavedAt: string): Promise<WorkspaceResult<void>> {
    return this.write(async stamp => {
      await this.current(fromLocalId, expectedSavedAt ?? '');
      if (!await this.bindings.get([fromLocalId, pointer])) return;
      await this.bindings.delete([fromLocalId, pointer]);
      await this.touchDocument(fromLocalId, stamp);
    });
  }

  private async touchDocument(localId: LocalId, savedAt: string): Promise<void> {
    const document = await this.current(localId);
    await this.documents.put(writtenRow({ ...document, savedAt }));
  }

  private async removeDocument(localId: LocalId, stamp: string): Promise<void> {
    const incoming = await this.bindings.where('target.localId').equals(localId).toArray();
    for (const sourceId of new Set(incoming.map(binding => binding.fromLocalId))) {
      if (sourceId !== localId) await this.touchDocument(sourceId, stamp);
    }
    await this.bindings.where('target.localId').equals(localId).delete();
    await this.bindings.where('[fromLocalId+pointer]').between([localId, Dexie.minKey], [localId, Dexie.maxKey]).delete();
    await this.drafts.delete(localId);
    await this.reviewTrail.where('localId').equals(localId).delete();
    await this.reviewBaseline.delete(localId);
    await this.documents.delete(localId);
  }
  deleteDocument(localId: LocalId): Promise<WorkspaceResult<void>> {
    return this.write(async stamp => { await this.current(localId); await this.removeDocument(localId, stamp); });
  }
  deleteVerbund(verbundId: VerbundId, expected?: VerbundWriteExpectation): Promise<WorkspaceResult<void>> {
    const from = expected?.scope && { ...expected.scope };
    const snapshot = expected && { savedAt: expected.savedAt, scope: from ?? null };
    return this.write(async stamp => {
      await this.expectedVerbund(verbundId, snapshot);
      const scope = from && await this.expectedScope(from);
      const ids = await this.documents.where('verbundId').equals(verbundId).primaryKeys();
      for (const id of ids) await this.removeDocument(id, stamp);
      await this.verbuende.delete(verbundId);
      if (scope) await this.scopes.put(touchedScope(scope, stamp));
    }, { beforeCommit: from ? () => checkDecisionBackup(this.db, from.scopeId, 'leave') : undefined });
  }

  exportBackup(): Promise<WorkspaceResult<string>> { return this.newerSchema ? exportNewerWorkspaceBackup(this.db) : this.read(this.db.tables.map(table => table.name), () => exportWorkspaceBackupSnapshot(this.db)); }
  exportVerbundBackup(verbundId: VerbundId): Promise<WorkspaceResult<string>> {
    return this.read(this.db.tables.map(table => table.name), () => exportVerbundBackupSnapshot(this.db, verbundId));
  }

  /** Gesamtsicherung als Einzeldatei oder in Teilen; ein neueres Speicherschema bleibt eine Datei ohne Größengrenze. Nur bei einer `async`-Funktion hält Dexie die Transaktion über die tiefere Aufrufkette offen. */
  async exportBackupFile(): Promise<WorkspaceResult<WorkspaceBackupExport>> {
    if (!this.newerSchema) return this.read(this.db.tables.map(table => table.name), async () => exportWorkspaceBackupFile(this.db));
    const text = await this.exportBackup();
    return text.ok ? { ok: true, value: { file: new Blob([text.value]), multipart: false } } : text;
  }
  exportVerbundBackupFile(verbundId: VerbundId): Promise<WorkspaceResult<WorkspaceBackupExport>> {
    return this.read(this.db.tables.map(table => table.name), async () => exportVerbundBackupFile(this.db, verbundId));
  }

  async previewRestoreBackup(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceRestorePreview>> {
    const parsed = await parseWorkspaceBackup(bytes);
    return parsed.ok ? this.readRestorePreview(parsed.value) : parsed;
  }

  /** Eine Datei, beide Arten: `format` des im Worker geprüften Bündels wählt den Vorschaupfad. */
  async previewRestore(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceRestorePreview | WorkspaceVerbundRestorePreview>> {
    return this.previewParsed(await parseAnyBackup(bytes));
  }

  /** Vorschau einer Einzeldatei oder mehrteiligen Sicherung beider Arten; liest eine mehrteilige Datei Teil für Teil. */
  async previewRestoreFile(file: Blob, options?: BackupReadOptions): Promise<WorkspaceResult<WorkspaceRestorePreview | WorkspaceVerbundRestorePreview>> {
    return this.previewParsed(await parseBackupFile(file, options));
  }

  private async previewParsed(parsed: WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>): Promise<WorkspaceResult<WorkspaceRestorePreview | WorkspaceVerbundRestorePreview>> {
    if (!parsed.ok) return parsed;
    return parsed.value.format === 'gspp-workspace' ? this.readRestorePreview(parsed.value) : this.readVerbundRestorePreview(parsed.value);
  }

  private readRestorePreview(file: WorkspaceBackupFile): Promise<WorkspaceResult<WorkspaceRestorePreview>> {
    return this.read(Object.keys(WORKSPACE_SCHEMA), async () => {
      if (this.newerSchema || this.db.backendDB().version > STORAGE_SCHEMA_VERSION * 10) reject('WORKSPACE_SCHEMA_NEWER');
      const meta = await this.meta.get('workspace');
      if (meta?.storageSchemaVersion !== STORAGE_SCHEMA_VERSION || typeof meta.databaseId !== 'string') reject('WORKSPACE_SCHEMA_INVALID');
      const backup: WorkspaceRestorePreview['backup'] = {
        ...file,
        methodikScopes: file.methodikScopes ?? [],
        methodikDecisions: decisionsForRestore(file),
        workspaceMeta: file.workspaceMeta.map(row => ({ ...row, databaseId: row.databaseId ?? meta.databaseId })),
      };
      const counts = {} as Record<keyof typeof WORKSPACE_SCHEMA, { file: number; target: number }>;
      for (const name of Object.keys(WORKSPACE_SCHEMA) as (keyof typeof WORKSPACE_SCHEMA)[]) {
        counts[name] = { file: backup[name].length, target: await this.db.table(name).count() };
      }
      const preview: WorkspaceRestorePreview = {
        kind: 'workspace', backup,
        target: { databaseId: meta.databaseId, storageSchemaVersion: meta.storageSchemaVersion, savedAt: meta.savedAt }, counts,
      };
      this.bindRestorePreview(preview);
      return preview;
    });
  }

  /** The bounded, validated graph is immutable down to source fields and bound to this store. */
  private bindRestorePreview(preview: WorkspaceRestorePreview | WorkspaceVerbundRestorePreview): void {
    const pending: unknown[] = [preview];
    while (pending.length) {
      const entry = pending.pop();
      if (entry && typeof entry === 'object' && !Object.isFrozen(entry)) {
        for (const child of Object.values(entry)) pending.push(child);
        Object.freeze(entry);
      }
    }
    this.restorePreviews.add(preview);
  }

  async restoreBackup(preview: WorkspaceRestorePreview): Promise<WorkspaceResult<void>> {
    if (!this.restorePreviews.has(preview) || preview.kind !== 'workspace') return failure(new StorageFailure('WORKSPACE_CONFIRMATION_REQUIRED'));
    const restored = await this.write(() => restoreWorkspaceBackupSnapshot(this.db, preview.backup, preview.target), { touchMeta: false });
    return !restored.ok && restored.diagnostic.code === 'WORKSPACE_SCHEMA_NEWER'
      ? failure(new StorageFailure('WORKSPACE_SAVE_CONFLICT')) : restored;
  }

  async previewRestoreVerbundBackup(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceVerbundRestorePreview>> {
    const parsed = await parseVerbundBackup(bytes);
    return parsed.ok ? this.readVerbundRestorePreview(parsed.value) : parsed;
  }

  private readVerbundRestorePreview(backup: WorkspaceVerbundBackup): Promise<WorkspaceResult<WorkspaceVerbundRestorePreview>> {
    return this.read(Object.keys(WORKSPACE_SCHEMA), async () => {
      if (this.newerSchema) reject('WORKSPACE_SCHEMA_NEWER');
      const preview = await readVerbundRestorePreviewSnapshot(this.db, backup);
      this.bindRestorePreview(preview);
      return preview;
    });
  }

  async restoreVerbundBackup(preview: WorkspaceVerbundRestorePreview): Promise<WorkspaceResult<void>> {
    if (!this.restorePreviews.has(preview) || preview.kind !== 'verbund') return failure(new StorageFailure('WORKSPACE_CONFIRMATION_REQUIRED'));
    const restored = await this.write(() => restoreVerbundBackupSnapshot(this.db, preview.backup, preview.target), { touchMeta: false });
    return !restored.ok && restored.diagnostic.code === 'WORKSPACE_SCHEMA_NEWER'
      ? failure(new StorageFailure('WORKSPACE_SAVE_CONFLICT')) : restored;
  }

  async estimate(): Promise<WorkspaceResult<StorageEstimate | undefined>> {
    try { return { ok: true, value: await navigator.storage?.estimate?.() }; }
    catch (error) { return failure(error); }
  }

  /** `onFinal` receives the native outcome of the started request once, also after `WORKSPACE_DELETE_PENDING`. */
  async deleteAll(confirmation: 'delete-workspace', onFinal?: (result: WorkspaceResult<void>) => void): Promise<WorkspaceResult<void>> {
    if (confirmation !== 'delete-workspace') return failure(new StorageFailure('WORKSPACE_CONFIRMATION_REQUIRED'));
    this.close();
    return deleteDatabase(WORKSPACE_DATABASE_NAME, WORKSPACE_DELETE_BLOCKED_TIMEOUT_MS, onFinal);
  }
}
