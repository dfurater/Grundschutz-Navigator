import type Dexie from 'dexie';
import type { Collection } from 'dexie';
import type { MethodikDecision } from '@/domain/methodikDecision';
import { uuidKey } from '@/domain/scopeItems';
import { STORAGE_SCHEMA_VERSION, type LocalId, type VerbundId, type WorkspaceBackup, type WorkspaceBackupFile, type WorkspaceVerbundBackup, type WorkspaceRestoreTarget, type WorkspaceVerbundRestoreTarget, type WorkspaceVerbundRestorePreview, type WorkspaceMeta, type WorkspaceEnvelope, type WorkspaceDraft, type WorkspaceBinding, type WorkspaceVerbund, type ReviewTrailRow, type ReviewBaseline, type ScopeId, type WorkspaceScope, type VerbundRestoreScope } from '@/domain/workspaceModel';
import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_MAX_BYTES } from '@/domain/class2ImportLimits.mjs';
import { countObjectGraphNodesCapped, enforceClass2ObjectGraphInvariants, enforceWorkspaceBackupGraphInvariants } from '@/domain/oscalObjectGraph';
import { serializeWorkspaceJson } from '@/domain/workspaceJson';
import { foreignPackageReference, requirementPackageConflict } from '@/adapters/workspaceRestorePackage';
import { serializeWorkspaceRecoveryJson } from '@/adapters/workspaceRecoveryJson';
import { validWorkspaceBackupStructure, validVerbundBackupStructure, validWorkspaceScope } from '@/adapters/workspaceBackupStructure';
import { LAST_TIMESTAMP_MS, reject, StorageFailure, timestamp } from '@/adapters/workspaceStorageFailure';

/** Root members of the global bundle; a store with one of these names cannot be exported without loss. */
const BACKUP_FRAME_MEMBERS = new Set(['format', 'storageSchemaVersion', 'outOfLineKeys']);

function assertCurrentBackup(backup: unknown): void {
  if (enforceWorkspaceBackupGraphInvariants(backup)) reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
  if (!validWorkspaceBackupStructure(backup) && !validVerbundBackupStructure(backup)) reject('WORKSPACE_BACKUP_INVALID');
  for (const row of [...backup.documents, ...backup.drafts]) {
    if (enforceClass2ObjectGraphInvariants(row.source)) reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
  }
}

/** Date, binary and ±Infinity keys get a tagged JSON form; no valid IndexedDB key is a plain object, so the tags stay unambiguous. */
export function encodeWorkspaceBackupKey(key: unknown): unknown {
  if (key === Infinity || key === -Infinity) return { number: String(key) };
  if (key instanceof Date) return { date: key.toISOString() };
  if (key instanceof ArrayBuffer || ArrayBuffer.isView(key)) {
    const bytes = key instanceof ArrayBuffer ? new Uint8Array(key) : new Uint8Array(key.buffer, key.byteOffset, key.byteLength);
    let binary = '';
    for (const byte of bytes) binary += String.fromCodePoint(byte);
    return { binary: btoa(binary) };
  }
  return Array.isArray(key) ? key.map(encodeWorkspaceBackupKey) : key;
}

/**
 * Export form of a row: a restored row carries the value read from the backup file under
 * `backupSavedAt`; the export emits it as `savedAt` and drops the field. A real write
 * removes the field (`writtenRow`), then `savedAt` is the file value itself.
 */
export function restoredRowExport<T>(row: T): T {
  if (row === null || typeof row !== 'object' || !Object.hasOwn(row, 'backupSavedAt')) return row;
  const exported = { ...(row as Record<string, unknown>) };
  const fileValue = exported.backupSavedAt;
  delete exported.backupSavedAt;
  exported.savedAt = fileValue;
  return exported as T;
}

/** Shared budgets of one export run; a row that crosses either budget ends the collection. */
interface BackupBudget {
  bytes: number;
  nodes: number;
  readonly measureOnly: boolean;
}

