import { hasRegistryKeyGrammar } from '@/domain/sourceRegistry';
import { CLASS_2_IMPORT_LIMITS } from '@/domain/class2ImportLimits.mjs';
import { serializeWorkspaceJson } from '@/domain/workspaceJson';
import { OSCAL_ROOT_KEYS, type OscalRootKey } from '@/domain/oscalVersionMatrix';
import { validMethodikDecision } from '@/domain/methodikDecision';
import { CONTENT_HASH_ALGORITHM, CONTENT_HASH_VERSION } from '@/domain/reviewTrail';
import { bindsEnvelopeSource, withinSourceLimits } from '@/adapters/workspaceDraftSource';
import { SCOPE_BOUNDARY_DETAILS } from '@/domain/scopeBoundary';
import { scopeEvidenceConsistent, validScopeEvidence } from '@/domain/scopeEvidence';
import { validRiskRecords } from '@/domain/riskReviews';
import { hasRiskFramework, isNormalizedText as normalized, scopeItemsConsistent, uuidKey, uuidSet, validItemResponsibility, validItemSource, validScopeItem, type ScopeItem } from '@/domain/scopeItems';
import {
  REQUIREMENT_PACKAGE_ROOTS, STORAGE_SCHEMA_VERSION, isVerbundName,
  type DocumentSnapshot, type WorkspaceBackup, type WorkspaceBackupFile, type WorkspaceScope, type WorkspaceVerbund, type WorkspaceVerbundBackup,
} from '@/domain/workspaceModel';

type StorageVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const DIFF_KINDS = new Set(['added', 'removed', 'changed']);
const DIFF_VALUE_KINDS = new Set(['object', 'array', 'string', 'number', 'boolean', 'null']);
const DECISIONS = new Set(['reviewed', 'changes-requested', 'approved', 'withdrawn']);

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function fields(value: unknown, required: string[], optional: string[] = []): value is Record<string, unknown> {
  return record(value) && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
export function uuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
function nonEmptyString(value: unknown): value is string { return typeof value === 'string' && value.length > 0; }
function positiveInteger(value: unknown): value is number { return Number.isInteger(value) && (value as number) > 0; }
function timestamp(value: unknown): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);
}
function times(value: Record<string, unknown>): boolean { return timestamp(value.createdAt) && timestamp(value.savedAt); }

/**
 * Vier Teilprüfungen eines Bündels: v1 kennt weder Trail noch Baseline, v2
 * verlangt beide Schlüssel. Die Version wird nie aus dem Inhalt geraten.
 */
interface BundleContext {
  readonly version: StorageVersion;
  readonly verbuende: Set<string>;
  readonly scopes: Set<string>;
  readonly decisionIds: Set<string>;
  readonly packageIds: Set<string>;
  /** Baseline-`localId` je Paket und der Verbund, dem sie gehören muss. */
  readonly baselines: Map<string, string>;
  readonly documents: Map<string, { verbundId: string; rootType: string; oscalVersion: string }>;
  readonly drafts: Set<string>;
  readonly bindings: Set<string>;
  readonly sequences: Map<string, number>;
  readonly checkpoints: Map<string, Map<number, DocumentSnapshot>>;
  readonly approvals: Map<string, Map<string, number>>;
  readonly reviewBaselines: Set<string>;
  metaSeen: boolean;
}

function newContext(version: StorageVersion): BundleContext {
  return {
    version,
    verbuende: new Set(),
    scopes: new Set(),
    decisionIds: new Set(),
    packageIds: new Set(),
    baselines: new Map(),
    documents: new Map(),
    drafts: new Set(),
    bindings: new Set(),
    sequences: new Map(),
    checkpoints: new Map(),
    approvals: new Map(),
    reviewBaselines: new Set(),
    metaSeen: false,
  };
}

function emptyList(value: unknown): boolean { return Array.isArray(value) && value.length === 0; }

