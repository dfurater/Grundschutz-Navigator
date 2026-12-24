import type { OscalRootKey } from '@/domain/oscalVersionMatrix';
import type { OscalDiagnostic } from '@/domain/oscalDiagnostics';
import type { DocumentDiff } from '@/domain/documentDiff';
import type { MethodikDecision } from '@/domain/methodikDecision';
import type { ScopeEvidence } from '@/domain/scopeEvidence';
import type { RiskChange, RiskReview } from '@/domain/riskReviews';
import type { ScopeItem } from '@/domain/scopeItems';

declare const localIdBrand: unique symbol;
declare const verbundIdBrand: unique symbol;
declare const scopeIdBrand: unique symbol;
export type LocalId = string & { readonly [localIdBrand]: 'LocalId' };
export type VerbundId = string & { readonly [verbundIdBrand]: 'VerbundId' };
export type ScopeId = string & { readonly [scopeIdBrand]: 'ScopeId' };
export const STORAGE_SCHEMA_VERSION = 13;
export type DocumentState = 'imported' | 'draft' | 'export-ready';

/** A verbund name carries at least one non-whitespace character. */
export function isVerbundName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export interface WorkspaceVerbund {
  readonly backupSavedAt?: string;
  readonly verbundId: VerbundId;
  readonly scopeId?: ScopeId;
  readonly name: string;
  readonly createdAt: string;
  readonly savedAt: string;
  /** Aktives Anforderungspaket; fehlt, solange keines festgelegt ist. */
  readonly requirementPackage?: RequirementPackage;
}

/** Quellenstand eines Pakets: immer die lokale Baseline, `class-1` nur aus vollständigem `derivedFrom`. */
export type RequirementPackagePin =
  | { readonly kind: 'local'; readonly localId: LocalId; readonly stand: DocumentSnapshot }
  | { readonly kind: 'class-1'; readonly artifactKey: string; readonly snapshotCommit: string; readonly contentSha256: string };

export interface RequirementPackage {
  /** Zufällige UUID, workspaceweit eindeutig und über Neufestlegungen stabil. */
  readonly packageId: string;
  /** Gespeichertes `profile` oder `catalog` desselben Verbunds mit dem festgelegten Stand. */
  readonly baseline: { readonly localId: LocalId; readonly stand: DocumentSnapshot };
  readonly sourcePins: readonly RequirementPackagePin[];
}

/** Root-Typen, die als Baseline eines Anforderungspakets zulässig sind. */
export const REQUIREMENT_PACKAGE_ROOTS: readonly OscalRootKey[] = ['profile', 'catalog'];

/** Vergleichswerte einer Festlegung: `savedAt` des Verbunds und der gewählten Baseline. */
export interface RequirementPackageExpectation {
  readonly savedAt: string;
  readonly baselineSavedAt: string;
}

export interface WorkspaceScope {
  readonly scopeId: ScopeId;
  readonly name: string;
  readonly createdAt: string;
  readonly savedAt: string;
  readonly backupSavedAt?: string;
  /** Schemaversion 6 trägt höchstens die Abgrenzung (`category: 'scope'`), ab 7 zusätzlich die Kontexteinträge (`scopeItems.ts`). */
  readonly items: readonly ScopeItem[];
  /** Belegindex (`scopeEvidence.ts`); bis Schemaversion 8 leer, ebenso die `evidenceIds` der Einträge. */
  readonly evidence: readonly ScopeEvidence[];
  /** Gesamtprüfungen der Risikobetrachtung (`riskReviews.ts`), ab Schemaversion 12; eine fehlende Liste ist leer. */
  readonly riskReviews?: readonly RiskReview[];
  /** Wesentliche Änderungsanlässe (`riskReviews.ts`), ab Schemaversion 12; eine fehlende Liste ist leer. */
  readonly riskChanges?: readonly RiskChange[];
}

export type ScopeSnapshot = Pick<WorkspaceScope, 'scopeId' | 'savedAt'>;

export interface VerbundWriteExpectation {
  readonly savedAt: string;
  readonly scope: ScopeSnapshot | null;
}

export interface ScopeMembershipExpectation {
  readonly scopeSavedAt: string;
  readonly verbuende: readonly Pick<WorkspaceVerbund, 'verbundId' | 'savedAt'>[];
}

