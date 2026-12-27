import 'fake-indexeddb/auto';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildWorkspaceDocumentUrl } from '@/app/routes';
import type { JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import { adoptProcesses } from '@/domain/sspProcessIdentity';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { mainLandmark as main, renderWorkspaceArea, withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { restoreWorkspaceBackup } from '@/test/restoreWorkspaceBackup';
import { readStore, resetWorkspace, seedWorkspace, type SeededWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
vi.mock('@/adapters/workspaceBackup', async () => (await import('@/test/workspaceNodeWorkers')).inProcessBackupParser());
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/workspaceNodeWorkers')).inProcessReviewTrailWork());
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));

// Prozess aus anderem Verbund übernehmen (GSPP-685): Quelle ist das SSP des zweiten Verbunds im selben Anwendungsbereich.

const WAIT = { timeout: 4000 };
const PO = 'aaaaaaaa-0000-4000-8000-0000000000a0';
let seeded: SeededWorkspace;
beforeEach(async () => { seeded = await seedWorkspace(); });
afterEach(async () => { vi.restoreAllMocks(); await resetWorkspace(); });

function metadata(source: unknown) { return readSspValue(source, ['metadata']) as JsonObject; }
function components(source: unknown) { return readSspValue(source, ['system-implementation', 'components']) as JsonObject[]; }

function sourceSsp() {
  const source = makeProcessCiaSsp('1.2.2');
  const parties = metadata(source).parties as JsonObject[];
  parties[0]['member-of-organizations'] = [PO];
  parties.push({ uuid: PO, type: 'organization', name: 'Referat 3' });
  return source;
}

function targetSsp(change?: (target: unknown) => void) {
  const target = makeProcessCiaSsp('1.2.2') as { 'system-security-plan': JsonObject };
  target['system-security-plan'].uuid = 'bbbbbbbb-0000-4000-8000-000000000001';
  const meta = metadata(target);
  delete meta.actions;
  meta.parties = (meta.parties as JsonObject[]).filter(party => party.uuid !== 'aaaaaaaa-0000-4000-8000-000000000004');
  components(target).shift();
  change?.(target);
  return target;
}

async function add(verbundId: VerbundId, source: unknown) {
  return readStore(store => store.addDocument(verbundId, { source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }));
}

async function assignScope() {
  const scope = await readStore(store => store.createScope('Landesamt Nord'));
  const verbuende = await readStore(store => store.listVerbuende());
  await readStore(store => store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: verbuende.map(({ verbundId, savedAt }) => ({ verbundId, savedAt })) }));
}

/** Löst den Verbund aus seinem Anwendungsbereich, wie es ein anderer Tab täte. */
async function unassign(verbundId: VerbundId) {
  const [scope] = await readStore(store => store.listScopes());
  const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === verbundId)!;
  await readStore(store => store.changeVerbundScope(verbundId, { scopeId: scope.scopeId, savedAt: scope.savedAt }, null, verbund.savedAt));
}

let sourceLocalId: LocalId;
let targetLocalId: LocalId;
/** `draft`: Arbeitsstand aus einem früheren Besuch, etwa nach dem Neuladen der Seite; ohne Übernahmevermerk dieses Tabs. */
async function open(target: unknown, draft?: (target: unknown) => unknown) {
  sourceLocalId = (await add(seeded.otherVerbundId, sourceSsp())).localId;
  const document = await add(seeded.verbundId, target);
  targetLocalId = document.localId;
  if (draft) await readStore(store => store.autosaveDraft(document.localId, document.savedAt, null, draft(structuredClone(target))));
  renderWorkspaceArea(buildWorkspaceDocumentUrl(seeded.verbundId, document.localId), withLoadedCatalog(true));
  const section = within(await within(main()).findByRole('region', { name: 'Geschäftsprozesse' }, WAIT));
  return section;
}