/** Abgrenzungseintrag (`category: 'scope'`) in geschlossener Form; jede andere Kategorie und jedes Fremdfeld ist ungültig. */
function validScopeBoundary(value: unknown): boolean {
  if (!fields(value, ['itemId', 'category', 'details', 'evidenceIds', 'conflictsWith', 'supersedes'], ['content', 'source', 'responsibility'])) return false;
  const { details, source, responsibility } = value;
  return uuid(value.itemId) && value.category === 'scope'
    && (value.content === undefined || normalized(value.content, false))
    && fields(details, SCOPE_BOUNDARY_DETAILS.map(([key]) => key)) && SCOPE_BOUNDARY_DETAILS.every(([key]) => normalized(details[key]))
    && validItemSource(source) && validItemResponsibility(responsibility)
    && uuidSet(value.evidenceIds) && emptyList(value.conflictsWith) && emptyList(value.supersedes);
}

/** Bis Schemaversion 5 ist `items` leer, in 6 höchstens die Abgrenzung; ab 7 kommen die Kontexteinträge samt Querregeln hinzu, ab 9 Belegzuordnungen, ab 10 die Kennzeichnung `roles.designation`, ab 11 der Risikorahmen `details.riskFramework`. */
function validScopeItems(items: unknown, version: StorageVersion): boolean {
  if (!Array.isArray(items)) return false;
  if (version < 9 && !items.every(item => record(item) && emptyList(item.evidenceIds))) return false;
  if (version < 10 && items.some(item => record(item) && record(item.details) && Object.hasOwn(item.details, 'designation'))) return false;
  if (version < 7) return items.length <= (version === 6 ? 1 : 0) && items.every(validScopeBoundary);
  // Der Risikorahmen `details.riskFramework` besteht ab Schemaversion 11.
  return items.every(item => validScopeBoundary(item) || (validScopeItem(item) && (version >= 11 || !hasRiskFramework(item))))
    && scopeItemsConsistent(items as ScopeItem[]);
}

/** Belegindex ab Schemaversion 9; Ziele dürfen fehlen (Teilbackup, gelöschtes Dokument), Originalbytes trägt er nie. */
function validEvidence(evidence: unknown, version: StorageVersion): boolean {
  if (!Array.isArray(evidence)) return false;
  if (version < 9) return evidence.length === 0;
  return evidence.every(validScopeEvidence) && scopeEvidenceConsistent(evidence);
}

/** Prüfbelege und Änderungsanlässe ab Schemaversion 12; eine fehlende Liste ist leer, davor fehlen beide. */
function validRiskLists(row: Record<string, unknown>, version: StorageVersion): boolean {
  if (version < 12) return !Object.hasOwn(row, 'riskReviews') && !Object.hasOwn(row, 'riskChanges');
  // Eine fehlende Liste ist leer; ein vorhandener Wert muss eine Liste sein.
  const list = (key: string) => Object.hasOwn(row, key) ? row[key] : [];
  return validRiskRecords(list('riskReviews'), list('riskChanges'), row.items as ScopeItem[]);
}

export function validWorkspaceScope(row: unknown, version: StorageVersion = STORAGE_SCHEMA_VERSION): row is WorkspaceScope {
  return fields(row, ['scopeId', 'name', 'createdAt', 'savedAt', 'items', 'evidence'], ['backupSavedAt', 'riskReviews', 'riskChanges'])
    && uuid(row.scopeId) && isVerbundName(row.name) && times(row) && validBackupSavedAt(row.backupSavedAt)
    && validScopeItems(row.items, version)
    && validEvidence(row.evidence, version)
    && validRiskLists(row, version)
    && row.name.length <= CLASS_2_IMPORT_LIMITS.maxBytes
    && new TextEncoder().encode(serializeWorkspaceJson(withoutStamps(row))).byteLength <= CLASS_2_IMPORT_LIMITS.maxBytes;
}

/** Restore und Export tauschen nur diese Stempel; ohne sie ist die gemessene Größe in Datei, Speicher und Export dieselbe. */
function withoutStamps(row: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'savedAt' && key !== 'backupSavedAt'));
}

function collectScopes(context: BundleContext, rows: readonly unknown[]): boolean {
  for (const row of rows) {
    if (!validWorkspaceScope(row, context.version) || context.scopes.has(row.scopeId)) return false;
    context.scopes.add(row.scopeId);
  }
  return true;
}

