import 'fake-indexeddb/auto';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildScopeFoundationsUrl, buildScopeOrderUrl, buildScopeUrl, buildWorkspaceDocumentUrl } from '@/app/routes';
import { emptyRiskFramework, RISK_FRAMEWORK_SUBJECT } from '@/domain/riskFramework';
import { nextFoundationVersion } from '@/domain/scopeFoundations';
import type { ScopeContextItem } from '@/domain/scopeItems';
import type { WorkspaceScope } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { shortHash } from '@/features/workspace/ssp/SspProcessApproval';
import { mainLandmark, renderWorkspaceArea } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/features/catalog/CatalogBrowser', () => ({ CatalogBrowser: () => <h1>Katalogansicht</h1> }));
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());

afterEach(async () => { vi.useRealTimers(); vi.restoreAllMocks(); await resetWorkspace(); });

const ids = (n: number) => `01234567-${String(n).padStart(4, '0')}-4000-8000-0123456789ab`;
const item = (n: number, category: string, details: object, rest: object = {}) => ({
  itemId: ids(n), category, details, evidenceIds: [], conflictsWith: [], supersedes: [], ...rest,
}) as unknown as ScopeContextItem;
const LEAD = item(1, 'roles', { role: 'Behördenleitung', designation: 'institution-management' });
const ISB = item(2, 'roles', { role: 'ISB' });
const POLICY = item(10, 'policy', { communication: 'Intranet' }, { content: 'Sicherheitsleitlinie', source: { label: 'Leitlinie Nord', version: 'v1.3', issuedAt: '2026-09-15' } });
const BUDGET = item(20, 'leadership-input', { purpose: 'resources', request: '120.000 € für Schulung', validity: 'Haushaltsjahr 2027' }, { content: 'IT-Sicherheitsbudget' });
const STAFF = item(21, 'leadership-input', { purpose: 'resources', request: '0,5 VZÄ', constraints: 'Besetzung bis März' }, { content: 'Personal ISB' });
const OTHER = item(30, 'leadership-input', { purpose: 'other', subjectTitle: 'Notfallübung', request: 'Termin festlegen' }, { source: { label: 'Konzept', version: 'v2' } });
const UNTITLED = item(31, 'leadership-input', { purpose: 'other', request: 'Freigabe der Übung' });

const main = () => within(mainLandmark());
const line = (title: string) => within(main().getByRole('region', { name: `Leitungsfreigabe · ${title}` }));
const findLine = async (title: string) => { await main().findByRole('region', { name: `Leitungsfreigabe · ${title}` }); return line(title); };
const dialog = () => within(screen.getByRole('alertdialog'));
const fill = (label: string, text: string) => fireEvent.change(dialog().getByLabelText(label), { target: { value: text } });
const confirm = (name: 'Freigeben' | 'Zurücknehmen') => fireEvent.click(dialog().getByRole('button', { name }));
const SHOWN = { ignore: '.sr-only' };
/** Die Bestätigung nennt den Stand der gemeinten Freigabe wie Dialog und Details. */
const receipt = async (label: string, done = 'Freigabe dokumentiert') => {
  const row = (await decisions()).find(({ decision }) => decision === 'approved');
  return `${label}: ${done} · Stand ${shortHash(row && 'boundHash' in row ? row.boundHash : undefined)}`;
};
/** Der Hash steht als eigenes Element in Plex Mono; verglichen wird die ganze Meldung. */
const confirms = (text: string) => (_: string, node: Element | null) => node?.tagName === 'OUTPUT' && node.textContent === text;
const closed = () => waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
const scopeNow = async () => (await readStore(store => store.listScopes()))[0];
const decisions = async () => { const { scopeId } = await scopeNow(); return readStore(store => store.listMethodikDecisions(scopeId)); };

async function save(entry: ScopeContextItem) {
  const scope = await scopeNow();
  return readStore(store => store.saveScopeItem(scope.scopeId, scope.savedAt, entry));
}

async function seed(...items: readonly ScopeContextItem[]): Promise<WorkspaceScope> {
  let scope = await readStore(store => store.createScope('Landesamt Nord'));
  for (const entry of items) scope = await save(entry);
  return scope;
}

async function startAction(title: string, name: RegExp) {
  await findLine(title);
  await waitFor(() => expect(line(title).getByRole('button', { name })).toBeEnabled());
  fireEvent.click(line(title).getByRole('button', { name }));
}

async function approve(title: string, until = '') {
  await startAction(title, /^(Freigabe dokumentieren|Erneut freigeben)…/);
  fill('Partei', 'Leitung Nord');
  fill('Freigegeben am', '2026-10-15');
  if (until) fill('Gilt bis (optional)', until);
  fill('Begründung', 'In der Leitungsrunde beschlossen');
  confirm('Freigeben');
  await closed();
}

