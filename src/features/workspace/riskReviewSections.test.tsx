import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fail } from '@/test/fakeWorkspacePort';
import { installFakeLocks } from '@/test/fakeLocks';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import { offsetDateTimeText } from '@/features/workspace/RiskReviewSections';
import { emptyRiskFramework } from '@/domain/riskFramework';
import { riskFrameworkDigest } from '@/domain/riskReviews';
import { sha1Bytes } from '@/domain/sha1.mjs';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { mainLandmark, renderWorkspaceArea } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
vi.mock('@/domain/sha1.mjs', async load => {
  const actual = await load<typeof import('@/domain/sha1.mjs')>();
  return { ...actual, sha1Bytes: vi.fn(actual.sha1Bytes) };
});
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
vi.mock('@/adapters/workspaceBackup', async () => (await import('@/test/workspaceNodeWorkers')).inProcessBackupParser());

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const section = (title: string) => within(main().getByRole('heading', { name: title, level: 2 }).closest('section') as HTMLElement);
const set = (scope: ReturnType<typeof section>, label: string, value: string) => fireEvent.change(scope.getByLabelText(label), { target: { value } });

/** Öffnet den Rahmeneditor, sobald er bedienbar ist. */
async function openEditor() {
  const create = await main().findByRole('button', { name: 'Risikorahmen erfassen' }, WAIT);
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
}

beforeEach(installFakeLocks);
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

it('zeigt Zeitpunkte im dokumentierten Offset', () => {
  expect(offsetDateTimeText('2026-11-01T00:30:00+01:00')).toBe('01.11.2026, 00:30:00 (UTC+01:00)');
  expect(offsetDateTimeText('2026-11-01T00:30:00.5Z')).toBe('01.11.2026, 00:30:00,5 (UTC)');
  expect(offsetDateTimeText('kein Zeitpunkt')).toBe('kein Zeitpunkt');
});

it.each([
  { stand: 'verzögert', reads: 2 },
  { stand: 'bereits geladen', reads: 1 },
])('liest das Risikoprotokoll bei dauerhaftem Lesefehler nur einmal pro Stand (Verbundliste $stand)', async ({ reads }) => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const read = vi.spyOn(WorkspaceStore.prototype, 'listScopeRiskLog').mockImplementation(() => fail('WORKSPACE_STORAGE_FAILED'));
  // Erst nach der Belegabfrage veröffentlicht der Workspace die leere Verbundliste.
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const response = gate.then(() => ({ ok: true as const, value: [] }));
  const evidence = vi.spyOn(WorkspaceStore.prototype, 'listScopeEvidence').mockReturnValueOnce(response);
  const expectFailure = async (count: number) => {
    await waitFor(() => {
      expect(read).toHaveBeenCalledTimes(count);
      expect(main().getByText('Speicher nicht verfügbar')).toBeVisible();
    });
  };
  try {
    renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
    await waitFor(() => expect(evidence).toHaveBeenCalledTimes(1));
    if (reads === 2) {
      await openEditor();
      await expectFailure(1);
    }
    await act(async () => { release(); await response; });
    if (reads === 1) await openEditor();
    await expectFailure(reads);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
    expect(read).toHaveBeenCalledTimes(reads);
    expect(main().getByText('Speicher nicht verfügbar')).toBeVisible();
  } finally {
    release();
  }
});

