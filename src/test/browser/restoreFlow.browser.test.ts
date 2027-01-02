import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { AppShell } from '@/app/AppShell';
import { createAppRoutes } from '@/app/appRoutes';
import { buildWorkspaceIndexUrl } from '@/app/routes';
import { CatalogContext } from '@/state/CatalogContext';
import { WorkspaceProvider } from '@/state/WorkspaceContext';
import { createA11yCatalogState } from '@/test/browser/a11yCatalogState';
import { assertNoAxeViolations } from '@/test/browser/axeAssertions';
import { document as importedDocument } from '@/test/browser/workspaceStoreFixtures';
import { SENTINEL_VERBUND, readStore, resetWorkspace, seedWorkspace } from '@/test/workspaceAreaFixture';
import '@/index.css';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let router: ReturnType<typeof createMemoryRouter> | undefined;
afterEach(async () => {
  root?.unmount(); router?.dispose(); host?.remove();
  await commands.setBrowserCoarsePointer(false);
  await resetWorkspace();
});

async function renderOverview(width: number, touch: boolean, height = 960) {
  await commands.setBrowserCoarsePointer(touch);
  await page.viewport(width, height);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [buildWorkspaceIndexUrl()] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
  await expect.poll(() => router!.state.initialized).toBe(true);
  await document.fonts.ready;
  await expect.poll(() => button('Sicherung wiederherstellen…')?.disabled).toBe(false);
  return host;
}

const button = (name: string) => [...host!.querySelectorAll('button')].find(entry => entry.textContent === name);
function upload(json: string) {
  const input = host!.querySelector<HTMLInputElement>('input[type="file"][aria-label="Sicherungsdatei"]')!;
  const files = new DataTransfer(); files.items.add(new File([json], 'sicherung.json', { type: 'application/json' }));
  input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true }));
}
const paragraph = (text: string) => [...host!.querySelectorAll('p')].find(entry => entry.textContent === text);
/** Die Wirkung steht ohne Scrollen sichtbar vor der ersten Tabellenzeile, die Bestätigung erst nach der Tabelle. */
function expectWarningAboveTable(text: string, confirmLabel: string) {
  expect(getComputedStyle(paragraph(text)!).fontVariantNumeric).toBe('tabular-nums');
  const warning = paragraph(text)!.getBoundingClientRect();
  const firstRow = host!.querySelector('tbody tr')!.getBoundingClientRect();
  expect(window.scrollY).toBe(0);
  // Ein ausgeblendeter Hinweis hätte Nullkoordinaten und läge rechnerisch auch vor der Tabelle.
  expect(warning.top).toBeGreaterThan(0);
  expect(warning.bottom).toBeLessThanOrEqual(Math.min(firstRow.top, window.innerHeight));
  expect(button(confirmLabel)!.getBoundingClientRect().top).toBeGreaterThanOrEqual(host!.querySelector('table')!.getBoundingClientRect().bottom);
}
const noHorizontalOverflow = () => document.documentElement.scrollWidth <= document.documentElement.clientWidth;

