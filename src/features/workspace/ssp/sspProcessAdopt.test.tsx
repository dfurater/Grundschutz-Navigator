import 'fake-indexeddb/auto';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceStore } from '@/adapters/workspaceStore';
import { buildWorkspaceDocumentUrl } from '@/app/routes';
import type { JsonObject } from '@/domain/jsonGuards';
import { readSspValue } from '@/domain/sspAuthoring';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { mainLandmark as main, renderWorkspaceArea, withLoadedCatalog } from '@/test/renderWorkspaceArea';
import { readStore, resetWorkspace, seedWorkspace, type SeededWorkspace } from '@/test/workspaceAreaFixture';

vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/workspaceNodeWorkers')).inProcessImportGate());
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
async function open(target: unknown) {
  sourceLocalId = (await add(seeded.otherVerbundId, sourceSsp())).localId;
  const document = await add(seeded.verbundId, target);
  targetLocalId = document.localId;
  renderWorkspaceArea(buildWorkspaceDocumentUrl(seeded.verbundId, document.localId), withLoadedCatalog(true));
  const section = within(await within(main()).findByRole('region', { name: 'Geschäftsprozesse' }, WAIT));
  return section;
}

async function chooseFromSecondVerbund(section: Awaited<ReturnType<typeof open>>) {
  const button = await section.findByRole('button', { name: 'Prozess übernehmen…' }, WAIT);
  await vi.waitFor(() => expect(button).toBeEnabled(), WAIT);
  fireEvent.click(button);
  const dialog = within(await screen.findByRole('alertdialog'));
  fireEvent.change(dialog.getByRole('combobox', { name: 'Quellverbund' }), { target: { value: (dialog.getByRole('option', { name: 'Zweiter Verbund' }) as HTMLOptionElement).value } });
  fireEvent.click(dialog.getByRole('checkbox', { name: /Beispielantrag bearbeiten/ }));
  return dialog;
}

/** Lässt das nächste Hintergrundlesen der SSPs scheitern, wie ein vorübergehend gesperrter Speicher. */
async function failNextRead() {
  vi.spyOn(WorkspaceStore.prototype, 'listDocuments').mockRejectedValueOnce(new Error('nicht lesbar'));
  fireEvent.focus(globalThis as unknown as Window);
}

async function storedProcess(uuid: string) {
  const stored = await readStore(store => store.getDocument(targetLocalId));
  return components(stored?.source).some(item => item.uuid === uuid);
}

function saveButton() { return within(main()).getAllByRole('button', { name: 'Speichern' })[0]; }

async function adoptFromSecondVerbund(section: Awaited<ReturnType<typeof open>>) {
  const dialog = await chooseFromSecondVerbund(section);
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
    expect(await dialog.findByRole('alert', undefined, WAIT)).toHaveTextContent('Zuordnung nicht lesbar');
    expect(section.queryByText('Beispielantrag bearbeiten')).toBeNull();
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

  it('bietet ohne Anwendungsbereich keine Übernahme an und nennt den Grund', async () => {
    const section = await open(targetSsp());
    expect(await section.findByText(/ist nicht verfügbar: Dieser Verbund ist keinem Anwendungsbereich zugeordnet/, undefined, WAIT)).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Prozess übernehmen…' })).toBeDisabled();
    expect(section.queryByText(/Geschäftsprozesse der Institution/)).toBeNull();
  });
});