it('erfasst Änderungsanlass und abdeckenden Prüfbeleg per Tastaturablauf, sperrt das Entfernen des abgedeckten Anlasses und hält Texte aus URL und Titel', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();

  const changes = section('Wesentliche Änderungen');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  expect(changes.getByLabelText('Art')).toHaveFocus();
  // Solange ein Abschnittsformular offen ist, schließt der Rahmeneditor nicht.
  expect(main().getByRole('button', { name: 'Speichern' })).toBeDisabled();
  fireEvent.click(changes.getByRole('button', { name: 'Abbrechen' }));
  expect(changes.getByRole('button', { name: 'Änderungsanlass erfassen' })).toHaveFocus();

  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  expect(changes.getByRole('alert')).toHaveFocus();
  set(changes, 'Art', 'occurred-material-change');
  set(changes, 'Zeitpunkt (geplant oder eingetreten)', '2026-10-15T09:00');
  set(changes, 'Offset zu UTC', '+02:00');
  set(changes, 'Beschreibung', `Umzug ${SENTINEL}`);
  set(changes, 'Quelle', 'Änderungsantrag');
  set(changes, 'Rolle', 'ISB');
  set(changes, 'Zuständige Stelle', 'Stabsstelle');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  await waitFor(() => expect(main().getByRole('heading', { name: 'Wesentliche Änderungen', level: 2 })).toHaveFocus(), WAIT);
  expect(changes.getByText('Noch durch keinen Prüfbeleg abgedeckt')).toBeVisible();

  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  // Ohne erfassten Rahmen ist „Ohne Rahmen“ vorgewählt; ohne Offset wird nichts gespeichert.
  expect(reviews.getByRole('radio', { name: 'Ohne Rahmen' })).toBeChecked();
  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  set(reviews, 'Offset zu UTC', '');
  set(reviews, 'Rolle', 'ISB');
  set(reviews, 'Zuständige Stelle', 'Stabsstelle');
  set(reviews, 'Beschreibung', 'keine neuen Risiken identifiziert; Suchumfang: alle Prozesse des Anwendungsbereichs');
  fireEvent.click(reviews.getByRole('checkbox', { name: /Umzug/ }));
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  expect(reviews.getByRole('alert')).toHaveFocus();
  set(reviews, 'Offset zu UTC', '+01:00');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  await waitFor(() => expect(main().getByRole('heading', { name: 'Überprüfungen', level: 2 })).toHaveFocus(), WAIT);
  expect(reviews.getByText('Gesamtprüfung vom 01.11.2026, 00:30:00 (UTC+01:00)')).toBeVisible();
  expect(changes.getByText('Abgedeckt durch: Prüfbeleg vom 01.11.2026, 00:30:00 (UTC+01:00)')).toBeVisible();
  expect(changes.getByRole('button', { name: /^Eingetretene wesentliche Änderung .* entfernen$/ })).toBeDisabled();

  const [stored] = await readStore(store => store.listScopes());
  expect(stored.riskReviews?.[0]).toMatchObject({ reviewedAt: '2026-11-01T00:30:00+01:00', frameworkItemId: null, coveredChanges: [stored.riskChanges?.[0].changeId] });
  expect(JSON.stringify(view.router.state.location) + document.title).not.toContain(SENTINEL);

  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg vom 01.11.2026, 00:30:00 (UTC+01:00) entfernen' }));
  fireEvent.click(reviews.getByRole('button', { name: 'Entfernen bestätigen' }));
  await waitFor(() => expect(reviews.getByText('Noch kein Prüfbeleg erfasst.')).toBeVisible(), WAIT);
  expect(changes.getByRole('button', { name: /^Eingetretene wesentliche Änderung .* entfernen$/ })).toBeEnabled();
  view.unmount();
});

it('erhält eine offene Eingabe beim Verlassen der Ansicht und verwirft sie erst mit Abbrechen', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const leaveAndReturn = async () => {
    await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
    await act(() => view.router.navigate(buildScopeFoundationsUrl(scope.scopeId)));
    await openEditor();
  };
  await openEditor();
  fireEvent.click(section('Wesentliche Änderungen').getByRole('button', { name: 'Änderungsanlass erfassen' }));
  set(section('Wesentliche Änderungen'), 'Beschreibung', 'Umzug');

  await leaveAndReturn();
  const changes = section('Wesentliche Änderungen');
  expect(changes.getByLabelText('Beschreibung')).toHaveValue('Umzug');
  fireEvent.click(changes.getByRole('button', { name: 'Abbrechen' }));
  // Direktes Wiederöffnen beginnt leer.
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  expect(changes.getByLabelText('Beschreibung')).toHaveValue('');
  fireEvent.click(changes.getByRole('button', { name: 'Abbrechen' }));

  await leaveAndReturn();
  expect(section('Wesentliche Änderungen').getByRole('button', { name: 'Änderungsanlass erfassen' })).toBeVisible();
  view.unmount();
});

it('speichert nach einem Änderungsanlass ein bereits offenes Prüfbelegformular ohne Konflikt', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const reviews = section('Überprüfungen');
  const changes = section('Wesentliche Änderungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  set(changes, 'Art', 'planned-material-change');
  set(changes, 'Zeitpunkt (geplant oder eingetreten)', '2027-03-01T08:00');
  set(changes, 'Offset zu UTC', '+01:00');
  set(changes, 'Beschreibung', 'Neues Leitstellensystem');
  set(changes, 'Quelle', 'Projektauftrag');
  set(changes, 'Rolle', 'Projektleitung');
  set(changes, 'Zuständige Stelle', 'IT-Betrieb');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  await waitFor(() => expect(changes.getByText('Noch durch keinen Prüfbeleg abgedeckt')).toBeVisible(), WAIT);

  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  set(reviews, 'Offset zu UTC', '+01:00');
  set(reviews, 'Rolle', 'ISB');
  set(reviews, 'Zuständige Stelle', 'Stabsstelle');
  set(reviews, 'Beschreibung', 'keine neuen Risiken identifiziert');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  await waitFor(() => expect(reviews.getByText('Gesamtprüfung vom 01.11.2026, 00:30:00 (UTC+01:00)')).toBeVisible(), WAIT);
  expect(reviews.queryByRole('alert')).toBeNull();
  view.unmount();
});

