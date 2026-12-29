import { createBackupWorkerHandler } from '@/workers/workspaceBackupProtocol';

/** Führt das Protokoll des Backup-Workers im Testprozess aus; Nachrichten werden wie im Browser kopiert und übertragen. */
export class InProcessBackupWorker {
  static readonly instances: InProcessBackupWorker[] = [];
  onmessage?: (event: { data: unknown; origin: string }) => void;
  terminated = false;
  readonly posted: unknown[] = [];
  private readonly handle = createBackupWorkerHandler(data => { this.deliver(() => this.onmessage?.({ data: structuredClone(data), origin: '' })); });

  constructor() { InProcessBackupWorker.instances.push(this); }

  private deliver(run: () => void): void { queueMicrotask(() => { if (!this.terminated) run(); }); }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    const data: unknown = structuredClone(message, { transfer });
    this.posted.push(message);
    this.deliver(() => this.handle({ data, origin: '' }));
  }

  terminate(): void { this.terminated = true; }
}
