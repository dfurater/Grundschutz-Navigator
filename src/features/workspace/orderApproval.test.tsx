import 'fake-indexeddb/auto';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildScopeOrderUrl } from '@/app/routes';
import type { LocalId, ScopeId, VerbundId } from '@/domain/workspaceModel';
import { marked } from '@/test/browser/methodikDecisionFixtures';
import { orderSsp, type OrderProcess } from '@/test/fixtures/processOrder';
import { mainLandmark, renderWorkspaceArea, withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/workspaceNodeWorkers')).inProcessReviewTrailWork());
const media = vi.hoisted(() => ({ desktop: true }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.desktop }));

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const P1 = { uuid: '10000000-0000-4000-8000-000000000001', id: 'P-01', title: 'Antragsbearbeitung' };
const P2 = { uuid: '10000000-0000-4000-8000-000000000002', id: 'P-02', title: 'Rechnungsstellung' };
const P4 = { uuid: '10000000-0000-4000-8000-000000000004', id: 'P-04', title: 'Archivierung' };
const root = (n: number) => `20000000-0000-4000-8000-00000000000${n}`;
const document = (source: Record<string, unknown>) => ({ source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }) as const;

let scopeId: ScopeId;
let nord: VerbundId;
let portal: VerbundId;
beforeEach(async () => {
  media.desktop = true;
  const created = await readStore(store => store.createScope('Landesamt Nord'));
  scopeId = created.scopeId;
  const scope = await readStore(store => store.saveScopeItem(scopeId, created.savedAt, marked));
  nord = (await readStore(store => store.createVerbund('Rechenzentrum Nord', scope))).verbundId;
  const [current] = await readStore(store => store.listScopes());
  portal = (await readStore(store => store.createVerbund('Kundenportal', current))).verbundId;
});
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

const add = async (verbundId: VerbundId, n: number, processes: readonly OrderProcess[]) => readStore(async store => store.addDocument(verbundId, document(await orderSsp(root(n), processes))));
async function replace(localId: LocalId, n: number, processes: readonly OrderProcess[]) {
  const stored = (await readStore(store => store.getDocument(localId)))!;
  const source = await orderSsp(root(n), processes);
  await readStore(store => store.saveDocument(localId, stored.savedAt, null, document(source)));
}
const open = () => renderWorkspaceArea(buildScopeOrderUrl(scopeId), withLoadedCatalog(true));
const panel = async () => within(await main().findByRole('region', { name: 'Leitungsfreigabe der Gesamtreihenfolge' }, WAIT));
const press = async (name: string) => fireEvent.click(await (await panel()).findByRole('button', { name }, WAIT));
const dialog = () => within(screen.getByRole('alertdialog'));
const fill = (label: string, value: string) => fireEvent.change(dialog().getByLabelText(new RegExp(`^${label}`)), { target: { value } });
const confirm = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));
const rows = (table: HTMLElement) => within(table).getAllByRole('row').slice(2).map(row => [...row.children].map(cell => cell.textContent));
async function approve() {
  await press('Freigabe dokumentieren…');
  fill('Partei', 'Behördenleitung');
  fill('Begründung', 'Antragsverfahren zuerst');
  fill('Gilt bis', '2099-06-30');
  confirm('Freigabe dokumentieren');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(), WAIT);
}