it('hält einen ausgewählten, inzwischen entfernten Änderungsanlass gewählt und kennzeichnet Pflichtfelder', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const reviews = section('Überprüfungen');
  const changes = section('Wesentliche Änderungen');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  expect(changes.getByLabelText('Art')).toHaveAttribute('aria-required', 'true');
  expect(changes.getByLabelText('Version')).not.toHaveAttribute('aria-required');
  set(changes, 'Art', 'planned-material-change');
  set(changes, 'Zeitpunkt (geplant oder eingetreten)', '2027-03-01T08:00');
  set(changes, 'Offset zu UTC', '+01:00');
  set(changes, 'Beschreibung', 'Neues Leitstellensystem');
  set(changes, 'Quelle', 'Projektauftrag');
  set(changes, 'Rolle', 'Projektleitung');
  set(changes, 'Zuständige Stelle', 'IT-Betrieb');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  await waitFor(() => expect(changes.getByText('Noch durch keinen Prüfbeleg abgedeckt')).toBeVisible(), WAIT);

  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  expect(reviews.getByLabelText('Rolle')).toHaveAttribute('aria-required', 'true');
  fireEvent.click(reviews.getByRole('checkbox', { name: /Neues Leitstellensystem/ }));
  fireEvent.click(changes.getByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ }));
  fireEvent.click(changes.getByRole('button', { name: 'Entfernen bestätigen' }));
  await waitFor(() => expect(changes.queryByText('Neues Leitstellensystem', { exact: false })).toBeNull(), WAIT);
  const kept = reviews.getByRole('checkbox', { name: 'Ausgewählt, nicht mehr erfasst' });
  expect(kept).toBeChecked();
  fireEvent.click(kept);
  expect(reviews.queryByRole('checkbox', { name: 'Ausgewählt, nicht mehr erfasst' })).toBeNull();
  view.unmount();
});

it('beendet eine offene Löschbestätigung bei neuer Abdeckung und führt den Fokus durch Bestätigung und wiederholte Ablehnung', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const reviews = section('Überprüfungen');
  const changes = section('Wesentliche Änderungen');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  set(changes, 'Art', 'planned-material-change');
  set(changes, 'Zeitpunkt (geplant oder eingetreten)', '2027-03-01T08:00');
  set(changes, 'Offset zu UTC', '+01:00');
  set(changes, 'Beschreibung', 'Neues Leitstellensystem');
  set(changes, 'Quelle', 'Projektauftrag');
  set(changes, 'Rolle', 'Projektleitung');
  set(changes, 'Zuständige Stelle', 'IT-Betrieb');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  await waitFor(() => expect(changes.getByText('Noch durch keinen Prüfbeleg abgedeckt')).toBeVisible(), WAIT);

  // Bestätigung öffnen: Fokus auf „Abbrechen“, konkurrierende Aktionen gesperrt; Abbrechen führt zum Auslöser zurück.
  const trigger = changes.getByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ });
  trigger.focus();
  fireEvent.click(trigger);
  expect(changes.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
  expect(changes.getByRole('button', { name: 'Änderungsanlass erfassen' })).toBeDisabled();
  expect(main().getByRole('button', { name: 'Speichern' })).toBeDisabled();
  fireEvent.click(changes.getByRole('button', { name: 'Abbrechen' }));
  expect(changes.getByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ })).toHaveFocus();

  // Wiederholt ungültiges Absenden fokussiert die Meldung jedes Mal.
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  const save = reviews.getByRole('button', { name: 'Prüfbeleg speichern' });
  fireEvent.click(save);
  expect(reviews.getByRole('alert')).toHaveFocus();
  save.focus();
  fireEvent.click(save);
  expect(reviews.getByRole('alert')).toHaveFocus();

  // Bestätigung offen, dann deckt ein Prüfbeleg den Anlass ab: Die Bestätigung endet.
  fireEvent.click(changes.getByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ }));
  expect(changes.getByRole('button', { name: 'Entfernen bestätigen' })).toBeEnabled();
  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  set(reviews, 'Offset zu UTC', '+01:00');
  set(reviews, 'Rolle', 'ISB');
  set(reviews, 'Zuständige Stelle', 'Stabsstelle');
  set(reviews, 'Beschreibung', 'keine neuen Risiken identifiziert');
  fireEvent.click(reviews.getByRole('checkbox', { name: /Neues Leitstellensystem/ }));
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  await waitFor(() => expect(changes.queryByRole('button', { name: 'Entfernen bestätigen' })).toBeNull(), WAIT);
  expect(changes.getByText(/^Abgedeckt durch:/)).toBeVisible();
  expect(main().getByRole('heading', { name: 'Wesentliche Änderungen', level: 2 })).toHaveFocus();
  expect(changes.getByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ })).toBeDisabled();
  expect(changes.getByRole('button', { name: 'Änderungsanlass erfassen' })).toBeEnabled();
  view.unmount();
});

