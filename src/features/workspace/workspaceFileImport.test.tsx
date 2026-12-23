import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { StorageFailure, failure } from '@/adapters/workspaceStorageFailure';
import { buildStationUrl } from '@/app/routes';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { mainLandmark as main, renderWorkspaceArea } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace, seedWorkspace, type SeededWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());

let seeded: SeededWorkspace;
beforeEach(async () => { seeded = await seedWorkspace(); });
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

describe.each([
  { station: 'profile', rootType: 'profile', label: 'Profil' },
  { station: 'ssp', rootType: 'system-security-plan', label: 'SSP' },
  { station: 'assessment', rootType: 'assessment-results', label: 'Prüfergebnisse' },
] as const)('Dateiaufnahme $label', ({ station, rootType, label }) => {
  const bytes = () => new TextEncoder().encode(JSON.stringify(makeSchemaValidOscalDocument(rootType, '1.2.2'))).buffer;
  async function upload(file = new File([bytes()], 'lokal.json')) {
    await within(main()).findByRole('button', { name: `${label}-Datei einlesen` });
    fireEvent.change(main().querySelector('input[type="file"]')!, { target: { files: [file] } });
  }

  it.each(['Stations', 'Verbund'] as const)('beginnt nach einem %swechsel keine Aufnahme aus verzögerten Bytes', async (target) => {
    let finish!: (value: ArrayBuffer) => void;
    const file = new File([''], 'lokal.json');
    vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const gate = await import('@/adapters/oscalImportGate');
    const check = vi.spyOn(gate, 'importClass2OscalDocument');
    const add = vi.spyOn(WorkspaceStore.prototype, 'addDocument');
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    await upload(file);
    const next = buildStationUrl(target === 'Verbund' ? seeded.otherVerbundId : seeded.verbundId, target === 'Verbund' ? station : 'poam');
    await act(() => router.navigate(next));
    await act(async () => { finish(bytes()); });
    expect(router.state.location.pathname).toBe(next);
    expect(check).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it('bricht nach einem Verbundwechsel auch die zweite Schemaprüfung vor dem Schreiben ab', async () => {
    const gate = await import('@/adapters/oscalImportGate');
    const original = gate.importClass2OscalDocument;
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const checks = vi.spyOn(gate, 'importClass2OscalDocument').mockImplementation(async (...args) => {
      if (checks.mock.calls.length === 2) await waiting;
      return original(...args);
    });
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    await upload();
    await waitFor(() => expect(checks).toHaveBeenCalledTimes(2));
    const next = buildStationUrl(seeded.otherVerbundId, station);
    await act(() => router.navigate(next));
    await act(async () => { finish(); await Promise.all(checks.mock.results.map(result => result.value)); });
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
    expect(router.state.location.pathname).toBe(next);
  });

  it('navigiert nach einem Verbundwechsel auch bei verspätetem Speicherabschluss nicht zurück', async () => {
    const original = WorkspaceStore.prototype.addDocument;
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    let committed = false;
    const add = vi.spyOn(WorkspaceStore.prototype, 'addDocument').mockImplementation(async function (this: WorkspaceStore, ...args) {
      const result = await original.apply(this, args);
      committed = true;
      await waiting;
      return result;
    });
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    await upload();
    await waitFor(() => expect(committed).toBe(true));
    const next = buildStationUrl(seeded.otherVerbundId, station);
    await act(() => router.navigate(next));
    await act(async () => { finish(); await add.mock.results[0].value; });
    expect(router.state.location.pathname).toBe(next);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
  });

  it('nimmt bei doppeltem Dateiereignis nur einmal auf', async () => {
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    const add = vi.spyOn(WorkspaceStore.prototype, 'addDocument');
    await within(main()).findByRole('button', { name: `${label}-Datei einlesen` });
    const input = main().querySelector('input[type="file"]')!;
    const file = new File([bytes()], 'lokal.json');
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(router.state.location.pathname).toContain('/dokument/'));
    expect(add).toHaveBeenCalledOnce();
  });

  it('bietet bei fehlgeschlagenem Nachladen den vorhandenen Wiederholungsweg ohne erneute Aufnahme', async () => {
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    await within(main()).findByRole('button', { name: `${label}-Datei einlesen` });
    const original = WorkspaceStore.prototype.addDocument;
    vi.spyOn(WorkspaceStore.prototype, 'addDocument').mockImplementation(async function (this: WorkspaceStore, ...args) {
      const result = await original.apply(this, args);
      vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockResolvedValueOnce(failure(new StorageFailure('WORKSPACE_STORAGE_FAILED')));
      return result;
    });
    await upload();
    await within(main()).findByRole('heading', { name: 'Informationsverbund nicht lesbar' });
    fireEvent.click(within(main()).getByRole('button', { name: 'Neu laden' }));
    expect(await within(main()).findByRole('button', { name: `${label}-Datei einlesen` })).toBeEnabled();
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
    expect(router.state.location.pathname).toBe(buildStationUrl(seeded.verbundId, station));
  });
});

describe('Fehlende Profil-Pflichtangabe (GSPP-778)', () => {
  it.each([
    ['title', 'Titel fehlt.'],
    ['version', 'Versionsangabe fehlt.'],
    ['last-modified', 'Änderungsdatum fehlt.'],
  ] as const)('benennt metadata.%s deutsch, legt nichts an und erlaubt die korrigierte Datei erneut', async (field, text) => {
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    const button = await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    const document = makeSchemaValidOscalDocument('profile', '1.2.2');
    const profile = document.profile as Record<string, unknown>;
    const metadata = { ...(profile.metadata as Record<string, unknown>) };
    delete metadata[field];
    const invalid = JSON.stringify({ profile: { ...profile, metadata } });

    fireEvent.change(input, { target: { files: [new File([invalid], 'profil.json')] } });

    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveTextContent(`metadata.${field}`);
    expect(alert).toHaveTextContent('json-schema · OSCAL_SCHEMA_REQUIRED_PROPERTY_MISSING');
    expect(button.getAttribute('aria-describedby')).toBe(alert.id);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);

    fireEvent.change(input, { target: { files: [new File([JSON.stringify(document)], 'profil.json')] } });
    await waitFor(() => expect(router.state.location.pathname).toContain('/dokument/'));
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
  });

  it('meldet einen Speicherfehler beim Import, legt nichts an und erlaubt die Datei erneut', async () => {
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    const button = await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    vi.spyOn(WorkspaceStore.prototype, 'addDocument')
      .mockResolvedValueOnce(failure(new StorageFailure('WORKSPACE_STORAGE_FAILED')));
    const document = JSON.stringify(makeSchemaValidOscalDocument('profile', '1.2.2'));

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });

    const alert = (await within(main()).findByText(/domain · WORKSPACE_STORAGE_FAILED/))
      .closest('[role="alert"]')!;
    expect(alert).toHaveTextContent('Nicht aufgenommen:');
    expect(alert).toHaveTextContent('Die Datei wurde nicht gespeichert. Bitte die Seite neu laden und die Auswahl erneut versuchen.');
    expect(alert).not.toHaveTextContent('Speicherplatz prüfen');
    expect(alert).not.toHaveTextContent('Eine gültige OSCAL-Profil-JSON-Datei auswählen.');
    expect(button.getAttribute('aria-describedby')).toBe(alert.id);
    expect(button).toBeEnabled();
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });
    await waitFor(() => expect(router.state.location.pathname).toContain('/dokument/'));
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
  });

  it.each([
    ['WORKSPACE_VERBUND_NOT_FOUND', 'Der angezeigte Verbund wurde nicht gefunden. Bitte die Seite neu laden.'],
    ['WORKSPACE_SCHEMA_NEWER', 'Die Datei wurde nicht gespeichert. Das Speicherschema ist neuer als diese Anwendung; das Schreiben ist gesperrt.'],
    ['WORKSPACE_QUOTA_EXCEEDED', 'Die Datei wurde nicht gespeichert. Bitte Speicherplatz prüfen und die Auswahl erneut versuchen.'],
  ] as const)('benennt den Speicherfehler %s korrekt statt pauschal Speicherplatz zu nennen', async (code, hint) => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    vi.spyOn(WorkspaceStore.prototype, 'addDocument')
      .mockResolvedValueOnce(failure(new StorageFailure(code)));
    const document = JSON.stringify(makeSchemaValidOscalDocument('profile', '1.2.2'));

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });

    const alert = (await within(main()).findByText(new RegExp(`domain · ${code}`)))
      .closest('[role="alert"]')!;
    expect(alert).toHaveTextContent(hint);
    if (code !== 'WORKSPACE_QUOTA_EXCEEDED') expect(alert).not.toHaveTextContent('Speicherplatz prüfen');
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
  });

  it.each([
    ['bleibt bei einer unbekannten Pflichtangabe generisch', 'profile', 'Profil', 'oscal-version', 'fehlt.'],
    ['benennt die fehlende Profil-Pflichtangabe an einer fremden Zielstation nicht', 'ssp', 'SSP', 'title', 'Titel fehlt.'],
  ] as const)('%s', async (_name, station, label, field, absent) => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, station));
    await within(main()).findByRole('button', { name: `${label}-Datei einlesen` });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    const document = makeSchemaValidOscalDocument('profile', '1.2.2');
    const profile = document.profile as Record<string, unknown>;
    const metadata = { ...(profile.metadata as Record<string, unknown>) };
    delete metadata[field];

    fireEvent.change(input, { target: { files: [new File([JSON.stringify({ profile: { ...profile, metadata } })], 'profil.json')] } });

    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent('Nicht aufgenommen:');
    expect(alert).not.toHaveTextContent(absent);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
  });
});
