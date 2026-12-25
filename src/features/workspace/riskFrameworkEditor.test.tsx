import 'fake-indexeddb/auto';
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeLocks } from '@/test/fakeLocks';
import { buildScopeFoundationsUrl } from '@/app/routes';
import { RISK_FRAMEWORK_SLOTS, emptyRiskFramework, type RiskFramework, type RiskFrameworkSlot } from '@/domain/riskFramework';
import { hasRiskFramework, type ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { mainLandmark, renderWorkspaceArea } from '@/test/renderWorkspaceArea';
import { SENTINEL, readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
vi.mock('@/adapters/workspaceBackup', async () => (await import('@/test/workspaceNodeWorkers')).inProcessBackupParser());

const WAIT = { timeout: 4000 };
const main = () => within(mainLandmark());
const slotSection = (title: string) => main().getByRole('heading', { name: title, level: 2 }).closest('section') as HTMLElement;
const row = () => main().getByRole('heading', { name: 'Leitungsvorgaben', level: 3 }).parentElement as HTMLElement;

beforeEach(installFakeLocks);
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

async function openCreate() {
  const button = await main().findByRole('button', { name: 'Risikorahmen erfassen' }, WAIT);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(main().getByRole('heading', { name: 'Risikorahmen erfassen' })).toHaveFocus();
}

function fillSlot(title: string, extra: Record<string, string> = {}) {
  const section = within(slotSection(title));
  const set = (label: string, value: string) => fireEvent.change(section.getByLabelText(label), { target: { value } });
  set('Inhalt', `${title} ${SENTINEL}`);
  set('Quelle', 'Risikomanagement-Richtlinie v2');
  set('Datum', '2026-10-01');
  set('Rolle', 'ISB');
  set('Zuständige Stelle', 'Sicherheitsorganisation');
  for (const [label, value] of Object.entries(extra)) set(label, value);
}

it('legt den Rahmen an, nennt offene Slots mit Feld, lehnt einen gemischten Bezugszeitraum ab und speichert ohne Rahmentext in URL und Titel', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  expect(main().queryByText(/^Rahmenautorisierung/)).toBeNull();
  expect(main().getAllByText('Fehlt').filter(chip => chip.closest('[hidden]') === null)).toHaveLength(RISK_FRAMEWORK_SLOTS.length + 1);

  fillSlot('Risikokriterien', { 'Bezugszeitraum der Eintrittshäufigkeit': 'P1Y6M' });
  expect(within(slotSection('Risikokriterien')).getByText(/^Ungültig\./)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByRole('alert')).toHaveTextContent('Der Bezugszeitraum ist ungültig.');
  expect(main().getByRole('alert')).toHaveFocus();
  expect((await readStore(store => store.listScopes()))[0].items).toEqual([]);

  fireEvent.change(within(slotSection('Risikokriterien')).getByLabelText('Bezugszeitraum der Eintrittshäufigkeit'), { target: { value: 'P1Y' } });
  // Die Korrektur beendet den Zeitraumhinweis.
  expect(main().queryByRole('alert')).toBeNull();
  fillSlot('Verfahren zur Risikobehandlung');
  expect(within(slotSection('Verfahren zur Risikobehandlung')).getByText('Offene Angaben: Verankerung, Verfahrensbeleg')).toBeVisible();
  expect(main().getByText(/Offene Angaben: Verfahren zur Risikoidentifikation und -bewertung: nicht erfasst/)).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  // Der Auslöser „Risikorahmen erfassen“ entfällt mit dem Speichern; der Fokus geht an die Seitenüberschrift.
  await waitFor(() => expect(main().getByRole('heading', { name: 'Gemeinsame Grundlagen', level: 1 })).toHaveFocus(), WAIT);
  const trigger = () => main().getByRole('button', { name: 'Risikorahmen bearbeiten' });
  expect(JSON.stringify(view.router.state.location) + document.title).not.toContain(SENTINEL);

  const [stored] = (await readStore(store => store.listScopes()))[0].items;
  expect(hasRiskFramework(stored) && stored.details.riskFramework.criteria?.referencePeriod).toBe('P1Y');
  const approval = within(row()).getByRole('region', { name: 'Leitungsfreigabe · Institutioneller Risikorahmen' });
  expect(await within(approval).findByText('Freigabe nicht möglich')).toBeVisible();
  expect(within(row()).getByText(/Verfahren zur Risikobehandlung: Verankerung/)).toBeVisible();
  expect(main().queryByRole('button', { name: 'Risikorahmen erfassen' })).toBeNull();

  fireEvent.click(trigger());
  expect(main().getByRole('heading', { name: 'Risikorahmen bearbeiten' })).toHaveFocus();
  expect(within(slotSection('Risikokriterien')).getByLabelText('Bezugszeitraum der Eintrittshäufigkeit')).toHaveValue('P1Y');
  fireEvent.click(main().getByRole('button', { name: 'Abbrechen' }));
  await waitFor(() => expect(trigger()).toHaveFocus(), WAIT);
  view.unmount();
});

it('meldet eine konkurrierende Änderung als Konflikt und behält die Eingabe', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  fillSlot('Risikoappetit');
  const current = (await readStore(store => store.listScopes()))[0];
  await readStore(store => store.renameScope(current.scopeId, 'Netzbetrieb neu', current.savedAt));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/^Der Anwendungsbereich wurde zwischenzeitlich geändert\. Die Eingabe bleibt erhalten\./, {}, WAIT)).toHaveFocus();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Risikoappetit ${SENTINEL}`);
  expect(main().getByRole('button', { name: 'Speichern' })).toBeDisabled();
  const accept = await main().findByRole('button', { name: 'Als Vergleichsstand übernehmen' }, WAIT);
  expect(main().getByText('Der neue Rahmen ist noch offen.')).toBeVisible();
  fireEvent.click(accept);
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const [stored] = (await readStore(store => store.listScopes()))[0].items;
  expect(hasRiskFramework(stored) && stored.details.riskFramework.appetite?.content).toBe(`Risikoappetit ${SENTINEL}`);
  view.unmount();
});

function storedSlot(extra: Partial<RiskFrameworkSlot> = {}): RiskFrameworkSlot {
  return { content: 'Gespeicherter Inhalt', source: { label: 'Richtlinie', issuedAt: '2026-10-01' }, responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' }, evidenceIds: [], ...extra };
}

function frameworkInput(itemId: string, riskFramework: RiskFramework): ScopeContextItem {
  return { itemId, category: 'leadership-input', details: { purpose: 'other', riskFramework }, evidenceIds: [], conflictsWith: [], supersedes: [] } as ScopeContextItem;
}

/** Bereich mit vollständigem Rahmen; beide Verfahrensslots tragen je einen externen Verfahrensbeleg. */
async function completeStoredFramework(): Promise<{ scope: WorkspaceScope; itemId: string }> {
  const itemId = crypto.randomUUID();
  const created = await readStore(store => store.createScope('Netzbetrieb'));
  let scope = await readStore(store => store.saveRiskFramework(created.scopeId, created.savedAt, frameworkInput(itemId, emptyRiskFramework())));
  for (const title of ['Verfahren Bewertung', 'Verfahren Behandlung']) {
    const before = scope;
    scope = await readStore(store => store.addScopeEvidence(before.scopeId, { savedAt: before.savedAt }, itemId, {
      title, sourceVersion: 'v2', target: { kind: 'external', locator: 'DMS / ISMS' },
    }));
  }
  const [first, second] = scope.items.find(hasRiskFramework)!.evidenceIds;
  const framework: RiskFramework = {
    identificationAssessmentProcedure: storedSlot({ anchoring: 'Leitungsbeschluss', evidenceIds: [first] }),
    treatmentProcedure: storedSlot({ anchoring: 'Leitungsbeschluss', evidenceIds: [second] }),
    roles: storedSlot(), criteria: storedSlot({ referencePeriod: 'P1Y' }), appetite: storedSlot(), acceptanceCriteria: storedSlot(), identificationBasis: storedSlot(),
  };
  const last = scope;
  scope = await readStore(store => store.saveRiskFramework(last.scopeId, last.savedAt, frameworkInput(itemId, framework)));
  return { scope, itemId };
}

async function openEdit() {
  const button = await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

it('führt einen entzogenen Verfahrensbeleg sofort im Slotzustand nach, ohne andere Eingaben zu verwerfen', async () => {
  const { scope } = await completeStoredFramework();
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const procedure = () => within(slotSection('Verfahren zur Risikobehandlung'));
  expect(procedure().queryByText(/^Offene Angaben/)).toBeNull();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Neuer Appetit ${SENTINEL}` } });
  const unassign = main().getByRole('button', { name: 'Verfahren Behandlung: Zuordnung aufheben' });
  await waitFor(() => expect(unassign).toBeEnabled(), WAIT);
  fireEvent.click(unassign);
  expect(await procedure().findByText('Offene Angaben: Verfahrensbeleg', {}, WAIT)).toBeVisible();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Neuer Appetit ${SENTINEL}`);
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const stored = (await readStore(store => store.listScopes()))[0].items.find(hasRiskFramework)!;
  expect(stored.details.riskFramework.treatmentProcedure?.evidenceIds).toEqual([]);
  expect(stored.details.riskFramework.appetite?.content).toBe(`Neuer Appetit ${SENTINEL}`);
  view.unmount();
});

it('zeigt nach einem Konflikt den aktuellen Rahmen neben der eigenen Eingabe', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Eigener Appetit ${SENTINEL}` } });
  const current = (await readStore(store => store.listScopes()))[0];
  const framework = current.items.find(hasRiskFramework)!.details.riskFramework;
  await readStore(store => store.saveRiskFramework(current.scopeId, current.savedAt, frameworkInput(itemId, { ...framework, roles: storedSlot({ content: 'Rollen aus anderem Tab' }) })));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/^Der Anwendungsbereich wurde zwischenzeitlich geändert\./, {}, WAIT)).toHaveFocus();
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(await within(panel).findByText('Inhalt: Rollen aus anderem Tab · Quelle: Richtlinie, 01.10.2026 · Zuständigkeit: ISB, Sicherheitsorganisation · Belege: keine', {}, WAIT)).toBeVisible();
  // Slotbelege erscheinen mit Titel, damit ein Belegwechsel in einem anderen Tab erkennbar ist.
  expect(within(panel).getByText(/Verankerung: Leitungsbeschluss · .* · Belege: Verfahren Behandlung$/)).toBeVisible();
  expect(within(panel).getByRole('button', { name: 'Als Vergleichsstand übernehmen' })).toBeEnabled();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Eigener Appetit ${SENTINEL}`);
  view.unmount();
});

it('zeigt bei einem neuen Rahmen den inzwischen in einem anderen Tab angelegten Rahmen und bietet keine Übernahme an', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  fillSlot('Risikoappetit');
  const current = (await readStore(store => store.listScopes()))[0];
  await readStore(store => store.saveRiskFramework(current.scopeId, current.savedAt, frameworkInput(crypto.randomUUID(), {
    ...emptyRiskFramework(), roles: storedSlot({ content: 'Rollen aus anderem Tab', source: { label: 'Rollenkonzept', version: 'v3' } }),
  })));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  expect(await main().findByText(/^Der Anwendungsbereich wurde zwischenzeitlich geändert\./, {}, WAIT)).toHaveFocus();
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(await within(panel).findByText(/Inhalt: Rollen aus anderem Tab · Quelle: Rollenkonzept, v3 · Zuständigkeit: ISB, Sicherheitsorganisation/, {}, WAIT)).toBeVisible();
  expect(within(panel).getByText(/Im Anwendungsbereich ist inzwischen ein Risikorahmen angelegt\./)).toBeVisible();
  expect(within(panel).queryByRole('button', { name: 'Als Vergleichsstand übernehmen' })).toBeNull();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Risikoappetit ${SENTINEL}`);
  expect((await readStore(store => store.listScopes()))[0].items.filter(hasRiskFramework)).toHaveLength(1);
  view.unmount();
});

