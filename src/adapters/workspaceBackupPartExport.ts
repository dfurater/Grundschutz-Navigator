import type Dexie from 'dexie';
import type { Collection } from 'dexie';
import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_MAX_BYTES, WORKSPACE_BACKUP_MAX_PARTS } from '@/domain/class2ImportLimits.mjs';
import { enforceClass2ObjectGraphInvariants } from '@/domain/oscalObjectGraph';
import { serializeWorkspaceJson } from '@/domain/workspaceJson';
import { STORAGE_SCHEMA_VERSION, type VerbundId } from '@/domain/workspaceModel';
import { countRowNodes, createRowSequence, PART_FRAME_NODES, PART_STORES, type PartHeader, type PartKind, type PartStore } from '@/adapters/workspaceBackupParts';
import { backupVersion, exportedVerbund, exportVerbundBackupSnapshot, exportWorkspaceBackupSnapshot, frameNodes, restoredRowExport, scopeRows } from '@/adapters/workspaceBackupStorage';
import { reject } from '@/adapters/workspaceStorageFailure';

/** Umfang der Datei, die der nächste Export schreibt; Bytes einschließlich Rahmen und Zeilentrenner. */
export interface WorkspaceBackupSize {
  readonly parts: number;
  readonly bytes: number;
  readonly sourceNodes: number;
  readonly otherNodes: number;
}
/** `multipart` unterscheidet die `.jsonl`-Datei mit Teilen von der heutigen Einzeldatei. */
export interface WorkspaceBackupExport { readonly file: Blob; readonly multipart: boolean }

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).byteLength;
const emptyStores = (stores: readonly PartStore[]) => Object.fromEntries(stores.map(store => [store, []]));

/** Rahmengröße der Einzeldatei ohne Zeilen; Schlüsselreihenfolge und Inhalt der Arrays ändern sie nicht. */
function singleFrame(kind: PartKind) {
  const stores = kind === 'workspace' ? PART_STORES : PART_STORES.filter(store => store !== 'workspaceMeta');
  const format = kind === 'workspace' ? 'gspp-workspace' : 'gspp-workspace-verbund';
  return { bytes: byteLength(JSON.stringify({ format, storageSchemaVersion: STORAGE_SCHEMA_VERSION, ...emptyStores(stores) })), nodes: frameNodes(stores.length) };
}

/**
 * Verteilt Zeilen in Dateireihenfolge auf Teile und misst zugleich die Einzeldatei; deren Rahmen ist kleiner, sie kann
 * deshalb passen, wenn ein Teil es nicht tut. Ohne `retain` bleiben nur Zahlen.
 */