/** Frame nodes of a bundle: the root, `format`, `storageSchemaVersion` and one array per store. */
export function frameNodes(storeCount: number): number {
  return 3 + storeCount;
}

const encoder = new TextEncoder();
function byteLength(row: unknown): number {
  return encoder.encode(serializeWorkspaceJson(row)).byteLength;
}

// In der Größenprüfung verbleiben nur leere Listen im Rahmen. Pro Liste zählt ab Zeile zwei das Komma mit.
function fitsRow(budget: BackupBudget, row: unknown, separator: number): boolean {
  budget.nodes += countObjectGraphNodesCapped(row, CLASS_2_IMPORT_LIMITS.maxNodes - budget.nodes);
  if (budget.nodes > CLASS_2_IMPORT_LIMITS.maxNodes) return false;
  budget.bytes += byteLength(row) + separator;
  return budget.bytes <= WORKSPACE_BACKUP_MAX_BYTES;
}

async function readRows<T>(collection: Collection<T>, budget?: BackupBudget, keys?: unknown[], visit?: (row: T) => void): Promise<T[]> {
  const rows: T[] = [];
  let exceedsLimit = false;
  let separator = 0;
  await collection.until(() => exceedsLimit).each((row, cursor) => {
    const exported = budget === undefined ? row : restoredRowExport(row);
    if (budget && !fitsRow(budget, exported, separator)) { exceedsLimit = true; return; }
    separator = 1;
    visit?.(exported);
    if (!budget?.measureOnly) rows.push(exported);
    keys?.push(encodeWorkspaceBackupKey(cursor.primaryKey));
  });
  // Reject after the cursor settles, preserving the limit diagnostic on native abort paths.
  if (exceedsLimit) reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
  return rows;
}

function serializeBackup(backup: unknown, current = true): string {
  if (current) assertCurrentBackup(backup);
  const text = current ? serializeWorkspaceJson(backup) : serializeWorkspaceRecoveryJson(backup as { storageSchemaVersion: number });
  if (current && new TextEncoder().encode(text).byteLength > WORKSPACE_BACKUP_MAX_BYTES) reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
  return text;
}

/** Caller owns the single read transaction over all stores. */
export async function exportWorkspaceBackupSnapshot(db: Dexie): Promise<string> {
  const { backup, budget } = await workspaceSnapshot(db, false);
  return serializeBackup(backup, budget !== undefined);
}

export async function backupVersion(db: Dexie): Promise<number> {
  if (!db.tables.some(table => table.name === 'workspaceMeta')) reject('WORKSPACE_SCHEMA_INVALID');
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  if (!meta || !Number.isInteger(meta.storageSchemaVersion) || meta.storageSchemaVersion < 1) reject('WORKSPACE_SCHEMA_INVALID');
  return meta.storageSchemaVersion;
}

async function workspaceSnapshot(db: Dexie, measureOnly: boolean) {
  const stores: Record<string, unknown> = Object.create(null);
  // Bei neueren Schemata direkt den ersten Cursor öffnen. Ein await ohne IDB-Anfrage kann die Transaktion beenden.
  const storageSchemaVersion = db.verno > STORAGE_SCHEMA_VERSION ? db.verno : await backupVersion(db);
  const current = storageSchemaVersion === STORAGE_SCHEMA_VERSION;
  const budget: BackupBudget | undefined = current ? { measureOnly, bytes: 0, nodes: frameNodes(db.tables.length) } : undefined;
  if (measureOnly && !budget) reject('WORKSPACE_SCHEMA_INVALID');
  const outOfLineKeys: Record<string, unknown[]> = Object.create(null);
  for (const table of db.tables) {
    if (BACKUP_FRAME_MEMBERS.has(table.name)) reject('WORKSPACE_SCHEMA_INVALID');
    // A store whose key is not part of its rows keeps its keys in read order next to the rows.
    const keys = table.schema.primKey.keyPath ? undefined : [];
    if (keys) outOfLineKeys[table.name] = keys;
    stores[table.name] = await readRows(table.toCollection(), budget, keys);
  }
  // Unknown future fields and stores pass through without interpretation.
  const backup = { format: 'gspp-workspace', storageSchemaVersion, ...stores, ...(Object.keys(outOfLineKeys).length > 0 && { outOfLineKeys }) };
  return { backup, budget };
}