it('gibt die Leitlinie frei, zeigt Zeile und Block vollständig und nimmt die Freigabe zurück', async () => {
  const scope = await seed(LEAD, POLICY);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await findLine('Leitlinie')).findByText('Freigabe fehlt')).toBeVisible();
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  expect(screen.getByRole('alertdialog', { name: 'Freigabe dokumentieren · Leitlinie' })).toBeVisible();
  expect(dialog().getByText(/Die Freigabe gilt für die Leitlinienzeile „Sicherheitsleitlinie“ in diesem gespeicherten Stand:/)).toBeVisible();
  expect(dialog().getByText('Leitlinie Nord · v1.3 · 15.09.2026')).toBeVisible();
  expect(dialog().getByText('Intranet')).toBeVisible();
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));

  await approve('Leitlinie');
  expect(line('Leitlinie').getByText('Freigegeben')).toBeVisible();
  expect(line('Leitlinie').getByText('15.10.2026 · Leitung Nord · unbefristet')).toBeVisible();
  // Nach dem Schreiben steht der Fokus auf der neuen Hauptaktion.
  expect(line('Leitlinie').getByRole('button', { name: /^Zurücknehmen…/ })).toHaveFocus();
  const details = line('Leitlinie').getByRole('button', { name: /^Details/ });
  expect(details).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(details);
  expect(details).toHaveAttribute('aria-expanded', 'true');
  const value = (term: string) => line('Leitlinie').getByText(term, { selector: 'dt' }).nextElementSibling;
  expect(value('Rolle')).toHaveTextContent('Behördenleitung · Institutionsleitung');
  expect(value('Partei')).toHaveTextContent('Leitung Nord');
  expect(value('Begründung')).toHaveTextContent('In der Leitungsrunde beschlossen');
  expect(value('Gilt bis')).toHaveTextContent('unbefristet');
  expect(value('Gebundener Stand')).toHaveTextContent('Leitlinie v1.3');
  expect(line('Leitlinie').getByRole('cell', { name: '15.10.2026' })).toBeVisible();

  await startAction('Leitlinie', /^Zurücknehmen…/);
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neue Bewertung');
  confirm('Zurücknehmen');
  await closed();
  expect(line('Leitlinie').getByText('Zurückgenommen')).toBeVisible();
  // Der unveränderte Stand macht die zurückgenommene Freigabe nicht wieder wirksam.
  await save(ISB);
  expect(line('Leitlinie').queryByText('Freigegeben')).toBeNull();
  expect((await decisions()).map(row => [row.subject.kind, row.decision])).toEqual([['policy', 'approved'], ['policy', 'withdrawn']]);
});

it('bindet alle Ressourceneinträge an eine gemeinsame Freigabe und weist jede Änderung als überholt aus', async () => {
  const scope = await seed(LEAD, BUDGET, OTHER, STAFF);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  // Ein Budgettext erzeugt keinen Freigabezustand.
  expect(line('Ressourcen').getByText('Freigabe fehlt')).toBeVisible();
  expect(main().getByText('2 Einträge · eine gemeinsame Freigabe')).toBeVisible();
  expect(main().getAllByRole('region', { name: /^Leitungsfreigabe · / })).toHaveLength(2);
  expect(dialog().getAllByRole('row').map(row => row.textContent)).toEqual([
    'EintragEntscheidungsbedarfRahmen und Gültigkeit', 'IT-Sicherheitsbudget120.000 € für SchulungGültigkeit: Haushaltsjahr 2027\nID: ' + BUDGET.itemId, 'Personal ISB0,5 VZÄRahmenbedingungen: Besetzung bis März\nID: ' + STAFF.itemId,
  ]);
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  await approve('Ressourcen');
  expect((await decisions())[0].subject).toEqual({ kind: 'resources', scopeId: scope.scopeId });
  view.unmount();

  await save({ ...STAFF, details: { ...STAFF.details, request: '1,0 VZÄ' } } as ScopeContextItem);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await findLine('Ressourcen')).findByText('Überholt')).toBeVisible();
  expect(line('Ressourcen').getByText('Gebundener Stand weicht ab · freigegeben 15.10.2026')).toBeVisible();
  expect(line('Ressourcen').getByRole('button', { name: /^Erneut freigeben…/ })).toBeEnabled();
  expect(line('Notfallübung').getByText('Freigabe fehlt')).toBeVisible();
});

it('sperrt eine weitere Vorlage ohne Entscheidungsgegenstand und erhält eine frühere Entscheidung lesbar', async () => {
  const scope = await seed(LEAD, UNTITLED, OTHER);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const untitled = await findLine('Weitere Vorlage');
  expect(await untitled.findByText('Freigabe nicht möglich')).toBeVisible();
  const blocked = untitled.getByRole('button', { name: /^Freigabe dokumentieren…/ });
  expect(blocked).toBeDisabled();
  expect(blocked).toHaveAccessibleDescription('Entscheidungsgegenstand fehlt.');
  expect(untitled.queryByRole('button', { name: /^Details/ })).toBeNull();
  await approve('Notfallübung');
  view.unmount();

  await save({ ...OTHER, details: { purpose: 'other', request: 'Termin festlegen' } } as ScopeContextItem);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await waitFor(() => expect(main().getAllByText('Entscheidungsgegenstand fehlt.')).toHaveLength(2));
  fireEvent.click(main().getByRole('button', { name: /^Details/ }));
  expect(main().getByRole('cell', { name: 'In der Leitungsrunde beschlossen' })).toBeVisible();
});