function createSplitter(kind: PartKind, retain: boolean) {
  const backupId = crypto.randomUUID();
  const header = (part: number, parts: number): PartHeader => ({ format: 'gspp-workspace-part', storageSchemaVersion: STORAGE_SCHEMA_VERSION, kind, backupId, part, parts });
  // Teilnummer und Teilanzahl sind einstellig: Der leere Rahmen ist in jedem Teil gleich groß.
  const emptyPart = { bytes: byteLength(JSON.stringify({ ...header(1, 1), ...emptyStores(PART_STORES) })), source: 0, other: PART_FRAME_NODES };
  const single = { ...singleFrame(kind), source: 0 };
  const closed = { parts: 0, bytes: 0, sourceNodes: 0, otherNodes: 0 };
  const bodies: Blob[] = [];
  let singleFits = true;
  let partsFit = true;
  let previous: PartStore | undefined;
  let current = emptyPart;
  let texts = new Map<PartStore, string[]>();
  /** Store der letzten Zeile im offenen Teil; `undefined`, solange er leer ist. */
  let open: PartStore | undefined;

  function close(): void {
    closed.parts++;
    // Zwischen zwei Teilen steht genau ein Zeilenumbruch.
    closed.bytes += current.bytes + (closed.parts > 1 ? 1 : 0);
    closed.sourceNodes += current.source;
    closed.otherNodes += current.other;
    if (retain) bodies.push(new Blob([...PART_STORES.map(store => `,"${store}":[${(texts.get(store) ?? []).join(',')}]`), '}']));
    texts = new Map();
    current = emptyPart;
    open = undefined;
  }

  function addToPart(store: PartStore, text: string, row: typeof current): void {
    const grown = () => ({ bytes: current.bytes + row.bytes + (open === store ? 1 : 0), source: current.source + row.source, other: current.other + row.other });
    const fits = (size: typeof current) => size.bytes <= WORKSPACE_BACKUP_MAX_BYTES
      && size.source <= CLASS_2_IMPORT_LIMITS.maxNodes && size.other <= CLASS_2_IMPORT_LIMITS.maxNodes;
    if (open !== undefined && !fits(grown())) close();
    current = grown();
    open = store;
    partsFit = closed.parts < WORKSPACE_BACKUP_MAX_PARTS && fits(current);
    if (!retain || !partsFit) return;
    const list = texts.get(store);
    if (list) list.push(text); else texts.set(store, [text]);
  }

  return {
    /** `false`, sobald weder die Einzeldatei noch die Teile den Bestand aufnehmen. */
    add(store: PartStore, row: unknown): boolean {
      const { maxNodes } = CLASS_2_IMPORT_LIMITS;
      const nodes = countRowNodes(store, row);
      // Eine Zeile über einer Knotengrenze passt in keine der beiden Formen und wird nicht mehr serialisiert.
      if (nodes.source > maxNodes || nodes.other > maxNodes) return false;
      const text = serializeWorkspaceJson(row);
      const bytes = byteLength(text);
      single.nodes += nodes.source + nodes.other;
      single.source += nodes.source;
      single.bytes += bytes + (previous === store ? 1 : 0);
      previous = store;
      singleFits &&= single.nodes <= maxNodes && single.bytes <= WORKSPACE_BACKUP_MAX_BYTES;
      if (partsFit) addToPart(store, text, { bytes, ...nodes });
      return singleFits || partsFit;
    },
    finish(): { size: WorkspaceBackupSize; file?: Blob } {
      if (singleFits) return { size: { parts: 1, bytes: single.bytes, sourceNodes: single.source, otherNodes: single.nodes - single.source } };
      close();
      const lines = bodies.flatMap((body, index) => [(index ? '\n' : '') + JSON.stringify(header(index + 1, bodies.length)).slice(0, -1), body]);
      return { size: closed, file: new Blob(lines) };
    },
  };
}

/** Besucht den Bestand in Dateireihenfolge, bis `stopped` gilt; der Aufrufer hält die Lesetransaktion über alle Stores. */
async function visitRows(db: Dexie, verbundId: VerbundId | undefined, visit: (store: PartStore, row: unknown) => void, stopped: () => boolean): Promise<void> {
  // Erst nach dem Ende des Cursors ablehnen, sonst verdrängt ein nativer Abbruch die Diagnose.
  const read = (store: PartStore, rows: Collection<unknown>) => rows.until(stopped).each(row => visit(store, restoredRowExport(row)));
  if (verbundId === undefined) {
    for (const store of PART_STORES) await read(store, db.table(store).toCollection());
    return;
  }
  const { verbund, storageSchemaVersion } = await exportedVerbund(db, verbundId);
  // Der Teilkopf nennt die aktuelle Version.
  if (storageSchemaVersion !== STORAGE_SCHEMA_VERSION) reject('WORKSPACE_SCHEMA_INVALID');
  if (verbund.scopeId !== undefined) {
    const { scopes, decisions } = scopeRows(db, verbund.scopeId);
    await read('methodikScopes', scopes);
    await read('methodikDecisions', decisions);
  }
  visit('verbuende', verbund);
  const ids = new Set(await db.table<unknown, string>('documents').where('verbundId').equals(verbundId).primaryKeys());
  await read('documents', db.table('documents').where('verbundId').equals(verbundId));
  await read('drafts', db.table('drafts').where('localId').anyOf([...ids]));
  if (ids.size > 0) await read('bindings', db.table('bindings').filter(row => ids.has(row.fromLocalId)));
  await read('reviewTrail', db.table('reviewTrail').where('localId').anyOf([...ids]));
  await read('reviewBaseline', db.table('reviewBaseline').where('localId').anyOf([...ids]));
}

