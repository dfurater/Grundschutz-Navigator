import 'fake-indexeddb/auto';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeLocks } from '@/test/fakeLocks';
import { buildScopeFoundationsUrl, buildScopeUrl } from '@/app/routes';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceResult, WorkspaceScope } from '@/domain/workspaceModel';
import { makeSchemaValidOscalDocument } from '@/test/fixtures/oscalSchemaFixtures';
import { SCOPE, fail, fakePort, ok } from '@/test/fakeWorkspacePort';
import { main, openPick } from '@/test/evidencePickFixture';
import { renderWorkspaceArea, renderWorkspaceWithPort } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/reviewTrailFixtures')).importGateMock());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/reviewTrailFixtures')).reviewTrailWorkMock());
vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));

beforeEach(installFakeLocks);
afterEach(async () => { await resetWorkspace(); });

const LOCATOR = 'DMS / ISMS / Leitlinie / v1.3';
const ids = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const common = {
  source: { label: 'Informationssicherheitsleitlinie', version: 'v1.3', issuedAt: '2026-09-15' },
  responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
  evidenceIds: [], conflictsWith: [], supersedes: [],
} as const;
const POLICY = {
  ...common, itemId: ids(1), category: 'policy',
  details: { objectives: 'Ziele', strategy: 'Strategie', securityOrganization: 'Organisation', managementCommitment: 'Verpflichtung', communication: 'Intranet' },
} satisfies ScopeContextItem;
const ROLE = {
  ...common, itemId: ids(2), category: 'roles',
  details: { role: 'ISB', duties: 'Aufgaben', authority: 'Befugnisse', qualification: 'Zertifikat', substitution: 'Stellvertretung', conflictHandling: 'Trennung', interfaces: 'IT-Betrieb' },
} satisfies ScopeContextItem;
const COMMUNICATION = {
  ...common, itemId: ids(3), category: 'communication',
  details: { who: 'ISB', when: 'Quartal', withWhom: 'Leitung', channel: 'Bericht', securityProjectInvolvement: 'Projektstart' },
} satisfies ScopeContextItem;
const DOCUMENT_CONTROL = {
  ...common, itemId: ids(4), category: 'document-control',
  details: { ownership: 'ISB', classification: 'intern', versioning: 'SemVer', publication: 'Intranet', storage: 'DMS', retentionAndDisposal: '10 Jahre' },
} satisfies ScopeContextItem;

const panel = (name: string) => within(main().getByRole('region', { name }));
const change = (label: string, value: string) => fireEvent.change(main().getByLabelText(label), { target: { value } });
const done = <T,>(value: T): WorkspaceResult<T> => ({ ok: true, value });

