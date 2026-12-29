import { createBackupWorkerHandler } from '@/workers/workspaceBackupProtocol';

globalThis.addEventListener('message', createBackupWorkerHandler(message => { globalThis.postMessage(message); }));
