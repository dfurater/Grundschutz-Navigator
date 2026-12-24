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
    const codeLine = within(alert).getByText('json-schema · OSCAL_SCHEMA_REQUIRED_PROPERTY_MISSING');
    expect(codeLine.className).toContain('block');
    expect(codeLine.className).toContain('break-all');
    expect(alert.textContent!.indexOf('Eine gültige OSCAL-Profil-JSON-Datei auswählen.'))
      .toBeLessThan(alert.textContent!.indexOf('json-schema ·'));
    expect(button.getAttribute('aria-describedby')).toBe(alert.id);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);

    fireEvent.change(input, { target: { files: [new File([JSON.stringify(document)], 'profil.json')] } });
    await waitFor(() => expect(router.state.location.pathname).toContain('/dokument/'));
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
  });

  it.each([
    ['WORKSPACE_STORAGE_FAILED', 'Speicher nicht verfügbar'],
    ['WORKSPACE_VERBUND_NOT_FOUND', 'Speicher nicht verfügbar'],
    ['WORKSPACE_SCHEMA_NEWER', 'Schreibsperre'],
    ['WORKSPACE_QUOTA_EXCEEDED', 'Speicher voll'],
  ] as const)('zeigt bei Speicherfehler %s nur die zentrale Meldung, legt nichts an und erlaubt die Datei erneut', async (code, title) => {
    const { router } = renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    const button = await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    vi.spyOn(WorkspaceStore.prototype, 'addDocument')
      .mockResolvedValueOnce(failure(new StorageFailure(code)));
    const document = JSON.stringify(makeSchemaValidOscalDocument('profile', '1.2.2'));

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });

    const alert = await within(main()).findByText(title);
    expect(within(main()).getAllByRole('alert')).toHaveLength(1);
    expect(alert.closest('[role="alert"]')).not.toHaveTextContent('Nicht aufgenommen');
    expect(main()).not.toHaveTextContent(code);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
    // Schreibsperre (neueres Schema) deaktiviert die Aufnahme zentral bis zum Neuladen.
    if (code === 'WORKSPACE_SCHEMA_NEWER') { expect(button).toBeDisabled(); return; }
    expect(button).toBeEnabled();

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });
    await waitFor(() => expect(router.state.location.pathname).toContain('/dokument/'));
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(6);
  });

  it('kündigt zwei gleichartige Speicherablehnungen beim Dateiimport erneut an, ohne Duplikat, Button stabil', async () => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    const button = await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    vi.spyOn(WorkspaceStore.prototype, 'addDocument')
      .mockResolvedValue(failure(new StorageFailure('WORKSPACE_QUOTA_EXCEEDED')));
    const document = JSON.stringify(makeSchemaValidOscalDocument('profile', '1.2.2'));

    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });
    const firstTitle = await within(main()).findByText('Speicher voll');
    const firstAlert = firstTitle.closest('[role="alert"]');
    const exportButton = within(main()).getByRole('button', { name: 'Sicherung exportieren' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(input, { target: { files: [new File([document], 'profil.json')] } });
    await waitFor(() => expect(within(main()).getByText('Speicher voll').closest('[role="alert"]')).not.toBe(firstAlert));
    expect(within(main()).getAllByText('Speicher voll')).toHaveLength(1);
    expect(within(main()).getByRole('button', { name: 'Sicherung exportieren' })).toBe(exportButton);
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
  });

  it('bleibt bei einer unbekannten Pflichtangabe generisch und erreicht den Required-Code', async () => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    const document = makeSchemaValidOscalDocument('profile', '1.2.2');
    const profile = { ...(document.profile as Record<string, unknown>) };
    delete profile.imports;

    fireEvent.change(input, { target: { files: [new File([JSON.stringify({ profile })], 'profil.json')] } });

    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent('Nicht aufgenommen:');
    expect(alert).toHaveTextContent('json-schema · OSCAL_SCHEMA_REQUIRED_PROPERTY_MISSING');
    expect(alert).not.toHaveTextContent('fehlt.');
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
  });

  it('benennt die fehlende Profil-Pflichtangabe an einer fremden Zielstation nicht', async () => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'ssp'));
    await within(main()).findByRole('button', { name: 'SSP-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    const document = makeSchemaValidOscalDocument('profile', '1.2.2');
    const profile = document.profile as Record<string, unknown>;
    const metadata = { ...(profile.metadata as Record<string, unknown>) };
    delete metadata.title;

    fireEvent.change(input, { target: { files: [new File([JSON.stringify({ profile: { ...profile, metadata } })], 'profil.json')] } });

    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent('Nicht aufgenommen:');
    expect(alert).not.toHaveTextContent('Titel fehlt.');
    expect(await readStore(store => store.listDocuments(seeded.verbundId))).toHaveLength(5);
  });

  it('holt den Fokus nach Ablehnung zum Dateiauslöser zurück, aber nicht nach bewusstem Wechsel', async () => {
    renderWorkspaceArea(buildStationUrl(seeded.verbundId, 'profile'));
    const button = await within(main()).findByRole('button', { name: 'Profil-Datei einlesen' });
    const input = main().querySelector<HTMLInputElement>('input[type="file"]')!;
    const document = makeSchemaValidOscalDocument('profile', '1.2.2');
    const profile = document.profile as Record<string, unknown>;
    const metadata = { ...(profile.metadata as Record<string, unknown>) };
    delete metadata.title;
    const invalid = JSON.stringify({ profile: { ...profile, metadata } });

    button.focus();
    fireEvent.click(button);
    fireEvent.change(input, { target: { files: [new File([invalid], 'profil.json')] } });
    button.blur(); // jsdom deaktiviert ohne Fokusverlust; Browser gibt ihn an <body>.
    await within(main()).findByRole('alert');
    await waitFor(() => expect(globalThis.document.activeElement).toBe(button));

    // Bewusster Wechsel während der Prüfung: kein Zurückholen, auch nach Blur.
    const other = within(main()).getAllByRole('button').find(candidate => candidate !== button)!;
    fireEvent.click(button);
    fireEvent.change(input, { target: { files: [new File([invalid], 'profil.json')] } });
    other.focus();
    other.blur();
    await waitFor(() => expect(button).toBeEnabled());
    expect(globalThis.document.activeElement).not.toBe(button);
  });
});