it('überträgt die Eingabe eines neuen Rahmens in den inzwischen angelegten Rahmen, ohne zu speichern', async () => {
  const scope = await readStore(store => store.createScope('Netzbetrieb'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openCreate();
  fillSlot('Risikoappetit');
  fireEvent.change(main().getByLabelText('Prüfen bis (optional)'), { target: { value: '2027-02-01' } });
  const current = (await readStore(store => store.listScopes()))[0];
  await readStore(store => store.saveRiskFramework(current.scopeId, current.savedAt, frameworkInput(crypto.randomUUID(), {
    ...emptyRiskFramework(), roles: storedSlot({ content: 'Rollen aus anderem Tab' }),
  })));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  const transfer = await main().findByRole('button', { name: 'Eingabe in vorhandenen Rahmen übertragen' }, WAIT);
  fireEvent.click(transfer);
  expect(await main().findByRole('heading', { name: 'Risikorahmen bearbeiten' }, WAIT)).toBeVisible();
  expect(within(slotSection('Risikoappetit')).getByLabelText('Inhalt')).toHaveValue(`Risikoappetit ${SENTINEL}`);
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(within(panel).getByText(/Inhalt: Rollen aus anderem Tab/)).toBeVisible();
  expect(within(panel).getByRole('button', { name: 'Als Vergleichsstand übernehmen' })).toBeEnabled();
  expect(main().getByRole('button', { name: 'Speichern' })).toBeDisabled();
  const [stored] = (await readStore(store => store.listScopes()))[0].items.filter(hasRiskFramework);
  expect(hasRiskFramework(stored) && stored.details.riskFramework.appetite).toBeNull();
  fireEvent.click(within(panel).getByRole('button', { name: 'Als Vergleichsstand übernehmen' }));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const saved = (await readStore(store => store.listScopes()))[0].items.filter(hasRiskFramework);
  expect(saved).toHaveLength(1);
  expect(saved[0].reviewDueAt).toBe('2027-02-01');
  expect(hasRiskFramework(saved[0]) && saved[0].details.riskFramework.appetite?.content).toBe(`Risikoappetit ${SENTINEL}`);
  view.unmount();
});

it('behält einen gespeicherten Zeilenumbruch in einem einzeiligen Slotfeld beim Speichern eines anderen Slots', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const framework = scope.items.find(hasRiskFramework)!.details.riskFramework;
  await readStore(store => store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkInput(itemId, {
    ...framework, roles: storedSlot({ responsibility: { role: 'ISB', party: 'Team\nNord' } }),
  })));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const party = within(slotSection('Rollen und Risikoeigentum')).getByLabelText('Zuständige Stelle');
  expect(party.tagName).toBe('TEXTAREA');
  expect(party).toHaveValue('Team\nNord');
  expect(main().getByText('Rahmenautorisierung:')).toBeVisible();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Neuer Appetit ${SENTINEL}` } });
  // Die Freigabe gilt für den gespeicherten Rahmen, nicht für die offene Eingabe.
  expect(main().getByText('Rahmenautorisierung des gespeicherten Stands:')).toBeVisible();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const stored = (await readStore(store => store.listScopes()))[0].items.find(hasRiskFramework)!;
  expect(stored.details.riskFramework.roles?.responsibility?.party).toBe('Team\nNord');
  view.unmount();
});

it('behält einen gespeicherten Wagenrücklauf in einem unveränderten Feld', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const framework = scope.items.find(hasRiskFramework)!.details.riskFramework;
  await readStore(store => store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkInput(itemId, {
    ...framework, roles: storedSlot({ responsibility: { role: 'ISB', party: 'Team\rNord' } }),
  })));
  // Der Wert kommt über ein Backup-Restore in den Bestand.
  const backup = await readStore(store => store.exportBackup());
  await readStore(async store => {
    const preview = await store.previewRestoreBackup(new TextEncoder().encode(backup));
    if (!preview.ok) return preview;
    return store.restoreBackup(preview.value);
  });
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  expect(within(slotSection('Rollen und Risikoeigentum')).getByLabelText('Zuständige Stelle').tagName).toBe('TEXTAREA');
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Neuer Appetit ${SENTINEL}` } });
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const stored = (await readStore(store => store.listScopes()))[0].items.find(hasRiskFramework)!;
  expect(stored.details.riskFramework.roles?.responsibility?.party).toBe('Team\rNord');
  view.unmount();
});

