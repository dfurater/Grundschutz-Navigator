import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_MAX_PARTS } from '@/domain/class2ImportLimits.mjs';
import { countObjectGraphNodesCapped } from '@/domain/oscalObjectGraph';
import { STORAGE_SCHEMA_VERSION, type WorkspaceBackupFile, type WorkspaceVerbundBackup } from '@/domain/workspaceModel';
import { createWorkspaceStructureValidator, fields, uuid } from '@/adapters/workspaceBackupStructure';

/** Stores in Abhängigkeitsreihenfolge mit ihrem Primärschlüssel; jeder Teil trägt alle Arrays in dieser Folge. */
const PRIMARY_KEYS = {
  methodikScopes: ['scopeId'],
  methodikDecisions: ['decisionId'],
  verbuende: ['verbundId'],
  documents: ['localId'],
  drafts: ['localId'],
  bindings: ['fromLocalId', 'pointer'],
  reviewTrail: ['localId', 'sequence'],
  reviewBaseline: ['localId'],
  workspaceMeta: ['id'],
} as const;
export type PartStore = keyof typeof PRIMARY_KEYS;
export const PART_STORES = Object.keys(PRIMARY_KEYS) as readonly PartStore[];

export type PartKind = 'workspace' | 'verbund';
export interface PartHeader {
  readonly format: 'gspp-workspace-part';
  readonly storageSchemaVersion: number;
  readonly kind: PartKind;
  readonly backupId: string;
  readonly part: number;
  readonly parts: number;
}
export type WorkspaceBackupPart = PartHeader & Readonly<Record<PartStore, readonly unknown[]>>;

const HEADER_FIELDS = ['format', 'storageSchemaVersion', 'kind', 'backupId', 'part', 'parts'];
/** Beginn jeder Zeile einer mehrteiligen Sicherung; daran erkennt der Leser das Format. */
export const PART_PREFIX = '{"format":"gspp-workspace-part"';
/** So beginnt auch die Einzeldatei eines Verbunds; bis hierhin bleibt das Format eines abgeschnittenen Texts offen. */
const SHARED_PREFIX = '{"format":"gspp-workspace-';
/** Endet eine ganze Datei innerhalb des Präfixes, aber hinter dem mit Einzeldateien gemeinsamen Anfang? */
export const isCutOffPartPrefix = (text: string) => text.length > SHARED_PREFIX.length && text.length < PART_PREFIX.length && PART_PREFIX.startsWith(text);
/** Erste Speicherversion, die Teile schreibt. */
const FIRST_PART_VERSION = 13;
/** Rahmenknoten eines Teils: Wurzel, Kopffelder und ein Array je Store. */
export const PART_FRAME_NODES = 1 + HEADER_FIELDS.length + PART_STORES.length;

/** Knoten einer Zeile, getrennt nach OSCAL-Quelle und Hülle; jede Zahl endet bei der Knotengrenze plus eins. */
export function countRowNodes(store: PartStore, row: unknown): { source: number; other: number } {
  const { maxNodes } = CLASS_2_IMPORT_LIMITS;
  if ((store !== 'documents' && store !== 'drafts' && store !== 'reviewBaseline') || row === null || typeof row !== 'object' || !Object.hasOwn(row, 'source')) {
    return { source: 0, other: countObjectGraphNodesCapped(row, maxNodes) };
  }
  const { source, ...hull } = row as { source: unknown };
  return { source: countObjectGraphNodesCapped(source, maxNodes), other: countObjectGraphNodesCapped(hull, maxNodes) };
}

export function withinPartNodeLimits(part: WorkspaceBackupPart): boolean {
  let source = 0;
  let other = PART_FRAME_NODES;
  for (const store of PART_STORES) {
    for (const row of part[store]) {
      const nodes = countRowNodes(store, row);
      source += nodes.source;
      other += nodes.other;
      if (source > CLASS_2_IMPORT_LIMITS.maxNodes || other > CLASS_2_IMPORT_LIMITS.maxNodes) return false;
    }
  }
  return true;
}

/** Stehen die Store-Arrays auch im gelesenen Objekt in Dateireihenfolge? */
function storesInOrder(value: object): boolean {
  return Object.keys(value).filter(key => Object.hasOwn(PRIMARY_KEYS, key)).every((key, index) => key === PART_STORES[index]);
}

/** Geschlossener Rahmen eines Teils, ohne Blick in die Zeilen. */
export function adoptPart(value: unknown): WorkspaceBackupPart | null {
  if (!fields(value, [...HEADER_FIELDS, ...PART_STORES]) || !storesInOrder(value)) return null;
  const { storageSchemaVersion: version, part, parts } = value;
  const integer = (entry: unknown, max: number): entry is number => Number.isInteger(entry) && (entry as number) >= 1 && (entry as number) <= max;
  return value.format === 'gspp-workspace-part' && (value.kind === 'workspace' || value.kind === 'verbund') && uuid(value.backupId)
    && integer(version, STORAGE_SCHEMA_VERSION) && version >= FIRST_PART_VERSION
    && integer(parts, WORKSPACE_BACKUP_MAX_PARTS) && integer(part, parts) && PART_STORES.every(store => Array.isArray(value[store]))
    ? value as unknown as WorkspaceBackupPart : null;
}