async function chooseFromSecondVerbund(section: Awaited<ReturnType<typeof open>>, verbund = 'Zweiter Verbund') {
  const button = await section.findByRole('button', { name: 'Prozess übernehmen…' }, WAIT);
  await vi.waitFor(() => expect(button).toBeEnabled(), WAIT);
  fireEvent.click(button);
  const dialog = within(await screen.findByRole('alertdialog'));
  fireEvent.change(dialog.getByRole('combobox', { name: 'Quellverbund' }), { target: { value: (dialog.getByRole('option', { name: verbund }) as HTMLOptionElement).value } });
  fireEvent.click(dialog.getByRole('checkbox', { name: /Beispielantrag bearbeiten/ }));
  return dialog;
}

/** Lässt das nächste Hintergrundlesen der SSPs scheitern, wie ein vorübergehend gesperrter Speicher. */
async function failNextRead() {
  vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockRejectedValueOnce(new Error('nicht lesbar'));
  fireEvent.focus(globalThis as unknown as Window);
}

/** Meldet ein Schreiben aus einem anderen Tab, wie es der Speicher dort nach jedem Schreiben tut. */
function announceFromOtherTab() { new BroadcastChannel('gspp-workspace-change').postMessage('anderer-tab'); }

const PROCESS = components(sourceSsp())[0].uuid as string;
/** Der Arbeitsstand trägt den Prozess der Quelle, ohne dass dieser Tab ihn übernommen hat. */
function withSourceProcess(target: unknown) {
  const adopted = adoptProcesses(sourceSsp(), [PROCESS], target);
  if (!adopted.ok) throw new Error(adopted.code);
  return adopted.source;
}

async function storedProcess(uuid: string) {
  const stored = await readStore(store => store.getDocument(targetLocalId));
  return components(stored?.source).some(item => item.uuid === uuid);
}

function saveButton() { return within(main()).getAllByRole('button', { name: 'Speichern' })[0]; }

async function adoptFromSecondVerbund(section: Awaited<ReturnType<typeof open>>, verbund?: string) {
  const dialog = await chooseFromSecondVerbund(section, verbund);
  fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
  await vi.waitFor(() => expect(screen.queryByRole('alertdialog') === null || dialog.queryByRole('alert') !== null).toBe(true), WAIT);
  return dialog;
}

