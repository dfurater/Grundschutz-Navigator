import { fireEvent, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';
import { mainLandmark } from '@/test/renderWorkspaceArea';

export const main = () => within(mainLandmark());

export const BOUNDARY = {
  organization: 'Verwaltung', processCoverage: 'Netzbetrieb', infrastructure: 'Standort Nord', externalParties: 'keine',
  interfaces: 'Portal', exclusions: 'keine', content: '', sourceLabel: 'Abgrenzung', sourceVersion: 'v1', sourceIssuedAt: '',
  role: 'ISB', party: 'Sicherheitsorganisation',
};

/** Ansicht „Beleg zuordnen“ ohne die verborgene Editoransicht. */
export async function openPick(trigger: string, title = 'Beleg zuordnen') {
  fireEvent.click(main().getByRole('button', { name: trigger }));
  const heading = await main().findByRole('heading', { level: 1, name: title });
  await waitFor(() => expect(heading).toHaveFocus());
  return within(heading.parentElement!);
}

/** Öffnet den Editor der Abgrenzung und darin „Beleg zuordnen“. */
export async function openBoundaryPick() {
  const edit = await main().findByRole('button', { name: /Abgrenzung bearbeiten/ });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  return openPick('Abgrenzung: Beleg zuordnen…');
}