function checkFrame({ backup, budget }: { backup: unknown; budget?: BackupBudget }): void {
  if (!budget?.measureOnly) reject('WORKSPACE_SCHEMA_INVALID');
  if (budget.nodes > CLASS_2_IMPORT_LIMITS.maxNodes || budget.bytes + byteLength(backup) > WORKSPACE_BACKUP_MAX_BYTES) reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
}

/** Partition only a known schema; unknown future stores remain available through the global export. */
export async function exportVerbundBackupSnapshot(db: Dexie, verbundId: VerbundId): Promise<string> {
  const { backup } = await verbundSnapshot(db, verbundId);
  return serializeBackup(backup);
}

export function scopeRows(db: Dexie, scopeId: ScopeId) {
  return {
    decisions: db.table<MethodikDecision>('methodikDecisions').where('scopeId').equals(scopeId),
    scopes: db.table<WorkspaceScope>('methodikScopes').where('scopeId').equals(scopeId),
  };
}

type SharedSize = Readonly<Pick<BackupBudget, 'bytes' | 'nodes'> & { scopeId: ScopeId }>;

function memberBudget(verbund: WorkspaceVerbund, shared?: SharedSize): BackupBudget {
  if (shared && shared.scopeId !== verbund.scopeId) reject('WORKSPACE_SCHEMA_INVALID');
  return {
    measureOnly: !!shared,
    // Die Verbundzeile ist bei der Größenprüfung Teil des Rahmens.
    bytes: shared?.bytes ?? byteLength(verbund),
    nodes: (shared?.nodes ?? 0) + frameNodes(8) + countObjectGraphNodesCapped(verbund, CLASS_2_IMPORT_LIMITS.maxNodes),
  };
}

/** Verbundzeile in Exportform und Speicherversion eines Verbundexports. */
export async function exportedVerbund(db: Dexie, verbundId: VerbundId) {
  // Before the first store access: a newer schema may lack a known store.
  if (db.verno > STORAGE_SCHEMA_VERSION) reject('WORKSPACE_SCHEMA_NEWER');
  const storedVerbund = await db.table<WorkspaceVerbund>('verbuende').get(verbundId);
  const verbund = storedVerbund && restoredRowExport(storedVerbund);
  if (!verbund) reject('WORKSPACE_VERBUND_NOT_FOUND');
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  if (!meta || !Number.isInteger(meta.storageSchemaVersion) || meta.storageSchemaVersion < 1) reject('WORKSPACE_SCHEMA_INVALID');
  if (meta.storageSchemaVersion > STORAGE_SCHEMA_VERSION) reject('WORKSPACE_SCHEMA_NEWER');
  return { verbund, storageSchemaVersion: meta.storageSchemaVersion };
}

async function verbundSnapshot(db: Dexie, verbundId: VerbundId, shared?: SharedSize) {
  const { verbund, storageSchemaVersion } = await exportedVerbund(db, verbundId);
  const budget = memberBudget(verbund, shared);
  const rows = verbund.scopeId !== undefined && !shared ? scopeRows(db, verbund.scopeId) : undefined;
  const methodikDecisions = rows ? await readRows(rows.decisions, budget) : [];
  const methodikScopes = rows ? await readRows(rows.scopes, budget) : [];
  const ids = new Set<LocalId>();
  const documents = await readRows(db.table<WorkspaceEnvelope>('documents').where('verbundId').equals(verbundId), budget, undefined, row => ids.add(row.localId));
  const drafts = await readRows(db.table<WorkspaceDraft>('drafts').where('localId').anyOf([...ids]), budget);
  const bindings = ids.size === 0 ? [] : await readRows(db.table<WorkspaceBinding>('bindings').filter(row => ids.has(row.fromLocalId)), budget);
  const reviewTrail = await readRows(db.table<ReviewTrailRow>('reviewTrail').where('localId').anyOf([...ids]), budget);
  const reviewBaseline = await readRows(db.table<ReviewBaseline>('reviewBaseline').where('localId').anyOf([...ids]), budget);
  const backup = { format: 'gspp-workspace-verbund', storageSchemaVersion, verbuende: [verbund], methodikScopes, methodikDecisions, documents, drafts, bindings, reviewTrail, reviewBaseline };
  return { backup, budget };
}

