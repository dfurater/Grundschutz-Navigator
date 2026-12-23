import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router';
import { buildWorkspaceDocumentUrl } from '@/app/routes';
import { Button } from '@/components/Button';
import { CLASS_2_IMPORT_LIMITS, createClass2ByteLimitDiagnostic } from '@/domain/oscalImportContract';
import {
  toProfileMetadataRequiredField,
  type OscalDiagnosticStage,
  type ProfileMetadataRequiredField,
} from '@/domain/oscalDiagnostics';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';

type Rejection = {
  readonly stage: OscalDiagnosticStage;
  readonly code: string;
  /** Nur die allowlist-geprüfte Feldkennung, nie rohe Diagnose-`params`. */
  readonly missingField?: ProfileMetadataRequiredField;
  /** Speicherfehler nach erfolgreicher Dateivalidierung: kein Dateikorrekturhinweis. */
  readonly storage?: boolean;
};

/** Deutsche Feldtexte für die drei Profil-Metadaten-Pflichtfelder (GSPP-778). */
const MISSING_FIELD_TEXT: Readonly<Record<ProfileMetadataRequiredField, string>> = {
  title: 'Titel fehlt. Bitte metadata.title in der Datei ergänzen.',
  version: 'Versionsangabe fehlt. Bitte metadata.version in der Datei ergänzen.',
  'last-modified': 'Änderungsdatum fehlt. Bitte metadata.last-modified in der Datei ergänzen.',
};