it('beendet eine Löschbestätigung, deren Datensatz ein anderer Tab entfernt hat', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const change = {
    changeId: crypto.randomUUID(), occurredAt: '2027-03-01T08:00:00+01:00', type: 'planned-material-change' as const, description: 'Neues Leitstellensystem',
    source: { label: 'Projektauftrag' }, responsibility: { role: 'Projektleitung', party: 'IT-Betrieb' },
  };
  const written = await readStore(store => store.addRiskRecord(scope.scopeId, scope.savedAt, { change }));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const changes = section('Wesentliche Änderungen');
  fireEvent.click(await changes.findByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ }, WAIT));
  expect(changes.getByRole('button', { name: 'Änderungsanlass erfassen' })).toBeDisabled();

  await readStore(store => store.removeRiskRecord(scope.scopeId, written.savedAt, 'change', change.changeId));
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  channel.close();
  await waitFor(() => expect(changes.queryByRole('button', { name: 'Entfernen bestätigen' })).toBeNull(), WAIT);
  expect(main().getByRole('heading', { name: 'Wesentliche Änderungen', level: 2 })).toHaveFocus();
  expect(changes.getByRole('button', { name: 'Änderungsanlass erfassen' })).toBeEnabled();
  view.unmount();
});

it('kennzeichnet einen Prüfbeleg, dessen Rahmen seit der Prüfung unter derselben ID geändert wurde', async () => {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const frame = { itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'other', riskFramework: emptyRiskFramework() },
    evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  const framed = await readStore(store => store.saveRiskFramework(created.scopeId, created.savedAt, frame));
  const reviewed = await readStore(store => store.addRiskRecord(created.scopeId, framed.savedAt, { review: {
    reviewId: crypto.randomUUID(), reviewedAt: '2026-11-01T00:30:00+01:00', responsibility: { role: 'ISB', party: 'Stabsstelle' },
    description: 'keine neuen Risiken identifiziert', frameworkItemId: frame.itemId, frameworkDigest: riskFrameworkDigest(frame.details.riskFramework),
    coveredChanges: [], riskReviews: [],
  } }));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(created.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT));
  const reviews = section('Überprüfungen');
  expect(await reviews.findByText(/· Rahmen: Institutioneller Risikorahmen$/, {}, WAIT)).toBeVisible();

  const criteria = { content: 'Risiken über 50 000 Euro trägt die Leitung', evidenceIds: [] };
  await readStore(store => store.saveRiskFramework(created.scopeId, reviewed.savedAt, { ...frame, details: { ...frame.details, riskFramework: { ...emptyRiskFramework(), criteria } } }));
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  channel.close();
  expect(await reviews.findByText(/· Rahmen: Institutioneller Risikorahmen \(seit der Prüfung geändert\)$/, {}, WAIT)).toBeVisible();
  view.unmount();
});