export interface WorkspaceEnvelope {
  readonly localId: LocalId;
  readonly verbundId: VerbundId;
  readonly storageSchemaVersion: number;
  readonly rootType: OscalRootKey;
  readonly oscalVersion: string;
  readonly trustClass: 'class-2-local-user';
  readonly documentState: DocumentState;
  readonly derivedFrom?: { readonly artifactKey: string; readonly contentSha256: string; readonly snapshotCommit: string };
  readonly createdAt: string;
  readonly savedAt: string;
  /** Der `savedAt`-Wert aus einem wiederhergestellten Bündel; beide Bündel-Exporte geben ihn wieder als `savedAt` aus, ein echter Schreibvorgang führt ihn nicht mit. */
  readonly backupSavedAt?: string;
  readonly source: unknown;
}

export type WorkspaceDocumentSummary = Omit<WorkspaceEnvelope, 'source' | 'backupSavedAt'>;

export type BindingTarget =
  | { readonly kind: 'local'; readonly localId: LocalId }
  | { readonly kind: 'class-1'; readonly artifactKey: string };

export interface WorkspaceBinding {
  readonly fromLocalId: LocalId;
  readonly pointer: string;
  readonly href: string;
  readonly target: BindingTarget;
}

/** Der versionierte Content-Hash-Vertrag; `version` 1 heißt SHA-256 über `sorted-json/1`. */
export interface ContentHash {
  readonly version: number;
  readonly algorithm: string;
  readonly value: string;
}

/** Der Dokumentstempel ohne Inhalt: was ein Schreibvorgang verändert. */
export interface DocumentStamp {
  readonly rootType: OscalRootKey;
  readonly uuid: string;
  /** ISO 8601 mit Zeitzone, aus `metadata.last-modified`. */
  readonly lastModified: string;
  readonly version: string;
  readonly oscalVersion: string;
}

/** Der vollständige gebundene Stand eines Checkpoints oder einer Entscheidung. */
export interface DocumentSnapshot extends DocumentStamp {
  readonly contentHash: ContentHash;
}

export interface ReviewCheckpoint {
  readonly localId: LocalId;
  readonly sequence: number;
  readonly kind: 'checkpoint';
  readonly createdAt: string;
  readonly documentState: DocumentState;
  readonly stand: DocumentSnapshot;
  readonly diff: DocumentDiff;
}

/** Vergleichskopie des zuletzt geprüften Stands; höchstens eine je Dokument. */
export interface ReviewBaseline {
  readonly localId: LocalId;
  /** Checkpoint, zu dem die Vergleichskopie gehört. */
  readonly sequence: number;
  readonly stand: DocumentSnapshot;
  readonly source: unknown;
}

export interface ReviewDecision {
  readonly localId: LocalId;
  readonly sequence: number;
  readonly kind: 'decision';
  readonly createdAt: string;
  readonly decision: ReviewDecisionKind;
  readonly stand: DocumentSnapshot;
  /** Nur bei `approved`: die native Aktions-UUID. */
  readonly actionUuid?: string;
  /** Nur bei `withdrawn`: Zielaktion und deren Trail-Sequenz. */
  readonly withdraws?: { readonly sequence: number; readonly actionUuid: string };
  readonly roleId?: string;
  readonly partyUuids?: readonly string[];
  readonly reason?: string;
}

export type ReviewDecisionKind = 'reviewed' | 'changes-requested' | 'approved' | 'withdrawn';

export type ReviewTrailRow = ReviewCheckpoint | ReviewDecision;

/** Trail plus gespeicherter Dokumentstand; der Entwurf bleibt ein eigener CAS-Wert. */
export interface ReviewTrailView {
  readonly trail: readonly ReviewTrailRow[];
  readonly stand: DocumentSnapshot;
  readonly document: WorkspaceEnvelope;
  readonly draftSavedAt: string | null;
}

/** Herkunft neuer Geschäftsprozesse eines Entwurfs je kleingeschriebener Prozess-UUID: Quellverbund einer Übernahme oder `null` für eine eigene Neuanlage. */
export type AdoptionOrigins = Readonly<Record<string, VerbundId | null>>;

export interface WorkspaceDraft {
  readonly localId: LocalId;
  readonly savedAt: string;
  /** Der `savedAt`-Wert aus einem wiederhergestellten Bündel; beide Bündel-Exporte geben ihn wieder als `savedAt` aus, ein echter Schreibvorgang führt ihn nicht mit. */
  readonly backupSavedAt?: string;
  readonly source: unknown;
  /** Herkunftsvermerke, die der Autosave zusammen mit `source` schreibt; fehlt ohne Vermerk. */
  readonly adoptionOrigins?: AdoptionOrigins;
}