/** Prüft die realen Exportgrenzen ohne Bündelkopie. Nur ein mitgliedsloser Bereich braucht den Gesamtbestand. */
export async function checkDecisionBackup(db: Dexie, scopeId: ScopeId, change: 'append' | 'leave' | { joining: VerbundId[] }): Promise<void> {
  if (change !== 'append' && !await db.table('methodikDecisions').where('scopeId').equals(scopeId).count()) return;
  const members = typeof change === 'object' ? change.joining
    : await db.table<WorkspaceVerbund, VerbundId>('verbuende').filter(row => row.scopeId === scopeId).primaryKeys();
  if (members.length === 0) return checkFrame(await workspaceSnapshot(db, true));
  // Größen nur für diese Transaktion teilen. Die Listen und ihre Feldnamen zählen je Verbund im Rahmen mit.
  const budget = { measureOnly: true, bytes: 0, nodes: 0 };
  const rows = scopeRows(db, scopeId);
  await readRows(rows.decisions, budget);
  await readRows(rows.scopes, budget);
  const shared = { scopeId, bytes: budget.bytes, nodes: budget.nodes };
  if (change === 'leave') return requireRemainingBackup(db, members, shared);
  for (const id of members) checkFrame(await verbundSnapshot(db, id, shared));
}

// Beim Austritt genügt ein verbleibender Sicherungsweg. Andere Mitglieder können selbst über der Grenze liegen.
async function requireRemainingBackup(db: Dexie, members: readonly VerbundId[], shared: SharedSize): Promise<void> {
  for (const id of members) {
    try {
      return checkFrame(await verbundSnapshot(db, id, shared));
    } catch (error) {
      if (!(error instanceof StorageFailure) || error.code !== 'WORKSPACE_BACKUP_LIMIT_EXCEEDED') throw error;
    }
  }
  reject('WORKSPACE_BACKUP_LIMIT_EXCEEDED');
}

/**
 * Fresh shared stamp of both restores: past the previous `workspaceMeta.savedAt` and every row value of the bundle, so no
 * comparison value issued before the restore and none carried by the bundle matches a restored row. The bundle's own
 * `workspaceMeta.savedAt` is no row value and stays out: it carries the stamp of the restore that preceded its export.
 */
async function restoredStamp(db: Dexie, rows: readonly { savedAt: string }[]): Promise<string> {
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  if (!meta) reject('WORKSPACE_SCHEMA_INVALID');
  const latest = rows.reduce((max, row) => Math.max(max, Date.parse(row.savedAt)), Date.parse(meta.savedAt));
  // The mark must lie after every restored value and still within the bundle grammar; it may take the reserved last millisecond.
  if (latest >= LAST_TIMESTAMP_MS) reject('WORKSPACE_BACKUP_INVALID');
  return timestamp(new Date(latest).toISOString(), LAST_TIMESTAMP_MS);
}

/** The stored comparison value is the fresh stamp; the file value stays visible in every export as `backupSavedAt`. */
function restoredRow<T extends { savedAt: string }>(row: T, stamp: string): T & { backupSavedAt: string } {
  return { ...row, savedAt: stamp, backupSavedAt: row.savedAt };
}

/** Row as a real write stores it: without `backupSavedAt`; its `savedAt` is then the write stamp itself. */
export function writtenRow<T extends { backupSavedAt?: string }>(row: T): T {
  const written = { ...row };
  delete written.backupSavedAt;
  return written;
}