describe('Prozess aus anderem Verbund übernehmen', () => {
  it('übernimmt den Prozess in den Arbeitsstand und zeigt ihn als in zwei Verbünden beschrieben', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    expect(await section.findAllByText('In 2 Verbünden beschrieben')).not.toHaveLength(0);
    expect(section.getByText(/keine Aussage, dass alle Geschäftsprozesse der Institution erfasst sind/)).toBeInTheDocument();
  });

  it('bietet kein weiteres SSP des Zielverbunds als Quelle an', async () => {
    await assignScope();
    await add(seeded.verbundId, sourceSsp());
    const section = await open(targetSsp());
    const button = await section.findByRole('button', { name: 'Prozess übernehmen…' }, WAIT);
    await vi.waitFor(() => expect(button).toBeEnabled(), WAIT);
    fireEvent.click(button);
    const dialog = within(await screen.findByRole('alertdialog'));
    // Der Titel endet nach drei Zeilen; der Inhalt nennt den Zielverbund vollständig.
    const target = dialog.getByRole('heading').textContent!.split('Ziel: ')[1];
    expect(dialog.getByText('Zielverbund:').parentElement).toHaveTextContent(`Zielverbund: ${target}`);
    const sources = dialog.getAllByRole('option').filter(option => (option as HTMLOptionElement).value !== '');
    expect(sources.map(option => option.textContent)).toEqual(['Zweiter Verbund']);
  });

  it('liest die SSPs des Anwendungsbereichs neu, wenn das Fenster den Fokus erhält', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    expect(await section.findAllByText('In 2 Verbünden beschrieben')).not.toHaveLength(0);
    await readStore(store => store.deleteDocument(sourceLocalId));
    fireEvent.focus(globalThis as unknown as Window);
    await vi.waitFor(() => expect(section.queryByText('In 2 Verbünden beschrieben')).toBeNull(), WAIT);
    expect(section.getAllByText('Einzeln beschrieben')).not.toHaveLength(0);
  });

  it('bricht bei abweichender Partei ab und lässt den Arbeitsstand unverändert', async () => {
    await assignScope();
    const section = await open(targetSsp(target => { (metadata(target).parties as JsonObject[]).push({ uuid: PO, type: 'organization', name: 'Referat 3 · Förderung' }); }));
    const dialog = await adoptFromSecondVerbund(section);
    const alert = dialog.getByRole('alert');
    expect(alert).toHaveTextContent('Abgebrochen: Rolle oder Partei weicht ab');
    expect(alert).toHaveTextContent('„Referat 3“');
    expect(alert).toHaveTextContent('Es wurde nichts geändert.');
    fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }));
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('übernimmt nicht, wenn der Quellverbund inzwischen einem anderen Anwendungsbereich angehört', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    await unassign(seeded.otherVerbundId);
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    expect(await dialog.findByRole('alert', undefined, WAIT)).toHaveTextContent('Zuordnung geändert');
    fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }));
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('meldet einen Lesefehler der Zuordnung gesondert und übernimmt nicht', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    vi.spyOn(WorkspaceStore.prototype, 'listVerbuende').mockRejectedValueOnce(new Error('nicht lesbar'));
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    expect(await dialog.findByRole('alert', undefined, WAIT)).toHaveTextContent('Zuordnung oder Quelle nicht lesbar');
    expect(dialog.getByRole('checkbox', { name: /Beispielantrag bearbeiten/ })).toBeChecked();
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('übernimmt bei einem verzögert scheiternden Hintergrundlesen nur aus dem frisch gelesenen Stand', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    let fail!: () => void;
    const held = new Promise<void>((_, reject) => { fail = () => reject(new Error('nicht lesbar')); });
    const background = vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockImplementationOnce(() => held as never);
    fireEvent.focus(globalThis as unknown as Window);
    await vi.waitFor(() => expect(background).toHaveBeenCalled(), WAIT);
    // Die Bestätigung liest selbst über `listVerbuende()` und `getDocument()`; das hängende Hintergrundlesen bestimmt nichts.
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull(), WAIT);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    fail();
    expect(await section.findByText(/die Identitätsangaben sind nicht aktuell geprüft/, undefined, WAIT)).toBeInTheDocument();
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('verwirft eine laufende Zuordnungsprüfung, wenn der Dialog abgebrochen wird', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const list = WorkspaceStore.prototype.listVerbuende;
    const spy = vi.spyOn(WorkspaceStore.prototype, 'listVerbuende').mockImplementation(async function (this: WorkspaceStore) { await held; return list.apply(this); });
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    await vi.waitFor(() => expect(spy).toHaveBeenCalled(), WAIT);
    fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }));
    release();
    await Promise.all(spy.mock.results.map(result => result.value));
    // Die Fortsetzung nach der Prüfung läuft einige Mikrotasks später; danach wäre ein übernommener Prozess sichtbar.
    await new Promise(resolve => { setTimeout(resolve, 200); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('übernimmt nicht aus einer Quelle, die während der Zuordnungsprüfung entfernt wurde', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    await readStore(store => store.deleteDocument(sourceLocalId));
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const list = WorkspaceStore.prototype.listVerbuende;
    let calls = 0;
    vi.spyOn(WorkspaceStore.prototype, 'listVerbuende').mockImplementation(async function (this: WorkspaceStore) {
      // Der erste Aufruf ist die Zuordnungsprüfung des Dialogs; sie wartet, bis das Fokuslesen den neuen Quellstand geliefert hat.
      if (calls++ === 0) await held;
      return list.apply(this);
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    fireEvent.focus(globalThis as unknown as Window);
    await vi.waitFor(() => expect(dialog.queryByRole('checkbox', { name: /Beispielantrag bearbeiten/ })).toBeNull(), WAIT);
    release();
    expect(await dialog.findByRole('alert', undefined, WAIT)).toHaveTextContent('Quelle geändert');
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('liest die Verbundzuordnung neu, wenn der geöffnete Verbund in einem anderen Tab aus dem Anwendungsbereich gelöst wurde', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
    await unassign(seeded.verbundId);
    fireEvent.focus(globalThis as unknown as Window);
    expect(await section.findByText(/Dieser Verbund ist keinem Anwendungsbereich zugeordnet/, undefined, WAIT)).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeDisabled();
  });

  it('schließt den Dialog, wenn der Zielverbund in einem anderen Tab aus dem Anwendungsbereich gelöst wird, und öffnet ihn nach erneuter Zuordnung nicht wieder', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await chooseFromSecondVerbund(section);
    await unassign(seeded.verbundId);
    fireEvent.focus(globalThis as unknown as Window);
    const notice = await section.findByText(/Dieser Verbund ist keinem Anwendungsbereich zugeordnet/, undefined, WAIT);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await vi.waitFor(() => expect(notice.closest('p')).toHaveFocus(), WAIT);
    const [scope] = await readStore(store => store.listScopes());
    const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === seeded.verbundId)!;
    await readStore(store => store.changeVerbundScope(seeded.verbundId, null, { scopeId: scope.scopeId, savedAt: scope.savedAt }, verbund.savedAt));
    announceFromOtherTab();
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('beendet die Übernahme, wenn der Zielverbund in einem anderen Tab direkt in einen anderen Anwendungsbereich wechselt, und fokussiert den Auslöser', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await chooseFromSecondVerbund(section);
    const [north] = await readStore(store => store.listScopes());
    const south = await readStore(store => store.createScope('Landesamt Süd'));
    const verbund = (await readStore(store => store.listVerbuende())).find(row => row.verbundId === seeded.verbundId)!;
    await readStore(store => store.changeVerbundScope(seeded.verbundId, { scopeId: north.scopeId, savedAt: north.savedAt }, { scopeId: south.scopeId, savedAt: south.savedAt }, verbund.savedAt));
    fireEvent.focus(globalThis as unknown as Window);
    expect(await section.findByText(/Anwendungsbereichs Landesamt Süd/, undefined, WAIT)).toBeInTheDocument();
    const trigger = section.getByRole('button', { name: 'Prozess übernehmen…' });
    await vi.waitFor(() => expect(trigger).toHaveFocus(), WAIT);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('sperrt die Bestätigung bei einem gescheiterten Hintergrundlesen und gibt sie nach erneutem Lesen frei', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    await failNextRead();
    expect(await dialog.findByText(/Die Übernahme ist gesperrt, bis das Lesen gelingt/, undefined, WAIT)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Prozess übernehmen' })).toHaveAttribute('aria-disabled', 'true');
    expect(dialog.getByRole('checkbox', { name: /Beispielantrag bearbeiten/ })).toBeChecked();
    fireEvent.click(dialog.getByRole('button', { name: 'Erneut lesen' }));
    await vi.waitFor(() => expect(dialog.queryByText(/Die Übernahme ist gesperrt/)).toBeNull(), WAIT);
    expect(dialog.getByRole('button', { name: 'Prozess übernehmen' })).not.toHaveAttribute('aria-disabled');
    expect(dialog.getByRole('checkbox', { name: /Beispielantrag bearbeiten/ })).toBeChecked();
  });

  it('kennzeichnet die Identitätsangaben nach einem gescheiterten Hintergrundlesen als nicht aktuell geprüft', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
    await failNextRead();
    expect(await section.findByText(/die Identitätsangaben sind nicht aktuell geprüft/, undefined, WAIT)).toBeInTheDocument();
    expect(within(main()).getByText(/Identitätsprüfung nicht aktuell/)).toBeInTheDocument();
    fireEvent.click(section.getByRole('button', { name: 'Erneut lesen' }));
    await vi.waitFor(() => expect(section.queryByText(/nicht aktuell geprüft/)).toBeNull(), WAIT);
    expect(within(main()).queryByText(/Identitätsprüfung nicht aktuell/)).toBeNull();
  });

  it('speichert eine Übernahme nicht, wenn der Quellverbund danach den Anwendungsbereich verlassen hat', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    await unassign(seeded.otherVerbundId);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(components(sourceSsp())[0].uuid as string)).toBe(false);
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('speichert eine Übernahme, solange der Quellverbund im Anwendungsbereich liegt', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    fireEvent.click(saveButton());
    const uuid = components(sourceSsp())[0].uuid as string;
    await vi.waitFor(async () => expect(await storedProcess(uuid)).toBe(true), WAIT);
  });

  it('übernimmt aus dem frisch gelesenen Quell-SSP, auch wenn das Hintergrundlesen den alten Stand zeigt', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const dialog = await chooseFromSecondVerbund(section);
    // Ohne Fokuswechsel und ohne Meldung liest der Hintergrund nicht; die Bestätigung liest selbst.
    await readStore(store => store.deleteDocument(sourceLocalId));
    fireEvent.click(dialog.getByRole('button', { name: 'Prozess übernehmen' }));
    expect(await dialog.findByRole('alert', undefined, WAIT)).toHaveTextContent('Quelle geändert');
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
  });

  it('liest die SSPs neu, wenn ein anderer Tab schreibt, und kennzeichnet das laufende Lesen', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    expect(await section.findAllByText('In 2 Verbünden beschrieben')).not.toHaveLength(0);
    await readStore(store => store.deleteDocument(sourceLocalId));
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const list = WorkspaceStore.prototype.listVerbuende;
    // Auch das Inventar liest die Verbünde neu; angehalten werden beide Lesungen, unabhängig von ihrer Reihenfolge.
    vi.spyOn(WorkspaceStore.prototype, 'listVerbuende').mockImplementation(async function (this: WorkspaceStore) { await held; return list.apply(this); });
    announceFromOtherTab();
    expect(await within(main()).findByText('Identitätsprüfung im Anwendungsbereich wird aktualisiert…', undefined, WAIT)).toBeInTheDocument();
    expect(section.getByText(/Wird aktualisiert…/)).toBeInTheDocument();
    release();
    await vi.waitFor(() => expect(section.queryByText('In 2 Verbünden beschrieben')).toBeNull(), WAIT);
    expect(within(main()).queryByText(/wird aktualisiert…/)).toBeNull();
  });

  it('speichert nicht, wenn der tatsächliche Quellverbund wechselt, auch wenn ein SSP im Bereich dieselbe UUID führt', async () => {
    await assignScope();
    const section = await open(targetSsp());
    // Ein weiteres SSP des Zielverbunds führt dieselbe Prozess-UUID; es belegt die Herkunft der Übernahme nicht.
    await add(seeded.verbundId, sourceSsp());
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    await unassign(seeded.otherVerbundId);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(PROCESS)).toBe(false);
  });

  it.each([
    ['dessen führender Verbund den Anwendungsbereich verlassen hat', true],
    ['auch wenn das führende SSP im Anwendungsbereich liegt', false],
  ])('speichert einen Prozess ohne Herkunftsvermerk nicht, %s', async (_case, leaves) => {
    await assignScope();
    const section = await open(targetSsp(), withSourceProcess);
    expect(await section.findByText('Beispielantrag bearbeiten', undefined, WAIT)).toBeInTheDocument();
    if (leaves) await unassign(seeded.otherVerbundId);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Die Herkunft eines übernommenen Prozesses ist nicht vermerkt/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(PROCESS)).toBe(false);
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('prüft einen übernommenen Prozess, dessen UUID zuvor eine entfernte technische Component trug', async () => {
    await assignScope();
    const technical = (target: unknown) => { components(target).push({ uuid: PROCESS, type: 'software', title: 'Fachverfahren', description: 'Technische Component', status: { state: 'operational' } }); };
    const section = await open(targetSsp(technical), draft => {
      components(draft).splice(components(draft).findIndex(item => item.uuid === PROCESS), 1);
      return draft;
    });
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten', undefined, WAIT)).toBeInTheDocument();
    await unassign(seeded.otherVerbundId);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    const stored = await readStore(store => store.getDocument(targetLocalId));
    expect(components(stored?.source).find(item => item.uuid === PROCESS)?.type).toBe('software');
  });

  /** Wartet, bis der Autosave den übernommenen Prozess samt Vermerk geschrieben hat, und schließt den Editor. */
  async function leaveAfterAutosave() {
    await vi.waitFor(async () => expect((await readStore(store => store.getDraft(targetLocalId)))?.adoptionOrigins).toEqual({ [PROCESS]: seeded.otherVerbundId }), WAIT);
    cleanup();
  }

  async function reopen() {
    renderWorkspaceArea(buildWorkspaceDocumentUrl(seeded.verbundId, targetLocalId), withLoadedCatalog(true));
    const reopened = within(await within(main()).findByRole('region', { name: 'Geschäftsprozesse' }, WAIT));
    expect(await reopened.findByText('Beispielantrag bearbeiten', undefined, WAIT)).toBeInTheDocument();
    return reopened;
  }

  it('behält den Herkunftsvermerk über das Verlassen des Editors und prüft danach die ursprüngliche Quelle', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    await leaveAfterAutosave();
    // Die ursprüngliche Quelle verlässt den Bereich; eine UUID-Kopie im Zielverbund ersetzt sie nicht.
    await add(seeded.verbundId, sourceSsp());
    await readStore(store => store.deleteDocument(sourceLocalId));
    await unassign(seeded.otherVerbundId);
    const reopened = await reopen();
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(PROCESS)).toBe(false);
    expect(reopened.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('speichert eine Übernahme nach erneutem Öffnen, auch wenn ein SSP in einem anderen Anwendungsbereich dieselbe UUID führt', async () => {
    await assignScope();
    const third = await readStore(store => store.createVerbund('Dritter Verbund'));
    const other = await readStore(store => store.createScope('Landesamt Süd'));
    await readStore(store => store.assignVerbuende(other.scopeId, { scopeSavedAt: other.savedAt, verbuende: [{ verbundId: third.verbundId, savedAt: third.savedAt }] }));
    await add(third.verbundId, sourceSsp());
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    await leaveAfterAutosave();
    await reopen();
    fireEvent.click(saveButton());
    await vi.waitFor(async () => expect(await storedProcess(PROCESS)).toBe(true), WAIT);
  });

  it('prüft die Quelle einer erneuten Übernahme, auch wenn die Prozess-UUID bereits gespeichert ist', async () => {
    await assignScope();
    const section = await open(withSourceProcess(targetSsp()));
    const row = within((await section.findByText('Beispielantrag bearbeiten', undefined, WAIT)).closest('details')!);
    fireEvent.click(row.getByRole('button', { name: 'Prozess entfernen…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Prozess entfernen' }));
    await vi.waitFor(() => expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull(), WAIT);
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    const before = (await readStore(store => store.getDocument(targetLocalId)))?.savedAt;
    await unassign(seeded.otherVerbundId);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    expect((await readStore(store => store.getDocument(targetLocalId)))?.savedAt).toBe(before);
  });

  it('bindet eine gespeicherte Übernahme nicht dauerhaft an ihren Quellverbund', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await adoptFromSecondVerbund(section);
    fireEvent.click(saveButton());
    await vi.waitFor(async () => expect(await storedProcess(PROCESS)).toBe(true), WAIT);
    await unassign(seeded.otherVerbundId);
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Geschäftsprozess hinzufügen' })).toBeEnabled(), WAIT);
    fireEvent.click(section.getByRole('button', { name: 'Geschäftsprozess hinzufügen' }));
    fireEvent.click(saveButton());
    await vi.waitFor(async () => {
      const stored = await readStore(store => store.getDocument(targetLocalId));
      expect(components(stored?.source)).toHaveLength(components(targetSsp()).length + 2);
    }, WAIT);
  });

  /**
   * Hält das Speichern im Warten auf den laufenden Autosave an. Währenddessen ersetzt der Nutzer die Übernahme aus dem
   * zweiten Verbund durch dieselbe UUID aus einem dritten Verbund desselben Anwendungsbereichs.
   */
  async function replaceAdoptionWhileSaving() {
    const third = await readStore(store => store.createVerbund('Dritter Verbund'));
    await add(third.verbundId, sourceSsp());
    await assignScope();
    const section = await open(targetSsp());
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const autosave = WorkspaceStore.prototype.autosaveDraft;
    const spy = vi.spyOn(WorkspaceStore.prototype, 'autosaveDraft').mockImplementationOnce(async function (this: WorkspaceStore, ...args) { await held; return autosave.apply(this, args); });
    await adoptFromSecondVerbund(section);
    await vi.waitFor(() => expect(spy).toHaveBeenCalled(), WAIT);
    fireEvent.click(saveButton());
    const row = within((await section.findByText('Beispielantrag bearbeiten')).closest('details')!);
    fireEvent.click(row.getByRole('button', { name: 'Prozess entfernen…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Prozess entfernen' }));
    await vi.waitFor(() => expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull(), WAIT);
    await adoptFromSecondVerbund(section, 'Dritter Verbund');
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    return { section, third: third.verbundId, release };
  }

  it('prüft beim Speichern die Quelle des geschriebenen Stands, auch wenn die Übernahme währenddessen ersetzt wird', async () => {
    const { section, release } = await replaceAdoptionWhileSaving();
    await unassign(seeded.otherVerbundId);
    release();
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(PROCESS)).toBe(false);
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('behält eine während des Speicherns ersetzte Übernahme samt Vermerk für das nächste Speichern', async () => {
    const { release, third } = await replaceAdoptionWhileSaving();
    release();
    await vi.waitFor(async () => expect(await storedProcess(PROCESS)).toBe(true), WAIT);
    await unassign(third);
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Nicht gespeichert: Ein übernommener Prozess stammt aus einem Verbund/, undefined, WAIT)).toBeInTheDocument();
  });

  it('speichert nach einem Restore in einem anderen Tab nicht über den wiederhergestellten Stand und behält den Arbeitsstand', async () => {
    await assignScope();
    const section = await open(targetSsp());
    const backup = await readStore(store => store.exportBackup());
    await adoptFromSecondVerbund(section);
    expect(await section.findByText('Beispielantrag bearbeiten')).toBeInTheDocument();
    // Der Restore vergibt neue Vergleichsstempel; der Vermerk dieses Editors entscheidet danach nichts mehr.
    await readStore(store => restoreWorkspaceBackup(store, new TextEncoder().encode(backup)));
    fireEvent.click(saveButton());
    expect(await within(main()).findByText('In einem anderen Tab geändert', undefined, WAIT)).toBeInTheDocument();
    expect(within(main()).queryByText(/Nicht gespeichert: Ein übernommener Prozess/)).toBeNull();
    expect(await storedProcess(PROCESS)).toBe(false);
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('speichert einen Prozess ohne Übernahmevermerk nicht, wenn die Bereichszuordnung beim Speichern nicht lesbar ist', async () => {
    await assignScope();
    const section = await open(targetSsp(), withSourceProcess);
    expect(await section.findByText('Beispielantrag bearbeiten', undefined, WAIT)).toBeInTheDocument();
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
    vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockRejectedValueOnce(new Error('nicht lesbar'));
    fireEvent.click(saveButton());
    expect(await within(main()).findByText(/Bereichszuordnung übernommener Prozesse ließ sich nicht lesen/, undefined, WAIT)).toBeInTheDocument();
    expect(await storedProcess(PROCESS)).toBe(false);
    expect(section.getByText('Beispielantrag bearbeiten')).toBeInTheDocument();
  });

  it('speichert einen selbst angelegten Geschäftsprozess, ohne andere SSPs zu lesen', async () => {
    await assignScope();
    const section = await open(targetSsp());
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
    fireEvent.click(section.getByRole('button', { name: 'Geschäftsprozess hinzufügen' }));
    const read = vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockRejectedValue(new Error('nicht lesbar'));
    fireEvent.click(saveButton());
    await vi.waitFor(async () => {
      const stored = await readStore(store => store.getDocument(targetLocalId));
      expect(components(stored?.source)).toHaveLength(components(targetSsp()).length + 1);
    }, WAIT);
    expect(read).not.toHaveBeenCalled();
  });

  it('bietet ohne Anwendungsbereich keine Übernahme an und nennt den Grund', async () => {
    const section = await open(targetSsp());
    expect(await section.findByText(/ist nicht verfügbar: Dieser Verbund ist keinem Anwendungsbereich zugeordnet/, undefined, WAIT)).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeDisabled();
    expect(section.queryByText(/Geschäftsprozesse der Institution/)).toBeNull();
  });

  it('bietet die Übernahme an, sobald ein anderer Tab den Verbund einem Anwendungsbereich zuordnet', async () => {
    const section = await open(targetSsp());
    expect(await section.findByText(/Dieser Verbund ist keinem Anwendungsbereich zugeordnet/, undefined, WAIT)).toBeInTheDocument();
    await assignScope();
    announceFromOtherTab();
    await vi.waitFor(() => expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeEnabled(), WAIT);
  });
});