function collectVerbuende(context: BundleContext, rows: readonly unknown[]): boolean {
  const optional = [...(context.version >= 3 ? ['backupSavedAt'] : []), ...(context.version >= 4 ? ['scopeId'] : []), ...(context.version >= 5 ? ['requirementPackage'] : [])];
  for (const row of rows) {
    if (!fields(row, ['verbundId', 'name', 'createdAt', 'savedAt'], optional) || !uuid(row.verbundId) || !isVerbundName(row.name)
      || !times(row) || !validBackupSavedAt(row.backupSavedAt) || context.verbuende.has(row.verbundId)) return false;
    if (Object.hasOwn(row, 'scopeId') && (!uuid(row.scopeId) || !context.scopes.has(row.scopeId))) return false;
    if (Object.hasOwn(row, 'requirementPackage') && !collectRequirementPackage(context, row.requirementPackage, row.verbundId)) return false;
    context.verbuende.add(row.verbundId);
  }
  return true;
}

/**
 * Paket eines Verbunds: eindeutige `packageId`, Baseline `profile`/`catalog` mit vollständigem Stand,
 * Pins in fester Folge `local` (gleich der Baseline) und höchstens ein `class-1`. Wie bei `derivedFrom` gilt für den Artefaktschlüssel nur die Grammatik, damit ein exportiertes Paket wiederherstellbar bleibt, wenn sein Schlüssel später aus dem Register fällt. Die Baseline darf fehlen
 * („nicht auflösbar“), aber nie zu einem anderen Verbund gehören (`collectDocuments`).
 */
function collectRequirementPackage(context: BundleContext, value: unknown, verbundId: string): boolean {
  if (!fields(value, ['packageId', 'baseline', 'sourcePins']) || !uuid(value.packageId) || context.packageIds.has(value.packageId)) return false;
  const baseline = value.baseline;
  if (!fields(baseline, ['localId', 'stand']) || !uuid(baseline.localId) || !validSnapshot(baseline.stand)
    || !REQUIREMENT_PACKAGE_ROOTS.includes(baseline.stand.rootType) || context.baselines.has(baseline.localId)) return false;
  const pins = value.sourcePins;
  if (!Array.isArray(pins) || pins.length < 1 || pins.length > 2) return false;
  const [local, classOne] = pins as unknown[];
  if (!fields(local, ['kind', 'localId', 'stand']) || local.kind !== 'local' || local.localId !== baseline.localId
    || !validSnapshot(local.stand) || !sameSnapshot(local.stand, baseline.stand)) return false;
  if (classOne !== undefined && !(fields(classOne, ['kind', 'artifactKey', 'snapshotCommit', 'contentSha256']) && classOne.kind === 'class-1'
    && validDerivedFrom({ artifactKey: classOne.artifactKey, contentSha256: classOne.contentSha256, snapshotCommit: classOne.snapshotCommit }))) return false;
  context.packageIds.add(value.packageId);
  context.baselines.set(baseline.localId, verbundId);
  return true;
}

function validDerivedFrom(value: unknown): boolean {
  if (value === undefined) return true;
  return fields(value, ['artifactKey', 'contentSha256', 'snapshotCommit'])
    && hasRegistryKeyGrammar(value.artifactKey) && typeof value.contentSha256 === 'string'
    && SHA256.test(value.contentSha256) && typeof value.snapshotCommit === 'string'
    && /^[a-f0-9]{40}$/.test(value.snapshotCommit);
}

/** Ein mitgeführtes `backupSavedAt` — der `savedAt`-Wert eines eingelesenen Bündels — muss ein Zeitstempel sein. */
function validBackupSavedAt(value: unknown): boolean {
  return value === undefined || timestamp(value);
}

function validDocumentFields(row: unknown, version: StorageVersion): row is Record<string, unknown> {
  return fields(row, ['localId', 'verbundId', 'storageSchemaVersion', 'rootType', 'oscalVersion', 'trustClass', 'documentState', 'createdAt', 'savedAt', 'source'], ['derivedFrom', 'backupSavedAt'])
    && uuid(row.localId) && uuid(row.verbundId) && row.storageSchemaVersion === version
    && OSCAL_ROOT_KEYS.includes(row.rootType as never) && nonEmptyString(row.oscalVersion)
    && row.trustClass === 'class-2-local-user' && ['imported', 'draft', 'export-ready'].includes(row.documentState as string)
    && times(row) && validBackupSavedAt(row.backupSavedAt) && validDerivedFrom(row.derivedFrom);
}

