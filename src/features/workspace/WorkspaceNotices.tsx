import { useState } from 'react';
import { downloadBlob } from '@/adapters/browserDownload';
import { Button } from '@/components/Button';
import { useWorkspace } from '@/hooks/useWorkspace';
import type { VerbundId, WorkspaceResult } from '@/domain/workspaceModel';
import type { WorkspaceNotice } from '@/state/workspaceNotices';
import { QUOTA_WARNING_RATIO } from '@/state/workspaceNotices';

const NOTICE_TEXT: Readonly<Record<WorkspaceNotice, { readonly title: string; readonly text: string; readonly action: 'export' | 'reload' }>> = {
  'write-locked': {
    title: 'Schreibsperre',
    text: 'Der Speicher stammt aus einer neueren Version der Anwendung. Lesen und Sichern bleiben möglich, Änderungen sind gesperrt. Laden Sie die Seite neu, um die aktuelle Version zu verwenden.',
    action: 'export',
  },
  'quota-warning': {
    title: 'Speicher fast voll',
    text: `Der Browser-Speicher dieser Website ist zu mindestens ${QUOTA_WARNING_RATIO * 100} % belegt. Sichern Sie Ihre Daten mit einem Export.`,
    action: 'export',
  },
  'quota-exceeded': {
    title: 'Speicher voll',
    text: 'Die letzte Änderung wurde nicht gespeichert, weil der Browser-Speicher voll ist. Sichern Sie Ihre Daten mit einem Export.',
    action: 'export',
  },
  conflict: {
    title: 'In einem anderen Tab geändert',
    text: 'Ein anderer Tab hat diese Daten inzwischen geändert. Die Änderung hier wurde nicht gespeichert. Laden Sie den aktuellen Stand neu.',
    action: 'reload',
  },
  'migration-failed': {
    title: 'Migration fehlgeschlagen',
    text: 'Der vorhandene Speicher konnte nicht auf die aktuelle Struktur migriert werden. Der Vorzustand bleibt unverändert. Sichern Sie ihn mit einem Rettungsexport, bevor Sie die Anwendung neu laden.',
    action: 'export',
  },
  'storage-failed': {
    title: 'Speicher nicht verfügbar',
    text: 'Der lokale Speicher dieses Browsers konnte nicht gelesen oder geschrieben werden.',
    action: 'reload',
  },
};

function backupFilename(prefix: string): string {
  return `${prefix}-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
}

/** Erstellte, noch nicht heruntergeladene Sicherung; Anzeige und Download stammen aus derselben Datei. */
export interface PreparedBackup {
  readonly text: string;
  readonly filename: string;
}

function save(prepared: PreparedBackup): void {
  downloadBlob(new Blob([prepared.text], { type: 'application/json' }), prepared.filename);
}

/**
 * Exportiert den gesamten Speicher oder einen Verbund als Sicherungsdatei; auch unter Schreibsperre verfügbar.
 * Der Dateiname trägt nur das Datum, der Verbundname steht allein im Dateiinhalt.
 */
export function useBackupExport(): {
  readonly exporting: boolean;
  /**
   * `true`, sobald die Datei als Download übergeben ist; ein Fehlschlag meldet der Bereich als Speichermeldung.
   * `wanted` wird nach dem Export gelesen: `false` verwirft die Datei, ohne einen Download zu starten.
   */
  readonly exportBackup: (wanted?: () => boolean) => Promise<boolean>;
  /** Erstellt die Verbundsicherung ohne Download; `null` nach einem Fehlschlag, den der Bereich als Speichermeldung zeigt. */
  readonly prepareVerbund: (verbundId: VerbundId) => Promise<PreparedBackup | null>;
  readonly saveBackup: (prepared: PreparedBackup) => void;
} {
  const workspace = useWorkspace();
  const [exporting, setExporting] = useState(false);
  const download = async (result: Promise<WorkspaceResult<string>>, prefix: string, wanted: () => boolean = () => true): Promise<boolean> => {
    setExporting(true);
    const exported = await result;
    setExporting(false);
    if (!wanted()) return false;
    if (exported.ok) save({ text: exported.value, filename: backupFilename(prefix) });
    return exported.ok;
  };
  const prepareVerbund = async (verbundId: VerbundId): Promise<PreparedBackup | null> => {
    setExporting(true);
    const exported = await workspace.exportVerbundBackup(verbundId);
    setExporting(false);
    return exported.ok ? { text: exported.value, filename: backupFilename('informationsverbund') } : null;
  };
  return {
    exporting,
    exportBackup: (wanted) => download(workspace.exportBackup(), 'informationsverbuende', wanted),
    prepareVerbund,
    saveBackup: save,
  };
}

function NoticeText({ role, title, text, attempt }: Readonly<{ role: 'status' | 'alert'; title: string; text: string; attempt: number }>) {
  // Alternierendes Wurzelelement plus Versuch als Schlüssel: Jede Wiederholung
  // ersetzt den Alert-Knoten (erneute Ansage), auch bei gebündeltem
  // Zählersprung um zwei, während Eintrag und Button stabil bleiben.
  const Root = attempt % 2 === 0 ? 'section' : 'div';
  return (
    <Root key={attempt} role={role} className="min-w-0">
      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{text}</p>
    </Root>
  );
}

/** Benannte Speichermeldungen; jede trägt ihre Handlung. */
export function WorkspaceNotices({ refreshOnConflict = false }: Readonly<{ refreshOnConflict?: boolean }> = {}) {
  const { notices, reload, status } = useWorkspace();
  const { exporting, exportBackup } = useBackupExport();
  if (notices.length === 0) return null;
  return (
    <ul aria-label="Speichermeldungen" className="space-y-2">
      {notices.map(({ notice, attempt }) => {
        const { title, text, action } = NOTICE_TEXT[notice];
        const refreshing = notice === 'conflict' && refreshOnConflict;
        return (
          <li
            key={notice}
            data-notice={notice}
            className="flex flex-col gap-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface-base)] p-4 sm:flex-row sm:items-start sm:justify-between"
          >
            {/* Nur der Text wird bei Wiederholung ersetzt (erneute Ansage); Eintrag und Button bleiben stabil, Fokus geht nicht verloren. */}
            <NoticeText attempt={attempt} role={notice === 'quota-warning' ? 'status' : 'alert'} title={title}
              text={refreshing ? 'Ein anderer Tab hat die Zuordnung inzwischen geändert. Der aktuelle Stand wird geladen. Prüfen Sie Ihre Auswahl erneut.' : text} />
            {action === 'export' ? (
              <Button variant="secondary" className="min-h-touch shrink-0 desktop:min-h-0" onClick={() => void exportBackup()} disabled={exporting || (status !== 'ready' && notice !== 'migration-failed')}>
                Sicherung exportieren
              </Button>
            ) : !refreshing && (
              <Button variant="secondary" className="min-h-touch shrink-0 desktop:min-h-0" onClick={reload}>
                Neu laden
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
