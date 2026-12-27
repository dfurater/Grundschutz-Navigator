// Run the identical transaction contract against real Chromium and the
// deterministic IndexedDB implementation, keeping failure oracles shared.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it, vi } from 'vitest';
import { WorkspaceStore } from './workspaceStore';

vi.mock('@/adapters/oscalImportGate', async () => {
  const { processClass2OscalBytes } = await import('@/domain/oscalClass2Import');
  return { importClass2OscalDocument: processClass2OscalBytes };
});
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/reviewTrailFixtures')).reviewTrailWorkMock());
vi.mock('@/adapters/workspaceBackup', async () => {
  const { processWorkspaceBackupBytes, processVerbundBackupBytes, processAnyBackupBytes } = await import('@/adapters/workspaceBackupProcessing');
  return { parseAnyBackup: processAnyBackupBytes, parseWorkspaceBackup: processWorkspaceBackupBytes, parseVerbundBackup: processVerbundBackupBytes };
});

await import('@/test/browser/workspaceStore.browser.test');
await import('@/test/browser/workspaceStore.transactions.browser.test');
await import('@/test/browser/workspaceRecovery.browser.test');
await import('@/test/browser/workspaceScopes.browser.test');
await import('@/test/browser/workspaceVerbundScopeRestore.browser.test');
await import('@/test/browser/workspaceRequirementPackage.browser.test');
await import('@/test/browser/workspaceScopeBoundary.browser.test');
await import('@/test/browser/workspaceScopeItems.browser.test');
await import('@/test/browser/workspaceScopeEvidence.browser.test');
await import('@/test/browser/workspaceMethodikDecision.browser.test');
await import('@/test/browser/workspaceProcessOrderDecision.browser.test');
it('classifies nested quota causes and terminates on cyclic error chains', async () => {
  const opened = await WorkspaceStore.open();
  expect(opened.ok).toBe(true);
  if (!opened.ok) return;
  const store = opened.value;
  const cycle = Object.assign(new Error('PRIVATE_NATIVE_ERROR'), { inner: null as unknown });
  cycle.inner = cycle;
  const quota = new Dexie.AbortError(new DOMException('PRIVATE_NATIVE_ERROR', 'QuotaExceededError'));
  try {
    for (const [error, code] of [[cycle, 'WORKSPACE_STORAGE_FAILED'], [new Dexie.AbortError(quota), 'WORKSPACE_QUOTA_EXCEEDED']] as const) {
      const transaction = vi.spyOn(Dexie.prototype, 'transaction').mockImplementation(() => { throw error; });
      const result = await store.listVerbuende();
      transaction.mockRestore();
      expect(result).toMatchObject({ ok: false, diagnostic: { code } });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_NATIVE_ERROR');
    }
  } finally { store.close(); }
});
it('meldet die Reihenfolge eines nicht gespeicherten Anwendungsbereichs als nicht gefunden und ändert nichts', async () => {
  const opened = await WorkspaceStore.open();
  if (!opened.ok) throw new Error('Speicher nicht geöffnet');
  const store = opened.value;
  try {
    await store.createScope('Bestand');
    const stock = async () => [await store.listScopes(), await store.listVerbuende()];
    const before = await stock();
    expect(await store.readProcessOrder(crypto.randomUUID() as never)).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_NOT_FOUND' } });
    expect(await stock()).toEqual(before);
  } finally { store.close(); }
});
