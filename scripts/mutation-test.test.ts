import { describe, expect, it } from 'vitest';
import {
  CONTROL_TEST, MUTATED_FILE, TEST_FILE, describeRunFailure, evaluateReport,
  findVersionMismatches,
} from './mutation-test.mjs';

const CONTROL_LINE = '  return `${validator.name}@${validator.version}|${code}|${path}`;';
const SOURCE = `function toDiagnosticSignature() {\n${CONTROL_LINE}\n}\n`;

const controlMutant = {
  id: '1',
  mutatorName: 'StringLiteral',
  replacement: '``',
  location: { start: { line: 2, column: 10 }, end: { line: 2, column: CONTROL_LINE.length } },
  status: 'Killed',
  killedBy: ['t1'],
  testsCompleted: 1,
};

function buildReport(mutants: object[] = [controlMutant]) {
  return {
    files: { [MUTATED_FILE]: { source: SOURCE, mutants } } as Record<string, unknown>,
    testFiles: {
      [TEST_FILE]: { tests: [{ id: 't1', name: `Diagnosemodell > ${CONTROL_TEST}` }] },
    } as Record<string, unknown>,
  };
}

const other = (status: string, extra: object = {}) => ({
  ...controlMutant, id: status, replacement: '{}', status, killedBy: undefined, ...extra,
});

describe('Auswertung des Mutationsberichts (GSPP-859)', () => {
  it('nimmt einen Lauf mit getötetem Kontrollmutanten ab und zählt jeden Status getrennt', () => {
    const result = evaluateReport(buildReport([
      controlMutant, other('Survived'), other('NoCoverage', { testsCompleted: 0 }), other('Timeout'),
    ]));
    expect(result.problems).toEqual([]);
    expect(result.counts).toEqual({ Killed: 1, Survived: 1, NoCoverage: 1, Timeout: 1, Fehler: 0 });
    expect(result.survivors.map(({ id }) => id)).toEqual(['Survived', 'NoCoverage']);
  });

  it.each([
    ['ohne Tests', { ...buildReport(), testFiles: {} }, 'Testdateien'],
    ['mit leerer Testdatei', { ...buildReport(), testFiles: { [TEST_FILE]: { tests: [] } } }, 'keine Tests'],
    ['mit fremder Testdatei', {
      ...buildReport(), testFiles: { ...buildReport().testFiles, 'src/b.test.ts': { tests: [] } },
    }, 'Testdateien'],
    ['mit zusätzlicher Mutationsdatei', {
      ...buildReport(), files: { ...buildReport().files, 'src/b.ts': { source: '', mutants: [] } },
    }, 'Mutationsdateien'],
    ['ohne Mutanten', buildReport([]), 'Kontrollmutant'],
    ['ohne Kontrollmutant', buildReport([{ ...controlMutant, replacement: '"x"' }]), 'Kontrollmutant'],
    ['mit Timeout des Kontrollmutanten', buildReport([{ ...controlMutant, status: 'Timeout' }]), 'Kontrollmutant'],
    ['mit überlebendem Kontrollmutanten', buildReport([{ ...controlMutant, status: 'Survived' }]), 'Kontrollmutant'],
    ['mit fremdem Test als Killer', buildReport([{ ...controlMutant, killedBy: ['t2'] }]), 'Kontrollmutant'],
    ['ohne Testausführung', buildReport([{ ...controlMutant, testsCompleted: 0 }]), 'ohne ausgeführten Test'],
    ['mit Laufzeitfehler', buildReport([controlMutant, other('RuntimeError')]), 'Fehlerstatus'],
    ['mit unbekanntem Status', buildReport([controlMutant, other('Pending')]), 'Fehlerstatus'],
  ])('verwirft einen Bericht %s', (_name, report, problem) => {
    expect(evaluateReport(report).problems.join('\n')).toContain(problem);
  });
});

describe('Versionsabgleich (GSPP-859)', () => {
  it('meldet fehlende und vom Manifest abweichende Werkzeuge', () => {
    const pins = { a: '1.0.0', b: '1.0.0', c: '1.0.0' };
    const installed: Record<string, string | undefined> = { a: '1.0.0', b: '1.0.1' };
    expect(findVersionMismatches(pins, (name: string) => installed[name])).toEqual([
      'b: package.json 1.0.0, installiert 1.0.1',
      'c: package.json 1.0.0, installiert fehlt',
    ]);
  });
});

describe('Abbruch des Stryker-Prozesses (GSPP-859)', () => {
  it.each([
    ['Zeitüberschreitung', { error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }, 'Zeitbudget'],
    ['Startfehler', { error: new Error('spawn ENOENT') }, 'spawn ENOENT'],
    ['Exit-Code', { status: 1, signal: null }, 'endete mit 1'],
    ['Signal', { status: null, signal: 'SIGKILL' }, 'endete mit SIGKILL'],
  ])('meldet %s', (_name, run, message) => {
    expect(describeRunFailure(run)).toContain(message);
  });

  it('meldet einen erfolgreichen Prozess nicht', () => {
    expect(describeRunFailure({ status: 0, signal: null })).toBeUndefined();
  });
});
