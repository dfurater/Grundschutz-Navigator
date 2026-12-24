import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { commands, page } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildStationUrl } from '@/app/routes';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { readStore, resetWorkspace, seedWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

/*
 * Sichtbare UI der Profil-Datei-Aufnahme (GSPP-778, Audit 41): Ein Profil
 * ohne `metadata.title` wird bei 320 px deutsch benannt, der sichtbare
 * Dateiauslöser ist mit der Meldung verknüpft, nichts läuft über, und die
 * korrigierte Datei lässt sich erneut auswählen. Der Worker-Pfad selbst ist
 * in `oscalImportGate.browser.test.ts` abgedeckt.
 */

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;

function unmount() {
  root?.unmount();
  router?.dispose();
  host?.remove();
}

afterEach(async () => {
  unmount();
  await commands.setBrowserCoarsePointer(false);
  await resetWorkspace();
});

async function renderProfileStation(verbundId: Parameters<typeof buildStationUrl>[0], width: number) {
  await commands.setBrowserCoarsePointer(true);
  await page.viewport(width, 844);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), {
    initialEntries: [buildStationUrl(verbundId, 'profile')],
  });
  host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => {
    root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
      createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! }))));
  });
  await expect.poll(() => router!.state.initialized, { timeout: 15_000 }).toBe(true);
  await document.fonts.ready;
  return host;
}

function upload(shell: HTMLElement, json: string) {
  const input = shell.querySelector<HTMLInputElement>('input[type="file"]')!;
  const files = new DataTransfer();
  files.items.add(new File([json], 'profil.json', { type: 'application/json' }));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

test('benennt bei 320 px den fehlenden Titel, läuft nicht über und nimmt die korrigierte Datei erneut an', async () => {
  const seeded = await seedWorkspace();
  const shell = await renderProfileStation(seeded.verbundId, 320);
  await expect.poll(() => shell.querySelector('input[type="file"]')).toBeTruthy();

  const document = makeSchemaValidOscalDocument('profile', '1.2.2');
  const profile = document.profile as Record<string, unknown>;
  const metadata = { ...(profile.metadata as Record<string, unknown>) };
  delete metadata.title;
  upload(shell, JSON.stringify({ profile: { ...profile, metadata } }));

  await expect.poll(() => shell.querySelector('[role="alert"]')?.textContent, { timeout: 15_000 })
    .toContain('Titel fehlt.');
  const alert = shell.querySelector<HTMLElement>('[role="alert"]')!;
  expect(alert.textContent).toContain('metadata.title');
  expect(alert.textContent).toContain('json-schema · OSCAL_SCHEMA_REQUIRED_PROPERTY_MISSING');

  const button = [...shell.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent === 'Profil-Datei einlesen')!;
  expect(button.getAttribute('aria-describedby')).toBe(alert.id);
  expect(button.disabled).toBe(false);

  // Betroffener Abschnitt einschließlich Fehlermeldung: kein Überlauf.
  const section = alert.parentElement!;
  expect(alert.scrollWidth).toBeLessThanOrEqual(alert.clientWidth);
  expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth);
  // TREX P2: Der lange Fehlercode darf die Sektion rechts nicht verlassen.
  const codeLine = alert.querySelector('span')!;
  expect(codeLine.scrollWidth).toBeLessThanOrEqual(codeLine.clientWidth);
  expect(codeLine.getBoundingClientRect().right).toBeLessThanOrEqual(section.getBoundingClientRect().right);
  expect(globalThis.document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  expect(await readStore((store) => store.listDocuments(seeded.verbundId))).toHaveLength(5);

  upload(shell, JSON.stringify(document));
  await expect.poll(() => router!.state.location.pathname, { timeout: 15_000 }).toContain('/dokument/');
  expect(await readStore((store) => store.listDocuments(seeded.verbundId))).toHaveLength(6);

  // Erneutes Mounten (kein Seiten-Reload): Das importierte Profil ist
  // weiterhin vorhanden und ohne Duplikat; die Dokumentzählung belegt die
  // Persistenz. Kein Alert, weil `rejected` bei jedem Mount leer startet.
  unmount();
  const remounted = await renderProfileStation(seeded.verbundId, 320);
  await expect.poll(() => remounted.querySelector('input[type="file"]'), { timeout: 15_000 }).toBeTruthy();
  expect(remounted.querySelector('[role="alert"]')).toBeNull();
  expect(await readStore((store) => store.listDocuments(seeded.verbundId))).toHaveLength(6);
});
