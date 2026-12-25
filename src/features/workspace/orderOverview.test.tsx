import 'fake-indexeddb/auto';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildScopeOrderUrl, buildScopeUrl, buildWorkspaceDocumentUrl } from '@/app/routes';
import type { JsonObject } from '@/domain/jsonGuards';
import { methodikHash } from '@/domain/methodikDecision';
import { readSspValue } from '@/domain/sspAuthoring';
import type { VerbundId, WorkspaceScope } from '@/domain/workspaceModel';
import { orderSsp, type OrderProcess } from '@/test/fixtures/processOrder';
import { mainLandmark, renderWorkspaceArea, withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace, seedWorkspace, type SeededWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/workspaceNodeWorkers')).inProcessReviewTrailWork());
const media = vi.hoisted(() => ({ desktop: true }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.desktop }));

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const P1 = { uuid: '10000000-0000-4000-8000-000000000001', id: 'P-01', title: 'Antragsbearbeitung' };
const P2 = { uuid: '10000000-0000-4000-8000-000000000002', id: 'P-02', title: 'Rechnungsstellung' };
const root = (n: number) => `20000000-0000-4000-8000-00000000000${n}`;
const RECOMMENDATION = 'Empfehlung für die erstmalige ISMS-Implementierung';

let seeded: SeededWorkspace;
let scope: WorkspaceScope;
beforeEach(async () => {
  media.desktop = true;
  seeded = await seedWorkspace();
  await readStore(store => store.deleteDocument(seeded.ssp.localId));
  scope = await readStore(store => store.createScope('Landesamt Nord'));
  await readStore(store => store.renameVerbund(seeded.verbundId, 'Rechenzentrum Nord'));
  await readStore(store => store.renameVerbund(seeded.otherVerbundId, 'Kundenportal'));
  await assign();
});
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

