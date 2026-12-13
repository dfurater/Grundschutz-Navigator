// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { addSspItem, setSspValue } from '@/domain/sspAuthoring';
import { SSP_IMPLEMENTED_REQUIREMENTS_PATH } from '@/domain/sspImplementedRequirements';
import type { LocalId, WorkspaceEnvelope } from '@/domain/workspaceModel';
import { DOCUMENT_AUTOSAVE_DELAY_MS } from '@/features/workspace/useDocumentEditor';
import { useSspEditor } from '@/features/workspace/ssp/useSspEditor';
import { makeFullSsp, SSP_FIXTURE_IDS as ids } from '@/test/fixtures/systemSecurityPlans';

const workspace = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/hooks/useWorkspace', () => ({ useWorkspace: () => workspace.current }));
vi.mock('@/hooks/useCatalog', () => ({ useCatalog: () => ({}) }));

function setup() {
  const localId = 'ssp' as LocalId;
  const source = makeFullSsp();
  const envelope = { localId, rootType: 'system-security-plan', oscalVersion: '1.2.2', documentState: 'export-ready', savedAt: '2026-12-13T09:00:00.000Z', source } as unknown as WorkspaceEnvelope;
  const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
  const autosaveDraft = vi.fn(() => ok({ savedAt: '2026-12-13T09:01:00.000Z' }));
  workspace.current = {
    documents: { getDocument: () => ok(envelope), getDraft: () => ok(undefined), listBindings: () => ok([]), importTargets: () => new Map(), autosaveDraft },
    registerAutosave: () => () => {},
  };
  return { localId, source, autosaveDraft };
}

it('schreibt eine gezielte Änderung an einer Umsetzungsaussage in den Arbeitsstand und hält sie per Autosave als Entwurf', async () => {
  const { localId, source, autosaveDraft } = setup();
  const { result } = renderHook(() => useSspEditor(localId));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let applied = false;
  act(() => { applied = result.current.applyRequirement(ids.requirementWithStatement, (current, path) => setSspValue(current, [...path, 'remarks'], 'Entwurf')); });
  expect(applied).toBe(true);
  expect(result.current.dirty).toBe(true);
  const expected = setSspValue(source, [...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1, 'remarks'], 'Entwurf');
  expect(result.current.working).toEqual(expected);
  await waitFor(() => expect(autosaveDraft).toHaveBeenCalled(), { timeout: DOCUMENT_AUTOSAVE_DELAY_MS + 1000 });
  expect(autosaveDraft.mock.calls.at(-1)).toContainEqual(expected);
});

it('weist eine Änderung außerhalb der Umsetzungsaussage ab und lässt den Arbeitsstand unverändert', async () => {
  const { localId, source } = setup();
  const { result } = renderHook(() => useSspEditor(localId));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let applied = true;
  act(() => { applied = result.current.applyRequirement(ids.requirementWithStatement, (current) => setSspValue(current, ['metadata', 'title'], 'Fremd')); });
  expect(applied).toBe(false);
  expect(result.current.message).toBe('patch-failed');
  expect(result.current.dirty).toBe(false);
  expect(result.current.working).toEqual(source);
});

it('übernimmt einen Wert ohne JSON-Darstellung im Datensatz nicht; ein folgender gültiger Patch wird gespeichert', async () => {
  const { localId, source, autosaveDraft } = setup();
  const { result } = renderHook(() => useSspEditor(localId));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let applied = true;
  act(() => { applied = result.current.applyRequirement(ids.requirementWithStatement, (current, path) => addSspItem(current, [...path, 'responsible-roles'], { 'role-id': 'owner', 'party-uuids': undefined })); });
  expect(applied).toBe(false);
  expect(result.current.message).toBe('patch-failed');
  expect(result.current.working).toEqual(source);
  expect(result.current.dirty).toBe(false);

  act(() => { applied = result.current.applyRequirement(ids.requirementWithStatement, (current, path) => setSspValue(current, [...path, 'remarks'], 'Korrigiert')); });
  expect(applied).toBe(true);
  const expected = setSspValue(source, [...SSP_IMPLEMENTED_REQUIREMENTS_PATH, 1, 'remarks'], 'Korrigiert');
  expect(result.current.working).toEqual(expected);
  await waitFor(() => expect(autosaveDraft).toHaveBeenCalled(), { timeout: DOCUMENT_AUTOSAVE_DELAY_MS + 1000 });
  expect(autosaveDraft.mock.calls.at(-1)).toContainEqual(expected);
});