/** Dateiaufnahme über das Klasse-2-Importgate. */
export function WorkspaceFileImport({ verbundId, rootType, rejectionCode, label }: Readonly<{
  verbundId: VerbundId;
  rootType: 'profile' | 'system-security-plan' | 'assessment-results';
  rejectionCode: string;
  label: 'Profil' | 'SSP' | 'Prüfergebnisse';
}>) {
  const inputId = useId();
  const statusId = useId();
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  /** Ablehnung steht, Fokus-Restore wartet auf den Commit (Button wieder enabled). */
  const pendingRestore = useRef(false);
  /** Bewusster Fokuswechsel während der laufenden Prüfung, auch nach späterem Blur. */
  const deliberateFocusMove = useRef(false);
  const mounted = useRef(true);
  const cancellation = useRef<AbortController | null>(null);
  const running = useRef(false);
  const navigate = useNavigate();
  const { documents, writable, verbund } = useWorkspace();
  const [importedLocalId, setImportedLocalId] = useState<LocalId>();
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState<Rejection>();
  useEffect(() => {
    const active = mounted;
    active.current = true;
    const controller = new AbortController();
    cancellation.current = controller;
    return () => { active.current = false; controller.abort(); };
  }, []);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if ((running.current || pendingRestore.current) && target !== button.current && target !== input.current
        && target instanceof HTMLElement && target.tagName !== 'BODY' && target.tagName !== 'HTML') {
        deliberateFocusMove.current = true;
      }
    };
    // eslint-disable-next-line no-restricted-syntax -- Fokuswechsel und Dateiabbruch teilen denselben Effekt/Cleanup (single owner).
    document.addEventListener('focusin', onFocusIn);
    // React verdrahtet onCancel nur für <dialog>; Dateiabbruch nativ hören.
    const fileInput = input.current;
    const onCancel = () => { restoreFocus.current = false; pendingRestore.current = false; deliberateFocusMove.current = false; };
    // eslint-disable-next-line no-restricted-syntax -- siehe oben, derselbe Effekt.
    fileInput?.addEventListener('cancel', onCancel);
    return () => {
      // eslint-disable-next-line no-restricted-syntax -- Cleanup des obigen Listeners im selben Effekt.
      document.removeEventListener('focusin', onFocusIn);
      // eslint-disable-next-line no-restricted-syntax -- siehe oben, derselbe Cleanup.
      fileInput?.removeEventListener('cancel', onCancel);
    };
  }, []);
  useEffect(() => {
    if (importedLocalId && verbund?.view?.documents.some(document => document.localId === importedLocalId)) {
      void navigate(buildWorkspaceDocumentUrl(verbundId, importedLocalId));
    }
  }, [importedLocalId, verbund, navigate, verbundId]);

  // Restore erst nach dem Commit: ein rAF im Promise-then kann vor Reacts
  // DOM-Commit laufen, dann ist der Button noch disabled und focus() ein
  // No-op ohne Retry (sporadischer Positivfehler, GSPP-778).
  useEffect(() => {
    if (busy || !rejected || !pendingRestore.current) return;
    pendingRestore.current = false;
    const moved = deliberateFocusMove.current;
    deliberateFocusMove.current = false;
    const active = document.activeElement;
    if (!moved && mounted.current && button.current?.isConnected && !button.current.disabled
      && (active?.tagName === 'BODY' || active === button.current || active === input.current)) {
      button.current.focus();
    }
  }, [busy, rejected]);

  const admit = async (file: File): Promise<Rejection | null> => {
    if (file.size > CLASS_2_IMPORT_LIMITS.maxBytes) return createClass2ByteLimitDiagnostic();
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!mounted.current) return null;
    const { importClass2OscalDocument } = await import('@/adapters/oscalImportGate');
    const imported = await importClass2OscalDocument(bytes, { trustClass: 'class-2-local-user' });
    if (!imported.ok) {
      const { stage, code } = imported.diagnostic;
      const missingField = rootType === 'profile' ? toProfileMetadataRequiredField(imported.diagnostic) : undefined;
      return missingField === undefined ? { stage, code } : { stage, code, missingField };
    }
    if (imported.document.rootType !== rootType) return { stage: 'root-dispatch', code: rejectionCode };
    if (!mounted.current) return null;
    const added = await documents.addDocument(verbundId, imported.document, 'imported', [], cancellation.current?.signal);
    if (!added.ok) return { stage: added.diagnostic.stage, code: added.diagnostic.code, storage: true };
    if (mounted.current) setImportedLocalId(added.value.localId);
    return null;
  };

  const read = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    // Flag bei jedem read() konsumieren, auch vor dem frühen Return.
    const shouldRestoreFocus = restoreFocus.current;
    restoreFocus.current = false;
    if (!file) { deliberateFocusMove.current = false; return; }
    if (running.current || importedLocalId || !writable) return;
    deliberateFocusMove.current = false;
    running.current = true;
    setBusy(true);
    setRejected(undefined);
    void admit(file)
      .catch((): Rejection => ({ stage: 'resource-limit', code: 'OSCAL_IMPORT_FILE_UNREADABLE' }))
      .then((result) => {
        if (!mounted.current) return;
        running.current = false;
        setBusy(false);
        if (result) {
          // Der Button ist während der Prüfung disabled und verliert dabei den
          // Fokus an <body>. Nur dann zurückholen; ein bewusst gewähltes
          // anderes Element (auch nach dessen Blur) oder Unmount bleibt
          // unangetastet. Ausgeführt wird im Effekt oben, nach dem Commit.
          if (shouldRestoreFocus) pendingRestore.current = true;
          else deliberateFocusMove.current = false;
          setRejected(result);
        } else deliberateFocusMove.current = false;
      });
  };

  let rejectionHint = `Eine gültige OSCAL-${label}-JSON-Datei auswählen.`;
  if (rejected?.code === 'WORKSPACE_VERBUND_NOT_FOUND') rejectionHint = 'Der angezeigte Verbund wurde nicht gefunden. Bitte die Seite neu laden.';
  else if (rejected?.code === 'WORKSPACE_SCHEMA_NEWER') rejectionHint = 'Die Datei wurde nicht gespeichert. Das Speicherschema ist neuer als diese Anwendung; das Schreiben ist gesperrt.';
  else if (rejected?.code === 'WORKSPACE_QUOTA_EXCEEDED') rejectionHint = 'Die Datei wurde nicht gespeichert. Bitte Speicherplatz prüfen und die Auswahl erneut versuchen.';
  else if (rejected?.storage) rejectionHint = 'Die Datei wurde nicht gespeichert. Bitte die Seite neu laden und die Auswahl erneut versuchen.';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input ref={input} id={inputId} aria-label={`${label}-Datei`} type="file" accept="application/json,.json" className="hidden" tabIndex={-1} disabled={!writable || busy || importedLocalId !== undefined} onChange={read} />
      <Button ref={button} variant="secondary" className="min-h-touch desktop:min-h-0" aria-describedby={rejected ? statusId : undefined} disabled={!writable || busy || importedLocalId !== undefined} onClick={() => { restoreFocus.current = true; pendingRestore.current = false; deliberateFocusMove.current = false; input.current?.click(); }}>
        {busy || importedLocalId ? `${label} wird geprüft…` : `${label}-Datei einlesen`}
      </Button>
      {rejected && <p id={statusId} role="alert" className="min-w-0 break-words text-xs text-[var(--color-danger-text)]">Nicht aufgenommen{rejected.missingField ? `: ${MISSING_FIELD_TEXT[rejected.missingField]}` : ':'} <span className="break-all font-mono">{rejected.stage} · {rejected.code}</span>. {rejectionHint}</p>}
    </div>
  );
}
