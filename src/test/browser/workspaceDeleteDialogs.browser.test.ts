import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildVerbundUrl, buildWorkspaceIndexUrl } from '@/app/routes';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createWorkspaceSession, WORKSPACE_SESSION_LOCK_PREFIX, WORKSPACE_GATE_LOCK, type WorkspaceSession } from '@/state/workspaceSession';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { readStore, resetWorkspace, seedWorkspace, SENTINEL_VERBUND } from '@/test/workspaceAreaFixture';
import '@/index.css';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;
let own: WorkspaceSession | undefined;
let other: WorkspaceSession | undefined;
let frame: HTMLIFrameElement | undefined;

const READY_TIMEOUT = 15_000;
const ENTRY = 'Alle lokalen Daten löschen…';
const CONFIRM = 'Alle lokalen Daten endgültig löschen';

afterEach(async () => {
  other?.leave(); frame?.remove(); other = undefined; frame = undefined;
  flushSync(() => root?.unmount()); own?.leave(); own = undefined; router?.dispose(); host?.remove(); root = undefined; router = undefined; host = undefined;
  await expect.poll(async () => (await navigator.locks.query()).held?.filter(lock => lock.name?.startsWith(WORKSPACE_SESSION_LOCK_PREFIX) || lock.name === WORKSPACE_GATE_LOCK).length ?? 0).toBe(0);
  await commands.setBrowserCoarsePointer(false);
  await resetWorkspace();
});

async function renderAt(width: number, path = buildWorkspaceIndexUrl()) {
  await commands.setBrowserCoarsePointer(true);
  await page.viewport(width, 844);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [path] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  own = createWorkspaceSession();
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, { session: own, children: createElement(RouterProvider, { router: router! }) }))));
  await expect.poll(() => router!.state.initialized, { timeout: READY_TIMEOUT }).toBe(true);
  // Die Shell meldet sich bereits, während Speicher und Inventar noch laden.
  // Erst ein bedienbarer, vollständig gerenderter Arbeitsbereich ist der Teststart.
  if (path === buildWorkspaceIndexUrl()) {
    await expect.element(page.getByRole('link', { name: 'Zweiter Verbund', exact: true }), { timeout: READY_TIMEOUT }).toBeVisible();
    await expect.element(page.getByRole('button', { name: ENTRY, exact: true }), { timeout: READY_TIMEOUT }).toBeEnabled();
  } else {
    await expect.element(page.getByRole('button', { name: 'Löschen…', exact: true }), { timeout: READY_TIMEOUT }).toBeEnabled();
  }
  await document.fonts.ready;
}

test.each([320, 390])('Gesamtlöschung bei %i px: Abbrechen zuerst sichtbar und fokussiert, Escape kehrt zurück', async width => {
  await seedWorkspace();
  await renderAt(width);
  const entry = page.getByRole('button', { name: ENTRY });
  (entry.element() as HTMLElement).focus();
  expect(document.activeElement).toBe(entry.element());
  await commands.pressBrowserKey(entry.selector, 'Enter');
  const dialog = page.getByRole('alertdialog');
  const cancel = dialog.getByRole('button', { name: 'Abbrechen' });
  const confirm = dialog.getByRole('button', { name: CONFIRM });
  await expect.element(confirm, { timeout: READY_TIMEOUT }).toBeEnabled();
  expect(document.activeElement).toBe(cancel.element());
  expect(cancel.element().matches(':focus-visible')).toBe(true);
  expect(getComputedStyle(cancel.element()).boxShadow).toContain('0px 0px 0px 3px');
  const a = cancel.element().getBoundingClientRect();
  const b = confirm.element().getBoundingClientRect();
  expect(a.bottom).toBeLessThanOrEqual(b.top);
  expect(a.height).toBeGreaterThanOrEqual(44);
  expect(b.height).toBeGreaterThanOrEqual(44);
  await userEvent.tab();
  expect(document.activeElement).toBe(confirm.element());
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(entry.element());
  expect(await readStore(store => store.listVerbuende())).toHaveLength(2);
});

test('Gesamtlöschung: zweiter echter Lock-Client erfordert ausdrücklich erneute Prüfung', async () => {
  await seedWorkspace();
  frame = document.createElement('iframe'); document.body.append(frame);
  other = createWorkspaceSession(frame.contentWindow!.navigator.locks);
  expect(await other.register()).toBe(true);
  await renderAt(390);
  await page.getByRole('button', { name: ENTRY }).click();
  const dialog = page.getByRole('alertdialog');
  const recheck = dialog.getByRole('button', { name: 'Erneut prüfen' });
  const confirm = dialog.getByRole('button', { name: CONFIRM });
  const backup = dialog.getByRole('button', { name: 'Vorher sichern' });
  await expect.element(recheck, { timeout: READY_TIMEOUT }).toBeVisible();
  expect((confirm.element() as HTMLButtonElement).disabled).toBe(true);
  expect((backup.element() as HTMLButtonElement).disabled).toBe(true);
  expect(dialog.element().textContent).toContain('Wählen Sie anschließend hier „Erneut prüfen“.');
  const snapshot = await readStore(store => store.exportBackup());
  const exclusiveGateHeld = async () => (await navigator.locks.query()).held?.some(lock => lock.name === WORKSPACE_GATE_LOCK && lock.mode === 'exclusive') ?? false;
  expect(await exclusiveGateHeld()).toBe(false);
  other.leave(); frame.remove();
  // Wait for the browser to actually release the second client's presence lock.
  await expect.poll(async () => (await navigator.locks.query()).held?.filter(lock => lock.name?.startsWith(WORKSPACE_SESSION_LOCK_PREFIX)).length).toBe(1);
  expect((confirm.element() as HTMLButtonElement).disabled).toBe(true);
  expect((backup.element() as HTMLButtonElement).disabled).toBe(true);
  expect(await exclusiveGateHeld()).toBe(false);
  await recheck.click();
  await expect.poll(exclusiveGateHeld).toBe(true);
  await expect.element(confirm, { timeout: READY_TIMEOUT }).toBeEnabled();
  expect((backup.element() as HTMLButtonElement).disabled).toBe(false);
  await userEvent.keyboard('{Escape}');
  await expect.poll(exclusiveGateHeld).toBe(false);
  expect(await readStore(store => store.exportBackup())).toBe(snapshot);
});

