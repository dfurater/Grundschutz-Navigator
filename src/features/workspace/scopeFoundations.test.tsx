import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl, buildScopeUrl, buildVerbundUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

const main = () => within(mainLandmark());
const card = () => within(main().getByRole('region', { name: 'Gemeinsame Grundlagen' }));
const change = (label: string, value: string) => fireEvent.change(main().getByLabelText(label), { target: { value } });
const open = () => main().getByRole('link', { name: 'Grundlagen öffnen' });
const add = () => main().getByRole('button', { name: 'Kontext: Eintrag hinzufügen' });
const save = () => main().getByRole('button', { name: 'Speichern' });
const sourceUrl = `https://quelle.invalid/${SENTINEL}`;
const existing = {
  itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'context', content: SENTINEL,
  details: { side: 'external', influence: 'Meldepflichten' },
  source: { label: sourceUrl, issuedAt: '2026-10-20' },
  responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
} satisfies ScopeContextItem;

afterEach(async () => { await resetWorkspace(); });

async function saveContext(side: 'internal' | 'external') {
  const button = await main().findByRole('button', { name: 'Kontext: Eintrag hinzufügen' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(main().getByRole('heading', { name: 'Kontext erfassen' })).toHaveFocus();
  change('Seite', side);
  change('Auswirkung auf das ISMS', 'Meldepflichten');
  change('Quelle', side === 'external' ? sourceUrl : 'Kontextanalyse v2');
  change('Datum', '2026-10-20');
  change('Rolle', 'ISB');
  change('Zuständige Stelle', 'Sicherheitsorganisation');
  fireEvent.click(save());
  await waitFor(() => expect(add()).toHaveFocus());
}

it('erfasst zwei Kontextseiten, zeigt nur den gespeicherten Quellenstand und erhält ihn nach Reload', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const first = renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  await main().findByRole('region', { name: 'Gemeinsame Grundlagen' });
  expect(card().getByText('0 von 8 erfasst')).toBeVisible();
  expect(card().getAllByText('Fehlt')).toHaveLength(8);
  fireEvent.click(open());
  await waitFor(() => expect(main().getByRole('heading', { name: 'Gemeinsame Grundlagen', level: 1 })).toHaveFocus());

  await saveContext('external');
  expect(main().getByText('innere Faktoren fehlen')).toBeVisible();
  expect(main().getByText(`${sourceUrl} · 20.10.2026`).closest('a')).toBeNull();
  expect(JSON.stringify(first.router.state.location) + document.title).not.toContain(SENTINEL);
  expect(main().getByText('ISB · Sicherheitsorganisation')).toBeVisible();

  await saveContext('internal');
  fireEvent.click(main().getByRole('link', { name: /Zurück zum Anwendungsbereich/ }));
  await waitFor(() => expect(open()).toHaveFocus());
  expect(card().getByText('1 von 8 erfasst')).toBeVisible();
  expect(card().getByText('Kontextanalyse v2 · 20.10.2026 · ISB')).toBeVisible();
  expect(card().getByText(`${sourceUrl} · 20.10.2026 · ISB`).closest('a')).toBeNull();
  first.unmount();
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  expect(await main().findByText('1 von 8 erfasst')).toBeVisible();
});

it('fasst gleiche Quellenstände aktiver Einträge auch bei offenem Kontext zusammen', async () => {
  const replaced = { ...existing, source: { label: 'Alter Stand' } };
  const first = { ...existing, itemId: '01234567-bbbb-4000-8000-0123456789ab', supersedes: [replaced.itemId] };
  const second = { ...existing, itemId: '01234567-cccc-4000-8000-0123456789ab', responsibility: { role: 'Datenschutz', party: 'Stelle' } };
  const third = { ...existing, itemId: '01234567-dddd-4000-8000-0123456789ab' };
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [replaced, first, second, third] }]),
  }), buildScopeUrl(SCOPE.scopeId));

  await main().findByRole('region', { name: 'Gemeinsame Grundlagen' });
  expect(card().getByText('Offen')).toBeVisible();
  expect(card().getByText('innere Faktoren fehlen')).toBeVisible();
  expect(card().getByText(`${sourceUrl} · 20.10.2026 · ISB, Datenschutz`)).toBeVisible();
  expect(card().queryByText(/Alter Stand/)).toBeNull();
});

