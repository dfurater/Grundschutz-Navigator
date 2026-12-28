import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGit } from './git-changed-files.mjs';
import {
  CONTROL_TEST, INPUT_FILES, MUTATED_FILE, TEST_FILE, evaluateReport, findVersionMismatches, runMutationTest,
} from './mutation-test.mjs';

const CONTROL_LINE = '  return `${validator.name}@${validator.version}|${code}|${path}`;';
const SOURCE = `function toDiagnosticSignature() {\n${CONTROL_LINE}\n}\n`;
const TEST_SOURCE = `it('${CONTROL_TEST}');\n`;

const TEST_NAME = `Diagnosemodell > ${CONTROL_TEST}`;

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
      [TEST_FILE]: { source: TEST_SOURCE, tests: [{ id: 't1', name: TEST_NAME }] },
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
    ]), [TEST_NAME]);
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
    ['mit mehrzeiliger Stelle statt des Kontrollmutanten', buildReport([{
      ...controlMutant, location: { ...controlMutant.location, end: { ...controlMutant.location.end, line: 3 } },
    }]), 'Kontrollmutant fehlt'],
    ['mit Timeout des Kontrollmutanten', buildReport([{ ...controlMutant, status: 'Timeout' }]), 'Kontrollmutant'],
    ['mit überlebendem Kontrollmutanten', buildReport([{ ...controlMutant, status: 'Survived' }]), 'Kontrollmutant'],
    ['mit fremdem Test als Killer', buildReport([{ ...controlMutant, killedBy: ['t2'] }]), 'Kontrollmutant'],
    ['ohne Testausführung', buildReport([{ ...controlMutant, testsCompleted: 0 }]), 'ohne ausgeführten Test'],
    ['mit Laufzeitfehler', buildReport([controlMutant, other('RuntimeError')]), 'Fehlerstatus'],
    ['mit unbekanntem Status', buildReport([controlMutant, other('Pending')]), 'Fehlerstatus'],
  ])('verwirft einen Bericht %s', (_name, report, problem) => {
    expect(evaluateReport(report, [TEST_NAME]).problems.join('\n')).toContain(problem);
  });

  it('verwirft eine Teilmenge der Tests trotz getötetem Kontrollmutanten', () => {
    const { problems } = evaluateReport(
      buildReport([controlMutant, other('NoCoverage', { testsCompleted: 0 })]), [TEST_NAME, 'Diagnosemodell > prüft mehr'],
    );
    expect(problems).toEqual(['Testauswahl weicht ab: 1 von 2 Tests erfasst, es fehlen: Diagnosemodell > prüft mehr; unerwartet: keine.']);
  });

  it('verwirft eine Teilmenge auch bei gleichnamigen Tests', () => {
    const report = buildReport();
    report.testFiles[TEST_FILE] = { tests: [{ id: 't1', name: TEST_NAME }, { id: 't2', name: 'A' }, { id: 't3', name: 'B' }] };
    expect(evaluateReport(buildReport(), [TEST_NAME, TEST_NAME]).problems.join()).toContain('1 von 2 Tests erfasst');
    expect(evaluateReport(report, [TEST_NAME, 'A', 'A']).problems.join()).toContain('es fehlen: A; unerwartet: B.');
    expect(evaluateReport(report, ['B', 'A', TEST_NAME]).problems).toEqual([]);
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

const TOOLS = ['@stryker-mutator/core', '@stryker-mutator/vitest-runner', 'vitest'];
const LOCK = '.stryker-tmp';
const REPORT = 'reports/mutation/mutation.json';
const writeReport = (report: object) => `
  const fs = require('node:fs');
  fs.mkdirSync('reports/mutation', { recursive: true });
  fs.writeFileSync('${REPORT}', ${JSON.stringify(JSON.stringify(report))});
`;
/** Vitest-Ersatz, der im JSON-Format des Reporters auch übersprungene Tests nennt. */
const writeTestList = (...names: string[]) => `
  import { writeFileSync } from 'node:fs';
  const option = process.argv.find((arg) => arg.startsWith('--outputFile.json='));
  writeFileSync(option.split('=')[1], ${JSON.stringify(JSON.stringify({
    testResults: [{ assertionResults: names.map((name) => ({
      ancestorTitles: name.split(' > ').slice(0, -1), title: name.split(' > ').at(-1), status: 'skipped',
    })) }],
  }))});
`;
/** Pfad im Arbeitsbaum aus Sicht des Stryker-Ersatzes; dessen Arbeitsverzeichnis ist die Arbeitskopie. */
const IN_ROOT = "require('node:path').resolve(__dirname, '../../../..')";
/** Stryker-Ersatz, dessen Unterprozess SIGTERM ignoriert und ohne Abbruch weiterläuft. */
const HANGING_STRYKER = `
  const { spawn } = require('node:child_process');
  const worker = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"]);
  require('node:fs').writeFileSync(${IN_ROOT} + '/worker.pid', String(worker.pid));
  setInterval(() => {}, 1000);
`;

describe.skipIf(process.platform === 'win32')('Ablauf des Mutationstests mit ersetztem Stryker-Prozess (GSPP-859)', () => {
  let root: string;
  const inRoot = (path: string) => join(root, path);
  const git = (...args: string[]) => runGit('-C', root, ...args);
  const write = (path: string, content: string) => {
    mkdirSync(dirname(inRoot(path)), { recursive: true });
    writeFileSync(inRoot(path), content);
  };
  const installStryker = (code: string) => write('node_modules/@stryker-mutator/core/bin/stryker.js', code);
  const installVitest = (code: string) => write('node_modules/vitest/vitest.mjs', code);
  const workerIsRunning = () => {
    try {
      return process.kill(Number(readFileSync(inRoot('worker.pid'), 'utf8')), 0);
    } catch {
      return false;
    }
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'mutation-test-')));
    write('package.json', JSON.stringify({ devDependencies: Object.fromEntries(TOOLS.map((name) => [name, '1.0.0'])) }));
    for (const name of TOOLS) write(`node_modules/${name}/package.json`, '{"version":"1.0.0"}');
    write('.gitignore', ['node_modules', 'reports', LOCK, 'worker.pid'].join('\n'));
    for (const file of ['mutation-test.mjs', 'git-changed-files.mjs']) {
      write(`scripts/${file}`, readFileSync(resolve('scripts', file), 'utf8'));
    }
    write(REPORT, 'alter Bericht');
    write(MUTATED_FILE, SOURCE);
    write(TEST_FILE, TEST_SOURCE);
    for (const file of INPUT_FILES) if (!existsSync(inRoot(file))) write(file, '');
    installVitest(writeTestList(TEST_NAME));
    git('init', '--quiet');
    git('add', '.');
    git(
      '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', 'Stand',
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  const output = () => vi.mocked(console.log).mock.calls.join('\n');

  it('nimmt einen gültigen Lauf ab und gibt die Sperre frei', async () => {
    installStryker(writeReport(buildReport()));
    await runMutationTest({ root });
    expect(output()).toContain(`Commit: ${git('rev-parse', 'HEAD').trim()}\n`);
    expect(output()).toContain('Kontrollmutant getötet');
    expect(output()).not.toContain('lokalen Änderungen');
    expect(existsSync(inRoot(LOCK))).toBe(false);
    expect(existsSync(inRoot(REPORT))).toBe(true);
  });

  it.each(INPUT_FILES)('nennt eine lokale Änderung an %s', async (file) => {
    writeFileSync(inRoot(file), `${readFileSync(inRoot(file), 'utf8')}\n`);
    installStryker(writeReport(buildReport()));
    await runMutationTest({ root });
    expect(output()).toContain(`(mit lokalen Änderungen: ${file})`);
  });

  it('prüft den Stand vom Start, auch wenn sich der Arbeitsbaum während des Laufs ändert', async () => {
    const config = 'scripts/vitest.mutation.config.ts';
    installVitest(`${writeTestList(TEST_NAME)} writeFileSync('../${config}', 'Zwischenstand');`);
    installStryker(`${writeReport(buildReport())} if (fs.readFileSync('${config}', 'utf8') !== '') process.exit(3);`);
    await runMutationTest({ root });
    expect(readFileSync(inRoot(config), 'utf8')).toBe('Zwischenstand');
    expect(output()).toContain('Kontrollmutant getötet');
  });

  it('verwirft einen Lauf, in dem StrykerJS nur eine Teilmenge der Tests erfasst', async () => {
    installVitest(writeTestList(TEST_NAME, 'Diagnosemodell > prüft mehr'));
    installStryker(writeReport(buildReport()));
    await expect(runMutationTest({ root })).rejects.toThrow('1 von 2 Tests erfasst');
    expect(output()).not.toContain('Umfang bestätigt');
  });

  it.each([
    ['einen Prozessfehler', 'process.exit(3)', 'endete mit 3'],
    ['einen fehlenden Bericht', '', `StrykerJS hat ${REPORT} nicht geschrieben.`],
    ['einen ungültigen Bericht', writeReport(buildReport([])), 'Kontrollmutant fehlt'],
    ['einen Bericht ohne Dateien', writeReport({}), 'Mutationsdateien: erwartet'],
  ])('meldet %s und räumt auf', async (_name, code, message) => {
    installStryker(code);
    await expect(runMutationTest({ root })).rejects.toThrow(message);
    expect(existsSync(inRoot(LOCK))).toBe(false);
  });

  it('gleicht die Werkzeugversionen erst nach dem Kopieren des Manifests ab', async () => {
    write('package.json', JSON.stringify({ devDependencies: Object.fromEntries(TOOLS.map((name) => [name, '2.0.0'])) }));
    await expect(runMutationTest({ root })).rejects.toThrow('vitest: package.json 2.0.0, installiert 1.0.0');
    expect(existsSync(inRoot(REPORT))).toBe(false);
    expect(existsSync(inRoot(LOCK))).toBe(false);
  });

  it('startet nicht unter Windows', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    try {
      await expect(runMutationTest({ root })).rejects.toThrow('nicht unter Windows');
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('verdeckt Dateifehler nicht als belegte Sperre oder fehlendes Werkzeug', async () => {
    await expect(runMutationTest({ root: inRoot('fehlt') })).rejects.toThrow('ENOENT');
    write('node_modules/vitest/package.json', '{');
    await expect(runMutationTest({ root })).rejects.toThrow(SyntaxError);
  });

  it('meldet eine fehlende Testliste', async () => {
    installVitest('');
    await expect(runMutationTest({ root })).rejects.toThrow('Vitest hat tests.json nicht geschrieben.');
  });

  it('startet nicht neben einem laufenden Mutationstest', async () => {
    write(`${LOCK}/sandbox/active.test.ts`, '');
    installStryker(writeReport(buildReport()));
    await expect(runMutationTest({ root })).rejects.toThrow(/läuft bereits.*Nur wenn kein Aufruf/);
    expect(existsSync(inRoot(`${LOCK}/sandbox/active.test.ts`))).toBe(true);
    expect(readFileSync(inRoot(REPORT), 'utf8')).toBe('alter Bericht');
  });

  it('beendet nach Ablauf des Zeitbudgets auch Unterprozesse', async () => {
    installStryker(HANGING_STRYKER);
    await expect(runMutationTest({ root, timeBudgetMs: 3000 })).rejects.toThrow('Zeitbudget von 3 s');
    expect(existsSync(inRoot('worker.pid'))).toBe(true);
    expect(workerIsRunning()).toBe(false);
    expect(existsSync(inRoot(LOCK))).toBe(false);
  }, 20_000);

  it('behält Sandbox und Sperre, solange das Ende der Unterprozesse nicht bestätigt ist', async () => {
    installVitest('process.exit(3);');
    const kill = process.kill.bind(process);
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => signal === 0 || kill(pid, signal));
    await expect(runMutationTest({ root, terminationWaitMs: 100 })).rejects.toThrow(/Vitest endete mit 3.*läuft noch/);
    expect(existsSync(inRoot(`${LOCK}/${MUTATED_FILE}`))).toBe(true);
  });

  it('endet nach der Wartezeit, auch wenn sich ein Werkzeug nicht beenden lässt', () => {
    installVitest("import { writeFileSync } from 'node:fs'; writeFileSync('../vitest.pid', String(process.pid)); setInterval(() => {}, 1000);");
    const script = `
      import { runMutationTest } from './scripts/mutation-test.mjs';
      process.kill = () => true;
      await runMutationTest({ root: process.cwd(), timeBudgetMs: 2000, terminationWaitMs: 100 }).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
      });
    `;
    try {
      const run = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
        cwd: root, encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/Zeitbudget von 2 s.*läuft noch/);
      expect(existsSync(inRoot(LOCK))).toBe(true);
    } finally {
      process.kill(Number(readFileSync(inRoot('vitest.pid'), 'utf8')), 'SIGKILL');
    }
  }, 20_000);

  it('meldet einen Startfehler', async () => {
    const { execPath } = process;
    process.execPath = inRoot('fehlt');
    try {
      await expect(runMutationTest({ root })).rejects.toThrow(/Vitest startet nicht: .*ENOENT/);
    } finally {
      process.execPath = execPath;
    }
    expect(existsSync(inRoot(LOCK))).toBe(false);
  });

  it.each([
    ['0 bei gültigem Bericht', writeReport(buildReport()), 0],
    ['1 bei ungültigem Bericht', writeReport(buildReport([])), 1],
  ])('endet als Befehl mit %s', (_name, code, status) => {
    installStryker(code);
    expect(spawnSync(process.execPath, [inRoot('scripts/mutation-test.mjs')], { cwd: tmpdir() }).status).toBe(status);
  });

  it('beendet beim Abbruch durch ein Signal auch Unterprozesse', async () => {
    installStryker(HANGING_STRYKER);
    const run = spawn(process.execPath, [inRoot('scripts/mutation-test.mjs')], { stdio: 'ignore' });
    const exited = once(run, 'exit');
    try {
      await vi.waitFor(() => expect(workerIsRunning()).toBe(true), 10_000);
      run.kill('SIGINT');
      expect(await exited).toEqual([1, null]);
    } finally {
      // Ohne Signal liefe der Befehl nach einem Testfehler bis zum Ende seines Zeitbudgets weiter.
      if (run.exitCode === null && run.signalCode === null) {
        run.kill('SIGINT');
        await Promise.race([exited, sleep(5000)]);
      }
    }
    expect(workerIsRunning()).toBe(false);
    expect(existsSync(inRoot(LOCK))).toBe(false);
  }, 20_000);
});
