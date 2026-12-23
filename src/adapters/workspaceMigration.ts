import { STORAGE_SCHEMA_VERSION } from '@/domain/workspaceModel';
import Dexie, { type Transaction } from 'dexie';
import { createWorkspaceStructureValidator } from '@/adapters/workspaceBackupStructure';
import { bindsEnvelopeSource, withinSourceLimits } from '@/adapters/workspaceDraftSource';

function invalid(): never { throw new Error('WORKSPACE_MIGRATION_INVALID'); }

function visitRows(transaction: Transaction, store: string, visit: (cursor: IDBCursorWithValue) => IDBRequest | void): Promise<void> {
  return new Dexie.Promise<void>((resolve, reject) => {
    const fail = (event?: Event) => {
      // Let the rejected upgrade promise abort with the redacted diagnostic.
      event?.preventDefault();
      event?.stopPropagation();
      reject(new Error('WORKSPACE_MIGRATION_INVALID'));
    };
    const request = transaction.idbtrans.objectStore(store).openCursor();
    request.onerror = fail;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      const advance = () => {
        try { cursor.continue(); } catch { fail(); }
      };
      try {
        const update = visit(cursor);
        // Read the next source only after the current write has completed.
        if (update) { update.onerror = fail; update.onsuccess = advance; }
        else advance();
      } catch { fail(); }
    };
  });
}

/** Each declared step validates its input inside the shared versionchange transaction. */
export async function migrateWorkspaceStorage(transaction: Transaction, fromVersion: number, toVersion: number): Promise<void> {
  try {
    if (!Number.isInteger(fromVersion) || fromVersion < 1 || toVersion > STORAGE_SCHEMA_VERSION
      || toVersion !== fromVersion + 1 || transaction.idbtrans.mode !== 'versionchange') invalid();
    const stores = ['verbuende', 'documents', 'drafts', 'bindings', 'workspaceMeta', 'reviewTrail', 'reviewBaseline'];
    if (toVersion >= 4) stores.push('methodikScopes');
    if (toVersion >= 13) stores.push('methodikDecisions');
    // The native list reflects intermediate steps. At the final step Dexie's list also detects planned removals.
    const names = toVersion === transaction.db.verno ? transaction.storeNames : transaction.idbtrans.objectStoreNames;
    const present = Array.from(names).filter(name => name !== '$meta');
    if (present.length !== stores.length || stores.some(name => !present.includes(name))) invalid();
    if (toVersion === 13) await visitRows(transaction, 'methodikDecisions', invalid);
    const validate = createWorkspaceStructureValidator(fromVersion as Parameters<typeof createWorkspaceStructureValidator>[0]);
    // v4 legt den Store leer an; ab v4 werden vorhandene Scopezeilen vor den Verbünden geprüft.
    if (toVersion >= 4) await visitRows(transaction, 'methodikScopes', cursor => { if (toVersion === 4 || !validate.methodikScopes(cursor.value)) invalid(); });
    await visitRows(transaction, 'verbuende', cursor => { if (!validate.verbuende(cursor.value)) invalid(); });
    await visitRows(transaction, 'documents', cursor => {
      const row = cursor.value;
      if (!validate.documents(row) || !bindsEnvelopeSource(row.source, row.rootType, row.oscalVersion)) invalid();
    });
    await visitRows(transaction, 'drafts', cursor => {
      const row = cursor.value;
      if (!validate.drafts(row) || !withinSourceLimits(row.source)) invalid();
    });
    await visitRows(transaction, 'bindings', cursor => { if (!validate.bindings(cursor.value)) invalid(); });
    await visitRows(transaction, 'workspaceMeta', cursor => { if (!validate.workspaceMeta(cursor.value)) invalid(); });
    if (!validate.hasWorkspaceMeta) invalid();
    await visitRows(transaction, 'reviewTrail', cursor => { if (!validate.reviewTrail(cursor.value)) invalid(); });
    await visitRows(transaction, 'reviewBaseline', cursor => { if (!validate.reviewBaseline(cursor.value)) invalid(); });
    // Validate every row before the first write. A later write failure still aborts the upgrade.
    for (const store of ['documents', 'workspaceMeta']) {
      await visitRows(transaction, store, cursor => cursor.update({ ...cursor.value, storageSchemaVersion: toVersion, ...(store === 'workspaceMeta' && toVersion === 3 ? { databaseId: crypto.randomUUID() } : {}) }));
    }
  } catch {
    invalid();
  }
}
