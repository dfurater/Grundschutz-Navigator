import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/app/AppShell';
import { buildVerbundUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import { StorageFailure, failure } from '@/adapters/workspaceStorageFailure';
import type { ScopeId, VerbundId, WorkspaceResult, WorkspaceVerbund } from '@/domain/workspaceModel';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { withNotice } from '@/state/workspaceNotices';
import type { WorkspacePort } from '@/state/workspaceVerbundView';
import { VERBUND, fail, fakePort, findNotice as notice, ok } from '@/test/fakeWorkspacePort';
import { EMPTY_CATALOG_STATE } from '@/test/renderWorkspaceArea';
import { renderAppShell } from '@/test/renderAppShell';

vi.mock('@/features/catalog/CatalogBrowser', () => ({
  CatalogBrowser: () => <h1>Katalogansicht</h1>,
}));

const downloads = vi.hoisted(() => [] as string[]);
vi.mock('@/adapters/browserDownload', () => ({
  downloadBlob: (_blob: Blob, filename: string) => { downloads.push(filename); },
}));

const catalogState = EMPTY_CATALOG_STATE;

function renderWith(port: WorkspacePort) {
  return renderAppShell([buildWorkspaceIndexUrl()], {
    shell: () => (
      <CatalogContext.Provider value={catalogState}>
        <WorkspaceProvider open={() => ok(port)}>
          <AppShell />
        </WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
}


describe('Speichermeldungen', () => {
  it('Schreibsperre: Lesen und Backup-Export bleiben bedienbar, Schreiben ist gesperrt', async () => {
    downloads.length = 0;
    renderWith(fakePort({ schemaStatus: () => ok('newer' as const) }));
    const lock = await notice('Schreibsperre');
    expect(lock.querySelector('[role="alert"]')).not.toBeNull();
    expect(await screen.findByRole('link', { name: 'Lesbarer Verbund' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Umbenennen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Löschen…' })).toBeDisabled();

    const exportButton = within(lock).getByRole('button', { name: 'Sicherung exportieren' });
    expect(exportButton).toBeEnabled();
    fireEvent.click(exportButton);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toMatch(/^informationsverbuende-sicherung-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it('meldet eine Schreibsperre auch, wenn erst ein Schreibversuch sie erkennt', async () => {
    renderWith(fakePort({ createVerbund: () => fail('WORKSPACE_SCHEMA_NEWER') }));
    await screen.findByRole('link', { name: 'Lesbarer Verbund' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    await notice('Schreibsperre');
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeDisabled();
  });

  it('sperrt das Schreiben, wenn die Schemaversion nicht gelesen werden kann', async () => {
    renderWith(fakePort({ schemaStatus: () => fail('WORKSPACE_STORAGE_FAILED') }));
    await notice('Speicher nicht verfügbar');
    expect(await screen.findByRole('link', { name: 'Lesbarer Verbund' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Umbenennen' })).toBeDisabled();
  });

  it('prüft die Schemaversion bei „Neu laden“ erneut und gibt das Schreiben erst danach frei', async () => {
    const schemaStatus = vi.fn<WorkspacePort['schemaStatus']>()
      .mockImplementationOnce(() => fail('WORKSPACE_STORAGE_FAILED'))
      .mockImplementationOnce(() => fail('WORKSPACE_STORAGE_FAILED'))
      .mockImplementation(() => ok('current' as const));
    renderWith(fakePort({ schemaStatus }));
    fireEvent.click(within(await notice('Speicher nicht verfügbar')).getByRole('button', { name: 'Neu laden' }));
    fireEvent.click(within(await notice('Speicher nicht verfügbar')).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Umbenennen' })).toBeEnabled());
    expect(screen.queryByText('Speicher nicht verfügbar')).not.toBeInTheDocument();
    expect(schemaStatus).toHaveBeenCalledTimes(3);
  });

  it('legt bei schnellem Doppelklick nur einen Verbund an', async () => {
    let finish: (result: WorkspaceResult<WorkspaceVerbund>) => void = () => undefined;
    const createVerbund = vi.fn(() => new Promise<WorkspaceResult<WorkspaceVerbund>>((resolve) => { finish = resolve; }));
    renderWith(fakePort({ createVerbund }));
    await screen.findByRole('link', { name: 'Lesbarer Verbund' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    const submit = screen.getByRole('button', { name: 'Anlegen' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.submit(submit.closest('form')!);
    expect(createVerbund).toHaveBeenCalledTimes(1);
    expect(submit).toBeDisabled();
    finish({ ok: true, value: { ...VERBUND, verbundId: '1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b' as VerbundId, name: 'Neu' } });
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue(''));
  });

  it('Quota-Vorwarnung mit Hinweis auf den Export', async () => {
    renderWith(fakePort({ estimate: () => ok({ usage: 85, quota: 100 }) }));
    const warning = await notice('Speicher fast voll');
    expect(warning.querySelector('[role="status"]')).not.toBeNull();
    expect(warning).toHaveTextContent('Sichern Sie Ihre Daten mit einem Export.');
    expect(within(warning).getByRole('button', { name: 'Sicherung exportieren' })).toBeEnabled();
  });

  it('erschöpftes Quota beim Schreiben', async () => {
    renderWith(fakePort({ createVerbund: () => fail('WORKSPACE_QUOTA_EXCEEDED') }));
    await screen.findByRole('link', { name: 'Lesbarer Verbund' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    const exceeded = await notice('Speicher voll');
    expect(within(exceeded).getByRole('button', { name: 'Sicherung exportieren' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeEnabled();
  });

  it('kündigt einen wiederholten Speicherfehler erneut an, ohne die Meldung zu duplizieren', async () => {
    const createVerbund = vi.fn(() => fail('WORKSPACE_QUOTA_EXCEEDED'));
    renderWith(fakePort({ createVerbund }));
    await screen.findByRole('link', { name: 'Lesbarer Verbund' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    const first = await notice('Speicher voll');
    const firstAlert = first.querySelector('[role="alert"]');
    const exportButton = within(first).getByRole('button', { name: 'Sicherung exportieren' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Anlegen' })).toBeEnabled());
    exportButton.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
        await waitFor(() => expect(screen.getByText('Speicher voll').closest('[role="alert"]')).not.toBe(firstAlert), { timeout: 5000 });
    expect(within(await notice('Speicher voll')).getByRole('button', { name: 'Sicherung exportieren' })).toBe(exportButton);
    expect(screen.getAllByText('Speicher voll')).toHaveLength(1);
    expect(document.activeElement).toBe(exportButton);
    // Passive Quota-Vorwarnung bleibt bei erneuter Schätzung stabil (kein Attempt, kein Knotenwechsel).
    const passive = withNotice([], 'quota-warning');
    expect(withNotice(passive, 'quota-warning')).toBe(passive);
  });

  it('Multi-Tab-Konflikt mit „Neu laden“, das den Stand neu liest', async () => {
    const listVerbuende = vi.fn(() => ok([VERBUND]));
    renderWith(fakePort({ listVerbuende, renameVerbund: () => fail('WORKSPACE_SAVE_CONFLICT') }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Anders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    const conflict = await notice('In einem anderen Tab geändert');
    const reads = listVerbuende.mock.calls.length;
    fireEvent.click(within(conflict).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(screen.queryByText('In einem anderen Tab geändert')).not.toBeInTheDocument());
    expect(listVerbuende.mock.calls.length).toBeGreaterThan(reads);
  });

  it('verwendet beim Umbenennen und Löschen eines zugeordneten Verbunds die geladenen Vergleichswerte', async () => {
    const scope = { scopeId: crypto.randomUUID() as ScopeId, name: 'Bereich', createdAt: VERBUND.createdAt, savedAt: VERBUND.savedAt, items: [] as const, evidence: [] as const };
    let member = { ...VERBUND, scopeId: scope.scopeId };
    const renameVerbund = vi.fn((_id, name: string) => {
      member = { ...member, name, savedAt: '2026-10-19T00:00:01.000Z' };
      return ok(member);
    });
    const deleteVerbund = vi.fn(() => ok(undefined));
    renderWith(fakePort({ listVerbuende: () => ok([member]), listScopes: () => ok([scope]), renameVerbund, deleteVerbund }));
    fireEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    fireEvent.change(screen.getByLabelText('Neuer Name'), { target: { value: 'Anders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await screen.findByRole('link', { name: 'Anders' });
    const scopeStand = { scopeId: scope.scopeId, savedAt: scope.savedAt };
    expect(renameVerbund).toHaveBeenCalledExactlyOnceWith(VERBUND.verbundId, 'Anders', { savedAt: VERBUND.savedAt, scope: scopeStand });
    fireEvent.click(screen.getByRole('button', { name: 'Löschen…' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(deleteVerbund).toHaveBeenCalledExactlyOnceWith(VERBUND.verbundId, { savedAt: member.savedAt, scope: scopeStand }));
  });

  it('bietet nach gescheiterter Migration einen Rettungsexport ohne normalen Store', async () => {
    const open = vi.fn(() => Promise.resolve(failure(new StorageFailure('WORKSPACE_MIGRATION_FAILED'))));
    renderAppShell([buildWorkspaceIndexUrl()], {
      shell: () => (
        <CatalogContext.Provider value={catalogState}>
          <WorkspaceProvider open={open}><AppShell /></WorkspaceProvider>
        </CatalogContext.Provider>
      ),
    });
    const failed = await notice('Migration fehlgeschlagen');
    expect(within(failed).getByText(/Vorzustand bleibt unverändert/)).toBeInTheDocument();
    expect(within(failed).getByRole('button', { name: 'Sicherung exportieren' })).toBeEnabled();
  });

  it('versucht ein gescheitertes Öffnen über „Neu laden“ erneut', async () => {
    const open = vi.fn()
      .mockResolvedValueOnce(failure(new StorageFailure('WORKSPACE_OPEN_TIMEOUT')))
      .mockResolvedValue({ ok: true, value: fakePort() });
    renderAppShell([buildWorkspaceIndexUrl()], {
      shell: () => (
        <CatalogContext.Provider value={catalogState}>
          <WorkspaceProvider open={open}><AppShell /></WorkspaceProvider>
        </CatalogContext.Provider>
      ),
    });
    const failed = await notice('Speicher nicht verfügbar');
    fireEvent.click(within(failed).getByRole('button', { name: 'Neu laden' }));
    expect(await screen.findByRole('link', { name: 'Lesbarer Verbund' })).toBeInTheDocument();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('zeigt auf einer Verbundroute nach gescheitertem Öffnen einen Fehlerzustand statt eines Dauerladens', async () => {
    const open = vi.fn()
      .mockResolvedValueOnce(failure(new StorageFailure('WORKSPACE_OPEN_TIMEOUT')))
      .mockResolvedValue({ ok: true, value: fakePort() });
    renderAppShell([buildVerbundUrl(VERBUND.verbundId)], {
      shell: () => (
        <CatalogContext.Provider value={catalogState}>
          <WorkspaceProvider open={open}><AppShell /></WorkspaceProvider>
        </CatalogContext.Provider>
      ),
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Informationsverbund nicht lesbar' })).toBeInTheDocument();
    expect(screen.queryByText('Informationsverbund wird geladen…')).not.toBeInTheDocument();
    const failed = await notice('Speicher nicht verfügbar');
    fireEvent.click(within(failed).getByRole('button', { name: 'Neu laden' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Lesbarer Verbund' })).toBeInTheDocument();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('meldet auf der Übersicht nach gescheitertem Öffnen keinen laufenden Öffnungsvorgang', async () => {
    renderAppShell([buildWorkspaceIndexUrl()], {
      shell: () => (
        <CatalogContext.Provider value={catalogState}>
          <WorkspaceProvider open={() => fail('WORKSPACE_OPEN_TIMEOUT')}><AppShell /></WorkspaceProvider>
        </CatalogContext.Provider>
      ),
    });
    await notice('Speicher nicht verfügbar');
    expect(screen.getByText('Speicher nicht verfügbar', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText('Speicher wird geöffnet…')).not.toBeInTheDocument();
  });

  it('öffnet den Speicher auf dem Katalogpfad nicht', async () => {
    const open = vi.fn(() => ok(fakePort()));
    renderAppShell(['/katalog/gspp'], {
      shell: () => (
        <CatalogContext.Provider value={catalogState}>
          <WorkspaceProvider open={open}><AppShell /></WorkspaceProvider>
        </CatalogContext.Provider>
      ),
    });
    expect(await screen.findByRole('heading', { name: 'Katalogansicht' })).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });
});
