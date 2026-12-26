import 'fake-indexeddb/auto';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import type { MethodikDecision, MethodikResult } from '@/domain/methodikDecision';
import { scopeBoundaryInput } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { LocalId, WorkspaceScope } from '@/domain/workspaceModel';
import type { WorkspacePort } from '@/state/workspaceVerbundView';
import { SCOPE, VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { restoreVerbundBackup } from '@/test/restoreWorkspaceBackup';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => {
  const { processClass2OscalBytes } = await import('@/domain/oscalClass2Import');
  return { importClass2OscalDocument: processClass2OscalBytes };
});
vi.mock('@/adapters/workspaceBackup', async () => (await import('@/test/workspaceNodeWorkers')).inProcessBackupParser());
vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

afterEach(async () => { await resetWorkspace(); });

const ids = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const role = (n: number, name: string, designated = false): ScopeContextItem => ({
  itemId: ids(n), category: 'roles', details: { role: name, ...(designated ? { designation: 'institution-management' } : {}) },
  evidenceIds: [], conflictsWith: [], supersedes: [],
});
const LEAD = role(1, 'Behördenleitung', true);
const ISB = role(2, 'ISB');

const main = () => within(mainLandmark());
const card = () => within(main().getByRole('region', { name: 'Abgrenzung' }));
const panel = () => within(main().getByRole('region', { name: 'Leitungsfreigabe der Abgrenzung' }));
const dialog = () => within(screen.getByRole('alertdialog'));
const button = (name: string) => panel().getByRole('button', { name });
/** Wert einer Zeile im Freigabeblock. */
const row = (term: string) => panel().getByText(term, { selector: 'dt' }).nextElementSibling;
const fill = (label: string, text: string) => fireEvent.change(dialog().getByLabelText(label), { target: { value: text } });
// jsdom meldet keine Desktop-Breite; der Dialog trägt dort die kurzen Beschriftungen.
const confirm = (name: 'Freigeben' | 'Zurücknehmen') => fireEvent.click(dialog().getByRole('button', { name }));
const stored = async (id = 0) => (await readStore(store => store.listScopes()))[id];
const decisions = async () => readStore(async store => store.listMethodikDecisions((await store.listScopes().then(result => result.ok ? result.value : []))[0].scopeId));

async function seed(...roles: readonly ScopeContextItem[]): Promise<WorkspaceScope> {
  const created = await readStore(store => store.createScope('Landesamt Nord'));
  let scope = await readStore(store => store.saveScopeBoundary(created.scopeId, created.savedAt, {
    ...scopeBoundaryInput(undefined), interfaces: 'Portal', sourceLabel: 'Abgrenzungsvermerk', sourceVersion: 'v2',
  }));
  for (const item of roles) scope = await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, item));
  return scope;
}

async function openEditor(scopeId: string) {
  const view = renderWorkspaceArea(buildScopeUrl(scopeId));
  await main().findByRole('region', { name: 'Abgrenzung' });
  await waitFor(() => expect(card().getByRole('button', { name: /Abgrenzung bearbeiten/ })).toBeEnabled());
  fireEvent.click(card().getByRole('button', { name: /Abgrenzung bearbeiten/ }));
  await panel().findByText('Stand');
  return view;
}

async function approve(party = 'Leitung Nord') {
  fireEvent.click(panel().getByRole('button', { name: /^(Freigabe dokumentieren|Erneut freigeben)…$/ }));
  fill('Partei', party);
  fill('Begründung', 'Vorlage geprüft');
  confirm('Freigeben');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
}

/** Meldung eines anderen Tabs; der eigene Tab überhört seine eigenen Meldungen. */
function announceOtherTab() {
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer Tab');
  channel.close();
}

it('nennt ohne erfasste Rolle den Weg zu den Rollen und sperrt die Freigabe', async () => {
  const scope = await seed();
  await openEditor(scope.scopeId);
  expect(panel().getByText('Freigabe nicht möglich')).toBeVisible();
  expect(button('Freigabe dokumentieren…')).toBeDisabled();
  expect(panel().getByRole('link', { name: /Rollen erfassen/ })).toHaveAttribute('href', buildScopeFoundationsUrl(scope.scopeId));
});

it('sperrt die Freigabe ohne erfasste Abgrenzung', async () => {
  const scope = await readStore(store => store.createScope('Leer'));
  await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, LEAD));
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: /Abgrenzung erfassen/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  expect(await panel().findByText('Abgrenzung nicht erfasst.')).toBeVisible();
  expect(button('Freigabe dokumentieren…')).toBeDisabled();
});