/** Scope row after a membership change; it must keep the bundle form, or neither export could carry it. */
export function touchedScope(scope: WorkspaceScope, stamp: string): WorkspaceScope {
  const touched = { ...writtenRow(scope), savedAt: stamp };
  if (!validWorkspaceScope(touched)) reject('WORKSPACE_SCOPE_INVALID');
  return touched;
}

/** Vor v13 gibt es keine Ereignisse. Eine fehlende Liste ab v13 darf den Zielbestand nie leeren. */
export function decisionsForRestore(file: WorkspaceBackupFile | WorkspaceVerbundBackup): MethodikDecision[] {
  if (file.storageSchemaVersion < 13) return [];
  if (!Array.isArray(file.methodikDecisions)) reject('WORKSPACE_BACKUP_INVALID');
  return file.methodikDecisions;
}

/** Caller owns the single write transaction and has validated the whole bundle. */
export async function restoreWorkspaceBackupSnapshot(db: Dexie, backup: WorkspaceBackup, target: WorkspaceRestoreTarget): Promise<void> {
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  // After auto-reopen db.verno can lag; native IndexedDB uses ten times the Dexie version.
  if (db.backendDB().version !== target.storageSchemaVersion * 10 || meta?.databaseId !== target.databaseId || meta.storageSchemaVersion !== target.storageSchemaVersion || meta.savedAt !== target.savedAt) reject('WORKSPACE_SAVE_CONFLICT');
  const stamp = await restoredStamp(db, [
    ...backup.verbuende, ...backup.methodikScopes, ...backup.documents, ...backup.drafts,
    ...backup.reviewTrail.map(row => ({ savedAt: row.createdAt })),
  ]);
  const decisions = decisionsForRestore(backup);
  for (const table of db.tables) await table.clear();
  await db.table('verbuende').bulkAdd(backup.verbuende.map(row => restoredRow(row, stamp)));
  await db.table('methodikDecisions').bulkAdd(decisions);
  await db.table('methodikScopes').bulkAdd(backup.methodikScopes.map(row => restoredRow(row, stamp)));
  await db.table('documents').bulkAdd(backup.documents.map(row => restoredRow({ ...row, storageSchemaVersion: STORAGE_SCHEMA_VERSION }, stamp)));
  await db.table('drafts').bulkAdd(backup.drafts.map(row => restoredRow(row, stamp)));
  await db.table('bindings').bulkAdd(backup.bindings);
  await db.table('reviewTrail').bulkAdd(backup.reviewTrail);
  await db.table('reviewBaseline').bulkAdd(backup.reviewBaseline);
  await db.table('workspaceMeta').bulkAdd(backup.workspaceMeta.map(row => ({ ...row, databaseId: meta.databaseId, storageSchemaVersion: STORAGE_SCHEMA_VERSION, savedAt: stamp })));
}

/** Restore rule R2: the scope state plus the target scope row whose stamp binds the preview. */
async function readRestoreScope(db: Dexie, fileScope: WorkspaceScope | null, existingVerbund: WorkspaceVerbund | null): Promise<{ scope: VerbundRestoreScope; targetScope: WorkspaceScope | null }> {
  const scopes = db.table<WorkspaceScope, ScopeId>('methodikScopes');
  const targetScope = fileScope && (await scopes.get(fileScope.scopeId) ?? null);
  if (existingVerbund && existingVerbund.scopeId !== fileScope?.scopeId) {
    const current = existingVerbund.scopeId === undefined ? null : await scopes.get(existingVerbund.scopeId) ?? null;
    return { scope: { kind: 'conflict', current, file: fileScope }, targetScope };
  }
  if (!fileScope) return { scope: { kind: 'none' }, targetScope };
  if (targetScope) return { scope: { kind: 'kept', current: targetScope, file: fileScope, assigns: existingVerbund === null }, targetScope };
  return { scope: { kind: 'created', file: fileScope }, targetScope };
}