function validDocumentRoot(row: Record<string, unknown>): boolean {
  if (!record(row.source)) return false;
  const root = row.source[row.rootType as string];
  return record(root) && root.uuid !== row.localId;
}

function collectDocuments(context: BundleContext, rows: readonly unknown[]): boolean {
  for (const row of rows) {
    if (!validDocumentFields(row, context.version) || !context.verbuende.has(row.verbundId as string)
      || context.documents.has(row.localId as string) || !validDocumentRoot(row)) return false;
    const owner = context.baselines.get(row.localId as string);
    if (owner !== undefined && owner !== row.verbundId) return false;
    context.documents.set(row.localId as string, { verbundId: row.verbundId as string, rootType: row.rootType as string, oscalVersion: row.oscalVersion as string });
  }
  return true;
}

/** Nichtleere Abbildung kleingeschriebener Prozess-UUIDs auf eine Verbund-UUID oder `null`. */
export function validAdoptionOrigins(value: unknown): boolean {
  return record(value) && Object.keys(value).length > 0
    && Object.entries(value).every(([key, origin]) => uuid(key) && key === key.toLowerCase() && (origin === null || uuid(origin)));
}

function validDrafts(context: BundleContext, rows: readonly unknown[]): boolean {
  for (const row of rows) {
    if (!fields(row, ['localId', 'savedAt', 'source'], ['backupSavedAt', ...(context.version >= 8 ? ['adoptionOrigins'] : [])]) || !uuid(row.localId) || !context.documents.has(row.localId)
      || context.drafts.has(row.localId) || !timestamp(row.savedAt) || !validBackupSavedAt(row.backupSavedAt)
      || (row.adoptionOrigins !== undefined && !validAdoptionOrigins(row.adoptionOrigins))) return false;
    context.drafts.add(row.localId);
  }
  return true;
}

function validBindingFields(row: unknown, context: BundleContext): row is Record<string, unknown> {
  return fields(row, ['fromLocalId', 'pointer', 'href', 'target']) && uuid(row.fromLocalId) && context.documents.has(row.fromLocalId)
    && typeof row.pointer === 'string' && /^(?:\/(?:[^~/]|~[01])*)*$/.test(row.pointer)
    && typeof row.href === 'string' && record(row.target);
}

function validBindingTarget(context: BundleContext, target: Record<string, unknown>, fromLocalId: string): boolean {
  if (target.kind === 'local') {
    return fields(target, ['kind', 'localId']) && uuid(target.localId) && context.documents.has(target.localId)
      && context.documents.get(fromLocalId)?.verbundId === context.documents.get(target.localId)?.verbundId;
  }
  return target.kind === 'class-1' && fields(target, ['kind', 'artifactKey']) && hasRegistryKeyGrammar(target.artifactKey);
}

function collectBindings(context: BundleContext, rows: readonly unknown[]): boolean {
  for (const row of rows) {
    if (!validBindingFields(row, context)) return false;
    const key = JSON.stringify([row.fromLocalId, row.pointer]);
    if (context.bindings.has(key)) return false;
    context.bindings.add(key);
    if (!validBindingTarget(context, row.target as Record<string, unknown>, row.fromLocalId as string)) return false;
  }
  return true;
}

function validWorkspaceMeta(rows: readonly unknown[], version: StorageVersion): boolean {
  return rows.length === 1 && rows.every(row => fields(row, ['id', 'storageSchemaVersion', 'createdAt', 'savedAt', ...(version >= 3 ? ['databaseId'] : [])])
    && row.id === 'workspace' && row.storageSchemaVersion === version && times(row) && (version < 3 || uuid(row.databaseId)));
}