it('weist fehlende Pflichtangaben am Feld aus und dokumentiert dann Freigabe und Rücknahme', async () => {
  const user = userEvent.setup();
  const scope = await seed(LEAD, ISB);
  await openEditor(scope.scopeId);
  expect(panel().getByText('Freigabe fehlt')).toBeVisible();
  button('Freigabe dokumentieren…').focus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('alertdialog', { name: 'Freigabe dokumentieren · Abgrenzung' })).toHaveAttribute('aria-modal', 'true');
  expect(dialog().getByLabelText('Partei')).toHaveFocus();
  // Rollen gehören nicht zum gebundenen Stand (methodikProjection) und zählen deshalb nicht mit.
  expect(dialog().getByText('0 Einträge in 0 von 7 Kategorien')).toBeVisible();
  // Genau eine gekennzeichnete Rolle ist vorbelegt.
  expect(dialog().getByRole('combobox', { name: 'Rolle' })).toHaveDisplayValue('Behördenleitung · Institutionsleitung');
  fill('Freigegeben am', '');
  confirm('Freigeben');
  expect(dialog().getByLabelText('Partei')).toHaveAccessibleDescription('Partei fehlt.');
  expect(dialog().getByLabelText('Freigegeben am')).toHaveAccessibleDescription('Datum fehlt.');
  expect(dialog().getByLabelText('Begründung')).toHaveAccessibleDescription('Begründung fehlt.');
  expect(dialog().getByLabelText('Partei')).toHaveFocus();
  expect(await decisions()).toEqual([]);

  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(button('Freigabe dokumentieren…')).toHaveFocus();
  fireEvent.click(button('Freigabe dokumentieren…'));
  // Ohne Speicherkonflikt beginnt der Dialog leer.
  expect(dialog().getByLabelText('Begründung')).toHaveValue('');
  fill('Partei', 'Leitung Nord');
  fill('Freigegeben am', '2026-12-02');
  fill('Gilt bis (optional)', '2999-12-31');
  fill('Begründung', 'Vorlage geprüft');
  confirm('Freigeben');
  await waitFor(() => expect(button('Freigabe zurücknehmen…')).toHaveFocus());
  expect(panel().getByRole('status')).toHaveTextContent('Freigabe dokumentiert');
  expect(row('Stand')).toHaveTextContent('Freigegeben');
  expect(row('Freigegeben am')).toHaveTextContent('02.12.2026');
  expect(row('Rolle')).toHaveTextContent('Behördenleitung · Institutionsleitung');
  expect(row('Partei')).toHaveTextContent('Leitung Nord');
  expect(row('Begründung')).toHaveTextContent('Vorlage geprüft');
  expect(row('Gilt bis')).toHaveTextContent('31.12.2999');
  const [approval] = await decisions();
  expect(approval).toMatchObject({ decision: 'approved', party: 'Leitung Nord', decidedAt: '2026-12-02T12:00:00Z', validUntil: '2999-12-31', role: { itemId: LEAD.itemId } });

  fireEvent.click(button('Freigabe zurücknehmen…'));
  expect(dialog().getByLabelText('Anlass')).toHaveFocus();
  expect(dialog().queryByLabelText('Gilt bis (optional)')).toBeNull();
  fill('Partei', 'Leitung Nord');
  confirm('Zurücknehmen');
  expect(dialog().getByLabelText('Anlass')).toHaveAccessibleDescription('Anlass fehlt.');
  fill('Zurückgenommen am', '2026-12-03');
  fill('Anlass', 'Neu bewerten');
  confirm('Zurücknehmen');
  await waitFor(() => expect(button('Freigabe dokumentieren…')).toHaveFocus());
  expect(panel().getByRole('status')).toHaveTextContent('Rücknahme dokumentiert');
  expect(row('Stand')).toHaveTextContent('Zurückgenommen');
  expect(row('Zurückgenommen am')).toHaveTextContent('03.12.2026');
  expect(row('Anlass')).toHaveTextContent('Neu bewerten');
  expect((await decisions())[1]).toMatchObject({ decision: 'withdrawn', withdraws: approval.decisionId });

  const history = panel().getByRole('button', { name: 'Verlauf 2 Einträge' });
  expect(history).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(history);
  const rows = panel().getAllByRole('row').slice(1);
  expect(rows.map(entry => within(entry).getAllByRole('cell').slice(0, 2).map(cell => cell.textContent))).toEqual([['2', 'Rücknahme'], ['1', 'Freigabe']]);

  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  const line = card().getByText('Leitungsfreigabe', { selector: 'dt' }).nextElementSibling;
  expect(line).toHaveTextContent('Zurückgenommen');
  expect(line).toHaveTextContent('zurückgenommen 03.12.2026 · Behördenleitung · Leitung Nord');
});

it('speichert eine nicht gekennzeichnete Rolle mit Befund und nennt das Fehlen jeder Kennzeichnung', async () => {
  const scope = await seed(ISB);
  await openEditor(scope.scopeId);
  fireEvent.click(button('Freigabe dokumentieren…'));
  const select = () => dialog().getByRole('combobox', { name: 'Rolle' });
  expect(select()).toHaveDisplayValue('Rolle wählen');
  expect(select()).toHaveAccessibleDescription(/^Keine erfasste Rolle ist als Institutionsleitung gekennzeichnet\./);
  fill('Partei', 'Anna Berg');
  fill('Begründung', 'In Vertretung');
  confirm('Freigeben');
  expect(select()).toHaveAccessibleDescription(/Rolle fehlt\./);
  expect(select()).toHaveFocus();
  fill('Rolle', ISB.itemId);
  confirm('Freigeben');
  expect(await panel().findByText('Rolle nicht Institutionsleitung')).toBeVisible();
  expect(row('Stand')).toHaveTextContent('Freigegeben');
});

it('belegt bei mehreren gekennzeichneten Rollen keine vor und warnt bei Wahl einer anderen', async () => {
  const scope = await seed(LEAD, role(3, 'Ständige Vertretung', true), ISB);
  await openEditor(scope.scopeId);
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByRole('combobox', { name: 'Rolle' })).toHaveDisplayValue('Rolle wählen');
  fill('Rolle', ISB.itemId);
  expect(dialog().getByRole('combobox', { name: 'Rolle' })).toHaveAccessibleDescription(/^Diese Rolle ist nicht als Institutionsleitung gekennzeichnet\./);
});