/** A scope the restore creates must not bind evidence to a target document of another Verbund; a missing document stays allowed. */
async function foreignEvidenceTarget(db: Dexie, scope: WorkspaceScope, verbundId: VerbundId): Promise<boolean> {
  const documents = db.table<WorkspaceEnvelope, LocalId>('documents');
  for (const { target } of scope.evidence) {
    if (target.kind !== 'local-document') continue;
    const document = await documents.get(target.localId);
    if (document && document.verbundId !== verbundId) return true;
  }
  return false;
}

/** Der Primärschlüssel in IndexedDB unterscheidet Großschreibung, die UUID im Bündel nicht. */
async function decisionIdCollision(db: Dexie, rows: readonly MethodikDecision[]): Promise<boolean> {
  if (!rows.length) return false;
  const incoming = new Set(rows.map(row => uuidKey(row.decisionId)));
  const ids = await db.table<MethodikDecision, string>('methodikDecisions').toCollection().primaryKeys();
  return ids.some(id => incoming.has(uuidKey(id)));
}

/** Caller owns one transaction covering all workspace stores, in preview and before replacement. */
export async function readVerbundRestorePreviewSnapshot(db: Dexie, backup: WorkspaceVerbundBackup): Promise<WorkspaceVerbundRestorePreview> {
  if (db.backendDB().version > STORAGE_SCHEMA_VERSION * 10) reject('WORKSPACE_SCHEMA_NEWER');
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  if (meta?.storageSchemaVersion !== STORAGE_SCHEMA_VERSION || typeof meta.databaseId !== 'string') reject('WORKSPACE_SCHEMA_INVALID');
  const verbundId = backup.verbuende[0].verbundId;
  const documents = db.table<WorkspaceEnvelope, LocalId>('documents');
  for (const row of backup.documents) {
    const existing = await documents.get(row.localId);
    if (existing && existing.verbundId !== verbundId) reject('WORKSPACE_BACKUP_CONFLICT');
  }
  const existingVerbund = await db.table<WorkspaceVerbund>('verbuende').get(verbundId) ?? null;
  if (requirementPackageConflict(backup.verbuende[0], existingVerbund) || await foreignPackageReference(db, backup)) reject('WORKSPACE_BACKUP_CONFLICT');
  const { scope, targetScope } = await readRestoreScope(db, backup.methodikScopes?.[0] ?? null, existingVerbund);
  if (scope.kind === 'created' && (await foreignEvidenceTarget(db, scope.file, verbundId) || await decisionIdCollision(db, decisionsForRestore(backup)))) reject('WORKSPACE_BACKUP_CONFLICT');
  const members: Pick<WorkspaceEnvelope, 'localId' | 'savedAt'>[] = [];
  await documents.where('verbundId').equals(verbundId).each(row => { members.push({ localId: row.localId, savedAt: row.savedAt }); });
  members.sort((a, b) => a.localId < b.localId ? -1 : 1);
  const memberIds = new Set(members.map(row => row.localId));
  const targetDocuments: WorkspaceVerbundRestoreTarget['documents'][number][] = [];
  let draftCount = 0;
  let trailCount = 0;
  let baselineCount = 0;
  for (const row of members) {
    const draft = await db.table<WorkspaceDraft>('drafts').get(row.localId);
    const trail = db.table<ReviewTrailRow>('reviewTrail').where('localId').equals(row.localId);
    const last = await trail.last();
    const baseline = await db.table<ReviewBaseline>('reviewBaseline').get(row.localId);
    if (draft) draftCount++;
    trailCount += await trail.count();
    if (baseline) baselineCount++;
    targetDocuments.push({ localId: row.localId, savedAt: row.savedAt, draftSavedAt: draft?.savedAt ?? null, trailSequence: last?.sequence ?? null, baselineSequence: baseline?.sequence ?? null });
  }
  return {
    kind: 'verbund', backup, verbundId, name: backup.verbuende[0].name, existingVerbund, scope,
    target: { databaseId: meta.databaseId, storageSchemaVersion: meta.storageSchemaVersion, nativeDatabaseVersion: db.backendDB().version, verbundSavedAt: existingVerbund?.savedAt ?? null, documents: targetDocuments, scope: targetScope },
    counts: {
      verbuende: { file: 1, target: existingVerbund ? 1 : 0 },
      documents: { file: backup.documents.length, target: members.length },
      drafts: { file: backup.drafts.length, target: draftCount },
      bindings: { file: backup.bindings.length, target: await db.table<WorkspaceBinding>('bindings').filter(row => memberIds.has(row.fromLocalId)).count() },
      reviewTrail: { file: backup.reviewTrail.length, target: trailCount },
      reviewBaseline: { file: backup.reviewBaseline.length, target: baselineCount },
    },
  };
}

