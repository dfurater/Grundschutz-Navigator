import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildWorkspaceDocumentUrl } from '@/app/routes';
import { CatalogContext } from '@/state/CatalogContext';
import { SspProcessAdoptDialog } from '@/features/workspace/ssp/SspProcessAdoptDialog';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace, seedWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

/**
 * Fokus im Freigabedialog der SSP-Station (GSPP-684) in Chromium: Nach einer geschriebenen Rücknahme steht er auf der
 * Prozesszeile, beim Speichern einer Partei auf der Dialogüberschrift, Tab und Shift+Tab bleiben währenddessen im Dialog,
 * und bei Speicherkonflikt oder erfolgreichem Anlegen kehrt der Fokus mit der Änderung im Dialog zurück.
 */

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  flushSync(() => root?.unmount());
  router?.dispose();
  host?.remove();
  await resetWorkspace();
});

async function open(width: number, title?: string, action = 'Freigabe zurücknehmen…') {
  const seeded = await seedWorkspace();
  const source = makeProcessCiaSsp('1.2.2');
  if (title) (source['system-security-plan'] as { 'system-implementation': { components: { title: string }[] } })['system-implementation'].components[0].title = title;
  const document_ = await readStore(store => store.addDocument(seeded.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  await page.viewport(width, width < 768 ? 844 : 900);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [buildWorkspaceDocumentUrl(seeded.verbundId, document_.localId)] });
  host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: withLoadedCatalog(true) },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  await expect.poll(() => button(action), { timeout: 8000 }).toBeTruthy();
  button(action)!.click();
  await expect.poll(() => document.querySelector('dialog')).toBeTruthy();
  return document_;
}

function button(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find(item => item.textContent === name);
}

