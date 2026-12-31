import Dexie from 'dexie';
import { WorkspaceStore, WORKSPACE_DATABASE_NAME } from '@/adapters/workspaceStore';
import { WORKSPACE_BACKUP_MAX_BYTES, WORKSPACE_BACKUP_MAX_PARTS as parts } from '@/domain/class2ImportLimits.mjs';
import { budget, seed } from './backup-load-fixture.mjs';

function value(result) {
  if (!result.ok) throw new Error(result.diagnostic.code);
  return result.value;
}

async function line(file, start) {
  const block = new Uint8Array(await file.slice(start, start + WORKSPACE_BACKUP_MAX_BYTES + 1).arrayBuffer());
  const end = block.indexOf(10);
  const bytes = end < 0 ? block : block.subarray(0, end);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // Nur die Export-ID und der beim Restore vergebene Metastempel wechseln.
  const content = text.replace(/^([^\n]{1,120}"backupId":)"[\da-f-]{36}"/u, '$1""')
    .replace(/("workspaceMeta":\[\{[^}]*"savedAt":)"[^"]+"/u, '$1""');
  return { content, bytes: bytes.length, next: start + bytes.length + (end < 0 ? 0 : 1) };
}

export async function equalFiles(first, second, counters) {
  if (first.size !== second.size) return false;
  let start = 0;
  for (let i = 0; i < parts; i++) {
    const original = await line(first, start);
    const copy = await line(second, start);
    if (!original.content || original.content !== copy.content || original.next !== copy.next) return false;
    counters.push({ bytes: original.bytes, ...budget(JSON.parse(original.content)) });
    start = original.next;
  }
  return start === first.size;
}

const codes = new Map([
  ['WORKSPACE_QUOTA_EXCEEDED', 2], ['part count', 3], ['WORKSPACE_BACKUP_LIMIT_EXCEEDED', 4],
  ['WORKSPACE_BACKUP_WORKER_FAILURE', 5], ['WORKSPACE_STORAGE_FAILED', 6],
]);

export async function measureBrowser(scenario) {
  const metrics = { parts, equal: 0 };
  let store;
  try {
    store = value(await WorkspaceStore.open());
    const db = new Dexie(WORKSPACE_DATABASE_NAME);
    try {
      await db.open();
      await seed(db, scenario);
    } finally { db.close(); }
    await new Promise(resolve => setTimeout(resolve, 0));
    await roundTrip(store, metrics);
  } catch (error) {
    if (error instanceof TypeError) metrics.errorCode = 8;
    else if (error instanceof DOMException) metrics.errorCode = 9;
    else metrics.errorCode = codes.get(error?.message) ?? 7;
  } finally { store?.close(); }
  return metrics;
}

globalThis.measure = measureBrowser;

async function roundTrip(store, metrics) {
  metrics.mainMs = 0;
  metrics.checkMs = 0;
  const now = () => performance.now();
  function record(entries) {
    for (const entry of entries) metrics.mainMs = Math.max(metrics.mainMs, entry.duration);
  }
  const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver(list => record(list.getEntries())) : null;
  observer?.observe({ type: 'longtask' });
  let tick = now();
  function sample() {
    const time = now();
    metrics.mainMs = Math.max(metrics.mainMs, time - tick);
    tick = time;
  }
  const timer = observer ? null : setInterval(sample, 5);
  let first, second;
  let count = 0;
  let invalidProgress = false;
  try {
    const start = now();
    first = value(await store.exportBackupFile()).file;
    metrics.bytes = first.size;
    let last = now();
    metrics.exportMs = last - start;
    const preview = await store.previewRestoreFile(first, { onProgress({ checked, total }) {
      const time = now();
      count++;
      if (total !== parts || checked !== count) invalidProgress = true;
      metrics.checkMs = Math.max(metrics.checkMs, time - last);
      last = time;
    } });
    if (invalidProgress || (preview.ok && count !== parts)) throw new Error('part count');
    const restore = now();
    value(await store.restoreBackup(value(preview)));
    metrics.restoreMs = now() - restore;
    second = value(await store.exportBackupFile()).file;
    if (observer) {
      await new Promise(resolve => setTimeout(resolve, 0));
      record(observer.takeRecords());
      metrics.longTaskApi = 1;
    } else {
      sample();
      metrics.longTaskApi = 0;
    }
  } finally {
    observer?.disconnect();
    if (timer !== null) clearInterval(timer);
  }
  metrics.counters = [];
  metrics.equal = Number(await equalFiles(first, second, metrics.counters));
}
