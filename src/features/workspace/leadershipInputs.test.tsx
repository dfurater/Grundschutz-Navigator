import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl } from '@/app/routes';
import type { JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const change = (label: string, value: string) => fireEvent.change(main().getByLabelText(label), { target: { value } });
const add = () => main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' });
const row = () => main().getByRole('heading', { name: 'Leitungsvorgaben', level: 3 }).parentElement as HTMLElement;

afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

function ssp(processTitle: string, rootUuid?: string) {
  const source = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': JsonObject };
  if (rootUuid) source['system-security-plan'].uuid = rootUuid;
  const [process] = readSspValue(source, ['system-implementation', 'components']) as JsonObject[];
  process.title = processTitle;
  return source;
}

async function addSsp(verbundId: VerbundId, source: unknown) {
  return readStore(store => store.addDocument(verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
}

async function openAdd() {
  const button = await main().findByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' }, WAIT);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(main().getByRole('heading', { name: 'Leitungsvorgaben erfassen' })).toHaveFocus();
}

function fillCommon(purpose: string) {
  change('Anlass', purpose);
  change('Entscheidungsbedarf', `Personal für das ISMS ${SENTINEL}`);
  change('Rahmenbedingungen', 'Vor Start bestätigen');
  change('Gültigkeit', 'Planungszeitraum 2027');
  change('Quelle', 'Ressourcenplanung 2027');
  change('Datum', '2026-11-01');
  change('Rolle', 'ISB');
  change('Zuständige Stelle', 'Sicherheitsorganisation');
}

it('erfasst eine Ressourcenvorlage, zeigt nach Reload „Erfasst“ und keine nachgewiesene Leitungsentscheidung', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const first = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openAdd();
  expect(main().queryByLabelText('Entscheidungsgegenstand')).toBeNull();
  expect(main().queryByLabelText('Geschäftsprozess')).toBeNull();
  fillCommon('resources');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(JSON.stringify(first.router.state.location) + document.title).not.toContain(SENTINEL);
  first.unmount();

  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await main().findByText(`Personal für das ISMS ${SENTINEL}`, {}, WAIT);
  expect(within(row()).getAllByText('Erfasst').length).toBeGreaterThan(0);
  expect(within(row()).getByText('Ressourcen')).toBeVisible();
  expect(within(row()).getByText('ISB · Sicherheitsorganisation')).toBeVisible();
  expect(within(row()).getByText('Leitungsentscheidung: nicht nachgewiesen')).toBeVisible();
});

it('zeigt den Entscheidungsgegenstand nur beim weiteren ISMS-Gegenstand und hält eine Vorlage ohne ihn offen', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openAdd();
  change('Anlass', 'other');
  expect(main().getByLabelText('Entscheidungsgegenstand')).toBeVisible();
  fillCommon('other');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(within(row()).getAllByText('Offen').length).toBeGreaterThan(0);
  expect(within(row()).getByText('Offene Angaben: Entscheidungsgegenstand')).toBeVisible();
  expect(within(row()).getByText('Weiterer ISMS-Gegenstand')).toBeVisible();
});

it('wählt nur Prozesse gespeicherter SSPs des Bereichs und zeigt nach Löschen der SSP den erhaltenen Bezug als nicht auflösbar', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = await readStore(store => store.createVerbund('Bürgerdienste', scope));
  const free = await readStore(store => store.createVerbund('Ohne Zuordnung'));
  const target = await addSsp(verbund.verbundId, ssp('Bürgerantrag'));
  await addSsp(free.verbundId, ssp('Fremder Prozess', 'dddddddd-0000-4000-8000-000000000001'));
  // Ein Entwurf mit weiterem Prozess ist nicht wählbar.
  const draft = ssp('Bürgerantrag');
  (readSspValue(draft, ['system-implementation', 'components']) as JsonObject[]).push({ uuid: crypto.randomUUID(), type: 'business-process', title: 'Nur im Entwurf', status: { state: 'operational' } });
  await readStore(store => store.autosaveDraft(target.localId, target.savedAt, null, draft));

  const { unmount } = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = main().getByLabelText('Geschäftsprozess');
  const choice = await within(select).findByRole('option', { name: 'Bürgerdienste · Synthetischer SSP für Prozess-CIA · Bürgerantrag' }, WAIT);
  expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual(['Bitte auswählen', choice.textContent]);
  fireEvent.change(select, { target: { value: (choice as HTMLOptionElement).value } });
  fillCommon('process-protection');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(within(row()).getByText('Bürgerantrag · Synthetischer SSP für Prozess-CIA · Bürgerdienste')).toBeVisible();
  expect(within(row()).getAllByText('Erfasst').length).toBeGreaterThan(0);
  unmount();

  await readStore(store => store.deleteDocument(target.localId));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await main().findByText('Offene Angaben: Prozess nicht auflösbar', {}, WAIT)).toBeVisible();
  expect(within(row()).getByText('Nicht auflösbar · Bezug bleibt gespeichert')).toBeVisible();
  const [stored] = await readStore(store => store.listScopes());
  expect((stored.items[0] as Extract<ScopeContextItem, { category: 'leadership-input' }>).details.process?.sspLocalId).toBe(target.localId);
});

