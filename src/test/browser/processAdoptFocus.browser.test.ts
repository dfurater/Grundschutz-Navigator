import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildWorkspaceDocumentUrl } from '@/app/routes';
import type { VerbundId } from '@/domain/workspaceModel';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace, seedWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

/**
 * Fokus beim Übernahmedialog der SSP-Station (GSPP-685) in Chromium: Das Öffnen liest die SSPs neu und sperrt dabei den
 * Auslöser; nach Escape steht der Fokus wieder auf „Prozess übernehmen…“.
 */

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;

afterEach(async () => {
  flushSync(() => root?.unmount());
  router?.dispose();
  host?.remove();
  await resetWorkspace();
});

async function add(verbundId: VerbundId, uuid?: string) {
  const source = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': { uuid: string } };
  if (uuid) source['system-security-plan'].uuid = uuid;
  return readStore(store => store.addDocument(verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
}

function button(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find(item => item.textContent === name);
}

test.each([1440, 375])('gibt den Fokus nach Escape bei %i px an den Auslöser zurück', async (width) => {
  const seeded = await seedWorkspace();
  const scope = await readStore(store => store.createScope('Landesamt Nord'));
  const verbuende = await readStore(store => store.listVerbuende());
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: verbuende.map(({ verbundId, savedAt }) => ({ verbundId, savedAt })) }));
  await add(seeded.otherVerbundId);
  const target = await add(seeded.verbundId, 'bbbbbbbb-0000-4000-8000-000000000001');
  await page.viewport(width, width < 768 ? 844 : 900);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [buildWorkspaceDocumentUrl(seeded.verbundId, target.localId)] });
  host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: withLoadedCatalog(true) },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  await expect.poll(() => button('Prozess übernehmen…')?.disabled, { timeout: 8000 }).toBe(false);
  const trigger = button('Prozess übernehmen…')!;
  trigger.focus();

  await userEvent.keyboard('{Enter}');
  await expect.poll(() => document.querySelector('dialog select'), { timeout: 8000 }).toBeTruthy();
  (document.querySelector('dialog select') as HTMLSelectElement).focus();
  await userEvent.keyboard('{Tab}');
  expect(document.querySelector('dialog')!.contains(document.activeElement)).toBe(true);
  await userEvent.keyboard('{Escape}');

  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  await expect.poll(() => document.activeElement).toBe(trigger);
});