it('erfasst die Leitlinie mit externem Fundort, zeigt sie in der Kategoriezeile ohne Leitungsfreigabe und erhält sie nach Reload', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const network = vi.spyOn(globalThis, 'fetch');
  const first = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const erfassen = await main().findByRole('button', { name: 'Leitlinie erfassen' });
  expect(panel('Leitlinie').getByText('Fehlt')).toBeVisible();
  await waitFor(() => expect(erfassen).toBeEnabled());
  fireEvent.click(erfassen);
  expect(main().getByRole('heading', { name: 'Leitlinie erfassen' })).toHaveFocus();
  change('Ziele', 'Verfügbarkeit des Netzbetriebs');
  change('Strategie', 'Grundschutz++');
  change('Sicherheitsorganisation', 'ISB mit Stab');
  change('Verpflichtung der Leitung', 'Geschäftsführung trägt die Leitlinie');
  change('Bekanntgabe', 'Intranet und Unterweisung');
  change('Quelle', 'Informationssicherheitsleitlinie v1.3');
  change('Datum', '2026-09-15');
  change('Rolle', 'ISB');
  change('Zuständige Stelle', 'Sicherheitsorganisation');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitlinie bearbeiten' })).toHaveFocus());

  fireEvent.click(main().getByRole('button', { name: 'Leitlinie bearbeiten' }));
  const pick = await openPick('Leitlinie: Beleg zuordnen…');
  fireEvent.click(pick.getByRole('radio', { name: 'Fundort als Text erfassen' }));
  fireEvent.change(pick.getByLabelText('Titel'), { target: { value: 'Leitlinie' } });
  fireEvent.change(pick.getByLabelText('Fundort'), { target: { value: LOCATOR } });
  fireEvent.change(pick.getByLabelText('Version'), { target: { value: 'v1.3' } });
  fireEvent.click(pick.getByRole('button', { name: 'Beleg zuordnen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitlinie: Beleg zuordnen…' })).toHaveFocus());
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));

  const expectPanel = async () => {
    const policy = within(await main().findByRole('region', { name: 'Leitlinie' }));
    expect(await policy.findByText('Extern referenziert')).toBeVisible();
    expect(policy.getByText('Informationssicherheitsleitlinie v1.3 · 15.09.2026')).toBeVisible();
    expect(policy.getByText('ISB · Sicherheitsorganisation')).toBeVisible();
    expect(policy.getByText(LOCATOR).closest('a')).toBeNull();
    expect(await policy.findByText('Freigabe nicht möglich')).toBeVisible();
    expect(main().queryByText('Freigegeben')).toBeNull();
  };
  await expectPanel();
  first.unmount();
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await expectPanel();
  expect(main().queryByRole('button', { name: 'Leitlinie erfassen' })).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it('nennt fehlende Felder der Leitlinie und bewertet mehrere Rollenzeilen einzeln', async () => {
  const policy = { ...POLICY, details: { ...POLICY.details, managementCommitment: undefined } } as ScopeContextItem;
  const open = { ...ROLE, itemId: ids(5), details: { ...ROLE.details, role: 'Datenschutz', substitution: undefined } } as ScopeContextItem;
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...SCOPE, items: [policy, ROLE, open] }]) }), buildScopeFoundationsUrl(SCOPE.scopeId));

  const leitlinie = within(await main().findByRole('region', { name: 'Leitlinie' }));
  expect(leitlinie.getByText('Offen')).toBeVisible();
  expect(leitlinie.getByText('Verpflichtung der Leitung')).toBeVisible();
  const list = within(main().getByRole('region', { name: /Alle Voraussetzungen/ }));
  expect(list.getByRole('region', { name: 'Leitlinie' })).toBeVisible();
  const rows = list.getAllByRole('button', { name: /^Rollen: Eintrag \d bearbeiten$/ }).map(button => within(button.closest('li')!));
  expect(rows).toHaveLength(2);
  expect(rows[0].getByText('Erfasst')).toBeVisible();
  expect(rows[0].queryByText(/Offene Angaben/)).toBeNull();
  expect(rows[1].getByText('Offen')).toBeVisible();
  expect(rows[1].getByText('Offene Angaben: Vertretung')).toBeVisible();
  expect(list.getByRole('button', { name: 'Rollen: Eintrag hinzufügen' })).toBeVisible();
});

it('bietet bei vorhandener Leitlinie, Kommunikation und Dokumentenlenkung keinen zweiten Eintrag an und zählt vier Kategorien', async () => {
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [POLICY, ROLE, COMMUNICATION, DOCUMENT_CONTROL] }]),
  }), buildScopeUrl(SCOPE.scopeId));
  const card = within(await main().findByRole('region', { name: 'Gemeinsame Grundlagen' }));
  expect(card.getByText('4 von 8 erfasst')).toBeVisible();
  fireEvent.click(card.getByRole('link', { name: 'Grundlagen öffnen' }));

  await main().findByRole('region', { name: 'Leitlinie' });
  expect(main().getByText('4 von 8 erfasst')).toBeVisible();
  for (const name of ['Leitlinie erfassen', 'Dokumentenlenkung erfassen', 'Kommunikation: Eintrag hinzufügen']) {
    expect(main().queryByRole('button', { name })).toBeNull();
  }
  expect(main().getByRole('button', { name: 'Leitlinie bearbeiten' })).toBeVisible();
  expect(main().getByRole('button', { name: 'Kommunikation: Eintrag 1 bearbeiten' })).toBeVisible();
  expect(main().queryByText('Freigegeben')).toBeNull();
});

