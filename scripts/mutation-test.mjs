#!/usr/bin/env node

/*
 * Optionaler lokaler Mutationstest für das OSCAL-Diagnosemodell (GSPP-859).
 *
 * Kopiert die Eingaben, lässt Vitest die vollständige Testliste ermitteln,
 * startet StrykerJS mit `scripts/stryker.config.mjs`, prüft den JSON-Bericht
 * und gibt jeden Status getrennt aus. Exit 1 unter Windows, bei abweichender Werkzeugversion,
 * bereits laufendem Mutationstest, Abbruch, Zeitüberschreitung, fehlendem
 * Bericht, falschem oder unvollständigem Umfang, Laufzeitfehlern oder nicht getötetem
 * Kontrollmutanten. Überlebende Mutanten sind ein Befund zum Einordnen und
 * ändern den Exit-Code nicht.
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runGit } from './git-changed-files.mjs';

export const MUTATED_FILE = 'src/domain/oscalDiagnostics.ts';
export const TEST_FILE = 'src/domain/oscalDiagnostics.test.ts';
/** Alle Dateien, die den Lauf bestimmen; er arbeitet auf einer Kopie von ihnen. */
export const INPUT_FILES = [
  MUTATED_FILE,
  TEST_FILE,
  'scripts/mutation-test.mjs',
  'scripts/stryker.config.mjs',
  'scripts/vitest.mutation.config.ts',
  'package.json',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
];
export const CONTROL_TEST = 'baut die Signatur aus Validatorpin, Code und Pfad';

const CONTROL_ORIGINAL = '`${validator.name}@${validator.version}|${code}|${path}`';
const REPORTED_STATUSES = new Set(['Killed', 'Survived', 'NoCoverage', 'Timeout']);
const TIME_BUDGET_MS = 5 * 60_000;
const TERMINATION_WAIT_MS = 5000;
const ABORT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const REPORT_PATH = 'reports/mutation/mutation.json';
/** Enthält die Arbeitskopie und sperrt zugleich weitere Läufe im selben Arbeitsbaum. */
const LOCK_DIR = '.stryker-tmp';
const TEST_LIST = 'tests.json';
const TOOLS = ['@stryker-mutator/core', '@stryker-mutator/vitest-runner', 'vitest'];

/** Vergleicht die exakten Pins aus `package.json` mit den installierten Versionen. */
export function findVersionMismatches(pins, readInstalled) {
  return Object.entries(pins)
    .map(([name, pin]) => ({ name, pin, installed: readInstalled(name) }))
    .filter(({ pin, installed }) => pin !== installed)
    .map(({ name, pin, installed }) => `${name}: package.json ${pin}, installiert ${installed ?? 'fehlt'}`);
}

/** Namen aus `names`, die in `others` fehlen; gleiche Namen zählen einzeln. */
function namesNotIn(names, others) {
  const rest = [...others];
  return names.filter((name) => {
    const index = rest.indexOf(name);
    if (index !== -1) rest.splice(index, 1);
    return index === -1;
  });
}

/** Mutierter Quelltext; Zeilen und Spalten des Berichts zählen ab 1. */
function originalOf(source, { start, end }) {
  if (start.line !== end.line) return undefined;
  return source.split('\n')[start.line - 1]?.slice(start.column - 1, end.column - 1);
}

function findControlProblem(file, tests) {
  const control = file?.mutants.find((mutant) => mutant.replacement === '``'
    && originalOf(file.source, mutant.location) === CONTROL_ORIGINAL);
  if (!control) return 'Kontrollmutant fehlt: leere Rückgabe von toDiagnosticSignature.';
  const controlTest = tests.find(({ name }) => name.endsWith(CONTROL_TEST));
  if (control.status === 'Killed' && controlTest && control.killedBy?.includes(controlTest.id)) return undefined;
  return `Kontrollmutant nicht durch „${CONTROL_TEST}“ getötet, Status ${control.status}.`;
}

