import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { buildStationUrl } from '@/app/routes';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { IconDownload } from '@/components/icons';
import { deriveSspProcessProtection, processProtectionFailure } from '@/domain/sspProcessProtection';
import { deriveProcessIdentities } from '@/domain/sspProcessIdentity';
import { targetCoverage } from '@/domain/sspTargetObjects';
import { missingSspStructure } from '@/domain/sspRequirements';
import { editLocked, reviewLocked } from '@/domain/workspaceCatalogPin';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';
import { DESKTOP_QUERY } from '@/hooks/breakpointQueries';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { VerbundView, WorkspaceDocumentView } from '@/state/workspaceVerbundView';
import { EditorPanel, EditorToolbar } from '@/features/workspace/EditorFrame';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { CatalogPinNotice } from '@/features/workspace/CatalogPinNotice';
import { ReferenceEdges } from '@/features/workspace/ReferenceEdges';
import { ReviewSection } from '@/features/workspace/review/ReviewSection';
import { PackageActions } from '@/features/workspace/profile/PackagePanel';
import { SECTION_LABEL } from '@/features/workspace/profile/ProfileMarks';
import { targetKey, useImportTargets } from '@/features/workspace/profile/useImportTargets';
import {
  BaselineSection, CharacteristicsSection, ControlImplementationSection, ImplementationSection, MetadataSection,
} from '@/features/workspace/ssp/SspFormSections';
import { openProcessStructure, SspProcessSection } from '@/features/workspace/ssp/SspProcessSection';
import { SspDocumentContent } from '@/features/workspace/ssp/SspDocumentContent';
import { useBaselineControls } from '@/features/workspace/ssp/useBaselineControls';
import { useScopeSsps, type ScopeSsps } from '@/features/workspace/ssp/useScopeSsps';
import { useSspEditor, type SspEditorMessage } from '@/features/workspace/ssp/useSspEditor';

const MESSAGES: Readonly<Record<SspEditorMessage, string>> = {
  'target-form-pending': 'Bitte die offenen Schutzbedarfseingaben zuerst übernehmen oder zurücksetzen.',
  'target-invalid': 'Die Projektregeln für Zielobjekte und Prozesse sind nicht erfüllt. Quelle und Backup bleiben erhalten.',
  'target-delete-blocked': 'Das Zielobjekt bleibt gespeichert: Verwendungen oder Bindungen haben sich geändert. Bestand neu prüfen.',
  'saved-as-draft': 'Die technische Prüfung ist unvollständig. Das SSP ist als Entwurf gespeichert.',
  'save-failed': 'Das SSP wurde nicht gespeichert.',
  'export-failed': 'Der Export wurde abgelehnt; das Schema oder die Referenzprüfung ist nicht bestanden.',
  'delete-failed': 'Das SSP wurde nicht gelöscht.',
  'component-unresolved': 'Nicht gespeichert: Eine component-uuid zeigt auf keine Komponente.',
  'component-referenced': 'Die Komponente bleibt: Eine Umsetzungsaussage verweist auf sie.',
  'patch-failed': 'Die Änderung passt nicht zur Struktur des Dokuments und wurde nicht übernommen.',
  'catalog-locked': 'Der gebundene Katalogstand gibt das Speichern nicht frei; das SSP wurde nicht gespeichert.',
  'adopt-scope-moved': 'Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund, der nicht mehr dem Anwendungsbereich dieses Verbunds angehört. Den Prozess entfernen oder die Zuordnung prüfen; der Arbeitsstand bleibt erhalten.',
  'adopt-scope-unproven': 'Nicht gespeichert: Die Herkunft eines übernommenen Prozesses ist nicht vermerkt. Den Prozess entfernen und erneut übernehmen; der Arbeitsstand bleibt erhalten.',
  'adopt-scope-unreadable': 'Nicht gespeichert: Die Bereichszuordnung übernommener Prozesse ließ sich nicht lesen; der Arbeitsstand bleibt erhalten.',
};

/** Ein gescheitertes oder laufendes Hintergrundlesen belegt den angezeigten Identitätsstand nicht. */
function readyIdentityNote({ stale, refreshing }: Readonly<{ stale: boolean; refreshing: boolean }>): string | undefined {
  if (stale) return 'Identitätsprüfung nicht aktuell: Die SSPs des Anwendungsbereichs ließen sich nicht erneut lesen.';
  return refreshing ? 'Identitätsprüfung im Anwendungsbereich wird aktualisiert…' : undefined;
}

const IDENTITY_NOTES: Partial<Record<ScopeSsps['status'], string>> = {
  loading: 'Identitätsprüfung im Anwendungsbereich läuft…',
  failed: 'Identitätsprüfung im Anwendungsbereich nicht verfügbar.',
};

