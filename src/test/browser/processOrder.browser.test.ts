import Dexie from 'dexie';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { importClass2OscalDocument } from '@/adapters/oscalImportGate';
import { WORKSPACE_DATABASE_NAME } from '@/adapters/workspaceStore';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildScopeOrderUrl, buildScopeUrl, buildWorkspaceDocumentUrl } from '@/app/routes';
import type { JsonObject } from '@/domain/jsonGuards';
import { methodikHash } from '@/domain/methodikDecision';
import { readSspValue } from '@/domain/sspAuthoring';
import { marked } from '@/test/browser/methodikDecisionFixtures';
import { deriveProcessOrder, readOrderSsp } from '@/domain/sspProcessOrder';
import type { ScopeId } from '@/domain/workspaceModel';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { assertNoAxeViolations } from '@/test/browser/axeAssertions';
import { orderSsp, type OrderProcess } from '@/test/fixtures/processOrder';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;
afterEach(async () => { root?.unmount(); router?.dispose(); host?.remove(); await resetWorkspace(); });

const P1 = { uuid: '10000000-0000-4000-8000-000000000001', id: 'P-01', title: `Antragsbearbeitung-${'Fachverfahren-'.repeat(6)}Nord` };
const P2 = { uuid: '10000000-0000-4000-8000-000000000002', id: 'P-02', title: 'Rechnungsstellung' };
const bytes = (source: unknown) => new TextEncoder().encode(JSON.stringify(source));

async function render(path: string, width: number) {
  await page.viewport(width, 900);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [path] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  await expect.poll(() => router!.state.initialized).toBe(true);
  await document.fonts.ready;
}

/** Erreicht ein Bedienelement nur über die Tab-Reihenfolge. */
async function tabTo(target: () => Element | null | undefined) {
  for (let step = 0; step < 150; step++) {
    if (target() && document.activeElement === target()) return;
    await userEvent.tab();
  }
  throw new Error('Bedienelement ist per Tab nicht erreichbar');
}