// Der globale Browser-Egress-Guard beobachtet Backup-Worker und Prüfblatt.
describe.each([{ width: 1440, touch: false }, { width: 390, touch: true }])('Sicherung wiederherstellen bei $width px', ({ width, touch }) => {
  test('prüft eine Verbundsicherung im echten Worker und stellt sie per Tastatur wieder her', async () => {
    const seeded = await seedWorkspace();
    const file = await readStore(store => store.exportVerbundBackup(seeded.verbundId));
    await readStore(store => store.renameVerbund(seeded.verbundId, 'Umbenannt'));
    // Ein anderer Verbund trägt inzwischen den Namen aus der Datei und darf nicht als Ziel erscheinen.
    const namesake = await readStore(store => store.createVerbund(SENTINEL_VERBUND));
    await renderOverview(width, touch);
    upload(file);
    await expect.poll(() => button('„Umbenannt“ ersetzen'), { timeout: 15000 }).toBeTruthy();
    expect(button(`„${SENTINEL_VERBUND}“ ersetzen`)).toBeUndefined();
    expect(host!.textContent).toContain('Ersetzt „Umbenannt“ mit');
    expect(button('Vorher sichern')!.getAttribute('aria-label')).toBe('Vorher sichern: Umbenannt');
    expect(host!.textContent).toContain(`Verbund „Umbenannt“In der Datei: „${SENTINEL_VERBUND}“`);
    expect(document.activeElement?.textContent).toBe('Sicherung wiederherstellen');
    expect(host!.textContent).toContain('Verbundsicherung');
    expect(host!.textContent).toContain('Vorhanden · geändert');
    expect(noHorizontalOverflow()).toBe(true);
    expect(document.title).not.toContain(SENTINEL_VERBUND);
    expect(JSON.stringify(router!.state.location)).not.toContain(SENTINEL_VERBUND);
    await assertNoAxeViolations(host!, `Verbundvorschau ${width}`);

    button('„Umbenannt“ ersetzen')!.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => host!.querySelector('[data-restored]')?.textContent).toContain(SENTINEL_VERBUND);
    await expect.poll(() => document.activeElement?.textContent).toBe('Arbeitsbereich');
    expect([...host!.querySelectorAll('output')].some(entry => entry.textContent?.startsWith('Wiederhergestellt:'))).toBe(true);
    const verbuende = await readStore(store => store.listVerbuende());
    expect(verbuende.map(entry => entry.name).sort()).toEqual([SENTINEL_VERBUND, SENTINEL_VERBUND, 'Zweiter Verbund'].sort());
    expect(verbuende.find(entry => entry.verbundId === seeded.verbundId)?.name).toBe(SENTINEL_VERBUND);
    expect(verbuende.find(entry => entry.verbundId === namesake.verbundId)).toEqual(namesake);
    await assertNoAxeViolations(host!, `Ergebnis ${width}`);
  });

  test('sichert einen zugeordneten Verbund mit Umfangsdialog und behält beim Restore den umbenannten Anwendungsbereich', async () => {
    const seeded = await seedWorkspace();
    const scope = await readStore(store => store.createScope('Bereich alt'));
    const member = (await readStore(store => store.listVerbuende())).find(entry => entry.verbundId === seeded.verbundId)!;
    await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: [member] }));
    const file = await readStore(store => store.exportVerbundBackup(seeded.verbundId));
    const fileScope = JSON.parse(file).methodikScopes[0];
    await readStore(store => store.renameScope(scope.scopeId, 'Bereich heute', fileScope.savedAt));
    await renderOverview(width, touch);

    const selector = `button[aria-label="${SENTINEL_VERBUND} sichern…"]`;
    await expect.poll(() => host!.querySelector(selector)).toBeTruthy();
    const trigger = host!.querySelector<HTMLButtonElement>(selector)!;
    expect(trigger.textContent).toBe('Sichern…');
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => document.activeElement?.textContent).toBe('Sicherung herunterladen');
    const dialog = document.querySelector<HTMLElement>('[data-modal-layer] dialog')!;
    await expect.poll(() => dialog.textContent).toMatch(/ · \d+ Dokumente?/);
    expect(dialog.textContent).toContain('Bereich heute · gemeinsame Daten werden mitgesichert');
    expect(dialog.textContent).toContain('Andere Informationsverbünde');
    expect(dialog.textContent).toMatch(/informationsverbund-sicherung-\d{4}-\d{2}-\d{2}\.json/);
    expect(noHorizontalOverflow()).toBe(true);
    for (const action of dialog.querySelectorAll('button')) expect(action.scrollWidth).toBeLessThanOrEqual(action.clientWidth);
    await assertNoAxeViolations(dialog, `Verbund sichern ${width}`);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.activeElement).toBe(trigger);

    upload(file);
    await expect.poll(() => host!.textContent, { timeout: 15000 }).toContain('Bereich heute · bleibt unverändert');
    expect(host!.textContent).toContain('In der Datei: „Bereich alt“ · Stand');
    expect(host!.textContent).toContain('wird nicht übernommen');
    expect(noHorizontalOverflow()).toBe(true);
    expect(document.title).not.toContain('Bereich');
    expect(JSON.stringify(router!.state.location)).not.toContain('Bereich');
    await assertNoAxeViolations(host!, `Vorschau Anwendungsbereich ${width}`);

    // „Vorher sichern“ nennt den mitgesicherten Anwendungsbereich vor der Übergabe der Datei an den Download.
    const downloads = vi.spyOn(URL, 'createObjectURL');
    const backupFirst = button('Vorher sichern')!;
    backupFirst.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => document.activeElement?.textContent).toBe('Sicherung herunterladen');
    expect(document.querySelector('[data-modal-layer] dialog')!.textContent).toContain('Bereich heute · gemeinsame Daten werden mitgesichert');
    expect(downloads).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => downloads.mock.calls.length).toBe(1);
    const saved = JSON.parse(await (downloads.mock.calls[0][0] as Blob).text()) as { methodikScopes: { name: string }[] };
    expect(saved.methodikScopes.map(entry => entry.name)).toEqual(['Bereich heute']);
    await expect.poll(() => document.activeElement).toBe(backupFirst);
    downloads.mockRestore();

    button(`„${SENTINEL_VERBUND}“ ersetzen`)!.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => host!.querySelector('[data-restored]')?.textContent).toContain(SENTINEL_VERBUND);
    expect((await readStore(store => store.listScopes())).map(entry => entry.name)).toEqual(['Bereich heute']);
    expect((await readStore(store => store.listVerbuende())).find(entry => entry.verbundId === seeded.verbundId)?.scopeId).toBe(scope.scopeId);
  });

  test('bricht einen langen zulässigen Verbundnamen in Ersetzungssatz und Bestätigung um', async () => {
    const name = `Informationsverbund${'x'.repeat(140)}`;
    const { verbundId } = await readStore(store => store.createVerbund(name));
    const file = await readStore(store => store.exportVerbundBackup(verbundId));
    await renderOverview(width, touch);
    upload(file);
    await expect.poll(() => button(`„${name}“ ersetzen`), { timeout: 15000 }).toBeTruthy();
    const confirm = button(`„${name}“ ersetzen`)!;
    const replacement = [...host!.querySelectorAll('p')].find(entry => entry.textContent?.startsWith(`Ersetzt „${name}“`))!;
    for (const element of [confirm, replacement]) expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
    expect(noHorizontalOverflow()).toBe(true);
  });

  test('lehnt eine fremde Datei ab und überschreibt nach einer Konkurrenzänderung nichts', async () => {
    await seedWorkspace();
    const whole = await readStore(store => store.exportBackup());
    await renderOverview(width, touch);
    upload('{"catalog":{"uuid":"00000000-0000-4000-8000-000000000000"}}');
    await expect.poll(() => host!.querySelector('[role="alert"]')?.textContent, { timeout: 15000 }).toContain('Datei abgelehnt');
    expect(button('Gesamten Bestand ersetzen')).toBeUndefined();
    await assertNoAxeViolations(host!, `Ablehnung ${width}`);

    upload(whole);
    await expect.poll(() => button('Gesamten Bestand ersetzen'), { timeout: 15000 }).toBeTruthy();
    const created = await readStore(store => store.createVerbund('Neu in anderem Tab'));
    button('Gesamten Bestand ersetzen')!.click();
    await expect.poll(() => host!.querySelector('[role="alert"]')?.textContent).toContain('Zielbereich inzwischen geändert');
    expect((await readStore(store => store.listVerbuende())).some(entry => entry.verbundId === created.verbundId)).toBe(true);
    expect(noHorizontalOverflow()).toBe(true);
    await assertNoAxeViolations(host!, `Konflikt ${width}`);
  });
});