it('zeigt die Freigabe nach geänderter Abgrenzung als überholt und bindet erst wieder an den gespeicherten Stand', async () => {
  const scope = await seed(LEAD);
  await openEditor(scope.scopeId);
  await approve();
  fireEvent.change(main().getByLabelText('Schnittstellen'), { target: { value: 'Portal und Netzleitstelle' } });
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(card().getByText('Überholt')).toBeVisible());
  expect(card().getByText(/^weicht ab · freigegeben /)).toBeVisible();

  fireEvent.click(card().getByRole('button', { name: /Abgrenzung bearbeiten/ }));
  expect(await panel().findByText('Gebundener Stand weicht vom gespeicherten Stand ab.')).toBeVisible();
  fireEvent.click(button('Verlauf 1 Eintrag'));
  expect(within(panel().getAllByRole('row')[1]).getByText('weicht ab')).toBeVisible();
  fireEvent.change(main().getByLabelText('Schnittstellen'), { target: { value: 'Offen' } });
  expect(button('Erneut freigeben…')).toBeDisabled();
  expect(panel().getByText('Erneut freigeben: erst die Änderungen der Abgrenzung speichern oder verwerfen.')).toBeVisible();
  // Die Rücknahme bindet an die frühere Freigabe; der offene Entwurf bleibt danach speicherbar.
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Geändert');
  confirm('Zurücknehmen');
  expect(await panel().findByText('Zurückgenommen')).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(main().queryByRole('heading', { level: 1, name: 'Abgrenzung bearbeiten' })).toBeNull());
  expect((await stored()).items.find(item => item.category === 'scope')?.details).toMatchObject({ interfaces: 'Offen' });
});

it('sperrt die Freigabe, solange das Formular einen älteren Inhalt als den gespeicherten zeigt', async () => {
  const scope = await seed(LEAD);
  await openEditor(scope.scopeId);
  await readStore(store => store.saveScopeBoundary(scope.scopeId, scope.savedAt, { ...scopeBoundaryInput(undefined), interfaces: 'Anderer Tab' }));
  announceOtherTab();
  expect(await panel().findByText(/die Abgrenzung ist inzwischen geändert/)).toBeVisible();
  expect(button('Freigabe dokumentieren…')).toBeDisabled();
});

it('hält begonnene Eingaben über den Weg zu den Rollen und verwirft sie beim Abbrechen', async () => {
  const scope = await seed(ISB);
  const { router } = await openEditor(scope.scopeId);
  fireEvent.click(button('Freigabe dokumentieren…'));
  fill('Partei', 'Leitung Nord');
  fireEvent.click(dialog().getByRole('link', { name: /^Rollen bearbeiten/ }));
  // Die Adresse wechselt vor der Ansicht; erst die gezeichnete Grundlagenseite hat den Editor verlassen.
  expect(await main().findByRole('heading', { name: 'Gemeinsame Grundlagen', level: 1 })).toBeVisible();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await act(async () => { await router.navigate(-1); });
  await waitFor(() => expect(card().getByRole('button', { name: /Abgrenzung bearbeiten/ })).toBeEnabled());
  fireEvent.click(card().getByRole('button', { name: /Abgrenzung bearbeiten/ }));
  await panel().findByText('Stand');
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByLabelText('Partei')).toHaveValue('Leitung Nord');
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByLabelText('Partei')).toHaveValue('');
});

it('hält bei einem Speicherkonflikt die Eingaben und bindet nach „Stand neu laden“ an den neuen Stand', async () => {
  const scope = await seed(LEAD);
  await openEditor(scope.scopeId);
  fireEvent.click(button('Freigabe dokumentieren…'));
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Vorlage geprüft');
  // Ein anderer Tab benennt den Bereich um.
  await readStore(store => store.renameScope(scope.scopeId, 'Landesamt Süd', scope.savedAt));
  confirm('Freigeben');
  const reload = await dialog().findByRole('button', { name: 'Stand neu laden' });
  expect(dialog().getByRole('alert')).toHaveTextContent('Nicht gespeichertDie Abgrenzung oder ihre Entscheidungen wurden inzwischen geändert');
  await waitFor(() => expect(reload).toHaveFocus());
  expect(await decisions()).toEqual([]);

  // Schließen hält den Entwurf nur nach einem Konflikt.
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByLabelText('Begründung')).toHaveValue('Vorlage geprüft');
  await readStore(async store => store.renameScope(scope.scopeId, 'Landesamt West', (await store.listScopes().then(result => result.ok ? result.value : []))[0].savedAt));
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByText(/Landesamt West/)).toBeVisible();
  // Neuladen legt nur vor; die Eingaben gelten für den neuen Stand erst nach ausdrücklicher Übernahme.
  const takeOver = dialog().getByRole('button', { name: 'Eingaben übernehmen' });
  expect(takeOver).toHaveFocus();
  confirm('Freigeben');
  expect(await decisions()).toEqual([]);
  fireEvent.click(takeOver);
  expect(dialog().queryByRole('alert')).toBeNull();
  expect(dialog().getByLabelText('Partei')).toHaveValue('Leitung Nord');
  confirm('Freigeben');
  expect(await panel().findByText('Freigegeben')).toBeVisible();
  expect(await decisions()).toHaveLength(1);
});

// Vertrag aus docs/PERSISTENCE.md: Gleicher Inhalt ist derselbe fachliche Stand, die letzte Freigabe gilt nach dem Restore also wieder.
it('bewertet die Freigabe nach geänderter Mitgliedschaft und nach Wiederherstellung eines Verbunds neu', async () => {
  const seeded = await seed(LEAD);
  const member = await readStore(store => store.createVerbund('Rechenzentrum', seeded));
  await openEditor(seeded.scopeId);
  await approve();
  expect(row('Stand')).toHaveTextContent('Freigegeben');
  const backup = new TextEncoder().encode(await readStore(store => store.exportVerbundBackup(member.verbundId)));

  const current = await stored();
  await readStore(async store => store.deleteVerbund(member.verbundId, { savedAt: member.savedAt, scope: { scopeId: current.scopeId, savedAt: current.savedAt } }));
  announceOtherTab();
  expect(await panel().findByText('Überholt')).toBeVisible();
  // Die Erfolgsmeldung widerspricht dem neuen Stand und entfällt.
  expect(panel().getByRole('status')).toBeEmptyDOMElement();

  await readStore(store => restoreVerbundBackup(store, backup));
  announceOtherTab();
  expect(await panel().findByText('Freigegeben')).toBeVisible();
});