function validSnapshot(value: unknown): value is DocumentSnapshot {
  return fields(value, ['rootType', 'uuid', 'lastModified', 'version', 'oscalVersion', 'contentHash'])
    && OSCAL_ROOT_KEYS.includes(value.rootType as never) && nonEmptyString(value.uuid)
    && nonEmptyString(value.lastModified) && nonEmptyString(value.version) && nonEmptyString(value.oscalVersion)
    && fields(value.contentHash, ['version', 'algorithm', 'value'])
    && value.contentHash.version === CONTENT_HASH_VERSION && value.contentHash.algorithm === CONTENT_HASH_ALGORITHM
    && typeof value.contentHash.value === 'string' && SHA256.test(value.contentHash.value);
}

function validDiff(value: unknown, sequence: number, checkpoints: ReadonlyMap<number, DocumentSnapshot>): boolean {
  if (!fields(value, ['version', 'baseSequence', 'entries', 'truncated'])) return false;
  if (value.version !== 1 || typeof value.truncated !== 'boolean' || !Array.isArray(value.entries)) return false;
  const base = value.baseSequence;
  if (!(base === null || (positiveInteger(base) && base < sequence && checkpoints.has(base)))) return false;
  return value.entries.every(entry => fields(entry, ['path', 'kind', 'valueKind', 'marker'])
    && typeof entry.path === 'string' && entry.path.startsWith('/')
    && DIFF_KINDS.has(entry.kind as string) && DIFF_VALUE_KINDS.has(entry.valueKind as string)
    && typeof entry.marker === 'boolean');
}

/**
 * Ein Trail-Stand gehört über `localId` zum Dokument, trägt aber seinen eigenen
 * Root-Typ: nach einem zulässigen Root-Wechsel bleiben Altzeilen Historie.
 */
function validStandForDocument(context: BundleContext, localId: string, stand: unknown): stand is DocumentSnapshot {
  return context.documents.has(localId) && validSnapshot(stand);
}

function sameSnapshot(left: DocumentSnapshot, right: DocumentSnapshot): boolean {
  return left.rootType === right.rootType && left.uuid === right.uuid && left.lastModified === right.lastModified
    && left.version === right.version && left.oscalVersion === right.oscalVersion
    && left.contentHash.version === right.contentHash.version && left.contentHash.algorithm === right.contentHash.algorithm
    && left.contentHash.value === right.contentHash.value;
}

function collectCheckpoint(context: BundleContext, row: Record<string, unknown>, localId: string, sequence: number): boolean {
  if (!fields(row, ['localId', 'sequence', 'kind', 'createdAt', 'documentState', 'stand', 'diff'])
    || !timestamp(row.createdAt) || !['imported', 'draft', 'export-ready'].includes(row.documentState as string)) return false;
  const checkpoints = context.checkpoints.get(localId) ?? new Map<number, DocumentSnapshot>();
  if (!validStandForDocument(context, localId, row.stand) || !validDiff(row.diff, sequence, checkpoints)) return false;
  checkpoints.set(sequence, row.stand);
  context.checkpoints.set(localId, checkpoints);
  return true;
}

function collectApproval(context: BundleContext, row: Record<string, unknown>, localId: string, sequence: number): boolean {
  if (row.decision !== 'approved') return row.actionUuid === undefined;
  if (!uuid(row.actionUuid)) return false;
  const approved = context.approvals.get(localId) ?? new Map<string, number>();
  approved.set(row.actionUuid, sequence);
  context.approvals.set(localId, approved);
  return true;
}

function validWithdrawal(context: BundleContext, row: Record<string, unknown>, localId: string): boolean {
  if (row.decision !== 'withdrawn') return row.withdraws === undefined;
  if (!fields(row.withdraws, ['sequence', 'actionUuid']) || !positiveInteger(row.withdraws.sequence) || !uuid(row.withdraws.actionUuid)) return false;
  return context.approvals.get(localId)?.get(row.withdraws.actionUuid) === row.withdraws.sequence;
}

function validDecisionDetails(row: Record<string, unknown>): boolean {
  if (row.roleId !== undefined && !nonEmptyString(row.roleId)) return false;
  if (row.partyUuids !== undefined && (!Array.isArray(row.partyUuids) || !row.partyUuids.length || new Set(row.partyUuids).size !== row.partyUuids.length
    || !row.partyUuids.every(nonEmptyString))) return false;
  if (row.reason !== undefined && (typeof row.reason !== 'string' || row.reason.length > 1000)) return false;
  return true;
}

