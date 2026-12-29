import { adoptAnyBackup, adoptWorkspaceBackup, adoptVerbundBackup } from '@/adapters/workspaceBackupStructure';
import { CLASS_2_IMPORT_LIMITS, WORKSPACE_BACKUP_FRAME_DEPTH, WORKSPACE_BACKUP_MAX_BYTES, WORKSPACE_BACKUP_MAX_PARTS } from '@/domain/class2ImportLimits.mjs';
import { adoptPart, bundleParts, isCutOffPartPrefix, PART_PREFIX, type WorkspaceBackupPart } from '@/adapters/workspaceBackupParts';
import { OscalSourceDecoder, type TransportLimits } from '@/domain/oscalImportTransport';
import { rejectWorkspaceBackup, WORKSPACE_BACKUP_DIAGNOSTIC_CODES, WORKSPACE_BACKUP_WORKER_TIMEOUT_MS } from '@/adapters/workspaceBackupContract';
import type { WorkspaceBackupFile, WorkspaceVerbundBackup, WorkspaceResult } from '@/domain/workspaceModel';

/** Return transport uses the same node and string budgets as the validated backup file. */
const BACKUP_TRANSPORT_LIMITS: TransportLimits = {
  maxNodes: CLASS_2_IMPORT_LIMITS.maxNodes,
  maxDepth: CLASS_2_IMPORT_LIMITS.maxDepth + WORKSPACE_BACKUP_FRAME_DEPTH,
  maxCodeUnits: WORKSPACE_BACKUP_MAX_BYTES,
};

/** Ein Teil trägt getrennte Budgets für Quellen und übrige Knoten. */
const PART_TRANSPORT_LIMITS: TransportLimits = { ...BACKUP_TRANSPORT_LIMITS, maxNodes: 2 * CLASS_2_IMPORT_LIMITS.maxNodes };

