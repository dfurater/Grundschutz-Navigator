import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspacePort } from '@/state/workspaceVerbundView';
import { SCOPE, fakePort, ok } from '@/test/fakeWorkspacePort';
import { main, openPick } from '@/test/evidencePickFixture';
import { renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/reviewTrailFixtures')).importGateMock());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/reviewTrailFixtures')).reviewTrailWorkMock());
vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

afterEach(async () => { await resetWorkspace(); });

const ids = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const DOCUMENT_CONTROL = {
  itemId: ids(4), category: 'document-control',
  source: { label: 'Lenkungsverfahren', version: 'v1', issuedAt: '2026-09-15' },
  responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  conflictsWith: [], supersedes: [], evidenceIds: [],
  details: { ownership: 'ISB', classification: 'intern', versioning: 'SemVer', publication: 'Intranet', storage: 'DMS', retentionAndDisposal: '10 Jahre' },
} satisfies ScopeContextItem;

describe('trennt Hinzufügen und Ersetzen bei mehreren Belegen', () => {
  const external = (n: number, title: string) => ({ evidenceId: ids(n), title, sourceVersion: 'v1', recordedAt: '2026-11-14T00:00:00.000Z', target: { kind: 'external', locator: `DMS / ${title}` } }) as const;
  const A = external(21, 'Alt A');
  const B = external(22, 'Alt B');
  const setup = () => {
    const scope = { ...SCOPE, evidence: [A, B], items: [{ ...DOCUMENT_CONTROL, evidenceIds: [A.evidenceId, B.evidenceId] }] };
    const addScopeEvidence = vi.fn<WorkspacePort['addScopeEvidence']>(() => ok(scope));
    const view = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), listEvidenceCandidates: () => ok([]), addScopeEvidence }), buildScopeFoundationsUrl(SCOPE.scopeId));
    const away = async () => {
      await act(() => view.router.navigate('/'));
      await act(() => view.router.navigate(buildScopeFoundationsUrl(SCOPE.scopeId)));
    };
    return { addScopeEvidence, away };
  };
  const openAdd = async () => {
    const edit = await main().findByRole('button', { name: 'Dokumentenlenkung bearbeiten' });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    return openPick('Dokumentenlenkung: Beleg zuordnen…');
  };
  const openReplace = async () => {
    const trigger = await main().findByRole('button', { name: 'Beleg neu zuordnen…' });
    await waitFor(() => expect(trigger).toBeEnabled());
    return openPick('Beleg neu zuordnen…', 'Beleg neu zuordnen');
  };
  const fill = (pick: ReturnType<typeof within>, title: string) => {
    fireEvent.click(pick.getByRole('radio', { name: 'Fundort als Text erfassen' }));
    fireEvent.change(pick.getByLabelText('Titel'), { target: { value: title } });
    fireEvent.change(pick.getByLabelText('Fundort'), { target: { value: `DMS / ${title}` } });
    fireEvent.change(pick.getByLabelText('Version'), { target: { value: 'v2' } });
  };
  it.each([true, false])('beendet die Belegauswahl nach Ersetzung in einem anderen Tab (Neuzuordnung %s)', async replacing => {
    const original: ScopeContextItem = { ...DOCUMENT_CONTROL, evidenceIds: [A.evidenceId] };
    const scope = { ...SCOPE, evidence: [A], items: [original] };
    renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...scope, items: [...scope.items] }]), listEvidenceCandidates: () => ok([]) }),
      buildScopeFoundationsUrl(scope.scopeId));
    if (replacing) await openReplace();
    else await openAdd();
    scope.items.push({ ...original, itemId: ids(5), supersedes: [original.itemId], evidenceIds: [] });
    const channel = new BroadcastChannel('gspp-workspace-change');
    channel.postMessage('anderer-tab');
    channel.close();
    if (replacing) expect(await main().findByRole('heading', { name: 'Gemeinsame Grundlagen' })).toHaveFocus();
    else {
      expect(await main().findByText(/Die Belegauswahl wurde beendet/)).toHaveFocus();
      expect(main().getByRole('button', { name: 'Abbrechen' })).toBeVisible();
    }
  });

  const lastReplaces = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)!.at(-1);

  it('übernimmt einen Entwurf zum Hinzufügen nicht in die Neuzuordnung und ersetzt erst nach ausdrücklicher Wahl', async () => {
    const { addScopeEvidence, away } = setup();
    fill(await openAdd(), 'Neu C');
    await away();

    const replace = await openReplace();
    const impact = within(replace.getByRole('region', { name: 'Wird ersetzt' }));
    expect(impact.getByText('DMS / Alt A')).toBeVisible();
    expect(impact.getByText('DMS / Alt B')).toBeVisible();
    expect(replace.getByRole('radio', { name: 'Fundort als Text erfassen' })).not.toBeChecked();
    expect(replace.getByRole('button', { name: 'Beleg ersetzen' })).toBeDisabled();
    fill(replace, 'Neu D');
    fireEvent.click(replace.getByRole('button', { name: 'Beleg ersetzen' }));
    await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledTimes(1));
    expect(lastReplaces(addScopeEvidence)).toEqual([A.evidenceId, B.evidenceId]);

    // Der Entwurf zum Hinzufügen bleibt eigenständig erhalten und ersetzt nichts.
    await away();
    const add = await openAdd();
    expect(add.queryByRole('region', { name: 'Wird ersetzt' })).toBeNull();
    expect(add.getByLabelText('Titel')).toHaveValue('Neu C');
    fireEvent.click(add.getByRole('button', { name: 'Beleg zuordnen' }));
    await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledTimes(2));
    expect(lastReplaces(addScopeEvidence)).toEqual([]);
  });

  it('übernimmt einen Entwurf der Neuzuordnung nicht ins Hinzufügen', async () => {
    const { addScopeEvidence, away } = setup();
    fill(await openReplace(), 'Neu D');
    await away();

    const add = await openAdd();
    expect(add.getByRole('radio', { name: 'Fundort als Text erfassen' })).not.toBeChecked();
    fill(add, 'Neu C');
    fireEvent.click(add.getByRole('button', { name: 'Beleg zuordnen' }));
    await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledTimes(1));
    expect(lastReplaces(addScopeEvidence)).toEqual([]);

    await away();
    const replace = await openReplace();
    expect(replace.getByLabelText('Titel')).toHaveValue('Neu D');
    fireEvent.click(replace.getByRole('button', { name: 'Beleg ersetzen' }));
    await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledTimes(2));
    expect(lastReplaces(addScopeEvidence)).toEqual([A.evidenceId, B.evidenceId]);
  });
});
