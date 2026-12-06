import { afterEach, expect, it, vi } from 'vitest';

// Jeder Test lädt das Modul neu, damit Tab-Kennung und Sendekanal nicht zwischen den Fällen geteilt werden.
async function load() { vi.resetModules(); return import('@/adapters/workspaceChangeSignal'); }
function tick() { return new Promise(resolve => { setTimeout(resolve, 20); }); }
afterEach(() => { vi.unstubAllGlobals(); });

it('ruft den Listener für die Meldung eines anderen Tabs auf, nicht für eine eigene', async () => {
  const { announceWorkspaceChange, onWorkspaceChange } = await load();
  const listener = vi.fn();
  const stop = onWorkspaceChange(listener);
  announceWorkspaceChange();
  await tick();
  expect(listener).not.toHaveBeenCalled();
  const otherTab = new BroadcastChannel('gspp-workspace-change');
  otherTab.postMessage('anderer-tab');
  await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
  stop();
  otherTab.postMessage('anderer-tab');
  await tick();
  expect(listener).toHaveBeenCalledTimes(1);
  otherTab.close();
});

it('kommt ohne BroadcastChannel ohne Fehler aus', async () => {
  vi.stubGlobal('BroadcastChannel', undefined);
  const { announceWorkspaceChange, onWorkspaceChange } = await load();
  expect(() => announceWorkspaceChange()).not.toThrow();
  const listener = vi.fn();
  const stop = onWorkspaceChange(listener);
  expect(() => stop()).not.toThrow();
  expect(listener).not.toHaveBeenCalled();
});
