import { serializeWorkspaceJson } from '@/domain/workspaceJson';
import { processClass2OscalBytes } from '@/domain/oscalClass2Import';
import { parseWorkspaceBackupInput } from '@/domain/oscalImportProcessing';
import { enforceWorkspaceBackupGraphInvariants } from '@/domain/oscalObjectGraph';
import { bindsEnvelopeSource, withinSourceLimits } from '@/adapters/workspaceDraftSource';
import { adoptAnyBackup, adoptWorkspaceBackup, adoptVerbundBackup, record } from '@/adapters/workspaceBackupStructure';
import { rejectWorkspaceBackup } from '@/adapters/workspaceBackupContract';
import { documentSnapshot, sameStand } from '@/domain/reviewTrail';
import { adoptPart, createPartSequence, withinPartNodeLimits, PART_PREFIX, type WorkspaceBackupPart } from '@/adapters/workspaceBackupParts';
import type { OscalRootKey } from '@/domain/oscalVersionMatrix';
import { STORAGE_SCHEMA_VERSION, type WorkspaceBackupFile, type WorkspaceVerbundBackup, type WorkspaceResult } from '@/domain/workspaceModel';

/** Zeilen mit OSCAL-Quelle eines Bündels oder eines Teils nach bestandener Strukturprüfung. */
type SourceRows = Pick<WorkspaceBackupFile, 'documents' | 'drafts' | 'reviewBaseline'>;

/** Die Vergleichsbasis muss den Stand aus ihrer eigenen Quelle belegen; sonst wäre der nächste Diff falsch. */
async function verifyBaselines(rows: SourceRows['reviewBaseline'], rootTypeOf: (localId: string) => OscalRootKey | undefined): Promise<'ok' | 'invalid' | 'failed'> {
  for (const row of rows) {
    const rootType = rootTypeOf(row.localId);
    if (!rootType) return 'invalid';
    let snapshot;
    try { snapshot = await documentSnapshot(row.source, rootType); }
    catch { return 'failed'; }
    if (!snapshot || !sameStand(row.stand, snapshot)) return 'invalid';
  }
  return 'ok';
}

/** Entwürfe binden nur Root und Version; jedes andere Dokument durchläuft die Klasse-2-Kette des Import-Workers. */
async function documentsAdmissible(documents: SourceRows['documents']): Promise<boolean> {
  for (const envelope of documents) {
    if (envelope.documentState === 'draft') {
      if (!bindsEnvelopeSource(envelope.source, envelope.rootType, envelope.oscalVersion)) return false;
      continue;
    }
    const imported = await processClass2OscalBytes(new TextEncoder().encode(serializeWorkspaceJson(envelope.source)), { trustClass: 'class-2-local-user' });
    if (!imported.ok || imported.document.rootType !== envelope.rootType || imported.document.oscalVersion !== envelope.oscalVersion) return false;
  }
  return true;
}