it('weist die Umbenennung einer weiteren Vorlage und eine abgelaufene Befristung als überholt aus', async () => {
  const scope = await seed(LEAD, OTHER);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Notfallübung', '2026-10-31');
  expect(await line('Notfallübung').findByText('Überholt')).toBeVisible();
  expect(line('Notfallübung').getByText('Geltung abgelaufen am 31.10.2026 · freigegeben 15.10.2026')).toBeVisible();
  view.unmount();
  await save({ ...OTHER, details: { ...OTHER.details, subjectTitle: 'Krisenübung' } } as ScopeContextItem);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await findLine('Krisenübung')).findByText('Gebundener Stand weicht ab · Geltung abgelaufen am 31.10.2026 · freigegeben 15.10.2026')).toBeVisible();
});

it('weist eine Leitlinie mit geändertem Quellenstand als überholt aus und erhält die Vorgängerentscheidung', async () => {
  const scope = await seed(LEAD, POLICY);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Leitlinie');
  view.unmount();
  await save({ ...POLICY, source: { label: 'Leitlinie Nord', version: 'v1.4' } } as ScopeContextItem);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await findLine('Leitlinie')).findByText('Überholt')).toBeVisible();
  fireEvent.click(line('Leitlinie').getByRole('button', { name: /^Details/ }));
  expect(line('Leitlinie').getByRole('cell', { name: 'In der Leitungsrunde beschlossen' })).toBeVisible();
});

it('beginnt eine neue Leitlinienversion ohne Freigabe und zeigt die frühere nur lesend unter „Frühere Versionen“', async () => {
  const scope = await seed(LEAD, POLICY);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Leitlinie');
  view.unmount();
  await save({ ...nextFoundationVersion(POLICY, ids(11)), source: { label: 'Leitlinie Nord', version: 'v1.4' } });
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await (await findLine('Leitlinie')).findByText('Freigabe fehlt')).toBeVisible();
  const previous = main().getByText('Frühere Versionen 1').closest('details') as HTMLDetailsElement;
  previous.open = true;
  fireEvent.click(await within(previous).findByRole('button', { name: 'Verlauf 1 Eintrag' }));
  expect(within(previous).getByRole('cell', { name: 'In der Leitungsrunde beschlossen' })).toBeVisible();
  expect(within(previous).queryByRole('button', { name: /freigeben|dokumentieren|zurücknehmen/i })).toBeNull();
});

