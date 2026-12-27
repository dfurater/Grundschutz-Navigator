import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildScopeUrl, buildStationUrl, buildVerbundUrl } from '@/app/routes';
import { scopeBoundaryInput } from '@/domain/scopeBoundary';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { assertNoAxeViolations } from '@/test/browser/axeAssertions';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { readStore, resetWorkspace, value } from '@/test/workspaceAreaFixture';
import '@/index.css';

/*
 * Synthetischer Ablauf des Abschnitts „Aufgaben“ (GSPP-673): ein Anwendungsbereich mit zwei Verbünden,
 * externe Leitlinie, fehlende Kontextdaten und ein geänderter Beleg. `vitest.browser.config.ts` bricht jeden
 * fremden Netzabruf ab und lässt den Test dann scheitern.
 */
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;
afterEach(async () => { root?.unmount(); router?.dispose(); host?.remove(); await commands.setBrowserCoarsePointer(false); await resetWorkspace(); });

const LONG = `Netzleitstelle ${'Fernwärmeversorgung'.repeat(8)}`.slice(0, 160);
const SECRET = 'SENTINEL_FUNDORT';

function plan(title: string) {
  const source = makeSchemaValidOscalDocument('assessment-plan', '1.2.2') as { 'assessment-plan': { metadata: { title: string } } };
  source['assessment-plan'].metadata.title = title;
  return { source, rootType: 'assessment-plan', oscalVersion: '1.2.2', context: { trustClass: 'class-2-local-user' } } as const;
}

async function seed() {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const first = await readStore(store => store.createVerbund(LONG, created));
  const second = await readStore(async store => store.createVerbund('Kundenportal', value(await store.listScopes())[0]));
  const document = await readStore(store => store.addDocument(first.verbundId, plan('Prüfplan 2026')));
  let scope = await readStore(async store => store.saveScopeBoundary(created.scopeId, value(await store.listScopes())[0].savedAt, { ...scopeBoundaryInput(undefined), organization: 'Betrieb', role: 'ISB', party: 'Stabsstelle' }));
  const boundary = scope.items[0].itemId;
  const policy: ScopeContextItem = { itemId: crypto.randomUUID(), category: 'policy', details: {}, evidenceIds: [], conflictsWith: [], supersedes: [] };
  scope = await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, policy));
  scope = await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, policy.itemId, { title: 'Leitlinie', sourceVersion: 'v3', issuedAt: '2026-10-22', target: { kind: 'external', locator: SECRET } }));
  const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === first.verbundId)!;
  await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt, target: { savedAt: document.savedAt, verbundSavedAt: verbund.savedAt } }, boundary, { title: 'Prüfplan', sourceVersion: '1.0', issuedAt: '2026-10-22', target: { kind: 'local-document', localId: document.localId } }));
  await readStore(store => store.replaceDocument(document.localId, document.savedAt, null, plan('Prüfplan 2027')));
  return { scope, first, second };
}

async function render(path: string, width: number, height: number, touch: boolean) {
  await commands.setBrowserCoarsePointer(touch);
  await page.viewport(width, height);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [path] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  await tasksReady();
  await document.fonts.ready;
}
const section = () => host!.querySelector<HTMLElement>('section[aria-labelledby="verbund-aufgaben"]')!;
const tasksReady = () => expect.poll(() => host!.querySelectorAll('section[aria-labelledby="verbund-aufgaben"] details').length, { timeout: 15_000 }).toBe(5);
const row = (title: string) => [...section().querySelectorAll('li li')].find(node => node.querySelector('p')?.textContent === title)?.textContent;

