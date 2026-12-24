import type { OscalDiagnostic } from '@/domain/oscalDiagnostics';

/**
 * Benannte Speichermeldungen des Bereichs Informationsverbünde
 * (docs/PERSISTENCE.md §3, §10). Sie tragen nur den Meldungstyp, nie
 * Dokumentwerte oder native Fehlertexte.
 */
export type WorkspaceNotice =
  | 'write-locked'
  | 'quota-warning'
  | 'quota-exceeded'
  | 'conflict'
  | 'migration-failed'
  | 'storage-failed';

/** Ab diesem Anteil belegten Browser-Speichers erscheint die Quota-Vorwarnung. */
export const QUOTA_WARNING_RATIO = 0.8;

export function noticeForDiagnostic(diagnostic: Pick<OscalDiagnostic, 'code'>): WorkspaceNotice {
  switch (diagnostic.code) {
    case 'WORKSPACE_SCHEMA_NEWER': return 'write-locked';
    case 'WORKSPACE_QUOTA_EXCEEDED': return 'quota-exceeded';
    case 'WORKSPACE_SAVE_CONFLICT': return 'conflict';
    case 'WORKSPACE_MIGRATION_FAILED': return 'migration-failed';
    default: return 'storage-failed';
  }
}

export function quotaNearlyExhausted(estimate: StorageEstimate | undefined): boolean {
  const { usage, quota } = estimate ?? {};
  return typeof usage === 'number' && typeof quota === 'number' && quota > 0 && usage / quota >= QUOTA_WARNING_RATIO;
}

/** Eine Meldung mit Versuchszähler: Wiederholung ersetzt den Alert-Knoten und kündigt erneut an, ohne zu duplizieren. */
export interface WorkspaceNoticeEntry {
  readonly notice: WorkspaceNotice;
  readonly attempt: number;
}

export function withNotice(notices: readonly WorkspaceNoticeEntry[], notice: WorkspaceNotice): readonly WorkspaceNoticeEntry[] {
  const existing = notices.find((entry) => entry.notice === notice);
  // Passive Quota-Vorwarnung: erneute Schätzung darf weder erneut ansagen noch den Eintrag ersetzen.
  if (existing && notice === 'quota-warning') return notices;
  return existing
    ? notices.map((entry) => entry === existing ? { notice, attempt: entry.attempt + 1 } : entry)
    : [...notices, { notice, attempt: 1 }];
}

export function withoutNotice(notices: readonly WorkspaceNoticeEntry[], notice: WorkspaceNotice): readonly WorkspaceNoticeEntry[] {
  return notices.some((entry) => entry.notice === notice) ? notices.filter((entry) => entry.notice !== notice) : notices;
}