it('verweist bei Anlässen mit eigenem Ort dorthin und bietet dort keine Freigabe an', async () => {
  const scope = await seed(LEAD, POLICY);
  const verbund = await readStore(async store => store.createVerbund('Bürgerdienste', await scopeNow()));
  const source = makeProcessCiaSsp('1.2.2') as unknown as { 'system-security-plan': { 'system-implementation': { components: { uuid: string }[] } } };
  const ssp = await readStore(store => store.addDocument(verbund.verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
  const [process] = source['system-security-plan']['system-implementation'].components;
  await save(item(40, 'leadership-input', { purpose: 'scope' }));
  await save(item(41, 'leadership-input', { purpose: 'policy' }));
  await save(item(42, 'leadership-input', { purpose: 'process-order' }));
  const reference = { verbundId: verbund.verbundId, sspLocalId: ssp.localId, processUuid: process.uuid };
  const { savedAt } = await scopeNow();
  const [{ savedAt: verbundSavedAt }] = await readStore(store => store.listVerbuende());
  await readStore(store => store.saveScopeItem(scope.scopeId, savedAt, item(43, 'leadership-input', { purpose: 'process-protection', process: reference }), { savedAt: ssp.savedAt, verbundSavedAt }));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  expect(await main().findByRole('link', { name: /Freigabe in der Abgrenzung/ })).toHaveAttribute('href', buildScopeUrl(scope.scopeId));
  expect(await main().findByRole('link', { name: /Freigabe am Geschäftsprozess der SSP/ })).toHaveAttribute('href', buildWorkspaceDocumentUrl(verbund.verbundId, ssp.localId));
  expect(main().getByRole('link', { name: /Freigabe in der Reihenfolge der Prozesse/ })).toHaveAttribute('href', buildScopeOrderUrl(scope.scopeId));
  expect(main().getAllByRole('region', { name: /^Leitungsfreigabe · / })).toHaveLength(1);
  fireEvent.click(main().getByRole('link', { name: /Freigabe an der Leitlinie/ }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Leitlinie bearbeiten' })).toHaveFocus());
});

it('zeigt beim Freigeben des Risikorahmens jeden Bereich des gebundenen Stands, auch nach „Stand neu laden“', async () => {
  const scope = await seed(LEAD);
  const appetite = { content: 'Gering für Bürgerdaten', source: { label: 'Risikoleitfaden', version: 'v2' }, responsibility: { role: 'ISB', party: 'Stabsstelle' }, evidenceIds: [] };
  const frame = (content: string) => item(50, 'leadership-input', { purpose: 'other', subjectTitle: RISK_FRAMEWORK_SUBJECT, riskFramework: { ...emptyRiskFramework(), appetite: { ...appetite, content } } });
  const store = async (content: string) => { const { savedAt } = await scopeNow(); await readStore(db => db.saveRiskFramework(scope.scopeId, savedAt, frame(content))); };
  await store(appetite.content);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction(RISK_FRAMEWORK_SUBJECT, /^Freigabe dokumentieren…/);
  expect(dialog().getByText(/^Inhalt: Gering für Bürgerdaten\s+Quelle: Risikoleitfaden · v2\s+Zuständigkeit: ISB · Stabsstelle\s+Belege: keine$/)).toBeVisible();
  // Nicht begonnene Bereiche bleiben als Lücke sichtbar; Felder, die der Rahmen nicht führt, behaupten keine.
  expect(dialog().getAllByText('nicht erfasst')).toHaveLength(6);
  expect(dialog().queryByText('ohne Quelle')).toBeNull();
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Rahmen autorisiert');
  await store('Mittel für Bürgerdaten');
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByText(/^Inhalt: Mittel für Bürgerdaten\s+Quelle/)).toBeVisible();
});

it('legt im Dialog die erfassten Angaben eines Eintrags vor, auch eine geänderte Zusammenfassung', async () => {
  const full = { ...OTHER, content: 'Übung im Rechenzentrum', responsibility: { role: 'Notfallbeauftragte', party: 'Referat 12' }, reviewDueAt: '2027-03-01',
    details: { ...OTHER.details, constraints: 'Nur außerhalb der Sprechzeiten', validity: 'Bis Ende 2027' } } as ScopeContextItem;
  const policy = { ...POLICY, details: { ...POLICY.details, objectives: 'Verfügbarkeit der Fachverfahren' } } as ScopeContextItem;
  const budget = { ...BUDGET, source: { label: 'Haushaltsplan', version: 'v3' }, responsibility: { role: 'Haushalt', party: 'Referat 11' } } as ScopeContextItem;
  const scope = await seed(LEAD, policy, budget, full);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  expect(dialog().getByText('Verfügbarkeit der Fachverfahren')).toBeVisible();
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  expect(dialog().getByRole('cell', { name: /Haushaltsjahr 2027.*Quelle: Haushaltsplan · v3.*Zuständigkeit: Haushalt · Referat 11/s })).toBeVisible();
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  await startAction('Notfallübung', /^Freigabe dokumentieren…/);
  for (const text of ['Übung im Rechenzentrum', 'Nur außerhalb der Sprechzeiten', 'Bis Ende 2027', 'Notfallbeauftragte · Referat 12', '01.03.2027']) expect(dialog().getByText(text)).toBeVisible();
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Übung bewilligt');
  await save({ ...full, content: 'Übung im Ausweichstandort' } as ScopeContextItem);
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByText('Übung im Ausweichstandort')).toBeVisible();
  // Auch ein geänderter Zeilenumbruch ist gebunden; er darf nicht wie ein Leerzeichen aussehen.
  expect(dialog().getByText('Übung im Ausweichstandort')).toHaveClass('whitespace-pre-wrap');
});

it('hält den Verlauf einer Freigabe nach dem Wechsel des Anlasses lesbar', async () => {
  const scope = await seed(LEAD, BUDGET, OTHER);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Ressourcen');
  await approve('Notfallübung');
  expect(main().queryByRole('region', { name: /^Frühere Leitungsfreigabe/ })).toBeNull();
  view.unmount();
  await save({ ...BUDGET, details: { purpose: 'scope' } } as ScopeContextItem);
  await save({ ...OTHER, details: { purpose: 'policy' } } as ScopeContextItem);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const former = async (title: string) => within(await main().findByRole('region', { name: `Frühere Leitungsfreigabe · ${title}` }));
  for (const title of ['Ressourcen', 'Weitere Vorlage']) {
    fireEvent.click((await former(title)).getByRole('button', { name: /^Verlauf/ }));
    expect((await former(title)).getByRole('cell', { name: 'In der Leitungsrunde beschlossen' })).toBeVisible();
    expect((await former(title)).queryByRole('button', { name: /freigeben|dokumentieren|zurücknehmen/i })).toBeNull();
  }
});

it('verwirft einen parallelen Schreibvorgang ohne Teiländerung und erhält die Eingaben', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  await save(STAFF);
  confirm('Freigeben');
  expect(await dialog().findByRole('alert')).toHaveTextContent('Die Ressourcen oder ihre Entscheidungen wurden inzwischen geändert');
  expect(dialog().getByLabelText('Begründung')).toHaveValue('Budget bewilligt');
  expect(await decisions()).toEqual([]);
  fireEvent.click(dialog().getByRole('button', { name: 'Stand neu laden' }));
  // Die neue Zeile ist Teil des erneut vorgelegten Stands.
  expect(await dialog().findByRole('cell', { name: 'Personal ISB' })).toBeVisible();
  fireEvent.click(await dialog().findByRole('button', { name: 'Eingaben übernehmen' }));
  confirm('Freigeben');
  await closed();
  expect(await decisions()).toHaveLength(1);
});

it('führt ohne Rolle zum Hinzufügen einer Rolle und aus dem Dialog mit Rollenbefund zur Rolle', async () => {
  const scope = await seed(POLICY);
  const view = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  fireEvent.click(await (await findLine('Leitlinie')).findByRole('link', { name: /Rollen erfassen/ }));
  await waitFor(() => expect(main().getByRole('button', { name: 'Rollen: Eintrag hinzufügen' })).toHaveFocus());
  view.unmount();
  await save(ISB);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  fill('Partei', 'Stabsstelle');
  fireEvent.click(dialog().getByRole('link', { name: /Rollen bearbeiten/ }));
  await closed();
  await waitFor(() => expect(main().getByRole('button', { name: 'Rollen: Eintrag 1 bearbeiten' })).toHaveFocus());
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  // Der Weg zu den Rollen erhält die Eingaben.
  expect(dialog().getByLabelText('Partei')).toHaveValue('Stabsstelle');
  fireEvent.change(dialog().getByRole('combobox', { name: 'Rolle' }), { target: { value: ISB.itemId } });
  fill('Freigegeben am', '2026-12-13');
  fill('Begründung', 'Vertretung');
  confirm('Freigeben');
  await closed();
  expect(line('Leitlinie').getByText('Rolle nicht Institutionsleitung')).toBeVisible();
  expect(line('Leitlinie').getByText('13.12.2026 · Rolle ISB')).toBeVisible();
});

it('nennt in der Übersicht Ablauf und Rollenbefund einer überholten Leitlinienfreigabe', async () => {
  const scope = await seed(ISB, POLICY);
  const page = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  fireEvent.change(dialog().getByRole('combobox', { name: 'Rolle' }), { target: { value: ISB.itemId } });
  fill('Partei', 'Stabsstelle');
  fill('Freigegeben am', '2026-10-15');
  fill('Gilt bis (optional)', '2026-10-31');
  fill('Begründung', 'Vertretung');
  confirm('Freigeben');
  await closed();
  page.unmount();
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  expect(await main().findByText('Leitungsfreigabe überholt · Geltung abgelaufen · Rolle nicht Institutionsleitung')).toBeVisible();
});

it('nennt in der Übersicht das Freigabedatum der Leitlinie und die offenen Freigaben der Leitungsvorgaben', async () => {
  const scope = await seed(LEAD, POLICY, BUDGET, STAFF, OTHER, UNTITLED, item(42, 'leadership-input', { purpose: 'process-order' }));
  const first = renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  const card = () => within(main().getByRole('region', { name: 'Gemeinsame Grundlagen' }));
  await main().findByRole('region', { name: 'Gemeinsame Grundlagen' });
  expect(await card().findByText('Leitungsfreigabe fehlt')).toBeVisible();
  expect(await card().findByText('5 Einträge · 3 Freigaben offen')).toBeVisible();
  first.unmount();
  const page = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Leitlinie');
  await approve('Ressourcen');
  page.unmount();
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  await main().findByRole('region', { name: 'Gemeinsame Grundlagen' });
  expect(await card().findByText('Leitungsfreigabe 15.10.2026')).toBeVisible();
  expect(await card().findByText('5 Einträge · 2 Freigaben offen')).toBeVisible();
});

it('nennt in der Übersicht Konflikte der Leitungsvorgaben neben den offenen Freigaben', async () => {
  const scope = await seed(LEAD, OTHER, BUDGET);
  const read = WorkspaceStore.prototype.readMethodikStand;
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) {
    const result = await read.apply(this, args);
    return result.ok && args[0].kind === 'other' ? { ...result, value: { ...result.value, result: { ...result.value.result, state: 'conflict' as const, causes: ['Sequenzlücke'] } } } : result;
  });
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  const card = within(await main().findByRole('region', { name: 'Gemeinsame Grundlagen' }));
  expect(await card.findByText('2 Einträge · 2 Freigaben offen · 1 im Konflikt')).toBeVisible();
});