it('dokumentiert die Freigabe der vorgelegten Reihenfolge und nimmt sie zurück', async () => {
  await add(nord, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 2, integrity: 'normal' }]);
  open();
  expect(await (await panel()).findByText('Freigabe fehlt', undefined, WAIT)).toBeInTheDocument();
  await press('Freigabe dokumentieren…');
  expect(screen.getByRole('alertdialog', { name: 'Freigabe dokumentieren · Reihenfolge der Prozesse' })).toBeInTheDocument();
  expect(dialog().getByText(/Die Freigabe gilt für die Gesamtreihenfolge von „Landesamt Nord“ in diesem gespeicherten Stand:/)).toHaveTextContent('Ändern sich die Prozesse, ihre Prioritäten, ihre Beschreibungen oder deren Freigaben, wird sie „überholt“.');
  expect(dialog().getByText('Empfehlung für die erstmalige ISMS-Implementierung')).toBeInTheDocument();
  expect(rows(dialog().getByRole('table', { name: 'Vorgelegte Reihenfolge' }))).toEqual([
    ['1', 'P-01 Antragsbearbeitung', 'Rechenzentrum Nord', 'normal', 'hoch', 'normal'],
    ['2', 'P-02 Rechnungsstellung', 'Rechenzentrum Nord', 'normal', 'normal', 'normal'],
  ]);
  confirm('Abbrechen');
  await approve();
  const block = await panel();
  expect(await block.findByText('Freigegeben', undefined, WAIT)).toBeInTheDocument();
  for (const text of ['Direktion', 'Behördenleitung', 'Antragsverfahren zuerst', '30.06.2099', '2 Prozesse · heute 2 Verbünde']) expect(block.getByText(text)).toBeInTheDocument();
  expect(await main().findByText('Gesamtreihenfolge', undefined, WAIT)).toBeInTheDocument();
  await waitFor(() => expect(main().getByText('Gesamtreihenfolge').parentElement).toHaveTextContent('Freigegeben'), WAIT);

  await press('Freigabe zurücknehmen…');
  fill('Partei', 'Behördenleitung');
  fill('Anlass', 'Neuorganisation abwarten');
  confirm('Rücknahme dokumentieren');
  expect(await (await panel()).findByText('Neuorganisation abwarten', undefined, WAIT)).toBeInTheDocument();
  await waitFor(() => expect(main().getByText('Gesamtreihenfolge').parentElement).toHaveTextContent('Zurückgenommen'), WAIT);
  expect((await panel()).getByRole('button', { name: 'Freigabe dokumentieren…' })).toBeEnabled();
});

it('nennt nach einer Änderung je Zeile Prozess und Verbund und bietet die erneute Freigabe an', async () => {
  const first = await add(nord, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 4 }]);
  await add(portal, 2, [{ ...P1, priority: 1 }]);
  const view = open();
  await approve();
  view.unmount();
  await replace(first.localId, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 3 }]);
  open();
  const block = await panel();
  expect(await block.findByText('Überholt', undefined, WAIT)).toBeInTheDocument();
  expect(block.getAllByRole('listitem').map(row => row.textContent)).toEqual([
    'P-01 Antragsbearbeitung · Rechenzentrum Nord: Freigabe der Beschreibung am 08.11.2026 erneuert.',
    'P-02 Rechnungsstellung · Rechenzentrum Nord: Priorität 4 → 3, Freigabe der Beschreibung am 08.11.2026 erneuert.',
  ]);
  const table = await main().findByRole('table', { name: 'Geschäftsprozesse nach Priorität' }, WAIT);
  expect(within(table).getByRole('columnheader', { name: 'Seit der Freigabe' })).toBeInTheDocument();
  // Der Verbund steht an der Änderung, sobald sie nicht jede Beschreibung des Prozesses betrifft.
  expect(rows(table).map(cells => cells.at(-1))).toEqual(['Freigabe erneuertRechenzentrum Nord', 'Priorität 4 → 3Freigabe erneuert']);
  expect(block.getByRole('button', { name: 'Erneut freigeben…' })).toBeEnabled();
  expect(block.getByRole('button', { name: 'Freigabe zurücknehmen…' })).toBeEnabled();
});

