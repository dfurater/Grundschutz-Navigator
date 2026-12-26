import 'fake-indexeddb/auto';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readSspProcessesInWorker } from '@/adapters/profileWorkbench';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildStationUrl, buildVerbundUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import { scopeBoundaryInput } from '@/domain/scopeBoundary';
import { VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace, seedWorkspace, value } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => {
  const { processClass2OscalBytes } = await import('@/domain/oscalClass2Import');
  return { importClass2OscalDocument: processClass2OscalBytes };
});
vi.mock('@/adapters/profileWorkbench', { spy: true });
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

it('zeigt höchstens drei Aufgaben je Schritt und klappt die übrigen an Ort und Stelle auf', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const verbund = await readStore(store => store.createVerbund('Leitstelle'));
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: [{ verbundId: verbund.verbundId, savedAt: verbund.savedAt }] }));
  await readStore(async store => {
    const current = value(await store.listScopes())[0];
    return store.saveScopeBoundary(scope.scopeId, current.savedAt, { ...scopeBoundaryInput(undefined), organization: 'Betrieb' });
  });
  renderWorkspaceArea(buildVerbundUrl(verbund.verbundId));
  const first = await step('Erhebung und Planung');
  expect(first.open).toBe(true);
  expect(within(first).getAllByRole('listitem')).toHaveLength(4);
  expect(within(first).getByText('Leitungsentscheidung zur Abgrenzung')).toBeVisible();
  expect(within(first).getAllByText(/^Aktueller Umfang: 1 Grundlage \(Abgrenzung\)/)).toHaveLength(1);
  const more = within(first).getByRole('button', { name: /^Alle \d+ Aufgaben anzeigen/ });
  fireEvent.click(more);
  expect(within(first).getByText('Interessierte Parteien erfassen')).toBeVisible();
  // Der erste neu gezeigte Eintrag erhält den Fokus, weil der Knopf entfällt.
  expect(within(first).getAllByRole('listitem')[3]).toHaveFocus();
  // Die fehlende Ressourcenentscheidung führt auf der Grundlagenseite direkt zu den Leitungsvorgaben.
  fireEvent.click(within(first).getByRole('link', { name: /^Grundlagen öffnen, Leitungsentscheidung zu Ressourcen/ }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitungsvorgaben: Eintrag hinzufügen' })).toHaveFocus());
});

it('zeigt sehr viele Aufgaben in Abschnitten statt auf einmal', async () => {
  const { verbundId } = await seedWorkspace();
  const process = (index: number) => ({ uuid: `prozess-${index}`, title: `Prozess ${index}`, context: 'context-complete', cia: 'complete', approval: { state: 'missing' } }) as const;
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(Array.from({ length: 250 }, (_, index) => process(index)));
  renderWorkspaceArea(buildVerbundUrl(verbundId));
  const first = await step('Erhebung und Planung');
  const rows = () => within(first).getAllByText(/^Zuständig: /).length;
  expect(rows()).toBe(3);
  fireEvent.click(within(first).getByRole('button', { name: /^100 weitere Aufgaben anzeigen/ }));
  expect(rows()).toBe(103);
  expect(within(first).getAllByRole('listitem')[3]).toHaveFocus();
  fireEvent.click(within(first).getByRole('button', { name: /^100 weitere Aufgaben anzeigen/ }));
  expect(rows()).toBe(203);
  expect(within(first).getAllByRole('listitem')[103]).toHaveFocus();
  fireEvent.click(within(first).getByRole('button', { name: /^Alle \d+ Aufgaben anzeigen/ }));
  expect(rows()).toBeGreaterThanOrEqual(250);
  expect(within(first).queryByRole('button', { name: /anzeigen/ })).toBeNull();
});

it('findet die Ausgangsaufgabe auch, wenn vor ihr neue Aufgaben entstanden sind', async () => {
  const { verbundId } = await seedWorkspace();
  const process = (name: string) => ({ uuid: name, title: name, context: 'context-complete', cia: 'complete', approval: { state: 'missing' } }) as const;
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(['A', 'B', 'C'].map(process));
  const { router } = renderWorkspaceArea(buildVerbundUrl(verbundId));
  const name = /^SSP öffnen, Leitungsfreigabe Schutzbedarf „C“/;
  fireEvent.click(within(await step('Erhebung und Planung')).getByRole('link', { name }));
  await waitFor(() => expect(router.state.location.pathname).not.toBe(buildVerbundUrl(verbundId)));
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce(['X', 'Y', 'A', 'B', 'C'].map(process));
  await router.navigate(-1);
  await waitFor(() => expect(screen.getByRole('link', { name })).toHaveFocus());

  // Liegt sie weiter hinten als ein Aufklappschritt, bleibt die Liste kurz und der Prozessschritt erhält den Fokus.
  fireEvent.click(screen.getByRole('link', { name }));
  await waitFor(() => expect(router.state.location.pathname).not.toBe(buildVerbundUrl(verbundId)));
  vi.mocked(readSspProcessesInWorker).mockResolvedValueOnce([...Array.from({ length: 200 }, (_, index) => `N${index}`), 'C'].map(process));
  await router.navigate(-1);
  const first = await step('Erhebung und Planung');
  await waitFor(() => expect(first.querySelector('summary')).toHaveFocus());
  expect(within(first).getAllByText(/^Zuständig: /).length).toBeLessThan(10);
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
  expect(await within(details).findByText(/Entscheidungsstand nicht lesbar/)).toBeVisible();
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
      const member = Reflect.get(target, key) as unknown;
      return typeof member === 'function' ? member.bind(target) as unknown : member;
    },
  });
  try {
    renderWorkspaceWithPort(port, buildVerbundUrl(verbundId));
    const details = await step('Erhebung und Planung');
    fireEvent.click(within(details).getByRole('button', { name: /^Alle \d+ Aufgaben anzeigen/ }));
    expect(await within(details).findByText('Geschäftsprozesse prüfen')).toBeVisible();
    // Der Bezug auf dieses SSP gilt ebenso als ungeprüft, obwohl die Bereichsliste noch den angezeigten Stand trug.
    expect(within(details).getByText(/Prozessbezug ungeprüft/)).toBeVisible();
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
