import 'fake-indexeddb/auto';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readSspProcessesInWorker } from '@/adapters/profileWorkbench';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildScopeFoundationsUrl, buildStationUrl, buildVerbundUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import { scopeBoundaryInput } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { deriveMethodikSteps } from '@/features/workspace/methodikTasks';
import { marked } from '@/test/browser/methodikDecisionFixtures';
import { VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { makeFullPoam } from '@/test/fixtures/poams';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { orderSsp } from '@/test/fixtures/processOrder';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace, seedWorkspace, value } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => {
  const { processClass2OscalBytes } = await import('@/domain/oscalClass2Import');
  return { importClass2OscalDocument: processClass2OscalBytes };
});
vi.mock('@/adapters/profileWorkbench', { spy: true });
vi.mock('@/features/workspace/methodikTasks', { spy: true });
vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

const main = () => within(mainLandmark());
const region = () => main().findByRole('region', { name: 'Aufgaben' });
const step = async (name: string) => {
  const heading = await within(await region()).findByRole('heading', { level: 3, name: new RegExp(name) });
  return heading.closest('details') as HTMLDetailsElement;
};
const toggle = (details: HTMLDetailsElement) => fireEvent.click(details.querySelector('summary')!);

afterEach(async () => { await resetWorkspace(); });

it('stellt die fünf Schritte vor die Stationen und lässt jede Station erreichbar', async () => {
  const { verbundId } = await seedWorkspace();
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  await step('Überwachung');
  const tasks = await region();
  expect(within(tasks).getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual([
    '1 · Erhebung und Planung', '2 · Anforderungsanalyse', '3 · Realisierung', '4 · Überwachung', '5 · Kontinuierliche Verbesserung',
  ]);
  const stations = main().getByRole('region', { name: 'Stationen' });
  expect(tasks.compareDocumentPosition(stations) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(stations).getByRole('link', { name: /Umsetzungsplanung öffnen/ })).toHaveAttribute('href', buildStationUrl(verbundId, 'poam'));
  expect(main().queryByText(/unabhängig voneinander betretbar/)).toBeNull();
});

it('zeigt ohne Dokument „Keine Daten“ statt null offener Aufgaben und führt zum Import', async () => {
  const verbund = await readStore(store => store.createVerbund('Leer'));
  renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const details = await step('Überwachung');
  expect(details.querySelector('summary')).toHaveTextContent('Keine Daten');
  expect(details.querySelector('summary')).not.toHaveTextContent('offen');
  toggle(details);
  expect(within(details).getByRole('link', { name: /Prüfergebnisse importieren/ })).toHaveAttribute('href', buildStationUrl(verbund.verbundId, 'assessment'));
  expect(within(details).getAllByText('In der App nicht verfügbar')).toHaveLength(2);
});

it('führt zur Station, setzt dort den Fokus auf die Überschrift und kehrt auf den auslösenden Link zurück', async () => {
  const { verbundId, ssp } = await seedWorkspace();
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  const details = await step('Kontinuierliche Verbesserung');
  toggle(await step('Realisierung'));
  toggle(details);
  const link = within(await step('Realisierung')).getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/ });
  fireEvent.click(link);
  await waitFor(() => expect(router.state.location.pathname).toContain(ssp.localId));
  await waitFor(() => expect(main().getByRole('heading', { level: 1 })).toHaveFocus());
  expect(JSON.stringify(router.state.location) + document.title).not.toContain(SENTINEL);
  await router.navigate(buildVerbundUrl(verbundId));
  await waitFor(() => expect(screen.getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/ })).toHaveFocus());
  expect((await step('Kontinuierliche Verbesserung')).open).toBe(true);
});

