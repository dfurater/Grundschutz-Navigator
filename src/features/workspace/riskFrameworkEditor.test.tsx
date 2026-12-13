import 'fake-indexeddb/auto';
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { RISK_FRAMEWORK_SLOTS } from '@/domain/riskFramework';
import { hasRiskFramework } from '@/domain/scopeItems';
import { mainLandmark, renderWorkspaceArea } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const slotSection = (title: string) => main().getByRole('heading', { name: title, level: 2 }).closest('section') as HTMLElement;
const row = () => main().getByRole('heading', { name: 'Leitungsvorgaben', level: 3 }).parentElement as HTMLElement;

afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

async function openCreate() {
  const button = await main().findByRole('button', { name: 'Risikorahmen erfassen' }, WAIT);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(main().getByRole('heading', { name: 'Risikorahmen erfassen' })).toHaveFocus();
}

function fillSlot(title: string, extra: Record<string, string> = {}) {
  const section = within(slotSection(title));
  const set = (label: string, value: string) => fireEvent.change(section.getByLabelText(label), { target: { value } });
  set('Inhalt', `${title} ${SENTINEL}`);
  set('Quelle', 'Risikomanagement-Richtlinie v2');
  set('Datum', '2026-10-01');
  set('Rolle', 'ISB');
  set('Zuständige Stelle', 'Sicherheitsorganisation');
  for (const [label, value] of Object.entries(extra)) set(label, value);
}

it('legt den Rahmen an, nennt offene Slots mit Feld, lehnt einen gemischten Bezugszeitraum ab und speichert ohne Rahmentext in URL und Titel', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  expect(main().getByText('Rahmenautorisierung: nicht nachgewiesen')).toBeVisible();
  expect(main().getAllByText('Fehlt').filter(chip => chip.closest('[hidden]') === null)).toHaveLength(RISK_FRAMEWORK_SLOTS.length + 1);

  fillSlot('Risikokriterien', { 'Bezugszeitraum der Eintrittshäufigkeit': 'P1Y6M' });
  expect(within(slotSection('Risikokriterien')).getByText(/^Ungültig\./)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByRole('alert')).toHaveTextContent('Der Bezugszeitraum ist ungültig.');
  expect(main().getByRole('alert')).toHaveFocus();
  expect((await readStore(store => store.listScopes()))[0].items).toEqual([]);

  fireEvent.change(within(slotSection('Risikokriterien')).getByLabelText('Bezugszeitraum der Eintrittshäufigkeit'), { target: { value: 'P1Y' } });
  fillSlot('Verfahren zur Risikobehandlung');
  expect(within(slotSection('Verfahren zur Risikobehandlung')).getByText('Offene Angaben: Verankerung, Verfahrensbeleg')).toBeVisible();
  expect(main().getByText(/Offene Angaben: Verfahren zur Risikoidentifikation und -bewertung: nicht erfasst/)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  // Der Auslöser „Risikorahmen erfassen“ entfällt mit dem Speichern; der Fokus geht an die Seitenüberschrift.
  await waitFor(() => expect(main().getByRole('heading', { name: 'Gemeinsame Grundlagen', level: 1 })).toHaveFocus(), WAIT);
  const trigger = () => main().getByRole('button', { name: 'Risikorahmen bearbeiten' });
  expect(JSON.stringify(view.router.state.location) + document.title).not.toContain(SENTINEL);

  const [stored] = (await readStore(store => store.listScopes()))[0].items;
  expect(hasRiskFramework(stored) && stored.details.riskFramework.criteria?.referencePeriod).toBe('P1Y');
  expect(within(row()).getByText('Rahmenautorisierung: nicht nachgewiesen')).toBeVisible();
  expect(within(row()).getByText(/Verfahren zur Risikobehandlung: Verankerung/)).toBeVisible();
  expect(main().queryByRole('button', { name: 'Risikorahmen erfassen' })).toBeNull();

  fireEvent.click(trigger());
  expect(main().getByRole('heading', { name: 'Risikorahmen bearbeiten' })).toHaveFocus();
  expect(within(slotSection('Risikokriterien')).getByLabelText('Bezugszeitraum der Eintrittshäufigkeit')).toHaveValue('P1Y');
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(trigger()).toHaveFocus(), WAIT);
  view.unmount();
});

it('meldet eine konkurrierende Änderung als Konflikt und behält die Eingabe', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  fillSlot('Risikoappetit');
  const current = (await readStore(store => store.listScopes()))[0];
  await readStore(store => store.renameScope(current.scopeId, 'Netzbetrieb neu', current.savedAt));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/^Der Anwendungsbereich wurde zwischenzeitlich geändert\. Die Eingabe bleibt erhalten\./, {}, WAIT)).toHaveFocus();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Risikoappetit ${SENTINEL}`);
  expect(main().getByRole('button', { name: 'Speichern' })).toBeDisabled();
  const accept = main().getByRole('button', { name: 'Als Vergleichsstand übernehmen' });
  await waitFor(() => expect(accept).toBeEnabled(), WAIT);
  fireEvent.click(accept);
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const [stored] = (await readStore(store => store.listScopes()))[0].items;
  expect(hasRiskFramework(stored) && stored.details.riskFramework.appetite?.content).toBe(`Risikoappetit ${SENTINEL}`);
  view.unmount();
});