it('nennt die Mehrdeutigkeit einer SSP-Root-UUID und behält den Bezug beim Bearbeiten', async () => {
  const verbundId = '11111111-0000-4000-8000-000000000001' as VerbundId;
  const process = { verbundId, sspLocalId: '22222222-0000-4000-8000-000000000001', processUuid: '33333333-0000-4000-8000-000000000001' };
  const item = {
    itemId: '44444444-0000-4000-8000-000000000001', category: 'leadership-input', content: SENTINEL,
    details: { purpose: 'process-protection', request: 'Schutzbedarf', constraints: 'Keine', validity: '2027', process },
    source: { label: 'Prozessliste', issuedAt: '2026-11-01' }, responsibility: { role: 'ISB', party: 'Stelle' },
    evidenceIds: [], conflictsWith: [], supersedes: [],
  } satisfies ScopeContextItem;
  const row1 = { verbundId, verbundName: 'Nord', verbundSavedAt: 'a', localId: process.sspLocalId, savedAt: 'b', title: 'SSP Nord', rootUuid: 'r', processes: [{ uuid: process.processUuid, title: 'Bürgerantrag' }] };
  const row2 = { ...row1, localId: '22222222-0000-4000-8000-000000000002', title: 'SSP Kopie' };
  const saveScopeItem = vi.fn(async (_scopeId: string, _expected: string, input: ScopeContextItem) => ok({ ...SCOPE, items: [input] } as WorkspaceScope));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [item] }]),
    listScopeProcesses: () => ok([row1, row2]) as never,
    saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  expect(await main().findByText('Offene Angaben: Prozess mehrdeutig: mehrere SSPs mit derselben Root-UUID', {}, WAIT)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag 1 bearbeiten' }));
  const select = main().getByLabelText('Geschäftsprozess');
  expect(select).toHaveDisplayValue('Bisheriger Bezug: Mehrdeutig · Bezug bleibt gespeichert');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(SCOPE.scopeId, SCOPE.savedAt, expect.objectContaining({ details: expect.objectContaining({ process }) }));
});

it('erhält den Entscheidungsgegenstand beim Wechsel des Anlasses und speichert ihn nur beim weiteren ISMS-Gegenstand', async () => {
  const saveScopeItem = vi.fn(async (_scopeId: string, _expected: string, input: ScopeContextItem) => ok({ ...SCOPE, items: [input] } as WorkspaceScope));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), saveScopeItem: saveScopeItem as never }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'other');
  change('Entscheidungsgegenstand', 'Beteiligung an ISMS-Projekten');
  change('Anlass', 'resources');
  expect(main().queryByLabelText('Entscheidungsgegenstand')).toBeNull();
  change('Anlass', 'other');
  expect(main().getByLabelText('Entscheidungsgegenstand')).toHaveValue('Beteiligung an ISMS-Projekten');
  change('Anlass', 'resources');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  expect(saveScopeItem.mock.calls[0][2].details).toEqual({ purpose: 'resources' });
});

/** Meldet ein Schreiben aus einem anderen Tab, wie es der Speicher dort nach jedem Schreiben tut. */
function announceFromOtherTab() { new BroadcastChannel('gspp-workspace-change').postMessage('anderer-tab'); }

