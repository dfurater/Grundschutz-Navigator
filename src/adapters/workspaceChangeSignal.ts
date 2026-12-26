/** Tabübergreifendes Signal nach einem Schreibvorgang im Arbeitsbereich; Meldungen des eigenen Tabs erreichen ihn nicht. */
const CHANNEL = 'gspp-workspace-change';
const tab = crypto.randomUUID();
let sender: BroadcastChannel | undefined;

export function announceWorkspaceChange(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    if (!sender) {
      sender = new BroadcastChannel(CHANNEL);
      // Node hält einen offenen Kanal sonst am Leben; Browser kennen `unref` nicht.
      (sender as BroadcastChannel & { unref?: () => void }).unref?.();
    }
    sender.postMessage(tab);
  } catch {
    // Das Signal läuft erst nach dem Commit; sein Fehler darf einen
    // erfolgreichen Schreibvorgang nicht als Speicherfehler melden.
    // Nächster Schreibvorgang versucht es mit einem neuen Kanal erneut.
    try { sender?.close(); } catch { /* bereits geschlossen */ }
    sender = undefined;
  }
}

/** Ruft `listener` auf, wenn ein anderer Tab in den Arbeitsbereich geschrieben hat; liefert die Abmeldung. */
export function onWorkspaceChange(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => { if (event.data !== tab) listener(); };
  return () => channel.close();
}