it('bildet die Prüfsumme eines Rahmens einmal je gespeichertem Stand, nicht je Prüfbeleg und Eingabe', async () => {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const riskFramework = { ...emptyRiskFramework(), criteria: { content: `Stand 1 ${SENTINEL}`, evidenceIds: [] } };
  const frame = { itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'other', riskFramework },
    evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  let { savedAt } = await readStore(store => store.saveRiskFramework(created.scopeId, created.savedAt, frame));
  // Der dritte Prüfbeleg ohne Rahmen bleibt ohne Kennzeichnung.
  for (const frameworkItemId of [frame.itemId, frame.itemId.toUpperCase(), null]) {
    ({ savedAt } = await readStore(store => store.addRiskRecord(created.scopeId, savedAt, { review: {
      reviewId: crypto.randomUUID(), reviewedAt: '2026-11-01T00:30:00+01:00', responsibility: { role: 'ISB', party: 'Stabsstelle' },
      description: 'keine neuen Risiken identifiziert', frameworkItemId, frameworkDigest: frameworkItemId && riskFrameworkDigest(riskFramework),
      coveredChanges: [], riskReviews: [],
    } })));
  }
  const digested = (text: string) => vi.mocked(sha1Bytes).mock.calls.filter(([bytes]) => new TextDecoder().decode(bytes).includes(text)).length;
  vi.mocked(sha1Bytes).mockClear();
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(created.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT));
  const reviews = section('Überprüfungen');
  expect(await reviews.findAllByText(/· Rahmen: Institutioneller Risikorahmen$/, {}, WAIT)).toHaveLength(2);
  expect(digested(SENTINEL)).toBe(1);

  const content = mainLandmark().querySelector('[name="criteria.content"]') as HTMLTextAreaElement;
  for (const value of ['Eingabe 1', 'Eingabe 2', 'Eingabe 3']) fireEvent.change(content, { target: { value } });
  expect(digested(SENTINEL)).toBe(1);
  expect(digested('Eingabe')).toBe(0);

  // Das offene Formular vergleicht jede Eingabe mit dem gespeicherten Stand, ohne dessen Prüfsumme neu zu bilden.
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  fireEvent.change(content, { target: { value: 'Eingabe 4' } });
  expect(reviews.getByRole('heading', { name: 'Gespeicherter Stand des Risikorahmens' })).toBeVisible();
  expect(digested(SENTINEL)).toBe(1);
  expect(digested('Eingabe 4')).toBe(1);
  fireEvent.click(reviews.getByRole('button', { name: 'Abbrechen' }));

  const changed = { ...riskFramework, criteria: { content: `Stand 2 ${SENTINEL}`, evidenceIds: [] } };
  await readStore(store => store.saveRiskFramework(created.scopeId, savedAt, { ...frame, details: { ...frame.details, riskFramework: changed } }));
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  channel.close();
  expect(await reviews.findAllByText(/· Rahmen: Institutioneller Risikorahmen \(seit der Prüfung geändert\)$/, {}, WAIT)).toHaveLength(2);
  expect(reviews.getByText(/· Rahmen: Ohne Rahmen$/)).toBeVisible();
  expect(digested('Stand 2')).toBe(1);
  view.unmount();
});

it('übernimmt einen Rahmen, der sich nach der Auswahl geändert hat, erst nach erneuter Auswahl', async () => {
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  const frame = { itemId: crypto.randomUUID(), category: 'leadership-input', details: { purpose: 'other', riskFramework: emptyRiskFramework() },
    evidenceIds: [], conflictsWith: [], supersedes: [] } satisfies ScopeContextItem;
  const framed = await readStore(store => store.saveRiskFramework(created.scopeId, created.savedAt, frame));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(created.scopeId));
  fireEvent.click(await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT));
  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  expect(reviews.getByRole('radio', { name: 'Institutioneller Risikorahmen (erfasster Stand)' })).toBeChecked();
  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  set(reviews, 'Offset zu UTC', '+01:00');
  set(reviews, 'Rolle', 'ISB');
  set(reviews, 'Zuständige Stelle', 'Stabsstelle');
  set(reviews, 'Beschreibung', 'keine neuen Risiken identifiziert');
  expect(reviews.queryByRole('heading', { name: 'Gespeicherter Stand des Risikorahmens' })).toBeNull();

  const changed = { ...emptyRiskFramework(), criteria: { content: 'Risiken über 50 000 Euro trägt die Leitung', evidenceIds: [] } };
  await readStore(store => store.saveRiskFramework(created.scopeId, framed.savedAt, { ...frame, details: { ...frame.details, riskFramework: changed } }));
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  channel.close();
  const kept = await reviews.findByRole('radio', { name: 'Institutioneller Risikorahmen (seit der Auswahl geändert)' }, WAIT);
  expect(kept).toBeChecked();
  // Die Felder des Editors zeigen den alten Stand; der neue steht vor und nach der erneuten Auswahl neben ihr.
  const storedContent = () => reviews.getByText(/Inhalt: Risiken über 50 000 Euro trägt die Leitung/);
  expect(reviews.getByRole('heading', { name: 'Gespeicherter Stand des Risikorahmens' })).toBeVisible();
  expect(storedContent()).toBeVisible();
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  expect(reviews.getByRole('alert')).toHaveTextContent('seit der Auswahl geändert');
  expect(reviews.getByRole('alert')).toHaveFocus();

  fireEvent.click(reviews.getByRole('radio', { name: 'Institutioneller Risikorahmen (erfasster Stand)' }));
  expect(storedContent()).toBeVisible();
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  // Der erste Versuch nach der fremden Änderung scheitert am Vergleichsstand; erst das erneute Absenden schreibt.
  await waitFor(() => expect(reviews.getByRole('alert')).toHaveTextContent('zwischenzeitlich geändert'), WAIT);
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  await waitFor(() => expect(main().getByRole('heading', { name: 'Überprüfungen', level: 2 })).toHaveFocus(), WAIT);
  const [stored] = await readStore(store => store.listScopes());
  expect(stored.riskReviews?.[0].frameworkDigest).toBe(riskFrameworkDigest(changed));
  view.unmount();
});