describe.each([{ width: 1440, height: 900, touch: false }, { width: 390, height: 844, touch: true }, { width: 320, height: 844, touch: true }])('Wirkung vor der Bestätigung bei $width px', ({ width, height, touch }) => {
  test('stellt eine Gesamtsicherung im leeren Bestand ohne Ersetzungswarnung wieder her', async () => {
    await seedWorkspace();
    const whole = await readStore(store => store.exportBackup());
    const names = (await readStore(store => store.listVerbuende())).map(entry => entry.name).sort();
    await resetWorkspace();
    await renderOverview(width, touch, height);
    upload(whole);
    await expect.poll(() => button('Gesamten Bestand wiederherstellen'), { timeout: 15000 }).toBeTruthy();
    expect(paragraph('Der lokale Bestand ist leer. Nichts wird ersetzt.')).toBeTruthy();
    expect(host!.querySelector('thead')!.textContent).toBe('BestandteilAus der DateiHeute');
    expect(button('Vorher sichern')).toBeUndefined();
    expect(noHorizontalOverflow()).toBe(true);
    await assertNoAxeViolations(host!, `Leeres Gesamtziel ${width}`);
    button('Gesamten Bestand wiederherstellen')!.click();
    await expect.poll(() => [...host!.querySelectorAll('output')].some(entry => entry.textContent?.startsWith('Wiederhergestellt:'))).toBe(true);
    expect((await readStore(store => store.listVerbuende())).map(entry => entry.name).sort()).toEqual(names);
  });

  test('warnt bei einem Anwendungsbereich ohne Verbund vor der Tabelle und schreibt bei Abbruch nichts', async () => {
    await seedWorkspace();
    const whole = await readStore(store => store.exportBackup());
    await resetWorkspace();
    await readStore(store => store.createScope('Bereich ohne Verbund'));
    const before = await readStore(store => store.exportBackup());
    await renderOverview(width, touch, height);
    upload(whole);
    await expect.poll(() => button('Gesamten Bestand ersetzen'), { timeout: 15000 }).toBeTruthy();
    expectWarningAboveTable('Ersetzt den gesamten Bestand einschließlich 1 Anwendungsbereich.', 'Gesamten Bestand ersetzen');
    expect(button('Vorher sichern')!.disabled).toBe(false);
    expect(noHorizontalOverflow()).toBe(true);
    await assertNoAxeViolations(host!, `Belegtes Gesamtziel ${width}`);
    await userEvent.keyboard('{Escape}');
    button('Abbrechen')!.click();
    await expect.poll(() => button('Gesamten Bestand ersetzen')).toBeUndefined();
    expect(await readStore(store => store.exportBackup())).toBe(before);
  });

  test('ersetzt nur den genannten Verbund und lässt Bereich und andere Verbünde wie vorhergesagt', async () => {
    const seeded = await seedWorkspace();
    const scope = await readStore(store => store.createScope('Bereich in der Datei'));
    const member = (await readStore(store => store.listVerbuende())).find(entry => entry.verbundId === seeded.verbundId)!;
    await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: [member] }));
    const file = await readStore(store => store.exportVerbundBackup(seeded.verbundId));
    await readStore(store => store.renameScope(scope.scopeId, 'Bereich heute', JSON.parse(file).methodikScopes[0].savedAt));
    for (const title of ['Nach der Sicherung 1', 'Nach der Sicherung 2']) {
      const added = await importedDocument(title);
      await readStore(store => store.addDocument(seeded.verbundId, added));
    }
    for (const name of ['Dritter Verbund', 'Vierter Verbund', 'Fünfter Verbund']) await readStore(store => store.createVerbund(name));
    const others = async () => (await readStore(store => store.listDocuments())).filter(entry => entry.verbundId !== seeded.verbundId);
    const [scopes, foreign] = [await readStore(store => store.listScopes()), await others()];
    await renderOverview(width, touch, height);
    upload(file);
    const confirmLabel = `„${SENTINEL_VERBUND}“ ersetzen`;
    await expect.poll(() => button(confirmLabel), { timeout: 15000 }).toBeTruthy();
    expectWarningAboveTable(`Ersetzt „${SENTINEL_VERBUND}“ mit 7 Dokumenten und 0 gespeicherten Entwürfen.`, confirmLabel);
    expect(host!.textContent).toContain('Bereich heute · bleibt unverändert');
    expect(host!.textContent).toContain('4 · bleiben unverändert');
    button(confirmLabel)!.click();
    await expect.poll(() => host!.querySelector('[data-restored]')?.textContent).toContain(SENTINEL_VERBUND);
    expect((await readStore(store => store.listDocuments())).filter(entry => entry.verbundId === seeded.verbundId)).toHaveLength(5);
    expect(await readStore(store => store.listScopes())).toEqual(scopes);
    expect(await others()).toEqual(foreign);
  });
});