async function splitBackup(db: Dexie, verbundId: VerbundId | undefined, retain: boolean) {
  const kind = verbundId === undefined ? 'workspace' : 'verbund';
  const splitter = createSplitter(kind, retain);
  // Ein geschriebener Teil muss dieselbe Prüfung bestehen wie beim Einlesen; das Messen prüft nur Größen.
  const sequence = retain ? createRowSequence(kind, STORAGE_SCHEMA_VERSION) : undefined;
  const state: { rejected?: string } = {};
  await visitRows(db, verbundId, (store, row) => {
    if (state.rejected) return;
    if (!splitter.add(store, row)) state.rejected = 'WORKSPACE_BACKUP_LIMIT_EXCEEDED';
    else if (sequence && (store === 'documents' || store === 'drafts') && enforceClass2ObjectGraphInvariants((row as { source: unknown }).source)) state.rejected = 'WORKSPACE_BACKUP_LIMIT_EXCEEDED';
    else if (sequence && !sequence.accept(store, row)) state.rejected = 'WORKSPACE_BACKUP_INVALID';
  }, () => state.rejected !== undefined);
  if (state.rejected) reject(state.rejected);
  if (sequence && !sequence.complete()) reject('WORKSPACE_BACKUP_INVALID');
  return splitter.finish();
}

const singleFile = (text: string): WorkspaceBackupExport => ({ file: new Blob([text]), multipart: false });

/** Gesamtsicherung als heutige Einzeldatei oder, über deren Grenzen, in Teilen. Der Aufrufer hält die Lesetransaktion. */
export async function exportWorkspaceBackupFile(db: Dexie): Promise<WorkspaceBackupExport> {
  // Ein unbekannter Bestand bleibt eine Datei ohne Größengrenze, auch ohne bekannten Store `workspaceMeta`.
  if (db.verno > STORAGE_SCHEMA_VERSION || await backupVersion(db) !== STORAGE_SCHEMA_VERSION) return singleFile(await exportWorkspaceBackupSnapshot(db));
  const { file } = await splitBackup(db, undefined, true);
  return file ? { file, multipart: true } : singleFile(await exportWorkspaceBackupSnapshot(db));
}

/** Verbundsicherung nach derselben Formatwahl. */
export async function exportVerbundBackupFile(db: Dexie, verbundId: VerbundId): Promise<WorkspaceBackupExport> {
  const { file } = await splitBackup(db, verbundId, true);
  return file ? { file, multipart: true } : singleFile(await exportVerbundBackupSnapshot(db, verbundId));
}

/** Umfang des nächsten Exports, ohne Zeilen zu behalten; über den Grenzen `WORKSPACE_BACKUP_LIMIT_EXCEEDED`. Der Aufrufer hält die Lesetransaktion mit einer `async`-Funktion. */
export async function measureWorkspaceBackup(db: Dexie): Promise<WorkspaceBackupSize> {
  if (await backupVersion(db) !== STORAGE_SCHEMA_VERSION) reject('WORKSPACE_SCHEMA_INVALID');
  return (await splitBackup(db, undefined, false)).size;
}
export async function measureVerbundBackup(db: Dexie, verbundId: VerbundId): Promise<WorkspaceBackupSize> {
  return (await splitBackup(db, verbundId, false)).size;
}