it('öffnet dieselbe Grundlage aus beiden zugeordneten Verbünden und sperrt die Bearbeitung bei Schreibsperre', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const first = await readStore(store => store.createVerbund('Verbund Nord', scope));
  const [afterFirst] = await readStore(store => store.listScopes());
  const second = await readStore(store => store.createVerbund('Verbund Süd', afterFirst));
  const free = await readStore(store => store.createVerbund('Verbund ohne Zuordnung'));
  const [afterSecond] = await readStore(store => store.listScopes());
  await readStore(store => store.saveScopeItem(scope.scopeId, afterSecond.savedAt, existing));

  const { router, unmount } = renderWorkspaceArea(buildVerbundUrl(first.verbundId));
  for (const verbund of [first, second]) {
    await act(() => router.navigate(buildVerbundUrl(verbund.verbundId)));
    await main().findByRole('heading', { name: verbund.name });
    fireEvent.click(await main().findByRole('link', { name: 'Grundlagen öffnen' }));
    expect(await main().findByText(SENTINEL)).toBeVisible();
    expect(router.state.location.pathname).toBe(buildScopeFoundationsUrl(scope.scopeId));
    fireEvent.click(main().getByRole('link', { name: `Zurück zu ${verbund.name}` }));
    await waitFor(() => expect(open()).toHaveFocus());
  }
  await act(() => router.navigate(buildVerbundUrl(free.verbundId)));
  await main().findByRole('heading', { name: free.name });
  expect(main().queryByRole('link', { name: 'Grundlagen öffnen' })).toBeNull();
  unmount();

  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [existing] }]),
    schemaStatus: () => ok('newer'),
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  expect(await main().findByText(SENTINEL)).toBeVisible();
  expect(main().queryByRole('button', { name: /bearbeiten|hinzufügen/i })).toBeNull();
});

it.each(['WORKSPACE_SAVE_CONFLICT', 'WORKSPACE_STORAGE_FAILED'] as const)('behält eine Eingabe bei %s und verwirft sie auf Abbruch', async code => {
  const saveScopeItem = vi.fn(() => fail(code));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), saveScopeItem }), buildScopeFoundationsUrl(SCOPE.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Kontext: Eintrag hinzufügen' }));
  change('Zusammenfassung', SENTINEL);
  fireEvent.click(save());
  const alert = await main().findByText(/Die Eingabe bleibt erhalten\./);
  expect(alert).toHaveAttribute('role', 'alert');
  expect(alert).toHaveFocus();
  expect(main().getByLabelText('Zusammenfassung')).toHaveValue(SENTINEL);
  expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(SCOPE.scopeId, SCOPE.savedAt, expect.objectContaining({ content: SENTINEL }));
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  expect(add()).toHaveFocus();
  expect(main().queryByText(SENTINEL)).toBeNull();
  expect(saveScopeItem).toHaveBeenCalledTimes(1);
});