it('nennt einen nicht lesbaren Verlauf einer früheren Version', async () => {
  const scope = await seed(LEAD, POLICY);
  await save({ ...nextFoundationVersion(POLICY, ids(11)), source: { label: 'Leitlinie Nord', version: 'v1.4' } });
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockResolvedValue({ ok: false, diagnostic: { code: 'WORKSPACE_STORAGE_FAILED' } } as never);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  const previous = (await main().findByText('Frühere Versionen 1')).closest('details') as HTMLDetailsElement;
  previous.open = true;
  expect(await within(previous).findByText('Freigabestand nicht lesbar')).toBeVisible();
});

it('nennt im Dialog eine verwaiste Belegreferenz als nicht auflösbar', async () => {
  let scope = await seed(LEAD, POLICY);
  const input = (title: string) => ({ title, sourceVersion: 'v1', target: { kind: 'external' as const, locator: 'Aktenplan 1' } });
  scope = await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, POLICY.itemId, input('Beschluss')));
  scope = await readStore(store => store.addScopeEvidence(scope.scopeId, { savedAt: scope.savedAt }, POLICY.itemId, input('Protokoll')));
  await readStore(store => store.removeScopeEvidence(scope.scopeId, scope.savedAt, scope.evidence[1].evidenceId, 'remove-evidence'));
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  expect(dialog().getByText('2 zugeordnet · 1 nicht auflösbar · 1 extern referenziert')).toBeVisible();
  expect(dialog().getByText(/^Beschluss \(ID \) · v1 · Fundort Aktenplan 1\s+Verwaiste Referenz \(ID/)).toBeVisible();
  expect(dialog().getByText(scope.evidence[1].evidenceId)).toHaveClass('font-mono', 'hyphens-none');
});

