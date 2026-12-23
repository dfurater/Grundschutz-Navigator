import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildStationUrl } from '@/app/routes';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { resetWorkspace, seedWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

/*
 * GSPP-778 F1: Der Importbutton wird während der Dateiprüfung disabled und
 * verliert dabei nativ den Fokus. Nach einer Ablehnung muss er ihn zurück
 * bekommen (erneute Auswahl ohne Fokusverlust), aber nie von einem bewusst
 * gewählten anderen Element oder nach Unmount zurückspringen.
 */

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;

function unmount() {
  root?.unmount();
  router?.dispose();
  host?.remove();
  root = undefined;
  router = undefined;
  host = undefined;
}

afterEach(async () => {
  unmount();
  vi.restoreAllMocks();
  await resetWorkspace();
});

async function renderProfileStation() {
  const seeded = await seedWorkspace();
  await page.viewport(390, 844);
  const current = createMemoryRouter(createAppRoutes(createElement(AppShell)), {
    initialEntries: [buildStationUrl(seeded.verbundId, 'profile')],
  });
  router = current;
  host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => {
    root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
      createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: current }))));
  });
  await expect.poll(() => current.state.initialized).toBe(true);
  await expect.poll(() => importButton()).toBeTruthy();
  return host;
}

function importButton() {
  return [...document.querySelectorAll<HTMLButtonElement>('main button')]
    .find((button) => button.textContent === 'Profil-Datei einlesen');
}

function invalidProfileFile() {
  const document_ = makeSchemaValidOscalDocument('profile', '1.2.2');
  const profile = document_.profile as Record<string, unknown>;
  const metadata = { ...(profile.metadata as Record<string, unknown>) };
  delete metadata.title;
  return new File([JSON.stringify({ profile: { ...profile, metadata } })], 'profil.json');
}

/** Button fokussieren und klicken (Dateidialog unterdrückt), dann Datei liefern. */
function startImport(file: File) {
  const button = importButton()!;
  const input = document.querySelector<HTMLInputElement>('main input[type="file"]')!;
  vi.spyOn(input, 'click').mockImplementation(() => undefined);
  button.focus();
  expect(document.activeElement).toBe(button);
  button.click();
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { button, input };
}

async function alertShown() {
  await expect.poll(() => document.querySelector('main [role="alert"]')?.textContent, { timeout: 15_000 })
    .toContain('Titel fehlt.');
}

test('Fokus kehrt nach Ablehnung zum Importbutton zurück', async () => {
  await renderProfileStation();
  const { button } = startImport(invalidProfileFile());
  await alertShown();
  await expect.poll(() => button.disabled).toBe(false);
  await expect.poll(() => document.activeElement).toBe(button);
});

test('kein Fokus-Stehlen bei bewusstem Wechsel während der Prüfung', async () => {
  await renderProfileStation();
  const file = invalidProfileFile();
  let finish!: (value: ArrayBuffer) => void;
  vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { button } = startImport(file);
  const other = [...document.querySelectorAll<HTMLButtonElement>('main button')]
    .find((candidate) => candidate !== button && !candidate.disabled)!;
  other.focus();
  expect(document.activeElement).toBe(other);
  finish(await invalidProfileFile().arrayBuffer());
  await alertShown();
  await expect.poll(() => button.disabled).toBe(false);
  expect(document.activeElement).toBe(other);
});

test('kein Zurückspringen nach Unmount während der Prüfung', async () => {
  await renderProfileStation();
  const file = invalidProfileFile();
  let finish!: (value: ArrayBuffer) => void;
  vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { button } = startImport(file);
  unmount();
  finish(await invalidProfileFile().arrayBuffer());
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).not.toBe(button);
});