it('unterscheidet gleichnamige Belege im Konfliktvergleich und in der Auswahl und übernimmt den Wechsel ohne andere Eingaben zu verlieren', async () => {
  const { scope, itemId } = await completeStoredFramework();
  let current = scope;
  for (let index = 0; index < 2; index++) {
    const before = current;
    current = await readStore(store => store.addScopeEvidence(before.scopeId, { savedAt: before.savedAt }, itemId, {
      title: 'Verfahren', sourceVersion: 'v1', target: { kind: 'external', locator: 'DMS / ISMS' },
    }));
  }
  const [, , first, second] = current.items.find(hasRiskFramework)!.evidenceIds;
  const framework = current.items.find(hasRiskFramework)!.details.riskFramework;
  const assign = (evidenceId: string) => ({ ...framework, treatmentProcedure: { ...framework.treatmentProcedure!, evidenceIds: [evidenceId] } });
  const last = current;
  await readStore(store => store.saveRiskFramework(last.scopeId, last.savedAt, frameworkInput(itemId, assign(first))));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const procedure = () => within(slotSection('Verfahren zur Risikobehandlung'));
  expect(procedure().getByLabelText(`Verfahren (ID ${first})`)).toBeChecked();
  expect(procedure().getByLabelText(`Verfahren (ID ${second})`)).not.toBeChecked();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Eigener Appetit ${SENTINEL}` } });
  // Ein anderer Tab wechselt den Verfahrensbeleg auf den gleichnamigen zweiten Beleg.
  const now = (await readStore(store => store.listScopes()))[0];
  await readStore(store => store.saveRiskFramework(now.scopeId, now.savedAt, frameworkInput(itemId, assign(second))));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(await within(panel).findByText(new RegExp(`Belege: Verfahren \\(ID ${second}\\)$`), {}, WAIT)).toBeVisible();
  fireEvent.click(procedure().getByLabelText(`Verfahren (ID ${first})`));
  fireEvent.click(procedure().getByLabelText(`Verfahren (ID ${second})`));
  fireEvent.click(within(panel).getByRole('button', { name: 'Als Vergleichsstand übernehmen' }));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const stored = (await readStore(store => store.listScopes()))[0].items.find(hasRiskFramework)!;
  expect(stored.details.riskFramework.treatmentProcedure?.evidenceIds).toEqual([second]);
  expect(stored.details.riskFramework.appetite?.content).toBe(`Eigener Appetit ${SENTINEL}`);
  view.unmount();
});

it('benennt Belege mit gleichem sichtbarem Titel und verwaiste Referenzen in Auswahl und Konfliktvergleich eindeutig', async () => {
  const { scope, itemId } = await completeStoredFramework();
  let current = scope;
  for (const [title, locator] of [['Verfahren Behandlung', 'DMS / A'], ['Verfahren  Behandlung', 'DMS / B']]) {
    const before = current;
    current = await readStore(store => store.addScopeEvidence(before.scopeId, { savedAt: before.savedAt }, itemId, {
      title, sourceVersion: 'v1', target: { kind: 'external', locator },
    }));
  }
  const [, , first, second] = current.items.find(hasRiskFramework)!.evidenceIds;
  const framework = current.items.find(hasRiskFramework)!.details.riskFramework;
  const assign = (evidenceIds: string[]) => ({ ...framework, treatmentProcedure: { ...framework.treatmentProcedure!, evidenceIds } });
  const last = current;
  await readStore(store => store.saveRiskFramework(last.scopeId, last.savedAt, frameworkInput(itemId, assign([first]))));
  let view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const procedure = () => within(slotSection('Verfahren zur Risikobehandlung'));
  // Zusammengefasster Leerraum macht beide Titel sichtbar gleich; die ID unterscheidet sie.
  expect(procedure().getByLabelText(`Verfahren Behandlung (ID ${first})`)).toBeChecked();
  expect(procedure().getByLabelText(`Verfahren Behandlung (ID ${second})`)).not.toBeChecked();
  view.unmount();
  // Beide Indexzeilen entfallen; die Slotreferenzen bleiben verwaist und tragen ihre ID.
  for (const evidenceId of [first, second]) {
    const now = (await readStore(store => store.listScopes()))[0];
    await readStore(store => store.removeScopeEvidence(now.scopeId, now.savedAt, evidenceId, 'remove-evidence'));
  }
  view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  expect(procedure().getByLabelText(`Verwaiste Referenz (ID ${first})`)).toBeChecked();
  expect(procedure().getByLabelText(`Verwaiste Referenz (ID ${second})`)).not.toBeChecked();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Eigener Appetit ${SENTINEL}` } });
  // Ein anderer Tab wechselt auf die zweite verwaiste Referenz; der Vergleich nennt sie mit ID.
  const now = (await readStore(store => store.listScopes()))[0];
  const stored = now.items.find(hasRiskFramework)!.details.riskFramework;
  await readStore(store => store.saveRiskFramework(now.scopeId, now.savedAt, frameworkInput(itemId, {
    ...stored, treatmentProcedure: { ...stored.treatmentProcedure!, evidenceIds: [second] },
  })));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  const panel = await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(await within(panel).findByText(new RegExp(`Belege: Verwaiste Referenz \\(ID ${second}\\)$`), {}, WAIT)).toBeVisible();
  view.unmount();
});