it('zeigt höchstens drei Aufgaben je Schritt und fasst weitere gleichartige mit Anzahl und Ziel zusammen', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = await readStore(store => store.createVerbund('Leitstelle'));
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: [{ verbundId: verbund.verbundId, savedAt: verbund.savedAt }] }));
  await readStore(async store => {
    const current = value(await store.listScopes())[0];
    return store.saveScopeBoundary(scope.scopeId, current.savedAt, { ...scopeBoundaryInput(undefined), organization: 'Betrieb' });
  });
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const first = await step('Erhebung und Planung');
  expect(first.open).toBe(true);
  expect(within(first).getAllByText(/^Zuständig: /)).toHaveLength(3);
  expect(within(first).getByText('Leitungsentscheidung zur Abgrenzung')).toBeVisible();
  expect(within(first).getAllByText(/^Aktueller Umfang: 1 Grundlage \(Abgrenzung\)/)).toHaveLength(1);
  // Eine einzelne weitere Aufgabe bleibt mit Zustand, Fehlendem und Ziel benannt.
  expect(within(first).getByText('Prozessreihenfolge festlegen und freigeben').closest('li')).toHaveTextContent('Offen · Netzbetrieb · Zuständig: Institutionsleitung · Fehlt: Vollständige Prozessreihenfolge, Leitungsfreigabe');
  const name = /^Alle 8 offenen Grundlagen anzeigen/;
  const groupLink = within(first).getByRole('link', { name });
  fireEvent.click(groupLink);
  await waitFor(() => expect(router.state.location.pathname).toBe(buildScopeFoundationsUrl(scope.scopeId)));
  await waitFor(() => {
    const heading = main().getByRole('heading', { level: 1, name: 'Gemeinsame Grundlagen' });
    expect(heading).toBeVisible();
    expect(heading).toHaveFocus();
    expect(groupLink).not.toBeInTheDocument();
  });
  await router.navigate(-1);
  await waitFor(() => expect(screen.getByRole('link', { name })).toHaveFocus());
  // Die fehlende Ressourcenentscheidung führt auf der Grundlagenseite direkt zu den Leitungsvorgaben.
  fireEvent.click(screen.getByRole('link', { name: /^Grundlagen öffnen, Leitungsentscheidung zu Ressourcen/ }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' })).toHaveFocus());
});

it('fasst nur Leitungsentscheidungen zusammen, die das Ziel zeigt, und hält die fehlende Ressourcenvorlage einzeln erreichbar', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = await readStore(store => store.createVerbund('Leitstelle', scope));
  const add = async (details: object) => {
    const [current] = await readStore(store => store.listScopes());
    await readStore(store => store.saveScopeItem(current.scopeId, current.savedAt,
      { itemId: crypto.randomUUID(), category: 'leadership-input', details, evidenceIds: [], conflictsWith: [], supersedes: [] } as unknown as ScopeContextItem));
  };
  for (const n of [1, 2, 3]) await add({ purpose: 'other', subjectTitle: `Vorlage ${n}`, request: `Bedarf ${n}` });
  const first = renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const planning = await step('Erhebung und Planung');
  expect(within(planning).queryByText(/Leitungsentscheidungen/)).toBeNull();
  fireEvent.click(within(planning).getByRole('link', { name: 'Grundlagen öffnen, Leitungsentscheidung zu Ressourcen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' })).toHaveFocus());
  first.unmount();

  await add({ purpose: 'resources', request: 'Zwei Stellen' });
  renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  fireEvent.click(within(await step('Erhebung und Planung')).getByRole('link', { name: 'Alle 4 offenen Leitungsentscheidungen anzeigen' }));
  await waitFor(() => expect(main().getAllByRole('region', { name: /^Leitungsfreigabe · / })).toHaveLength(4));
});

it('führt bei leerem Bereich direkt zur Abgrenzung', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = await readStore(store => store.createVerbund('Leitstelle', scope));
  renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  fireEvent.click(within(await step('Erhebung und Planung')).getByRole('link', { name: 'Abgrenzung öffnen, Abgrenzung erfassen' }));
  expect(await main().findByRole('button', { name: /Abgrenzung erfassen/ })).toBeVisible();
});