function hasKeys(value: object, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

/** Transport state of one restore: the decoder exists between `start` and the end of the transport. */
interface Receiver { decoder?: OscalSourceDecoder; sequence: number }

/** Keeps only an allowlisted code of a worker rejection and rebuilds every other diagnostic field. */
function rejectedResult(diagnostic: unknown): WorkspaceResult<never> {
  const code = diagnostic && typeof diagnostic === 'object' ? (diagnostic as Record<string, unknown>).code : undefined;
  const allowedCodes: readonly unknown[] = WORKSPACE_BACKUP_DIAGNOSTIC_CODES;
  return rejectWorkspaceBackup(allowedCodes.includes(code) ? code as string : 'WORKSPACE_BACKUP_WORKER_FAILURE');
}

/**
 * Applies one worker frame. Returns the result once the transport ends and `undefined` while fragments follow; a
 * protocol violation throws.
 */
function receiveFrame<T>(data: unknown, receiver: Receiver, limits: TransportLimits, adopt: (value: unknown) => T | null, ack: (sequence: number) => void): WorkspaceResult<T> | undefined {
  const frame = data as Record<string, unknown> | null;
  if (!frame || typeof frame !== 'object') throw new Error('Invalid frame');
  const { decoder } = receiver;
  if (frame.type === 'start' && hasKeys(frame, ['type']) && !decoder) {
    receiver.decoder = new OscalSourceDecoder(limits);
    return undefined;
  }
  if (frame.type === 'chunk' && hasKeys(frame, ['type', 'sequence', 'operations']) && decoder && frame.sequence === receiver.sequence) {
    // The acknowledgement is back pressure; `sequence` rules out skipped and repeated fragments.
    decoder.accept(frame.operations);
    ack(receiver.sequence++);
    return undefined;
  }
  if (frame.type === 'done' && hasKeys(frame, ['type', 'sequence']) && decoder && frame.sequence === receiver.sequence) {
    // This locally created worker is the validation authority; the adopter checks the closed bundle form.
    const value = adopt(decoder.finish());
    if (!value) throw new Error('Invalid bundle');
    return { ok: true, value };
  }
  if (frame.type === 'rejected' && hasKeys(frame, ['type', 'diagnostic']) && !decoder) return rejectedResult(frame.diagnostic);
  throw new Error('Invalid frame');
}

/**
 * A dedicated worker owns backup decoding and JSON validation. It returns the validated value in acknowledged fragments,
 * so the main thread rebuilds it one bounded message at a time. One request runs at a time; every failure ends the worker.
 */
class BackupWorkerSession {
  private worker: Worker | undefined;
  /** Ergebnis jeder weiteren Anfrage, sobald die Sitzung beendet ist. */
  closed: WorkspaceResult<never> | undefined;
  private settle: ((result: WorkspaceResult<never>) => void) | undefined;

  /** Ends the worker; a pending and every later request return `result`. */
  close(result: WorkspaceResult<never> = rejectWorkspaceBackup('WORKSPACE_BACKUP_WORKER_FAILURE')): void {
    if (this.closed) return;
    this.closed = result;
    this.worker?.terminate();
    this.settle?.(result);
  }

  request<T>(message: object, buffer: ArrayBuffer, limits: TransportLimits, adopt: (value: unknown) => T | null): Promise<WorkspaceResult<T>> {
    if (this.closed) return Promise.resolve(this.closed);
    return new Promise(resolve => {
      const receiver: Receiver = { sequence: 0 };
      const timeout = setTimeout(() => this.close(), WORKSPACE_BACKUP_WORKER_TIMEOUT_MS);
      const finish = (result: WorkspaceResult<T>) => {
        this.settle = undefined;
        clearTimeout(timeout);
        receiver.decoder?.dispose();
        receiver.decoder = undefined;
        resolve(result);
      };
      this.settle = finish;
      try {
        const worker = this.worker ??= new Worker(new URL('../workers/workspaceBackup.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent) => {
          if (this.closed) return;
          // The sole producer is the locally created module worker. No document-origin fields are used as diagnostics.
          if (!this.settle || (event.origin !== '' && event.origin !== globalThis.location.origin)) return this.close();
          try {
            const result = receiveFrame(event.data, receiver, limits, adopt, sequence => worker.postMessage({ type: 'ack', sequence }));
            if (result?.ok) finish(result);
            else if (result) this.close(result);
          } catch { this.close(); }
        };
        worker.onerror = () => this.close();
        worker.onmessageerror = () => this.close();
        worker.postMessage({ ...message, buffer }, [buffer]);
      } catch { this.close(); }
    });
  }
}

function parseBackup<T extends WorkspaceBackupFile | WorkspaceVerbundBackup>(bytes: Uint8Array, scope: 'workspace' | 'verbund' | 'any', adopt: (value: unknown) => T | null): Promise<WorkspaceResult<T>> {
  if (bytes.byteLength > WORKSPACE_BACKUP_MAX_BYTES) return Promise.resolve(rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED'));
  const session = new BackupWorkerSession();
  // Die Kopie erhält den Puffer des Aufrufers; die Übertragung trennt sie ab.
  return session.request({ scope }, bytes.slice().buffer, BACKUP_TRANSPORT_LIMITS, adopt).finally(() => session.close());
}

export function parseWorkspaceBackup(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceBackupFile>> {
  return parseBackup(bytes, 'workspace', adoptWorkspaceBackup);
}
export function parseVerbundBackup(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceVerbundBackup>> {
  return parseBackup(bytes, 'verbund', adoptVerbundBackup);
}
/** Gesamt- oder Verbundsicherung; die Art bestimmt allein `format` des im Worker geprüften Bündels. */
export function parseAnyBackup(bytes: Uint8Array): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  return parseBackup(bytes, 'any', adoptAnyBackup);
}

export interface BackupReadOptions {
  /** Beendet den Worker; das Ergebnis ist dann `WORKSPACE_OPERATION_CANCELLED`. */
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: { readonly checked: number; readonly total: number }) => void;
}

/** Liest und prüft Zeile für Zeile; der gelesene Abschnitt geht an den Worker über, bevor der nächste gelesen wird. */
async function parseParts(file: Blob, session: BackupWorkerSession, onProgress: BackupReadOptions['onProgress']): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  const parts: WorkspaceBackupPart[] = [];
  let offset = 0;
  for (;;) {
    // Ein Byte über der Teilgrenze: Dort steht spätestens der Zeilenumbruch.
    const buffer = await file.slice(offset, offset + WORKSPACE_BACKUP_MAX_BYTES + 1).arrayBuffer();
    const end = new Uint8Array(buffer).indexOf(0x0a);
    const last = end < 0;
    const length = last ? buffer.byteLength : end;
    if (length > WORKSPACE_BACKUP_MAX_BYTES) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED');
    // Der Worker prüft Inhalt und Zusammenhang; hier bleibt der geschlossene Rahmen zu prüfen.
    const part = await session.request({ type: 'part', length, last }, buffer, PART_TRANSPORT_LIMITS, adoptPart);
    if (!part.ok) return part;
    parts.push(part.value);
    onProgress?.({ checked: parts.length, total: part.value.parts });
    if (last) return { ok: true, value: bundleParts(parts) };
    if (session.closed) return session.closed;
    offset += length + 1;
  }
}

/** Alle Teile an ihrer Grenze samt Zeilentrennern. */
const maxFileBytes = () => WORKSPACE_BACKUP_MAX_PARTS * (WORKSPACE_BACKUP_MAX_BYTES + 1) - 1;

/** Das Format bestimmt allein der Dateianfang; jede Größengrenze gilt vor dem Lesen, das sie betrifft. */
async function parseFile(file: Blob, session: BackupWorkerSession, onProgress: BackupReadOptions['onProgress']): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  if (file.size > maxFileBytes()) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED');
  try {
    const start = await file.slice(0, PART_PREFIX.length).text();
    if (session.closed) return session.closed;
    if (start === PART_PREFIX) return await parseParts(file, session, onProgress);
    // `text()` entfernt eine Bytereihenfolge-Marke; nur ohne sie ist der kürzere Text schon die ganze Datei.
    if (start.length === file.size && isCutOffPartPrefix(start)) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INCOMPLETE');
    if (file.size > WORKSPACE_BACKUP_MAX_BYTES) return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED');
    const result = await session.request({ scope: 'file' }, await file.arrayBuffer(), BACKUP_TRANSPORT_LIMITS, adoptAnyBackup);
    if (result.ok) onProgress?.({ checked: 1, total: 1 });
    return result;
  } catch { return rejectWorkspaceBackup('WORKSPACE_BACKUP_INPUT_REJECTED'); }
}

/** Einzeldatei oder mehrteilige Sicherung beider Arten. Ein Abbruch geht jedem anderen Ergebnis vor. */
export async function parseBackupFile(file: Blob, { signal, onProgress }: BackupReadOptions = {}): Promise<WorkspaceResult<WorkspaceBackupFile | WorkspaceVerbundBackup>> {
  const cancelled = () => rejectWorkspaceBackup('WORKSPACE_OPERATION_CANCELLED');
  if (signal?.aborted) return cancelled();
  const session = new BackupWorkerSession();
  let cancel = () => {};
  // Eine laufende Lesung lässt sich nicht beenden; der Abbruch wartet nicht auf sie.
  const aborted = new Promise<WorkspaceResult<never>>(resolve => { cancel = () => { session.close(); resolve(cancelled()); }; });
  signal?.addEventListener('abort', cancel, { once: true });
  const result = await Promise.race([parseFile(file, session, onProgress), aborted]);
  signal?.removeEventListener('abort', cancel);
  session.close();
  return signal?.aborted ? cancelled() : result;
}
