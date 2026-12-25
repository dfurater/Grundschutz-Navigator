import { useContext, useEffect, useRef, useState } from 'react';
import { Link, UNSAFE_DataRouterContext as DataRouterContext, useLocation, useNavigate, useParams } from 'react-router';
import { PageTitle } from '@/app/PageTitle';
import { PAGE_TITLES } from '@/app/pageTitles';
import { buildScopeOrderUrl, buildScopeUrl, buildVerbundUrl, buildWorkspaceIndexUrl, isLocalIdentity } from '@/app/routes';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { MethodikDecision } from '@/domain/methodikDecision';
import type { ScopeId, ScopeMembershipExpectation, WorkspaceResult, WorkspaceScope, WorkspaceVerbund } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';
import { FOCUS_RING, OriginLabel } from '@/features/workspace/DocumentMarks';
import { ScopeMembershipArea, type OpenMembershipView } from '@/features/workspace/ScopeMembershipViews';
import { relativeTime } from '@/features/workspace/StationCards';
import { NameForm, ROW_BUTTON, SaveFailed, SectionHead } from '@/features/workspace/WorkspaceForms';
import { usePendingWrite } from '@/features/workspace/usePendingWrite';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import { WorkspaceStatePage } from '@/features/workspace/WorkspaceStatePage';
import { PackageLabel } from '@/features/workspace/RequirementPackageState';
import { NEW_SCOPE_DRAFT } from '@/state/workspaceRestore';
import { deletedDecisions } from '@/features/workspace/MethodikDecision';
import { ScopeFoundationsCard } from '@/features/workspace/ScopeFoundationsSummary';
import { ScopeBoundaryArea, ScopeBoundaryCard } from '@/features/workspace/ScopeBoundary';

/** Ansicht „Anwendungsbereich anlegen“ (GSPP-669, Ansicht 7): erst nach bestätigtem Speichern öffnet sich die Übersicht. */
export function ScopeCreateView({ writable, onCancel }: Readonly<{ writable: boolean; onCancel: () => void }>) {
  const { createScope, scopeDrafts, pendingScopeWrite } = useWorkspace();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Ein Ergebnis aus einer bereits verlassenen Ansicht navigiert nicht mehr.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    heading.current?.focus();
    return () => { mounted.current = false; };
  }, []);
  // Eine schon gewählte, angehaltene oder bereits abgeschlossene Navigation behält Vorrang vor dem Öffnen der Übersicht.
  // Der Router-Zustand wird beim Abschluss gelesen, weil React `useNavigation()` und `useLocation()` erst nach dem nächsten Rendern nachführt.
  const router = useContext(DataRouterContext)?.router;
  const { key } = useLocation();
  const shownKey = useRef(key);
  useEffect(() => { shownKey.current = key; }, [key]);
  // Ein angehaltener Bereichswechsel (Autosave, `useShellArea`) meldet `idle` auf der bisherigen Route; nur sein Blocker zeigt ihn an.
  const openScope = (result: WorkspaceResult<WorkspaceScope>) => {
    setFailed(!result.ok);
    if (!result.ok) return;
    const state = router?.state;
    const stays = state === undefined || (
      state.navigation.state === 'idle'
      && state.location.key === shownKey.current
      && [...state.blockers.values()].every((blocker) => blocker.state === 'unblocked')
    );
    if (stays) void navigate(buildScopeUrl(result.value.scopeId));
    // Ohne Weiterleitung schließt die gespeicherte Anlage, damit derselbe Name nicht erneut absendbar bleibt; eine neuere Eingabe bleibt offen.
    else if (!scopeDrafts.has(NEW_SCOPE_DRAFT)) onCancel();
  };
  const busy = usePendingWrite(() => pendingScopeWrite(NEW_SCOPE_DRAFT), openScope);
  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
      <h1 ref={heading} tabIndex={-1} className="type-page-title focus:outline-none">Anwendungsbereich anlegen</h1>
      <WorkspaceNotices />
      <section aria-labelledby="scope-anlegen" className="space-y-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] p-4">
        <h2 id="scope-anlegen" className="sr-only">Name</h2>
        <NameForm
          label="Name des Anwendungsbereichs"
          submitLabel="Anlegen"
          initial={scopeDrafts.get(NEW_SCOPE_DRAFT)}
          disabled={!writable}
          busy={busy}
          onChange={(name) => scopeDrafts.set(NEW_SCOPE_DRAFT, name)}
          onSubmit={async (name) => {
            const result = await createScope(name);
            if (result.ok && scopeDrafts.get(NEW_SCOPE_DRAFT)?.trim() === name) scopeDrafts.delete(NEW_SCOPE_DRAFT);
            if (mounted.current) openScope(result);
            return result.ok;
          }}
          onCancel={() => {
            scopeDrafts.delete(NEW_SCOPE_DRAFT);
            onCancel();
          }}
        />
        {failed && <SaveFailed />}
      </section>
    </div>
  );
}