it.each([
  ['offen', [{ ...P1, priority: 1 }, P2], 'Gesamtreihenfolge ist offen.'],
  ['im Konflikt', [{ ...P1, priority: 1 }, { ...P2, priority: 1 }], 'Gesamtreihenfolge im Konflikt.'],
] as const)('lässt keine Freigabe zu, solange die Reihenfolge %s ist', async (_, processes, cause) => {
  await add(nord, 1, processes);
  open();
  const block = await panel();
  expect(await block.findByText(cause, undefined, WAIT)).toBeInTheDocument();
  expect(block.getByText('Freigabe nicht möglich')).toBeInTheDocument();
  expect(block.getByRole('button', { name: 'Freigabe dokumentieren…' })).toBeDisabled();
});

it('sperrt nach einer Freigabe die erneute Freigabe einer offenen und jede Entscheidung bei einer widersprüchlichen Reihenfolge', async () => {
  const { localId } = await add(nord, 1, [{ ...P1, priority: 1 }]);
  let view = open();
  await approve();
  view.unmount();
  await replace(localId, 1, [{ ...P1, priority: 1 }, P2]);
  view = open();
  expect(await (await panel()).findByText('Erneut freigeben: Gesamtreihenfolge ist offen.', undefined, WAIT)).toBeInTheDocument();
  expect((await panel()).getByRole('button', { name: 'Erneut freigeben…' })).toBeDisabled();
  expect((await panel()).getByRole('button', { name: 'Freigabe zurücknehmen…' })).toBeEnabled();
  view.unmount();
  await replace(localId, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 1 }]);
  open();
  expect(await (await panel()).findByText('Gesamtreihenfolge im Konflikt.', undefined, WAIT)).toBeInTheDocument();
  expect((await panel()).queryByRole('button', { name: 'Freigabe zurücknehmen…' })).not.toBeInTheDocument();
  expect((await panel()).getByRole('button', { name: /^Verlauf/ })).toBeInTheDocument();
  // Der Konflikt verdeckt die übrigen Ursachen nicht.
  const findings = within(await main().findByRole('region', { name: 'Zustand und Ursachen' }, WAIT));
  expect(findings.getByText('P-02 Rechnungsstellung in Rechenzentrum Nord ist hinzugekommen.')).toBeInTheDocument();
});

it('weist auf einen von der Empfehlung abweichenden Start hin, ohne die Freigabe zu sperren', async () => {
  await add(nord, 1, [{ ...P4, priority: 1, integrity: 'normal' }, { ...P1, priority: 2 }, { ...P2, priority: 3 }]);
  open();
  const text = 'P-04 Archivierung ist normal bewertet; P-01 und P-02 haben ein hohes Schutzziel. Welcher Prozess der wichtigste ist, entscheidet die Institutionsleitung; die Begründung der Freigabe nennt den Grund.';
  expect(await main().findByText(text, undefined, WAIT)).toBeInTheDocument();
  await press('Freigabe dokumentieren…');
  expect(dialog().getByText('Start weicht von der Empfehlung ab')).toBeInTheDocument();
  expect(dialog().getByText(text)).toBeInTheDocument();
  confirm('Abbrechen');
  await approve();
  expect(await (await panel()).findByText('Freigegeben', undefined, WAIT)).toBeInTheDocument();
  expect(await main().findByText(text, undefined, WAIT)).toBeInTheDocument();
});