it('meldet einen abgelehnten Schreibversuch ohne Inhalte und behält die Eingabe', async () => {
  const saveScopeItem = vi.fn(() => fail('WORKSPACE_SCOPE_INVALID'));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([SCOPE]), saveScopeItem }), buildScopeFoundationsUrl(SCOPE.scopeId));
  const add = await main().findByRole('button', { name: 'Kommunikation: Eintrag hinzufügen' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  change('Wer', 'GEHEIM-WER');
  change('Kanal', 'Rundschreiben');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  const alert = await main().findByText('Lokal speichern fehlgeschlagen. Die Eingabe bleibt erhalten.');
  expect(alert).toHaveAttribute('role', 'alert');
  expect(alert).toHaveFocus();
  expect(alert).not.toHaveTextContent('GEHEIM');
  expect(main().getByLabelText('Wer')).toHaveValue('GEHEIM-WER');
  expect(saveScopeItem).toHaveBeenCalledTimes(1);
});

it('zeigt die Dokumentenlenkung nach Änderung des Belegdokuments als überholt und öffnet die Belegauswahl', async () => {
  const profile = (title: string, lastModified: string, version: string) => {
    const source = makeSchemaValidOscalDocument('profile', '1.2.2');
    const metadata = (source.profile as { metadata: Record<string, unknown> }).metadata;
    Object.assign(metadata, { title, version, 'last-modified': lastModified });
    return { source, context: { trustClass: 'class-2-local-user' as const }, rootType: 'profile' as const, oscalVersion: '1.2.2' as const };
  };
  const seeded = await readStore(async store => {
    const created = await store.createScope('Netzbetrieb');
    if (!created.ok) return created;
    const verbund = await store.createVerbund('VA', created.value);
    if (!verbund.ok) return verbund;
    const document = await store.addDocument(verbund.value.verbundId, profile('Verfahren', '2026-03-01T10:00:00Z', 'v1'));
    if (!document.ok) return document;
    const listed = await store.listScopes();
    if (!listed.ok) return listed;
    const scope = listed.value.find(row => row.scopeId === created.value.scopeId)!;
    const saved = await store.saveScopeItem(scope.scopeId, scope.savedAt, DOCUMENT_CONTROL);
    if (!saved.ok) return saved;
    const candidates = await store.listEvidenceCandidates(scope.scopeId);
    if (!candidates.ok) return candidates;
    const target = candidates.value.find(row => row.localId === document.value.localId)!;
    const assigned = await store.addScopeEvidence(scope.scopeId, { savedAt: saved.value.savedAt, target: { savedAt: target.savedAt, verbundSavedAt: target.verbundSavedAt } },
      DOCUMENT_CONTROL.itemId, { title: 'Verfahren', sourceVersion: 'v1', target: { kind: 'local-document', localId: document.value.localId } });
    return assigned.ok ? done<{ scope: WorkspaceScope; document: typeof document.value }>({ scope: assigned.value, document: document.value }) : assigned;
  });
  await readStore(store => store.saveDocument(seeded.document.localId, seeded.document.savedAt, null, profile('Verfahren', '2026-10-20T10:00:00Z', 'v2')));

  renderWorkspaceArea(buildScopeFoundationsUrl(seeded.scope.scopeId));
  const lenkung = within(await main().findByRole('region', { name: 'Dokumentenlenkung' }));
  // Statuszeile und Belegzeile tragen „Überholt“, unabhängig von der Zeile „Aktuelle Quelle“.
  expect(await lenkung.findAllByText('Überholt')).toHaveLength(2);
  const belegzeile = lenkung.getByText('Zugeordneter Beleg').nextElementSibling;
  expect(belegzeile).toHaveTextContent(/Verfahren · v1 · profile · Version v1 · Stand/);
  expect(within(belegzeile as HTMLElement).getByText('Überholt')).toBeVisible();
  expect(lenkung.getByText('Aktuelle Quelle').nextElementSibling).toHaveTextContent(/Verfahren · profile · Version v2 · Stand/);
  const trigger = lenkung.getByRole('button', { name: 'Beleg neu zuordnen…' });
  await waitFor(() => expect(trigger).toBeEnabled());
  const pick = await openPick('Beleg neu zuordnen…', 'Beleg neu zuordnen');
  expect(within(pick.getByRole('region', { name: 'Wird ersetzt' })).getByText(/Verfahren/)).toBeVisible();
  expect(await pick.findByText('VA')).toBeVisible();
  fireEvent.click(pick.getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Beleg neu zuordnen…' })).toHaveFocus());

  // Die Neuzuordnung ersetzt den überholten Beleg durch den aktuellen Stand.
  const again = await openPick('Beleg neu zuordnen…', 'Beleg neu zuordnen');
  fireEvent.click(await again.findByRole('radio', { name: /Verfahren/ }));
  fireEvent.change(again.getByLabelText('Version'), { target: { value: 'v2' } });
  fireEvent.click(again.getByRole('button', { name: 'Beleg ersetzen' }));
  await waitFor(() => expect(within(main().getByRole('region', { name: 'Dokumentenlenkung' })).queryByText('Überholt')).toBeNull());
  const after = within(main().getByRole('region', { name: 'Dokumentenlenkung' }));
  expect(await after.findByText('Erfasst')).toBeVisible();
  expect(after.getAllByText('Zugeordneter Beleg')).toHaveLength(1);
  expect(after.getByText('Zugeordneter Beleg').nextElementSibling).toHaveTextContent(/Verfahren · v2 · Verfahren · profile · Version v2/);
  expect(main().getByRole('button', { name: 'Beleg neu zuordnen…' })).toHaveFocus();
});

it('zeigt die Kategoriezeilen bei Schreibsperre lesbar ohne Bearbeitung', async () => {
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, items: [POLICY, DOCUMENT_CONTROL] }]),
    schemaStatus: () => ok('newer'),
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  const leitlinie = within(await main().findByRole('region', { name: 'Leitlinie' }));
  expect(leitlinie.getByText('Informationssicherheitsleitlinie · v1.3 · 15.09.2026')).toBeVisible();
  expect(panel('Dokumentenlenkung').getByText('Beleg fehlt')).toBeVisible();
  expect(main().queryByRole('button', { name: /bearbeiten|erfassen|zuordnen|hinzufügen/i })).toBeNull();
});

