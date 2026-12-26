import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceNotices } from '@/features/workspace/WorkspaceNotices';
import type { WorkspaceNoticeEntry } from '@/state/workspaceNotices';

const workspace = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/hooks/useWorkspace', () => ({ useWorkspace: () => workspace.current }));

function show(attempt: number) {
  workspace.current = {
    notices: [{ notice: 'quota-exceeded', attempt }] satisfies readonly WorkspaceNoticeEntry[],
    reload: () => undefined,
    status: 'ready',
    exportBackup: () => Promise.resolve({ ok: true as const, value: '{}' }),
    exportVerbundBackup: () => Promise.resolve({ ok: true as const, value: '{}' }),
  };
  return <WorkspaceNotices />;
}

describe('Erneute Ansage einer Speichermeldung', () => {
  it('ersetzt den Alert-Knoten auch bei gebündeltem Versuchssprung 1 auf 3, Button und Fokus bleiben stabil', () => {
    const { rerender } = render(show(1));
    const firstAlert = screen.getByText('Speicher voll').closest('[role="alert"]');
    const exportButton = within(screen.getByText('Speicher voll').closest('li')!).getByRole('button', { name: 'Sicherung exportieren' });
    exportButton.focus();

    rerender(show(3));

    expect(screen.getByText('Speicher voll').closest('[role="alert"]')).not.toBe(firstAlert);
    expect(screen.getAllByText('Speicher voll')).toHaveLength(1);
    expect(within(screen.getByText('Speicher voll').closest('li')!).getByRole('button', { name: 'Sicherung exportieren' })).toBe(exportButton);
    expect(document.activeElement).toBe(exportButton);
  });
});