it('lässt den vorbelegten Offset dem eingegebenen Zeitpunkt folgen, bis die Person ihn ändert', async () => {
  // Gerätezeit mit Sommerzeit von April bis Oktober.
  vi.spyOn(Date.prototype, 'getTimezoneOffset').mockImplementation(function (this: Date) { return this.getMonth() >= 3 && this.getMonth() <= 9 ? -120 : -60; });
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  expect(reviews.getByLabelText('Offset zu UTC')).toHaveValue('+01:00');
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  await act(() => view.router.navigate(buildScopeFoundationsUrl(scope.scopeId)));
  await openEditor();
  // Nach dem Routenwechsel folgt der unveränderte Offset weiter dem Zeitpunkt.
  const back = section('Überprüfungen');
  set(back, 'Zeitpunkt der Prüfung', '2026-07-01T00:30');
  expect(back.getByLabelText('Offset zu UTC')).toHaveValue('+02:00');
  set(back, 'Offset zu UTC', 'Z');
  // Ein Rendern zwischen Offsetwahl und Zeitpunktänderung, hier durch eine abgelehnte Eingabe, setzt die Wahl nicht zurück.
  fireEvent.click(back.getByRole('button', { name: 'Prüfbeleg speichern' }));
  expect(back.getByRole('alert')).toBeVisible();
  set(back, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  expect(back.getByLabelText('Offset zu UTC')).toHaveValue('Z');
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  await act(() => view.router.navigate(buildScopeFoundationsUrl(scope.scopeId)));
  await openEditor();
  const reviewsAgain = section('Überprüfungen');
  set(reviewsAgain, 'Zeitpunkt der Prüfung', '2026-07-01T00:30');
  expect(reviewsAgain.getByLabelText('Offset zu UTC')).toHaveValue('Z');
  view.unmount();
});

it('beendet eine Löschbestätigung bei einem Konflikt und gibt mit einer Konfliktmeldung nur den dazu gelesenen Stand frei', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const change = (description: string) => ({
    changeId: crypto.randomUUID(), occurredAt: '2027-03-01T08:00:00+01:00', type: 'planned-material-change' as const, description,
    source: { label: 'Projektauftrag' }, responsibility: { role: 'Projektleitung', party: 'IT-Betrieb' },
  });
  const signal = () => { const channel = new BroadcastChannel('gspp-workspace-change'); channel.postMessage('anderer-tab'); channel.close(); };
  let latest = await readStore(store => store.addRiskRecord(scope.scopeId, scope.savedAt, { change: change('Erster') }));
  const elsewhere = async (description: string) => { latest = await readStore(store => store.addRiskRecord(scope.scopeId, latest.savedAt, { change: change(description) })); };
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const changes = section('Wesentliche Änderungen');
  fireEvent.click(await changes.findByRole('button', { name: /^Geplante wesentliche Änderung .* entfernen$/ }, WAIT));
  await elsewhere('Zweiter');
  fireEvent.click(changes.getByRole('button', { name: 'Entfernen bestätigen' }));
  await waitFor(() => expect(changes.getByRole('alert')).toHaveTextContent('Nichts entfernt'), WAIT);
  expect(changes.queryByRole('button', { name: 'Entfernen bestätigen' })).toBeNull();

  const reviews = section('Überprüfungen');
  signal();
  expect(await changes.findByText('Zweiter', {}, WAIT)).toBeVisible();
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  set(reviews, 'Zeitpunkt der Prüfung', '2026-11-01T00:30');
  set(reviews, 'Rolle', 'ISB');
  set(reviews, 'Zuständige Stelle', 'Stabsstelle');
  set(reviews, 'Beschreibung', 'keine neuen Risiken identifiziert');
  const save = () => fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  await elsewhere('Dritter');
  save();
  await waitFor(() => expect(reviews.getByRole('alert')).toHaveTextContent('zwischenzeitlich geändert'), WAIT);
  signal();
  expect(await changes.findByText('Dritter', {}, WAIT)).toBeVisible();
  await elsewhere('Vierter');
  signal();
  expect(await changes.findByText('Vierter', {}, WAIT)).toBeVisible();
  // Die Meldung galt dem dritten Anlass, nicht dem vierten: Das erneute Absenden wird noch einmal abgewiesen.
  const before = reviews.getByRole('alert');
  before.blur();
  save();
  await waitFor(() => expect(reviews.getByRole('alert')).toHaveFocus(), WAIT);
  expect((await readStore(store => store.listScopes()))[0].riskReviews ?? []).toEqual([]);
  save();
  expect(await reviews.findByText(/^Gesamtprüfung vom/, {}, WAIT)).toBeVisible();
  view.unmount();
});

