import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { buildScopeUrl } from '@/app/routes';
import { buildScopeBoundary } from '@/domain/scopeBoundary';
import type { EvidenceCandidate } from '@/domain/scopeEvidence';
import type { LocalId, WorkspaceScope } from '@/domain/workspaceModel';
import { BOUNDARY, openBoundaryPick } from '@/test/evidencePickFixture';
import { SCOPE, VERBUND, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

// Ansicht „Beleg zuordnen“ (GSPP-734): gehaltene Vergleichswerte, Wiederverwendung lokaler Belege und Ressourcenauswahl.
const boundary = buildScopeBoundary('11111111-aaaa-4000-8000-0123456789ab', BOUNDARY)!;
const scope: WorkspaceScope = { ...SCOPE, items: [boundary] };
const verbund = { ...VERBUND, scopeId: scope.scopeId };
const LOCAL_ID = '00000001-0000-4000-8000-000000000000' as LocalId;
const candidate = (savedAt: string, version: string, resources: EvidenceCandidate['resources'] = []): EvidenceCandidate => ({
  localId: LOCAL_ID, verbundId: verbund.verbundId, savedAt, verbundSavedAt: 'v', rootType: 'profile', title: 'Profil', version, missingStand: [], resources,
});

it('hebt eine Auswahl auf, deren Dokument sich nach einem Routenwechsel geändert hat, und speichert erst nach erneuter Wahl', async () => {
  let current = candidate('s1', '1');
  const addScopeEvidence = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  const view = renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]), listVerbuende: () => ok([verbund]), listEvidenceCandidates: () => ok([current]), addScopeEvidence }), buildScopeUrl(scope.scopeId));
  const pick = await openBoundaryPick();
  fireEvent.click(await pick.findByRole('radio', { name: /Profil/ }));
  expect(pick.getByLabelText('Version')).toHaveValue('1');

  current = candidate('s2', '2');
  await act(() => view.router.navigate('/'));
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  const back = await openBoundaryPick();
  expect((await back.findByText('Seit der Auswahl geändert: Dokument. Auswahl erneut treffen.')).tagName).toBe('OUTPUT');
  expect(back.getByRole('radio', { name: /Version 2/ })).not.toBeChecked();
  expect(back.getByLabelText('Version')).toHaveValue('1');
  expect(back.getByRole('button', { name: 'Beleg zuordnen' })).toBeDisabled();

  fireEvent.click(back.getByRole('radio', { name: /Version 2/ }));
  expect(back.queryByText(/Seit der Auswahl geändert/)).toBeNull();
  expect(back.getByLabelText('Version')).toHaveValue('2');
  fireEvent.click(back.getByRole('button', { name: 'Beleg zuordnen' }));
  await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledExactlyOnceWith(scope.scopeId, { savedAt: scope.savedAt, target: { savedAt: 's2', verbundSavedAt: 'v' } }, boundary.itemId,
    { title: 'Profil', sourceVersion: '2', target: { kind: 'local-document', localId: LOCAL_ID } }, []));
});

it('ordnet einen vorhandenen lokalen Beleg mit den bei der Wahl gelesenen Stempeln seines Ziels zu', async () => {
  const evidence = {
    evidenceId: '00000002-0000-4000-8000-000000000000', title: 'Profil', sourceVersion: '1.0', recordedAt: '2026-11-01T08:00:00.000Z',
    target: { kind: 'local-document' as const, localId: LOCAL_ID, stand: {
      rootType: 'profile' as const, uuid: '00000008-0000-4000-8000-000000000000', lastModified: '2026-11-12T10:41:00Z', version: '1.0', oscalVersion: '1.1.3',
      contentHash: { version: 1 as const, algorithm: 'sha-256' as const, value: 'a'.repeat(64) },
    } },
  };
  const withEvidence = { ...scope, evidence: [evidence] };
  const expected = { savedAt: 'd1', verbundSavedAt: 'v1' };
  const assignScopeEvidence = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([withEvidence]), assignScopeEvidence,
    listScopeEvidence: () => ok([{ scopeId: scope.scopeId, evidenceId: evidence.evidenceId, target: evidence.target, resolution: { kind: 'stale' as const, title: 'Profil', expected } }]),
  }), buildScopeUrl(scope.scopeId));
  const pick = await openBoundaryPick();
  const radio = await pick.findByRole('radio', { name: /Überholt/ });
  await waitFor(() => expect(radio).toBeEnabled());
  fireEvent.click(radio);
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));
  await waitFor(() => expect(assignScopeEvidence).toHaveBeenCalledWith(scope.scopeId, scope.savedAt, boundary.itemId, evidence.evidenceId, true, expected, []));
});

it('bindet auf Wunsch eine einzelne Ressource des gewählten Dokuments', async () => {
  const annex = '00000009-0000-4000-8000-000000000000';
  const addScopeEvidence = vi.fn(() => fail('WORKSPACE_SAVE_CONFLICT'));
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([scope]), listVerbuende: () => ok([verbund]), listEvidenceCandidates: () => ok([candidate('s', '1', [{ uuid: annex, title: 'Anlage B' }])]), addScopeEvidence,
  }), buildScopeUrl(scope.scopeId));
  const pick = await openBoundaryPick();
  fireEvent.click(await pick.findByRole('radio', { name: /Profil/ }));
  expect(pick.getByLabelText('Ressource')).toHaveValue('');
  fireEvent.change(pick.getByLabelText('Ressource'), { target: { value: annex } });
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));
  await waitFor(() => expect(addScopeEvidence).toHaveBeenCalledWith(scope.scopeId, { savedAt: scope.savedAt, target: { savedAt: 's', verbundSavedAt: 'v' } }, boundary.itemId,
    { title: 'Profil', sourceVersion: '1', target: { kind: 'local-document', localId: LOCAL_ID, resourceUuid: annex } }, []));
});