it('wertet die Freigabe nach einer Änderung in einem anderen Tab ohne erneutes Öffnen als überholt', async () => {
  const scope = await seed(LEAD, OTHER);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Notfallübung');
  await save({ ...OTHER, details: { ...OTHER.details, request: 'Termin verschieben' } } as ScopeContextItem);
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer Tab');
  channel.close();
  expect(await line('Notfallübung').findByText('Überholt')).toBeVisible();
  expect(line('Notfallübung').queryByText('Freigegeben')).toBeNull();
});

it.each([['gültige', ''], ['abgelaufene', '2026-10-31']])('zählt eine %s Freigabe ohne Institutionsleitung einmal als offen und nennt den Rollenbefund', async (_, until) => {
  const scope = await seed(ISB, BUDGET);
  const page = renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  // Ohne gekennzeichnete Institutionsleitung ist keine Rolle vorbelegt.
  fireEvent.change(dialog().getByRole('combobox', { name: 'Rolle' }), { target: { value: ISB.itemId } });
  fill('Partei', 'Stabsstelle');
  fill('Freigegeben am', '2026-10-15');
  if (until) fill('Gilt bis (optional)', until);
  fill('Begründung', 'Vertretung');
  confirm('Freigeben');
  await closed();
  page.unmount();
  renderWorkspaceArea(buildScopeUrl(scope.scopeId));
  const card = within(await main().findByRole('region', { name: 'Gemeinsame Grundlagen' }));
  expect(await card.findByText('1 Eintrag · 1 Freigabe offen · 1 mit Rollenbefund')).toBeVisible();
});

it('blendet den bisherigen Stand in den Details aus, bis die neue Lesung vorliegt', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await (await findLine('Ressourcen')).findByText('Freigabe fehlt');
  fireEvent.click(line('Ressourcen').getByRole('button', { name: /^Details/ }));
  expect(line('Ressourcen').getByText('Gespeicherter Stand')).toBeVisible();
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockReturnValue(new Promise<never>(() => undefined));
  await save(STAFF);
  const channel = new BroadcastChannel('gspp-workspace-change');
  channel.postMessage('anderer Tab');
  channel.close();
  expect(await line('Ressourcen').findByText('Freigabestand wird gelesen…')).toBeVisible();
  expect(line('Ressourcen').queryByText('Gespeicherter Stand')).toBeNull();
});

const otherTab = () => { const channel = new BroadcastChannel('gspp-workspace-change'); channel.postMessage('anderer Tab'); channel.close(); };
const lineGone = (title: string) => waitFor(() => expect(screen.queryByRole('region', { name: `Leitungsfreigabe · ${title}`, hidden: true })).toBeNull());

it('zeigt im Dialog der Ressourcen, dass eine Angabe zwischen Gültigkeit und Rahmenbedingungen gewechselt hat', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  expect(dialog().getByRole('cell', { name: /Gültigkeit: Haushaltsjahr 2027/ })).toBeVisible();
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  await save({ ...BUDGET, details: { purpose: 'resources', request: '120.000 € für Schulung', constraints: 'Haushaltsjahr 2027' } } as ScopeContextItem);
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByRole('cell', { name: /Rahmenbedingungen: Haushaltsjahr 2027/ })).toBeVisible();
});