/** Prüft Umfang, Testausführung und Kontrollmutant eines Stryker-JSON-Berichts gegen die vollständige Testliste. */
export function evaluateReport(report, expectedTests) {
  const problems = [];
  const files = report.files ?? {};
  const checkScope = (label, actual, expected) => {
    if (actual.length !== 1 || actual[0] !== expected) {
      problems.push(`${label}: erwartet ${expected}, gefunden ${actual.join(', ') || 'keine'}.`);
    }
  };
  checkScope('Mutationsdateien', Object.keys(files), MUTATED_FILE);
  checkScope('Testdateien', Object.keys(report.testFiles ?? {}), TEST_FILE);

  const tests = report.testFiles?.[TEST_FILE]?.tests ?? [];
  if (tests.length === 0) problems.push('Der Lauf enthält keine Tests.');
  const testNames = tests.map(({ name }) => name);
  const missing = namesNotIn(expectedTests, testNames);
  const unexpected = namesNotIn(testNames, expectedTests);
  if (missing.length > 0 || unexpected.length > 0) {
    problems.push(`Testauswahl weicht ab: ${tests.length} von ${expectedTests.length} Tests erfasst, es fehlen: ${missing.join(', ') || 'keine'}; unerwartet: ${unexpected.join(', ') || 'keine'}.`);
  }

  const mutants = Object.values(files).flatMap((file) => file.mutants);
  const counts = { Killed: 0, Survived: 0, NoCoverage: 0, Timeout: 0, Fehler: 0 };
  for (const { status } of mutants) counts[REPORTED_STATUSES.has(status) ? status : 'Fehler'] += 1;
  if (counts.Fehler > 0) problems.push(`${counts.Fehler} Mutanten mit Fehlerstatus.`);

  const unexecuted = mutants.filter(({ status, testsCompleted }) => (
    (status === 'Killed' || status === 'Survived') && (testsCompleted ?? 0) === 0
  ));
  if (unexecuted.length > 0) problems.push(`${unexecuted.length} bewertete Mutanten ohne ausgeführten Test.`);

  const controlProblem = findControlProblem(files[MUTATED_FILE], tests);
  if (controlProblem) problems.push(controlProblem);

  return {
    problems,
    counts,
    testCount: tests.length,
    survivors: mutants.filter(({ status }) => status === 'Survived' || status === 'NoCoverage'),
  };
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function readInstalledVersion(root, name) {
  try {
    return readJson(join(root, 'node_modules', name, 'package.json')).version;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Kopiert die Eingaben und nennt den Commit samt der Kopien, die von ihm abweichen. */
function copyInputs(root, workDir) {
  for (const file of INPUT_FILES) {
    mkdirSync(dirname(join(workDir, file)), { recursive: true });
    copyFileSync(join(root, file), join(workDir, file));
  }
  const commit = runGit('-C', root, 'rev-parse', 'HEAD').trim();
  const tree = runGit('-C', root, 'ls-tree', '-r', commit, '--', ...INPUT_FILES);
  const hashes = runGit('-C', workDir, 'hash-object', '--', ...INPUT_FILES).trim().split('\n');
  return { commit, changed: INPUT_FILES.filter((file, index) => !tree.includes(`${hashes[index]}\t${file}\n`)) };
}

/** Namen aller Tests in der Schreibweise von StrykerJS; der JSON-Reporter nennt auch übersprungene. */
const readTestNames = (path) => readJson(path).testResults
  .flatMap(({ assertionResults }) => assertionResults.map(({ ancestorTitles, title }) => [...ancestorTitles, title].join(' > ')));

function acquireLock(workDir) {
  try {
    mkdirSync(workDir);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(
      `Ein Mutationstest läuft bereits. Nur wenn kein Aufruf dieses Skripts und kein Prozess von Vitest oder StrykerJS läuft, ${LOCK_DIR}/ löschen und neu starten.`,
      { cause: error },
    );
  }
}

/** Sendet ein Signal an die Prozessgruppe; `false` nur, wenn sie nachweislich keinen Prozess mehr enthält. */
function signalGroup(pid, signal) {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    // macOS meldet EPERM, solange die Gruppe nur noch beendete, nicht abgeholte Prozesse enthält.
    return error.code !== 'ESRCH';
  }
}

/** Beendet die Prozessgruppe; `false`, wenn ihr Ende bis `deadline` nicht bestätigt ist. */
async function terminateGroup(pid, deadline) {
  signalGroup(pid, 'SIGKILL');
  while (signalGroup(pid, 0)) {
    if (Date.now() > deadline) return false;
    await sleep(50);
  }
  return true;
}

/** Führt ein Werkzeug in eigener Prozessgruppe aus, damit ein Abbruch auch dessen Unterprozesse beendet. */
async function runTool({ name, args, cwd, endsAt, timeBudgetMs, terminationWaitMs }) {
  const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  let failure;
  let deadline;
  const waitExpired = Promise.withResolvers();
  const abort = (reason) => {
    failure ??= reason;
    deadline ??= Date.now() + terminationWaitMs;
    signalGroup(child.pid, 'SIGKILL');
    setTimeout(waitExpired.resolve, terminationWaitMs, []).unref();
  };
  const onSignal = (signal) => abort(`Abbruch durch ${signal}.`);
  const timer = setTimeout(abort, endsAt - Date.now(), `Zeitbudget von ${timeBudgetMs / 1000} s überschritten.`);
  for (const signal of ABORT_SIGNALS) process.on(signal, onSignal);
  try {
    // Endet das Werkzeug trotz SIGKILL nicht, ist `failure` durch den Abbruch bereits gesetzt.
    const [status, signal] = await Promise.race([once(child, 'exit'), waitExpired.promise]);
    if (status !== 0) failure ??= `${name} endete mit ${signal ?? status}.`;
  } catch (error) {
    failure = `${name} startet nicht: ${error.message}`;
  }
  clearTimeout(timer);
  try {
    const groupEnded = child.pid === undefined || await terminateGroup(child.pid, deadline ?? Date.now() + terminationWaitMs);
    return { failure, groupEnded };
  } finally {
    // Ein nicht beendbarer Prozess darf das Skript nicht offen halten.
    child.unref();
    for (const signal of ABORT_SIGNALS) process.off(signal, onSignal);
  }
}

/** Führt den Mutationstest im Arbeitsbaum `root` aus und wirft bei jedem nicht abgenommenen Lauf. */
export async function runMutationTest({
  root, timeBudgetMs = TIME_BUDGET_MS, terminationWaitMs = TERMINATION_WAIT_MS,
}) {
  // Ohne POSIX-Prozessgruppen ließe sich das Ende der Unterprozesse nicht bestätigen.
  if (process.platform === 'win32') throw new Error('Der Mutationstest läuft nicht unter Windows.');
  const workDir = join(root, LOCK_DIR);
  const reportFile = join(root, REPORT_PATH);
  acquireLock(workDir);
  let workDirInUse = false;
  const startedAt = Date.now();
  const run = async (name, output, script, ...args) => {
    const { failure, groupEnded } = await runTool({
      name,
      args: [join(root, 'node_modules', script), ...args],
      cwd: workDir,
      endsAt: startedAt + timeBudgetMs,
      timeBudgetMs,
      terminationWaitMs,
    });
    if (!groupEnded) {
      workDirInUse = true;
      throw new Error(`${failure ?? ''} Ein Unterprozess von ${name} läuft noch. Nach dessen Ende ${LOCK_DIR}/ löschen.`.trim());
    }
    if (failure) throw new Error(failure);
    if (!existsSync(join(workDir, output))) throw new Error(`${name} hat ${output} nicht geschrieben.`);
  };
  try {
    // Ein alter Bericht darf einen abgebrochenen Lauf nicht verdecken.
    rmSync(reportFile, { force: true });
    const { commit, changed } = copyInputs(root, workDir);
    const { devDependencies } = readJson(join(workDir, 'package.json'));
    const pins = Object.fromEntries(TOOLS.map((name) => [name, devDependencies[name]]));
    const mismatches = findVersionMismatches(pins, (name) => readInstalledVersion(root, name));
    if (mismatches.length > 0) throw new Error(`Werkzeugversionen weichen ab:\n${mismatches.join('\n')}`);
    await run(
      'Vitest', TEST_LIST, 'vitest/vitest.mjs', 'run', '--config', 'scripts/vitest.mutation.config.ts',
      '--reporter=default', '--reporter=json', `--outputFile.json=${TEST_LIST}`,
    );
    await run('StrykerJS', REPORT_PATH, '@stryker-mutator/core/bin/stryker.js', 'run', 'scripts/stryker.config.mjs');
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    mkdirSync(dirname(reportFile), { recursive: true });
    copyFileSync(join(workDir, REPORT_PATH), reportFile);

    const { problems, counts, testCount, survivors } = evaluateReport(readJson(reportFile), readTestNames(join(workDir, TEST_LIST)));
    const versions = TOOLS.map((name) => `${name} ${pins[name]}`).join(', ');
    const changes = changed.length === 0 ? '' : ` (mit lokalen Änderungen: ${changed.join(', ')})`;
    console.log([
      '',
      `Commit: ${commit}${changes}`,
      `Mutiert: ${MUTATED_FILE}`,
      `Getestet: ${TEST_FILE} (${testCount} Tests)`,
      `Versionen: Node ${process.versions.node}, ${versions}`,
      `Laufzeit: ${seconds} s`,
      ...Object.entries(counts).map(([status, count]) => `${status}: ${count}`),
      ...survivors.map(({ status, location, mutatorName, replacement }) => (
        `  ${status} ${MUTATED_FILE}:${location.start.line}:${location.start.column} ${mutatorName} → ${replacement}`
      )),
      `Bericht: ${REPORT_PATH}`,
    ].join('\n'));
    if (problems.length > 0) throw new Error(problems.join('\n'));
    console.log('Kontrollmutant getötet, Umfang bestätigt.');
  } finally {
    if (!workDirInUse) rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runMutationTest({ root: fileURLToPath(new URL('../', import.meta.url)) });
  } catch (error) {
    console.error(`\nMutationstest fehlgeschlagen: ${error.message}`);
    process.exitCode = 1;
  }
}
