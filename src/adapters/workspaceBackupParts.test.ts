import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InProcessBackupWorker } from '@/test/inProcessBackupWorker';
import { closeWorkspace, decisionStates, openWorkspace, rowId, seedDecisions, seedDocuments, value } from '@/test/workspacePartsFixture';
import { exportWorkspaceBackupFile, measureVerbundBackup, measureWorkspaceBackup } from '@/adapters/workspaceBackupPartExport';
import { WORKSPACE_DATABASE_NAME, WorkspaceStore } from '@/adapters/workspaceStore';

// Kleine Grenzen erreichen jede Teilanzahl ohne große Bestände; die echten Grenzen prüft `workspaceBackupParts.nodeBudget.test.ts`.
const limits = vi.hoisted(() => ({ bytes: 0, nodes: 0, parts: 0 }));
vi.mock('@/domain/class2ImportLimits.mjs', async importOriginal => {
  const original = await importOriginal<typeof import('@/domain/class2ImportLimits.mjs')>();
  return {
    ...original,
    get WORKSPACE_BACKUP_MAX_PARTS() { return limits.parts || original.WORKSPACE_BACKUP_MAX_PARTS; },
    get WORKSPACE_BACKUP_MAX_BYTES() { return limits.bytes || original.WORKSPACE_BACKUP_MAX_BYTES; },
    CLASS_2_IMPORT_LIMITS: { ...original.CLASS_2_IMPORT_LIMITS, get maxNodes() { return limits.nodes || original.CLASS_2_IMPORT_LIMITS.maxNodes; } },
  };
});
vi.mock('@/adapters/reviewTrailWork', async () => (await import('@/test/workspaceNodeWorkers')).inProcessReviewTrailWork());

const STAMP = '2026-10-16T12:00:00.000Z';
const STORES = ['methodikScopes', 'methodikDecisions', 'verbuende', 'documents', 'drafts', 'bindings', 'reviewTrail', 'reviewBaseline', 'workspaceMeta'];
type Part = Record<string, Record<string, unknown>[]> & { part: number; parts: number; backupId: string };
const size = (text: string) => new TextEncoder().encode(text).byteLength;
const lines = (text: string) => text.split('\n').map(line => JSON.parse(line) as Part);
const join = (parts: readonly unknown[]) => parts.map(part => JSON.stringify(part)).join('\n');
const code = (diagnostic: string) => ({ ok: false, diagnostic: { code: diagnostic } });
const LIMIT = code('WORKSPACE_BACKUP_LIMIT_EXCEEDED');

let store: WorkspaceStore;
let db: Dexie;
beforeEach(async () => {
  vi.stubGlobal('Worker', InProcessBackupWorker);
  limits.bytes = 0;
  limits.nodes = 0;
  limits.parts = 0;
  ({ store, db } = await openWorkspace());
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); InProcessBackupWorker.instances.length = 0; });

const exported = async () => {
  const { file, multipart } = value(await store.exportBackupFile());
  return { text: await file.text(), multipart };
};
const measured = () => db.transaction('r', db.tables, async () => measureWorkspaceBackup(db));
const restore = async (text: string, target = store) => {
  const preview = await target.previewRestoreFile(new Blob([text]));
  if (!preview.ok) return preview;
  return preview.value.kind === 'workspace' ? target.restoreBackup(preview.value) : target.restoreVerbundBackup(preview.value);
};
/** Füllt den Bestand mit Verbünden, von denen jeder einen Teil belegt, bis er genau `parts` Teile braucht. */
async function fillParts(parts: number, bytes: number): Promise<void> {
  limits.bytes = bytes;
  for (let index = 0; index <= parts; index++) {
    const current = (await measured()).parts;
    if (current === parts) return;
    if (current > parts) break;
    await db.table('verbuende').add({ verbundId: rowId(9, index), name: 'x'.repeat(bytes - 700), createdAt: STAMP, savedAt: STAMP });
  }
  throw new Error(`Keine Aufteilung in ${parts} Teile`);
}