/** Prüft jede Quelle für sich; der Wurzeltyp einer Vergleichsbasis kommt aus dem Prüfzustand. */
async function rejectedSource(rows: SourceRows, rootTypeOf: (localId: string) => OscalRootKey | undefined): Promise<WorkspaceResult<never> | null> {
  if (!rows.drafts.every(draft => withinSourceLimits(draft.source))) return rejectWorkspaceBackup('WORKSPACE_BACKUP_RESOURCE_REJECTED');
  if (!await documentsAdmissible(rows.documents)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_DOCUMENT_REJECTED');
  const baseline = await verifyBaselines(rows.reviewBaseline, rootTypeOf);
  if (baseline === 'invalid') return rejectWorkspaceBackup();
  return baseline === 'failed' ? rejectWorkspaceBackup('WORKSPACE_BACKUP_WORKER_FAILURE') : null;
}

function newerVersion(value: unknown): boolean {
  return record(value) && Number.isInteger(value.storageSchemaVersion) && (value.storageSchemaVersion as number) > STORAGE_SCHEMA_VERSION;
}

/**
 * Closed restore format. Runs inside the backup module worker; every persisted document source outside state draft
 * traverses the class-2 chain of the import worker in this worker, so compiled schema cells serve all documents of one
 * bundle. A draft document keeps only the source limits and its root binding.
 */
async function processBackupBytes<T extends WorkspaceBackupFile | WorkspaceVerbundBackup>(bytes: Uint8Array, adopt: (value: unknown) => T | null, reportNewer = false): Promise<WorkspaceResult<T>> {
  try {
    const parsed = parseWorkspaceBackupInput(bytes);
    if (!parsed.ok) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED');
    if (enforceWorkspaceBackupGraphInvariants(parsed.source)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_RESOURCE_REJECTED');
    serializeWorkspaceJson(parsed.source);
    const backup = adopt(parsed.source);
    if (!backup) return rejectWorkspaceBackup(reportNewer && newerVersion(parsed.source) ? 'WORKSPACE_BACKUP_VERSION_NEWER' : undefined);
    const rootTypes = new Map(backup.documents.map(row => [row.localId as string, row.rootType]));
    return await rejectedSource(backup, localId => rootTypes.get(localId)) ?? { ok: true, value: backup };
  } catch { return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED'); }
}

export function processWorkspaceBackupBytes(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceBackupFile>> {
  return processBackupBytes(bytes, adoptWorkspaceBackup);
}
export function processVerbundBackupBytes(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceVerbundBackup>> {
  return processBackupBytes(bytes, adoptVerbundBackup);
}
/** Die Art kommt aus `format` des begrenzt geparsten Objekts; danach prüft der geschlossene Validator dieser Art. */
export function processAnyBackupBytes(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  return processBackupBytes(bytes, adoptAnyBackup);
}
/** Einzeldatei auf dem Weg von `previewRestoreFile`; nur dort hat eine neuere Speicherversion einen eigenen Code. */
export function processFileBackupBytes(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  return processBackupBytes(bytes, adoptAnyBackup, true);
}

/** Endet die Zeile innerhalb einer Zeichenkette oder eines offenen Objekts? Alle Steuerzeichen von JSON sind ASCII. */
function endsInsideValue(bytes: Uint8Array): boolean {
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index];
    if (quoted) {
      if (byte === 0x5c) index++;
      else if (byte === 0x22) quoted = false;
    } else if (byte === 0x22) quoted = true;
    else if (byte === 0x7b || byte === 0x5b) depth++;
    else if (byte === 0x7d || byte === 0x5d) depth--;
  }
  return quoted || depth > 0;
}

/** Abgeschnittene letzte Zeile: leer, obwohl noch Teile fehlen, oder mitten in einem Wert beendet. */
function isTruncated(bytes: Uint8Array, open: boolean): boolean {
  return bytes.length === 0 ? open : endsInsideValue(bytes);
}

function hasPartPrefix(bytes: Uint8Array): boolean {
  return new TextDecoder().decode(bytes.subarray(0, PART_PREFIX.length)) === PART_PREFIX && bytes.at(-1) === 0x7d && !bytes.includes(0x0d);
}

/** Prüft die Zeilen einer mehrteiligen Sicherung nacheinander gegen einen gemeinsamen Zustand; `last` ist die letzte Zeile der Datei. */
export function createPartsProcessor() {
  const sequence = createPartSequence();
  return async (bytes: Uint8Array, last: boolean): Promise<WorkspaceResult<WorkspaceBackupPart>> => {
    try {
      if (last && isTruncated(bytes, sequence.open)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INCOMPLETE');
      if (!hasPartPrefix(bytes)) return rejectWorkspaceBackup();
      const parsed = parseWorkspaceBackupInput(bytes);
      if (!parsed.ok) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED');
      if (newerVersion(parsed.source)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_VERSION_NEWER');
      const part = adoptPart(parsed.source);
      if (!part) return rejectWorkspaceBackup();
      if (!withinPartNodeLimits(part)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_RESOURCE_REJECTED');
      serializeWorkspaceJson(part);
      if (!sequence.accept(part)) return rejectWorkspaceBackup();
      const rejected = await rejectedSource(part as unknown as SourceRows, sequence.rootTypeOf);
      if (rejected) return rejected;
      if (last && sequence.open) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INCOMPLETE');
      // Genau mit dem angekündigten letzten Teil endet auch die Datei, und erst dann ist der Bestand vollständig.
      if (last ? !sequence.complete() : !sequence.open) return rejectWorkspaceBackup();
      return { ok: true, value: part };
    } catch { return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED'); }
  };
}