test.each([
  ['desktop', 1440, 900, false], ['tablet', 800, 1100, true], ['mobil', 390, 844, true],
] as const)('zeigt den Ablauf %s ohne Überlauf, mit Touchzielen und ohne Axe-Befund', async (name, width, height, touch) => {
  const { first, second } = await seed();
  await render(buildVerbundUrl(first.verbundId), width, height, touch);
  await page.screenshot({ path: `../../../.vitest/attachments/gspp-673-start-${name}.png`, fullPage: true });
  for (const details of [...section().querySelectorAll('details')].slice(1)) details.querySelector('summary')!.click();
  await expect.poll(() => section().querySelectorAll('details[open]').length).toBe(5);

  expect(row('Leitungsfreigabe der Leitlinie')).toContain('Fehlt: Leitungsentscheidung');
  expect(row('Leitungsfreigabe der Leitlinie')).toContain('Beleg „Leitlinie“ · v3 · 22.10.2026 · extern referenziert');
  expect(row('Abgrenzung: Beleg oder Stand überholt')).toContain('Beleg „Prüfplan“');
  expect(row('Abgrenzung: Beleg oder Stand überholt')).toContain('Zuständig: ISB · Stabsstelle');
  expect(section().textContent).toContain('Alle 8 offenen Grundlagen anzeigen');
  expect(row('Leitungsentscheidung zu Ressourcen')).toContain('Zuständig: nicht erfasst');
  expect(row('Internes Audit durchführen und bewerten')).toContain('In der App nicht verfügbar');
  expect(section().textContent).not.toContain(SECRET);

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  const right = section().getBoundingClientRect().right;
  const controls = [...section().querySelectorAll<HTMLElement>('a, button, summary')];
  for (const control of controls) {
    const box = control.getBoundingClientRect();
    expect(box.right, control.textContent!).toBeLessThanOrEqual(right);
    if (touch) expect(Math.min(box.height, box.width), control.textContent!).toBeGreaterThanOrEqual(44);
  }
  await assertNoAxeViolations(host!, `Aufgaben ${name}`, 'all');
  await page.viewport(width, Math.max(height, document.documentElement.scrollHeight));
  await page.screenshot({ path: `../../../.vitest/attachments/gspp-673-offen-${name}.png`, fullPage: true });

  // Der zweite Verbund desselben Bereichs trägt dieselben Grundlagen und eigene Dokumentlücken.
  await router!.navigate(buildVerbundUrl(second.verbundId));
  await expect.poll(() => host!.querySelector('main h1')?.textContent).toBe('Kundenportal');
  await tasksReady();
  expect(row('Leitungsfreigabe der Leitlinie')).toContain('Netzbetrieb');
  expect(section().querySelectorAll('summary')[3].textContent).toContain('Keine Daten');
});

test('führt per Tastatur von der Aufgabe zum Arbeitsziel und zurück, ohne Inhalte in Adresse oder Titel', async () => {
  const { scope, first } = await seed();
  await render(buildVerbundUrl(first.verbundId), 1440, 900, false);
  const summaries = section().querySelectorAll('summary');
  summaries[3].focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => section().querySelectorAll('details')[3].open).toBe(true);
  await userEvent.tab();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Prüfung öffnen, Prüfergebnisse zum Prüfplan aufnehmen');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => router!.state.location.pathname).toBe(buildStationUrl(first.verbundId, 'assessment'));
  await expect.poll(() => document.activeElement?.textContent).toBe('Station Assessment');
  await router!.navigate(-1);
  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Prüfung öffnen, Prüfergebnisse zum Prüfplan aufnehmen');

  await page.getByRole('link', { name: 'Abgrenzung öffnen, Leitungsentscheidung zur Abgrenzung' }).click();
  await expect.poll(() => router!.state.location.pathname).toBe(buildScopeUrl(scope.scopeId));
  await expect.poll(() => document.activeElement?.textContent).toBe('Netzbetrieb');
  const exposed = `${JSON.stringify(router!.state.location)} ${document.title}`;
  for (const secret of [SECRET, LONG, 'Netzbetrieb', 'Prüfplan']) expect(exposed).not.toContain(secret);
});