describe('Formatwahl und Aufteilung', () => {
  it('liefert bis einschließlich beider Grenzen die heutige Einzeldatei und darüber Teile', async () => {
    const verbundId = await seedDocuments(db, 2);
    const cases = [
      { today: () => store.exportBackup(), file: () => store.exportBackupFile() },
      { today: () => store.exportVerbundBackup(verbundId), file: () => store.exportVerbundBackupFile(verbundId) },
    ];
    for (const { today, file } of cases) {
      limits.bytes = 0;
      const single = value(await today());
      const nodes = (entry: unknown): number => entry !== null && typeof entry === 'object' ? 1 + Object.values(entry).reduce<number>((sum, child) => sum + nodes(child), 0) : 1;
      for (const [key, exact] of [['bytes', size(single)], ['nodes', nodes(JSON.parse(single))]] as const) {
        limits[key] = exact;
        const fits = value(await file());
        expect(fits.multipart).toBe(false);
        expect(await fits.file.text()).toBe(single);
        limits[key] = exact - 1;
        expect(await today()).toMatchObject(LIMIT);
        const split = value(await file());
        expect(split.multipart).toBe(true);
        expect((await split.file.text()).startsWith('{"format":"gspp-workspace-part"')).toBe(true);
        limits[key] = 0;
      }
    }
  });

  it('schreibt geschlossene Teile in fester Reihenfolge, misst sie vorab genau und ändert je Export nur die Kennung', async () => {
    await seedDocuments(db, 3, 'Ümläut');
    await fillParts(4, 24_000);
    const { text } = await exported();
    const parts = lines(text);
    expect(await measured()).toMatchObject({ parts: 4, bytes: size(text) });
    parts.forEach((part, index) => {
      expect(Object.keys(part)).toEqual(['format', 'storageSchemaVersion', 'kind', 'backupId', 'part', 'parts', ...STORES]);
      expect(part).toMatchObject({ kind: 'workspace', storageSchemaVersion: 13, part: index + 1, parts: 4, backupId: parts[0].backupId });
      expect(STORES.some(name => part[name].length > 0)).toBe(true);
    });
    text.split('\n').forEach(line => expect(size(line)).toBeLessThanOrEqual(limits.bytes));
    const again = (await exported()).text;
    const secondId = lines(again)[0].backupId;
    expect(secondId).not.toBe(parts[0].backupId);
    expect(again.replaceAll(secondId, parts[0].backupId)).toBe(text);
  });

  it('beginnt einen Teil an der Grenze der Quellknoten und an der der übrigen Knoten', async () => {
    await seedDocuments(db, 2);
    const total = await measured();
    expect(total.sourceNodes).toBeGreaterThan(0);
    limits.nodes = Math.max(total.sourceNodes, total.otherNodes) - 1;
    expect((await measured()).parts).toBeGreaterThan(1);
    expect((await exported()).multipart).toBe(true);
  });

  it('bricht bei einer zu großen Zeile und bei mehr als vier Teilen ab', async () => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    expect((await exported()).multipart).toBe(true);
    await db.table('verbuende').add({ verbundId: rowId(8, 1), name: 'x'.repeat(limits.bytes - 700), createdAt: STAMP, savedAt: STAMP });
    expect(await store.exportBackupFile()).toMatchObject(LIMIT);
    await expect(measured()).rejects.toMatchObject({ code: 'WORKSPACE_BACKUP_LIMIT_EXCEEDED' });
    ({ store, db } = await openWorkspace());
    limits.bytes = 2000;
    await db.table('verbuende').add({ verbundId: rowId(9, 1), name: 'x'.repeat(2000), createdAt: STAMP, savedAt: STAMP });
    expect(await store.exportBackupFile()).toMatchObject(LIMIT);
  });

  it('nimmt alle Teile aus dem Stand vor einem Schreibvorgang während des Exports', async () => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    const before = (await exported()).text;
    let settled = false;
    const running = store.exportBackupFile().finally(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve));
    expect(settled).toBe(false);
    const writing = db.table('drafts').clear();
    const during = await value(await running).file.text();
    await writing;
    expect(during.replaceAll(lines(during)[0].backupId, lines(before)[0].backupId)).toBe(before);
    expect((await exported()).text).not.toContain('"incomplete"');
  });

  it('sichert keine ungültige Zeile in Teilen', async () => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    await db.table('drafts').add({ localId: rowId(7, 7), savedAt: '2026-10-16T12:00:00.000Z', source: {} });
    expect(await store.exportBackupFile()).toMatchObject(code('WORKSPACE_BACKUP_INVALID'));
  });
});