it('unterscheidet einen Beleg, dessen Titel einer verwaisten Referenz gleicht, von dieser Referenz', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const add = (base: WorkspaceScope, title: string) => readStore(store => store.addScopeEvidence(base.scopeId, { savedAt: base.savedAt }, itemId, {
    title, sourceVersion: 'v1', target: { kind: 'external', locator: `DMS / ${title}` },
  }));
  const withOrphan = await add(scope, 'Verfahren A');
  const orphan = withOrphan.items.find(hasRiskFramework)!.evidenceIds.at(-1)!;
  const withTwin = await add(withOrphan, `Verwaiste Referenz (ID ${orphan})`);
  const present = withTwin.items.find(hasRiskFramework)!.evidenceIds.at(-1)!;
  await readStore(store => store.removeScopeEvidence(withTwin.scopeId, withTwin.savedAt, orphan, 'remove-evidence'));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const procedure = within(slotSection('Verfahren zur Risikobehandlung'));
  expect(procedure.getByLabelText(`Verwaiste Referenz (ID ${orphan})`)).toBeInTheDocument();
  expect(procedure.getByLabelText(`Verwaiste Referenz (ID ${orphan}) (ID ${present})`)).toBeInTheDocument();
  view.unmount();
});

it('prüft ein langes ID-Suffix im Belegtitel ohne spürbare Verzögerung', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const title = '(ID '.repeat(40000).trim();
  await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, itemId, {
    title, sourceVersion: 'v1', target: { kind: 'external', locator: 'DMS / lang' },
  }));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const started = performance.now();
  await openEdit();
  expect(within(slotSection('Verfahren zur Risikobehandlung')).getByLabelText(title)).toBeInTheDocument();
  expect(performance.now() - started).toBeLessThan(5000);
  view.unmount();
});

