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

it('meldet einen Broadcast-Fehler nicht als Schreibfehler und versucht es beim nächsten Signal erneut', async () => {
  let channels = 0;
  let closes = 0;
  class FlakyBroadcastChannel {
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    constructor() { channels += 1; }
    postMessage() { if (channels === 1) throw new DOMException('Kanal geschlossen', 'InvalidStateError'); }
    close() { closes += 1; throw new DOMException('Kanal geschlossen', 'InvalidStateError'); }
  }
  vi.stubGlobal('BroadcastChannel', FlakyBroadcastChannel);
  const { announceWorkspaceChange } = await load();
  expect(() => announceWorkspaceChange()).not.toThrow();
  expect(closes).toBe(1);
  expect(() => announceWorkspaceChange()).not.toThrow();
  expect(channels).toBe(2);
});

it('meldet einen Konstruktor-Fehler vor der Kanalzuweisung nicht als Schreibfehler und sendet beim nächsten Signal', async () => {
  let attempts = 0;
  let closes = 0;
  const sent: unknown[] = [];
  class ConstructorFlakyBroadcastChannel {
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    constructor() {
      attempts += 1;
      if (attempts === 1) throw new DOMException('Kanal nicht verfügbar', 'InvalidStateError');
    }
    postMessage(message: unknown) { sent.push(message); }
    close() { closes += 1; }
  }
  vi.stubGlobal('BroadcastChannel', ConstructorFlakyBroadcastChannel);
  const { announceWorkspaceChange } = await load();
  expect(() => announceWorkspaceChange()).not.toThrow();
  expect(attempts).toBe(1);
  expect(closes).toBe(0);
  expect(sent).toEqual([]);
  expect(() => announceWorkspaceChange()).not.toThrow();
  expect(attempts).toBe(2);
  expect(sent).toHaveLength(1);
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