it.each(['WORKSPACE_SAVE_CONFLICT', 'WORKSPACE_STORAGE_FAILED'] as const)('behält den Entwurf der Leitlinie bei %s und speichert beim Abbruch nichts', async code => {
  const saveScopeItem = vi.fn(() => fail(code));
  renderWorkspaceWithPort(fakePort({ listScopes: () => ok([{ ...SCOPE, items: [POLICY] }]), saveScopeItem }), buildScopeFoundationsUrl(SCOPE.scopeId));
  const edit = await main().findByRole('button', { name: 'Leitlinie bearbeiten' });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  change('Strategie', 'Neue Strategie');
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/Die Eingabe bleibt erhalten\./)).toHaveFocus();
  expect(main().getByLabelText('Strategie')).toHaveValue('Neue Strategie');
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitlinie bearbeiten' })).toHaveFocus());
  expect(saveScopeItem).toHaveBeenCalledTimes(1);
});

it('zeigt in der Kategoriezeile jeden zugeordneten Beleg und verwaiste Referenzen auch bei Schreibsperre', async () => {
  const orphan = ids(9);
  const evidence = { evidenceId: ids(8), title: 'Leitlinie', sourceVersion: 'v1.3', recordedAt: '2026-11-14T00:00:00.000Z', target: { kind: 'external', locator: LOCATOR } } as const;
  renderWorkspaceWithPort(fakePort({
    listScopes: () => ok([{ ...SCOPE, evidence: [evidence], items: [{ ...POLICY, evidenceIds: [evidence.evidenceId, orphan] }] }]),
    schemaStatus: () => ok('newer'),
  }), buildScopeFoundationsUrl(SCOPE.scopeId));
  const leitlinie = within(await main().findByRole('region', { name: 'Leitlinie' }));
  expect(leitlinie.getByText('Nicht auflösbar')).toBeVisible();
  expect(leitlinie.getByText('Leitlinie · v1.3')).toBeVisible();
  expect(leitlinie.getByText(LOCATOR)).toBeVisible();
  expect(leitlinie.getByText('Verwaiste Referenz').nextElementSibling).toHaveTextContent(orphan);
});