it('wertet nach dem Wegfall des Rahmens die Slotbelege des Entwurfs im Gesamtzustand aus', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const second = scope.items.find(hasRiskFramework)!.evidenceIds[1];
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const overall = () => within(main().getByRole('region', { name: 'Institutioneller Risikorahmen' }));
  expect(overall().getByText('Erfasst')).toBeVisible();
  // Ein anderer Tab entfernt den Verfahrensbeleg aus dem Index und ersetzt den Rahmen.
  let now = (await readStore(store => store.listScopes()))[0];
  now = await readStore(store => store.removeScopeEvidence(now.scopeId, now.savedAt, second, 'remove-evidence'));
  await readStore(store => store.saveScopeItem(now.scopeId, now.savedAt, {
    itemId: crypto.randomUUID(), category: 'leadership-input', content: 'Nachfolger',
    details: { purpose: 'other', subjectTitle: 'Nachfolger' }, evidenceIds: [], conflictsWith: [], supersedes: [itemId],
  } as ScopeContextItem));
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  // Der Entwurf behält die nun verwaiste Slotreferenz; Slot und Gesamtzustand melden sie, keiner zeigt „Erfasst“.
  expect(await within(slotSection('Verfahren zur Risikobehandlung')).findByText('Nicht auflösbar', {}, WAIT)).toBeVisible();
  await waitFor(() => expect(overall().queryByText('Erfasst')).toBeNull(), WAIT);
  view.unmount();
});