export interface WorkspaceMeta {
  readonly databaseId: string;
  readonly id: 'workspace';
  readonly storageSchemaVersion: number;
  readonly createdAt: string;
  readonly savedAt: string;
}

export interface WorkspaceBackup {
  readonly format: 'gspp-workspace';
  readonly storageSchemaVersion: number;
  readonly verbuende: WorkspaceVerbund[];
  readonly methodikScopes: WorkspaceScope[];
  readonly methodikDecisions: MethodikDecision[];
  readonly documents: WorkspaceEnvelope[];
  readonly drafts: WorkspaceDraft[];
  readonly bindings: WorkspaceBinding[];
  readonly workspaceMeta: WorkspaceMeta[];
  readonly reviewTrail: ReviewTrailRow[];
  readonly reviewBaseline: ReviewBaseline[];
}

export type WorkspaceBackupFile = Omit<WorkspaceBackup, 'methodikDecisions' | 'methodikScopes' | 'workspaceMeta'> & {
  readonly methodikDecisions?: MethodikDecision[];
  readonly methodikScopes?: WorkspaceScope[];
  readonly workspaceMeta: (Omit<WorkspaceMeta, 'databaseId'> & { readonly databaseId?: string })[];
};

export type WorkspaceVerbundBackup = Omit<WorkspaceBackup, 'format' | 'workspaceMeta' | 'verbuende' | 'methodikDecisions' | 'methodikScopes'> & {
  readonly format: 'gspp-workspace-verbund';
  readonly verbuende: [WorkspaceVerbund];
  readonly methodikDecisions?: MethodikDecision[];
  /** Die Scopezeile eines zugeordneten Verbunds, sonst leer; v3-Bündel tragen das Feld nicht. */
  readonly methodikScopes?: [] | [WorkspaceScope];
};

export type WorkspaceRestoreTarget = Pick<WorkspaceMeta, 'databaseId' | 'storageSchemaVersion' | 'savedAt'>;

export interface WorkspaceRestorePreview {
  readonly kind: 'workspace';
  readonly backup: WorkspaceBackup;
  readonly target: WorkspaceRestoreTarget;
  readonly counts: Readonly<Record<Exclude<keyof WorkspaceBackup, 'format' | 'storageSchemaVersion'>, { readonly file: number; readonly target: number }>>;
}

export interface WorkspaceVerbundRestoreTarget {
  readonly databaseId: string;
  readonly storageSchemaVersion: number;
  readonly nativeDatabaseVersion: number;
  readonly verbundSavedAt: string | null;
  readonly documents: readonly {
    readonly localId: LocalId;
    readonly savedAt: string;
    readonly draftSavedAt: string | null;
    readonly trailSequence: number | null;
    readonly baselineSequence: number | null;
  }[];
  /** Zielzeile des Anwendungsbereichs aus der Datei oder `null`; ihr `savedAt` bindet auch die Mitgliedschaft. */
  readonly scope: WorkspaceScope | null;
}

/**
 * Restoreregel R2 für den Anwendungsbereich: `kept` behält die Zielzeile und ordnet bei `assigns` den
 * fehlenden Verbund zu, `created` übernimmt die Dateizeile, `conflict` sperrt den Restore.
 */
export type VerbundRestoreScope =
  | { readonly kind: 'none' }
  | { readonly kind: 'kept'; readonly current: WorkspaceScope; readonly file: WorkspaceScope; readonly assigns: boolean }
  | { readonly kind: 'created'; readonly file: WorkspaceScope }
  | { readonly kind: 'conflict'; readonly current: WorkspaceScope | null; readonly file: WorkspaceScope | null };

export interface WorkspaceVerbundRestorePreview {
  readonly kind: 'verbund';
  readonly backup: WorkspaceVerbundBackup;
  readonly target: WorkspaceVerbundRestoreTarget;
  readonly verbundId: VerbundId;
  readonly name: string;
  readonly existingVerbund: WorkspaceVerbund | null;
  readonly scope: VerbundRestoreScope;
  readonly counts: Readonly<Record<Exclude<keyof WorkspaceVerbundBackup, 'format' | 'storageSchemaVersion' | 'methodikScopes' | 'methodikDecisions'>, { readonly file: number; readonly target: number }>>;
}

export type WorkspaceResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly diagnostic: OscalDiagnostic };
