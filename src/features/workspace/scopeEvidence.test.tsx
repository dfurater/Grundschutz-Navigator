import 'fake-indexeddb/auto';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import { buildScopeBoundary } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { LocalId, ScopeId, WorkspaceResult, WorkspaceScope } from '@/domain/workspaceModel';
import type { WorkspaceStore } from '@/adapters/workspaceStore';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { SCOPE, VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/reviewTrailFixtures')).importGateMock());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/reviewTrailFixtures')).reviewTrailWorkMock());
vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

const LOCATOR = 'DMS / ISMS / Abgrenzung / v2';
const main = () => within(mainLandmark());
const BOUNDARY = {
  organization: 'Verwaltung', processCoverage: 'Netzbetrieb', infrastructure: 'Standort Nord', externalParties: 'keine',
  interfaces: 'Portal', exclusions: 'keine', content: '', sourceLabel: 'Abgrenzung', sourceVersion: 'v1', sourceIssuedAt: '',
  role: 'ISB', party: 'Sicherheitsorganisation',
};
const COMPLIANCE = {
  itemId: '01234567-aaaa-4000-8000-0123456789ab', category: 'compliance',
  details: { kind: 'legal', obligation: 'NIS2', relevance: 'hoch', priority: '1', consultedFunction: 'Recht' },
  source: { label: 'Register', version: '3' }, responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
} satisfies ScopeContextItem;

afterEach(async () => { await resetWorkspace(); });

const done = <T,>(value: T): WorkspaceResult<T> => ({ ok: true, value });
const profile = (title: string, lastModified: string) => {
  const source = makeSchemaValidOscalDocument('profile', '1.2.2');
  const metadata = (source.profile as { metadata: Record<string, unknown> }).metadata;
  metadata.title = title;
  metadata['last-modified'] = lastModified;
  return { source, context: { trustClass: 'class-2-local-user' as const }, rootType: 'profile' as const, oscalVersion: '1.2.2' as const };
};
const scopeOf = async (store: WorkspaceStore, scopeId: ScopeId) => {
  const listed = await store.listScopes();
  if (!listed.ok) throw new Error('fixture');
  return listed.value.find(row => row.scopeId === scopeId)!;
};

/** Ansicht „Beleg zuordnen“ ohne die verborgene Editoransicht. */
async function openPick(trigger: string) {
  fireEvent.click(main().getByRole('button', { name: trigger }));
  const heading = await main().findByRole('heading', { level: 1, name: 'Beleg zuordnen' });
  await waitFor(() => expect(heading).toHaveFocus());
  return within(heading.parentElement!);
}

it('erfasst einen externen Fundort an der Abgrenzung als passiven Text und führt den Fokus zurück', async () => {
  const scope = await readStore(async store => {
    const created = await store.createScope('Netzbetrieb');
    if (!created.ok) return created;
    return store.saveScopeBoundary(created.value.scopeId, created.value.savedAt, BOUNDARY);
  });
  const network = vi.spyOn(globalThis, 'fetch');
  const view = renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  const card = within(await main().findByRole('region', { name: 'Abgrenzung' }));
  expect(await card.findByText('Beleg fehlt')).toBeVisible();
  const edit = card.getByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);

  const pick = await openPick('Abgrenzung: Beleg zuordnen…');
  expect(pick.getAllByRole('radio').every(radio => !(radio as HTMLInputElement).checked)).toBe(true);
  expect(pick.getByRole('button', { name: 'Beleg zuordnen' })).toBeDisabled();
  fireEvent.click(pick.getByRole('radio', { name: 'Fundort als Text erfassen' }));
  fireEvent.change(pick.getByLabelText('Titel'), { target: { value: 'Abgrenzung v2' } });
  fireEvent.change(pick.getByLabelText('Fundort'), { target: { value: LOCATOR } });
  fireEvent.change(pick.getByLabelText('Version'), { target: { value: 'v2' } });
  fireEvent.change(pick.getByLabelText('Datum'), { target: { value: '2026-10-22' } });
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));

  await waitFor(() => expect(main().getByRole('button', { name: 'Abgrenzung: Beleg zuordnen…' })).toHaveFocus());
  const section = within(main().getByRole('region', { name: 'Belege' }));
  expect(section.getByText('Extern referenziert')).toBeVisible();
  expect(section.getByText(LOCATOR)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));

  const after = within(await main().findByRole('region', { name: 'Abgrenzung' }));
  expect(await after.findAllByText('Extern referenziert')).toHaveLength(2);
  expect(after.getByText(LOCATOR).closest('a')).toBeNull();
  expect(network).not.toHaveBeenCalled();
  expect(JSON.stringify(view.router.state.location) + document.title).not.toMatch(/DMS|Abgrenzung v2/);
});