const process = (name: string) => ({ uuid: name, title: name, context: 'context-complete', cia: 'complete', approval: { state: 'missing' } }) as const;

it('hält die Liste auch bei sehr vielen Prozessen kurz und führt zu ihrem SSP', async () => {
  const { verbundId, ssp } = await seedWorkspace();
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(Array.from({ length: 250 }, (_, index) => process(`P${index}`)));
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  const first = await step('Erhebung und Planung');
  expect(within(first).getAllByText(/^Zuständig: /)).toHaveLength(3);
  expect(within(first).getAllByRole('listitem').length).toBeLessThan(8);
  expect(within(first).getByRole('link', { name: /^Alle 250 offenen Prozessfreigaben anzeigen/ }).getAttribute('href')).toContain(ssp.localId);
});

it('nennt die Anzahl ohne Link, wenn die Prozessfreigaben in mehreren SSPs liegen', async () => {
  const verbund = await readStore(store => store.createVerbund('Leitstelle'));
  for (const name of ['A', 'B', 'C', 'D']) {
    const source = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': { uuid: string } };
    source['system-security-plan'].uuid = crypto.randomUUID();
    await readStore(store => store.addDocument(verbund.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }, 'draft'));
    vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce([process(name)]);
  }
  renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const first = await step('Erhebung und Planung');
  expect(within(first).getByText('Insgesamt 4 offene Prozessfreigaben')).toBeVisible();
  expect(within(first).queryByRole('link', { name: /Prozessfreigaben/ })).toBeNull();
});

it('kehrt zum Prozessschritt zurück, wenn die Ausgangsaufgabe inzwischen in der Zusammenfassung steht', async () => {
  const { verbundId } = await seedWorkspace();
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(['A', 'B', 'C'].map(process));
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  fireEvent.click(within(await step('Erhebung und Planung')).getByRole('link', { name: /^SSP öffnen, Leitungsfreigabe Schutzbedarf „C“/ }));
  await waitFor(() => expect(router.state.location.pathname).not.toBe(buildVerbundUrl(verbundId)));
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(['X', 'Y', 'A', 'B', 'C'].map(process));
  await router.navigate(-1);
  const first = await step('Erhebung und Planung');
  await waitFor(() => expect(first.querySelector('summary')).toHaveFocus());
});

it('kehrt auf den Gruppenlink des verlassenen Schritts zurück, auch wenn ein anderer Schritt dieselbe Gruppe zeigt', async () => {
  const verbund = await readStore(store => store.createVerbund('Leitstelle'));
  for (let index = 0; index < 4; index += 1) {
    // Der Speicher nimmt keine mehrfach referenzierten Objekte an.
    const source = JSON.parse(JSON.stringify(makeFullPoam())) as ReturnType<typeof makeFullPoam>;
    source['plan-of-action-and-milestones'].uuid = crypto.randomUUID();
    Object.assign(source['plan-of-action-and-milestones'].risks[0], { deadline: '2020-01-01T00:00:00Z' });
    await readStore(store => store.addDocument(verbund.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'plan-of-action-and-milestones', oscalVersion: '1.2.2' }, 'draft'));
  }
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const name = /^Alle 4 offenen Aufgaben zu Maßnahmen anzeigen/;
  expect(within(await step('Realisierung')).getByRole('link', { name, hidden: true })).toBeInTheDocument();
  toggle(await step('Kontinuierliche Verbesserung'));
  fireEvent.click(within(await step('Kontinuierliche Verbesserung')).getByRole('link', { name }));
  await waitFor(() => expect(router.state.location.pathname).toBe(buildStationUrl(verbund.verbundId, 'poam')));
  await router.navigate(-1);
  const last = await step('Kontinuierliche Verbesserung');
  await waitFor(() => expect(within(last).getByRole('link', { name })).toHaveFocus());
});