it('beendet die Belegauswahl, wenn der Rahmen entfällt, behält die Slotbelege des Entwurfs und öffnet sie beim Wiedererscheinen nicht erneut', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const backup = await readStore(store => store.exportBackup());
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const pickButton = main().getByRole('button', { name: 'Risikorahmen: Beleg zuordnen…' });
  await waitFor(() => expect(pickButton).toBeEnabled(), WAIT);
  fireEvent.click(pickButton);
  await waitFor(() => expect(main().queryByRole('heading', { name: 'Risikorahmen bearbeiten' })).toBeNull(), WAIT);
  // Ein anderer Tab ersetzt den Rahmen; er gilt danach nicht mehr als aktiv.
  const now = (await readStore(store => store.listScopes()))[0];
  const superseded = await readStore(store => store.saveScopeItem(now.scopeId, now.savedAt, {
    itemId: crypto.randomUUID(), category: 'leadership-input', content: 'Nachfolger',
    details: { purpose: 'other', subjectTitle: 'Nachfolger' }, evidenceIds: [], conflictsWith: [], supersedes: [itemId],
  } as ScopeContextItem));
  expect(superseded.items.filter(row => row.supersedes.length > 0)).toHaveLength(1);
  // Erst ein eigener Schreibversuch liest den Bereich nach; die Zuordnung scheitert am geänderten Stand.
  fireEvent.click(main().getByRole('radio', { name: 'Fundort als Text erfassen' }));
  const details = within(main().getByRole('region', { name: 'Angaben zum Beleg' }));
  fireEvent.change(details.getByLabelText('Titel'), { target: { value: 'Neuer Beleg' } });
  fireEvent.change(details.getByLabelText('Fundort'), { target: { value: 'DMS' } });
  fireEvent.change(details.getByLabelText('Version'), { target: { value: '1' } });
  fireEvent.click(main().getByRole('button', { name: 'Beleg zuordnen' }));
  const heading = await main().findByRole('heading', { name: 'Risikorahmen bearbeiten' }, WAIT);
  await waitFor(() => expect(heading).toBeVisible(), WAIT);
  expect(heading).toHaveFocus();
  expect(main().getByText(/Die Belegauswahl wurde beendet\./)).toBeVisible();
  fireEvent.change(within(slotSection('Risikoappetit')).getByLabelText('Inhalt'), { target: { value: `Neuer Appetit ${SENTINEL}` } });
  expect(within(slotSection('Verfahren zur Risikobehandlung')).queryByText(/Offene Angaben/)).toBeNull();
  // Ein Restore in einem anderen Tab bringt den Rahmen zurück; der nächste eigene Schreibversuch liest den Bereich nach.
  await readStore(async store => {
    const preview = await store.previewRestoreBackup(new TextEncoder().encode(backup));
    if (!preview.ok) return preview;
    return store.restoreBackup(preview.value);
  });
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('region', { name: 'Aktueller Speicherstand' }, WAIT);
  expect(await main().findByRole('button', { name: 'Als Vergleichsstand übernehmen' }, WAIT)).toBeVisible();
  expect(main().queryByRole('heading', { name: 'Beleg zuordnen', level: 1 })).toBeNull();
  expect(main().getByRole('heading', { name: 'Risikorahmen bearbeiten' })).toBeVisible();
  // Der Hinweis auf den fehlenden Rahmen gilt nur, solange der Rahmen fehlt.
  expect(main().queryByText(/Die Belegauswahl wurde beendet\./)).toBeNull();
  view.unmount();
});

