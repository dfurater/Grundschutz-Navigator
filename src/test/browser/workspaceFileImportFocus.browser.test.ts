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
  await expect.poll(() => current.state.initialized, { timeout: 15_000 }).toBe(true);
  await expect.poll(() => importButton(), { timeout: 15_000 }).toBeTruthy();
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

function deliverFile(input: HTMLInputElement, file: File) {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Button fokussieren und klicken (Dateidialog unterdrückt), dann Datei liefern. */
function startImport(file: File) {
  const button = importButton()!;
  const input = document.querySelector<HTMLInputElement>('main input[type="file"]')!;
  vi.spyOn(input, 'click').mockImplementation(() => undefined);
  button.focus();
  expect(document.activeElement).toBe(button);
  button.click();
  deliverFile(input, file);
  return { button, input };
}

/** Zwei rAF-Ticks: der produktive Restore-Callback ist dann sicher gelaufen. */
function twoFrames() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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
  const focusSpy = vi.spyOn(button, 'focus');
  const other = [...document.querySelectorAll<HTMLButtonElement>('main button')]
    .find((candidate) => candidate !== button && !candidate.disabled)!;
  other.focus();
  expect(document.activeElement).toBe(other);
  // Bewusster Wechsel bleibt gemerkt, auch wenn der Fokus danach an <body> fällt.
  other.blur();
  expect(document.activeElement).toBe(document.body);
  finish(await invalidProfileFile().arrayBuffer());
  await alertShown();
  await expect.poll(() => button.disabled).toBe(false);
  await twoFrames();
  expect(focusSpy).not.toHaveBeenCalled();
  expect(document.activeElement).not.toBe(button);
});

test('kein Fokus-Stehlen bei Wechsel zwischen Commit und Restore', async () => {
  await renderProfileStation();
  const button = importButton()!;
  const other = [...document.querySelectorAll<HTMLButtonElement>('main button')]
    .find((candidate) => candidate !== button && !candidate.disabled)!;
  // Bewusster Wechsel genau in der Pending-Phase: Button ist per Commit
  // wieder enabled, der Restore-Effekt aber noch nicht gelaufen.
  let moved = false;
  const observer = new MutationObserver(() => {
    if (!button.disabled) {
      observer.disconnect();
      other.focus();
      other.blur();
      moved = true;
    }
  });
  observer.observe(button, { attributes: true, attributeFilter: ['disabled'] });
  startImport(invalidProfileFile());
  // Spy erst nach dem Start-Fokus: Ein Restore-Aufruf danach ist unabhängig
  // von der Observer-/Effekt-Reihenfolge sichtbar, auch wenn der Observer
  // das Endergebnis sonst wieder auf <body> zurücksetzen würde.
  const focusSpy = vi.spyOn(button, 'focus');
  await alertShown();
  await expect.poll(() => button.disabled).toBe(false);
  await twoFrames();
  observer.disconnect();
  expect(moved).toBe(true);
  expect(focusSpy).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.body);
});

test('kein Zurückspringen nach Unmount während der Prüfung', async () => {
  await renderProfileStation();
  const file = invalidProfileFile();
  let finish!: (value: ArrayBuffer) => void;
  vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { button } = startImport(file);
  const focusSpy = vi.spyOn(button, 'focus');
  unmount();
  finish(await invalidProfileFile().arrayBuffer());
  await new Promise((resolve) => setTimeout(resolve, 300));
  await twoFrames();
  expect(button.isConnected).toBe(false);
  expect(focusSpy).not.toHaveBeenCalled();
  expect(document.activeElement).not.toBe(button);
});

test('abgebrochener Dateidialog hinterlässt kein Restore-Flag', async () => {
  await renderProfileStation();
  const button = importButton()!;
  const input = document.querySelector<HTMLInputElement>('main input[type="file"]')!;
  vi.spyOn(input, 'click').mockImplementation(() => undefined);
  button.focus();
  button.click();
  input.dispatchEvent(new Event('cancel', { bubbles: true }));
  button.blur();
  expect(document.activeElement).toBe(document.body);
  const focusSpy = vi.spyOn(button, 'focus');
  // Spätere programmatische Auswahl ohne neuen Klick darf keinen Fokus holen.
  deliverFile(input, invalidProfileFile());
  await alertShown();
  await expect.poll(() => button.disabled).toBe(false);
  await twoFrames();
  expect(focusSpy).not.toHaveBeenCalled();
  expect(document.activeElement).not.toBe(button);
});