function collectDecision(context: BundleContext, row: Record<string, unknown>, localId: string, sequence: number): boolean {
  if (!fields(row, ['localId', 'sequence', 'kind', 'createdAt', 'decision', 'stand'], ['actionUuid', 'withdraws', 'roleId', 'partyUuids', 'reason'])
    || row.kind !== 'decision' || !timestamp(row.createdAt) || !DECISIONS.has(row.decision as string)
    || !validStandForDocument(context, localId, row.stand)) return false;
  return collectApproval(context, row, localId, sequence)
    && validWithdrawal(context, row, localId)
    && validDecisionDetails(row);
}

function collectReviewTrail(context: BundleContext, rows: readonly unknown[]): boolean {
  if (context.version < 2) return true;
  for (const row of rows) {
    if (!record(row) || !context.documents.has(row.localId as string)) return false;
    const localId = row.localId as string;
    const sequence = row.sequence;
    if (!positiveInteger(sequence) || sequence <= (context.sequences.get(localId) ?? 0)) return false;
    context.sequences.set(localId, sequence);
    const accepted = row.kind === 'checkpoint'
      ? collectCheckpoint(context, row, localId, sequence)
      : collectDecision(context, row, localId, sequence);
    if (!accepted) return false;
  }
  return true;
}

function collectReviewBaseline(context: BundleContext, rows: readonly unknown[]): boolean {
  if (context.version < 2) return true;
  for (const row of rows) {
    if (!fields(row, ['localId', 'sequence', 'stand', 'source']) || !context.documents.has(row.localId as string)
      || !positiveInteger(row.sequence) || context.reviewBaselines.has(row.localId as string)) return false;
    const localId = row.localId as string;
    const document = context.documents.get(localId);
    const checkpoint = context.checkpoints.get(localId)?.get(row.sequence as number);
    if (!checkpoint || !validSnapshot(row.stand) || !sameSnapshot(row.stand, checkpoint) || row.stand.rootType !== document?.rootType) return false;
    if (!document || !withinSourceLimits(row.source) || !bindsEnvelopeSource(row.source, document.rootType as never, document.oscalVersion)) return false;
    context.reviewBaselines.add(localId);
  }
  return true;
}

/** Entscheidungs-IDs sind ohne Unterschied zwischen Groß- und Kleinschreibung eindeutig. */
function collectDecisions(context: BundleContext, rows: readonly unknown[]): boolean {
  for (const row of rows) {
    if (!validMethodikDecision(row) || !context.scopes.has(row.scopeId) || context.decisionIds.has(uuidKey(row.decisionId))) return false;
    context.decisionIds.add(uuidKey(row.decisionId));
  }
  return true;
}

/** Call in store dependency order; retained state contains identifiers, never source graphs. */
export function createWorkspaceStructureValidator(version: StorageVersion = STORAGE_SCHEMA_VERSION) {
  const context = newContext(version);
  return {
    methodikScopes: (row: unknown) => version >= 4 && collectScopes(context, [row]),
    methodikDecisions: (row: unknown) => version >= 13 && collectDecisions(context, [row]),
    verbuende: (row: unknown) => collectVerbuende(context, [row]),
    documents: (row: unknown) => collectDocuments(context, [row]),
    drafts: (row: unknown) => validDrafts(context, [row]),
    bindings: (row: unknown) => collectBindings(context, [row]),
    reviewTrail: (row: unknown) => collectReviewTrail(context, [row]),
    reviewBaseline: (row: unknown) => collectReviewBaseline(context, [row]),
    workspaceMeta: (row: unknown) => {
      if (context.metaSeen || !validWorkspaceMeta([row], version)) return false;
      context.metaSeen = true;
      return true;
    },
    get hasWorkspaceMeta() { return context.metaSeen; },
    rootTypeOf: (localId: string) => context.documents.get(localId)?.rootType as OscalRootKey | undefined,
  };
}

