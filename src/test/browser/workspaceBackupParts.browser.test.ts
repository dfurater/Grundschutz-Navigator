import { expect, test } from 'vitest';
import type { WorkspaceEnvelope } from '@/domain/workspaceModel';
import { document, open, value } from '@/test/browser/workspaceStoreFixtures';

const parts = async (file: Blob) => (await file.text()).split('\n').map(line => ({ ...JSON.parse(line), backupId: '' }));

/** Entwürfe mit zusammen 40 MiB: Die Bytegrenze der Einzeldatei ist vor und nach der Wiederherstellung überschritten. */
test('sichert große Bestände in Teilen und stellt sie mit nativem IndexedDB und Worker wieder her', async () => {
  const store = await open();
  const verbund = value(await store.createVerbund('Groß'));
  const other = value(await store.createVerbund('Anderer Verbund'));
  const documents: WorkspaceEnvelope[] = [];
  for (let index = 0; index < 4; index++) {
    const envelope = value(await store.addDocument(verbund.verbundId, await document(`Dokument ${index}`)));
    documents.push(envelope);
    value(await store.autosaveDraft(envelope.localId, envelope.savedAt, null, { text: String(index).repeat(10 * 1024 * 1024 - 100) }));
  }
  expect(await store.exportBackup()).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_LIMIT_EXCEEDED' } });
  const verbundFile = value(await store.exportVerbundBackupFile(verbund.verbundId));
  const workspaceFile = value(await store.exportBackupFile());
  expect([verbundFile.multipart, workspaceFile.multipart]).toEqual([true, true]);
  const untouched: string = value(await store.exportVerbundBackup(other.verbundId));

  value(await store.deleteVerbund(verbund.verbundId));
  const cancelled = new AbortController();
  expect(await store.previewRestoreFile(verbundFile.file, { signal: cancelled.signal, onProgress: () => cancelled.abort() }))
    .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_OPERATION_CANCELLED' } });
  expect(await store.previewRestoreFile(verbundFile.file.slice(0, verbundFile.file.size - 10)))
    .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_INCOMPLETE' } });
  expect(value(await store.listVerbuende())).toHaveLength(1);

  const progress: number[] = [];
  const preview = value(await store.previewRestoreFile(verbundFile.file, { onProgress: ({ checked }) => progress.push(checked) }));
  expect(progress).toEqual([1, 2]);
  if (preview.kind !== 'verbund') throw new Error('Falsche Art');
  value(await store.restoreVerbundBackup(preview));
  expect(await parts(value(await store.exportVerbundBackupFile(verbund.verbundId)).file)).toEqual(await parts(verbundFile.file));
  expect(value(await store.exportVerbundBackup(other.verbundId))).toBe(untouched);

  for (const row of [verbund, other]) value(await store.deleteVerbund(row.verbundId));
  const full = value(await store.previewRestoreFile(workspaceFile.file));
  if (full.kind !== 'workspace') throw new Error('Falsche Art');
  value(await store.restoreBackup(full));
  // Nur die Metazeile führt den Stempel der Wiederherstellung.
  const content = async (file: Blob) => (await parts(file)).map(part => ({ ...part, workspaceMeta: part.workspaceMeta.length }));
  expect(await content(value(await store.exportBackupFile()).file)).toEqual(await content(workspaceFile.file));
  expect(value(await store.getDraft(documents[3].localId))?.source).toEqual({ text: '3'.repeat(10 * 1024 * 1024 - 100) });
}, 120_000);
