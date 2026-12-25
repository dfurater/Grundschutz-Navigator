import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildScopeFoundationsUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { assertNoAxeViolations } from '@/test/browser/axeAssertions';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;
afterEach(async () => { root?.unmount(); router?.dispose(); host?.remove(); vi.restoreAllMocks(); await resetWorkspace(); });

const SECRET = 'APPROVAL_PRIVATE_SENTINEL';
const item = (category: string, details: object, content = '') => ({
  itemId: crypto.randomUUID(), category, details, ...(content && { content }), evidenceIds: [], conflictsWith: [], supersedes: [],
}) as unknown as ScopeContextItem;

const active = () => document.activeElement as HTMLElement;
/** Erreicht das Bedienelement ausschließlich über die Tab-Reihenfolge. */
async function tabTo(target: { element(): Element }) {
  for (let step = 0; step < 20 && active() !== target.element(); step++) await userEvent.keyboard('{Tab}');
  expect(active()).toBe(target.element());
  expect(active().matches(':focus-visible')).toBe(true);
}

test.each([390, 1440])('dokumentiert die Ressourcenfreigabe bei %i px per Tastatur, ohne Inhalte aus dem Browser zu senden', async width => {
  let scope = await readStore(store => store.createScope('Netzbetrieb'));
  for (const entry of [
    item('roles', { role: 'Leitung', designation: 'institution-management' }), item('policy', {}, 'Leitlinie'),
    item('leadership-input', { purpose: 'resources', request: SECRET }, 'Budget'), item('leadership-input', { purpose: 'other', request: 'Ohne Gegenstand' }),
  ]) scope = await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, entry));
  await page.viewport(width, 900);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [buildScopeFoundationsUrl(scope.scopeId)] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  const line = page.getByRole('region', { name: 'Leitungsfreigabe · Ressourcen' });
  const start = line.getByRole('button', { name: /^Freigabe dokumentieren/ });
  await expect.poll(() => start.query()?.hasAttribute('disabled')).toBe(false);
  const network = [vi.spyOn(globalThis, 'fetch'), vi.spyOn(XMLHttpRequest.prototype, 'send'), vi.spyOn(navigator, 'sendBeacon')];

  (start.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await assertNoAxeViolations(document.body, `Ressourcendialog ${width}`);
  await userEvent.keyboard(SECRET);
  await tabTo(page.getByLabelText('Begründung'));
  await userEvent.keyboard(SECRET);
  await tabTo(page.getByRole('alertdialog').getByRole('button', { name: /^Freig/ }));
  await userEvent.keyboard('{Enter}');
  const details = line.getByRole('button', { name: /^Details/ });
  await expect.poll(() => line.element().textContent).toContain('Freigegeben');
  await expect.poll(() => document.activeElement?.textContent).toBe('Zurücknehmen…');
  await tabTo(details);
  await userEvent.keyboard('{Enter}');
  await expect.element(line.getByRole('region', { name: 'Verlauf der Entscheidungen' })).toBeVisible();
  await assertNoAxeViolations(host, `Gemeinsame Grundlagen ${width}`);

  if (width < 1024) for (const target of host.querySelectorAll('section[aria-label^="Leitungsfreigabe"] button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  for (const spy of network) expect(spy).not.toHaveBeenCalled();
  expect(JSON.stringify(router.state.location) + document.title + document.URL).not.toContain(SECRET);
});