it('speichert einen bewusst entfernten Zeilenumbruch als Bearbeitung', async () => {
  const { scope, itemId } = await completeStoredFramework();
  const framework = scope.items.find(hasRiskFramework)!.details.riskFramework;
  await readStore(store => store.saveRiskFramework(scope.scopeId, scope.savedAt, frameworkInput(itemId, {
    ...framework, roles: storedSlot({ responsibility: { role: 'ISB', party: 'Team\nNord' } }),
  })));
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await openEdit();
  const party = within(slotSection('Rollen und Risikoeigentum')).getByLabelText('Zuständige Stelle');
  party.focus();
  fireEvent.change(party, { target: { value: 'TeamNord' } });
  // Ohne den letzten Umbruch bleibt das Textfeld bestehen; die Tastaturbearbeitung verliert den Fokus nicht.
  const edited = within(slotSection('Rollen und Risikoeigentum')).getByLabelText('Zuständige Stelle');
  expect(edited).toBe(party);
  expect(edited).toHaveFocus();
  fireEvent.click(main().getByRole('button', { name: 'Speichern' }));
  await main().findByRole('button', { name: 'Risikorahmen bearbeiten' }, WAIT);
  const stored = (await readStore(store => store.listScopes()))[0].items.find(hasRiskFramework)!;
  expect(stored.details.riskFramework.roles?.responsibility?.party).toBe('TeamNord');
  view.unmount();
});