/** Ein anderer Tab schreibt; die Liste mit `link` weicht während der neuen Lesung dem Ladehinweis. */
async function rereadFromOtherTab(link: HTMLElement) {
  const otherTab = new BroadcastChannel('gspp-workspace-change');
  try {
    otherTab.postMessage('anderer Tab');
    await waitFor(() => expect(link).not.toBeInTheDocument());
  } finally {
    otherTab.close();
  }
}

it('behält den Tastaturfokus auf dem Aufgabenlink, wenn der Bestand danach neu gelesen wird', async () => {
  const { verbundId } = await seedWorkspace();
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  toggle(await step('Realisierung'));
  const name = /^SSP öffnen, Umsetzungsstand prüfen/;
  fireEvent.click(within(await step('Realisierung')).getByRole('link', { name }));
  await waitFor(() => expect(main().getByRole('heading', { level: 1 })).toHaveFocus());
  await router.navigate(-1);
  await waitFor(() => expect(screen.getByRole('link', { name })).toHaveFocus());
  const before = screen.getByRole('link', { name });
  await rereadFromOtherTab(before);
  await waitFor(() => expect(screen.getByRole('link', { name })).toHaveFocus());
});

it('lässt den Fokus auf einem Stationslink, der noch während der Lesung nach der Rückkehr gewählt wird', async () => {
  const { verbundId } = await seedWorkspace();
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  toggle(await step('Realisierung'));
  fireEvent.click(within(await step('Realisierung')).getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/ }));
  await waitFor(() => expect(main().getByRole('heading', { level: 1 })).toHaveFocus());
  let finish = () => {};
  vi.mocked(readSspProcessesInWorker).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve([]); }));
  await router.navigate(-1);
  await main().findByText('Aufgaben werden gelesen…');
  const station = await main().findByRole('link', { name: /Umsetzungsplanung öffnen/ });
  act(() => station.focus());
  finish();
  await step('Realisierung');
  expect(station).toHaveFocus();
});

it('holt den Fokus bei einer neuen Lesung nicht zurück, wenn er inzwischen woanders steht', async () => {
  const { verbundId } = await seedWorkspace();
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  toggle(await step('Realisierung'));
  const before = within(await step('Realisierung')).getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/ });
  act(() => before.focus());
  const elsewhere = screen.getByRole('link', { name: 'Zum Hauptinhalt springen' });
  act(() => elsewhere.focus());
  await rereadFromOtherTab(before);
  await step('Realisierung');
  expect(elsewhere).toHaveFocus();
});

async function seedTwoSsps() {
  const { verbundId, ssp } = await seedWorkspace();
  const second = structuredClone(ssp.source) as { 'system-security-plan': { uuid: string } };
  second['system-security-plan'].uuid = crypto.randomUUID();
  await readStore(store => store.addDocument(verbundId, { source: second, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }, 'draft'));
  return verbundId;
}

it('behält die übrigen Prozessstände, wenn das Lesen eines SSP scheitert', async () => {
  const verbundId = await seedTwoSsps();
  vi.mocked(readSspProcessesInWorker).mockRejectedValueOnce(new Error('Lesen gescheitert'))
    .mockResolvedValueOnce([{ uuid: 'A', title: 'A', context: 'context-complete', cia: 'complete', approval: { state: 'missing' } }]);
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  const first = await step('Erhebung und Planung');
  expect(await within(first).findByText('Geschäftsprozesse prüfen')).toBeVisible();
  expect(within(first).getByText('Leitungsfreigabe Schutzbedarf „A“')).toBeVisible();
});

