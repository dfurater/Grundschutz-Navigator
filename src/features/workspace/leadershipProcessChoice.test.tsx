// Prozesswahl einer Leitungsvorgabe unter Neulesen, Konflikten, Vergleichsübernahme und Navigation (GSPP-736).
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeLocks } from '@/test/fakeLocks';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { AppShell } from '@/app/AppShell';
import { emptyRiskFramework } from '@/domain/riskFramework';
import { validScopeItem } from '@/domain/scopeItems';
import { processReferenceText } from '@/features/workspace/ScopeFoundationsSummary';
import { useWorkspace } from '@/hooks/useWorkspace';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider, type WorkspaceContextValue } from '@/state/WorkspaceContext';
import { renderAppShell } from '@/test/renderAppShell';
import { EMPTY_CATALOG_STATE, mainLandmark, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const change = (label: string, value: string) => fireEvent.change(main().getByLabelText(label), { target: { value } });
const add = () => main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' });

beforeEach(installFakeLocks);
afterEach(() => { vi.restoreAllMocks(); });

async function openAdd() {
  const button = await main().findByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' }, WAIT);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(main().getByRole('heading', { name: 'Leitungsvorgaben erfassen' })).toHaveFocus();
}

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
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, unknown?]) => ok({ ...SCOPE, items: [args[2]] } as WorkspaceScope));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([SCOPE]), listScopeProcesses: (() => listing()) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = await chooseNord();
  listing = () => fail('WORKSPACE_STORAGE_FAILED');
  act(() => announceFromOtherTab());
  await main().findByText('Die Geschäftsprozesse des Anwendungsbereichs sind nicht gelesen.', {}, WAIT);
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

const SUED = { uuid: '33333333-0000-4000-8000-000000000002', title: 'Gewerbeanmeldung' };
const vorlage = (processUuid: string): ScopeContextItem => ({
  itemId: '44444444-0000-4000-8000-000000000001', category: 'leadership-input', content: 'Schutzbedarf',
  details: { purpose: 'process-protection', request: 'Anfrage', process: { verbundId: VERBUND, sspLocalId: NORD.localId, processUuid } },
  source: { label: 'Workshop', issuedAt: '2026-11-01' }, responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
});

