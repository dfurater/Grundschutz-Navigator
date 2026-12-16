import 'fake-indexeddb/auto';
import { fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { mainLandmark, renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

afterEach(async () => { await resetWorkspace(); });

const main = () => within(mainLandmark());
const list = () => within(main().getByRole('region', { name: /Alle Voraussetzungen/ }));
const loaded = async () => within(await main().findByRole('region', { name: /Alle Voraussetzungen/ }));
const checkbox = () => main().getByRole('checkbox', { name: 'Gehört zur Institutionsleitung' });
const WARNING = 'Keine Rolle als Institutionsleitung gekennzeichnet';
const ids = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const role = (n: number, name: string, designated: boolean): ScopeContextItem => ({
  itemId: ids(n), category: 'roles',
  details: {
    role: name, ...(designated ? { designation: 'institution-management' } : {}),
    duties: 'Aufgaben', authority: 'Befugnisse', qualification: 'Qualifikation', substitution: 'Vertretung', conflictHandling: 'Trennung', interfaces: 'Schnittstellen',
  },
  source: { label: 'Geschäftsverteilungsplan', issuedAt: '2026-10-01' }, responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
});

it('kennzeichnet eine Rolle per Tastatur, speichert die Kennzeichnung und erhält sie nach Reload', async () => {
  const user = userEvent.setup();
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, role(1, 'Behördenleitung', false)));
  const first = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await loaded()).findByText(WARNING)).toBeVisible();
  const edit = list().getByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);

  expect(checkbox()).not.toBeChecked();
  // Das Kontrollkästchen folgt in der Tab-Reihenfolge direkt auf das Feld „Bezeichnung der Rolle“.
  main().getByLabelText('Bezeichnung der Rolle').focus();
  await user.tab();
  expect(checkbox()).toHaveFocus();
  await user.keyboard(' ');
  expect(checkbox()).toBeChecked();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(list().getByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' })).toHaveFocus());
  expect(list().getByText('Behördenleitung (Institutionsleitung)')).toBeVisible();
  expect(list().queryByText(WARNING)).toBeNull();
  const [stored] = await readStore(store => store.listScopes());
  expect(stored.items[0].details).toMatchObject({ designation: 'institution-management' });

  first.unmount();
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await loaded()).findByText('Behördenleitung (Institutionsleitung)')).toBeVisible();
  fireEvent.click(await (await loaded()).findByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' }));
  expect(checkbox()).toBeChecked();
});

it('speichert beim Abbrechen nichts und sperrt das Kontrollkästchen bei Schreibsperre', async () => {
  const saveScopeItem = vi.fn(() => fail('WORKSPACE_SCHEMA_NEWER'));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...SCOPE, items: [role(1, 'IT-Betrieb', false)] }]), saveScopeItem }), buildScopeFoundationsUrl(SCOPE.scopeId));
  const edit = await main().findByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  fireEvent.click(checkbox());
  expect(checkbox()).toBeChecked();
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  expect(saveScopeItem).not.toHaveBeenCalled();

  fireEvent.click(main().getByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' }));
  expect(checkbox()).not.toBeChecked();
  fireEvent.click(checkbox());
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(checkbox()).toBeDisabled());
  expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(SCOPE.scopeId, SCOPE.savedAt, expect.objectContaining({
    details: expect.objectContaining({ designation: 'institution-management' }),
  }));
});

it('nennt jede gekennzeichnete Rolle, warnt ohne Kennzeichnung und zeigt ohne Rolle nur „Fehlt“', async () => {
  const items = [role(1, 'Behördenleitung', true), role(2, 'Ständige Vertretung', true), role(3, 'ISB', false)];
  const first = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...SCOPE, items }]) }), buildScopeFoundationsUrl(SCOPE.scopeId));
  expect(await (await loaded()).findByText('Behördenleitung (Institutionsleitung)')).toBeVisible();
  expect(list().getByText('Ständige Vertretung (Institutionsleitung)')).toBeVisible();
  expect(list().getByText('ISB')).toBeVisible();
  expect(list().queryByText(WARNING)).toBeNull();
  const rows = list().getAllByRole('button', { name: /^Rollen: Eintrag \d bearbeiten$/ }).map(button => within(button.closest('li')!));
  for (const row of rows) expect(row.getByText('Erfasst')).toBeVisible();
  first.unmount();

  const second = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...SCOPE, items: [role(3, 'ISB', false)] }]) }), buildScopeFoundationsUrl(SCOPE.scopeId));
  expect(await (await loaded()).findByText(WARNING)).toBeVisible();
  second.unmount();

  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]) }), buildScopeFoundationsUrl(SCOPE.scopeId));
  await (await loaded()).findByRole('button', { name: 'Rollen: Eintrag hinzufügen' });
  expect(list().queryByText(WARNING)).toBeNull();
});