it('zeigt einen lokalen Beleg als erfasst, nach Änderung als überholt, übernimmt den Stand und meldet die Löschung', async () => {
  const seeded = await readStore(async store => {
    const created = await store.createScope('Netzbetrieb');
    if (!created.ok) return created;
    const verbund = await store.createVerbund('VA', created.value);
    if (!verbund.ok) return verbund;
    const document = await store.addDocument(verbund.value.verbundId, profile('P1_TITLE', '2026-11-12T10:41:00Z'));
    if (!document.ok) return document;
    const scope = await scopeOf(store, created.value.scopeId);
    const saved = await store.saveScopeItem(scope.scopeId, scope.savedAt, COMPLIANCE);
    return saved.ok ? done({ scope: saved.value, document: document.value }) : saved;
  });
  const first = renderWorkspaceArea(buildScopeFoundationsUrl(seeded.scope.scopeId));
  const edit = await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const pick = await openPick('Compliance: Beleg zuordnen…');
  expect(await pick.findByText('VA')).toBeVisible();
  fireEvent.click(pick.getByRole('radio', { name: /P1_TITLE/ }));
  expect(pick.getByLabelText('Titel')).toHaveValue('P1_TITLE');
  fireEvent.change(pick.getByLabelText('Datum'), { target: { value: '2026-11-12' } });
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Compliance: Beleg zuordnen…' })).toHaveFocus());
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  const list = await main().findByRole('region', { name: /Alle Voraussetzungen/ });
  await waitFor(() => expect(within(list).getByText(/^Dokument$/)).toBeVisible());
  expect((await within(list).findAllByText('Erfasst')).length).toBeGreaterThan(0);
  first.unmount();

  await readStore(async store => store.saveDocument(seeded.document.localId, seeded.document.savedAt, null, profile('P1_CHANGED', '2026-11-14T09:12:00Z')));
  const second = renderWorkspaceArea(buildScopeFoundationsUrl(seeded.scope.scopeId));
  expect(await main().findByText('Datei geändert')).toBeVisible();
  expect(main().getAllByText('Überholt').length).toBeGreaterThan(0);
  // Eine überholte Kategorie zählt nicht als erfasst.
  expect(main().getByText('0 von 8 erfasst')).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' }));
  fireEvent.click(await main().findByRole('button', { name: 'P1_TITLE: Stand übernehmen' }));
  await waitFor(() => expect(main().queryByText('Datei geändert')).toBeNull());
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  expect(await main().findByText('1 von 8 erfasst')).toBeVisible();
  fireEvent.click(await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' }));

  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  second.unmount();

  await readStore(async store => store.deleteDocument(seeded.document.localId as LocalId));
  renderWorkspaceArea(buildScopeFoundationsUrl(seeded.scope.scopeId));
  const gone = within(await main().findByRole('region', { name: /Alle Voraussetzungen/ }));
  expect(await gone.findAllByText('Nicht auflösbar')).toHaveLength(3);
  expect(gone.getByText(/Belegziel nicht auflösbar/)).toBeVisible();
});

it('entfernt eine Indexzeile nach Bestätigung und zeigt verwaiste Referenz und fehlende Felder', async () => {
  const scope = await readStore(async store => {
    const created = await store.createScope('Netzbetrieb');
    if (!created.ok) return created;
    const item = { ...COMPLIANCE, details: { kind: 'legal', obligation: 'NIS2' } } as ScopeContextItem;
    const saved = await store.saveScopeItem(created.value.scopeId, created.value.savedAt, item);
    if (!saved.ok) return saved;
    return store.addScopeEvidence(saved.value.scopeId, { savedAt: saved.value.savedAt }, item.itemId, { title: 'Register', sourceVersion: '1', target: { kind: 'external', locator: LOCATOR } });
  });
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const remove = await main().findByRole('button', { name: 'Register: Beleg entfernen…' });
  fireEvent.click(remove);
  const dialog = within(await screen.findByRole('alertdialog', { name: 'Beleg „Register“ entfernen' }));
  expect(dialog.getByText(/Ein Eintrag behält die Zuordnung als verwaiste Referenz/)).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Beleg entfernen' }));
  const section = within(main().getByRole('region', { name: 'Belege' }));
  expect(await section.findByText('Verwaiste Referenz')).toBeVisible();
  expect(section.getByText('Nicht auflösbar')).toBeVisible();
  // Der auslösende Knopf ist entfallen; der Fokus geht an „Beleg zuordnen…“.
  await waitFor(() => expect(main().getByRole('button', { name: 'Compliance: Beleg zuordnen…' })).toHaveFocus());
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  const list = within(await main().findByRole('region', { name: /Alle Voraussetzungen/ }));
  expect(list.getAllByText('Nicht auflösbar')).toHaveLength(3);
  expect(list.getByText(/Offene Angaben: Relevanz, Priorität, Angehörte Stelle/)).toBeVisible();
});

it('behält die Eingabe bei einem Konflikt und schreibt nichts', async () => {
  const boundary = buildScopeBoundary('11111111-aaaa-4000-8000-0123456789ab', BOUNDARY)!;
  const scope: WorkspaceScope = { ...SCOPE, items: [boundary] };
  const addScopeEvidence = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), addScopeEvidence }), buildScopeUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const pick = await openPick('Abgrenzung: Beleg zuordnen…');
  expect(pick.getByText('Kein Dokument in den Informationsverbünden dieses Anwendungsbereichs')).toBeVisible();
  fireEvent.click(pick.getByRole('radio', { name: 'Fundort als Text erfassen' }));
  fireEvent.change(pick.getByLabelText('Titel'), { target: { value: 'Abgrenzung v2' } });
  fireEvent.change(pick.getByLabelText('Fundort'), { target: { value: LOCATOR } });
  fireEvent.change(pick.getByLabelText('Version'), { target: { value: 'v2' } });
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));
  expect(await pick.findByText(/Nichts zugeordnet\. Die Eingabe bleibt erhalten\./)).toHaveAttribute('role', 'alert');
  expect(pick.getByLabelText('Fundort')).toHaveValue(LOCATOR);
  expect(addScopeEvidence).toHaveBeenCalledWith(scope.scopeId, { savedAt: scope.savedAt }, boundary.itemId, { title: 'Abgrenzung v2', sourceVersion: 'v2', target: { kind: 'external', locator: LOCATOR } });
  fireEvent.click(pick.getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Abgrenzung: Beleg zuordnen…' })).toHaveFocus());
});

