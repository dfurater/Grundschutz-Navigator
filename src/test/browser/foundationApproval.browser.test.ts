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

async function openFoundations(width: number, height: number, ...entries: readonly ScopeContextItem[]) {
  let scope = await readStore(store => store.createScope('Netzbetrieb'));
  for (const entry of [item('roles', { role: 'Leitung', designation: 'institution-management' }), ...entries]) {
    scope = await readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, entry));
    if (entry.category === 'compliance') scope = await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, entry.itemId,
      { title: entry.content!, sourceVersion: '1', target: { kind: 'external', locator: 'DMS' } }));
  }
  await page.viewport(width, height);
  router = createMemoryRouter(createAppRoutes(createElement(AppShell)), { initialEntries: [buildScopeFoundationsUrl(scope.scopeId)] });
  host = document.createElement('div'); host.id = 'root'; document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(createElement(CatalogContext.Provider, { value: createA11yCatalogState() },
    createElement(WorkspaceProvider, null, createElement(RouterProvider, { router: router! })))));
}

test.each([390, 1440])('dokumentiert die Ressourcenfreigabe bei %i px per Tastatur, ohne Inhalte aus dem Browser zu senden', async width => {
  await openFoundations(width, 900,
    item('policy', {}, 'Leitlinie'), item('leadership-input', { purpose: 'resources', request: SECRET }, 'Budget'),
    item('leadership-input', { purpose: 'other', request: 'Ohne Gegenstand' }));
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
  await assertNoAxeViolations(host!, `Gemeinsame Grundlagen ${width}`);

  if (width < 1024) for (const target of host!.querySelectorAll('section[aria-label^="Leitungsfreigabe"] button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  for (const spy of network) expect(spy).not.toHaveBeenCalled();
  expect(JSON.stringify(router!.state.location) + document.title + document.URL).not.toContain(SECRET);
});

/** Erreicht den überlaufenden Dialoginhalt mit Umschalt+Tab und scrollt ihn mit „Ende“ bis zum letzten Wort. */
async function readToEnd(body: Element) {
  expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
  await expect.poll(() => body.getAttribute('tabindex')).toBe('0');
  for (let step = 0; step < 10 && active() !== body; step++) await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  expect(active()).toBe(body);
  expect(body.matches(':focus-visible')).toBe(true);
  expect(getComputedStyle(body).boxShadow).not.toBe('none');
  await userEvent.keyboard('{End}');
  await expect.poll(() => body.scrollHeight - body.clientHeight - body.scrollTop).toBeLessThanOrEqual(1);
}

const LONG = 'Freigabe der Schulung für alle Beschäftigten der Außenstelle Nord im Haushaltsjahr 2027 einschließlich Unterbringung und Reisekosten. '.repeat(10).trim();
const UNBROKEN = `Vorlage_${'x'.repeat(65)}`;

test.each([
  [320, 568, 'langem', LONG], [390, 844, 'langem', LONG], [320, 568, 'nicht trennbarem', UNBROKEN], [390, 844, 'nicht trennbarem', UNBROKEN],
])('hält bei %i × %i px Formular und Aktionen mit %s Namen der Vorlage in Freigabe und Rücknahme erreichbar', async (width, height, _, name) => {
  await openFoundations(width, height, item('leadership-input', { purpose: 'other', subjectTitle: name, request: 'Termin festlegen' }));
  const dialog = page.getByRole('alertdialog');
  for (const [start, reason, confirm] of [[/^Freigabe dokumentieren…/, 'Begründung', /^Freig/], [/^Zurücknehmen…/, 'Anlass', /^Zurück/]] as const) {
    const trigger = page.getByRole('button', { name: start });
    await expect.poll(() => trigger.query()?.hasAttribute('disabled')).toBe(false);
    (trigger.element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    const heading = dialog.getByRole('heading').element();
    const form = heading.nextElementSibling!;
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
    expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth);
    expect(form.clientHeight).toBeGreaterThan(height / 2);
    // Der gekürzte Titel ist nicht die einzige Stelle mit dem vollständigen Namen.
    expect(form.textContent).toContain(name);
    if (name === LONG) await readToEnd(form);
    for (const label of ['Partei', reason]) {
      const field = dialog.getByLabelText(label, { exact: true }).element() as HTMLElement;
      field.focus();
      field.scrollIntoView({ block: 'nearest' });
      const [box, frame] = [field.getBoundingClientRect(), form.getBoundingClientRect()];
      // Browser runden Scrollpositionen auf Gerätepixel.
      expect(box.top).toBeGreaterThanOrEqual(frame.top - 1);
      expect(box.bottom).toBeLessThanOrEqual(frame.bottom + 1);
      await userEvent.keyboard('Leitung Nord');
    }
    const action = dialog.getByRole('button', { name: confirm });
    expect(action.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
    await tabTo(action);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => dialog.query()).toBeNull();
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

test.each([
  [320, 568, 'langem', LONG.slice(0, 650)], [390, 844, 'langem', LONG.slice(0, 650)], [320, 568, 'nicht trennbarem', 'x'.repeat(650)], [390, 844, 'nicht trennbarem', 'x'.repeat(650)],
])('zeigt bei %i × %i px vor dem Entfernen eines Belegs mit %s Titel die Folgen, den vollständigen Titel und die Aktionen', async (width, height, _, title) => {
  await openFoundations(width, height, item('compliance', { kind: 'legal', obligation: 'NIS2' }, title));
  for (const name of ['Compliance: Eintrag 1 bearbeiten', `${title.trim()}: Beleg entfernen…`]) {
    const trigger = page.getByRole('button', { name, exact: true });
    await expect.poll(() => trigger.query()?.hasAttribute('disabled')).toBe(false);
    (trigger.element() as HTMLElement).click();
  }
  const dialog = page.getByRole('alertdialog');
  await expect.element(dialog).toBeVisible();
  const heading = dialog.getByRole('heading').element();
  const body = heading.nextElementSibling!;
  expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
  const warning = dialog.getByText(/als verwaiste Referenz/).element().getBoundingClientRect();
  const frame = body.getBoundingClientRect();
  expect(warning.height).toBeGreaterThan(0);
  expect(warning.top).toBeGreaterThanOrEqual(frame.top);
  expect(warning.bottom).toBeLessThanOrEqual(frame.bottom);
  expect(body.textContent).toContain(title.trim());
  const remove = dialog.getByRole('button', { name: 'Beleg entfernen' });
  expect(remove.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
  expect(active().textContent).toBe('Abbrechen');
  if (height === 568) {
    await readToEnd(body);
    await assertNoAxeViolations(dialog.element(), `Beleg entfernen ${width}`);
  }
  await tabTo(remove);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => dialog.query()).toBeNull();
  await expect.element(page.getByRole('region', { name: 'Belege', exact: true }).getByText('Verwaiste Referenz')).toBeVisible();
});