function OpenStructure({ missing, processItems, identityNote }: Readonly<{
  missing: readonly string[];
  processItems: ReturnType<typeof openProcessStructure>;
  /** Solange die Identitätsprüfung fehlt, ist „keine offene Struktur“ nicht belegt. */
  identityNote?: string;
}>) {
  const count = missing.length + processItems.length;
  return (
    <section aria-label="Offene Struktur" className="space-y-2">
      <h2 className={`${SECTION_LABEL} flex justify-between gap-2`}>
        <span>Offene Struktur</span>
        {!identityNote && <span className="tabular-nums">{count}</span>}
      </h2>
      {identityNote && <p className="text-sm text-[var(--color-text-secondary)]">{identityNote}</p>}
      {count === 0
        ? !identityNote && <p className="text-sm text-[var(--color-text-secondary)]">Keine offene Struktur.</p>
        : (
          <ul className="divide-y divide-[var(--color-border-subtle)]">
            {missing.map((path) => <li key={path} className="break-all py-1.5 font-mono text-xs text-[var(--color-text-primary)]">{path}</li>)}
            {processItems.map(({ key, text }) => <li key={key} className="break-words py-1.5 text-sm text-[var(--color-text-primary)]">{text}</li>)}
          </ul>
        )}
    </section>
  );
}

/**
 * Bearbeitungsansicht eines SSP auf der Dokumentroute: Metadaten, Baseline,
 * Systemmerkmale, Systemimplementierung und Anforderungsliste, offene
 * Pflichtstruktur, Speichern und Export, darunter lesende Ansicht, Referenzen
 * und Prüfspur. Der Seitentitel bleibt fest;
 * kein Dokumentwert erreicht Route, Titel oder Verlauf.
 */
