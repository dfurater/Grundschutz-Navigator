import { describe, expect, it } from 'vitest';
import { deriveScopeFoundations, PROCESS_CAUSES } from '@/domain/scopeFoundations';
import type { ScopeContextItem } from '@/domain/scopeItems';
import {
  processKey, resolveScopeProcess, scopeProcessOption, scopeProcessOptionText, scopeProcessOptions, scopeProcessReferenceText, type ScopeProcessSsp,
} from '@/domain/scopeProcessReference';
import type { LocalId, VerbundId } from '@/domain/workspaceModel';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ssp = (n: number, overrides: Partial<ScopeProcessSsp> = {}): ScopeProcessSsp => ({
  verbundId: ID(n) as VerbundId, verbundName: `Verbund ${n}`, verbundSavedAt: '2026-11-01T00:00:00.000Z',
  localId: ID(n + 100) as LocalId, savedAt: '2026-11-02T00:00:00.000Z', title: `SSP ${n}`, rootUuid: ID(n + 200),
  processes: [{ uuid: ID(n + 300), title: `Prozess ${n}` }], ...overrides,
});
const address = (row: ScopeProcessSsp, uuid = row.processes[0].uuid) => ({ verbundId: row.verbundId, sspLocalId: row.localId, processUuid: uuid });

describe('resolveScopeProcess', () => {
  it('löst Verbund und SSP nur über die exakten gespeicherten Schlüssel auf, den Prozess ohne Rücksicht auf die Schreibweise', () => {
    const rows = [ssp(1), ssp(2, {
      verbundId: 'abcdef01-0000-4000-8000-0000000000a1' as VerbundId, localId: 'abcdef01-0000-4000-8000-0000000000a2' as LocalId,
      processes: [{ uuid: 'abcdef01-0000-4000-8000-0000000000a3' }],
    })];
    expect(resolveScopeProcess(address(rows[1], rows[1].processes[0].uuid.toUpperCase()), rows)).toMatchObject({ kind: 'resolved', ssp: rows[1], process: rows[1].processes[0] });
    expect(resolveScopeProcess({ ...address(rows[1]), sspLocalId: rows[1].localId.toUpperCase() }, rows)).toEqual({ kind: 'missing' });
    expect(resolveScopeProcess({ ...address(rows[1]), verbundId: rows[1].verbundId.toUpperCase() }, rows)).toEqual({ kind: 'missing' });
  });

  it('macht einen Bezug auf eine doppelt geführte Prozess-UUID mehrdeutig', () => {
    const row = ssp(1, { processes: [{ uuid: ID(7), title: 'A' }, { uuid: ID(7), title: 'B' }, { uuid: ID(8) }] });
    expect(resolveScopeProcess(address(row, ID(7)), [row])).toEqual({ kind: 'ambiguous', reason: 'duplicate-process' });
    expect(resolveScopeProcess(address(row, ID(8)), [row])).toMatchObject({ kind: 'resolved' });
    expect(scopeProcessOptions([row]).map(option => option.entry.uuid)).toEqual([ID(8)]);
  });

  it('meldet fehlenden Verbund, fehlende SSP und fehlende Component als nicht auflösbar', () => {
    const rows = [ssp(1)];
    expect(resolveScopeProcess({ ...address(rows[0]), verbundId: ID(9) }, rows)).toEqual({ kind: 'missing' });
    expect(resolveScopeProcess({ ...address(rows[0]), sspLocalId: ID(9) }, rows)).toEqual({ kind: 'missing' });
    expect(resolveScopeProcess(address(rows[0], ID(9)), rows)).toEqual({ kind: 'missing' });
    expect(resolveScopeProcess(address(rows[0]), [])).toEqual({ kind: 'missing' });
  });

  it('macht einen Bezug mehrdeutig, wenn ein weiteres Dokument dieselbe SSP-Root-UUID trägt', () => {
    const first = ssp(1);
    const twin = ssp(2, { rootUuid: first.rootUuid?.toUpperCase() });
    expect(resolveScopeProcess(address(first), [first, twin])).toEqual({ kind: 'ambiguous', reason: 'shared-root' });
    expect(resolveScopeProcess(address(first), [first, ssp(2, { rootUuid: undefined })])).toMatchObject({ kind: 'resolved' });
    // Schreibungsverschiedene SSPs bleiben getrennte Ziele: Fehlt die benannte, löst der Bezug nicht auf die andere auf.
    const lower = ssp(3, { localId: 'abcdef01-0000-4000-8000-000000000001' as LocalId, rootUuid: undefined });
    const upper = { ...lower, localId: lower.localId.toUpperCase() as LocalId };
    expect(resolveScopeProcess(address(upper), [lower, upper])).toMatchObject({ kind: 'resolved', ssp: upper });
    expect(resolveScopeProcess(address(upper), [lower])).toEqual({ kind: 'missing' });
    expect(new Set(scopeProcessOptions([lower, upper]).map(option => option.key)).size).toBe(2);
  });
});