test.each([1440, 390])('setzt den Fokus nach einer mit Enter bestätigten Rücknahme bei %i px auf die Prozesszeile', async (width) => {
  await open(width);
  (document.querySelector('dialog textarea') as HTMLTextAreaElement).focus();
  await userEvent.keyboard('Verfügbarkeit wird neu bewertet.');
  [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(item => item.textContent === 'Freigabe zurücknehmen')!.focus();

  await userEvent.keyboard('{Enter}');

  await expect.poll(() => document.querySelector('dialog'), { timeout: 8000 }).toBeNull();
  await expect.poll(() => document.activeElement?.tagName).toBe('SUMMARY');
  expect(document.activeElement?.closest('details')?.querySelector('[aria-label="Leitungsfreigabe"]')).toBeTruthy();
  await expect.poll(() => document.body.textContent).toContain('Verfügbarkeit wird neu bewertet.');
  expect(document.activeElement?.tagName).toBe('SUMMARY');
});

async function focusWhenShown(dialog: HTMLDialogElement, shown: () => Element | undefined, release: () => void) {
  let snapshot: { focus: Element | null; fieldsetDisabled: boolean | undefined } | undefined;
  const observer = new MutationObserver(() => {
    if (!shown()) return;
    snapshot = { focus: document.activeElement, fieldsetDisabled: dialog.querySelector('fieldset')?.disabled };
    observer.disconnect();
  });
  observer.observe(dialog, { childList: true, subtree: true });
  try {
    release();
    // Polling wartet auf den Messwert. Der Observer liest den Fokus bei der ersten passenden Mutation.
    await expect.poll(() => snapshot, { timeout: 8000 }).toBeDefined();
    return snapshot!;
  } finally {
    observer.disconnect();
  }
}

function conflictAlert(dialog: HTMLDialogElement): Element | undefined {
  return [...dialog.querySelectorAll('[role="alert"]')].find(alert => alert.textContent.includes('in einem anderen Tab geändert'));
}

async function startPartySave(width: number, conflict: boolean) {
  const stored = await open(width);
  button('+ Partei im SSP anlegen')!.click();
  await expect.poll(() => document.activeElement?.tagName).toBe('INPUT');
  await userEvent.keyboard('Behördenleitung');
  if (conflict) {
    // Der gespeicherte Stand ändert sich außerhalb des Editors.
    await readStore(store => store.saveDocument(stored.localId, stored.savedAt, null, { source: structuredClone(stored.source), context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  }
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  const save = WorkspaceStore.prototype.saveDocument;
  vi.spyOn(WorkspaceStore.prototype, 'saveDocument').mockImplementation(async function (this: WorkspaceStore, ...args) { await held; return save.apply(this, args); });
  const saveParty = button('Partei speichern')!;
  saveParty.focus();

  await userEvent.keyboard('{Enter}');

  const dialog = document.querySelector('dialog')!;
  await expect.poll(() => dialog.getAttribute('aria-busy')).toBe('true');
  return { dialog, saveParty, release };
}

test.each([1440, 390])('hält den Fokus beim Speichern einer Partei bei %i px im Dialog und gibt ihn nach einem Speicherkonflikt zurück', async (width) => {
  const { dialog, saveParty, release } = await startPartySave(width, true);
  expect(document.activeElement).toBe(dialog.querySelector('h2'));
  // Tab-Umlauf in beide Richtungen, während das Fieldset deaktiviert ist.
  button('Abbrechen')!.focus();
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  expect(dialog.contains(document.activeElement)).toBe(true);
  const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === 'Freigabe zurücknehmen')!;
  confirm.focus();
  await userEvent.keyboard('{Tab}');
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(confirm);
  dialog.querySelector('h2')!.focus();

  const { focus, fieldsetDisabled } = await focusWhenShown(dialog, () => conflictAlert(dialog), release);

  expect(focus).toBe(saveParty);
  expect(fieldsetDisabled).toBe(false);
  expect(saveParty).toBe(document.activeElement);
  expect(saveParty.matches(':enabled')).toBe(true);
});

test.each([1440, 390])('gibt den Fokus nach erfolgreichem Anlegen einer Partei bei %i px an den Anlegeknopf zurück', async (width) => {
  const { dialog, release } = await startPartySave(width, false);
  expect(document.activeElement).toBe(dialog.querySelector('h2'));

  const { focus, fieldsetDisabled } = await focusWhenShown(dialog, () => button('+ Partei im SSP anlegen'), release);

  const addParty = button('+ Partei im SSP anlegen');
  expect(addParty).toBeDefined();
  expect(focus).toBe(addParty);
  expect(fieldsetDisabled).toBe(false);
});

test('lässt den Fokus bei einem Speicherkonflikt auf der gewählten Dialogaktion', async () => {
  const { dialog, release } = await startPartySave(390, true);
  const cancel = button('Abbrechen')!;
  cancel.focus();

  const { focus } = await focusWhenShown(dialog, () => conflictAlert(dialog), release);

  expect(focus).toBe(cancel);
  expect(document.activeElement).toBe(cancel);
});

const UNBROKEN = `Prozess_${'x'.repeat(65)}`;

/** Titel und Inhalt des offenen Dialogs laufen nicht seitlich heraus; der Inhalt nennt den Namen vollständig, die Aktionen liegen im Bild. */
function expectReadable(name: string) {
  const heading = document.querySelector('dialog h2')!;
  const body = heading.nextElementSibling!;
  expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
  expect(body.textContent).toContain(name);
  const actions = [...body.nextElementSibling!.querySelectorAll('button')];
  expect(actions).toHaveLength(2);
  for (const action of actions) expect(action.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
}

test.each([
  [320, 'Freigabe zurücknehmen…'], [390, 'Freigabe zurücknehmen…'], [320, 'Neu freigeben…'], [390, 'Neu freigeben…'],
])('bricht bei %i px einen nicht trennbaren Prozessnamen nach „%s“ um', async (width, action) => {
  await open(width, UNBROKEN, action);
  expectReadable(UNBROKEN);
});

test.each([320, 390])('bricht bei %i px nicht trennbare Namen im Übernahmedialog um', async (width) => {
  await page.viewport(width, 844);
  const source = makeProcessCiaSsp('1.2.2');
  (source['system-security-plan'] as { 'system-implementation': { components: { title: string }[] } })['system-implementation'].components[0].title = UNBROKEN;
  host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  root = createRoot(host);
  const target = `Verbund_${'y'.repeat(65)}`;
  flushSync(() => root!.render(createElement(SspProcessAdoptDialog, {
    targetName: target, scopeName: target, others: [{ verbundId: 'quelle', verbundName: target, localId: 'ssp', source }], working: {}, stale: false,
    readSource: vi.fn(), onRetry: vi.fn(), onAdopt: vi.fn(), onClose: vi.fn(), returnFocus: { current: null },
  })));
  expectReadable(target);
  expectReadable(UNBROKEN);
});