it('liest mehrere SSP nacheinander', async () => {
  const verbundId = await seedTwoSsps();
  let running = 0;
  let peak = 0;
  let calls = 0;
  const read = vi.mocked(readSspProcessesInWorker);
  read.mockImplementation(async () => {
    calls += 1;
    peak = Math.max(peak, ++running);
    await new Promise(resolve => { setTimeout(resolve, 20); });
    running -= 1;
    return [];
  });
  try {
    renderWorkspaceArea(buildVerbundUrl(verbundId));
    await step('Erhebung und Planung');
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(peak).toBe(1);
  } finally {
    read.mockReset();
  }
});

it('öffnet „Zuordnen…“ als Aktion und sperrt sie bei Schreibsperre, während Lesen möglich bleibt', async () => {
  renderWorkspaceWithPort(fakePort({ schemaStatus: () => ok('newer') }), buildVerbundUrl(VERBUND.verbundId));
  const details = await step('Erhebung und Planung');
  await waitFor(() => expect(within(details).getByRole('button', { name: /^Zuordnen…, Anwendungsbereich zuordnen/ })).toBeDisabled());
  expect(within(await region()).getAllByRole('heading', { level: 3 })).toHaveLength(5);
});

it('zeigt einen nicht lesbaren Entscheidungsstand als solchen', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const items = [{ itemId: crypto.randomUUID(), category: 'policy', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] }] as never;
  const verbund = { ...VERBUND, scopeId: scope.scopeId };
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...scope, items }]), listVerbuende: () => ok([verbund]), readMethodikStand: () => fail('WORKSPACE_STORAGE_FAILED'),
  }), buildVerbundUrl(VERBUND.verbundId));
  const details = await step('Erhebung und Planung');
  expect(await within(details).findAllByText(/Entscheidungsstand nicht lesbar/)).toHaveLength(2);
});

it('führt eine freigegebene Gesamtreihenfolge als erfasst und nach einer neuen Priorität als überholt', async () => {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const scope = await readStore(store => store.saveScopeItem(created.scopeId, created.savedAt, marked));
  const { verbundId } = await readStore(store => store.createVerbund('Leitstelle', scope));
  const document = async (priority: number) => ({ source: await orderSsp('20000000-0000-4000-8000-000000000001', [
    { uuid: '10000000-0000-4000-8000-000000000001', id: 'P-01', title: 'Störung', priority: 1 }, { uuid: '10000000-0000-4000-8000-000000000002', id: 'P-02', title: 'Archiv', priority },
  ]), context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' } as const);
  const stored = await readStore(async store => store.addDocument(verbundId, await document(2)));
  const order = async () => {
    const view = renderWorkspaceArea(buildVerbundUrl(verbundId));
    const details = await step('Erhebung und Planung');
    const text = within(details).getByText('Leitungsfreigabe der Gesamtreihenfolge').closest('li')!.textContent;
    const open = details.querySelector('summary')!.textContent;
    view.unmount();
    return { text, open: Number(/(\d+) offen/.exec(open)![1]) };
  };
  const before = await order();
  expect(before.text).toContain('Fehlt: Leitungsfreigabe');

  const subject = { kind: 'process-order', scopeId: scope.scopeId } as const;
  await readStore(async store => {
    const stand = value(await store.readMethodikStand(subject, '2026-12-01'));
    const { hash } = stand.result.current!;
    return store.appendMethodikDecision({ subject, decision: 'approved', boundHash: hash, roleItemId: marked.itemId, party: 'Leitung', reason: 'Beschluss', decidedAt: '2026-12-01T12:00:00Z' },
      { savedAt: stand.scope.savedAt, lastSequence: 0, hash, documents: stand.order!.documents });
  });
  const approved = await order();
  expect(approved.text).toContain('Freigabe erklärt am 01.12.2026');
  expect(approved.text).toMatch(/Erfasst/);
  expect(approved.open).toBe(before.open - 1);

  await readStore(async store => store.saveDocument(stored.localId, stored.savedAt, null, await document(3)));
  const stale = await order();
  expect(stale.text).toContain('Fehlt: Freigabe überholt');
  expect(stale.open).toBe(before.open);
});

it('verknüpft einen inzwischen geänderten Bereich nicht mit einer Entscheidung zum neuen Stand', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const policy = { itemId: crypto.randomUUID(), category: 'policy', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] };
  const shown = { ...scope, items: [policy] as never };
  let read = false;
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([read ? { ...shown, savedAt: '2099-01-01T00:00:00.000Z' } : shown]),
    listVerbuende: () => ok([{ ...VERBUND, scopeId: scope.scopeId }]),
    methodikResult: () => { read = true; return ok({ state: 'approved', causes: [], current: { hash: 'neu' } }); },
  }), buildVerbundUrl(VERBUND.verbundId));
  const details = await step('Erhebung und Planung');
  // Auch die Abgrenzung gehört zum überholten Stand; keine Zeile des Bereichs wird daraus bewertet.
  expect(await within(details).findByText(/Anwendungsbereich nicht lesbar/)).toBeVisible();
  expect(within(details).queryByText('Leitungsfreigabe der Leitlinie')).toBeNull();
  expect(within(details).queryByText('Erfasst')).toBeNull();
});