function follows(previous: readonly unknown[], next: readonly unknown[]): boolean {
  for (const [index, value] of next.entries()) {
    if (value !== previous[index]) return (previous[index] as string) < (value as string);
  }
  return false;
}

/**
 * Prüfzustand über alle Zeilen einer Sicherung, für Export und Prüfung derselbe. Er behält Kennungen, Wurzeltypen und
 * Prüfstände, keine Quellen. Stores und Primärschlüssel steigen über Teilgrenzen hinweg auf.
 */
export function createRowSequence(kind: PartKind, version: number) {
  const validate = createWorkspaceStructureValidator(version as typeof STORAGE_SCHEMA_VERSION);
  const counts = { methodikScopes: 0, verbuende: 0 };
  let expectedScopes = 0;
  let store: PartStore = PART_STORES[0];
  let key: readonly unknown[] | undefined;
  return {
    accept(next: PartStore, row: unknown): boolean {
      if (kind === 'verbund' && next === 'workspaceMeta') return false;
      if (PART_STORES.indexOf(next) < PART_STORES.indexOf(store) || !validate[next](row)) return false;
      const nextKey = PRIMARY_KEYS[next].map(field => (row as Record<string, unknown>)[field]);
      if (next === store && key && !follows(key, nextKey)) return false;
      store = next;
      key = nextKey;
      if (next === 'methodikScopes' || next === 'verbuende') counts[next]++;
      if (next === 'verbuende') expectedScopes = Object.hasOwn(row as object, 'scopeId') ? 1 : 0;
      return true;
    },
    /** Eine Verbundsicherung trägt genau einen Verbund und genau dessen Bereich; eine Gesamtsicherung genau eine Metazeile. */
    complete(): boolean {
      return kind === 'workspace' ? validate.hasWorkspaceMeta : counts.verbuende === 1 && counts.methodikScopes === expectedScopes;
    },
    rootTypeOf: validate.rootTypeOf,
  };
}

/** Kopf und Zeilenfolge über alle Teile; ein abgelehnter Teil beendet die Prüfung. */
export function createPartSequence() {
  let first: PartHeader | undefined;
  let rows: ReturnType<typeof createRowSequence> | undefined;
  let checked = 0;
  const open = () => first !== undefined && checked < first.parts;
  return {
    accept(part: WorkspaceBackupPart): boolean {
      // Nur der Kopf bleibt gehalten, nicht die Zeilen des ersten Teils.
      first ??= { format: part.format, storageSchemaVersion: part.storageSchemaVersion, kind: part.kind, backupId: part.backupId, part: 1, parts: part.parts };
      const sequence = rows ??= createRowSequence(part.kind, part.storageSchemaVersion);
      if (part.part !== ++checked || part.kind !== first.kind || part.backupId !== first.backupId || part.parts !== first.parts
        || part.storageSchemaVersion !== first.storageSchemaVersion) return false;
      if (PART_STORES.every(store => part[store].length === 0)) return false;
      return PART_STORES.every(store => part[store].every(row => sequence.accept(store, row)));
    },
    /** Fehlen noch angekündigte Teile? */
    get open(): boolean { return open(); },
    /** Alle angekündigten Teile sind da und bilden einen vollständigen Bestand. */
    complete: () => !open() && (rows?.complete() ?? false),
    rootTypeOf: (localId: string) => rows?.rootTypeOf(localId),
  };
}

/**
 * Bündel in der Form der Einzeldatei; nur für vollständig geprüfte Teile. Es darf deren Byte- und Knotengrenze
 * überschreiten: Vorschau und Wiederherstellung prüfen keine Gesamtgröße. `workspaceBackupParts.nodeBudget.test.ts`
 * stellt mit den echten Grenzen 3 000 000 Knoten aus drei Teilen wieder her.
 */
export function bundleParts(parts: readonly WorkspaceBackupPart[]): WorkspaceBackupFile | WorkspaceVerbundBackup {
  const { kind, storageSchemaVersion } = parts[0];
  const stores = PART_STORES.filter(store => kind === 'workspace' || store !== 'workspaceMeta');
  return {
    format: kind === 'workspace' ? 'gspp-workspace' : 'gspp-workspace-verbund', storageSchemaVersion,
    ...Object.fromEntries(stores.map(store => [store, parts.flatMap(part => part[store])])),
  } as unknown as WorkspaceBackupFile | WorkspaceVerbundBackup;
}
