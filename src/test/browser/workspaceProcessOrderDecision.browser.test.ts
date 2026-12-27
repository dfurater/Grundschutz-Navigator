import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkspaceStore } from '@/adapters/workspaceStore';
import type { MethodikDecisionInput, MethodikStand } from '@/domain/methodikDecision';
import type { ScopeId, VerbundId } from '@/domain/workspaceModel';
import { marked } from '@/test/browser/methodikDecisionFixtures';
import { open, value } from '@/test/browser/workspaceStoreFixtures';
import { orderSsp, type OrderProcess } from '@/test/fixtures/processOrder';

const conflict = { ok: false, diagnostic: { code: 'WORKSPACE_SAVE_CONFLICT' } };
const invalid = { ok: false, diagnostic: { code: 'WORKSPACE_SCOPE_INVALID' } };
const day = '2026-12-02';
const P1 = { uuid: '10000000-0000-4000-8000-000000000001', id: 'P-01', title: 'Antragsbearbeitung' };
const P2 = { uuid: '10000000-0000-4000-8000-000000000002', id: 'P-02', title: 'Rechnungsstellung' };
const ROOT = '20000000-0000-4000-8000-000000000001';

// Der Node-Lauf importiert alle Speichertests in eine Datei; der Aufbau gilt nur hier.
describe('Freigabe der Gesamtreihenfolge', () => {
  let store: WorkspaceStore;
  let scopeId: ScopeId;
  let verbundId: VerbundId;
  beforeEach(async () => {
    store = await open();
    const scope = value(await store.createScope('Landesamt Nord'));
    scopeId = scope.scopeId;
    const updated = value(await store.saveScopeItem(scopeId, scope.savedAt, marked));
    ({ verbundId } = value(await store.createVerbund('Rechenzentrum Nord', updated)));
  });

  const document = (source: Record<string, unknown>) => ({ source, context: { trustClass: 'class-2-local-user' }, rootType: 'system-security-plan', oscalVersion: '1.2.2' }) as const;
  const add = async (processes: readonly OrderProcess[]) => value(await store.addDocument(verbundId, document(await orderSsp(ROOT, processes))));
  const read = async () => value(await store.readMethodikStand({ kind: 'process-order', scopeId }, day));
  const declaration = { subject: { kind: 'process-order', scopeId: '' as ScopeId }, roleItemId: marked.itemId, party: 'Leitung', reason: 'Begründete Wahl', decidedAt: '2026-12-01T12:00:00Z' } as const;
  const approval = (stand: MethodikStand): MethodikDecisionInput => ({ ...declaration, subject: { kind: 'process-order', scopeId }, decision: 'approved', boundHash: stand.result.current!.hash });
  const expectation = (stand: MethodikStand) => ({ savedAt: stand.scope.savedAt, lastSequence: stand.decisions.length, hash: stand.result.current!.hash, documents: stand.order!.documents });

  it('schreibt die Freigabe mit Hash und vollständiger Projektion des gelesenen Stands', async () => {
    await add([{ ...P1, priority: 1 }, { ...P2, priority: 2 }]);
    const stand = await read();
    expect(stand).toMatchObject({ result: { state: 'none' }, order: { state: 'documented' }, members: [{ verbundId }] });
    const row = value(await store.appendMethodikDecision(approval(stand), expectation(stand)));
    expect(row).toMatchObject({ sequence: 1, boundHash: stand.result.current!.hash, projection: stand.result.current!.projection });
    expect(await read()).toMatchObject({ result: { state: 'approved' }, order: { state: 'approved' } });
  });

  it('verwirft jede Abweichung vom gelesenen Stand, ohne etwas zu schreiben', async () => {
    const { localId, savedAt } = await add([{ ...P1, priority: 1 }]);
    const stand = await read();
    const refused = async (input: MethodikDecisionInput, expected: Parameters<WorkspaceStore['appendMethodikDecision']>[1]) => {
      const before = value(await store.exportBackup());
      expect(await store.appendMethodikDecision(input, expected)).toMatchObject(conflict);
      expect(value(await store.exportBackup())).toBe(before);
    };
    for (const patch of [{ savedAt: '' }, { lastSequence: 1 }, { hash: 'abweichend' }, { documents: [] }, { documents: undefined }]) {
      await refused(approval(stand), { ...expectation(stand), ...patch });
    }
    // Neuserialisierung mit gleichem Hash: Der gelesene Stand ist trotzdem nicht mehr der gespeicherte.
    const { source } = value(await store.getDocument(localId))!;
    const saved = value(await store.saveDocument(localId, savedAt, null, document(structuredClone(source) as Record<string, unknown>)));
    expect((await read()).result.current!.hash).toBe(stand.result.current!.hash);
    await refused(approval(stand), expectation(stand));
    // Geänderte Priorität.
    value(await store.saveDocument(localId, saved.savedAt, null, document(await orderSsp(ROOT, [{ ...P1, priority: 1 }, { ...P2, priority: 2 }]))));
    await refused(approval(stand), expectation(stand));
    expect(value(await store.listMethodikDecisions(scopeId))).toEqual([]);
  });

  it('schreibt bei zwei gleichzeitigen Freigaben genau eine', async () => {
    await add([{ ...P1, priority: 1 }]);
    const stand = await read();
    const second = await open();
    const results = await Promise.all([store, second].map(db => db.appendMethodikDecision(approval(stand), expectation(stand))));
    expect(results.filter(result => !result.ok)).toMatchObject([conflict]);
    expect(value(await store.listMethodikDecisions(scopeId))).toHaveLength(1);
  });

  it.each([
    ['open', [{ ...P1, priority: 1 }, P2]],
    ['open', []],
    ['conflict', [{ ...P1, priority: 1 }, { ...P2, priority: 1 }]],
  ] as const)('nimmt im Zustand %s keine Freigabe an', async (state, processes) => {
    await add(processes);
    const stand = await read();
    expect(stand.order!.state).toBe(state);
    expect(await store.appendMethodikDecision(approval(stand), expectation(stand))).toMatchObject(invalid);
    expect(value(await store.listMethodikDecisions(scopeId))).toEqual([]);
  });

  it('nimmt eine Freigabe zurück und gibt denselben Stand danach nicht wieder frei', async () => {
    const { localId, savedAt, source } = await add([{ ...P1, priority: 1 }]);
    const documented = await read();
    const { decisionId } = value(await store.appendMethodikDecision(approval(documented), expectation(documented)));
    const approved = await read();
    const withdrawal = { ...declaration, subject: { kind: 'process-order', scopeId }, decision: 'withdrawn', withdraws: decisionId } as const;
    value(await store.appendMethodikDecision(withdrawal, expectation(approved)));
    expect((await read()).order!.state).toBe('withdrawn');
    expect(await store.appendMethodikDecision(withdrawal, expectation(await read()))).toMatchObject(conflict);
    const changed = value(await store.saveDocument(localId, savedAt, null, document(await orderSsp(ROOT, [{ ...P1, priority: 1 }, { ...P2, priority: 2 }]))));
    expect((await read()).order!.state).toBe('withdrawn');
    value(await store.saveDocument(localId, changed.savedAt, null, document(source as Record<string, unknown>)));
    const again = await read();
    expect(again.result.current!.hash).toBe(documented.result.current!.hash);
    expect(again.order!.state).toBe('withdrawn');
  });

  it('nimmt eine Freigabe bei offener, nicht aber bei widersprüchlicher Reihenfolge zurück', async () => {
    const { localId, savedAt } = await add([{ ...P1, priority: 1 }]);
    const documented = await read();
    const { decisionId } = value(await store.appendMethodikDecision(approval(documented), expectation(documented)));
    const withdrawal = { ...declaration, subject: { kind: 'process-order', scopeId }, decision: 'withdrawn', withdraws: decisionId } as const;
    const { savedAt: next } = value(await store.saveDocument(localId, savedAt, null, document(await orderSsp(ROOT, [{ ...P1, priority: 1 }, { ...P2, priority: 1 }]))));
    expect(await store.appendMethodikDecision(withdrawal, expectation(await read()))).toMatchObject(invalid);
    expect(value(await store.listMethodikDecisions(scopeId))).toHaveLength(1);
    value(await store.saveDocument(localId, next, null, document(await orderSsp(ROOT, [{ ...P1, priority: 1 }, P2]))));
    value(await store.appendMethodikDecision(withdrawal, expectation(await read())));
  });
});