describe('scopeProcessOptions', () => {
  it('listet Prozesse nach Verbund, SSP und Prozess und lässt mehrdeutige SSPs aus', () => {
    const b = ssp(2, { verbundName: 'B', processes: [{ uuid: ID(5) }, { uuid: ID(4), title: 'Antrag' }] });
    const a = ssp(1, { verbundName: 'A' });
    const twin = ssp(3, { rootUuid: ssp(4).rootUuid });
    const other = ssp(4);
    const options = scopeProcessOptions([b, a, twin, other]);
    expect(options.map(option => option.entry.uuid)).toEqual([ID(301), ID(5), ID(4)]);
    expect(options[0]).toMatchObject({ key: processKey(address(a)), ssp: a });
  });
});

describe('scopeProcessOptions bei gleicher Anzeige', () => {
  it('unterscheidet gleichnamige Prozesse einer SSP über die Prozess-UUID und lässt eindeutige Anzeigen ohne Merkmal', () => {
    const a = 'a1b2c3d4-0000-4000-8000-000000000001';
    const b = 'E5F6A7B8-0000-4000-8000-000000000002';
    const row = ssp(1, { processes: [{ uuid: a, title: 'Bürgerantrag' }, { uuid: b, title: 'Bürgerantrag' }, { uuid: ID(9), title: 'Meldung' }] });
    expect(scopeProcessOptions([row]).map(option => [option.entry.uuid, option.marker])).toEqual([
      [a, 'Prozess-UUID a1b2c3d4…'], [b, 'Prozess-UUID E5F6A7B8…'], [ID(9), undefined],
    ]);
    // Gleicher Anfang: Das Merkmal wächst bis zur ersten Abweichung, ohne an einem Bindestrich zu enden.
    const near = ssp(2, { processes: [{ uuid: ID(7), title: 'X' }, { uuid: '00000000-1000-4000-8000-000000000007', title: 'X' }] });
    expect(scopeProcessOptions([near]).map(option => option.marker)).toEqual(['Prozess-UUID 00000000-0…', 'Prozess-UUID 00000000-1…']);
  });

  it('vergleicht die sichtbare Anzeige mit Trennzeichen und zusammengefasstem Leerraum, ohne Titel zu ändern', () => {
    const row = ssp(1, { processes: [{ uuid: ID(7), title: 'Antrag bearbeiten' }, { uuid: '10000000-0000-4000-8000-000000000008', title: ' Antrag \t bearbeiten ' }] });
    const options = scopeProcessOptions([row]);
    expect(options.map(option => option.marker)).toEqual(['Prozess-UUID 00000000…', 'Prozess-UUID 10000000…']);
    expect(options[1].entry.title).toBe(' Antrag \t bearbeiten ');
    // Ein Trennzeichen im Titel verschiebt die Grenze zwischen SSP und Prozess, die Anzeige bleibt gleich.
    const left = ssp(2, { verbundName: 'Nord', title: 'SSP', processes: [{ uuid: ID(5), title: 'A · B' }] });
    const right = ssp(3, { verbundName: 'Nord', title: 'SSP · A', processes: [{ uuid: ID(6), title: 'B' }] });
    expect(scopeProcessOptions([left, right]).every(option => option.marker)).toBe(true);
  });

  it('erkennt eine Kollision, die nur in der Reihenfolge der Übersicht entsteht', () => {
    const first = ssp(1, { verbundName: 'Nord', title: 'Betrieb', processes: [{ uuid: ID(5), title: 'Antrag · Online' }] });
    const second = ssp(2, { verbundId: first.verbundId, verbundName: 'Nord', title: 'Online · Betrieb', processes: [{ uuid: '10000000-0000-4000-8000-000000000006', title: 'Antrag' }] });
    const options = scopeProcessOptions([first, second]);
    expect(options.map(scopeProcessOptionText)).toEqual([
      'Nord · Betrieb · Antrag · Online · Prozess-UUID 00000000…', 'Nord · Online · Betrieb · Antrag · Prozess-UUID 10000000…',
    ]);
    expect(options.map(scopeProcessReferenceText)).toEqual([
      'Antrag · Online · Betrieb · Nord · Prozess-UUID 00000000…', 'Antrag · Online · Betrieb · Nord · Prozess-UUID 10000000…',
    ]);
    // Ohne Kollision in einer der beiden Reihenfolgen bleibt die Anzeige ohne Merkmal.
    expect(scopeProcessOptions([first, ssp(3, { verbundName: 'Nord', title: 'Online', processes: [{ uuid: ID(7), title: 'Antrag' }] })])
      .map(scopeProcessReferenceText)).toEqual(['Antrag · Online · Betrieb · Nord', 'Antrag · Online · Nord']);
  });

  it('berechnet Optionen einmal je SSP-Stand und findet sie über den Schlüssel', () => {
    const rows = [ssp(1)];
    const options = scopeProcessOptions(rows);
    expect(scopeProcessOptions(rows)).toBe(options);
    expect(scopeProcessOption(rows, options[0].key)).toBe(options[0]);
    expect(scopeProcessOption([ssp(1)], 'fehlt')).toBeUndefined();
  });

  it('ergänzt SSP-ID und Verbund-ID, wenn auch die Prozess-UUID gleich ist', () => {
    const shared = { title: 'SSP', verbundName: 'Nord', processes: [{ uuid: ID(7), title: 'Bürgerantrag' }] };
    const first = ssp(1, { ...shared, rootUuid: undefined });
    const copy = ssp(2, { ...shared, verbundId: first.verbundId, rootUuid: undefined });
    expect(scopeProcessOptions([first, copy]).map(option => option.marker)).toEqual([
      `Prozess-UUID 00000000… · SSP-ID ${first.localId}`, `Prozess-UUID 00000000… · SSP-ID ${copy.localId}`,
    ]);
    const elsewhere = ssp(3, { ...shared, localId: first.localId, rootUuid: undefined });
    expect(scopeProcessOptions([first, elsewhere]).map(option => option.marker)).toEqual([
      `Prozess-UUID 00000000… · SSP-ID ${first.localId} · Verbund-ID ${first.verbundId}`,
      `Prozess-UUID 00000000… · SSP-ID ${first.localId} · Verbund-ID ${elsewhere.verbundId}`,
    ]);
    // Fehlende Titel zählen mit ihrem Ersatztext.
    expect(scopeProcessOptions([ssp(4, { processes: [{ uuid: ID(5) }, { uuid: ID(6), title: 'Prozess ohne Titel' }] })]).every(option => option.marker)).toBe(true);
  });
});

