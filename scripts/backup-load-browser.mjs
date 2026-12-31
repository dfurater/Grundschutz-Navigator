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

async function equalFiles(first, second, counters) {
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

globalThis.measure = async scenario => {
  const store = value(await WorkspaceStore.open());
  const db = new Dexie(WORKSPACE_DATABASE_NAME);
  await db.open();
  await seed(db, scenario);
  db.close();
  await new Promise(resolve => setTimeout(resolve, 0));
  const metrics = { parts, bytes: 0, exportMs: 0, checkMs: 0, restoreMs: 0, mainMs: 0, equal: 0 };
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
  const start = now();
  const first = value(await store.exportBackupFile()).file;
  metrics.bytes = first.size;
  let last = now();
  metrics.exportMs = last - start;
  let count = 0;
  const preview = value(await store.previewRestoreFile(first, { onProgress({ checked, total }) {
    const time = now();
    if (total !== parts || checked !== ++count) throw new Error('part count');
    metrics.checkMs = Math.max(metrics.checkMs, time - last);
    last = time;
  } }));
  const restore = now();
  value(await store.restoreBackup(preview));
  metrics.restoreMs = now() - restore;
  const second = value(await store.exportBackupFile()).file;
  if (observer) {
    await new Promise(resolve => setTimeout(resolve, 0));
    record(observer.takeRecords());
    observer.disconnect();
    metrics.longTaskApi = 1;
  } else {
    sample();
    clearInterval(timer);
    metrics.longTaskApi = 0;
  }
  store.close();
  metrics.counters = [];
  metrics.equal = Number(count === parts && await equalFiles(first, second, metrics.counters));
  return metrics;
};