const DECISION = {
  decisionId: ids(90), scopeId: SCOPE.scopeId, sequence: 1, subject: { kind: 'scope', scopeId: SCOPE.scopeId }, decision: 'approved', boundHash: 'alt',
  role: { itemId: LEAD.itemId, title: 'Behördenleitung' }, party: 'Leitung Nord', reason: 'Geprüft', decidedAt: '2026-06-01T10:00:00.000Z', recordedAt: '2026-06-01T10:00:00.000Z', validUntil: '2026-11-30',
} as const satisfies MethodikDecision;

function renderState(result: Partial<MethodikResult>, rows: readonly MethodikDecision[] = [DECISION], schema: 'current' | 'newer' = 'current') {
  const items = [{ itemId: ids(50), category: 'scope', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] }, LEAD] as unknown as WorkspaceScope['items'];
  renderWorkspaceWithPort(fakePort({
    schemaStatus: () => ok(schema), listScopes: () => ok([{ ...SCOPE, items }]), listMethodikDecisions: () => ok([...rows]),
    methodikResult: () => ok({ state: 'none', causes: [], latest: rows.at(-1), current: { hash: 'neu' }, ...result }),
  }), buildScopeUrl(SCOPE.scopeId));
}
const openRendered = async (name: RegExp) => {
  const edit = await main().findByRole('button', { name });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  await panel().findByText('Stand');
};

it('nennt mehrere Ursachen einer überholten Freigabe einzeln', async () => {
  renderState({ state: 'stale', causes: ['Freigabe überholt', 'Geltung abgelaufen'] });
  await openRendered(/Abgrenzung bearbeiten/);
  expect(within(row('Ursachen') as HTMLElement).getAllByRole('listitem').map(entry => entry.textContent)).toEqual([
    'Gebundener Stand weicht vom gespeicherten Stand ab.', 'Geltung abgelaufen am 30.11.2026.',
  ]);
});

it('zeigt beim Wechsel des Prüftags bis zur neuen Lesung keinen alten Zustand', async () => {
  vi.useFakeTimers({ now: new Date('2026-11-30T23:59:50'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    let pending = false;
    renderWorkspaceWithPort(fakePort({
      listScopes: () => ok([SCOPE]), listMethodikDecisions: () => ok([DECISION]),
      methodikResult: () => pending ? new Promise<never>(() => undefined) : ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }),
    }), buildScopeUrl(SCOPE.scopeId));
    await vi.waitFor(() => expect(card().getByText('Freigegeben')).toBeVisible());
    pending = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(card().queryByText('Freigegeben')).toBeNull();
    expect(card().getByText('Freigabestand wird gelesen…')).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it('zeigt einen Konflikt mit Verlauf ohne Entscheidungsmöglichkeit', async () => {
  renderState({ state: 'conflict', causes: ['Sequenzlücke'] });
  await openRendered(/Abgrenzung bearbeiten/);
  expect(row('Stand')).toHaveTextContent('Konflikt');
  expect(row('Stand')).toHaveTextContent('Sequenzlücke');
  expect(button('Freigabe dokumentieren…')).toBeDisabled();
  expect(panel().queryByRole('button', { name: 'Freigabe zurücknehmen…' })).toBeNull();
  expect(button('Verlauf 1 Eintrag')).toBeEnabled();
});

it('bleibt bei Schreibsperre lesbar und sperrt die Aktionen mit Grund', async () => {
  renderState({ state: 'approved' }, [DECISION], 'newer');
  await openRendered(/Abgrenzung ansehen/);
  expect(row('Partei')).toHaveTextContent('Leitung Nord');
  await waitFor(() => expect(button('Freigabe zurücknehmen…')).toBeDisabled());
  expect(panel().getByText('Schreibsperre: Änderungen sind gesperrt; Lesen und Sichern bleiben möglich.')).toBeVisible();
});

it('nennt in der Löschbestätigung die betroffenen Leitungsentscheidungen je Gegenstand', async () => {
  const policy = { ...DECISION, decisionId: ids(91), subject: { kind: 'policy', scopeId: SCOPE.scopeId, itemId: ids(60) } } as const satisfies MethodikDecision;
  const withdrawal = { ...DECISION, decisionId: ids(92), sequence: 2 } as const satisfies MethodikDecision;
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), listVerbuende: () => ok([VERBUND]), listMethodikDecisions: () => ok([DECISION, withdrawal, policy]) }), buildScopeUrl(SCOPE.scopeId));
  const trigger = await main().findByRole('button', { name: 'Löschen…' });
  await waitFor(() => expect(trigger).toBeEnabled());
  await act(async () => { fireEvent.click(trigger); });
  expect((await screen.findByText('Werden gelöscht')).nextElementSibling).toHaveTextContent('3 Leitungsentscheidungen zu Abgrenzung und Leitlinie');
});

it('liest die Entscheidungen bei zwei schnellen Klicks auf „Löschen…“ nur einmal', async () => {
  let release: () => void = () => undefined;
  const listMethodikDecisions = vi.fn(() => new Promise<Awaited<ReturnType<typeof ok<MethodikDecision[]>>>>(resolve => { release = () => resolve(ok([DECISION])); }));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), listMethodikDecisions }), buildScopeUrl(SCOPE.scopeId));
  const trigger = await main().findByRole('button', { name: 'Löschen…' });
  await waitFor(() => expect(trigger).toBeEnabled());
  listMethodikDecisions.mockClear();
  fireEvent.click(trigger);
  fireEvent.click(trigger);
  expect(listMethodikDecisions).toHaveBeenCalledOnce();
  await act(async () => { release(); });
  expect(await screen.findByText('Werden gelöscht')).toBeVisible();
});