it('behält bei einem zwischenzeitlich geänderten SSP die Eingaben und legt den neuen Stand vor', async () => {
  media.desktop = false;
  const { localId } = await add(nord, 1, [{ ...P1, priority: 1 }]);
  open();
  await press('Freigabe dokumentieren…');
  fill('Partei', 'Behördenleitung');
  fill('Begründung', 'Antragsverfahren zuerst');
  await replace(localId, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 2 }]);
  confirm('Freigeben');
  expect(await dialog().findByText('Ein SSP im Anwendungsbereich oder die Entscheidungen zur Reihenfolge wurden inzwischen geändert. Ihre Eingaben bleiben erhalten.', undefined, WAIT)).toBeInTheDocument();
  expect(await readStore(store => store.listMethodikDecisions(scopeId))).toEqual([]);
  confirm('Stand neu laden');
  const list = await dialog().findByRole('list', { name: 'Vorgelegte Reihenfolge' }, WAIT);
  await waitFor(() => expect(within(list).getAllByRole('listitem').map(row => row.textContent)).toEqual([
    '1 · P-01 AntragsbearbeitungRechenzentrum NordC Vertraulichkeit normalI Integrität hochA Verfügbarkeit normal',
    '2 · P-02 RechnungsstellungRechenzentrum NordC Vertraulichkeit normalI Integrität hochA Verfügbarkeit normal',
  ]), WAIT);
  expect(dialog().getByLabelText('Partei')).toHaveValue('Behördenleitung');
  expect(dialog().getByLabelText('Begründung')).toHaveValue('Antragsverfahren zuerst');
  confirm('Eingaben übernehmen');
  confirm('Freigeben');
  await waitFor(async () => expect(await readStore(store => store.listMethodikDecisions(scopeId))).toHaveLength(1), WAIT);
});

it('nennt einen nach der Freigabe angelegten leeren Verbund nur als heutigen Bestand', async () => {
  await add(nord, 1, [{ ...P1, priority: 1 }]);
  const view = open();
  await approve();
  view.unmount();
  const [scope] = await readStore(store => store.listScopes());
  await readStore(store => store.createVerbund('Außenstelle', scope));
  open();
  const block = await panel();
  expect(await block.findByText('Freigegeben', undefined, WAIT)).toBeInTheDocument();
  expect(block.getByText('1 Prozess · heute 3 Verbünde')).toBeInTheDocument();
});

it('zeigt die Bestätigung nur bis zur nächsten Änderung eines SSP', async () => {
  const { localId } = await add(nord, 1, [{ ...P1, priority: 1 }]);
  open();
  await approve();
  expect(await (await panel()).findByText('Freigabe dokumentiert', undefined, WAIT)).toBeInTheDocument();
  await replace(localId, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 2 }]);
  const tab = new BroadcastChannel('gspp-workspace-change');
  tab.postMessage('anderer-tab');
  expect(await (await panel()).findByText('Überholt', undefined, WAIT)).toBeInTheDocument();
  tab.close();
  expect((await panel()).queryByText('Freigabe dokumentiert')).not.toBeInTheDocument();
});

it('zeigt eine überholte Bestätigung nach dem Löschen des geänderten SSP nicht erneut', async () => {
  await add(nord, 1, [{ ...P1, priority: 1 }]);
  const { localId } = await add(portal, 2, [{ ...P2, priority: 2 }]);
  open();
  await approve();
  expect(await (await panel()).findByText('Freigabe dokumentiert', undefined, WAIT)).toBeInTheDocument();
  const tab = new BroadcastChannel('gspp-workspace-change');
  await replace(localId, 2, [{ ...P2, priority: 3 }]);
  tab.postMessage('anderer-tab');
  expect(await (await panel()).findByText(/Priorität 2 → 3/, undefined, WAIT)).toBeInTheDocument();
  await readStore(store => store.deleteDocument(localId));
  tab.postMessage('anderer-tab');
  expect(await (await panel()).findByText(/Dokument fehlt/, undefined, WAIT)).toBeInTheDocument();
  tab.close();
  expect((await panel()).queryByText('Freigabe dokumentiert')).not.toBeInTheDocument();
});

