import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

if (globalThis.window !== undefined) {
  Object.defineProperty(globalThis, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// Node verbindet BroadcastChannel über Worker hinweg; jede Testdatei bleibt wie ein eigener Browser für sich.
class LocalBroadcastChannel {
  private static readonly open = new Map<string, Set<LocalBroadcastChannel>>();
  onmessage: ((event: MessageEvent) => void) | null = null;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    const peers = LocalBroadcastChannel.open.get(name) ?? new Set();
    peers.add(this);
    LocalBroadcastChannel.open.set(name, peers);
  }
  postMessage(data: unknown): void {
    for (const peer of LocalBroadcastChannel.open.get(this.name) ?? []) {
      if (peer !== this) setTimeout(() => peer.onmessage?.(new MessageEvent('message', { data })), 0);
    }
  }
  close(): void { LocalBroadcastChannel.open.get(this.name)?.delete(this); }
}
Object.defineProperty(globalThis, 'BroadcastChannel', { writable: true, value: LocalBroadcastChannel });