it('nennt nach einer Änderung in einem anderen Tab bis zur neuen Lesung keinen Zustand', async () => {
  let changed = false;
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([changed ? { ...SCOPE, savedAt: '2027-01-01T00:00:00.000Z' } : SCOPE]), listMethodikDecisions: () => ok([DECISION]),
    methodikResult: () => changed ? new Promise<never>(() => undefined) : ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await waitFor(() => expect(card().getByText('Freigegeben')).toBeVisible());
  changed = true;
  announceOtherTab();
  expect(await card().findByText('Freigabestand wird gelesen…')).toBeVisible();
  expect(card().queryByText('Freigegeben')).toBeNull();
});

it('schreibt den Stempel des Bereichs auf die Erfassungszeit der Entscheidung fort', async () => {
  const scope = await seed(LEAD);
  await openEditor(scope.scopeId);
  await approve();
  // Der Provider übernimmt `recordedAt` als neuen Stempel des Bereichs.
  expect((await stored()).savedAt).toBe((await decisions())[0].recordedAt);
});

it('liest den Stand bei zwei schnellen Klicks auf „Stand neu laden“ nur einmal', async () => {
  let held = false;
  const read = vi.fn(() => held ? new Promise<never>(() => undefined) : ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]), methodikResult: read,
    appendMethodikDecision: () => fail('WORKSPACE_SAVE_CONFLICT'),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  const reload = await dialog().findByRole('button', { name: 'Stand neu laden' });
  await act(async () => { await new Promise(resolve => { setTimeout(resolve, 50); }); });
  held = true;
  read.mockClear();
  fireEvent.click(reload);
  fireEvent.click(reload);
  await waitFor(() => expect(read).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  expect(read).toHaveBeenCalledOnce();
});

it('meldet eine gespeicherte Entscheidung auch, wenn das Nachlesen scheitert', async () => {
  let written = false;
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]),
    methodikResult: () => written ? fail('WORKSPACE_STORAGE_FAILED') : ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }),
    appendMethodikDecision: () => { written = true; return ok({ ...DECISION, sequence: 2 }); },
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  expect(await panel().findByText('Freigabestand nicht lesbar')).toBeVisible();
  await waitFor(() => expect(panel().getByRole('status')).toHaveTextContent('Rücknahme dokumentiert'));
});

it('gibt nach „Stand neu laden“ keine Abgrenzung frei, die das Formular nicht zeigt', async () => {
  const scope = await seed(LEAD);
  await openEditor(scope.scopeId);
  fireEvent.click(button('Freigabe dokumentieren…'));
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Vorlage geprüft');
  // Ein anderer Tab ändert den Inhalt bei gleicher Quelle und Version.
  await readStore(store => store.saveScopeBoundary(scope.scopeId, scope.savedAt, { ...scopeBoundaryInput(undefined), interfaces: 'Anderer Inhalt', sourceLabel: 'Abgrenzungsvermerk', sourceVersion: 'v2' }));
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  await waitFor(() => expect(dialog().getByRole('alert')).toHaveTextContent('die Abgrenzung ist inzwischen geändert'));
  confirm('Freigeben');
  expect(await decisions()).toEqual([]);
  // Die Eingaben überdauern den Weg zur erneuten Vorlage.
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(card().getByRole('button', { name: /Abgrenzung bearbeiten/ })).toBeEnabled());
  fireEvent.click(card().getByRole('button', { name: /Abgrenzung bearbeiten/ }));
  await panel().findByText('Stand');
  await waitFor(() => expect(button('Freigabe dokumentieren…')).toBeEnabled());
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByLabelText('Partei')).toHaveValue('Leitung Nord');
});

it('meldet nicht lesbare Entscheidungen beim Löschen und öffnet keine Bestätigung', async () => {
  let readable = false;
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), listMethodikDecisions: () => readable ? ok([DECISION]) : fail('WORKSPACE_STORAGE_FAILED') }), buildScopeUrl(SCOPE.scopeId));
  const trigger = await main().findByRole('button', { name: 'Löschen…' });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  expect(await main().findByText('Leitungsentscheidungen nicht lesbar. Nichts gelöscht.')).toHaveAttribute('role', 'alert');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  readable = true;
  fireEvent.click(trigger);
  expect(await screen.findByText('Werden gelöscht')).toBeVisible();
  expect(screen.queryByText(/nicht lesbar\. Nichts gelöscht/)).toBeNull();
});

it('zeigt nach dem Löschen eines Belegziels bis zur neuen Lesung keine alte Bewertung', async () => {
  let changed = false;
  renderWorkspaceWithPort(fakePort({
    // Das Löschen eines Dokuments lässt den Stempel des Bereichs unverändert.
    listScopes: () => ok([SCOPE]), listMethodikDecisions: () => ok([DECISION]),
    methodikResult: () => changed ? new Promise<never>(() => undefined) : ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await waitFor(() => expect(card().getByText('Freigegeben')).toBeVisible());
  changed = true;
  announceOtherTab();
  expect(await card().findByText('Freigabestand wird gelesen…')).toBeVisible();
  expect(card().queryByText('Freigegeben')).toBeNull();
});

it('sperrt nach „Stand neu laden“ die Freigabe eines Bereichs ohne Abgrenzung', async () => {
  const boundary = { itemId: ids(70), category: 'scope', details: { interfaces: 'Portal' }, evidenceIds: [], conflictsWith: [], supersedes: [] } as unknown as WorkspaceScope['items'][number];
  let restored = false;
  const appendMethodikDecision = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: restored ? [LEAD] : [LEAD, boundary] }]), listMethodikDecisions: () => ok([]),
    methodikResult: () => ok({ state: 'none' as const, causes: [], current: { hash: 'neu' } }), appendMethodikDecision,
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung bearbeiten/);
  fireEvent.click(button('Freigabe dokumentieren…'));
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Vorlage geprüft');
  restored = true;
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  await waitFor(() => expect(dialog().getByRole('alert')).toHaveTextContent('Abgrenzung nicht erfasst.'));
  confirm('Freigeben');
  expect(appendMethodikDecision).toHaveBeenCalledOnce();
});