it('zeigt die Bestätigung einer abgelaufenen Freigabe bis zur nächsten Änderung und danach nicht erneut', async () => {
  await add(nord, 1, [{ ...P1, priority: 1 }]);
  open();
  await press('Freigabe dokumentieren…');
  fill('Partei', 'Behördenleitung');
  fill('Begründung', 'Nachträglich erfasst');
  fill('Freigegeben am', '2024-01-01');
  fill('Gilt bis', '2024-12-31');
  confirm('Freigabe dokumentieren');
  expect(await (await panel()).findByText('Freigabe dokumentiert', undefined, WAIT)).toBeInTheDocument();
  expect((await panel()).getByText('Überholt')).toBeInTheDocument();
  const tab = new BroadcastChannel('gspp-workspace-change');
  const { localId } = await add(portal, 2, [{ ...P2, priority: 2 }]);
  tab.postMessage('anderer-tab');
  expect(await (await panel()).findByText(/ist hinzugekommen/, undefined, WAIT)).toBeInTheDocument();
  expect((await panel()).queryByText('Freigabe dokumentiert')).not.toBeInTheDocument();
  await readStore(store => store.deleteDocument(localId));
  tab.postMessage('anderer-tab');
  await waitFor(async () => expect((await panel()).queryByText(/ist hinzugekommen/)).not.toBeInTheDocument(), WAIT);
  tab.close();
  expect((await panel()).queryByText('Freigabe dokumentiert')).not.toBeInTheDocument();
});

it('zählt im Konflikt gleich lautende Änderungen zweier Prozesse wie in der Liste einmal', async () => {
  const [scope] = await readStore(store => store.listScopes());
  const { verbundId } = await readStore(store => store.createVerbund('X · Kundenportal', scope));
  const stand = (integrity: 'hoch' | 'normal') => [[{ ...P1, title: 'A · X', priority: 1, integrity }], [{ ...P2, id: P1.id, title: 'A', priority: 2, integrity }]] as const;
  const [first, second] = stand('hoch');
  const a = await add(portal, 1, first);
  const b = await add(verbundId, 2, second);
  open();
  await approve();
  const [changedFirst, changedSecond] = stand('normal');
  await replace(a.localId, 1, changedFirst);
  await replace(b.localId, 2, changedSecond);
  await add(nord, 3, [{ ...P4, priority: 2 }]);
  const tab = new BroadcastChannel('gspp-workspace-change');
  tab.postMessage('anderer-tab');
  const findings = within(await main().findByRole('region', { name: 'Zustand und Ursachen' }, WAIT));
  tab.close();
  expect(findings.getAllByText(/P-01 A · X · Kundenportal/)).toHaveLength(1);
  // Doppelte Priorität, hinzugekommener Prozess und die gemeinsame Änderung.
  expect(findings.getByText('3 Ursachen')).toBeInTheDocument();
});

it('sperrt eine geöffnete Rücknahme, wenn der neu geladene Stand widersprüchlich ist', async () => {
  const { localId } = await add(nord, 1, [{ ...P1, priority: 1 }]);
  open();
  await approve();
  await press('Freigabe zurücknehmen…');
  fill('Partei', 'Behördenleitung');
  fill('Anlass', 'Neuorganisation abwarten');
  await replace(localId, 1, [{ ...P1, priority: 1 }, { ...P2, priority: 1 }]);
  confirm('Rücknahme dokumentieren');
  await dialog().findByText('Nicht gespeichert', undefined, WAIT);
  confirm('Stand neu laden');
  expect(await dialog().findByText('Gesamtreihenfolge im Konflikt. Eine Rücknahme ist nicht möglich.', undefined, WAIT)).toBeInTheDocument();
  expect(dialog().getByRole('button', { name: 'Rücknahme dokumentieren' })).toHaveAttribute('aria-disabled', 'true');
  expect(dialog().getByLabelText('Anlass')).toHaveValue('Neuorganisation abwarten');
});

it('nennt ein gelöschtes SSP an der Zeile des weiter beschriebenen Prozesses', async () => {
  await add(nord, 1, [{ ...P1, priority: 1 }]);
  const second = await add(portal, 2, [{ ...P1, priority: 1 }]);
  const view = open();
  await approve();
  view.unmount();
  await readStore(store => store.deleteDocument(second.localId));
  open();
  const table = await main().findByRole('table', { name: 'Geschäftsprozesse nach Priorität' }, WAIT);
  expect(rows(table).map(cells => cells.at(-1))).toEqual([expect.stringMatching(/^Dokument fehltSSP /)]);
});