it('ordnet jedem abgelehnten Feld beider Formulare seinen Fehlertext zu und nimmt ihn mit der Eingabe zurück', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();

  const changes = section('Wesentliche Änderungen');
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass erfassen' }));
  fireEvent.click(changes.getByRole('button', { name: 'Änderungsanlass speichern' }));
  for (const label of ['Art', 'Zeitpunkt (geplant oder eingetreten)', 'Beschreibung', 'Quelle', 'Rolle', 'Zuständige Stelle']) {
    expect(changes.getByLabelText(label)).toBeInvalid();
    expect(changes.getByLabelText(label)).toHaveAccessibleDescription('Angabe fehlt.');
  }
  for (const label of ['Offset zu UTC', 'Version', 'Datum']) expect(changes.getByLabelText(label)).toBeValid();
  set(changes, 'Art', 'planned-material-change');
  expect(changes.getByLabelText('Art')).toBeValid();
  expect(changes.getByLabelText('Quelle')).toBeInvalid();

  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  set(reviews, 'Offset zu UTC', '+99:99');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  expect(reviews.getByLabelText('Offset zu UTC')).toBeInvalid();
  expect(reviews.getByLabelText('Offset zu UTC')).toHaveAccessibleDescription(/^Kein gültiger Offset\. Z oder/);
  expect(reviews.getByLabelText('Beschreibung')).toHaveAccessibleDescription(/^Angabe fehlt\. Alle Phasen/);
  expect(reviews.getByRole('alert')).toHaveFocus();
  view.unmount();
});

it('erkennt einen ausgewählten Änderungsanlass auch in anderer UUID-Schreibweise wieder', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const change = { changeId: 'abcdef00-0000-4000-8000-000000000000', occurredAt: '2027-03-01T08:00:00+01:00', type: 'planned-material-change' as const, description: 'Umzug',
    source: { label: 'Projektauftrag' }, responsibility: { role: 'Projektleitung', party: 'IT-Betrieb' } };
  const added = await readStore(store => store.addRiskRecord(scope.scopeId, scope.savedAt, { change }));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  fireEvent.click(reviews.getByRole('checkbox', { name: /Umzug$/ }));

  const removed = await readStore(store => store.removeRiskRecord(scope.scopeId, added.savedAt, 'change', change.changeId));
  await readStore(store => store.addRiskRecord(scope.scopeId, removed.savedAt, { change: { ...change, changeId: change.changeId.toUpperCase(), description: 'Umzug neu gelesen' } }));
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer-tab');
  channel.close();
  expect(await reviews.findByRole('checkbox', { name: /Umzug neu gelesen$/ }, WAIT)).toBeChecked();
  expect(reviews.queryByRole('checkbox', { name: 'Ausgewählt, nicht mehr erfasst' })).toBeNull();
  view.unmount();
});

/** Speichert einen Änderungsanlass, verlässt währenddessen die Ansicht und öffnet sie wieder; `finish` lässt den Schreibvorgang enden und wartet seinen Ausgang ab. */
async function leaveWhileSaving(meanwhile?: (scope: WorkspaceScope, write: WorkspaceStore['addRiskRecord'], finish: () => Promise<void>) => Promise<unknown>) {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const changes = () => section('Wesentliche Änderungen');
  fireEvent.click(changes().getByRole('button', { name: 'Änderungsanlass erfassen' }));
  for (const [label, value] of [['Art', 'planned-material-change'], ['Zeitpunkt (geplant oder eingetreten)', '2027-03-01T08:00'], ['Beschreibung', 'Umzug'], ['Quelle', 'Auftrag'], ['Rolle', 'ISB'], ['Zuständige Stelle', 'IT']]) set(changes(), label, value);
  const write = WorkspaceStore.prototype.addRiskRecord;
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const spy = vi.spyOn(WorkspaceStore.prototype, 'addRiskRecord').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return write.apply(this, args); });
  const finish = () => act(async () => { release(); await spy.mock.results[0].value; await new Promise(resolve => setTimeout(resolve, 50)); });
  fireEvent.click(changes().getByRole('button', { name: 'Änderungsanlass speichern' }));
  await act(() => view.router.navigate(buildScopeUrl(scope.scopeId)));
  await meanwhile?.(scope, write, finish);
  await act(() => view.router.navigate(buildScopeFoundationsUrl(scope.scopeId)));
  await openEditor();
  return { view, changes, spy, finish };
}