it('verknüpft Prozesse eines inzwischen geänderten SSP nicht mit dem angezeigten Dokumentstand', async () => {
  const { verbundId, ssp } = await seedWorkspace();
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === verbundId)!;
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: [{ verbundId, savedAt: verbund.savedAt }] }));
  const request = { itemId: crypto.randomUUID(), category: 'leadership-input', evidenceIds: [], conflictsWith: [], supersedes: [],
    details: { purpose: 'process-protection', request: 'Anfrage', process: { verbundId, sspLocalId: ssp.localId, processUuid: crypto.randomUUID() } } };
  const real = value(await WorkspaceStore.open());
  let reads = 0;
  const port = new Proxy(real, {
    get(target, key) {
      if (key === 'listScopes') return async () => {
        const result = await target.listScopes();
        return result.ok ? { ok: true, value: result.value.map(row => ({ ...row, items: [request] })) } : result;
      };
      if (key === 'getDocument') return async (localId: never) => {
        const result = await target.getDocument(localId);
        // Die Verbundansicht liest zuerst; erst die Aufgabenlesung trifft den neuen Stand.
        return result.ok && result.value?.localId === ssp.localId && reads++ > 0 ? { ok: true, value: { ...result.value, savedAt: '2099-01-01T00:00:00.000Z' } } : result;
      };
      if (key === 'readMethodikStand') return async (...args: Parameters<WorkspaceStore['readMethodikStand']>) => {
        const result = await target.readMethodikStand(...args);
        if (!result.ok || !result.value.order) return result;
        const documents = result.value.order.documents.map(row => ({ ...row, savedAt: '2099-01-01T00:00:00.000Z' }));
        return { ok: true, value: { ...result.value, order: { ...result.value.order, documents } } };
      };
      const member = Reflect.get(target, key) as unknown;
      return typeof member === 'function' ? member.bind(target) as unknown : member;
    },
  });
  try {
    renderWorkspaceWithPort(port, buildVerbundUrl(verbundId));
    const details = await step('Erhebung und Planung');
    expect(await within(details).findByText('Geschäftsprozesse prüfen')).toBeVisible();
    // Der Bezug auf dieses SSP gilt ebenso als ungeprüft, obwohl die Bereichsliste noch den angezeigten Stand trug.
    expect(vi.mocked(deriveMethodikSteps).mock.lastCall?.[0].ssps).toBeNull();
    expect(vi.mocked(deriveMethodikSteps).mock.lastCall?.[0].order).toBeNull();
  } finally {
    real.close();
  }
});