it('behält die Prozesswahl bei einem Konflikt am Anwendungsbereich und speichert sie nach der Vergleichsübernahme', async () => {
  let scope = SCOPE;
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, unknown?]) => (
    args[1] === scope.savedAt ? ok({ ...scope, items: [args[2]] } as WorkspaceScope) : fail('WORKSPACE_SAVE_CONFLICT')));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => ok([NORD]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = await chooseNord();
  scope = { ...SCOPE, savedAt: '2026-11-20T00:00:00.000Z' };
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  const accept = await main().findByRole('button', { name: 'Als Vergleichsstand übernehmen' }, WAIT);
  expect(select).toHaveDisplayValue('Nord · SSP Nord · Bürgerantrag');
  fireEvent.click(accept);
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(saveScopeItem.mock.calls[1][2].details).toMatchObject({ process: { processUuid: NORD.processes[0].uuid } });
  expect(saveScopeItem.mock.calls[1][3]).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

it('behält eine neue Prozesswahl im Entwurf über eine Navigation und nimmt bei der Neuwahl die aktuellen Vergleichswerte', async () => {
  let current = NORD;
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, { savedAt: string }?]) => (
    args[3]?.savedAt === current.savedAt ? ok({ ...SCOPE, items: [args[2]] } as WorkspaceScope) : fail('WORKSPACE_SAVE_CONFLICT')));
  const { router } = renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([SCOPE]), listScopeProcesses: () => ok([current]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeUrl(SCOPE.scopeId));
  fireEvent.click(await main().findByRole('link', { name: 'Grundlagen öffnen' }, WAIT));
  await openAdd();
  change('Anlass', 'process-protection');
  await chooseNord();
  await act(() => router.navigate(-1));
  current = { ...NORD, savedAt: '2026-11-03T00:00:00.000Z' };
  fireEvent.click(await main().findByRole('link', { name: 'Grundlagen öffnen' }, WAIT));
  await openAdd();
  expect(main().getByLabelText('Geschäftsprozess')).toHaveDisplayValue('Nord · SSP Nord · Bürgerantrag');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await main().findByText(/Wählen Sie den Geschäftsprozess erneut/, {}, WAIT);
  expect(saveScopeItem.mock.calls[0][3]).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
  await chooseNord();
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(saveScopeItem.mock.calls[1][3]).toEqual({ savedAt: current.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

it('sendet nach Übernahme eines geänderten Bezugs für die Rückkehr zum alten Prozess Vergleichswerte', async () => {
  const both = { ...NORD, processes: [...NORD.processes, SUED] };
  const opened = { ...SCOPE, items: [vorlage(NORD.processes[0].uuid)] };
  // Ein anderer Tab hat den Bezug inzwischen auf den zweiten Prozess geändert.
  let scope: WorkspaceScope = opened;
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, unknown?]) => (
    args[1] === scope.savedAt ? ok({ ...scope, items: [args[2]] } as WorkspaceScope) : fail('WORKSPACE_SAVE_CONFLICT')));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => ok([both]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Leitungsvorgaben: Eintrag 1 bearbeiten' }, WAIT));
  scope = { ...SCOPE, savedAt: '2026-11-20T00:00:00.000Z', items: [vorlage(SUED.uuid)] };
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  fireEvent.click(await main().findByRole('button', { name: 'Als Vergleichsstand übernehmen' }, WAIT));
  const select = main().getByLabelText('Geschäftsprozess');
  const choice = within(select).getByRole('option', { name: 'Nord · SSP Nord · Bürgerantrag' }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: choice.value } });
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(saveScopeItem).toHaveBeenCalledTimes(2), WAIT);
  expect(saveScopeItem.mock.calls[1][3]).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

let workspace: WorkspaceContextValue;
function Probe({ capture }: Readonly<{ capture: (value: WorkspaceContextValue) => void }>) { capture(useWorkspace()); return null; }