export function SspEditorPage({ view, document }: Readonly<{ view: VerbundView; document: WorkspaceDocumentView }>) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const localId = document.localId as LocalId;
  const { verbundId, name: verbundName } = view.verbund;
  const scopeSsps = useScopeSsps(verbundId as VerbundId, localId);
  const { origins: readOrigins, loadOrigins } = scopeSsps;
  const origins = useMemo(() => ({ read: readOrigins, load: loadOrigins }), [readOrigins, loadOrigins]);
  const editor = useSspEditor(localId, scopeSsps.beginAdoption, origins);
  const options = useImportTargets(view);
  const controls = useBaselineControls(view.verbund.verbundId as VerbundId, editor.baseline, document.catalogPin);
  const [confirming, setConfirming] = useState(false);
  const navigate = useNavigate();
  const protection = useMemo(() => deriveSspProcessProtection(editor.working), [editor.working]);
  // Das eigene SSP geht mit dem Arbeitsstand ein, die übrigen SSPs des Anwendungsbereichs mit ihrem gespeicherten Stand.
  const identities = useMemo(() => scopeSsps.status === 'ready'
    ? deriveProcessIdentities([...scopeSsps.others, { verbundId, verbundName, localId, source: editor.working }])
    : undefined, [scopeSsps, verbundId, verbundName, localId, editor.working]);

  if (editor.status !== 'ready' || !editor.envelope) {
    return <output className="block p-4 text-sm text-[var(--color-text-secondary)]">{editor.status === 'failed' ? 'Das SSP konnte nicht gelesen werden.' : 'SSP wird geladen…'}</output>;
  }
  const missing = missingSspStructure(editor.working);
  const processItems = openProcessStructure(editor.working, protection, identities);
  const identityNote = scopeSsps.status === 'ready' ? readyIdentityNote(scopeSsps) : IDENTITY_NOTES[scopeSsps.status];
  const state = editor.envelope.documentState === 'draft' || editor.dirty ? 'draft' : 'export-ready';
  const coverage = targetCoverage(editor.working);
  const processFailure = processProtectionFailure(protection);
  const completeProcesses = protection.processes.filter(process => process.context === 'context-complete' && process.cia === 'complete').length;
  const riskTriggers = protection.processes.filter(process => process.riskConsideration === 'required').length;
  const canExport = !processFailure && !editor.targetFailure && editor.envelope.documentState === 'export-ready' && !editor.dirty && !editor.busy && !editor.unadoptedDecision;
  // Schreibschutz durch den Katalogstand: Lesen, Export und Löschen bleiben, Bearbeiten und Prüfen nicht.
  const locked = editLocked(document.catalogPin) || editor.targetLocked;
  const save = () => { void editor.save(); };
  const exportDocument = () => { void editor.exportDocument(); };

  return (
    <div className="flex flex-col md:h-full desktop:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <EditorToolbar view={view} document={document} station="ssp" backLabel="SSP" deleteLabel="SSP löschen…" title={document.title ?? 'SSP'} state={state} desktop={desktop} onDelete={() => setConfirming(true)} />
        <div className="min-h-0 flex-1 space-y-4 p-4 md:overflow-y-auto">
          <WorkspaceNotices />
          <CatalogPinNotice pin={document.catalogPin} busy={editor.busy} onBind={() => { void editor.bindCatalogStand(); }} />
          {editor.message && <output className="block text-sm text-[var(--color-text-primary)]">{MESSAGES[editor.message]}</output>}
          <section aria-label="Schutzbedarfsabdeckung" className="space-y-1 text-sm text-[var(--color-text-secondary)]">
            <p>{editor.envelope.documentState === 'export-ready' && !editor.dirty && !editor.targetFailure && !processFailure ? 'Technisch gültig' : 'Technische Gültigkeit noch nicht bestätigt'}</p>
            <p className="tabular-nums">{`Objektbewertung (bisher): ${coverage.assessed} von ${coverage.total} Objekten bewertet`}</p>
            {protection.processes.length === 0
              ? <p>Prozess-Schutzbedarf offen</p>
              : <p className="tabular-nums">{`Prozess-Schutzbedarf: ${completeProcesses} von ${protection.processes.length} Prozessen vollständig`}
                {riskTriggers > 0 && ` · ${riskTriggers} ${riskTriggers === 1 ? 'Anlass' : 'Anlässe'} zur Risikobetrachtung`}</p>}
            {processFailure && <p role="alert" className="text-[var(--color-danger-text)]">Speichern und validierter Export sind gesperrt. Prozessangaben und GS++-Zuordnungen prüfen.</p>}
            {coverage.value === 'incomplete' && <p>Arbeitsstand mit offenen Bewertungen. Die Abdeckung beschreibt ausschließlich die erfassten Objekte.</p>}
            {editor.targetFailure && <output className="block">Projektregelbefund: <span className="font-mono text-xs">{editor.targetFailure.code} · {editor.targetFailure.path}</span>. {editor.targetLocked
              ? 'Semantische Änderungen und validierter Export sind gesperrt.'
              : 'Speichern und validierter Export sind gesperrt, bis jeder Prozess höchstens eine gültige Priorität trägt.'}</output>}
            <Button variant="ghost" size="sm" className="min-h-touch desktop:min-h-0" onClick={editor.exportPreserved}>Ungeprüften Erhaltungs-Export herunterladen</Button>
          </section>
          {!desktop && <OpenStructure missing={missing} processItems={processItems} identityNote={identityNote} />}
          <fieldset disabled={locked} className="min-w-0 space-y-4">
            <MetadataSection editor={editor} />
            <BaselineSection editor={editor} options={options} />
            <CharacteristicsSection editor={editor} />
            <SspProcessSection editor={editor} protection={protection} scope={scopeSsps} identities={identities} verbundName={verbundName}
              decisionLock={reviewLocked(document.catalogPin) ? 'Schreibsperre: Der Katalogstand gibt Freigaben und Rücknahmen nicht frei.' : undefined} />
            <ImplementationSection editor={editor} />
            {/* Ein Baseline-Wechsel setzt die offene Anforderungswahl zurück. */}
            <ControlImplementationSection key={editor.baseline ? targetKey(editor.baseline) : 'ohne-baseline'} editor={editor} controls={controls} />
          </fieldset>
          <SspDocumentContent key={`${localId}:${editor.envelope.savedAt}`} localId={localId} />
          <ReferenceEdges view={view} document={document} />
          <ReviewSection localId={localId} locked={reviewLocked(document.catalogPin)} documentSavedAt={editor.envelope.savedAt} editorDirty={editor.dirty} onDocumentAdopted={editor.adopt} />
        </div>
        {!desktop && (
          <div className="sticky bottom-0 z-10 grid shrink-0 grid-cols-2 gap-2 border-t border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-3 pb-safe shadow-footer">
            <Button variant="secondary" icon={IconDownload} className="min-h-touch" disabled={!canExport} onClick={exportDocument}>Export</Button>
            <Button className="min-h-touch" disabled={editor.busy || locked || processFailure !== undefined} onClick={save}>Speichern</Button>
          </div>
        )}
      </div>
      {desktop && (
        <EditorPanel label="Speichern und Export" footer={<PackageActions saveState={editor.saveState} dirty={editor.dirty} canExport={canExport} busy={editor.busy || locked || processFailure !== undefined} onSave={save} onExport={exportDocument} />}>
          <OpenStructure missing={missing} processItems={processItems} identityNote={identityNote} />
        </EditorPanel>
      )}
      <ConfirmDialog
        open={confirming}
        title="SSP endgültig löschen?"
        confirmLabel="Endgültig löschen"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void editor.remove().then((removed) => { if (removed) void navigate(buildStationUrl(view.verbund.verbundId, 'ssp')); });
        }}
      >
        Das SSP, sein Entwurf und seine Bindungen werden aus diesem Browser gelöscht. Verweise anderer Dokumente auf dieses SSP verlieren ihr Ziel.
      </ConfirmDialog>
    </div>
  );
}