describe('Wiederherstellung aus Teilen', () => {
  it('weist fünf vollständige Teile aus dem Entwicklungsformat auch unter der Dateigrößengrenze ohne Bestandsänderung ab', async () => {
    await seedDocuments(db, 3);
    // R29: Der letzte Pages-Stand vor Einführung der Mehrteil-API (#731, nur develop) exportiert ausschließlich Einzeldateien.
    // Deployment 8861802387: https://github.com/dfurater/Grundschutz-Navigator/actions/runs/51947196442/job/160610716099
    // https://github.com/dfurater/Grundschutz-Navigator/blob/19b610417ee12fdfa32fbfa6170b6914c073c137/src/adapters/workspaceStore.ts#L268-L270
    limits.parts = 8;
    await fillParts(5, 24_000);
    const { text } = await exported();
    expect(lines(text)).toHaveLength(5);
    const file = new Blob([text]);
    value(await store.previewRestoreFile(file));
    limits.parts = 0;
    limits.bytes = 0;
    const before = value(await store.exportBackup());
    expect(await store.previewRestoreFile(file)).toMatchObject(code('WORKSPACE_BACKUP_INVALID'));
    expect(value(await store.exportBackup())).toBe(before);
  });

  it.each([[3, 10_000], [4, 6_000]])('erhält Inhalt, Aufteilung und Entscheidungszustände über genau %i Teile', async (parts, bytes) => {
    const { scope, subjects } = await seedDecisions(store, 'Begründung '.repeat(60).trim());
    await seedDocuments(db, 3, 'Ümläut', scope);
    const states = await decisionStates(store, subjects);
    expect(states.map(row => row.state)).toEqual(['stale', 'withdrawn', 'stale']);
    expect(states[2].causes).toContain('Geltung abgelaufen');
    await fillParts(parts, bytes);
    const before = (await exported()).text;
    // Verbund, Dokumente und Vergleichsbasen stehen in verschiedenen Teilen und verweisen aufeinander.
    const firstPart = (name: string) => lines(before).findIndex(part => part[name].length > 0);
    if (parts === 4) expect(new Set(['verbuende', 'documents', 'reviewBaseline'].map(firstPart)).size).toBe(3);
    const databaseId = lines(before).at(-1)!.workspaceMeta[0].databaseId;
    // Leeres zweites Profil: Der Inhalt kommt vollständig aus der Datei.
    await closeWorkspace();
    ({ store, db } = await openWorkspace());
    const progress: unknown[] = [];
    const preview = value(await store.previewRestoreFile(new Blob([before]), { onProgress: step => progress.push(step) }));
    expect(progress).toEqual(Array.from({ length: parts }, (_, index) => ({ checked: index + 1, total: parts })));
    expect(InProcessBackupWorker.instances).toHaveLength(1);
    if (preview.kind !== 'workspace') throw new Error('Falsche Art');
    value(await store.restoreBackup(preview));
    expect(await decisionStates(store, subjects)).toEqual(states);
    const after = (await exported()).text;
    const contents = (text: string) => lines(text).map(part => ({ ...part, backupId: '', workspaceMeta: part.workspaceMeta.map(row => ({ ...row, savedAt: '', databaseId: '' })) }));
    expect(contents(after)).toEqual(contents(before));
    expect(databaseId).not.toBe(lines(after).at(-1)!.workspaceMeta[0].databaseId);
  });

  it('stellt eine Verbundsicherung mit Bereich und Entscheidungen aus Teilen wieder her', async () => {
    const { scope, subjects } = await seedDecisions(store);
    const verbundId = await seedDocuments(db, 3, 'Dokument', scope);
    const states = await decisionStates(store, subjects);
    limits.bytes = 9000;
    const { file, multipart } = value(await store.exportVerbundBackupFile(verbundId));
    const text = await file.text();
    expect(multipart).toBe(true);
    expect(await db.transaction('r', db.tables, async () => measureVerbundBackup(db, verbundId))).toMatchObject({ parts: lines(text).length, bytes: size(text) });
    expect(text).toContain('"kind":"verbund"');
    ({ store, db } = await openWorkspace());
    value(await restore(text));
    expect(await decisionStates(store, subjects)).toEqual(states);
    const again = await value(await store.exportVerbundBackupFile(verbundId)).file.text();
    expect(again.replaceAll(lines(again)[0].backupId, lines(text)[0].backupId)).toBe(text);
  });

  it('ordnet Freigabe und Rücknahme aus verschiedenen Teilen derselben Entscheidung zu', async () => {
    const { subjects } = await seedDecisions(store, 'x'.repeat(2000));
    const states = await decisionStates(store, subjects);
    limits.bytes = 4000;
    const { text } = await exported();
    const partOf = (find: (row: Record<string, unknown>) => boolean) => lines(text).findIndex(part => part.methodikDecisions.some(find));
    const withdrawal = lines(text).flatMap(part => part.methodikDecisions).find(row => row.decision === 'withdrawn')!;
    expect(partOf(row => row.decisionId === withdrawal.decisionId)).not.toBe(partOf(row => row.decisionId === withdrawal.withdraws));
    ({ store, db } = await openWorkspace());
    value(await restore(text));
    expect(await decisionStates(store, subjects)).toEqual(states);
  });

  it('beendet beim Abbruch den Worker, schreibt nichts und erlaubt sofort eine neue Prüfung', async () => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    const { text } = await exported();
    const controller = new AbortController();
    const checked: number[] = [];
    const read = new Blob([text]);
    const slices = vi.spyOn(read, 'slice');
    const cancelled = await store.previewRestoreFile(read, { signal: controller.signal, onProgress: step => { checked.push(step.checked); if (step.checked === 2) controller.abort(); } });
    expect(cancelled).toMatchObject(code('WORKSPACE_OPERATION_CANCELLED'));
    expect(checked).toEqual([1, 2]);
    // Formatpräfix und zwei Teile; der dritte wird nicht mehr gelesen.
    expect(slices).toHaveBeenCalledTimes(3);
    const late = new AbortController();
    expect(await store.previewRestoreFile(new Blob([text]), { signal: late.signal, onProgress: step => { if (step.checked === step.total) late.abort(); } }))
      .toMatchObject(code('WORKSPACE_OPERATION_CANCELLED'));
    expect(InProcessBackupWorker.instances.map(worker => worker.terminated)).toEqual([true, true]);
    const unchanged = (await exported()).text;
    expect(unchanged.replaceAll(lines(unchanged)[0].backupId, lines(text)[0].backupId)).toBe(text);
    // Der Abbruch geht der Dateigrenze und einem Lesefehler vor.
    const unreadable = new Blob([text]);
    vi.spyOn(unreadable, 'slice').mockImplementation(() => { throw new DOMException('PRIVATE_SENTINEL', 'NotReadableError'); });
    for (const file of [new Blob([text]), new Blob([text, 'x'.repeat(4 * limits.bytes)]), unreadable]) {
      expect(await store.previewRestoreFile(file, { signal: controller.signal })).toMatchObject(code('WORKSPACE_OPERATION_CANCELLED'));
    }
    expect(await store.previewRestoreFile(unreadable)).toMatchObject(code('WORKSPACE_BACKUP_INPUT_REJECTED'));
    expect(InProcessBackupWorker.instances).toHaveLength(2);
    value(await store.previewRestoreFile(new Blob([text])));
  });

  it.each(['text', 'arrayBuffer'] as const)('meldet den Abbruch schon während einer hängenden Lesung mit %s und liest danach nicht weiter', async method => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    const file = new Blob([(await exported()).text]);
    const controller = new AbortController();
    const onProgress = vi.fn();
    const slice = file.slice.bind(file);
    let resume = () => {};
    const slices = vi.spyOn(file, 'slice').mockImplementation((...range) => {
      const chunk = slice(...range);
      const read = chunk[method].bind(chunk) as () => Promise<never>;
      chunk[method] = async () => {
        await new Promise<void>(resolve => { resume = resolve; controller.abort(); });
        return read();
      };
      return chunk;
    });
    expect(await store.previewRestoreFile(file, { signal: controller.signal, onProgress })).toMatchObject(code('WORKSPACE_OPERATION_CANCELLED'));
    const started = slices.mock.calls.length;
    resume();
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(slices).toHaveBeenCalledTimes(started);
    expect(onProgress).not.toHaveBeenCalled();
    expect(InProcessBackupWorker.instances).toHaveLength(0);
  }, 2000);

  it('gibt jeden gelesenen Abschnitt an den Worker ab, bevor der nächste gelesen wird', async () => {
    await seedDocuments(db, 3);
    await fillParts(4, 24_000);
    const file = new Blob([(await exported()).text]);
    const held: ArrayBuffer[] = [];
    const slice = file.slice.bind(file);
    vi.spyOn(file, 'slice').mockImplementation((...range) => {
      const chunk = slice(...range);
      const read = chunk.arrayBuffer.bind(chunk);
      chunk.arrayBuffer = async () => {
        // Übertragene Puffer sind abgetrennt und haben die Länge 0.
        expect(held.map(buffer => buffer.byteLength)).toEqual(held.map(() => 0));
        const buffer = await read();
        expect(buffer.byteLength).toBeLessThanOrEqual(limits.bytes + 1);
        held.push(buffer);
        return buffer;
      };
      return chunk;
    });
    value(await store.previewRestoreFile(file));
    expect(held).toHaveLength(4);
  });

  describe('Ablehnung ohne Schreibvorgang', () => {
    let parts: Part[];
    beforeEach(async () => {
      const seeded = await seedDecisions(store, 'Begründung '.repeat(60).trim());
      await seedDocuments(db, 3, 'Dokument', seeded.scope);
      await fillParts(4, 24_000);
      parts = lines((await exported()).text);
    });
    const last = () => parts.at(-1)!;
    const holding = (name: string) => parts.find(part => part[name].length > 0)!;
    const INVALID = 'WORKSPACE_BACKUP_INVALID';

    const rejected: [string, string, () => string][] = [
      ['vertauschte Teile', INVALID, () => join([parts[1], parts[0], ...parts.slice(2)])],
      ['einen doppelten Teil', INVALID, () => join([parts[0], parts[0], ...parts.slice(1)])],
      ['Teile verschiedener Sicherungen', INVALID, () => join([parts[0], { ...parts[1], backupId: crypto.randomUUID() }, ...parts.slice(2)])],
      ['Teile verschiedener Arten', INVALID, () => join([parts[0], { ...parts[1], kind: 'verbund' }, ...parts.slice(2)])],
      ['eine wechselnde Teilanzahl', INVALID, () => join([parts[0], { ...parts[1], parts: 3 }, ...parts.slice(2)])],
      ['ein beschädigtes Zeichen', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts).replace('"part":2', '"part";2')],
      ['ein Fremdfeld', INVALID, () => join([{ ...parts[0], extra: true }, ...parts.slice(1)])],
      ['ein fehlendes Store-Array', INVALID, () => join([{ ...parts[0], drafts: undefined }, ...parts.slice(1)])],
      ['einen leeren Teil', INVALID, () => join([Object.fromEntries(Object.entries(parts[0]).map(([key, entry]) => [key, Array.isArray(entry) ? [] : entry])), ...parts.slice(1)])],
      ['eine doppelte Entscheidungs-ID in anderer Schreibweise', INVALID, () => {
        const rows = parts.flatMap(part => part.methodikDecisions);
        rows.sort((a, b) => String(a.decisionId) < String(b.decisionId) ? -1 : 1);
        rows[0].decisionId = 'AAAAAAAA-0000-4000-8000-000000000001';
        rows.at(-1)!.decisionId = 'aaaaaaaa-0000-4000-8000-000000000001';
        rows.slice(1, -1).forEach((row, index) => { row.decisionId = `BBBBBBBB-0000-4000-8000-00000000000${index}`; });
        return join(parts);
      }],
      ['eine Entscheidung zu einem fremden Bereich', INVALID, () => {
        const row = holding('methodikDecisions').methodikDecisions[0] as { scopeId: string; subject: { scopeId: string } };
        row.scopeId = row.subject.scopeId = crypto.randomUUID();
        return join(parts);
      }],
      ['einen Verbund zu einem fremden Bereich', INVALID, () => {
        holding('verbuende').verbuende[0].scopeId = crypto.randomUUID();
        return join(parts);
      }],
      ['einen Verweis ins Leere', INVALID, () => {
        (holding('bindings').bindings[0].target as { localId: string }).localId = crypto.randomUUID();
        return join(parts);
      }],
      ['eine Bindung in einen anderen enthaltenen Verbund', INVALID, () => {
        const target = parts.flatMap(part => part.documents)[0];
        const other = parts.flatMap(part => part.verbuende).find(row => row.verbundId !== target.verbundId)!;
        target.verbundId = other.verbundId;
        return join(parts);
      }],
      ['eine verletzte Zeilenreihenfolge', INVALID, () => {
        const part = parts.find(entry => entry.documents.length > 1)!;
        part.documents.reverse();
        return join(parts);
      }],
      ['einen Store nach einem späteren Store', INVALID, () => {
        const moved = holding('methodikScopes').methodikScopes.pop()!;
        last().methodikScopes.push(moved);
        return join(parts);
      }],
      ['ein Store-Array hinter einem späteren im selben Teil', INVALID, () => {
        const { verbuende, ...part } = holding('verbuende');
        return join(parts.map(entry => entry.part === part.part ? { ...part, verbuende } : entry));
      }],
      ['eine Vergleichsbasis mit fremdem Hash', INVALID, () => {
        const row = holding('reviewBaseline').reviewBaseline[0] as { localId: string; stand: { contentHash: object } };
        const trail = parts.flatMap(part => part.reviewTrail).filter(entry => entry.localId === row.localId) as { stand: unknown }[];
        const stand = { ...row.stand, contentHash: { ...row.stand.contentHash, value: 'b'.repeat(64) } };
        row.stand = stand;
        trail.forEach(entry => { entry.stand = stand; });
        return join(parts);
      }],
      ['ein ungültiges Dokument', 'WORKSPACE_BACKUP_DOCUMENT_REJECTED', () => {
        (holding('documents').documents[0].source as { catalog: Record<string, unknown> }).catalog.unknown = true;
        return join(parts);
      }],
      ['keine Metazeile', INVALID, () => { last().workspaceMeta = []; return join(parts); }],
      ['mehr als vier Teile', INVALID, () => join(parts.map(part => ({ ...part, parts: 5 })))],
      ['einen Teil nach dem letzten', INVALID, () => join([...parts, last()])],
      ['einen Zeilenumbruch am Ende', INVALID, () => join(parts) + '\n'],
      ['eine Leerzeile', INVALID, () => [join(parts.slice(0, 1)), join(parts.slice(1))].join('\n\n')],
      ['einen Wagenrücklauf', INVALID, () => [join(parts.slice(0, 1)), join(parts.slice(1))].join('\r\n')],
      ['eine Zeile über der Bytegrenze', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => {
        holding('drafts').drafts[0].source = { text: 'x'.repeat(limits.bytes) };
        return join(parts);
      }],
      ['eine Datei über der Dateigrenze', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts) + ' '.repeat(4 * limits.bytes)],
      ['eine neuere Speicherversion', 'WORKSPACE_BACKUP_VERSION_NEWER', () => join(parts.map(part => ({ ...part, storageSchemaVersion: 14, future: [] })))],
      ['eine ältere Speicherversion', INVALID, () => join(parts.map(part => ({ ...part, storageSchemaVersion: 12 })))],
      ['fehlende letzte Teile', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts.slice(0, -1))],
      ['ein Ende nach dem Zeilenumbruch', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts.slice(0, -1)) + '\n'],
      ['ein Ende innerhalb der letzten Zeile', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts).slice(0, -20)],
      ['ein beschädigtes Zeichen in der letzten Zeile', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => {
        const text = join(parts);
        const colon = text.lastIndexOf('"workspaceMeta":') + '"workspaceMeta"'.length;
        return `${text.slice(0, colon)}{${text.slice(colon + 1)}`;
      }],
      ['ein beschädigtes Schlusszeichen', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts).slice(0, -1) + ']'],
      ['ein beschädigtes Schlusszeichen vor dem letzten Teil', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts).replace('}\n', ']\n')],
      ['ein Leerzeichen hinter dem letzten Teil', INVALID, () => join(parts) + ' '],
      ['ein Ende innerhalb der ersten Zeile', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts).slice(0, 60)],
      ['ein Ende am ersten Zeichen, das Teile von Einzeldateien unterscheidet', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts).slice(0, 27)],
      ['ein Ende ein Zeichen vor dem vollständigen Formatpräfix', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts).slice(0, 30)],
      ['ein Ende mit dem vollständigen Formatpräfix', 'WORKSPACE_BACKUP_INCOMPLETE', () => join(parts).slice(0, 31)],
      ['ein Ende, vor dem das Format noch offen ist', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts).slice(0, 26)],
      ['ein beschädigtes Formatpräfix', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => join(parts).slice(0, 30).replace('-part', '-pert')],
      ['ein Formatpräfix hinter einer Bytereihenfolge-Marke', 'WORKSPACE_BACKUP_INPUT_REJECTED', () => '\ufeff' + join(parts)],
      ['ein beschädigtes Formatpräfix in der abgeschnittenen letzten Zeile', INVALID, () => join(parts).slice(0, -20).replace(/-part(?=[^\n]*$)/, '-pert')],
    ];
    it.each(rejected)('lehnt %s ab', async (_, expected, damage) => {
      const before = value(await withoutLimits(() => store.exportBackup()));
      const text = damage();
      expect(await store.previewRestoreFile(new Blob([text]))).toMatchObject(code(expected));
      expect(InProcessBackupWorker.instances.every(worker => worker.terminated)).toBe(true);
      expect(value(await withoutLimits(() => store.exportBackup()))).toBe(before);
    });

    it('meldet einen Verstoß in einer vollständigen Zeile vor dem fehlenden Ende', async () => {
      parts[0].extra = [];
      expect(await store.previewRestoreFile(new Blob([join(parts).slice(0, -5)]))).toMatchObject(code(INVALID));
    });
  });

  it('lehnt zusätzliche Inhalte einer Verbundsicherung ab', async () => {
    const { scope } = await seedDecisions(store);
    const verbundId = await seedDocuments(db, 3, 'Dokument', scope);
    limits.bytes = 9000;
    const text = await value(await store.exportVerbundBackupFile(verbundId)).file.text();
    const meta = await db.table('workspaceMeta').toArray();
    const stamp = { createdAt: STAMP, savedAt: STAMP };
    const changes: ((parts: Part[]) => void)[] = [
      parts => { parts.at(-1)!.workspaceMeta = meta; },
      parts => { parts.find(part => part.verbuende.length)!.verbuende.push({ verbundId: rowId(8, 1), name: 'Zweiter', ...stamp }); },
      parts => { parts[0].methodikScopes.unshift({ scopeId: '00000000-0000-4000-8000-000000000000', name: 'Fremd', items: [], evidence: [], ...stamp }); },
      parts => { delete parts.find(part => part.verbuende.length)!.verbuende[0].scopeId; },
    ];
    for (const change of changes) {
      const parts = lines(text);
      change(parts);
      expect(await store.previewRestoreFile(new Blob([join(parts)]))).toMatchObject(code('WORKSPACE_BACKUP_INVALID'));
    }
  });

  it('exportiert keinen Verbund mit abweichender Speicherversion und liest für einen leeren Verbund keine Bindungen', async () => {
    await seedDocuments(db, 1);
    const empty = value(await store.createVerbund('Leer')).verbundId;
    // Jede geöffnete Leseabfrage auf dem Store, auch innerhalb der Transaktion des Exports.
    const opened = vi.spyOn(IDBObjectStore.prototype, 'openCursor');
    const bindings = () => opened.mock.contexts.filter(context => (context as IDBObjectStore).name === 'bindings');
    value(await store.exportVerbundBackupFile(empty));
    expect(bindings()).toEqual([]);
    await db.table('workspaceMeta').update('workspace', { storageSchemaVersion: 12 });
    expect(await store.exportVerbundBackupFile(empty)).toMatchObject(code('WORKSPACE_SCHEMA_INVALID'));
  });

  it('exportiert ein neueres Schema ohne bekannte Stores als eine Datei ohne Größengrenze', async () => {
    const future = new Dexie(crypto.randomUUID());
    future.version(14).stores({ zukunft: 'id' });
    await future.table('zukunft').add({ id: 1, text: 'x'.repeat(100) });
    limits.bytes = 50;
    const { file, multipart } = await future.transaction('r', future.tables, async () => exportWorkspaceBackupFile(future));
    expect(multipart).toBe(false);
    expect(JSON.parse(await file.text())).toEqual({ format: 'gspp-workspace', storageSchemaVersion: 14, zukunft: [{ id: 1, text: 'x'.repeat(100) }] });
    await future.delete();
  });

  it('exportiert über den Store ein neueres Schema samt unbekannter Stores und gibt eine gescheiterte Lesung weiter', async () => {
    await closeWorkspace();
    const future = new Dexie(WORKSPACE_DATABASE_NAME);
    future.version(14).stores({ zukunft: 'id' });
    await future.table('zukunft').add({ id: 1, text: 'x'.repeat(100) });
    future.close();
    limits.bytes = 50;
    const newer = value(await WorkspaceStore.open());
    try {
      const { file, multipart } = value(await newer.exportBackupFile());
      expect(multipart).toBe(false);
      expect(JSON.parse(await file.text())).toEqual({ format: 'gspp-workspace', storageSchemaVersion: 14, zukunft: [{ id: 1, text: 'x'.repeat(100) }] });
      vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new DOMException('PRIVATE_SENTINEL', 'QuotaExceededError'); });
      const failed = await newer.exportBackupFile();
      expect(failed).toMatchObject(code('WORKSPACE_QUOTA_EXCEEDED'));
      expect(JSON.stringify(failed)).not.toContain('PRIVATE_SENTINEL');
    } finally {
      vi.restoreAllMocks();
      newer.close();
    }
  });

  it('überträgt den gelesenen Puffer einer Einzeldatei ohne Kopie', async () => {
    await seedDocuments(db, 1);
    const file = new Blob([(await exported()).text]);
    const buffer = await file.arrayBuffer();
    vi.spyOn(file, 'arrayBuffer').mockResolvedValue(buffer);
    value(await store.previewRestoreFile(file));
    expect(buffer.byteLength).toBe(0);
  });

  it('lässt die an previewRestore übergebenen Bytes unberührt', async () => {
    await seedDocuments(db, 1);
    const bytes = new TextEncoder().encode((await exported()).text);
    const { byteLength } = bytes;
    value(await store.previewRestore(bytes));
    expect(bytes.byteLength).toBe(byteLength);
  });

  it('liest aus einer Datei über der Grenze aller Teile kein Byte', async () => {
    limits.bytes = 100;
    const maximum = 4 * 101 - 1;
    const file = new Blob([' '.repeat(maximum + 1)]);
    const reads = (['slice', 'text', 'arrayBuffer'] as const).map(method => vi.spyOn(file, method));
    expect(await store.previewRestoreFile(file)).toMatchObject(code('WORKSPACE_BACKUP_INPUT_REJECTED'));
    reads.forEach(read => { expect(read).not.toHaveBeenCalled(); });
    // Genau an der Grenze entscheidet das Formatpräfix.
    const largest = new Blob([' '.repeat(maximum)]);
    const prefix = vi.spyOn(largest, 'slice');
    expect(await store.previewRestoreFile(largest)).toMatchObject(code('WORKSPACE_BACKUP_INPUT_REJECTED'));
    expect(prefix).toHaveBeenCalledOnce();
  });

  it('liest eine Einzeldatei auf demselben Weg und meldet auch dort eine neuere Speicherversion', async () => {
    await seedDocuments(db, 1);
    const { text, multipart } = await exported();
    expect(multipart).toBe(false);
    const progress = vi.fn();
    expect(value(await store.previewRestoreFile(new Blob([text]), { onProgress: progress })).kind).toBe('workspace');
    expect(progress).toHaveBeenCalledExactlyOnceWith({ checked: 1, total: 1 });
    const newer = JSON.stringify({ ...JSON.parse(text), storageSchemaVersion: 14 });
    expect(await store.previewRestoreFile(new Blob([newer]))).toMatchObject(code('WORKSPACE_BACKUP_VERSION_NEWER'));
    expect(await store.previewRestore(new TextEncoder().encode(newer))).toMatchObject(code('WORKSPACE_BACKUP_INVALID'));
    limits.bytes = size(text) - 1;
    expect(await store.previewRestoreFile(new Blob([text]))).toMatchObject(code('WORKSPACE_BACKUP_INPUT_REJECTED'));
  });
});

/** Der Vergleichsexport braucht die echte Grenze, weil der Bestand über der kleinen liegt. */
async function withoutLimits<T>(run: () => Promise<T>): Promise<T> {
  const { bytes } = limits;
  limits.bytes = 0;
  try { return await run(); } finally { limits.bytes = bytes; }
}