it.each([
  ['Ressourcen', BUDGET, { ...BUDGET, details: { purpose: 'scope' } }],
  ['Notfallübung', OTHER, { ...OTHER, details: { purpose: 'scope' } }],
  ['Leitlinie', POLICY, { ...nextFoundationVersion(POLICY, ids(11)), source: { label: 'Leitlinie Nord', version: 'v1.4' } }],
])('hält Konflikt und Eingaben offen, wenn ein anderer Tab den Gegenstand entfernt: %s', async (title, entry, replaced) => {
  const scope = await seed(LEAD, entry);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction(title, /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'In der Runde bewilligt');
  await save(replaced as ScopeContextItem);
  confirm('Freigeben');
  await dialog().findByText('Nicht gespeichert');
  otherTab();
  if (title === 'Leitlinie') await waitFor(() => expect(mainLandmark()).toHaveTextContent('v1.4'));
  else await lineGone(title);
  expect(dialog().getByText('Nicht gespeichert')).toBeVisible();
  expect(dialog().getByLabelText('Begründung')).toHaveValue('In der Runde bewilligt');
  fireEvent.click(dialog().getByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByText('Kein aktiver Eintrag trägt diesen Gegenstand mehr. Eine Freigabe ist nicht möglich.')).toBeVisible();
  expect(dialog().getByLabelText('Begründung')).toHaveValue('In der Runde bewilligt');
  expect(dialog().getByRole('button', { name: 'Freigeben' })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(dialog().getByRole('button', { name: 'Abbrechen' }));
  await closed();
  if (title === 'Leitlinie') expect(document.activeElement?.tagName).not.toBe('BODY');
  else expect(main().getByRole('heading', { level: 1 })).toHaveFocus();
  expect(await decisions()).toEqual([]);
  if (title === 'Leitlinie') {
    // Der Entwurf gehört zur ersetzten Version.
    await startAction(title, /^Freigabe dokumentieren…/);
    expect(dialog().getByLabelText('Partei')).toHaveValue('');
    return;
  }
  await save(entry);
  otherTab();
  await startAction(title, /^Freigabe dokumentieren…/);
  expect(dialog().getByLabelText('Begründung')).toHaveValue('In der Runde bewilligt');
});

it('bewertet nach „Stand neu laden“ zum heutigen Tag, auch wenn die Zeile inzwischen entfallen ist', async () => {
  vi.useFakeTimers({ now: new Date('2026-11-30T12:00:00'), toFake: ['Date'] });
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Ressourcen', '2026-11-30');
  await save({ ...BUDGET, content: 'Geändertes Budget' } as ScopeContextItem);
  otherTab();
  await startAction('Ressourcen', /^Erneut freigeben…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Erneut bewilligt');
  await save({ ...BUDGET, details: { purpose: 'scope' } } as ScopeContextItem);
  confirm('Freigeben');
  await dialog().findByText('Nicht gespeichert');
  otherTab();
  await lineGone('Ressourcen');
  vi.setSystemTime(new Date('2026-12-01T12:00:00'));
  await save(BUDGET);
  fireEvent.click(dialog().getByRole('button', { name: 'Stand neu laden' }));
  expect(await dialog().findByRole('cell', { name: 'IT-Sicherheitsbudget' })).toBeVisible();
  expect(dialog().queryByText('Für diesen Stand liegt inzwischen eine Freigabe vor.')).toBeNull();
});

it('bestätigt eine gespeicherte Freigabe, deren Zeile vor dem Nachlesen entfallen ist', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const read = WorkspaceStore.prototype.readMethodikStand;
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return read.apply(this, args); });
  confirm('Freigeben');
  await waitFor(async () => expect(await decisions()).toHaveLength(1));
  await save({ ...BUDGET, details: { purpose: 'scope' } } as ScopeContextItem);
  otherTab();
  await lineGone('Ressourcen');
  release();
  await closed();
  expect(main().getByText(confirms(await receipt('Ressourcen')), SHOWN)).toBeVisible();
  expect(main().getByRole('heading', { level: 1 })).toHaveFocus();
});

it('bestätigt die Freigabe auch, wenn erst die Bestandsliste nach dem Nachlesen das Entfallen der Zeile zeigt', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  const { listScopes, readMethodikStand } = WorkspaceStore.prototype;
  const old = await readStore(async store => ({ ok: true as const, value: await store.listScopes() }));
  let stale = true;
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(WorkspaceStore.prototype, 'listScopes').mockImplementation(async function (this: WorkspaceStore) { return stale ? old : listScopes.call(this); });
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return readMethodikStand.apply(this, args); });
  confirm('Freigeben');
  await waitFor(async () => expect(await decisions()).toHaveLength(1));
  const [{ recordedAt }] = await decisions();
  await readStore(store => store.saveScopeItem(scope.scopeId, recordedAt, { ...BUDGET, details: { purpose: 'scope' } } as ScopeContextItem));
  release();
  await closed();
  expect(line('Ressourcen')).toBeDefined();
  stale = false;
  otherTab();
  await lineGone('Ressourcen');
  expect(main().getByText(confirms(await receipt('Ressourcen')), SHOWN)).toBeVisible();
  await waitFor(() => expect(main().getByRole('heading', { level: 1 })).toHaveFocus());
});

it('schließt den Dialog während des Speicherns nicht über „Rollen bearbeiten“', async () => {
  const scope = await seed(ISB, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fireEvent.change(dialog().getByLabelText('Rolle'), { target: { value: ISB.itemId } });
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const append = WorkspaceStore.prototype.appendMethodikDecision;
  vi.spyOn(WorkspaceStore.prototype, 'appendMethodikDecision').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return append.apply(this, args); });
  confirm('Freigeben');
  fireEvent.click(dialog().getByRole('link', { name: /Rollen bearbeiten/ }));
  expect(dialog().getByRole('link', { name: /Rollen bearbeiten/ })).toHaveAttribute('aria-disabled', 'true');
  release();
  await closed();
  expect(await line('Ressourcen').findByText('Freigegeben')).toBeVisible();
  expect(main().queryByText(/Freigabe dokumentiert/, SHOWN)).toBeNull();
});

const NEXT_POLICY = item(11, 'policy', { communication: 'Intranet' }, { content: 'Sicherheitsleitlinie', source: { label: 'Leitlinie Nord', version: 'v2.0' }, supersedes: [POLICY.itemId] });

