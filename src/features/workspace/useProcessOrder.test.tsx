import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { useProcessOrder } from '@/features/workspace/useProcessOrder';

const workspace = vi.hoisted(() => ({ analysisRevision: 0, verbuende: [], readProcessOrder: vi.fn() }));
vi.mock('@/hooks/useWorkspace', () => ({ useWorkspace: () => workspace }));

it('verwirft den gelesenen Stand sofort nach einem Schreiben im selben Tab', async () => {
  const scope = { scopeId: '50000000-0000-4000-8000-000000000001', items: [] } as unknown as WorkspaceScope;
  workspace.readProcessOrder.mockResolvedValue({ ok: true, value: { scope, ssps: [], decisions: [] } });
  const { result, rerender } = renderHook(() => useProcessOrder(scope));
  await waitFor(() => expect(result.current.order).toMatchObject({ state: 'open' }));
  workspace.analysisRevision += 1;
  rerender();
  expect(result.current.order).toBe('loading');
  await waitFor(() => expect(result.current.order).toMatchObject({ state: 'open' }));
  expect(workspace.readProcessOrder).toHaveBeenCalledTimes(2);
});
