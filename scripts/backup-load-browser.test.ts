import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { equalFiles, measureBrowser } from './backup-load-browser.mjs';

vi.mock('dexie', () => ({ default: class { open() {} close() {} } }));
vi.mock('@/adapters/workspaceStore', () => ({ WorkspaceStore: { open: vi.fn() }, WORKSPACE_DATABASE_NAME: 'test' }));
vi.mock('./backup-load-fixture.mjs', () => ({ seed: vi.fn(), budget: () => ({}) }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('erkennt gleich lange Änderungen und fehlende Teile', async () => {
  const file = (values: number[]) => new Blob([values.map(n => JSON.stringify({ n })).join('\n')]);
  const original = file([1, 2, 3, 4]);
  expect(await equalFiles(original, original, [])).toBe(true);
  expect(await equalFiles(original, file([1, 2, 0, 4]), [])).toBe(false);
  expect(await equalFiles(original, file([1, 2, 3]), [])).toBe(false);
});

it.each([[false, 3], [true, 3], [true, 2]])('schließt Store und Zeitmessung mit Observer %s bei Fehler %i', async (supported, errorCode) => {
  const close = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = supported ? ['longtask'] : [];
    observe() {}
    disconnect = disconnect;
  });
  const clear = vi.spyOn(globalThis, 'clearInterval');
  const store = { close, exportBackupFile: () => ({ ok: true, value: { file: new Blob(['x']) } }),
    previewRestoreFile: (_file: Blob, options: { onProgress: (progress: { checked: number; total: number }) => void }) => {
      if (errorCode === 2) return { ok: false, diagnostic: { code: 'WORKSPACE_QUOTA_EXCEEDED' } };
      try {
        for (let checked = 1; checked <= 4; checked++) {
          options.onProgress({ checked: supported ? checked : 2, total: supported ? 3 : 4 });
          if (supported) break;
        }
        return { ok: true, value: {} };
      } catch {
        return { ok: false, diagnostic: { code: 'WORKSPACE_BACKUP_INPUT_REJECTED' } };
      }
    } };
  vi.mocked(WorkspaceStore.open).mockResolvedValue({ ok: true, value: store as unknown as WorkspaceStore });
  expect(await measureBrowser('dicht')).toMatchObject({ equal: 0, bytes: 1, errorCode });
  expect(close).toHaveBeenCalledOnce();
  expect(supported ? disconnect : clear).toHaveBeenCalled();
});

it.each([[new TypeError(), 8], [new DOMException(), 9], [new Error(), 7]] as const)('ordnet %s einem festen Code zu', async (error, errorCode) => {
  vi.mocked(WorkspaceStore.open).mockRejectedValueOnce(error);
  expect(await measureBrowser('dicht')).toMatchObject({ equal: 0, errorCode });
});

it.each([3, 4])('erlaubt Restore nur nach allen vier korrekten Meldungen (%i erhalten)', async count => {
  vi.stubGlobal('PerformanceObserver', { supportedEntryTypes: [] });
  const restoreBackup = vi.fn(() => ({ ok: true }));
  const file = new Blob(['1\n2\n3\n4']);
  const store = {
    close: vi.fn(),
    exportBackupFile: () => ({ ok: true, value: { file } }),
    previewRestoreFile: (_file: Blob, { onProgress }: { onProgress: (progress: { checked: number; total: number }) => void }) => {
      for (let checked = 1; checked <= count; checked++) onProgress({ checked, total: 4 });
      return { ok: true, value: {} };
    },
    restoreBackup,
  };
  vi.mocked(WorkspaceStore.open).mockResolvedValue({ ok: true, value: store as unknown as WorkspaceStore });
  const metrics = await measureBrowser('dicht');
  expect(restoreBackup).toHaveBeenCalledTimes(count === 4 ? 1 : 0);
  expect(metrics).toMatchObject(count === 4 ? { equal: 1 } : { equal: 0, errorCode: 3 });
});