it('liest die Prozesse des Bereichs nur für Leitungsvorgaben mit Prozessbezug', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const process = { verbundId: VERBUND.verbundId, sspLocalId: crypto.randomUUID(), processUuid: crypto.randomUUID() };
  const listScopeProcesses = vi.fn(() => ok([]));
  const entry = (details: object, supersedes: string[] = []) => ({ itemId: crypto.randomUUID(), category: 'leadership-input', details, evidenceIds: [], conflictsWith: [], supersedes });
  const open = (...items: ReturnType<typeof entry>[]) => renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...scope, items: items as never }]),
    listVerbuende: () => ok([{ ...VERBUND, scopeId: scope.scopeId }]), listScopeProcesses,
  }), buildVerbundUrl(VERBUND.verbundId));
  const plain = { purpose: 'process-protection', request: 'Anfrage' };
  const referencing = entry({ ...plain, process });
  // Auch der Prozessbezug einer ersetzten Vorgabe braucht keine Bereichslesung.
  for (const items of [[entry(plain)], [referencing, entry(plain, [referencing.itemId])]]) {
    const { unmount } = open(...items);
    await step('Erhebung und Planung');
    expect(listScopeProcesses).not.toHaveBeenCalled();
    unmount();
  }
  open(referencing);
  await step('Erhebung und Planung');
  expect(listScopeProcesses.mock.calls).toEqual([[scope.scopeId]]);
  // Ein Import in einem anderen Tab kann eine Prozess-UUID mehrdeutig machen, ohne den Bereich fortzuschreiben.
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  await waitFor(() => expect(listScopeProcesses).toHaveBeenCalledTimes(2));
  channel.close();
});

it('zeigt die Aufgaben als nicht auflösbar, wenn das Lesen abbricht', async () => {
  const { verbundId } = await seedWorkspace();
  vi.mocked(readSspProcessesInWorker).mockRejectedValueOnce(new Error('Chunk nicht ladbar'));
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  expect(await within(await step('Erhebung und Planung')).findByText('Geschäftsprozesse prüfen')).toBeVisible();
});

it('fokussiert nach einem gescheiterten Aufgabenziel keine andere Station', async () => {
  const { verbundId, ssp } = await seedWorkspace();
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  const link = within(await step('Realisierung')).getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/, hidden: true });
  await readStore(store => store.deleteDocument(ssp.localId));
  fireEvent.click(link);
  await waitFor(() => expect(router.state.location.pathname).toContain(ssp.localId));
  await router.navigate(buildStationUrl(verbundId, 'assessment'));
  expect(await main().findByRole('heading', { level: 2, name: 'Station Assessment' })).not.toHaveFocus();
});

it('erneuert den Fokusauftrag eines gescheiterten Ziels bei einem späteren direkten Aufruf nicht', async () => {
  const { verbundId } = await seedWorkspace();
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  const link = within(await step('Realisierung')).getByRole('link', { name: /^SSP öffnen, Umsetzungsstand prüfen/, hidden: true });
  const target = link.getAttribute('href')!;
  fireEvent.click(link);
  // Der Wechsel zur Startseite des Arbeitsbereichs verlässt das Ziel, bevor dessen Überschrift steht; dort gibt es keinen Fokusauftrag.
  await router.navigate(buildWorkspaceIndexUrl());
  await router.navigate(target);
  await waitFor(() => expect(router.state.location.pathname).toBe(target));
  // Der Ladezustand hat eine eigene, nicht fokussierbare Überschrift; geprüft wird die des Ziels.
  await waitFor(() => expect(document.querySelector('[data-workspace-state]')).toBeNull());
  expect(await main().findByRole('heading', { level: 1 })).not.toHaveFocus();
});

it('setzt den Fokus nach einem Stationslink auf die Überschrift der Station', async () => {
  const { verbundId } = await seedWorkspace();
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  fireEvent.click(within(await step('Überwachung')).getByRole('link', { name: /^Prüfung öffnen, Prüfergebnisse zum Prüfplan aufnehmen/, hidden: true }));
  await waitFor(() => expect(main().getByRole('heading', { level: 2, name: 'Station Assessment' })).toHaveFocus());
});