it('kennzeichnet Pflichtfelder, sperrt die Felder während des Schreibens und gibt den Fokus nach einem Fehler zurück', async () => {
  let finish: () => void = () => undefined;
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]),
    methodikResult: () => ok({ state: 'stale' as const, causes: ['Gebundener Stand weicht ab'], latest: DECISION, current: { hash: 'neu' } }),
    appendMethodikDecision: () => new Promise(resolve => { finish = () => resolve(fail('WORKSPACE_STORAGE_FAILED')); }),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  for (const label of ['Rolle', 'Partei', 'Zurückgenommen am', 'Anlass']) expect(dialog().getByLabelText(label)).toBeRequired();
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  for (const label of ['Rolle', 'Partei', 'Zurückgenommen am', 'Anlass']) expect(dialog().getByLabelText(label)).toBeDisabled();
  await act(async () => { finish(); });
  expect(await dialog().findByRole('alert')).toHaveTextContent('Lokal speichern fehlgeschlagen');
  expect(dialog().getByLabelText('Anlass')).toBeEnabled();
  expect(dialog().getByLabelText('Anlass')).toHaveFocus();
});

it('nennt ersetzte Grundlageneinträge im Umfang der Freigabe', async () => {
  const entry = (n: number, supersedes: string[] = []) => ({ itemId: ids(n), category: 'compliance', details: { obligation: 'Meldepflicht' }, evidenceIds: [], conflictsWith: [], supersedes }) as unknown as ScopeContextItem;
  const boundary = { itemId: ids(70), category: 'scope', details: { interfaces: 'Portal' }, evidenceIds: [], conflictsWith: [], supersedes: [] } as unknown as WorkspaceScope['items'][number];
  const approved = { ...DECISION, boundHash: 'neu' } as unknown as MethodikDecision;
  let state: 'none' | 'approved' = 'none';
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD, boundary, entry(71), entry(72, [ids(71)])] }]), listMethodikDecisions: () => ok([]),
    methodikResult: () => ok({ state, causes: [], ...(state === 'approved' ? { latest: approved } : {}), current: { hash: 'neu' } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung bearbeiten/);
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByText('1 Eintrag in 1 von 7 Kategorien · 1 ersetzter Eintrag')).toBeVisible();
  state = 'approved';
  announceOtherTab();
  expect(await panel().findByText(/1 Grundlageneintrag · 1 ersetzter Eintrag ·/)).toBeInTheDocument();
});

it('verlangt für Eingaben zu einer anderen Freigabe eine ausdrückliche Übernahme', async () => {
  const later = { ...DECISION, decisionId: ids(95), sequence: 3, party: 'Leitung Süd' } as const satisfies MethodikDecision;
  let latest: MethodikDecision = DECISION;
  const appendMethodikDecision = vi.fn<WorkspacePort['appendMethodikDecision']>(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([latest]),
    methodikResult: () => ok({ state: 'approved' as const, causes: [], latest, current: { hash: 'alt' } }), appendMethodikDecision,
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  await dialog().findByRole('button', { name: 'Stand neu laden' });
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  latest = later;
  announceOtherTab();
  await waitFor(() => expect(row('Partei')).toHaveTextContent('Leitung Süd'));
  fireEvent.click(button('Freigabe zurücknehmen…'));
  expect(dialog().getByLabelText('Anlass')).toHaveValue('Neuer Zuschnitt');
  expect(dialog().getByRole('alert')).toHaveTextContent('Diese Eingaben wurden zu einem anderen Stand begonnen.');
  // Der Fokus holt den Hinweis auch auf schmalen Breiten in den sichtbaren Ausschnitt.
  expect(dialog().getByRole('button', { name: 'Eingaben übernehmen' })).toHaveFocus();
  confirm('Zurücknehmen');
  expect(appendMethodikDecision).toHaveBeenCalledOnce();
  fireEvent.click(dialog().getByRole('button', { name: 'Eingaben übernehmen' }));
  expect(dialog().getByLabelText('Anlass')).toHaveFocus();
  confirm('Zurücknehmen');
  await waitFor(() => expect(appendMethodikDecision).toHaveBeenCalledTimes(2));
  expect(appendMethodikDecision.mock.lastCall?.[0]).toMatchObject({ decision: 'withdrawn', withdraws: later.decisionId });
});

it('sperrt die Felder während „Stand neu laden“ und erhält ihre Eingaben', async () => {
  // Der Konflikt stößt selbst eine Lesung an; der Test hält deshalb jede fest und gibt alle frei.
  const releases: (() => void)[] = [];
  let held = false;
  const state = () => ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } });
  const appendMethodikDecision = vi.fn<WorkspacePort['appendMethodikDecision']>(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]), appendMethodikDecision,
    methodikResult: () => held ? new Promise(resolve => { releases.push(() => resolve(state())); }) : state(),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  const reload = await dialog().findByRole('button', { name: 'Stand neu laden' });
  held = true;
  fireEvent.click(reload);
  await waitFor(() => expect(releases).not.toHaveLength(0));
  expect(dialog().getByLabelText('Partei')).toBeDisabled();
  await act(async () => { held = false; releases.forEach(release => release()); });
  await waitFor(() => expect(dialog().queryByRole('button', { name: 'Stand neu laden' })).toBeNull());
  expect(dialog().getByLabelText('Partei')).toBeEnabled();
  expect(dialog().getByLabelText('Anlass')).toHaveFocus();
  confirm('Zurücknehmen');
  await waitFor(() => expect(appendMethodikDecision).toHaveBeenCalledTimes(2));
  expect(appendMethodikDecision.mock.lastCall?.[0]).toMatchObject({ party: 'Leitung Nord', reason: 'Neuer Zuschnitt' });
});