it('merkt beim Anlasswechsel einen gültigen Entwurf ohne ausgeblendeten Gegenstand oder Prozessbezug', async () => {
  renderAppShell([buildScopeFoundationsUrl(SCOPE.scopeId)], {
    shell: () => (
      <CatalogContext.Provider value={EMPTY_CATALOG_STATE}>
        <WorkspaceProvider open={() => ok(fakePort({ listScopes: () => ok([SCOPE]), listScopeProcesses: () => ok([NORD]) as never }))}>
          <Probe capture={(value) => { workspace = value; }} /><AppShell />
        </WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
  await openAdd();
  const draft = () => [...(workspace.foundationDrafts.get(SCOPE.scopeId)?.values() ?? [])][0];
  change('Anlass', 'other');
  change('Entscheidungsgegenstand', 'Beteiligung an ISMS-Projekten');
  change('Anlass', 'resources');
  expect(draft().input.details).toEqual({ purpose: 'resources' });
  expect(validScopeItem(draft().input)).toBe(true);
  change('Anlass', 'process-protection');
  await chooseNord();
  expect(draft().process).toEqual({ savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
  change('Anlass', 'policy');
  expect(draft().input.details).toEqual({ purpose: 'policy' });
  expect(draft().process).toBeUndefined();
  expect(validScopeItem(draft().input)).toBe(true);
});

it('unterscheidet gleichnamige Prozesse einer SSP in Auswahl und Übersicht über die Prozess-UUID', async () => {
  const [first] = NORD.processes;
  const second = { uuid: '44444444-0000-4000-8000-000000000002', title: 'Bürgerantrag' };
  const twins = { ...NORD, processes: [first, second] };
  let scope = SCOPE;
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, unknown?]) => {
    scope = { ...SCOPE, items: [args[2]] } as WorkspaceScope;
    return ok(scope);
  });
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => ok([twins]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = main().getByLabelText('Geschäftsprozess');
  const names = [first, second].map(entry => `Nord · SSP Nord · Bürgerantrag · Prozess-UUID ${entry.uuid.slice(0, 8)}…`);
  await within(select).findByRole('option', { name: names[1] }, WAIT);
  expect(within(select).getAllByRole('option').slice(1).map(option => option.textContent)).toEqual(names);
  fireEvent.change(select, { target: { value: (within(select).getByRole('option', { name: names[1] }) as HTMLOptionElement).value } });
  change('Entscheidungsbedarf', 'Schutzbedarf festlegen');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(saveScopeItem.mock.calls[0][2]).toMatchObject({ details: { process: { processUuid: second.uuid } } });
  expect(await main().findByText('Bürgerantrag · SSP Nord · Nord · Prozess-UUID 44444444…', {}, WAIT)).toBeVisible();
});

it('unterscheidet Prozesse, deren Titel sich nur im Leerraum unterscheiden, in der nativen Auswahl und der Übersicht', async () => {
  const [first] = NORD.processes;
  const spaced = { uuid: '44444444-0000-4000-8000-000000000002', title: 'Antrag  bearbeiten' };
  const twins = { ...NORD, processes: [{ ...first, title: 'Antrag bearbeiten' }, spaced] };
  let scope = SCOPE;
  const saveScopeItem = vi.fn(async (...args: [string, string, ScopeContextItem, unknown?]) => {
    scope = { ...SCOPE, items: [args[2]] } as WorkspaceScope;
    return ok(scope);
  });
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => ok([twins]) as never, saveScopeItem: saveScopeItem as never,
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await openAdd();
  change('Anlass', 'process-protection');
  const select = main().getByLabelText('Geschäftsprozess');
  await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3), WAIT);
  const options = within(select).getAllByRole('option').slice(1) as HTMLOptionElement[];
  expect(options.map(option => option.label)).toEqual([
    'Nord · SSP Nord · Antrag bearbeiten · Prozess-UUID 33333333…', 'Nord · SSP Nord · Antrag bearbeiten · Prozess-UUID 44444444…',
  ]);
  fireEvent.change(select, { target: { value: options[1].value } });
  change('Entscheidungsbedarf', 'Schutzbedarf festlegen');
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Speichern' })); });
  await waitFor(() => expect(add()).toHaveFocus(), WAIT);
  expect(saveScopeItem.mock.calls[0][2]).toMatchObject({ details: { process: { processUuid: spaced.uuid } } });
  expect(await main().findByText('Antrag bearbeiten · SSP Nord · Nord · Prozess-UUID 44444444…', {}, WAIT)).toBeVisible();
});

it('zeigt zwei Prozesse, die nur in der Übersicht gleich aussähen, dort mit verschiedenem Merkmal', () => {
  const betrieb = { ...NORD, title: 'Betrieb', processes: [{ uuid: '33333333-0000-4000-8000-000000000001', title: 'Antrag · Online' }] };
  const online = {
    ...NORD, localId: '22222222-0000-4000-8000-000000000002', rootUuid: 'r2', title: 'Online · Betrieb',
    processes: [{ uuid: '44444444-0000-4000-8000-000000000002', title: 'Antrag' }],
  };
  const ssps = [betrieb, online] as never;
  const texts = [betrieb, online].map(row => processReferenceText({ verbundId: row.verbundId, sspLocalId: row.localId, processUuid: row.processes[0].uuid } as never, ssps));
  expect(texts).toEqual(['Antrag · Online · Betrieb · Nord · Prozess-UUID 33333333…', 'Antrag · Online · Betrieb · Nord · Prozess-UUID 44444444…']);
});

it('behält beim Wiederöffnen einer Folgeversion die Stempel der ursprünglichen Prozesswahl', async () => {
  let current = NORD;
  const scope = { ...SCOPE, items: [vorlage(SUED.uuid)] };
  const saveScopeItem = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  const { router } = renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => ok([current]) as never, saveScopeItem,
  }), buildScopeUrl(scope.scopeId));
  const openVersion = async () => {
    fireEvent.click(await main().findByRole('link', { name: 'Grundlagen öffnen' }, WAIT));
    fireEvent.click(await main().findByRole('button', { name: 'Leitungsvorgaben: Eintrag 1 bearbeiten' }, WAIT));
    await main().findByRole('option', { name: 'Nord · SSP Nord · Bürgerantrag' }, WAIT);
    fireEvent.click(main().getByRole('button', { name: 'Neue Version anlegen…' }));
  };
  await openVersion();
  await chooseNord();
  await act(() => router.navigate(-1));
  current = { ...NORD, savedAt: '2026-11-03T00:00:00.000Z', verbundSavedAt: '2026-11-04T00:00:00.000Z' };
  await openVersion();
  fireEvent.click(main().getByRole('button', { name: 'Neue Version speichern' }));
  await main().findByText(/Wählen Sie den Geschäftsprozess erneut/, {}, WAIT);
  expect(saveScopeItem).toHaveBeenCalledWith(scope.scopeId, scope.savedAt, expect.anything(), { savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});