test.each([320, 390])('Einzelverbund bei %i px: Zielangabe, Startfokus, Escape und lange Namen', async width => {
  const seeded = await seedWorkspace();
  const longName = 'Verbund ' + 'LangerName'.repeat(10);
  await readStore(store => store.renameVerbund(seeded.verbundId, longName));
  const snapshot = await readStore(store => store.exportBackup());
  await renderAt(width);
  const link = page.getByRole('link', { name: longName });
  // Die Route erscheint, bevor IndexedDB geöffnet und die Liste befüllt ist.
  await expect.element(link, { timeout: READY_TIMEOUT }).toBeVisible();
  const row = link.element().closest('li')!;
  const entry = [...row.querySelectorAll('button')].find(button => button.textContent === 'Löschen…')!;
  await userEvent.click(entry);
  const dialog = page.getByRole('alertdialog');
  const cancel = dialog.getByRole('button', { name: 'Abbrechen' });
  const confirm = dialog.getByRole('button', { name: 'Endgültig löschen' });
  await expect.element(dialog, { timeout: READY_TIMEOUT }).toBeVisible();
  expect(dialog.element().textContent).toContain('Zu löschender Informationsverbund:');
  expect(dialog.element().textContent).toContain(longName);
  const name = dialog.getByText('„' + longName + '“', { exact: true }).element() as HTMLElement;
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1);
  expect(document.activeElement).toBe(cancel.element());
  expect(cancel.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(confirm.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(entry);
  expect(await readStore(store => store.listVerbuende())).toHaveLength(2);
  expect(await readStore(store => store.exportBackup())).toBe(snapshot);
  await userEvent.click(entry);
  await expect.element(dialog, { timeout: READY_TIMEOUT }).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(entry);
  expect(await readStore(store => store.exportBackup())).toBe(snapshot);
});

test('Einzelverbund aus Detailansicht: identische eindeutige Zielangabe', async () => {
  const seeded = await seedWorkspace();
  const longName = 'Verbund Detail ' + 'LangerName'.repeat(10);
  await readStore(store => store.renameVerbund(seeded.verbundId, longName));
  await renderAt(390, buildVerbundUrl(seeded.verbundId));
  await page.getByRole('button', { name: 'Löschen…', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect.element(dialog, { timeout: READY_TIMEOUT }).toBeVisible();
  expect(dialog.element().textContent).toContain('Zu löschender Informationsverbund:');
  const name = dialog.getByText('„' + longName + '“', { exact: true }).element() as HTMLElement;
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  expect(await readStore(store => store.listVerbuende())).toHaveLength(2);
});

test('Einzelverbund: offener Löschdialog zeigt den umbenannten Zielverbund nach Speicheraktualisierung', async () => {
  const seeded = await seedWorkspace();
  await renderAt(390);
  const link = page.getByRole('link', { name: SENTINEL_VERBUND });
  await expect.element(link, { timeout: READY_TIMEOUT }).toBeVisible();
  const row = link.element().closest('li')!;
  const entry = [...row.querySelectorAll('button')].find(button => button.textContent === 'Löschen…')!;
  await userEvent.click(entry);
  const dialog = page.getByRole('alertdialog');
  await expect.element(dialog, { timeout: READY_TIMEOUT }).toBeVisible();
  expect(dialog.element().textContent).toContain(SENTINEL_VERBUND);
  const renamed = 'Neuer Name des Zielverbunds';
  await readStore(store => store.renameVerbund(seeded.verbundId, renamed));
  // Der Schreibvorgang nutzt den Sender dieses Tabs; eine separate BroadcastChannel-Nachricht bildet den anderen Tab ab.
  const sender = new BroadcastChannel('gspp-workspace-change');
  sender.postMessage(crypto.randomUUID());
  sender.close();
  await expect.poll(() => host!.querySelector('main')?.textContent).toContain(renamed);
  await expect.poll(() => dialog.element().textContent).toContain(renamed);
  expect(dialog.element().textContent).not.toContain(SENTINEL_VERBUND);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.querySelector('dialog')).toBeNull();
  expect(await readStore(store => store.listVerbuende())).toHaveLength(2);
});