it('meldet einen Lesefehler der Dokumente mit Wiederholen und behält die Eingabe über einen Routenwechsel', async () => {
  const boundary = buildScopeBoundary('11111111-aaaa-4000-8000-0123456789ab', BOUNDARY)!;
  const scope: WorkspaceScope = { ...SCOPE, items: [boundary] };
  let readable = false;
  const listEvidenceCandidates = vi.fn(() => readable ? ok([]) : fail('WORKSPACE_STORAGE_FAILED'));
  const view = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), listEvidenceCandidates }), buildScopeUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const pick = await openPick('Abgrenzung: Beleg zuordnen…');
  expect(await pick.findByText('Dokumente nicht lesbar.')).toHaveAttribute('role', 'alert');
  readable = true;
  fireEvent.click(pick.getByRole('button', { name: 'Erneut lesen' }));
  expect(await pick.findByText('Kein Dokument in den Informationsverbünden dieses Anwendungsbereichs')).toBeVisible();
  fireEvent.click(pick.getByRole('radio', { name: 'Fundort als Text erfassen' }));
  fireEvent.change(pick.getByLabelText('Fundort'), { target: { value: LOCATOR } });

  await act(() => view.router.navigate('/'));
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  const again = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(again).toBeEnabled());
  fireEvent.click(again);
  const back = await openPick('Abgrenzung: Beleg zuordnen…');
  expect(back.getByRole('radio', { name: 'Fundort als Text erfassen' })).toBeChecked();
  expect(back.getByLabelText('Fundort')).toHaveValue(LOCATOR);
  fireEvent.click(back.getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(await main().findByRole('button', { name: 'Abgrenzung: Beleg zuordnen…' }));
  const fresh = within((await main().findByRole('heading', { level: 1, name: 'Beleg zuordnen' })).parentElement!);
  expect(fresh.getByRole('radio', { name: 'Fundort als Text erfassen' })).not.toBeChecked();
});