describe('deriveScopeFoundations mit Prozessbezug', () => {
  const complete = {
    itemId: ID(900), category: 'leadership-input', content: 'Vorlage',
    details: { purpose: 'process-protection', request: 'Schutzbedarf festlegen', constraints: 'Keine', validity: '2027' },
    source: { label: 'Prozessliste', issuedAt: '2026-11-01' }, responsibility: { role: 'ISB', party: 'Sicherheitsorganisation' },
    evidenceIds: [], conflictsWith: [], supersedes: [],
  } satisfies ScopeContextItem;

  it('hält eine Vorlage mit nicht auflösbarem, mehrdeutigem oder ungeprüftem Bezug offen und nennt die Ursache', () => {
    const row = ssp(1);
    const item = { ...complete, details: { ...complete.details, process: address(row) } } satisfies ScopeContextItem;
    const leadership = (ssps: readonly ScopeProcessSsp[] | null) => deriveScopeFoundations([item], ssps)[7];
    expect(leadership([row])).toMatchObject({ status: 'complete', entries: [{ missing: [] }] });
    expect(leadership([])).toMatchObject({ status: 'open', entries: [{ missing: [PROCESS_CAUSES.unresolved] }] });
    expect(leadership([row, ssp(2, { rootUuid: row.rootUuid })])).toMatchObject({ status: 'open', entries: [{ missing: [PROCESS_CAUSES.sharedRoot] }] });
    const doubled = { ...row, processes: [...row.processes, { uuid: row.processes[0].uuid.toUpperCase() }] };
    expect(leadership([doubled])).toMatchObject({ status: 'open', entries: [{ missing: [PROCESS_CAUSES.duplicateProcess] }] });
    expect(leadership(null)).toMatchObject({ status: 'open', entries: [{ missing: [PROCESS_CAUSES.unchecked] }] });
    // Andere Anlässe tragen keinen Prozessbezug und hängen nicht vom Lesen der SSPs ab.
    expect(deriveScopeFoundations([{ ...complete, details: { ...complete.details, purpose: 'resources' } }], null)[7].status).toBe('complete');
  });
});
