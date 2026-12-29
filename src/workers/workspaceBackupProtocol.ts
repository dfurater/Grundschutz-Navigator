import { createPartsProcessor, processAnyBackupBytes, processFileBackupBytes, processVerbundBackupBytes, processWorkspaceBackupBytes } from '@/adapters/workspaceBackupProcessing';
import type { WorkspaceResult } from '@/domain/workspaceModel';
import { encodeOscalSource } from '@/domain/oscalImportTransport';

function selectProcessor(scope: unknown) {
  switch (scope) {
    case 'workspace': return processWorkspaceBackupBytes;
    case 'verbund': return processVerbundBackupBytes;
    case 'any': return processAnyBackupBytes;
    case 'file': return processFileBackupBytes;
    default: return undefined;
  }
}

function closedRequest(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

/**
 * Zustand eines Backup-Workers; `workspaceBackup.worker.ts` verbindet ihn mit dem Nachrichtenkanal. Ein Worker nimmt
 * genau eine Einzeldatei oder die Teile einer mehrteiligen Sicherung an, den nächsten Teil erst nach `done` des vorigen.
 */
export function createBackupWorkerHandler(post: (message: unknown) => void) {
  let phase: 'idle' | 'busy' | 'ended' = 'idle';
  let processPart: ReturnType<typeof createPartsProcessor> | undefined;
  let stream: ReturnType<typeof encodeOscalSource> | undefined;
  let sequence = 0;
  let awaitingAck = false;

  function fail(): void {
    phase = 'ended';
    stream = undefined;
    post({ type: 'failure' });
  }

  /** One fragment at a time: the next one leaves only after the acknowledgement of this one. */
  function next(): void {
    if (!stream) throw new Error('Missing stream');
    const fragment = stream.next();
    if (fragment.done) {
      stream = undefined;
      // Only a multi-part check admits a further request.
      if (processPart) phase = 'idle';
      post({ type: 'done', sequence });
      sequence = 0;
    } else {
      awaitingAck = true;
      post({ type: 'chunk', sequence, operations: fragment.value });
    }
  }

  function run(processing: Promise<WorkspaceResult<unknown>>): void {
    phase = 'busy';
    processing.then(result => {
      if (phase === 'ended') return;
      if (!result.ok) {
        // Der Prüfzustand kann Zeilen des abgelehnten Teils enthalten; kein weiterer Teil darf darauf aufbauen.
        phase = 'ended';
        post({ type: 'rejected', diagnostic: result.diagnostic });
        return;
      }
      stream = encodeOscalSource(result.value);
      post({ type: 'start' });
      next();
    }).catch(fail);
  }

  function accept(request: unknown): void {
    if (closedRequest(request, ['type', 'sequence']) && request.type === 'ack' && awaitingAck && request.sequence === sequence) {
      awaitingAck = false;
      sequence++;
      return next();
    }
    if (phase !== 'idle') throw new Error('Unexpected request');
    if (closedRequest(request, ['type', 'buffer', 'length', 'last']) && request.type === 'part' && request.buffer instanceof ArrayBuffer
      && Number.isInteger(request.length) && (request.length as number) >= 0 && (request.length as number) <= request.buffer.byteLength && typeof request.last === 'boolean') {
      processPart ??= createPartsProcessor();
      return run(processPart(new Uint8Array(request.buffer, 0, request.length as number), request.last));
    }
    const process = closedRequest(request, ['scope', 'buffer']) && !processPart ? selectProcessor(request.scope) : undefined;
    const buffer = (request as { buffer?: unknown } | null)?.buffer;
    if (!process || !(buffer instanceof ArrayBuffer)) throw new Error('Invalid request');
    run(process(new Uint8Array(buffer)));
  }

  return (event: Pick<MessageEvent, 'data' | 'origin'>): void => {
    if (phase === 'ended') return;
    if (event.origin !== '' && event.origin !== globalThis.location.origin) return fail();
    try { accept(event.data); } catch { fail(); }
  };
}