it('bindet Eingaben durch Neuladen auch nach dem Schließen nicht an eine andere Freigabe', async () => {
  const later = { ...DECISION, decisionId: ids(95), sequence: 3, party: 'Leitung Süd' } as const satisfies MethodikDecision;
  let latest: MethodikDecision = DECISION;
  const releases: (() => void)[] = [];
  let held = false;
  const state = () => ok({ state: 'approved' as const, causes: [], latest, current: { hash: 'alt' } });
  const appendMethodikDecision = vi.fn<WorkspacePort['appendMethodikDecision']>(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([latest]), appendMethodikDecision,
    methodikResult: () => held ? new Promise(resolve => { releases.push(() => resolve(state())); }) : state(),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  const reload = await dialog().findByRole('button', { name: 'Stand neu laden' });
  latest = later;
  held = true;
  fireEvent.click(reload);
  await waitFor(() => expect(releases).not.toHaveLength(0));
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  await act(async () => { held = false; releases.forEach(release => release()); });
  await waitFor(() => expect(row('Partei')).toHaveTextContent('Leitung Süd'));
  fireEvent.click(button('Freigabe zurücknehmen…'));
  expect(dialog().getByLabelText('Anlass')).toHaveValue('Neuer Zuschnitt');
  confirm('Zurücknehmen');
  expect(appendMethodikDecision).toHaveBeenCalledOnce();
  expect(dialog().getByRole('button', { name: 'Eingaben übernehmen' })).toBeVisible();
});

it('macht den Verlauf nur dann per Tastatur erreichbar, wenn er scrollt, auch nach einem Breitenwechsel', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(0);
  let resized: () => void = () => undefined;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized = callback; }
    observe() { /* Der Test löst die Messung selbst aus. */ }
    disconnect() { /* Nichts zu lösen. */ }
  });
  try {
    renderState({ state: 'approved' });
    await openRendered(/Abgrenzung bearbeiten/);
    fireEvent.click(button('Verlauf 1 Eintrag'));
    const frame = panel().getByRole('region', { name: 'Verlauf der Entscheidungen' });
    expect(frame).not.toHaveAttribute('tabindex');
    width.mockReturnValue(768);
    resized();
    expect(frame).toHaveAttribute('tabindex', '0');
    width.mockReturnValue(0);
    resized();
    expect(frame).not.toHaveAttribute('tabindex');
  } finally { width.mockRestore(); vi.unstubAllGlobals(); }
});

it('verlangt die Übernahme, wenn eine Freigabe gleicher ID inzwischen anderen Inhalt trägt', async () => {
  // Eine wiederhergestellte Sicherung kann dieselbe Entscheidungs-ID mit abweichendem Inhalt führen.
  let latest: MethodikDecision = DECISION;
  const appendMethodikDecision = vi.fn<WorkspacePort['appendMethodikDecision']>(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([latest]), appendMethodikDecision,
    methodikResult: () => ok({ state: 'approved' as const, causes: [], latest, current: { hash: 'alt' } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  latest = { ...DECISION, party: 'Leitung Süd' };
  confirm('Zurücknehmen');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByRole('button', { name: 'Eingaben übernehmen' })).toBeVisible();
  confirm('Zurücknehmen');
  expect(appendMethodikDecision).toHaveBeenCalledOnce();
});

it('zeigt die Belegauflösung aus derselben Lesung wie der gebundene Hash', async () => {
  const boundary = { itemId: ids(70), category: 'scope', details: { interfaces: 'Portal' }, evidenceIds: [], conflictsWith: [], supersedes: [] } as unknown as WorkspaceScope['items'][number];
  const target = { kind: 'local-document', localId: ids(81) as LocalId, stand: {
    rootType: 'profile', uuid: ids(82), lastModified: '2026-11-12T10:41:00Z', version: '1.0', oscalVersion: '1.1.3', contentHash: { version: 1, algorithm: 'sha-256', value: 'a'.repeat(64) },
  } } as const;
  const evidence = { evidenceId: ids(80), title: 'Profil', sourceVersion: '1.0', recordedAt: '2026-11-01T08:00:00.000Z', target };
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD, boundary], evidence: [evidence] }]), listMethodikDecisions: () => ok([]),
    // Der Bestandslauf kennt das Ziel noch; die Lesung der Entscheidung hat es bereits als fehlend gebunden.
    listScopeEvidence: () => ok([{ scopeId: SCOPE.scopeId, evidenceId: evidence.evidenceId, target, resolution: { kind: 'current' as const, expected: { savedAt: 'd', verbundSavedAt: 'v' } } }]),
    methodikResult: () => ok({ state: 'none' as const, causes: [], current: { hash: 'neu', unresolvedEvidence: new Map([[evidence.evidenceId, 'missing' as const]]) } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung bearbeiten/);
  fireEvent.click(button('Freigabe dokumentieren…'));
  expect(dialog().getByText('1 zugeordnet · 1 nicht auflösbar')).toBeVisible();
});

