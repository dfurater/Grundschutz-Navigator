import 'fake-indexeddb/auto';
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import { buildScopeBoundary, scopeBoundaryInput } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { main } from '@/test/evidencePickFixture';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

afterEach(async () => { await resetWorkspace(); });

function compliance(content: string, ...conflictsWith: string[]): ScopeContextItem {
  return { category: 'compliance', itemId: crypto.randomUUID(), content, details: {}, evidenceIds: [], supersedes: [], conflictsWith };
}

const boundary = buildScopeBoundary(crypto.randomUUID(), { ...scopeBoundaryInput(undefined), content: 'Ohne Messstellenbetrieb' })!;
const first = compliance('Zwölf Monate', boundary.itemId);
const second = compliance('Sechs Monate', first.itemId, boundary.itemId);
const scope = { ...SCOPE, items: [first, second, boundary] };

it('zählt drei Paare auf beiden Seiten und fokussiert die verlinkten Bearbeitungsaktionen', async () => {
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]) }), buildScopeUrl(scope.scopeId));
  expect(await main().findByText('0 von 8 erfasst · 3 Widersprüche')).toBeVisible();
  const card = within(main().getByRole('region', { name: 'Abgrenzung' }));
  expect(card.getByText('Widerspruch')).toBeVisible();
  fireEvent.click(card.getByRole('link', { name: /Zwölf Monate/ }));
  expect(await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' })).toHaveFocus();
  expect(main().getByText('0 von 8 erfasst · 3 Widersprüche')).toBeVisible();
  fireEvent.click(main().getByRole('link', { name: /Widerspruch mit Compliance · Sechs Monate/ }));
  expect(main().getByRole('button', { name: 'Compliance: Eintrag 2 bearbeiten' })).toHaveFocus();
  fireEvent.click(main().getAllByRole('link', { name: /Widerspruch mit Abgrenzung/ })[0]);
  expect(await main().findByRole('button', { name: /Abgrenzung bearbeiten/ })).toHaveFocus();
});

it('zeigt bei Schreibsperre alle Ursachen ohne ändernde Aktionen', async () => {
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), schemaStatus: () => ok('newer') }), buildScopeFoundationsUrl(scope.scopeId));
  const entry = within((await main().findByText('Zwölf Monate')).closest('li')!);
  expect(entry.getByText('Widerspruch')).toBeVisible();
  expect(entry.getByText(/Offene Angaben:/)).toBeVisible();
  expect(entry.queryByRole('button')).toBeNull();
});

it.each(['WORKSPACE_SAVE_CONFLICT', 'WORKSPACE_SCOPE_INVALID'] as const)('zeigt %s ohne Eintragsinhalte', async code => {
  const saveScopeItem = vi.fn(() => fail(code));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), saveScopeItem }), buildScopeFoundationsUrl(scope.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' }));
  fireEvent.click(main().getByRole('button', { name: 'Widerspruch kennzeichnen…' }));
  expect(main().getAllByRole('radio')).toHaveLength(2);
  for (const radio of main().getAllByRole('radio')) expect(radio).toBeDisabled();
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  fireEvent.click(main().getByRole('button', { name: /Sechs Monate: Kennzeichnung aufheben/ }));
  const message = await main().findByText(code === 'WORKSPACE_SAVE_CONFLICT' ? /Anwendungsbereich inzwischen geändert/ : /Kennzeichnung nicht gespeichert/);
  expect(message).not.toHaveTextContent('Monate');
  expect(saveScopeItem).toHaveBeenCalledExactlyOnceWith(scope.scopeId, scope.savedAt, { ...second, conflictsWith: [boundary.itemId] });
});

it('hebt eine eingehende Kennzeichnung auf und bewahrt die noch nicht gespeicherte Eingabe', async () => {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const a = compliance('Zwölf Monate');
  const b = compliance('Sechs Monate', a.itemId);
  const saved = await readStore(store => store.saveScopeItem(created.scopeId, created.savedAt, a));
  await readStore(store => store.saveScopeItem(created.scopeId, saved.savedAt, b));
  renderWorkspaceArea(buildScopeFoundationsUrl(created.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' }));
  fireEvent.change(main().getByLabelText('Quelle'), { target: { value: 'Richtlinie' } });
  fireEvent.click(main().getByRole('button', { name: /Sechs Monate: Kennzeichnung aufheben/ }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Widerspruch kennzeichnen…' })).toHaveFocus());
  expect(main().getByRole('button', { name: 'Neue Version anlegen…' })).toBeDisabled();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Compliance: Eintrag 1 bearbeiten' });
  expect((await readStore(store => store.listScopes()))[0].items).toEqual([{ ...a, source: { label: 'Richtlinie' } }, { ...b, conflictsWith: [] }]);
});

it('entfernt doppelt gespeicherte Kanten atomar und lehnt einen veralteten Stand ab', async () => {
  const created = await readStore(store => store.createScope('Leitstelle'));
  const a = compliance('Eintrag A');
  const b = compliance('Eintrag B', a.itemId);
  const one = await readStore(store => store.saveScopeItem(created.scopeId, created.savedAt, a));
  const two = await readStore(store => store.saveScopeItem(created.scopeId, one.savedAt, b));
  const both = await readStore(store => store.saveScopeItem(created.scopeId, two.savedAt, { ...a, conflictsWith: [b.itemId] }));
  await readStore(async store => {
    const stale = await store.saveScopeItem(created.scopeId, two.savedAt, a);
    expect(stale).toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } });
    expect(await store.listScopes()).toMatchObject({ ok: true, value: [both] });
    return store.saveScopeItem(created.scopeId, both.savedAt, a);
  });
  expect((await readStore(store => store.listScopes()))[0].items).toEqual([a, { ...b, conflictsWith: [] }]);
});