async function assign() {
  const verbuende = await readStore(store => store.listVerbuende());
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: verbuende.map(({ verbundId, savedAt }) => ({ verbundId, savedAt })) }));
}
async function add(verbundId: VerbundId, rootUuid: string, processes: readonly OrderProcess[]) {
  const source = await orderSsp(rootUuid, processes);
  return readStore(store => store.addDocument(verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
}
const open = () => renderWorkspaceArea(buildScopeOrderUrl(scope.scopeId), withLoadedCatalog(true));

it('zeigt alle Prozesse aller Verbünde nach Priorität mit Zustand, Ursachen und Empfehlung', async () => {
  await add(seeded.verbundId, root(1), [{ ...P2, priority: 4, approved: false }, { ...P1, priority: 1 }]);
  await add(seeded.otherVerbundId, root(2), [{ uuid: '10000000-0000-4000-8000-000000000003', id: 'P-03', title: 'Archivierung' }, { ...P1, priority: 1 }]);
  open();
  const table = await main().findByRole('table', { name: 'Geschäftsprozesse nach Priorität' }, WAIT);
  expect(main().getByRole('heading', { name: 'Reihenfolge der Prozesse', level: 1 })).toHaveFocus();
  expect(main().getByText('3 Prozesse · 2 Verbünde')).toBeInTheDocument();
  expect(within(table).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toEqual([
    ['1', 'Kundenportal, Rechenzentrum Nord', 'C normal · I hoch · A normal', 'Freigabe aktuell'],
    ['4', 'Rechenzentrum Nord', 'C normal · I hoch · A normal', 'Freigabe fehlt'],
    ['—', 'Kundenportal', 'C normal · I hoch · A normal', 'Priorität fehltFreigabe aktuell'],
  ]);
  expect(within(table).getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['P-01 Antragsbearbeitung', 'P-02 Rechnungsstellung', 'P-03 Archivierung']);
  const state = within(main().getByRole('region', { name: 'Zustand und Ursachen' }));
  expect(state.getAllByText('Offen').length).toBeGreaterThan(0);
  expect(state.getByText('2 Ursachen')).toBeInTheDocument();
  expect(state.getAllByRole('listitem').map(row => row.textContent)).toEqual([
    'P-03 Archivierung in Kundenportal hat keine Priorität.',
    'P-02 Rechnungsstellung in Rechenzentrum Nord hat keine aktuelle Freigabe (fehlt).',
  ]);
  expect(main().getByText(RECOMMENDATION)).toBeInTheDocument();
});

it('führt vom Anwendungsbereich zur Reihenfolge, nennt die leere Menge und führt zurück', async () => {
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  fireEvent.click(await main().findByRole('link', { name: 'Reihenfolge der Prozesse' }, WAIT));
  expect(await main().findByText('Kein Geschäftsprozess erfasst.', undefined, WAIT)).toBeInTheDocument();
  expect(main().queryByRole('table')).not.toBeInTheDocument();
  expect(main().getByRole('link', { name: 'Landesamt Nord' })).toHaveAttribute('href', buildScopeUrl(scope.scopeId));
  expect(within(screen.getByRole('navigation', { name: 'Pfad' })).getByRole('link', { name: 'Landesamt Nord' })).toHaveAttribute('href', buildScopeUrl(scope.scopeId));
});

it('zählt die Verbünde aus demselben Lesestand wie die Reihenfolge', async () => {
  await add(seeded.verbundId, root(1), [{ ...P1, priority: 1 }]);
  const read = WorkspaceStore.prototype.readProcessOrder;
  // Ein anderer Tab ordnet nach der Verbundliste und vor der Reihenfolge einen dritten Verbund zu.
  let added: Promise<unknown> | undefined;
  vi.spyOn(WorkspaceStore.prototype, 'readProcessOrder').mockImplementation(async function (this: WorkspaceStore, id) {
    await (added ??= readStore(async store => {
      const [current] = await readStore(inner => inner.listScopes());
      return store.createVerbund('Archiv', { scopeId: current.scopeId, savedAt: current.savedAt });
    }));
    return read.call(this, id);
  });
  open();
  expect(await main().findByText('1 Prozess · 3 Verbünde', undefined, WAIT)).toBeInTheDocument();
});

it('zählt Entwürfe nicht und liest nach einem Schreiben neu', async () => {
  const document = await add(seeded.verbundId, root(1), [{ ...P1, priority: 2 }]);
  const changed = await orderSsp(root(1), [{ ...P1, priority: 1 }]);
  await readStore(store => store.autosaveDraft(document.localId, document.savedAt, null, changed));
  open();
  expect(await main().findByText('Kein Startprozess: Kein Prozess trägt die Priorität 1.', undefined, WAIT)).toBeInTheDocument();
  await add(seeded.otherVerbundId, root(2), [{ ...P2, priority: 1 }]);
  // Das Signal eines anderen Tabs.
  const read = WorkspaceStore.prototype.readProcessOrder;
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(WorkspaceStore.prototype, 'readProcessOrder').mockImplementation(async function (this: WorkspaceStore, id) { await held; return read.call(this, id); });
  const tab = new BroadcastChannel('gspp-workspace-change');
  tab.postMessage('anderer-tab');
  // Bis zum neuen Lesestand erscheint der alte nicht als aktuell.
  expect(await main().findByText('Reihenfolge wird geladen…', undefined, WAIT)).toBeInTheDocument();
  expect(main().queryByRole('table')).not.toBeInTheDocument();
  release();
  expect(await main().findByRole('rowheader', { name: 'P-02 Rechnungsstellung' }, WAIT)).toBeInTheDocument();
  tab.close();
  expect(main().getAllByText('Dokumentiert').length).toBeGreaterThan(0);
});

it('hält Freigabe überholt, Datei geändert und Dokument fehlt getrennt und zeigt die Empfehlung weiter', async () => {
  const { deriveProcessOrder, readOrderSsp } = await import('@/domain/sspProcessOrder');
  const nord = await orderSsp(root(1), [{ ...P1, priority: 1 }]);
  const gone = await orderSsp(root(2), [{ ...P2, priority: 2 }]);
  const row = (localId: string, source: unknown) => readOrderSsp({ verbundId: localId, verbundName: localId, localId, source, savedAt: '2026-01-01T00:00:00Z', restored: false });
  const { current } = await deriveProcessOrder(scope, [await row('a', nord), await row('b', gone)], [], '2026-12-01');
  const subject = { kind: 'process-order', scopeId: scope.scopeId } as const;
  const decision = {
    decisionId: crypto.randomUUID(), scopeId: scope.scopeId, sequence: 1, subject, decision: 'approved', boundHash: await methodikHash(current!.projection!), projection: current!.projection!,
    role: { itemId: crypto.randomUUID(), title: 'Leitung' }, party: 'Leitung', reason: 'Begründete Wahl', decidedAt: '2026-01-02T00:00:00Z', recordedAt: '2026-01-02T00:00:00Z',
  } as const;
  for (const component of readSspValue(nord, ['system-implementation', 'components']) as JsonObject[]) {
    for (const prop of (component.props ?? []) as JsonObject[]) if (prop.name === 'process-priority') prop.value = '3';
  }
  await readStore(store => store.addDocument(seeded.verbundId, { source: nord, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  const read = WorkspaceStore.prototype.readProcessOrder;
  vi.spyOn(WorkspaceStore.prototype, 'readProcessOrder').mockImplementation(async function (this: WorkspaceStore, id) {
    const result = await read.call(this, id);
    return result.ok ? { ok: true, value: { ...result.value, decisions: [decision] } } : result;
  });
  open();
  const stale = within(await main().findByRole('region', { name: 'Freigabe überholt' }, WAIT));
  expect(stale.getByText('P-01 Antragsbearbeitung in Rechenzentrum Nord: Priorität 1 → 3.')).toBeInTheDocument();
  expect(stale.getByText('Neue Leitungsentscheidung erforderlich.')).toBeInTheDocument();
  const files = within(main().getByRole('region', { name: 'Datei geändert' }));
  expect(files.getByText('Das SSP in Rechenzentrum Nord wurde nach der Entscheidung neu gespeichert.')).toBeInTheDocument();
  expect(files.queryByText('Neue Leitungsentscheidung erforderlich.')).not.toBeInTheDocument();
  expect(within(main().getByRole('region', { name: 'Dokument fehlt' })).getByRole('listitem')).toHaveTextContent(P2.uuid);
  expect(main().getByText(RECOMMENDATION)).toBeInTheDocument();
});

it('liest je SSP nur Beschreibungen und Freigabestände, keine Dokumentquelle', async () => {
  await add(seeded.verbundId, root(1), [{ ...P1, priority: 1 }]);
  const { scope: read, ssps } = await readStore(store => store.readProcessOrder(scope.scopeId));
  expect(read).toEqual((await readStore(store => store.listScopes()))[0]);
  expect(ssps).toHaveLength(1);
  expect(ssps[0]).not.toHaveProperty('source');
});

it('zeigt mobil eine Kartenliste statt der Tabelle', async () => {
  media.desktop = false;
  await add(seeded.verbundId, root(1), [{ ...P1, priority: 1 }, P2]);
  open();
  const list = await main().findByRole('list', { name: 'Geschäftsprozesse nach Priorität' }, WAIT);
  expect(within(list).getAllByRole('listitem').map(row => row.textContent)).toEqual([
    '1 · P-01 AntragsbearbeitungRechenzentrum NordC normal · I hoch · A normalFreigabe aktuell',
    '— · P-02 RechnungsstellungRechenzentrum NordC normal · I hoch · A normalPriorität fehltFreigabe aktuell',
  ]);
  expect(main().queryByRole('table')).not.toBeInTheDocument();
});

it.each([
  ['WORKSPACE_SCOPE_NOT_FOUND', 0],
  ['WORKSPACE_STORAGE_FAILED', 1],
])('meldet bei %s nur einen echten Speicherfehler als „Speicher nicht verfügbar“', async (code, notices) => {
  vi.spyOn(WorkspaceStore.prototype, 'readProcessOrder').mockResolvedValue({ ok: false, diagnostic: { code } } as never);
  open();
  await main().findByText('Die Reihenfolge konnte nicht gelesen werden.', undefined, WAIT);
  expect(screen.queryAllByText('Speicher nicht verfügbar')).toHaveLength(notices);
});

it('nennt einen Lesefehler und liest auf Anforderung erneut', async () => {
  await add(seeded.verbundId, root(1), [{ ...P1, priority: 1 }]);
  const spy = vi.spyOn(WorkspaceStore.prototype, 'readProcessOrder').mockResolvedValue({ ok: false, diagnostic: { code: 'WORKSPACE_STORAGE_FAILED' } } as never);
  open();
  expect(await main().findByText('Die Reihenfolge konnte nicht gelesen werden.', undefined, WAIT)).toBeInTheDocument();
  spy.mockRestore();
  fireEvent.click(main().getByRole('button', { name: 'Erneut lesen' }));
  expect(await main().findByRole('table', undefined, WAIT)).toBeInTheDocument();
});

async function openProcess(localId: string) {
  renderWorkspaceArea(buildWorkspaceDocumentUrl(seeded.verbundId, localId as never), withLoadedCatalog(true));
  return within(await main().findByRole('group', { name: 'Reihenfolge der Abarbeitung', hidden: true }, WAIT));
}

it('erfasst die Priorität im Prozess, weist ungültige Werte ab und nennt gleiche Prioritäten im Anwendungsbereich', async () => {
  const { localId } = await add(seeded.verbundId, root(1), [P1]);
  await add(seeded.otherVerbundId, root(2), [{ ...P2, priority: 1 }]);
  const group = await openProcess(localId);
  const field = group.getByLabelText('Priorität');
  expect(group.getByText(RECOMMENDATION)).toBeInTheDocument();
  const apply = main().getByRole('button', { name: 'Prozess übernehmen', hidden: true });
  for (const invalid of ['0', '01', '1.5', '9007199254740992']) {
    fireEvent.change(field, { target: { value: invalid } });
    expect(field).toBeInvalid();
    expect(apply).toBeDisabled();
  }
  fireEvent.change(field, { target: { value: '1' } });
  expect(await group.findByText(/P-02 Rechnungsstellung trägt ebenfalls Priorität 1/, undefined, WAIT)).toBeInTheDocument();
  fireEvent.click(apply);
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(async () => {
    const stored = await readStore(store => store.getDocument(localId));
    const [process] = readSspValue(stored?.source, ['system-implementation', 'components']) as JsonObject[];
    expect(process.props).toContainEqual(expect.objectContaining({ name: 'process-priority', value: '1' }));
  }, WAIT);
});

it.each([['mehrere', ['1', '2'], '1 und 2'], ['doppelte', ['1', '1'], '1 und 1'], ['ungültige', ['0'], '0']])('lässt %s importierte Prioritäten im Editor korrigieren und sperrt bis dahin Speichern und Export', async (_, values, shown) => {
  const source = await orderSsp(root(1), [{ ...P1, priority: 1 }]);
  const [process] = readSspValue(source, ['system-implementation', 'components']) as JsonObject[];
  const props = process.props as JsonObject[];
  const priority = props.find(prop => prop.name === 'process-priority')!;
  process.props = [...props.filter(prop => prop !== priority), ...values.map(value => ({ ...priority, value }))];
  const { localId } = await readStore(store => store.addDocument(seeded.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  const stored = async () => {
    const document = await readStore(store => store.getDocument(localId));
    const [component] = readSspValue(document?.source, ['system-implementation', 'components']) as JsonObject[];
    return (component.props as JsonObject[]).filter(prop => prop.name === 'process-priority').map(prop => prop.value);
  };
  const field = (await openProcess(localId)).getByLabelText('Priorität');
  expect(field).toHaveValue(shown);
  expect(field).toBeEnabled();
  expect(main().getByRole('button', { name: 'Export' })).toBeDisabled();
  expect(await main().findByText(/Freigabe und Rücknahme brauchen einen gespeicherten Stand ohne Projektregelbefund/, undefined, WAIT)).toBeInTheDocument();
  expect(main().getByRole('button', { name: 'Freigabe zurücknehmen…', hidden: true })).toBeDisabled();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/Projektregeln für Zielobjekte und Prozesse sind nicht erfüllt/, undefined, WAIT)).toBeInTheDocument();
  expect(await stored()).toEqual(values);
  fireEvent.change(field, { target: { value: '3' } });
  fireEvent.click(main().getByRole('button', { name: 'Prozess übernehmen', hidden: true }));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(async () => expect(await stored()).toEqual(['3']), WAIT);
  await waitFor(() => expect(main().queryByText(/Projektregelbefund/)).not.toBeInTheDocument(), WAIT);
});

it('zeigt ohne Anwendungsbereich keine Reihenfolgeachse und erhält den Wert', async () => {
  const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === seeded.verbundId)!;
  const [current] = await readStore(store => store.listScopes());
  await readStore(store => store.changeVerbundScope(seeded.verbundId, { scopeId: current.scopeId, savedAt: current.savedAt }, null, verbund.savedAt));
  const { localId } = await add(seeded.verbundId, root(1), [{ ...P1, priority: 1 }]);
  const group = await openProcess(localId);
  expect(await group.findByText('Keine Reihenfolge ohne Anwendungsbereich', undefined, WAIT)).toBeInTheDocument();
  expect(group.getByText(/Die Priorität 1 von P-01 bildet deshalb keine Reihenfolge\./)).toBeInTheDocument();
  expect(group.getByLabelText('Priorität')).toHaveValue('1');
  expect(screen.getAllByRole('link', { name: 'Zuordnen…', hidden: true }).length).toBeGreaterThan(0);
});