it('zeigt Umfang, Belege und Hash aus derselben Lesung', async () => {
  const seeded = await seed(LEAD);
  const boundary = seeded.items.find(item => item.category === 'scope')!;
  await readStore(store => store.addScopeEvidence(seeded.scopeId, { savedAt: seeded.savedAt }, boundary.itemId, {
    title: 'Abgrenzungsvermerk', sourceVersion: 'v2', target: { kind: 'external', locator: 'Aktenplan 1' },
  }));
  // Der Bestandslauf steht noch vor der Belegzuordnung eines anderen Tabs.
  const outdated = vi.spyOn(WorkspaceStore.prototype, 'listScopes').mockImplementation(() => ok([seeded]));
  try {
    await openEditor(seeded.scopeId);
    fireEvent.click(button('Freigabe dokumentieren…'));
    expect(dialog().getByText('Belege', { selector: 'dt' }).nextElementSibling).toHaveTextContent('1 zugeordnet · 1 extern referenziert');
  } finally { outdated.mockRestore(); }
});

it('nennt bei erreichter Sicherungsgrenze den Weg zur Rücknahme und erhält die Eingaben auch beim Abbrechen', async () => {
  const appendMethodikDecision = vi.fn<WorkspacePort['appendMethodikDecision']>(() => fail('WORKSPACE_BACKUP_LIMIT_EXCEEDED'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]), appendMethodikDecision,
    methodikResult: () => ok({ state: 'approved' as const, causes: [], latest: DECISION, current: { hash: 'alt' } }),
  }), buildScopeUrl(SCOPE.scopeId));
  await openRendered(/Abgrenzung erfassen/);
  fireEvent.click(button('Freigabe zurücknehmen…'));
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neuer Zuschnitt');
  confirm('Zurücknehmen');
  const alert = await dialog().findByRole('alert');
  expect(alert).toHaveTextContent('Die Sicherung würde die zulässige Größe überschreiten.');
  expect(alert).toHaveTextContent('Die Freigabe ist nicht zurückgenommen.');
  expect(alert).toHaveTextContent('Bestand verkleinern, etwa Dokumente löschen, und erneut speichern.');
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(button('Freigabe zurücknehmen…'));
  expect(dialog().getByLabelText('Anlass')).toHaveValue('Neuer Zuschnitt');
  confirm('Zurücknehmen');
  await waitFor(() => expect(appendMethodikDecision).toHaveBeenCalledTimes(2));
});

it('zeigt den erklärten Tag in jeder Zeitzone des Geräts unverändert', async () => {
  // 00:30 Uhr am 1. Juni in Kiritimati ist in Europa und in UTC noch der 31. Mai.
  const latest = { ...DECISION, decidedAt: '2026-06-01T00:30:00+14:00' } as const satisfies MethodikDecision;
  renderState({ state: 'approved', causes: [], latest }, [latest]);
  await waitFor(() => expect(card().getByText(/freigegeben 01\.06\.2026/)).toBeVisible());
  await openRendered(/Abgrenzung bearbeiten/);
  expect(row('Freigegeben am')).toHaveTextContent('01.06.2026');
  fireEvent.click(button('Verlauf 1 Eintrag'));
  expect(panel().getByRole('cell', { name: '01.06.2026' })).toBeVisible();
  fireEvent.click(button('Freigabe zurücknehmen…'));
  expect(dialog().getByText('Nr. 1 · 01.06.2026')).toBeVisible();
});

it.each(['vor', 'nach'])('übernimmt beim Neuladen keine Lesung des Vortags, die %s der neuen endet', async order => {
  vi.useFakeTimers({ now: new Date('2026-11-30T23:59:50'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    const state = (latest: MethodikDecision) => ({ state: 'approved' as const, causes: [], latest, current: { hash: 'alt' } });
    // Nach dem Konflikt lädt auch der Bestand neu; wie viele Lesungen dabei anstehen, hängt vom Takt ab. Zurückgehalten wird deshalb je Prüftag.
    const gate = (party: string) => {
      let open = () => {};
      const opened = new Promise<void>(resolve => { open = resolve; });
      return { party, opened, open, asked: false };
    };
    const days = { yesterday: gate('Leitung von gestern'), today: gate('Leitung Süd') };
    let held = false;
    renderWorkspaceWithPort(fakePort({
      listScopes: () => ok([{ ...SCOPE, items: [LEAD] }]), listMethodikDecisions: () => ok([DECISION]), appendMethodikDecision: () => fail('WORKSPACE_SAVE_CONFLICT'),
      methodikResult: async day => {
        if (!held) return ok(state(DECISION));
        const read = day === '2026-11-30' ? days.yesterday : days.today;
        read.asked = true;
        await read.opened;
        return ok(state({ ...DECISION, party: read.party }));
      },
    }), buildScopeUrl(SCOPE.scopeId));
    await vi.waitFor(() => expect(main().getByRole('button', { name: /Abgrenzung erfassen/ })).toBeEnabled());
    fireEvent.click(main().getByRole('button', { name: /Abgrenzung erfassen/ }));
    await vi.waitFor(() => expect(button('Freigabe zurücknehmen…')).toBeEnabled());
    fireEvent.click(button('Freigabe zurücknehmen…'));
    fill('Partei', 'Leitung Nord');
    fill('Anlass', 'Neuer Zuschnitt');
    confirm('Zurücknehmen');
    await vi.waitFor(() => expect(dialog().getByRole('button', { name: 'Stand neu laden' })).toBeVisible());
    held = true;
    fireEvent.click(dialog().getByRole('button', { name: 'Stand neu laden' }));
    await vi.waitFor(() => expect(days.yesterday.asked).toBe(true));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(days.today.asked).toBe(true);
    const [first, second] = order === 'vor' ? [days.yesterday, days.today] : [days.today, days.yesterday];
    await act(async () => { first.open(); });
    await act(async () => { second.open(); });
    await vi.waitFor(() => expect(dialog().queryByRole('button', { name: 'Stand neu laden' })).toBeNull());
    expect(dialog().getByText('Partei', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Leitung Süd');
  } finally { vi.useRealTimers(); }
});