const VERBUND = '11111111-0000-4000-8000-000000000001' as VerbundId;
const NORD = {
  verbundId: VERBUND, verbundName: 'Nord', verbundSavedAt: '2026-11-01T00:00:00.000Z', localId: '22222222-0000-4000-8000-000000000001',
  savedAt: '2026-11-02T00:00:00.000Z', title: 'SSP Nord', rootUuid: 'r', processes: [{ uuid: '33333333-0000-4000-8000-000000000001', title: 'Bürgerantrag' }],
};

async function chooseNord() {
  const select = main().getByLabelText('Geschäftsprozess');
  const choice = await within(select).findByRole('option', { name: 'Nord · SSP Nord · Bürgerantrag' }, WAIT);
  fireEvent.change(select, { target: { value: (choice as HTMLOptionElement).value } });
  return select;
}

it('lässt nach einem Konflikt nur am Prozessziel eine neue Auswahl mit frischen Vergleichswerten zu', async () => {
  let current = NORD;
  // Wie der Store: nur die Vergleichswerte des aktuellen Stands werden angenommen.
  const saveScopeItem = vi.fn(async (_scopeId: string, _expected: string, input: ScopeContextItem, process?: { savedAt: string }) => (
    process?.savedAt === current.savedAt ? ok({ ...SCOPE, items: [input] } as WorkspaceScope) : fail('WORKSPACE_SAVE_CONFLICT')));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([SCOPE]), listScopeProcesses: () => ok([current]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  await chooseNord();
  // Ein anderer Tab ändert die SSP nach der Wahl: Die Wahl behält ihre Vergleichswerte und führt zum Konflikt.
  current = { ...NORD, savedAt: '2026-11-03T00:00:00.000Z' };
  act(() => announceFromOtherTab());
  await waitFor(() => expect(within(main().getByLabelText('Geschäftsprozess')).getByRole('option', { name: 'Nord · SSP Nord · Bürgerantrag' })).toBeInTheDocument(), WAIT);
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  const alert = await main().findByText(/Wählen Sie den Geschäftsprozess erneut/);
  expect(alert).toHaveFocus();
  expect(saveScopeItem.mock.calls[0][3]).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
  expect(main().getByLabelText('Geschäftsprozess')).toHaveValue('');
  expect(main().getByRole('button', { name: 'Speichern' })).toBeEnabled();
  expect(main().queryByRole('button', { name: 'Als Vergleichsstand übernehmen' })).toBeNull();
  await chooseNord();
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(saveScopeItem).toHaveBeenCalledTimes(2);
  expect(saveScopeItem.mock.calls[1][3]).toEqual({ savedAt: current.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

it('behält eine neue Prozesswahl, während die SSPs neu gelesen werden oder das Lesen scheitert', async () => {
  let listing: () => ReturnType<typeof ok> = () => ok([NORD]);
  const saveScopeItem = vi.fn(async (_scopeId: string, _expected: string, input: ScopeContextItem) => ok({ ...SCOPE, items: [input] } as WorkspaceScope));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([SCOPE]), listScopeProcesses: (() => listing()) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = await chooseNord();
  listing = () => fail('WORKSPACE_STORAGE_FAILED');
  act(() => announceFromOtherTab());
  await main().findByText('Die Geschäftsprozesse des Anwendungsbereichs werden gelesen.', {}, WAIT);
  expect(select).toHaveDisplayValue('Gewählt: Nord · SSP Nord · Bürgerantrag');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  expect(saveScopeItem.mock.calls[0][2].details).toMatchObject({ process: { verbundId: VERBUND, sspLocalId: NORD.localId, processUuid: NORD.processes[0].uuid } });
  expect(saveScopeItem.mock.calls[0][3]).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

it('nennt bei ausschließlich mehrdeutigen Prozessen die Mehrdeutigkeit statt fehlender Prozesse', async () => {
  const twin = { ...NORD, localId: '22222222-0000-4000-8000-000000000002', title: 'SSP Kopie' };
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), listScopeProcesses: () => ok([NORD, twin]) as never }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  expect(await main().findByText(/Kein Geschäftsprozess ist eindeutig zuordenbar/, {}, WAIT)).toBeVisible();
  expect(within(main().getByLabelText('Geschäftsprozess')).getAllByRole('option')).toHaveLength(1);
});