it('schließt nach einem Seitenwechsel während des Speicherns das wieder geöffnete Formular und speichert genau einmal', async () => {
  const { view, changes, spy, finish } = await leaveWhileSaving();
  expect(changes().getByLabelText('Beschreibung')).toHaveValue('Umzug');
  expect(changes().getByRole('button', { name: 'Änderungsanlass speichern' })).toBeDisabled();

  await finish();
  expect(await changes().findByRole('button', { name: 'Änderungsanlass erfassen' }, WAIT)).toBeVisible();
  expect(await changes().findByText('Umzug', {}, WAIT)).toBeVisible();
  expect(spy).toHaveBeenCalledOnce();
  expect((await readStore(store => store.listScopes()))[0].riskChanges).toHaveLength(1);
  view.unmount();
});

it.each([['nach', false], ['vor', true]])('zeigt den Konflikt eines Schreibvorgangs, der %s dem erneuten Öffnen der Ansicht endet, und erhält die Eingabe', async (_, endsAway) => {
  const { view, changes, spy, finish } = await leaveWhileSaving(async (scope, write, end) => {
    await readStore(store => write.call(store, scope.scopeId, scope.savedAt, {
      change: { changeId: crypto.randomUUID(), occurredAt: '2026-11-01T00:30:00Z', type: 'occurred-material-change', description: 'Anderer Tab', source: { label: 'Auftrag' }, responsibility: { role: 'ISB', party: 'IT' } },
    }));
    if (endsAway) await end();
  });

  if (!endsAway) await finish();
  expect(await changes().findByRole('alert', {}, WAIT)).toHaveTextContent('zwischenzeitlich geändert. Nichts gespeichert.');
  expect(changes().getByLabelText('Beschreibung')).toHaveValue('Umzug');
  expect(await changes().findByText('Anderer Tab', {}, WAIT)).toBeVisible();
  fireEvent.click(changes().getByRole('button', { name: 'Änderungsanlass speichern' }));
  expect(await changes().findByRole('button', { name: 'Änderungsanlass erfassen' }, WAIT)).toBeVisible();
  expect(spy).toHaveBeenCalledTimes(2);
  expect((await readStore(store => store.listScopes()))[0].riskChanges).toHaveLength(2);
  view.unmount();
});

it('verlangt in der Lücke der Zeitumstellung eine ausdrückliche Offsetwahl und ordnet Zeitpunkte feiner als eine Millisekunde', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const change = (description: string, occurredAt: string) => ({ changeId: crypto.randomUUID(), occurredAt, type: 'planned-material-change' as const, description,
    source: { label: 'Auftrag' }, responsibility: { role: 'ISB', party: 'IT' } });
  const first = await readStore(store => store.addRiskRecord(scope.scopeId, scope.savedAt, { change: change('Später', '2026-11-01T00:30:00.10000000000000000002Z') }));
  await readStore(store => store.addRiskRecord(scope.scopeId, first.savedAt, { change: change('Früher', '2026-11-01T00:30:00.10000000000000000001Z') }));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEditor();
  const changes = section('Wesentliche Änderungen');
  expect((await changes.findAllByText(/^(Früher|Später)$/, {}, WAIT)).map(node => node.textContent)).toEqual(['Früher', 'Später']);

  const reviews = section('Überprüfungen');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg erfassen' }));
  // Das Gerät verschiebt die nicht vorhandene Ortszeit 02:30 auf 03:30.
  const hours = vi.spyOn(Date.prototype, 'getHours').mockReturnValue(3);
  set(reviews, 'Zeitpunkt der Prüfung', '2026-03-29T02:30');
  expect(reviews.getByLabelText('Offset zu UTC')).toHaveValue('');
  fireEvent.click(reviews.getByRole('button', { name: 'Prüfbeleg speichern' }));
  expect(reviews.getByLabelText('Offset zu UTC')).toHaveAccessibleDescription(/^Angabe fehlt\./);
  // Der Fehler bleibt, solange die Vorbelegung in der Lücke leer ist, und endet mit einem vorbelegten Offset.
  set(reviews, 'Zeitpunkt der Prüfung', '2026-03-29T02:45');
  expect(reviews.getByLabelText('Offset zu UTC')).toBeInvalid();
  set(reviews, 'Zeitpunkt der Prüfung', '2026-03-29T03:30');
  expect(reviews.getByLabelText('Offset zu UTC')).not.toHaveValue('');
  expect(reviews.getByLabelText('Offset zu UTC')).toBeValid();
  hours.mockRestore();
  // Ein übersprungener Kalendertag verschiebt nur das Datum, nicht die Uhrzeit.
  const date = vi.spyOn(Date.prototype, 'getDate').mockReturnValue(31);
  set(reviews, 'Zeitpunkt der Prüfung', '2011-12-30T12:00');
  expect(reviews.getByLabelText('Offset zu UTC')).toHaveValue('');
  date.mockRestore();
  view.unmount();
});