it.each([['während des Nachlesens', true], ['erst nach der Bestätigung', false]])('nennt die freigegebene Leitlinie nur, wenn sie %s ersetzt wird', async (_, early) => {
  const scope = await seed(LEAD, POLICY);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Leitlinie', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Beschlossen');
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const read = WorkspaceStore.prototype.readMethodikStand;
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return read.apply(this, args); });
  confirm('Freigeben');
  await waitFor(async () => expect(await decisions()).toHaveLength(1));
  if (early) await save(NEXT_POLICY);
  release();
  await closed();
  if (!early) await save(NEXT_POLICY);
  otherTab();
  await waitFor(() => expect(line('Leitlinie').getByText('Freigabe fehlt')).toBeVisible());
  const shown = main().queryAllByText(/Freigabe dokumentiert/, SHOWN).map(node => node.textContent);
  expect(shown).toEqual(early ? [await receipt('Leitlinie')] : []);
});

it('meldet die gespeicherte Freigabe auch, wenn ihre Zeile vor dem Ende des Nachlesens neu entstanden ist', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const read = WorkspaceStore.prototype.readMethodikStand;
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return read.apply(this, args); });
  confirm('Freigeben');
  await waitFor(async () => expect(await decisions()).toHaveLength(1));
  await save({ ...BUDGET, details: { purpose: 'scope' } } as ScopeContextItem);
  otherTab();
  await lineGone('Ressourcen');
  await save(BUDGET);
  otherTab();
  await waitFor(() => expect(screen.getByRole('region', { name: 'Leitungsfreigabe · Ressourcen', hidden: true })).toBeInTheDocument());
  release();
  await closed();
  expect(main().getByText(confirms(await receipt('Ressourcen')), SHOWN)).toBeVisible();
  expect(await line('Ressourcen').findByText('Freigegeben')).toBeVisible();
});

it('bestätigt die eigene Freigabe sichtbar, wenn die Zeile bereits eine spätere Freigabe zeigt', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const read = WorkspaceStore.prototype.readMethodikStand;
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockImplementation(async function (this: WorkspaceStore, ...args) { await gate; return read.apply(this, args); });
  confirm('Freigeben');
  await waitFor(async () => expect(await decisions()).toHaveLength(1));
  const own = await receipt('Ressourcen');
  await save(STAFF);
  const subject = { kind: 'resources', scopeId: scope.scopeId } as const;
  await readStore(async store => {
    const now = await read.call(store, subject, '2026-10-15');
    if (!now.ok || !now.value.result.current) throw new Error('Stand fehlt');
    return store.appendMethodikDecision({
      subject, roleItemId: LEAD.itemId, party: 'Leitung Süd', reason: 'Mit Personal', decidedAt: '2026-10-15T12:00:00Z',
      decision: 'approved', boundHash: now.value.result.current.hash,
    }, { savedAt: now.value.scope.savedAt, lastSequence: 1, hash: now.value.result.current.hash });
  });
  release();
  await closed();
  expect(await decisions()).toHaveLength(2);
  expect(await line('Ressourcen').findByText('Freigegeben')).toBeVisible();
  expect(main().getByText(confirms(own), SHOWN)).toBeVisible();
});

it('nennt in Dialog und Bestätigung den Namen der Vorlage aus dem freigegebenen Stand', async () => {
  const scope = await seed(LEAD, OTHER);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Notfallübung', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Termin bestätigt');
  await save({ ...OTHER, details: { ...OTHER.details, subjectTitle: 'Krisenübung' } } as ScopeContextItem);
  confirm('Freigeben');
  fireEvent.click(await dialog().findByRole('button', { name: 'Stand neu laden' }));
  fireEvent.click(await dialog().findByRole('button', { name: 'Eingaben übernehmen' }));
  expect(dialog().getByRole('heading', { name: 'Freigabe dokumentieren · Krisenübung' })).toBeVisible();
  confirm('Freigeben');
  await closed();
  expect(main().getByText(confirms(await receipt('Krisenübung')))).toBeInTheDocument();
});

it('nennt bei einer Rücknahme den Stand der zurückgenommenen Freigabe, nicht den heutigen', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await approve('Ressourcen');
  await save(STAFF);
  otherTab();
  expect(await line('Ressourcen').findByText('Überholt')).toBeVisible();
  await startAction('Ressourcen', /^Zurücknehmen…/);
  fill('Partei', 'Leitung Nord');
  fill('Anlass', 'Neue Beratung');
  confirm('Zurücknehmen');
  await closed();
  expect(main().getByText(confirms(await receipt('Ressourcen', 'Rücknahme dokumentiert')))).toBeInTheDocument();
  expect(main().queryByText(/Rücknahme dokumentiert/, SHOWN)).toBeNull();
});

it('bestätigt eine gespeicherte Freigabe sichtbar, wenn das Nachlesen scheitert', async () => {
  const scope = await seed(LEAD, BUDGET);
  renderWorkspaceArea(buildScopeFoundationsUrl(scope.scopeId));
  await startAction('Ressourcen', /^Freigabe dokumentieren…/);
  fill('Partei', 'Leitung Nord');
  fill('Begründung', 'Budget bewilligt');
  vi.spyOn(WorkspaceStore.prototype, 'readMethodikStand').mockRejectedValue(new Error('Lesefehler'));
  confirm('Freigeben');
  await closed();
  expect(main().getByText(confirms(await receipt('Ressourcen')), SHOWN)).toBeVisible();
  expect(main().getByText(/^methodik-subject/, { selector: 'output *' })).toHaveClass('font-mono');
});
