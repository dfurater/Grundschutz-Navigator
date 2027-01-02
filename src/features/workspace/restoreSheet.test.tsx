// Gemeinsamer Sicherungs- und Restoreablauf der Übersicht (GSPP-677).
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { FoundationDraft } from '@/domain/scopeFoundations';
import { scopeBoundaryInput } from '@/domain/scopeBoundary';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/app/AppShell';
import { buildWorkspaceIndexUrl } from '@/app/routes';
import type { LocalId, ScopeId, VerbundId, WorkspaceRestorePreview, WorkspaceScope, WorkspaceVerbund, WorkspaceVerbundRestorePreview } from '@/domain/workspaceModel';
import { useWorkspace } from '@/hooks/useWorkspace';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider, type WorkspaceContextValue } from '@/state/WorkspaceContext';
import type { WorkspacePort } from '@/state/workspaceVerbundView';
import { NEW_SCOPE_DRAFT } from '@/state/workspaceRestore';
import { SCOPE, VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { EMPTY_CATALOG_STATE, mainLandmark as main } from '@/test/renderWorkspaceArea';
import { renderAppShell } from '@/test/renderAppShell';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
const downloads = vi.hoisted(() => [] as string[]);
vi.mock('@/adapters/browserDownload', () => ({ downloadBlob: (_blob: Blob, filename: string) => { downloads.push(filename); } }));

const OTHER: WorkspaceVerbund = { ...VERBUND, verbundId: '8b2e1d3f-6c4a-4d7e-9f0a-1b2c3d4e5f60' as VerbundId, name: 'Anderer Verbund' };
const counts = (file: number, target: number) => ({ file, target });
const TODAY = new Date().toISOString().slice(0, 10);

function verbundPreview(existing = true, scope: WorkspaceVerbundRestorePreview['scope'] = { kind: 'none' }): WorkspaceVerbundRestorePreview {
  return {
    kind: 'verbund', verbundId: VERBUND.verbundId, name: VERBUND.name, existingVerbund: existing ? VERBUND : null, scope,
    backup: { format: 'gspp-workspace-verbund', storageSchemaVersion: 4, verbuende: [VERBUND], documents: [], drafts: [], bindings: [], reviewTrail: [], reviewBaseline: [] },
    target: { databaseId: 'db', storageSchemaVersion: 4, nativeDatabaseVersion: 40, verbundSavedAt: existing ? VERBUND.savedAt : null, documents: [], scope: null },
    counts: { verbuende: counts(1, 1), documents: counts(5, existing ? 4 : 0), drafts: counts(3, existing ? 2 : 0), bindings: counts(0, 0), reviewTrail: counts(0, 0), reviewBaseline: counts(0, 0) },
  } as WorkspaceVerbundRestorePreview;
}

const workspacePreview = {
  kind: 'workspace',
  backup: { format: 'gspp-workspace', methodikScopes: [], methodikDecisions: [], storageSchemaVersion: 4, verbuende: [VERBUND], documents: [], drafts: [], bindings: [], reviewTrail: [], reviewBaseline: [], workspaceMeta: [{ id: 'workspace', databaseId: 'db', storageSchemaVersion: 4, createdAt: VERBUND.createdAt, savedAt: VERBUND.savedAt }] },
  target: { databaseId: 'db', storageSchemaVersion: 4, savedAt: VERBUND.savedAt },
  counts: { verbuende: counts(1, 2), documents: counts(0, 3), drafts: counts(0, 1), bindings: counts(0, 0), reviewTrail: counts(0, 0), reviewBaseline: counts(0, 0), workspaceMeta: counts(1, 1), methodikScopes: counts(0, 0), methodikDecisions: counts(0, 0) },
} as unknown as WorkspaceRestorePreview;

let workspace: WorkspaceContextValue;
function Probe({ capture }: Readonly<{ capture: (value: WorkspaceContextValue) => void }>) { capture(useWorkspace()); return null; }

function renderWith(port: WorkspacePort) {
  return renderAppShell([buildWorkspaceIndexUrl()], {
    shell: () => (
      <CatalogContext.Provider value={EMPTY_CATALOG_STATE}>
        <WorkspaceProvider open={() => ok(port)}><Probe capture={(value) => { workspace = value; }} /><AppShell /></WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
}

async function choose(file: File = new File(['{}'], 'sicherung.json', { type: 'application/json' })) {
  // Der erste Aufruf lädt die Seite nach; auf langsamen Rechnern dauert das länger als die übliche Sekunde.
  const entry = await screen.findByRole('button', { name: 'Sicherung wiederherstellen…' }, { timeout: 4000 });
  await waitFor(() => expect(entry).toBeEnabled());
  fireEvent.change(screen.getAllByLabelText('Sicherungsdatei')[0], { target: { files: [file] } });
  return within(main());
}

/** Die Wirkung einer Ersetzung steht vor der Tabelle, damit sie vor der Bestätigung gelesen wird. */
function expectWarningBeforeTable(sheet: ReturnType<typeof within>, text: string) {
  const table = sheet.getByRole('table');
  expect(sheet.getByText(text).compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(table).getByRole('columnheader', { name: 'Heute · wird ersetzt' })).toBeInTheDocument();
}

describe('Sicherung wiederherstellen', () => {
  it('stellt einen vorhandenen Verbund mit genau der gelesenen Vorschau wieder her und meldet das Ergebnis', async () => {
    downloads.length = 0;
    const preview = verbundPreview();
    const restoreVerbundBackup = vi.fn(() => ok(undefined));
    renderWith(fakePort({ listVerbuende: () => ok([VERBUND, OTHER]), previewRestore: () => ok(preview), restoreVerbundBackup }));
    const sheet = await choose();
    const focusedHeading = await sheet.findByRole('heading', { level: 1, name: 'Sicherung wiederherstellen' });
    // Der Fokus folgt im passiven Effekt nach dem Commit.
    await waitFor(() => expect(focusedHeading).toHaveFocus());
    expect(document.title).not.toContain(VERBUND.name);
    expect(await sheet.findByText('Verbundsicherung')).toBeInTheDocument();
    expect(sheet.getByText(`Verbund „${VERBUND.name}“`)).toBeInTheDocument();
    expect(sheet.getByText('1 · bleiben unverändert')).toBeInTheDocument();
    expectWarningBeforeTable(sheet, `Ersetzt „${VERBUND.name}“ mit 4 Dokumenten und 2 gespeicherten Entwürfen.`);

    fireEvent.click(sheet.getByRole('button', { name: `Vorher sichern: ${VERBUND.name}` }));
    expect((await sheet.findByText('Download gestartet')).tagName).toBe('OUTPUT');
    expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]);

    const confirm = sheet.getByRole('button', { name: `„${VERBUND.name}“ ersetzen` });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    const heading = await within(main()).findByRole('heading', { level: 1, name: 'Arbeitsbereich' });
    expect(restoreVerbundBackup).toHaveBeenCalledExactlyOnceWith(preview);
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getAllByRole('status').some((entry) => entry.textContent?.startsWith(`Wiederhergestellt: „${VERBUND.name}“ · 5 Dokumente · 3 Entwürfe`))).toBe(true);
    expect(screen.getByRole('link', { name: VERBUND.name }).closest('li')).toHaveAttribute('data-restored', 'true');
    expect(screen.getByRole('link', { name: OTHER.name }).closest('li')).not.toHaveAttribute('data-restored');
  });

  it('legt einen fehlenden Verbund mit Primary an und bietet keine Vorabsicherung', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(false)) }));
    const sheet = await choose();
    expect(await sheet.findByText('Fehlt · wird neu angelegt')).toBeInTheDocument();
    expect(sheet.getByRole('columnheader', { name: 'Heute' })).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: `„${VERBUND.name}“ wiederherstellen` })).toBeEnabled();
    expect(sheet.queryByRole('button', { name: /^Vorher sichern/ })).not.toBeInTheDocument();
  });

  it('beschriftet den Gesamt-Restore mit dem Umfang und sichert vorher den gesamten Bestand', async () => {
    downloads.length = 0;
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview) }));
    const sheet = await choose();
    expect(await sheet.findByText('Gesamter lokaler Bestand')).toBeInTheDocument();
    expectWarningBeforeTable(sheet, 'Ersetzt alle 2 Informationsverbünde mit 3 Dokumenten und 1 gespeicherten Entwurf.');
    expect(sheet.getByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeEnabled();
    fireEvent.click(sheet.getByRole('button', { name: 'Vorher sichern: gesamter Bestand' }));
    await waitFor(() => expect(downloads).toEqual([`informationsverbuende-sicherung-${TODAY}.json`]));
  });

  it('zeigt vor dem Gesamt-Restore den Verlust der Entscheidungen bei einer Altsicherung', async () => {
    const preview = { ...workspacePreview, counts: { ...workspacePreview.counts, methodikScopes: counts(0, 1), methodikDecisions: counts(0, 3) } };
    renderWith(fakePort({ previewRestore: () => ok(preview) }));
    const sheet = await choose();
    const row = await sheet.findByRole('row', { name: /Entscheidungen der Leitung/ });
    expect(within(row).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '3']);
    expect(sheet.getByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeEnabled();
  });

  it('zeigt einen Anwendungsbereich ohne Verbünde als bestehenden Zielbestand an', async () => {
    const preview = { ...workspacePreview, counts: { ...workspacePreview.counts, verbuende: counts(1, 0), methodikScopes: counts(0, 1) } };
    renderWith(fakePort({ previewRestore: () => ok(preview) }));
    const sheet = await choose();
    expect(await sheet.findByRole('rowheader', { name: 'Anwendungsbereiche' })).toBeInTheDocument();
    expectWarningBeforeTable(sheet, 'Ersetzt den gesamten Bestand einschließlich 1 Anwendungsbereich.');
    expect(sheet.getByRole('button', { name: 'Vorher sichern: gesamter Bestand' })).toBeEnabled();
    expect(sheet.getByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeEnabled();
  });

  it('stellt eine Gesamtsicherung in einen leeren Bestand wieder her, ohne eine Ersetzung anzukündigen', async () => {
    const empty = { verbuende: counts(1, 0), documents: counts(5, 0), drafts: counts(2, 0) };
    const preview = { ...workspacePreview, counts: { ...workspacePreview.counts, ...empty } };
    const restoreBackup = vi.fn(() => fail('WORKSPACE_QUOTA_EXCEEDED'));
    renderWith(fakePort({ listVerbuende: () => ok([]), previewRestore: () => ok(preview), restoreBackup }));
    const sheet = await choose();
    expect(await sheet.findByText('Der lokale Bestand ist leer. Nichts wird ersetzt.')).toBeInTheDocument();
    expect(sheet.getByRole('columnheader', { name: 'Heute' })).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /ersetzen$|^Vorher sichern/ })).not.toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Gesamten Bestand wiederherstellen' }));
    expect(await sheet.findByRole('button', { name: 'Erneut versuchen: Gesamten Bestand wiederherstellen' })).toBeEnabled();
    expect(restoreBackup).toHaveBeenCalledExactlyOnceWith(preview);
  });

  it.each([
    ['WORKSPACE_BACKUP_INVALID', 'Datei abgelehnt', 'Die Datei ist keine Sicherung, die diese Version wiederherstellen kann.'],
    ['WORKSPACE_BACKUP_WORKER_FAILURE', 'Prüfung abgebrochen', 'Die Datei wurde nicht geprüft.'],
    ['WORKSPACE_BACKUP_CONFLICT', 'Kollision', 'Dokumente der Datei gehören zu einem anderen Verbund in diesem Browser. Nichts wird überschrieben.'],
  ])('zeigt %s als feste Meldung ohne Restoreaktion', async (code, title, text) => {
    renderWith(fakePort({ previewRestore: () => fail(code) }));
    const sheet = await choose();
    const message = (await sheet.findByText(title)).closest('[role="alert"]');
    expect(message).toHaveTextContent(text);
    expect(sheet.queryByRole('button', { name: /(?:ersetzen|wiederherstellen)$/ })).not.toBeInTheDocument();
  });

  it('klärt nur Eingaben des Zielverbunds und liest die Vorschau danach neu', async () => {
    const previewRestore = vi.fn(() => ok(verbundPreview()));
    renderWith(fakePort({ listVerbuende: () => ok([VERBUND, OTHER]), previewRestore }));
    await screen.findByRole('link', { name: OTHER.name });
    workspace.renameDrafts.set(VERBUND.verbundId, 'Neuer Name');
    workspace.renameDrafts.set(OTHER.verbundId, 'Anderer Entwurf');
    const sheet = await choose();
    expect(await sheet.findByRole('heading', { name: /Offene Eingaben · 1/ })).toBeInTheDocument();
    expect(sheet.getByText(/„Lesbarer Verbund“ → „Neuer Name“/)).toBeInTheDocument();
    expect(sheet.getByText('Wartet auf 1 offene Eingabe')).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Verwerfen' }));
    expect(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` })).toBeInTheDocument();
    expect(previewRestore).toHaveBeenCalledTimes(2);
    expect(workspace.renameDrafts.has(VERBUND.verbundId)).toBe(false);
    expect(workspace.renameDrafts.get(OTHER.verbundId)).toBe('Anderer Entwurf');
  });

  it('hält eine nicht gespeicherte Umbenennung offen', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()) }));
    await screen.findByRole('link', { name: VERBUND.name });
    workspace.renameDrafts.set(VERBUND.verbundId, 'Neuer Name');
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: 'Speichern' }));
    expect((await sheet.findByText('Nicht gespeichert')).closest('[role="alert"]')).toHaveTextContent('Die Eingabe bleibt offen.');
    expect(workspace.renameDrafts.get(VERBUND.verbundId)).toBe('Neuer Name');
  });

  it('überschreibt bei einem geänderten Zielbereich nichts und bietet eine neue Vorschau an', async () => {
    const previewRestore = vi.fn(() => ok(verbundPreview()));
    renderWith(fakePort({ previewRestore, restoreVerbundBackup: () => fail('WORKSPACE_SAVE_CONFLICT') }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` }));
    expect((await sheet.findByText('Zielbereich inzwischen geändert')).closest('[role="alert"]')).toHaveTextContent('Nichts wurde überschrieben.');
    fireEvent.click(sheet.getByRole('button', { name: 'Neue Vorschau erstellen' }));
    expect(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` })).toBeInTheDocument();
    expect(previewRestore).toHaveBeenCalledTimes(2);
  });

  it('meldet einen vollen Speicher und lässt den Restore erneut versuchen', async () => {
    const restoreVerbundBackup = vi.fn(() => fail('WORKSPACE_QUOTA_EXCEEDED'));
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), restoreVerbundBackup }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` }));
    expect((await sheet.findByText('Speicher voll')).closest('[role="alert"]')).toHaveTextContent('Die Wiederherstellung wurde nicht gespeichert.');
    fireEvent.click(sheet.getByRole('button', { name: `Erneut versuchen: „${VERBUND.name}“ ersetzen` }));
    await waitFor(() => expect(restoreVerbundBackup).toHaveBeenCalledTimes(2));
  });

  it('nennt nach einer Umbenennung überall den heutigen Verbund als Ziel und den Dateinamen nur im Umfang', async () => {
    const renamed = { ...VERBUND, name: 'Heutiger Name' };
    renderWith(fakePort({ previewRestore: () => ok({ ...verbundPreview(), existingVerbund: renamed }), restoreVerbundBackup: () => fail('WORKSPACE_QUOTA_EXCEEDED') }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `„${renamed.name}“ ersetzen` }));
    expect(await sheet.findByRole('button', { name: `Erneut versuchen: „${renamed.name}“ ersetzen` })).toBeEnabled();
    expectWarningBeforeTable(sheet, `Ersetzt „${renamed.name}“ mit 4 Dokumenten und 2 gespeicherten Entwürfen.`);
    expect(sheet.getByRole('button', { name: `Vorher sichern: ${renamed.name}` })).toBeEnabled();
    expect(sheet.getByText('Umfang', { selector: 'dt' }).nextElementSibling).toHaveTextContent(`Verbund „${renamed.name}“In der Datei: „${VERBUND.name}“`);
  });

  it('meldet eine gescheiterte Vorabsicherung, statt einen Download anzuzeigen', async () => {
    downloads.length = 0;
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), exportVerbundBackup: () => fail('WORKSPACE_BACKUP_LIMIT_EXCEEDED') }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `Vorher sichern: ${VERBUND.name}` }));
    expect((await sheet.findByText('Sicherung nicht erstellt')).closest('[role="alert"]')).toHaveTextContent('Es wurde keine Datei heruntergeladen.');
    expect(sheet.queryByText('Download gestartet')).not.toBeInTheDocument();
    expect(downloads).toEqual([]);
  });

  it('sperrt die Bestätigung, bis die Vorabsicherung erstellt ist', async () => {
    downloads.length = 0;
    let finish: (value: Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>) => void = () => undefined;
    const exportVerbundBackup = () => new Promise<Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>>((resolve) => { finish = resolve; });
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), exportVerbundBackup }));
    const sheet = await choose();
    const confirm = await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` });
    fireEvent.click(sheet.getByRole('button', { name: `Vorher sichern: ${VERBUND.name}` }));
    await waitFor(() => expect(confirm).toBeDisabled());
    finish({ ok: true, value: '{"format":"gspp-workspace-verbund"}' });
    expect(await sheet.findByText('Download gestartet', { selector: 'output' })).toBeInTheDocument();
    expect(confirm).toBeEnabled();
    expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]);
  });

  it('verwirft das Ergebnis einer Vorabsicherung nach einem Dateiwechsel', async () => {
    let finish: (value: Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>) => void = () => undefined;
    const exportVerbundBackup = () => new Promise<Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>>((resolve) => { finish = resolve; });
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), exportVerbundBackup }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `Vorher sichern: ${VERBUND.name}` }));
    fireEvent.change(screen.getAllByLabelText('Sicherungsdatei')[0], { target: { files: [new File(['{}'], 'neu.json', { type: 'application/json' })] } });
    expect(await sheet.findByText('neu.json')).toBeInTheDocument();
    await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` });
    finish({ ok: true, value: '{}' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sheet.queryByText('Download gestartet')).not.toBeInTheDocument();
  });

  it('liest eine Datei über der Bündelgrenze nicht ein', async () => {
    const previewRestore = vi.fn(() => ok(verbundPreview()));
    const file = new File(['{}'], 'riesig.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: 33_554_433 });
    const read = vi.spyOn(file, 'arrayBuffer');
    renderWith(fakePort({ previewRestore }));
    const sheet = await choose(file);
    expect((await sheet.findByText('Datei abgelehnt')).closest('[role="alert"]')).toHaveTextContent('größer als zulässig');
    expect(read).not.toHaveBeenCalled();
    expect(previewRestore).not.toHaveBeenCalled();
  });

  it('prüft nach einem Dateiwechsel die neue Datei, auch wenn die alte später fertig gelesen ist', async () => {
    let finishOld: (bytes: ArrayBuffer) => void = () => undefined;
    const old = new File(['{"alt":1}'], 'alt.json', { type: 'application/json' });
    vi.spyOn(old, 'arrayBuffer').mockReturnValue(new Promise((resolve) => { finishOld = resolve; }));
    const read: string[] = [];
    const previewRestore = vi.fn((bytes: Uint8Array) => { read.push(new TextDecoder().decode(bytes)); return ok(verbundPreview()); });
    renderWith(fakePort({ previewRestore }));
    const sheet = await choose(old);
    await sheet.findByText('Wird geprüft…');
    fireEvent.change(screen.getAllByLabelText('Sicherungsdatei')[0], { target: { files: [new File(['{"neu":1}'], 'neu.json', { type: 'application/json' })] } });
    expect(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` })).toBeInTheDocument();
    finishOld(new TextEncoder().encode('{"alt":1}').buffer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read).toEqual(['{"neu":1}']);
    expect(sheet.getByText('neu.json')).toBeInTheDocument();
  });

  it('klärt eine in der Übersicht begonnene Umbenennung und erhält sie bei Abbruch', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Halb getippt' } });
    const sheet = await choose();
    expect(await sheet.findByText(/„Lesbarer Verbund“ → „Halb getippt“/)).toBeInTheDocument();
    expect(workspace.renameDrafts.size).toBe(0);
    fireEvent.click(sheet.getByRole('button', { name: 'Abbrechen' }));
    expect(await screen.findByLabelText('Neuer Name')).toHaveValue('Halb getippt');
  });

  it('schließt die Zeilenumbenennung, wenn die Klärung sie verwirft', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Verworfen' } });
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: 'Verwerfen' }));
    await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` });
    fireEvent.click(sheet.getByRole('button', { name: 'Abbrechen' }));
    expect(await screen.findByRole('button', { name: 'Umbenennen' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Neuer Name')).not.toBeInTheDocument();
  });

  it('lässt eine während des Speicherns weitergetippte Zeilenumbenennung offen', async () => {
    let finish: (result: { ok: true; value: WorkspaceVerbund }) => void = () => undefined;
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), renameVerbund: () => new Promise((resolve) => { finish = resolve; }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Erster' } });
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: 'Speichern' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Abbrechen' }));
    fireEvent.change(await screen.findByLabelText('Neuer Name'), { target: { value: 'Zweiter' } });
    await act(async () => { finish({ ok: true, value: { ...VERBUND, name: 'Erster' } }); });
    expect(await screen.findByLabelText('Neuer Name')).toHaveValue('Zweiter');
  });

  it('setzt nach erfolgreichem Restore das Umbenennen-Formular des Zielverbunds zurück, andere bleiben offen', async () => {
    renderWith(fakePort({ listVerbuende: () => ok([VERBUND, OTHER]), previewRestore: () => ok(verbundPreview()), restoreVerbundBackup: () => ok(undefined) }));
    const rowOf = async (name: string) => (await screen.findByRole('link', { name })).closest('li')!;
    fireEvent.click(within(await rowOf(VERBUND.name)).getByRole('button', { name: 'Umbenennen' }));
    const other = await rowOf(OTHER.name);
    fireEvent.click(within(other).getByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(within(other).getByLabelText('Neuer Name'), { target: { value: 'Anderer Entwurf' } });
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` }));
    await within(main()).findByRole('heading', { level: 1, name: 'Arbeitsbereich' });
    expect(screen.getAllByLabelText('Neuer Name').map((input) => (input as HTMLInputElement).value)).toEqual(['Anderer Entwurf']);
  });

  it('klärt beim Gesamt-Restore ein Importziel, dessen Dokument weder Speicher noch Sicherung kennt', async () => {
    const orphan = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a' as LocalId;
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview) }));
    await screen.findByRole('link', { name: VERBUND.name });
    workspace.documents.importTargets(orphan).set('/profile/imports/0/href', { href: '#x', target: { kind: 'class-1', artifactKey: 'gspp' } });
    const sheet = await choose();
    expect(await sheet.findByText(/Dokument nicht mehr vorhanden · 1 Verweis/)).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Zum Dokument' })).not.toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Verwerfen' }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(workspace.documents.importTargets(orphan).size).toBe(0);
  });

  it('klärt beim Gesamt-Restore offene Namen der Anwendungsbereiche, bevor die Vorschau erscheint', async () => {
    const scope = { scopeId: '3c2b1a00-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as ScopeId, name: 'Netz', createdAt: TODAY, savedAt: '2026-11-14T00:00:00.000Z', items: [], evidence: [] } as const;
    const renameScope = vi.fn(() => ok({ ...scope, name: 'Netz Nord' }));
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([scope]), renameScope }));
    await screen.findByRole('link', { name: VERBUND.name });
    workspace.scopeDrafts.set(scope.scopeId, 'Netz Nord');
    workspace.scopeDrafts.set(NEW_SCOPE_DRAFT, 'Anlage');
    const sheet = await choose();
    const rename = (await sheet.findByText(/Umbenennung Anwendungsbereich/)).closest('li')!;
    expect(rename).toHaveTextContent('„Netz“ → „Netz Nord“');
    fireEvent.click(within(rename).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(renameScope).toHaveBeenCalledExactlyOnceWith(scope.scopeId, 'Netz Nord', scope.savedAt));
    const created = (await sheet.findByText(/Neuer Anwendungsbereich/)).closest('li')!;
    expect(within(created).getByRole('button', { name: 'Anlegen' })).toBeInTheDocument();
    fireEvent.click(within(created).getByRole('button', { name: 'Verwerfen' }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(workspace.scopeDrafts.size).toBe(0);
  });

  it('verwirft beim Gesamt-Restore einen begonnenen Änderungsanlass, bevor die Vorschau erscheint', async () => {
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([SCOPE]) }));
    await screen.findByRole('link', { name: SCOPE.name });
    workspace.riskRecordDrafts.set(SCOPE.scopeId, new Map([['change', { base: SCOPE.savedAt, values: [['description', 'Umzug']] }]]));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `Verwerfen: Änderungsanlass · ${SCOPE.name}` }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(workspace.riskRecordDrafts.size).toBe(0);
  });

  it('verwirft beim Gesamt-Restore eine begonnene Leitungsentscheidung, bevor die Vorschau erscheint', async () => {
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([SCOPE]) }));
    await screen.findByRole('link', { name: SCOPE.name });
    const draft = { roleItemId: '', party: 'Leitung Nord', decidedAt: '2026-12-24', validUntil: '', reason: '', target: '' };
    const key = `approved ${JSON.stringify({ kind: 'scope', scopeId: SCOPE.scopeId })}`;
    workspace.methodikDecisionDrafts.set(SCOPE.scopeId, new Map([[key, draft]]));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `Verwerfen: Freigabe · ${SCOPE.name}` }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(workspace.methodikDecisionDrafts.size).toBe(0);
  });

  it('klärt beim Gesamt-Restore Abgrenzungsentwürfe durch Speichern oder Verwerfen', async () => {
    const netz = { scopeId: '3c2b1a00-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as ScopeId, name: 'Netz', createdAt: TODAY, savedAt: '2026-11-14T00:00:00.000Z', items: [], evidence: [] } as const;
    const portal = { ...netz, scopeId: '4d3c2b11-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as ScopeId, name: 'Portal' };
    const saveScopeBoundary = vi.fn(() => ok(netz));
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([netz, portal]), saveScopeBoundary }));
    await screen.findByRole('link', { name: VERBUND.name });
    const empty = scopeBoundaryInput(undefined);
    const input = { ...empty, interfaces: 'Portal' };
    // Der Netz-Entwurf beruht auf einem älteren Stempel mit unverändertem Inhalt und speichert mit dem aktuellen.
    workspace.boundaryDrafts.set(netz.scopeId, { input, base: '2026-11-13T00:00:00.000Z', baseInput: empty, baseItemId: null });
    workspace.boundaryDrafts.set(portal.scopeId, { input, base: portal.savedAt, baseInput: empty, baseItemId: null });
    const sheet = await choose();
    const rows = await sheet.findAllByText(/^Abgrenzung$/);
    const [first, second] = rows.map((row) => row.closest('li')!);
    expect(first).toHaveTextContent('Abgrenzung · „Netz“ · nicht gespeichert');
    fireEvent.click(within(first).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(saveScopeBoundary).toHaveBeenCalledExactlyOnceWith(netz.scopeId, netz.savedAt, input));
    expect(second).toHaveTextContent('Abgrenzung · „Portal“ · nicht gespeichert');
    fireEvent.click(within(await waitFor(() => (sheet.getByText(/„Portal“ · nicht gespeichert/).closest('li')!))).getByRole('button', { name: 'Verwerfen' }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(workspace.boundaryDrafts.size).toBe(0);
  });

  it.each([false, true])('schreibt bei zwei Grundlagenentwürfen nur den eigenen Vergleichsstand fort (fremde Änderung: %s)', async (externalWrite) => {
    const afterFirst = '2026-11-14T00:01:00.000Z';
    const external = '2026-11-14T00:02:00.000Z';
    const context = {
      itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'context', content: 'Kontextentwurf',
      details: {}, evidenceIds: [], conflictsWith: [], supersedes: [],
    } as const;
    const compliance = { ...context, itemId: '01234567-aaaa-4000-8000-0123456789ac', category: 'compliance', content: 'Verpflichtungsentwurf' } as const;
    const existing = { ...compliance, content: 'Bestehende Verpflichtung' };
    const foreign = { ...existing, content: 'Änderung aus einem anderen Tab' };
    const initial: WorkspaceScope = { ...SCOPE, savedAt: '2026-11-14T00:00:00.000Z', items: [existing] };
    let stored = initial;
    const saveScopeItem = vi.fn<WorkspacePort['saveScopeItem']>(async (_scopeId, expected, input) => {
      if (expected !== stored.savedAt) return fail('WORKSPACE_SAVE_CONFLICT');
      const first = input.itemId === context.itemId;
      const saved = { ...stored, items: [...stored.items.filter(item => item.itemId !== input.itemId), input], savedAt: first ? afterFirst : external };
      stored = first && externalWrite ? { ...saved, items: [foreign, context], savedAt: external } : saved;
      return { ok: true, value: saved };
    });
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([stored]), saveScopeItem }));
    await screen.findByRole('link', { name: initial.name });
    workspace.foundationDrafts.set(initial.scopeId, new Map<string, FoundationDraft>([
      ['context', { base: initial.savedAt, input: context }],
      ['compliance', { base: initial.savedAt, input: compliance }],
    ]));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: /Speichern: Grundlagenentwurf 1 · Kontext/ }));
    await waitFor(() => expect(sheet.queryByText('Kontextentwurf')).toBeNull());
    fireEvent.click(await sheet.findByRole('button', { name: /Speichern: Grundlagenentwurf .* Compliance/ }));
    await waitFor(() => expect(saveScopeItem).toHaveBeenNthCalledWith(2, initial.scopeId, afterFirst, compliance));

    if (externalWrite) {
      expect(await sheet.findByText('Verpflichtungsentwurf', { exact: false })).toBeVisible();
      expect(stored.items).toEqual([foreign, context]);
      expect(workspace.foundationDrafts.get(initial.scopeId)?.get('compliance')?.base).toBe(afterFirst);
    } else {
      expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
      expect(stored.items).toEqual([context, compliance]);
      expect(workspace.foundationDrafts.size).toBe(0);
    }
  });

  it.each(['gespeichert', 'fehlgeschlagen', 'mit neuerer Eingabe gespeichert'])(
    'wartet mit der Vorschau und Klärung, bis ein Grundlagenentwurf %s ist',
    async (outcome) => {
      const current: WorkspaceScope = { ...SCOPE, savedAt: '2026-11-14T00:00:00.000Z' };
      const entry = {
        itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'context', content: 'Erster Entwurf',
        details: {}, evidenceIds: [], conflictsWith: [], supersedes: [],
      } as const;
      const draft = { base: current.savedAt, input: entry };
      const next = { ...draft, input: { ...entry, content: 'Neuere Eingabe' } };
      type Result = Awaited<ReturnType<WorkspacePort['saveScopeItem']>>;
      let finish: (result: Result) => void = () => undefined;
      const saveScopeItem = () => new Promise<Result>(resolve => { finish = resolve; });
      const previewRestore = vi.fn(() => ok(workspacePreview));
      renderWith(fakePort({ previewRestore, listScopes: () => ok([current]), saveScopeItem }));
      await screen.findByRole('link', { name: current.name });
      const drafts = new Map<string, FoundationDraft>([['context', draft]]);
      workspace.foundationDrafts.set(current.scopeId, drafts);
      const saving = workspace.saveScopeItem(current.scopeId, draft.base, draft.input);
      const collected = vi.fn();
      const checking = workspace.pendingRestoreInputs({ kind: 'workspace', documents: [] }).then(collected);
      const previewing = workspace.previewRestore(new Uint8Array());
      await act(async () => {});
      expect(previewRestore).not.toHaveBeenCalled();
      expect(collected).not.toHaveBeenCalled();

      if (outcome === 'mit neuerer Eingabe gespeichert') drafts.set('context', next);
      const result = await (outcome === 'fehlgeschlagen'
        ? fail('WORKSPACE_STORAGE_FAILED')
        : ok({ ...current, items: [entry], savedAt: '2026-11-14T00:01:00.000Z' }));
      await act(async () => { finish(result); await Promise.all([saving, checking, previewing]); });
      expect(previewRestore).toHaveBeenCalledOnce();
      const remaining = outcome === 'gespeichert' ? [] : [
        expect.objectContaining({ kind: 'foundation', draft: outcome === 'fehlgeschlagen' ? draft : next }),
      ];
      expect(collected).toHaveBeenCalledExactlyOnceWith({ ok: true, value: remaining });
    },
  );

  it('meldet einen Lesefehler nach dem Speichern einer Grundlage ohne falsche Aussage über den Bestand', async () => {
    const entry = {
      itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'context', content: 'Kontextentwurf',
      details: {}, evidenceIds: [], conflictsWith: [], supersedes: [],
    } as const;
    const saveScopeItem = vi.fn(() => ok({ ...SCOPE, items: [entry] }));
    const previewRestore = vi.fn<WorkspacePort['previewRestore']>()
      .mockImplementationOnce(() => ok(workspacePreview))
      .mockImplementationOnce(() => fail('WORKSPACE_STORAGE_FAILED'));
    const restoreBackup = vi.fn(() => ok(undefined));
    renderWith(fakePort({ previewRestore, listScopes: () => ok([SCOPE]), saveScopeItem, restoreBackup }));
    await screen.findByRole('link', { name: SCOPE.name });
    workspace.foundationDrafts.set(SCOPE.scopeId, new Map([['context', { base: SCOPE.savedAt, input: entry }]]));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: /Speichern: Grundlagenentwurf/ }));
    const alert = (await sheet.findByText('Speicher nicht verfügbar')).closest('[role="alert"]');
    expect(alert).toHaveTextContent('Bereits gespeicherte Eingaben bleiben erhalten.');
    expect(alert).not.toHaveTextContent('Der bisherige Bestand ist unverändert.');
    expect(workspace.foundationDrafts.has(SCOPE.scopeId)).toBe(false);
    expect(saveScopeItem).toHaveBeenCalledOnce();
    expect(restoreBackup).not.toHaveBeenCalled();
  });

  it('wartet mit Klärung und Vorschau auf einen laufenden Risikoeintrag', async () => {
    type Result = Awaited<ReturnType<WorkspacePort['addRiskRecord']>>;
    let finish: (result: Result) => void = () => undefined;
    const previewRestore = vi.fn(() => ok(workspacePreview));
    renderWith(fakePort({ previewRestore, listScopes: () => ok([SCOPE]), addRiskRecord: () => new Promise<Result>(resolve => { finish = resolve; }) }));
    await screen.findByRole('link', { name: SCOPE.name });
    const saving = workspace.addRiskRecord(SCOPE.scopeId, SCOPE.savedAt, {} as Parameters<WorkspacePort['addRiskRecord']>[2]);
    const collected = vi.fn();
    const checking = workspace.pendingRestoreInputs({ kind: 'workspace', documents: [] }).then(collected);
    const previewing = workspace.previewRestore(new Uint8Array());
    await act(async () => {});
    expect(collected).not.toHaveBeenCalled();
    expect(previewRestore).not.toHaveBeenCalled();
    const result = await ok(SCOPE);
    await act(async () => { finish(result); await Promise.all([saving, checking, previewing]); });
    expect(collected).toHaveBeenCalledOnce();
    expect(previewRestore).toHaveBeenCalledOnce();
  });

  it('behält eine erst während der Gesamtwiederherstellung begonnene Risikoeingabe', async () => {
    let finish = () => {};
    const restoreBackup = vi.fn<WorkspacePort['restoreBackup']>(() => new Promise(resolve => { finish = () => resolve({ ok: true, value: undefined }); }));
    renderWith(fakePort({ listScopes: () => ok([SCOPE]), restoreBackup }));
    await screen.findByRole('link', { name: SCOPE.name });
    const draft = (description: string) => ({ base: SCOPE.savedAt, values: [['description', description]] as [string, string][] });
    workspace.riskRecordDrafts.set(SCOPE.scopeId, new Map([['change', draft('bestätigt')]]));
    const running = workspace.restoreBackup(workspacePreview);
    const later = draft('währenddessen begonnen');
    workspace.riskRecordDrafts.get(SCOPE.scopeId)!.set('review', later);
    await act(async () => { finish(); await running; });
    expect([...workspace.riskRecordDrafts.get(SCOPE.scopeId)!]).toEqual([['review', later]]);
  });

  it('verwirft nach der Gesamtwiederherstellung nur die zuvor begonnene Leitungsentscheidung', async () => {
    let finish = () => {};
    const restoreBackup = vi.fn<WorkspacePort['restoreBackup']>(() => new Promise(resolve => { finish = () => resolve({ ok: true, value: undefined }); }));
    renderWith(fakePort({ listScopes: () => ok([SCOPE]), restoreBackup }));
    await screen.findByRole('link', { name: SCOPE.name });
    const draft = (party: string) => ({ roleItemId: '', party, decidedAt: '2026-12-24', validUntil: '', reason: '', target: '' });
    workspace.methodikDecisionDrafts.set(SCOPE.scopeId, new Map([['approved {}', draft('bestätigt')]]));
    const running = workspace.restoreBackup(workspacePreview);
    const later = draft('währenddessen begonnen');
    workspace.methodikDecisionDrafts.get(SCOPE.scopeId)!.set('withdrawn {}', later);
    await act(async () => { finish(); await running; });
    expect([...workspace.methodikDecisionDrafts.get(SCOPE.scopeId)!]).toEqual([['withdrawn {}', later]]);
  });

  it('speichert Name, Abgrenzung und Grundlagen eines Bereichs nacheinander', async () => {
    const initial: WorkspaceScope = { ...SCOPE, savedAt: '2026-11-14T00:00:00.000Z' };
    const afterRename = '2026-11-14T00:01:00.000Z';
    const afterBoundary = '2026-11-14T00:02:00.000Z';
    const afterFoundation = '2026-11-14T00:03:00.000Z';
    const context = {
      itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'context', content: 'Kontextentwurf',
      details: {}, evidenceIds: [], conflictsWith: [], supersedes: [],
    } as const;
    const empty = scopeBoundaryInput(undefined);
    const boundary = { ...empty, interfaces: 'Portal' };
    let stored = initial;
    let finishRename = () => {};
    const renameScope = vi.fn<WorkspacePort['renameScope']>((_scopeId, name) => new Promise(resolve => {
      finishRename = () => {
        stored = { ...stored, name, savedAt: afterRename };
        resolve({ ok: true, value: stored });
      };
    }));
    const saveScopeBoundary = vi.fn<WorkspacePort['saveScopeBoundary']>(async (_scopeId, expected) => {
      if (expected !== stored.savedAt) return fail('WORKSPACE_SAVE_CONFLICT');
      stored = { ...stored, savedAt: afterBoundary };
      return { ok: true, value: stored };
    });
    const saveScopeItem = vi.fn<WorkspacePort['saveScopeItem']>(async (_scopeId, expected, input) => {
      if (expected !== stored.savedAt) return fail('WORKSPACE_SAVE_CONFLICT');
      stored = { ...stored, items: [input], savedAt: afterFoundation };
      return { ok: true, value: stored };
    });
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), listScopes: () => ok([stored]), renameScope, saveScopeBoundary, saveScopeItem }));
    await screen.findByRole('link', { name: initial.name });
    workspace.scopeDrafts.set(initial.scopeId, 'Netz Nord');
    workspace.boundaryDrafts.set(initial.scopeId, { base: initial.savedAt, baseInput: empty, baseItemId: null, input: boundary });
    workspace.foundationDrafts.set(initial.scopeId, new Map([['context', { base: initial.savedAt, input: context }]]));
    const sheet = await choose();
    const rename = (await sheet.findByText(/Umbenennung Anwendungsbereich/)).closest('li')!;
    fireEvent.click(within(rename).getByRole('button', { name: 'Speichern' }));
    expect(await sheet.findByRole('button', { name: /Speichern: Grundlagenentwurf/ })).toBeDisabled();
    await act(async () => finishRename());
    const boundaryRow = (await sheet.findByText('Abgrenzung')).closest('li')!;
    await waitFor(() => expect(within(boundaryRow).getByRole('button', { name: 'Speichern' })).toBeEnabled());
    fireEvent.click(within(boundaryRow).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(sheet.queryByText('Abgrenzung')).toBeNull());
    expect(saveScopeBoundary).toHaveBeenCalledExactlyOnceWith(initial.scopeId, afterRename, boundary);
    fireEvent.click(await sheet.findByRole('button', { name: /Speichern: Grundlagenentwurf/ }));
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeVisible();
    expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(initial.scopeId, afterBoundary, context);
  });

  it('verwirft Abgrenzungsentwürfe nur nach erfolgreichem Gesamt-Restore', async () => {
    const restoreBackup = vi.fn().mockReturnValueOnce(fail('WORKSPACE_QUOTA_EXCEEDED')).mockReturnValueOnce(ok(undefined));
    renderWith(fakePort({ restoreBackup, restoreVerbundBackup: () => ok(undefined) }));
    await screen.findByRole('link', { name: VERBUND.name });
    const empty = scopeBoundaryInput(undefined);
    workspace.boundaryDrafts.set('3c2b1a00-5b3f-4c6d-8e9f-0a1b2c3d4e5f', { input: { ...empty, interfaces: 'Portal' }, base: 's1', baseInput: empty, baseItemId: null });
    expect(await workspace.restoreBackup(verbundPreview())).toMatchObject({ ok: true });
    expect(workspace.boundaryDrafts.size).toBe(1);
    expect(await workspace.restoreBackup(workspacePreview)).toMatchObject({ ok: false });
    expect(workspace.boundaryDrafts.size).toBe(1);
    expect(await workspace.restoreBackup(workspacePreview)).toMatchObject({ ok: true });
    expect(workspace.boundaryDrafts.size).toBe(0);
  });

  it('klärt eine Anlage, deren Speichern noch läuft, erst mit deren Ergebnis', async () => {
    let finish: (value: Awaited<ReturnType<WorkspacePort['createScope']>>) => void = () => undefined;
    const createScope = vi.fn(() => new Promise<Awaited<ReturnType<WorkspacePort['createScope']>>>((resolve) => { finish = resolve; }));
    const scope = { scopeId: '3c2b1a00-5b3f-4c6d-8e9f-0a1b2c3d4e5f' as ScopeId, name: 'Anlage', createdAt: TODAY, savedAt: TODAY, items: [], evidence: [] } as const;
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), createScope }));
    await screen.findByRole('link', { name: VERBUND.name });
    // Wie die Anlageansicht: Der bestätigte Name verlässt die offenen Eingaben.
    workspace.scopeDrafts.set(NEW_SCOPE_DRAFT, 'Anlage');
    void workspace.createScope('Anlage').then((result) => { if (result.ok) workspace.scopeDrafts.delete(NEW_SCOPE_DRAFT); });
    const sheet = await choose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sheet.queryByText(/Neuer Anwendungsbereich/)).toBeNull();
    expect(sheet.queryByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeNull();
    await act(async () => { finish({ ok: true, value: scope }); });
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(sheet.queryByText(/Neuer Anwendungsbereich/)).toBeNull();
  });

  it('klärt eine Verbund-Umbenennung, deren Speichern noch läuft, erst mit deren Ergebnis', async () => {
    let finish: (value: Awaited<ReturnType<WorkspacePort['renameVerbund']>>) => void = () => undefined;
    const renameVerbund = vi.fn(() => new Promise<Awaited<ReturnType<WorkspacePort['renameVerbund']>>>((resolve) => { finish = resolve; }));
    renderWith(fakePort({ previewRestore: () => ok(workspacePreview), renameVerbund }));
    await screen.findByRole('link', { name: VERBUND.name });
    // Wie die Verbund-Kopfzeile: Der bestätigte Name verlässt die offenen Eingaben.
    workspace.renameDrafts.set(VERBUND.verbundId, 'Neuer Name');
    void workspace.renameVerbund(VERBUND.verbundId, 'Neuer Name').then((result) => { if (result.ok) workspace.renameDrafts.delete(VERBUND.verbundId); });
    const sheet = await choose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sheet.queryByText(/„Neuer Name“/)).toBeNull();
    expect(sheet.queryByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeNull();
    await act(async () => { finish({ ok: true, value: { ...VERBUND, name: 'Neuer Name', savedAt: TODAY } }); });
    expect(await sheet.findByRole('button', { name: 'Gesamten Bestand ersetzen' })).toBeInTheDocument();
    expect(sheet.queryByText(/„Neuer Name“/)).toBeNull();
  });

  it('kehrt bei Abbrechen zum Einstieg zurück', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()) }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sicherung wiederherstellen…' })).toHaveFocus());
  });

  const FILE_SCOPE = { ...SCOPE, name: 'Netzbetrieb', savedAt: '2026-11-12T15:40:00.000Z' };
  const fileDate = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(FILE_SCOPE.savedAt));
  it.each([
    ['bleibt unverändert', true, { kind: 'kept', current: SCOPE, file: FILE_SCOPE, assigns: false }, `${SCOPE.name} · bleibt unverändert`],
    ['ordnet einen fehlenden Verbund zu', false, { kind: 'kept', current: SCOPE, file: FILE_SCOPE, assigns: true }, `${SCOPE.name} · bleibt unverändert · Verbund wird zugeordnet`],
    ['legt einen fehlenden Bereich an', false, { kind: 'created', file: FILE_SCOPE }, `${FILE_SCOPE.name} · wird angelegt`],
    ['nennt keinen Bereich ohne Zuordnung', true, { kind: 'none' }, 'keiner'],
  ] as const)('zeigt den Anwendungsbereich vor der Bestätigung: %s', async (_case, existing, scope, text) => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(existing, scope)) }));
    const sheet = await choose();
    const term = await sheet.findByText('Anwendungsbereich', { selector: 'dt' });
    const value = term.nextElementSibling!;
    expect(value.textContent!.split('In der Datei')[0]).toBe(text);
    if (scope.kind === 'kept') expect(value).toHaveTextContent(`In der Datei: „${FILE_SCOPE.name}“ · Stand ${fileDate} · wird nicht übernommen`);
    else expect(value).not.toHaveTextContent('In der Datei');
    expect(value.textContent?.includes('eine Freigabe für den gesamten Anwendungsbereich überholt')).toBe(scope.kind === 'kept');
    expect(sheet.getByRole('button', { name: existing ? `„${VERBUND.name}“ ersetzen` : `„${VERBUND.name}“ wiederherstellen` })).toBeEnabled();
  });

  it('bietet bei abweichender Zuordnung nur Abbruch und Dateiwechsel', async () => {
    const restoreVerbundBackup = vi.fn(() => ok(undefined));
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(true, { kind: 'conflict', current: SCOPE, file: null })), restoreVerbundBackup }));
    const sheet = await choose();
    const message = (await sheet.findByText('Zuordnung weicht ab')).closest('[role="alert"]');
    expect(message).toHaveTextContent('Nichts wird überschrieben. Eine Wiederherstellung ändert keine Zuordnung.');
    expect(sheet.getByText('Zuordnung heute', { selector: 'dt' }).nextElementSibling).toHaveTextContent(SCOPE.name);
    expect(sheet.getByText('Zuordnung in der Datei', { selector: 'dt' }).nextElementSibling).toHaveTextContent('keiner');
    expect(sheet.queryByText('Anwendungsbereich', { selector: 'dt' })).not.toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /ersetzen|wiederherstellen|Vorher sichern/ })).not.toBeInTheDocument();
    expect(sheet.getAllByRole('button', { name: 'Andere Datei…' })).toHaveLength(2);
    expect(sheet.getByRole('button', { name: 'Abbrechen' })).toBeEnabled();
    expect(restoreVerbundBackup).not.toHaveBeenCalled();
  });

  it('zeigt die abweichende Zuordnung vor offenen Eingaben und erhält den Entwurf', async () => {
    const renameVerbund = vi.fn(() => ok(VERBUND));
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(true, { kind: 'conflict', current: null, file: SCOPE })), renameVerbund }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Halb getippt' } });
    const sheet = await choose();
    expect(await sheet.findByText('Zuordnung weicht ab')).toBeInTheDocument();
    expect(sheet.getByText('Zuordnung heute', { selector: 'dt' }).nextElementSibling).toHaveTextContent('keiner');
    expect(sheet.getByText('Zuordnung in der Datei', { selector: 'dt' }).nextElementSibling).toHaveTextContent(SCOPE.name);
    expect(sheet.queryByRole('heading', { name: /Offene Eingaben/ })).not.toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /Speichern|Verwerfen|ersetzen|Vorher sichern/ })).not.toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Abbrechen' }));
    expect(await screen.findByLabelText('Neuer Name')).toHaveValue('Halb getippt');
    expect(renameVerbund).not.toHaveBeenCalled();
  });

  it('sperrt „Vorher sichern“ ab dem Klick auf „Ersetzen“, auch während der Eingabeprüfung', async () => {
    const waiting: (() => void)[] = [];
    let gated = false;
    const listScopes = () => (gated ? new Promise<Awaited<ReturnType<WorkspacePort['listScopes']>>>((resolve) => { waiting.push(() => resolve({ ok: true, value: [] })); }) : ok([]));
    const exportVerbundBackup = vi.fn(() => ok('{}'));
    const restoreVerbundBackup = vi.fn(() => ok(undefined));
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), listScopes, exportVerbundBackup, restoreVerbundBackup }));
    const sheet = await choose();
    const confirm = await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` });
    gated = true;
    fireEvent.click(confirm);
    const backup = sheet.getByRole('button', { name: `Vorher sichern: ${VERBUND.name}` });
    expect(backup).toBeDisabled();
    fireEvent.click(backup);
    gated = false;
    waiting.forEach((resolve) => resolve());
    await waitFor(() => expect(restoreVerbundBackup).toHaveBeenCalledTimes(1));
    expect(exportVerbundBackup).not.toHaveBeenCalled();
  });

  it('nennt einen angelegten Anwendungsbereich im Ergebnis', async () => {
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(false, { kind: 'created', file: FILE_SCOPE })), restoreVerbundBackup: () => ok(undefined) }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `„${VERBUND.name}“ wiederherstellen` }));
    await within(main()).findByRole('heading', { level: 1, name: 'Arbeitsbereich' });
    expect(screen.getAllByRole('status').some((entry) => entry.textContent?.endsWith(`Anwendungsbereich „${FILE_SCOPE.name}“ angelegt`))).toBe(true);
  });

  it('nennt vor der Sicherung eines zugeordneten Verbunds den mitgesicherten Anwendungsbereich', async () => {
    downloads.length = 0;
    const assigned = { ...VERBUND, scopeId: SCOPE.scopeId };
    const file = JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [assigned], methodikScopes: [SCOPE], documents: [{}, {}] });
    const exportVerbundBackup = vi.fn(() => ok(file));
    renderWith(fakePort({ listVerbuende: () => ok([assigned, OTHER]), listScopes: () => ok([SCOPE]), exportVerbundBackup }));
    const row = (await screen.findByRole('link', { name: VERBUND.name })).closest('li')!;
    expect(within((await screen.findByRole('link', { name: OTHER.name })).closest('li')!).getByRole('button', { name: `${OTHER.name} sichern` })).toHaveTextContent(/^Sichern$/);
    const trigger = within(row).getByRole('button', { name: `${VERBUND.name} sichern…` });
    expect(trigger).toHaveTextContent('Sichern…');

    trigger.focus();
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole('dialog', { name: `„${VERBUND.name}“ sichern` }));
    expect(dialog.getByRole('button', { name: 'Sicherung herunterladen' })).toHaveFocus();
    expect(await dialog.findByText(`${VERBUND.name} · 2 Dokumente`)).toBeInTheDocument();
    expect(dialog.getByText(`${SCOPE.name} · gemeinsame Daten werden mitgesichert`)).toBeInTheDocument();
    expect(dialog.getByText('Nicht enthalten').nextElementSibling).toHaveTextContent('Andere Informationsverbünde');
    expect(dialog.getByText(`informationsverbund-sicherung-${TODAY}.json`)).toBeInTheDocument();
    expect(document.title).not.toContain(SCOPE.name);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(downloads).toEqual([]);

    fireEvent.click(trigger);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sicherung herunterladen' }));
    await waitFor(() => expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByText('Download gestartet', { selector: 'output' })).toBeInTheDocument();
    expect(exportVerbundBackup).toHaveBeenCalledWith(VERBUND.verbundId);

    // Jeder weitere Download leert die Statusregion zuerst, damit sie erneut angesagt wird.
    fireEvent.click(trigger);
    expect(screen.queryByText('Download gestartet', { selector: 'output' })).not.toBeInTheDocument();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sicherung herunterladen' }));
    expect(await screen.findByText('Download gestartet', { selector: 'output' })).toBeInTheDocument();
  });

  it('nennt auch bei „Vorher sichern“ im Prüfblatt den mitgesicherten Anwendungsbereich vor dem Download', async () => {
    downloads.length = 0;
    const file = JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [{ ...VERBUND, scopeId: SCOPE.scopeId }], methodikScopes: [SCOPE], documents: [{}] });
    const restoreVerbundBackup = vi.fn(() => ok(undefined));
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview(true, { kind: 'kept', current: SCOPE, file: SCOPE, assigns: false })), exportVerbundBackup: () => ok(file), restoreVerbundBackup }));
    const sheet = await choose();
    const trigger = await sheet.findByRole('button', { name: `Vorher sichern: ${VERBUND.name}` });

    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole('dialog', { name: `„${VERBUND.name}“ sichern` }));
    expect(dialog.getByText(`${SCOPE.name} · gemeinsame Daten werden mitgesichert`)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Sicherung herunterladen' })).toHaveFocus();
    fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(downloads).toEqual([]);
    expect(sheet.queryByText('Download gestartet')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sicherung herunterladen' }));
    expect(await sheet.findByText('Download gestartet', { selector: 'output' })).toBeInTheDocument();
    expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]);
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(restoreVerbundBackup).not.toHaveBeenCalled();
  });

  it('schließt den Umfangsdialog einer Vorabsicherung, sobald eine andere Datei gewählt ist', async () => {
    downloads.length = 0;
    const file = JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [{ ...VERBUND, scopeId: SCOPE.scopeId }], methodikScopes: [SCOPE], documents: [{}] });
    renderWith(fakePort({ previewRestore: () => ok(verbundPreview()), exportVerbundBackup: () => ok(file) }));
    const sheet = await choose();
    fireEvent.click(await sheet.findByRole('button', { name: `Vorher sichern: ${VERBUND.name}` }));
    await screen.findByRole('dialog', { name: `„${VERBUND.name}“ sichern` });
    // Die Dateiauswahl war vor dem Dialog geöffnet und liefert die neue Datei erst jetzt.
    fireEvent.change(screen.getAllByLabelText('Sicherungsdatei')[0], { target: { files: [new File(['{}'], 'neu.json', { type: 'application/json' })] } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await sheet.findByText('neu.json')).toBeInTheDocument();
    expect(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` })).toBeEnabled();
    expect(downloads).toEqual([]);
  });

  it('schließt den Umfangsdialog einer Zeilensicherung, sobald in der Übersicht eine Wiederherstellungsdatei gewählt ist', async () => {
    downloads.length = 0;
    const assigned = { ...VERBUND, scopeId: SCOPE.scopeId };
    const file = JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [assigned], methodikScopes: [SCOPE], documents: [] });
    renderWith(fakePort({ listVerbuende: () => ok([assigned]), listScopes: () => ok([SCOPE]), previewRestore: () => ok(verbundPreview()), exportVerbundBackup: () => ok(file) }));
    const row = (await screen.findByRole('link', { name: VERBUND.name })).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: `${VERBUND.name} sichern…` }));
    await screen.findByRole('dialog', { name: `„${VERBUND.name}“ sichern` });
    // Die Dateiauswahl war vor dem Dialog geöffnet und liefert die Datei erst jetzt.
    const sheet = await choose();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const focusedHeading = await sheet.findByRole('heading', { level: 1, name: 'Sicherung wiederherstellen' });
    // Der Fokus folgt im passiven Effekt nach dem Commit.
    await waitFor(() => expect(focusedHeading).toHaveFocus());
    expect(await sheet.findByRole('button', { name: `„${VERBUND.name}“ ersetzen` })).toBeEnabled();
    expect(downloads).toEqual([]);
  });

  it('zeigt den Umfangsdialog nicht über einer inzwischen geöffneten Löschbestätigung', async () => {
    downloads.length = 0;
    const assigned = { ...VERBUND, scopeId: SCOPE.scopeId };
    let finish: (value: Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>) => void = () => undefined;
    const exportVerbundBackup = () => new Promise<Awaited<ReturnType<WorkspacePort['exportVerbundBackup']>>>((resolve) => { finish = resolve; });
    renderWith(fakePort({ listVerbuende: () => ok([assigned]), listScopes: () => ok([SCOPE]), exportVerbundBackup }));
    const row = (await screen.findByRole('link', { name: VERBUND.name })).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: `${VERBUND.name} sichern…` }));
    fireEvent.click(within(row).getByRole('button', { name: 'Löschen…' }));
    const confirm = await screen.findByRole('alertdialog');
    finish({ ok: true, value: JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [assigned], methodikScopes: [SCOPE], documents: [] }) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(downloads).toEqual([]);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
  });

  it.each([
    ['öffnet den Dialog, wenn die Datei eines angezeigt unzugeordneten Verbunds einen Bereich mitführt', VERBUND, [SCOPE], 'Sichern'],
    ['lädt ohne Dialog, wenn die Datei eines angezeigt zugeordneten Verbunds keinen Bereich mitführt', { ...VERBUND, scopeId: SCOPE.scopeId }, [], 'Sichern…'],
  ] as const)('%s', async (_case, shown, fileScopes, label) => {
    downloads.length = 0;
    const file = JSON.stringify({ format: 'gspp-workspace-verbund', verbuende: [VERBUND], methodikScopes: fileScopes, documents: [] });
    renderWith(fakePort({ listVerbuende: () => ok([shown]), listScopes: () => ok([SCOPE]), exportVerbundBackup: () => ok(file) }));
    const row = (await screen.findByRole('link', { name: VERBUND.name })).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: `${VERBUND.name} sichern${label === 'Sichern' ? '' : '…'}` }));
    if (fileScopes.length > 0) {
      const dialog = within(await screen.findByRole('dialog', { name: `„${VERBUND.name}“ sichern` }));
      expect(dialog.getByText(`${SCOPE.name} · gemeinsame Daten werden mitgesichert`)).toBeInTheDocument();
      expect(downloads).toEqual([]);
    } else {
      await waitFor(() => expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
  });

  it('sperrt den Einstieg unter Schreibsperre; beide Exporte bleiben bedienbar', async () => {
    downloads.length = 0;
    renderWith(fakePort({ schemaStatus: () => ok('newer' as const) }));
    const row = (await screen.findByRole('link', { name: VERBUND.name })).closest('li')!;
    expect(screen.getByRole('button', { name: 'Sicherung wiederherstellen…' })).toBeDisabled();
    fireEvent.click(within(row).getByRole('button', { name: `${VERBUND.name} sichern` }));
    await waitFor(() => expect(downloads).toEqual([`informationsverbund-sicherung-${TODAY}.json`]));
  });
});

describe('Sitzungseingaben nach dem Restore', () => {
  it('verwirft beim Verbund-Restore nur Eingaben des Zielverbunds', async () => {
    const localId = '9c3f2e4a-7d5b-4e8f-a01b-2c3d4e5f6a7b' as LocalId;
    const preview = { ...verbundPreview(), target: { ...verbundPreview().target, documents: [{ localId, savedAt: VERBUND.savedAt, draftSavedAt: null, trailSequence: null, baselineSequence: null }] } };
    renderWith(fakePort({ listVerbuende: () => ok([VERBUND, OTHER]), restoreVerbundBackup: () => ok(undefined) }));
    await screen.findByRole('link', { name: OTHER.name });
    workspace.renameDrafts.set(VERBUND.verbundId, 'Ersetzt');
    workspace.renameDrafts.set(OTHER.verbundId, 'Bleibt');
    workspace.documents.importTargets(localId).set('/profile/imports/0/href', { href: '#x', target: { kind: 'class-1', artifactKey: 'gspp' } });
    expect(await workspace.restoreBackup(preview)).toMatchObject({ ok: true });
    expect([...workspace.renameDrafts.keys()]).toEqual([OTHER.verbundId]);
    expect(workspace.documents.importTargets(localId).size).toBe(0);
  });
});