it('führt die Konfliktliste im offenen Rahmenentwurf auch ohne weitere Formulareingabe nach', async () => {
  const peer = vorlage(NORD.processes[0].uuid);
  const frame = {
    itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'other', riskFramework: emptyRiskFramework() },
    evidenceIds: [], conflictsWith: [peer.itemId], supersedes: [],
  } satisfies ScopeContextItem;
  const scope = { ...SCOPE, items: [peer, frame] };
  const written = { ...scope, savedAt: '2026-11-20T00:00:00.000Z', items: [peer, { ...frame, conflictsWith: [] }] };
  const port = fakePort({ listScopes: () => ok([scope]), saveScopeItem: () => ok(written) });
  renderAppShell([buildScopeFoundationsUrl(scope.scopeId)], {
    shell: () => (
      <CatalogContext.Provider value={EMPTY_CATALOG_STATE}>
        <WorkspaceProvider open={() => ok(port)}>
          <Probe capture={value => { workspace = value; }} /><AppShell />
        </WorkspaceProvider>
      </CatalogContext.Provider>
    ),
  });
  fireEvent.click(await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT));
  change('Prüfen bis (optional)', '2027-02-01');
  const draft = () => workspace.foundationDrafts.get(scope.scopeId)?.get(frame.itemId);
  expect(draft()?.input.conflictsWith).toEqual([peer.itemId]);
  fireEvent.click(main().getByRole('button', { name: /Kennzeichnung aufheben/ }));
  await waitFor(() => expect(draft()).toMatchObject({ base: written.savedAt, input: { conflictsWith: [], reviewDueAt: '2027-02-01' } }));
});

it('bindet den vorbelegten Prozess einer Folgeversion beim ersten erfolgreichen Lesen', async () => {
  const scope = { ...SCOPE, items: [vorlage(NORD.processes[0].uuid)] };
  const saveScopeItem = vi.fn(() => ok(scope));
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listScopeProcesses: () => pending.then(() => ok([NORD])) as never, saveScopeItem,
  }), buildScopeFoundationsUrl(scope.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Leitungsvorgaben: Eintrag 1 bearbeiten' }, WAIT));
  fireEvent.click(main().getByRole('button', { name: 'Neue Version anlegen…' }));
  change('Quelle', 'Richtlinie');
  await act(async () => { finish(); await pending; });
  await main().findByRole('option', { name: 'Nord · SSP Nord · Bürgerantrag' }, WAIT);
  await act(async () => { fireEvent.click(main().getByRole('button', { name: 'Neue Version speichern' })); });
  expect(saveScopeItem).toHaveBeenCalledWith(scope.scopeId, scope.savedAt, expect.objectContaining({ supersedes: [scope.items[0].itemId] }),
    { savedAt: NORD.savedAt, verbundSavedAt: NORD.verbundSavedAt });
});
