/**
 * Koordiniert Arbeitsbereich-Sitzungen mehrerer Tabs über Web Locks (docs/PERSISTENCE.md §12).
 * Jede Sitzung hält einen eigenen Anwesenheits-Lock; Registrierung (geteilt) und exklusive
 * Datenaktion laufen über denselben Tor-Lock. Die Lock-Namen enthalten eine Protokollkennung und eine zufällige Sitzungskennung.
 */
export const WORKSPACE_GATE_LOCK = 'gspp-workspace-gate';
export const WORKSPACE_SESSION_LOCK_PREFIX = 'gspp-workspace-session-';

const VERSION_SESSION_PREFIX = `${WORKSPACE_SESSION_LOCK_PREFIX}versions-`;

export type ExclusiveEntry =
  /** Keine blockierende Sitzung; bis `release` kann sich keine neue registrieren. */
  | { readonly status: 'granted'; readonly release: () => void }
  | { readonly status: 'other-sessions' }
  /** Web Locks fehlen oder die Prüfung ist gescheitert; die Aktion bleibt gesperrt. */
  | { readonly status: 'unavailable' };

export interface WorkspaceSession {
  /**
   * Meldet die Sitzung an; wartet, solange eine andere Sitzung die exklusive Datenaktion hält. `onWait` meldet
   * dieses Warten: Die Anmeldung kommt dann erst nach dem Ende dieser Datenaktion durch.
   */
  readonly register: (onWait?: () => void) => Promise<boolean>;
  /** Beim Versionswechsel dürfen Sitzungen mit Schutz historischer Belege offen bleiben. */
  readonly enterExclusive: (action?: 'foundation-version') => Promise<ExclusiveEntry>;
  /** Beendet die Anwesenheit dieser Sitzung. */
  readonly leave: () => void;
}

type Release = () => void;

/** Hält den Lock bis zum Aufruf der Freigabe; `null`, wenn `ifAvailable` ihn nicht erhält. */
function hold(locks: LockManager, name: string, options: LockOptions = {}): Promise<Release | null> {
  return new Promise((resolve, reject) => {
    locks.request(name, options, (lock) => {
      if (!lock) { resolve(null); return undefined; }
      return new Promise<void>((release) => resolve(release));
    }).catch(reject);
  });
}

export function createWorkspaceSession(locks: LockManager | undefined = globalThis.navigator?.locks): WorkspaceSession {
  const name = `${VERSION_SESSION_PREFIX}${crypto.randomUUID()}`;
  let presence: Release | null = null;
  let registering: Promise<boolean> | null = null;
  // Zählt jedes Verlassen: Eine davor begonnene Anmeldung gibt ihren später erhaltenen Lock sofort frei.
  let left = 0;
  return {
    register: (onWait) => {
      if (!locks) return Promise.resolve(false);
      registering ??= (async () => {
        const run = left;
        try {
          // Anmeldungen teilen sich das Tor; besetzt ist es nur, solange eine Sitzung die exklusive Datenaktion hält.
          let gate = await hold(locks, WORKSPACE_GATE_LOCK, { mode: 'shared', ifAvailable: true });
          if (!gate) {
            onWait?.();
            gate = await hold(locks, WORKSPACE_GATE_LOCK, { mode: 'shared' });
          }
          try {
            const granted = await hold(locks, name);
            if (run === left) presence = granted;
            else granted?.();
          } finally { gate?.(); }
          return run === left;
        } catch {
          registering = null;
          return false;
        }
      })();
      return registering;
    },
    enterExclusive: async action => {
      if (!locks || !presence) return { status: 'unavailable' };
      let gate: Release | null = null;
      try {
        // Ein besetztes Tor heißt: Eine andere Sitzung meldet sich gerade an oder hält selbst die Datenaktion.
        gate = await hold(locks, WORKSPACE_GATE_LOCK, { ifAvailable: true });
        if (!gate) return { status: 'other-sessions' };
        // Unter dem Tor kann keine Sitzung hinzukommen; der Schnappschuss ist deshalb belastbar.
        const { held = [], pending = [] } = await locks.query();
        const blocks = (lock: LockInfo) => lock.name?.startsWith(WORKSPACE_SESSION_LOCK_PREFIX) && lock.name !== name
          && (action !== 'foundation-version' || !lock.name.startsWith(VERSION_SESSION_PREFIX));
        if ([...held, ...pending].some(blocks)) {
          gate();
          return { status: 'other-sessions' };
        }
        return { status: 'granted', release: gate };
      } catch {
        gate?.();
        return { status: 'unavailable' };
      }
    },
    leave: () => {
      left++;
      presence?.();
      presence = null;
      registering = null;
    },
  };
}