it('ersetzt den Rahmen samt sieben Slots ohne alte Belege oder Prüffrist', async () => {
  const { scope, itemId } = await completeStoredFramework();
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const click = async (name: string) => fireEvent.click(await main().findByRole('button', { name }, WAIT));
  await click('Risikorahmen bearbeiten');
  fireEvent.change(main().getByLabelText('Prüfen bis (optional)'), { target: { value: '2026-11-27' } });
  expect(main().getByRole('button', { name: 'Neue Version anlegen…' })).toBeDisabled();
  await click('Speichern');
  await click('Risikorahmen bearbeiten');
  await click('Neue Version anlegen…');
  const [latest] = await readStore(store => store.listScopes());
  const original = latest.items.find(hasRiskFramework)!;
  await readStore(store => store.saveScopeItem(scope.scopeId, latest.savedAt, { ...original, reviewDueAt: '2027-01-01' }));
  await click('Neue Version speichern');
  expect(await main().findByText('Prüfen bis: 01.01.2027', {}, WAIT)).toBeVisible();
  await click('Als Vergleichsstand übernehmen');
  await click('Neue Version speichern');
  fireEvent.click(await main().findByText('Frühere Versionen 1', {}, WAIT));
  const treatment = main().getByText('Verfahren zur Risikobehandlung', { selector: 'dt' }).nextElementSibling;
  expect(treatment).toHaveTextContent('Belege: Verfahren Behandlung');
  expect(treatment).not.toHaveTextContent('Verfahren Bewertung');
  const [old, current] = (await readStore(store => store.listScopes()))[0].items.filter(hasRiskFramework);
  expect(old.reviewDueAt).toBe('2027-01-01');
  expect(old.evidenceIds).toHaveLength(2);
  expect(current).toMatchObject({ supersedes: [itemId], evidenceIds: [], conflictsWith: [] });
  expect(current.reviewDueAt).toBeUndefined();
  expect(current.details.riskFramework.criteria).toEqual(old.details.riskFramework.criteria);
  expect(current.details.riskFramework.treatmentProcedure?.evidenceIds).toEqual([]);
});