it('nennt die fehlenden Angaben für jede Verpflichtung und interessierte Partei', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const addCompliance = await main().findByRole('button', { name: 'Compliance: Eintrag hinzufügen' });
  await waitFor(() => expect(addCompliance).toBeEnabled());
  fireEvent.click(addCompliance);
  change('Art der Verpflichtung', 'contractual');
  change('Verpflichtung', 'Benachrichtigung');
  change('Relevanz', 'Hoch');
  change('Priorität', '1');
  change('Quelle', 'Vertrag');
  change('Version', 'v1');
  change('Rolle', 'ISB');
  change('Zuständige Stelle', 'Sicherheitsorganisation');
  fireEvent.click(save());
  expect(await main().findByText('Offene Angaben: Angehörte Stelle')).toBeVisible();

  fireEvent.click(main().getByRole('button', { name: 'Interessierte Parteien: Eintrag hinzufügen' }));
  change('Seite', 'external');
  change('Interessierte Partei', 'Kunden');
  change('Erwartung', 'Verfügbarkeit');
  change('Relevanz', 'Hoch');
  change('Priorität', '1');
  change('Quelle', 'Workshop');
  change('Version', 'v2');
  change('Rolle', 'ISB');
  change('Zuständige Stelle', 'Sicherheitsorganisation');
  fireEvent.click(save());
  expect(await main().findByText('Offene Angaben: Vorgeschlagene Übernahme')).toBeVisible();

  fireEvent.click(main().getByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' }));
  expect(main().getByLabelText('Verpflichtung')).toHaveValue('Benachrichtigung');
  change('Angehörte Stelle', 'Rechtsabteilung');
  fireEvent.click(save());
  expect(await main().findByText('1 von 8 erfasst')).toBeVisible();
  expect(main().getByText('Rechtsabteilung')).toBeVisible();
});

it('behält Entwurf und Vergleichsstand über die Rückkehr zur Grundlagenliste', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const { router } = renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  fireEvent.click(await main().findByRole('link', { name: 'Grundlagen öffnen' }));
  const addContext = await main().findByRole('button', { name: 'Kontext: Eintrag hinzufügen' });
  await waitFor(() => expect(addContext).toBeEnabled());
  fireEvent.click(addContext);
  change('Zusammenfassung', SENTINEL);
  await act(() => router.navigate(-1));
  await main().findByRole('region', { name: 'Gemeinsame Grundlagen' });
  await readStore(store => store.renameScope(scope.scopeId, 'Netzbetrieb Ost', scope.savedAt));
  fireEvent.click(open());
  fireEvent.click(await main().findByRole('button', { name: 'Kontext: Eintrag hinzufügen' }));
  expect(main().getByLabelText('Zusammenfassung')).toHaveValue(SENTINEL);
  fireEvent.click(save());
  expect(await main().findByText(/zwischenzeitlich geändert/)).toHaveAttribute('role', 'alert');

  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(add());
  expect(main().getByLabelText('Zusammenfassung')).toHaveValue('');
});

it('zeigt den konkurrierenden Stand und übernimmt ihn erst nach ausdrücklicher Bestätigung', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const withItem = await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, existing));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: 'Kontext: Eintrag 1 bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  change('Zusammenfassung', 'Mein Entwurf');
  const concurrent = await readStore(store => store.saveScopeItem(scope.scopeId, withItem.savedAt, {
    ...existing, content: 'Konkurrierender Stand',
  }));
  fireEvent.click(save());
  const current = within(await main().findByRole('region', { name: 'Aktueller Speicherstand' }));
  expect(await current.findByText('Konkurrierender Stand')).toBeVisible();
  expect(save()).toBeDisabled();
  expect(main().getByLabelText('Zusammenfassung')).toHaveValue('Mein Entwurf');
  expect((await readStore(store => store.listScopes()))[0].savedAt).toBe(concurrent.savedAt);

  fireEvent.click(current.getByRole('button', { name: 'Als Vergleichsstand übernehmen' }));
  expect(main().getByLabelText('Zusammenfassung')).toHaveValue('Mein Entwurf');
  fireEvent.click(save());
  expect(await main().findByText('Mein Entwurf')).toBeVisible();
  expect(main().queryByText('In einem anderen Tab geändert')).toBeNull();
  expect((await readStore(store => store.listScopes()))[0].items).toEqual([{ ...existing, content: 'Mein Entwurf' }]);
});
