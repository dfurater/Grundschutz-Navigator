import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('@/adapters/oscalImportGate', async () => (await import('@/test/reviewTrailFixtures')).importGateMock());
import { WorkspaceStore, WORKSPACE_DATABASE_NAME } from '@/adapters/workspaceStore';
import type { AdoptionOrigins, VerbundId } from '@/domain/workspaceModel';
import { makeProcessCiaSsp } from '@/test/fixtures/processCia';
import { imported, value } from '@/test/reviewTrailFixtures';

// Bereichsprüfung übernommener Prozesse in der Schreibtransaktion von `saveDocument()` (GSPP-685).

const stores: WorkspaceStore[] = [];
afterEach(async () => { stores.splice(0).forEach(store => store.close()); await Dexie.delete(WORKSPACE_DATABASE_NAME); });

async function setup(scoped: readonly ('target' | 'source')[]) {
  const store = value(await WorkspaceStore.open()); stores.push(store);
  const target = value(await store.createVerbund('Ziel'));
  const source = value(await store.createVerbund('Quelle'));
  if (scoped.length > 0) {
    const scope = value(await store.createScope('Landesamt Nord'));
    const members = [target, source].filter((_, index) => scoped.includes(index === 0 ? 'target' : 'source'));
    value(await store.assignVerbuende(scope.scopeId, { scopeSavedAt: scope.savedAt, verbuende: members.map(({ verbundId, savedAt }) => ({ verbundId, savedAt })) }));
  }
  const added = value(await store.addDocument(target.verbundId, await imported(makeProcessCiaSsp('1.2.2')), 'export-ready'));
  // Vorhandene Bindung und vorhandener Entwurf: Der Abbruch muss beide unverändert lassen.
  value(await store.setBinding({ fromLocalId: added.localId, pointer: '/system-security-plan/metadata/title', href: 'Synthetischer SSP für Prozess-CIA', target: { kind: 'class-1', artifactKey: 'catalog-gspp' } }, added.savedAt));
  const envelope = value(await store.getDocument(added.localId))!;
  const draft = value(await store.autosaveDraft(envelope.localId, envelope.savedAt, null, { synthetic: 'Entwurf' }));
  const save = async (sources: readonly VerbundId[]) => store.saveDocument(envelope.localId, envelope.savedAt, draft.savedAt, await imported(makeProcessCiaSsp('1.2.2')), undefined, undefined, { adoptionSources: sources });
  return { store, source: source.verbundId, target: target.verbundId, save };
}

it.each([
  ['dem Zielverbund ein Anwendungsbereich fehlt', ['source'] as const],
  ['der Quellverbund keinem Anwendungsbereich angehört', ['target'] as const],
  ['kein Verbund einem Anwendungsbereich angehört', [] as const],
])('weist das Speichern ab und lässt den Bestand unverändert, wenn %s', async (_case, scoped) => {
  const { store, source, save } = await setup(scoped);
  const before = value(await store.exportBackup());
  expect(before).toContain('/system-security-plan/metadata/title');
  expect(before).toContain('Entwurf');
  expect(await save([source])).toMatchObject({ ok: false, diagnostic: { code: 'SSP_PROCESS_ADOPT_SCOPE_CHANGED' } });
  expect(value(await store.exportBackup())).toBe(before);
  // Kontrolle: Ohne übernommene Prozesse speichert derselbe Zustand.
  expect((await save([])).ok).toBe(true);
});

it('speichert, wenn Ziel- und Quellverbund demselben Anwendungsbereich angehören', async () => {
  const { source, save } = await setup(['target', 'source']);
  expect((await save([source])).ok).toBe(true);
});

it('weist den Dokumentverbund selbst als Quellverbund ab', async () => {
  const { store, target, save } = await setup(['target', 'source']);
  const before = value(await store.exportBackup());
  expect(await save([target])).toMatchObject({ ok: false, diagnostic: { code: 'SSP_PROCESS_ADOPT_SCOPE_CHANGED' } });
  expect(value(await store.exportBackup())).toBe(before);
});

it('meldet ein Speichern anderen Tabs, ein Autosave nicht', async () => {
  const { store, save } = await setup([]);
  const received: unknown[] = [];
  const otherTab = new BroadcastChannel('gspp-workspace-change');
  otherTab.onmessage = event => { received.push(event.data); };
  try {
    const saved = value(await save([]));
    await vi.waitFor(() => expect(received).toHaveLength(1));
    value(await store.autosaveDraft(saved.localId, saved.savedAt, null, { synthetic: 'Entwurf nach dem Speichern' }));
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(received).toHaveLength(1);
  } finally { otherTab.close(); }
});

it('schreibt Herkunftsvermerke mit dem Entwurf und weist fehlerhafte Vermerke ab', async () => {
  const { store, source } = await setup([]);
  const [summary] = value(await store.listDocuments(value(await store.listVerbuende()).find(row => row.name === 'Ziel')!.verbundId));
  const draft = value(await store.getDraft(summary.localId))!;
  const process = 'aaaaaaaa-0000-4000-8000-0000000000b1';
  const written = value(await store.autosaveDraft(summary.localId, summary.savedAt, draft.savedAt, { synthetic: 'Übernahme' }, { [process]: source }));
  expect(value(await store.getDraft(summary.localId))?.adoptionOrigins).toEqual({ [process]: source });
  const empty = value(await store.autosaveDraft(summary.localId, summary.savedAt, written.savedAt, { synthetic: 'ohne' }, {}));
  expect(empty).not.toHaveProperty('adoptionOrigins');
  const stored = value(await store.getDraft(summary.localId));
  for (const invalid of [{ [process]: 'Quelle' as VerbundId }, [], null] as unknown as AdoptionOrigins[]) {
    expect(await store.autosaveDraft(summary.localId, summary.savedAt, empty.savedAt, { synthetic: 'falsch' }, invalid))
      .toMatchObject({ ok: false, diagnostic: { code: 'WORKSPACE_DRAFT_INVALID' } });
    expect(value(await store.getDraft(summary.localId))).toEqual(stored);
  }
});