it('kennzeichnet einen Widerspruch und ersetzt eine Leitlinie ohne Übernahme von Kennzeichnung und Frist', async () => {
  const created = await readStore(store => store.createScope('Leitstelle'));
  const saved = await readStore(store => store.saveScopeItem(created.scopeId, created.savedAt, { ...POLICY, reviewDueAt: '2020-01-01' }));
  await readStore(store => store.saveScopeItem(created.scopeId, saved.savedAt, ROLE));
  renderWorkspaceArea(buildScopeFoundationsUrl(created.scopeId));
  const click = (name: string) => fireEvent.click(main().getByRole('button', { name }));
  fireEvent.click(await main().findByRole('button', { name: 'Leitlinie bearbeiten' }));
  click('Widerspruch kennzeichnen…');
  expect(main().getByRole('heading', { name: 'Widerspruch kennzeichnen' })).toHaveFocus();
  fireEvent.click(main().getByRole('radio', { name: /Rollen/ }));
  click('Widerspruch kennzeichnen');
  await waitFor(() => expect(main().getByRole('button', { name: 'Widerspruch kennzeichnen…' })).toHaveFocus());
  click('Abbrechen');
  expect(main().getByText(/0 von 8 erfasst · 1 Widerspruch/)).toBeVisible();
  expect(panel('Leitlinie').getByText(/Prüffrist überschritten/)).toBeVisible();
  click('Leitlinie bearbeiten');
  click('Neue Version anlegen…');
  expect(main().getByLabelText('Prüfen bis (optional)')).toHaveValue('');
  expect(main().getByLabelText('Version')).toHaveValue('v1.3');
  change('Version', 'v1.4');
  await navigator.locks.request(`gspp-workspace-session-${crypto.randomUUID()}`, async () => {
    click('Neue Version speichern');
    expect(await main().findByText(/Schließen Sie ältere Tabs/)).toHaveFocus();
    expect(main().getByLabelText('Version')).toHaveValue('v1.4');
  });
  click('Neue Version speichern');
  fireEvent.click(await main().findByText('Frühere Versionen 1'));
  expect(main().getByText(/Ersetzt durch .*v1.4/)).toBeVisible();
  expect(main().getByText(/Frühere Kennzeichnung: Widerspruch mit Rollen/)).toBeVisible();
  expect(main().getByText('2 von 8 erfasst')).toBeVisible();
});

it('öffnet den Versionsentwurf erneut und vergleicht den geänderten Vorgänger vor der Ablösung', async () => {
  const created = await readStore(store => store.createScope('Leitstelle'));
  await readStore(store => store.saveScopeItem(created.scopeId, created.savedAt, POLICY));
  const path = buildScopeFoundationsUrl(created.scopeId);
  const { router } = renderWorkspaceArea(path);
  const click = async (name: string) => fireEvent.click(await main().findByRole('button', { name }));
  await click('Leitlinie bearbeiten');
  await click('Neue Version anlegen…');
  change('Version', 'v2');
  await act(() => router.navigate(buildScopeUrl(created.scopeId)));
  await act(() => router.navigate(path));
  await click('Leitlinie bearbeiten');
  change('Version', 'v1.5');
  await click('Speichern');
  await click('Leitlinie bearbeiten');
  await click('Neue Version anlegen…');
  expect(main().getByLabelText('Version')).toHaveValue('v2');
  await click('Neue Version speichern');
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' });
  expect(await within(panel).findByText(/v1.5/)).toBeVisible();
  await click('Als Vergleichsstand übernehmen');
  await click('Neue Version speichern');
  await main().findByText('Frühere Versionen 1');
  const rows = (await readStore(store => store.listScopes()))[0].items;
  expect(rows[1]).toMatchObject({ supersedes: [POLICY.itemId], source: { version: 'v2' } });
});

it('aktualisiert Prüffrist und Zählstand um lokale Mitternacht', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 59));
    const scope = { ...SCOPE, items: [{ ...POLICY, reviewDueAt: '2026-12-17' }] };
    renderWorkspaceWithPort(fakePort({ listScopes: () => ok([scope]) }), buildScopeFoundationsUrl(scope.scopeId));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(main().getByText(/Stand 17.12.2026/)).toBeVisible();
    expect(main().getByText('1 von 8 erfasst')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(main().getByText(/Stand 18.12.2026/)).toBeVisible();
    expect(main().getByText('0 von 8 erfasst')).toBeVisible();
    expect(main().getByText(/Prüffrist überschritten/)).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