async function seed(processes: readonly OrderProcess[]) {
  const scope = await readStore(store => store.createScope('Landesamt Nord'));
  const verbund = await readStore(store => store.createVerbund('Rechenzentrum Nord', scope));
  const source = await orderSsp('20000000-0000-4000-8000-000000000001', processes);
  const { localId } = await readStore(store => store.addDocument(verbund.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  return { scopeId: scope.scopeId, verbundId: verbund.verbundId, localId };
}

/** Speichert eine gültige Freigabe über einen früheren Stand des SSP und ein inzwischen fehlendes SSP. */
async function approve(scopeId: ScopeId) {
  const scope = (await readStore(store => store.listScopes())).find(row => row.scopeId === scopeId)!;
  const { ssps } = await readStore(store => store.readProcessOrder(scopeId));
  const stand = async (localId: string, root: string) => readOrderSsp({ ...ssps[0], localId, source: await orderSsp(root, [{ ...P1, priority: 1 }]) });
  const before = [await stand(ssps[0].localId, '20000000-0000-4000-8000-000000000001'), await stand('gone', '20000000-0000-4000-8000-000000000009')];
  const { current } = await deriveProcessOrder(scope, before, [], '2026-12-01');
  const db = await new Dexie(WORKSPACE_DATABASE_NAME).open();
  try {
    await db.table('methodikDecisions').add({
      decisionId: crypto.randomUUID(), scopeId, sequence: 1, subject: { kind: 'process-order', scopeId }, decision: 'approved', boundHash: await methodikHash(current!.projection!), projection: current!.projection,
      role: { itemId: crypto.randomUUID(), title: 'Leitung' }, party: 'Leitung', reason: 'Begründete Wahl', decidedAt: '2026-01-02T00:00:00Z', recordedAt: '2026-01-02T00:00:00Z',
    });
  } finally { db.close(); }
}

test.each([320, 1440])('führt bei %i px per Tastatur zur Reihenfolge und zeigt alle Meldungen ohne Überlauf und axe-Befund', async (width) => {
  const { scopeId } = await seed([{ ...P1, priority: 1 }, { ...P2, approved: false }]);
  await approve(scopeId);
  await render(buildScopeUrl(scopeId), width);
  const link = page.getByRole('link', { name: 'Reihenfolge der Prozesse' });
  await expect.element(link).toBeVisible();
  // Die Seite setzt den Fokus nach dem Laden auf die Überschrift; vorher ginge der Tastendruck dorthin.
  await expect.poll(() => document.activeElement?.textContent).toBe('Landesamt Nord');
  await tabTo(() => link.element());
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => router!.state.location.pathname).toBe(buildScopeOrderUrl(scopeId));
  await expect.element(page.getByRole(width < 1024 ? 'list' : 'table', { name: 'Geschäftsprozesse nach Priorität' })).toBeVisible();
  expect(document.activeElement?.textContent).toBe('Reihenfolge der Prozesse');
  const main = host!.querySelector<HTMLElement>('main')!;
  for (const name of ['Leitungsfreigabe der Gesamtreihenfolge', 'Datei geändert', 'Dokument fehlt']) await expect.element(page.getByRole('region', { name })).toBeVisible();
  await expect.element(page.getByRole('button', { name: 'Erneut freigeben…' })).toBeDisabled();
  expect(main.querySelector('li .font-mono')?.textContent).toBe('20000000-0000-4000-8000-000000000009');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  if (width < 1024) {
    for (const target of main.querySelectorAll('a, button')) expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  await assertNoAxeViolations(main, `Reihenfolge bei ${width} px`);
});

test.each([320, 1440])('gibt die Gesamtreihenfolge bei %i px per Tastatur frei, ohne Überlauf und axe-Befund', async (width) => {
  const { scopeId } = await seed([{ ...P1, priority: 1, integrity: 'normal' }, { ...P2, priority: 2 }]);
  const [scope] = await readStore(store => store.listScopes());
  await readStore(store => store.saveScopeItem(scopeId, scope.savedAt, marked));
  await render(buildScopeOrderUrl(scopeId), width);
  const start = page.getByRole('button', { name: 'Freigabe dokumentieren…' });
  await expect.element(start).toBeEnabled();
  await tabTo(() => start.element());
  await userEvent.keyboard('{Enter}');
  const dialog = page.getByRole('alertdialog', { name: 'Freigabe dokumentieren · Reihenfolge der Prozesse' });
  await expect.element(dialog.getByRole(width < 1024 ? 'list' : 'table', { name: 'Vorgelegte Reihenfolge' })).toBeInTheDocument();
  await expect.element(dialog.getByText('Start weicht von der Empfehlung ab')).toBeInTheDocument();
  await expect.poll(() => document.activeElement?.getAttribute('name')).toBe('party');
  const frame = dialog.element();
  for (const element of [frame, ...frame.querySelectorAll('*')]) {
    if (!element.classList.contains('sr-only')) expect(element.scrollWidth, element.outerHTML.slice(0, 200)).toBeLessThanOrEqual(Math.max(element.clientWidth, element.getBoundingClientRect().width) + 1);
  }
  if (width < 1024) {
    for (const target of frame.querySelectorAll('button, input, select, textarea')) expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  await assertNoAxeViolations(frame, `Freigabedialog der Reihenfolge bei ${width} px`);
  await userEvent.keyboard('Behördenleitung');
  await tabTo(() => frame.querySelector('textarea'));
  await userEvent.keyboard('Fachbereich zuerst verfügbar');
  await tabTo(() => dialog.getByRole('button', { name: width < 1024 ? 'Freigeben' : 'Freigabe dokumentieren' }).element());
  await userEvent.keyboard('{Enter}');
  const panel = page.getByRole('region', { name: 'Leitungsfreigabe der Gesamtreihenfolge' });
  await expect.element(panel.getByText('Freigegeben', { exact: true })).toBeVisible();
  // Nach dem Speichern steht der Fokus auf der neuen Hauptaktion.
  await expect.poll(() => document.activeElement?.textContent).toBe('Freigabe zurücknehmen…');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await assertNoAxeViolations(host!.querySelector<HTMLElement>('main')!, `Freigegebene Reihenfolge bei ${width} px`);
});

/** Entscheidung über den gespeicherten Stand, ohne den Dialog. */
async function approveStored(scopeId: ScopeId) {
  const [scope] = await readStore(store => store.listScopes());
  await readStore(store => store.saveScopeItem(scopeId, scope.savedAt, marked));
  const subject = { kind: 'process-order', scopeId } as const;
  const stand = await readStore(store => store.readMethodikStand(subject, '2026-12-01'));
  const { hash } = stand.result.current!;
  await readStore(store => store.appendMethodikDecision({ subject, decision: 'approved', boundHash: hash, roleItemId: marked.itemId, party: 'Leitung', reason: 'Begründete Wahl', decidedAt: '2026-12-01T12:00:00Z' },
    { savedAt: stand.scope.savedAt, lastSequence: 0, hash, documents: stand.order!.documents }));
}

/** Rechter Rand des Texts; Überstehendes schneidet ein Rahmen ab oder liegt außerhalb der Karte, ohne die Seite zu verbreitern. */
function textRight(element: Element): number {
  const text = document.createRange();
  text.selectNodeContents(element);
  return text.getBoundingClientRect().right;
}

test('zeigt die geänderte Priorität bei 1024 px vollständig innerhalb der Tabelle', async () => {
  const { scopeId, localId } = await seed([{ ...P1, priority: 2000 }, { ...P2, priority: 1 }]);
  await approveStored(scopeId);
  const stored = (await readStore(store => store.getDocument(localId)))!;
  const source = await orderSsp('20000000-0000-4000-8000-000000000001', [{ ...P1, priority: 2001 }, { ...P2, priority: 1 }]);
  await readStore(store => store.saveDocument(localId, stored.savedAt, null, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  await render(buildScopeOrderUrl(scopeId), 1024);
  const table = page.getByRole('table', { name: 'Geschäftsprozesse nach Priorität' });
  const chip = table.getByText('Priorität 2000 → 2001');
  await expect.element(chip).toBeInTheDocument();
  // Der Rahmen schneidet Überstehendes ab; die Seitenbreite zeigt das nicht.
  const frame = table.element().parentElement!.getBoundingClientRect().right;
  for (const cell of table.element().querySelectorAll('td')) expect(textRight(cell), cell.textContent).toBeLessThanOrEqual(frame);
  expect(chip.element().getBoundingClientRect().right).toBeLessThanOrEqual(frame);
});

test.each([
  [320, [2000, 2001, 2002, 2003, 2004]], [390, [2000, 2001, 2002, 2003, 2004]], [1024, [2000, 2001, 2002, 2003, 2004]],
  [320, [9007199254740990, 9007199254740991]], [390, [9007199254740990, 9007199254740991]], [1024, [9007199254740990, 9007199254740991]],
])('zeigt bei %i px abweichende Prioritäten %j neben einem lesbaren Prozessnamen', async (width, priorities) => {
  const { scopeId, verbundId } = await seed([{ ...P2, priority: 1 }]);
  for (const [index, priority] of priorities.entries()) {
    const source = await orderSsp(`20000000-0000-4000-8000-00000000001${index}`, [{ ...P1, title: 'Archivierung', priority }]);
    await readStore(store => store.addDocument(verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  }
  await render(buildScopeOrderUrl(scopeId), width);
  const list = page.getByRole(width < 1024 ? 'list' : 'table', { name: 'Geschäftsprozesse nach Priorität' });
  const name = list.getByText('P-01 Archivierung');
  await expect.element(name).toBeVisible();
  // Ohne Platz steht der Name Buchstabe für Buchstabe untereinander.
  expect(name.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(80);
  const frame = (name.element().closest('li') ?? list.element().parentElement!).getBoundingClientRect().right;
  for (const element of list.element().querySelectorAll('span, p, td, th')) {
    if (!element.classList.contains('sr-only')) expect(textRight(element), element.textContent).toBeLessThanOrEqual(frame);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

test.each([320, 1440])('bestätigt bei %i px auch eine nachträglich erfasste, bereits abgelaufene Freigabe', async (width) => {
  const { scopeId } = await seed([{ ...P1, priority: 1 }]);
  const [scope] = await readStore(store => store.listScopes());
  await readStore(store => store.saveScopeItem(scopeId, scope.savedAt, marked));
  await render(buildScopeOrderUrl(scopeId), width);
  await page.getByRole('button', { name: 'Freigabe dokumentieren…' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabelText('Partei').fill('Behördenleitung');
  await dialog.getByLabelText('Freigegeben am').fill('2024-01-01');
  await dialog.getByLabelText(/^Gilt bis/).fill('2024-12-31');
  await dialog.getByLabelText('Begründung').fill('Nachträglich erfasst');
  await dialog.getByRole('button', { name: width < 1024 ? 'Freigeben' : 'Freigabe dokumentieren' }).click();
  const panel = page.getByRole('region', { name: 'Leitungsfreigabe der Gesamtreihenfolge' });
  await expect.element(panel.getByText('Überholt', { exact: true })).toBeVisible();
  await expect.element(panel.getByRole('status')).toHaveTextContent('Freigabe dokumentiert');
  await expect.poll(() => document.activeElement?.textContent).toBe('Erneut freigeben…');
});

test('erfasst die Priorität per Tastatur; der gespeicherte Stand besteht Schemaprüfung und erneuten Import', async () => {
  const { verbundId, localId } = await seed([P1]);
  await render(buildWorkspaceDocumentUrl(verbundId, localId), 390);
  await expect.poll(() => host!.querySelector('details[open], summary, [aria-expanded]')).not.toBeNull();
  const group = () => [...host!.querySelectorAll('fieldset')].find(row => row.querySelector('legend')?.textContent === 'Reihenfolge der Abarbeitung');
  await expect.poll(group).toBeDefined();
  const closed = () => {
    let outer: HTMLDetailsElement | undefined;
    for (let node: HTMLElement | null = group()!; node; node = node.parentElement) if (node instanceof HTMLDetailsElement && !node.open) outer = node;
    return outer;
  };
  while (closed()) {
    const details = closed()!;
    await tabTo(() => details.querySelector('summary'));
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => details.open).toBe(true);
  }
  const field = group()!.querySelector('input')!;
  expect(field.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await tabTo(() => group()!.querySelector('input'));
  await userEvent.keyboard('7');
  await assertNoAxeViolations(group()!, 'Prioritätsfeld bei 390 px');
  await tabTo(() => page.getByRole('button', { name: 'Prozess übernehmen' }).element());
  await userEvent.keyboard('{Enter}');
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  await expect.element(save).toBeEnabled();
  await tabTo(() => save.element());
  await userEvent.keyboard('{Enter}');
  const priority = (source: unknown) => ((readSspValue(source, ['system-implementation', 'components']) as JsonObject[])[0].props as JsonObject[]).find(prop => prop.name === 'process-priority')?.value;
  await expect.poll(async () => priority((await readStore(store => store.getDocument(localId)))?.source)).toBe('7');
  const stored = (await readStore(store => store.getDocument(localId)))!;
  expect(stored.documentState).toBe('export-ready');
  const again = await importClass2OscalDocument(bytes(stored.source), { trustClass: 'class-2-local-user' });
  expect(again.ok && priority(again.document.source)).toBe('7');
});