/** Scopezeilen vor den Verbünden; ein Verbundbündel trägt genau die Scopezeile seines zugeordneten Verbunds, sonst keine. */
function collectBundleScopes(context: BundleContext, scopes: unknown, verbuende: readonly WorkspaceVerbund[], partitioned: boolean): boolean {
  if (!Array.isArray(scopes) || !collectScopes(context, scopes) || !collectVerbuende(context, verbuende)) return false;
  return !partitioned || context.scopes.size === (verbuende[0].scopeId === undefined ? 0 : 1);
}

function validBackupStructure(value: unknown, format: WorkspaceBackup['format'] | WorkspaceVerbundBackup['format'], version: Exclude<StorageVersion, 1>): boolean {
  const partitioned = format === 'gspp-workspace-verbund';
  const required = ['format', 'storageSchemaVersion', 'verbuende', 'documents', 'drafts', 'bindings', 'reviewTrail', 'reviewBaseline'];
  if (version >= 13) required.push('methodikDecisions');
  if (!partitioned) required.push('workspaceMeta');
  if (!partitioned && version >= 4) required.push('methodikScopes');
  // Verbundbündel ab v4 ohne Zuordnung bleiben auch ohne das Feld gültig.
  const optional = partitioned && version >= 4 ? ['methodikScopes'] : [];
  if (!fields(value, required, optional) || value.format !== format || value.storageSchemaVersion !== version) return false;
  const backup = value as unknown as WorkspaceBackup;
  if (![backup.verbuende, backup.documents, backup.drafts, backup.bindings, backup.reviewTrail, backup.reviewBaseline].every(Array.isArray)) return false;
  if (!partitioned && (!Array.isArray(backup.workspaceMeta) || !validWorkspaceMeta(backup.workspaceMeta, version))) return false;
  if (partitioned && backup.verbuende.length !== 1) return false;
  const context = newContext(version);
  // Nur ein fehlendes optionales Feld gilt als leere Liste; ein vorhandener Wert muss ein Array sein.
  return collectBundleScopes(context, Object.hasOwn(value, 'methodikScopes') ? value.methodikScopes : [], backup.verbuende, partitioned)
    && (version < 13 || (Array.isArray(backup.methodikDecisions) && collectDecisions(context, backup.methodikDecisions)))
    && collectDocuments(context, backup.documents)
    && validDrafts(context, backup.drafts) && collectBindings(context, backup.bindings)
    && collectReviewTrail(context, backup.reviewTrail) && collectReviewBaseline(context, backup.reviewBaseline);
}

export function validWorkspaceBackupStructure(value: unknown): value is WorkspaceBackup {
  return validBackupStructure(value, 'gspp-workspace', STORAGE_SCHEMA_VERSION);
}
export function validVerbundBackupStructure(value: unknown): value is WorkspaceVerbundBackup {
  return validBackupStructure(value, 'gspp-workspace-verbund', STORAGE_SCHEMA_VERSION);
}

function backupVersion(version: unknown): version is Exclude<StorageVersion, 1> {
  return typeof version === 'number' && Number.isInteger(version) && version >= 2 && version <= STORAGE_SCHEMA_VERSION;
}

export function adoptWorkspaceBackup(value: unknown): WorkspaceBackupFile | null {
  const version = record(value) ? value.storageSchemaVersion : undefined;
  return backupVersion(version) && validBackupStructure(value, 'gspp-workspace', version)
    ? value as WorkspaceBackupFile : null;
}

export function adoptVerbundBackup(value: unknown): WorkspaceVerbundBackup | null {
  const version = record(value) ? value.storageSchemaVersion : undefined;
  return backupVersion(version) && version >= 3 && validBackupStructure(value, 'gspp-workspace-verbund', version)
    ? value as WorkspaceVerbundBackup : null;
}

/** Wählt den geschlossenen Validator nach `format`; jede andere Art ist keine wiederherstellbare Sicherung. */
export function adoptAnyBackup(value: unknown): WorkspaceBackupFile | WorkspaceVerbundBackup | null {
  const format = record(value) ? value.format : undefined;
  if (format === 'gspp-workspace') return adoptWorkspaceBackup(value);
  if (format === 'gspp-workspace-verbund') return adoptVerbundBackup(value);
  return null;
}