/** Kopf des Anwendungsbereichs (GSPP-669, Ansichten 3 und 8): Name, Umbenennen, Herkunft und Speicherstand. */
function ScopeHeader({ scope, members, now }: Readonly<{ scope: WorkspaceScope; members: readonly WorkspaceVerbund[]; now: number }>) {
  // Eine offene Umbenennung überdauert Routen- und Bereichswechsel (`scopeDrafts` im Provider).
  const { writable, renameScope, deleteScope, listMethodikDecisions, scopeDrafts, pendingScopeWrite } = useWorkspace();
  const router = useContext(DataRouterContext)?.router;
  const { key } = useLocation();
  const navigate = useNavigate();
  const [deletion, setDeletion] = useState<{ scopeId: ScopeId; name: string; expected: ScopeMembershipExpectation; decisions: readonly MethodikDecision[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const memberCount = deletion?.expected.verbuende.length ?? 0;
  const [renaming, setRenaming] = useState(() => scopeDrafts.has(scope.scopeId));
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  // Ansichtswechsel setzt den Fokus auf die Seitenüberschrift.
  const { state: locationState } = useLocation();
  useEffect(() => {
    if (locationState?.focusItem) document.getElementById(`edit-${locationState.focusItem}`)?.focus();
    else if (locationState?.focusFoundations !== true) heading.current?.focus();
  }, [scope.scopeId, locationState]);
  useEffect(() => {
    if (renaming || !restoreFocus.current) return;
    restoreFocus.current = false;
    renameButton.current?.focus();
  }, [renaming]);
  const stopRenaming = () => {
    scopeDrafts.delete(scope.scopeId);
    restoreFocus.current = true;
    setFailed(false);
    setRenaming(false);
  };
  // Die abgeschlossene Umbenennung hat den Entwurf entfernt, wenn nicht weitergetippt wurde; dann schließt das Formular.
  const busy = usePendingWrite(() => pendingScopeWrite(scope.scopeId), (result) => {
    setFailed(!result.ok);
    if (result.ok && !scopeDrafts.has(scope.scopeId)) {
      restoreFocus.current = true;
      setRenaming(false);
    }
  });
  // `ScopeHeader` trägt `key={scopeId}`: Eine verspätete Lesung trifft nach einem Bereichswechsel keine Ansicht mehr.
  // Der Vergleichsstand steht vor der Lesung fest: Eine danach dokumentierte Entscheidung lässt die Löschung als Konflikt scheitern.
  const reading = useRef(false);
  const [unreadable, setUnreadable] = useState(false);
  const openDeletion = async () => {
    if (reading.current) return;
    reading.current = true;
    const next = { scopeId: scope.scopeId, name: scope.name, expected: { scopeSavedAt: scope.savedAt, verbuende: members.map(({ verbundId, savedAt }) => ({ verbundId, savedAt })) } };
    const decisions = await listMethodikDecisions(scope.scopeId);
    reading.current = false;
    setUnreadable(!decisions.ok);
    if (decisions.ok) setDeletion({ ...next, decisions: decisions.value });
  };
  const confirmDelete = async () => {
    if (!deletion || deleting || !writable) return;
    setDeleting(true);
    const result = await deleteScope(deletion.scopeId, deletion.expected, 'delete-scope');
    setDeletion(null);
    setDeleting(false);
    const state = router?.state;
    if (result.ok && (state === undefined || (
      state.location.key === key && state.navigation.state === 'idle'
      && [...state.blockers.values()].every(blocker => blocker.state === 'unblocked')
    ))) {
      void navigate(buildWorkspaceIndexUrl(), { replace: true, state: { scopeDeleted: true } });
    }
  };
  return (
    <header className="space-y-3 border-b border-[var(--color-border-default)] pb-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">Anwendungsbereich</p>
          <h1 ref={heading} tabIndex={-1} className="type-page-title break-words focus:outline-none">{scope.name}</h1>
        </div>
        {!renaming && (
          <div className="flex flex-wrap gap-2">
            <Button ref={renameButton} variant="secondary" className="min-h-touch desktop:min-h-0" disabled={!writable} onClick={() => {
              if (!scopeDrafts.has(scope.scopeId)) scopeDrafts.set(scope.scopeId, scope.name);
              setRenaming(true);
            }}>
              Umbenennen
            </Button>
            <Button variant="danger" className="min-h-touch desktop:min-h-0" disabled={!writable} onClick={() => void openDeletion()}>
              Löschen…
            </Button>
          </div>
        )}
      </div>
      {renaming && (
        <div className="space-y-2">
          <NameForm
            label="Neuer Name"
            submitLabel="Speichern"
            initial={scopeDrafts.get(scope.scopeId) ?? scope.name}
            disabled={!writable}
            busy={busy}
            onChange={(name) => scopeDrafts.set(scope.scopeId, name)}
            onSubmit={async (name) => {
              // Der Vergleichsstand ist der angezeigte: Hat ein anderer Tab inzwischen geschrieben, scheitert das Speichern als Konflikt.
              const result = await renameScope(scope.scopeId, name, scope.savedAt);
              setFailed(!result.ok);
              // Wurde während des Speicherns weitergetippt, bleibt das Formular mit dieser Eingabe offen.
              if (result.ok && scopeDrafts.get(scope.scopeId)?.trim() === name) stopRenaming();
              return result.ok;
            }}
            onCancel={stopRenaming}
          />
          {failed && <SaveFailed />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <OriginLabel />
        <span className="text-xs tabular-nums text-[var(--color-text-secondary)]">
          Automatisch gespeichert · {relativeTime(scope.savedAt, now)}
        </span>
      </div>
      {unreadable && <p role="alert" className="text-sm text-[var(--color-danger-text)]">Leitungsentscheidungen nicht lesbar. Nichts gelöscht.</p>}
      <ConfirmDialog
        open={deletion !== null}
        title="Anwendungsbereich löschen?"
        confirmLabel="Endgültig löschen"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeletion(null)}
      >
        <p>„{deletion?.name}“ wird mit seinen gemeinsamen Grundlagen und Entscheidungsvorlagen gelöscht.</p>
        <dl className="mt-3 grid gap-x-3 gap-y-0.5 sm:grid-cols-[auto_1fr] sm:gap-y-2">
          <dt>Werden unzugeordnet</dt>
          <dd className="mb-2 tabular-nums text-[var(--color-text-primary)] sm:mb-0">{memberCount} {memberCount === 1 ? 'Informationsverbund' : 'Informationsverbünde'}</dd>
          {deletion !== null && deletion.decisions.length > 0 && <>
            <dt>Werden gelöscht</dt>
            <dd className="mb-2 tabular-nums text-[var(--color-text-primary)] sm:mb-0">{deletedDecisions(deletion.decisions)}</dd>
          </>}
          <dt>Bleibt erhalten</dt>
          <dd className="text-[var(--color-text-primary)]">Verbünde, Dokumente und Pakete</dd>
        </dl>
      </ConfirmDialog>
    </header>
  );
}

/**
 * Übersicht eines Anwendungsbereichs unter `/informationsverbuende/anwendungsbereiche/:scopeId`.
 * Die Route trägt nur die `scopeId`; der Name steht ausschließlich im Seiteninhalt (ADR-11 §3).
 */
export function ScopeOverviewPage() {
  const { scopeId } = useParams();
  const { status, scopes, scopesFailed, verbuende, writable } = useWorkspace();
  const [now] = useState(Date.now);
  if (!isLocalIdentity(scopeId)) return <WorkspaceStatePage state="scope-not-found" />;
  if (status === 'unavailable' || scopesFailed) return <WorkspaceStatePage state="scope-failed" />;
  if (scopes === null || verbuende === null) return <WorkspaceStatePage state="scope-loading" />;
  const scope = scopes.find((entry) => entry.scopeId === scopeId);
  const members = verbuende.filter((verbund) => verbund.scopeId === scopeId);
  return (
    <ScopeMembershipArea key={scopeId}>
      {(open) => scope ? (
        <ScopeOverviewContent key={scopeId} scope={scope} members={members} now={now} writable={writable} open={open} />
      ) : <WorkspaceStatePage state="scope-not-found" />}
    </ScopeMembershipArea>
  );
}

function ScopeOverviewContent({ scope, members, now, writable, open }: Readonly<{
  scope: WorkspaceScope; members: readonly WorkspaceVerbund[]; now: number; writable: boolean; open: OpenMembershipView;
}>) {
  return (
    <ScopeBoundaryArea scopeId={scope.scopeId} title={<PageTitle title={PAGE_TITLES.scope} />}>
      {(edit, editing) => (<>
          {/* Außerhalb des Desktops fehlt der Kopfzeilenpfad; die Zurückzeile führt in den Arbeitsbereich (Bild 6). */}
          <Link
            to={buildWorkspaceIndexUrl()}
            className={`flex min-h-touch items-center gap-1 border-b border-[var(--color-border-default)] bg-[var(--color-surface-base)] px-4 text-sm font-semibold text-[var(--color-text-primary)] desktop:hidden ${FOCUS_RING} focus-visible:ring-inset focus-visible:ring-offset-0`}
          >
            <span aria-hidden="true">‹</span> Arbeitsbereich
          </Link>
          <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 desktop:px-7 desktop:py-6">
            <ScopeHeader key={scope.scopeId} scope={scope} members={members} now={now} />
            {!editing && <WorkspaceNotices />}
            <div className="grid gap-4 desktop:grid-cols-2">
              <ScopeBoundaryCard scope={scope} writable={writable} onEdit={edit} />
              <ScopeFoundationsCard scope={scope} />
            </div>
            <Link
              to={buildScopeOrderUrl(scope.scopeId)}
              className={`flex min-h-touch items-center justify-between gap-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)] px-4 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] ${FOCUS_RING}`}
            >
              {PAGE_TITLES.scopeOrder} <span aria-hidden="true">→</span>
            </Link>
            <section aria-labelledby="scope-verbuende">
              <SectionHead id="scope-verbuende" title="Informationsverbünde" count={members.length} />
              <div className="rounded-md border border-[var(--color-border-default)] bg-[var(--color-surface-base)]">
                {members.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-[var(--color-text-secondary)]">Keine Informationsverbünde zugeordnet</p>
                ) : (
                  <ul className="divide-y divide-[var(--color-border-subtle)]">
                    {members.map((verbund) => (
                      <li key={verbund.verbundId} className="flex flex-wrap items-center gap-x-4 px-4 py-2">
                        <Link
                          to={buildVerbundUrl(verbund.verbundId)}
                          className={`flex min-h-touch min-w-0 flex-1 basis-48 items-center rounded text-sm font-semibold text-[var(--color-text-primary)] hover:underline desktop:min-h-8 ${FOCUS_RING}`}
                        >
                          <span className="min-w-0 break-words">{verbund.name}</span>
                        </Link>
                        <span className="min-w-0 basis-40 text-sm text-[var(--color-text-primary)]">
                          <PackageLabel verbund={verbund} />
                        </span>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="ghost" disabled={!writable} className={ROW_BUTTON}
                            onClick={(event) => open({ kind: 'move', verbundId: verbund.verbundId }, event.currentTarget)}>Zuordnung ändern…</Button>
                          <Button variant="ghost" disabled={!writable} className={ROW_BUTTON}
                            onClick={(event) => open({ kind: 'move', verbundId: verbund.verbundId, remove: true }, event.currentTarget)}>Zuordnung aufheben…</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondary" disabled={!writable} className={ROW_BUTTON}
                  onClick={(event) => open({ kind: 'assign', scope }, event.currentTarget)}>Vorhandene zuordnen</Button>
                <Button variant="secondary" disabled={!writable} className={ROW_BUTTON}
                  onClick={(event) => open({ kind: 'create', scope }, event.currentTarget)}>Informationsverbund hier anlegen</Button>
              </div>
            </section>
          </div>
      </>)}
    </ScopeBoundaryArea>
  );
}