/** Validate collisions before the first write; the caller owns the single write transaction. */
export async function restoreVerbundBackupSnapshot(db: Dexie, backup: WorkspaceVerbundBackup, target: WorkspaceVerbundRestoreTarget): Promise<void> {
  const meta = await db.table<WorkspaceMeta>('workspaceMeta').get('workspace');
  if (db.backendDB().version !== target.nativeDatabaseVersion || meta?.databaseId !== target.databaseId || meta.storageSchemaVersion !== target.storageSchemaVersion) reject('WORKSPACE_SAVE_CONFLICT');
  const current = await readVerbundRestorePreviewSnapshot(db, backup);
  if (JSON.stringify(current.target) !== JSON.stringify(target)) reject('WORKSPACE_SAVE_CONFLICT');
  if (current.scope.kind === 'conflict') reject('WORKSPACE_BACKUP_CONFLICT');
  const verbundId = backup.verbuende[0].verbundId;
  const documents = db.table<WorkspaceEnvelope, LocalId>('documents');
  const stamp = await restoredStamp(db, [
    ...backup.verbuende, ...backup.methodikScopes ?? [], ...backup.documents, ...backup.drafts,
    ...backup.reviewTrail.map(row => ({ savedAt: row.createdAt })),
  ]);
  // A join really writes the kept row: its export carries `V` itself, which only a restore stamp may hold.
  const joins = current.scope.kind === 'kept' && current.scope.assigns;
  if (joins && Date.parse(stamp) >= LAST_TIMESTAMP_MS) reject('WORKSPACE_TIMESTAMP_EXHAUSTED');
  const joined = joins ? touchedScope(current.scope.current, stamp) : null;
  const oldIds = new Set(await documents.where('verbundId').equals(verbundId).primaryKeys());
  await db.table<WorkspaceBinding>('bindings').filter(row => oldIds.has(row.fromLocalId) || (row.target.kind === 'local' && oldIds.has(row.target.localId))).delete();
  await db.table('drafts').bulkDelete([...oldIds]);
  await db.table('reviewTrail').where('localId').anyOf([...oldIds]).delete();
  await db.table('reviewBaseline').bulkDelete([...oldIds]);
  await documents.bulkDelete([...oldIds]);
  await db.table('verbuende').put(restoredRow(backup.verbuende[0], stamp));
  // R2: an existing scope row stays as it is unless its membership grows; a missing one is taken from the file.
  if (current.scope.kind === 'created') {
    await db.table('methodikScopes').add(restoredRow(current.scope.file, stamp));
    await db.table('methodikDecisions').bulkAdd(decisionsForRestore(backup));
  }
  if (joined) await db.table('methodikScopes').put(joined);
  await documents.bulkAdd(backup.documents.map(row => restoredRow({ ...row, storageSchemaVersion: STORAGE_SCHEMA_VERSION }, stamp)));
  await db.table('drafts').bulkAdd(backup.drafts.map(row => restoredRow(row, stamp)));
  await db.table('bindings').bulkAdd(backup.bindings);
  await db.table('reviewTrail').bulkAdd(backup.reviewTrail);
  await db.table('reviewBaseline').bulkAdd(backup.reviewBaseline);
  await db.table('workspaceMeta').update('workspace', { savedAt: stamp });
  if (current.scope.kind === 'kept') await checkDecisionBackup(db, current.scope.current.scopeId, { joining: [verbundId] });
}