it('lässt übernommene Angaben dem gewählten Dokument folgen und behält eigene Eingaben', async () => {
  const boundary = buildScopeBoundary('11111111-aaaa-4000-8000-0123456789ab', BOUNDARY)!;
  const scope: WorkspaceScope = { ...SCOPE, items: [boundary] };
  const verbund = { ...VERBUND, scopeId: scope.scopeId };
  const candidate = (n: number) => ({
    localId: `0000000${n}-0000-4000-8000-000000000000` as LocalId, verbundId: verbund.verbundId, savedAt: 's', verbundSavedAt: 'v',
    rootType: 'profile' as const, title: `Profil ${n}`, version: `${n}.0`, missingStand: [],
  });
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), listVerbuende: () => ok([verbund]), listEvidenceCandidates: () => ok([candidate(1), candidate(2)]) }), buildScopeUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const pick = await openPick('Abgrenzung: Beleg zuordnen…');
  fireEvent.click(await pick.findByRole('radio', { name: /Profil 1/ }));
  fireEvent.change(pick.getByLabelText('Version'), { target: { value: 'eigene' } });
  fireEvent.click(pick.getByRole('radio', { name: /Profil 2/ }));
  expect(pick.getByLabelText('Titel')).toHaveValue('Profil 2');
  expect(pick.getByLabelText('Version')).toHaveValue('eigene');
});

it('vergleicht übernommene Angaben mit dem übernommenen Wert, auch wenn das Dokument inzwischen neu gelesen ist', async () => {
  const boundary = buildScopeBoundary('11111111-aaaa-4000-8000-0123456789ab', BOUNDARY)!;
  const scope: WorkspaceScope = { ...SCOPE, items: [boundary] };
  const verbund = { ...VERBUND, scopeId: scope.scopeId };
  let renamed = '';
  const candidate = (n: number) => ({
    localId: `0000000${n}-0000-4000-8000-000000000000` as LocalId, verbundId: verbund.verbundId, savedAt: 's', verbundSavedAt: 'v',
    rootType: 'profile' as const, title: `Profil ${n}${n === 1 ? renamed : ''}`, version: `${n}.0`, missingStand: [],
  });
  const view = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), listVerbuende: () => ok([verbund]), listEvidenceCandidates: () => ok([candidate(1), candidate(2)]) }), buildScopeUrl(scope.scopeId));
  const edit = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const pick = await openPick('Abgrenzung: Beleg zuordnen…');
  fireEvent.click(await pick.findByRole('radio', { name: /Profil 1/ }));
  expect(pick.getByLabelText('Titel')).toHaveValue('Profil 1');

  renamed = ' neu';
  await act(() => view.router.navigate('/'));
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  const again = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(again).toBeEnabled());
  fireEvent.click(again);
  const back = await openPick('Abgrenzung: Beleg zuordnen…');
  expect(await back.findByRole('radio', { name: /Profil 1 neu/ })).toBeChecked();
  fireEvent.click(back.getByRole('radio', { name: /Profil 2/ }));
  expect(back.getByLabelText('Titel')).toHaveValue('Profil 2');
  expect(back.getByLabelText('Version')).toHaveValue('2.0');
});
