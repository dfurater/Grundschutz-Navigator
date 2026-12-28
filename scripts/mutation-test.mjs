#!/usr/bin/env node

/*
 * Optionaler lokaler Mutationstest für das OSCAL-Diagnosemodell (GSPP-859).
 *
 * Startet StrykerJS mit `scripts/stryker.config.mjs`, prüft den JSON-Bericht
 * und gibt jeden Status getrennt aus. Exit 1 bei abweichender Werkzeugversion,
 * bereits laufendem Mutationstest, Abbruch, Zeitüberschreitung, fehlendem
 * Bericht, falschem Umfang, Laufzeitfehlern oder nicht getötetem
 * Kontrollmutanten. Überlebende Mutanten sind ein Befund zum Einordnen und
 * ändern den Exit-Code nicht.
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { runGit } from './git-changed-files.mjs';

export const MUTATED_FILE = 'src/domain/oscalDiagnostics.ts';
export const TEST_FILE = 'src/domain/oscalDiagnostics.test.ts';
export const CONTROL_TEST = 'baut die Signatur aus Validatorpin, Code und Pfad';

const CONTROL_ORIGINAL = '`${validator.name}@${validator.version}|${code}|${path}`';
const REPORTED_STATUSES = new Set(['Killed', 'Survived', 'NoCoverage', 'Timeout']);
const TIME_BUDGET_MS = 5 * 60_000;
const TERMINATION_WAIT_MS = 5000;
const ABORT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const REPORT_PATH = 'reports/mutation/mutation.json';
/** Enthält die Sandbox und sperrt zugleich weitere Läufe im selben Arbeitsbaum. */
const LOCK_DIR = '.stryker-tmp';
const TOOLS = ['@stryker-mutator/core', '@stryker-mutator/vitest-runner', 'vitest'];

/** Vergleicht die exakten Pins aus `package.json` mit den installierten Versionen. */
export function findVersionMismatches(pins, readInstalled) {
  return Object.entries(pins)
    .map(([name, pin]) => ({ name, pin, installed: readInstalled(name) }))
    .filter(({ pin, installed }) => pin !== installed)
    .map(({ name, pin, installed }) => `${name}: package.json ${pin}, installiert ${installed ?? 'fehlt'}`);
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

/** Prüft Umfang, Testausführung und Kontrollmutant eines Stryker-JSON-Berichts. */
export function evaluateReport(report) {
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

function readGitState(root) {
  return {
    commit: runGit('-C', root, 'rev-parse', 'HEAD').trim(),
    changes: runGit('-C', root, 'status', '--porcelain'),
    // Der Status bleibt gleich, wenn sich eine schon geänderte Datei erneut ändert.
    contents: runGit('-C', root, 'diff', '--no-ext-diff', 'HEAD'),
  };
}

function acquireLock(lockDir) {
  try {
    mkdirSync(lockDir);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(
      `Ein Mutationstest läuft bereits. Läuft weder der bisherige Aufruf noch ein Prozess von StrykerJS mehr, ${LOCK_DIR}/ löschen und neu starten.`,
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

/** Führt StrykerJS in eigener Prozessgruppe aus, damit ein Abbruch auch dessen Unterprozesse beendet. */
async function runStryker(root, timeBudgetMs, terminationWaitMs) {
  const child = spawn(
    process.execPath,
    ['node_modules/@stryker-mutator/core/bin/stryker.js', 'run', 'scripts/stryker.config.mjs'],
    { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], detached: true },
  );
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
  const timer = setTimeout(abort, timeBudgetMs, `Zeitbudget von ${timeBudgetMs / 1000} s überschritten.`);
  for (const signal of ABORT_SIGNALS) process.on(signal, onSignal);
  try {
    // Endet StrykerJS trotz SIGKILL nicht, ist `failure` durch den Abbruch bereits gesetzt.
    const [status, signal] = await Promise.race([once(child, 'exit'), waitExpired.promise]);
    if (status !== 0) failure ??= `StrykerJS endete mit ${signal ?? status}.`;
  } catch (error) {
    failure = `StrykerJS startet nicht: ${error.message}`;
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
  const { devDependencies } = readJson(join(root, 'package.json'));
  const pins = Object.fromEntries(TOOLS.map((name) => [name, devDependencies[name]]));
  const mismatches = findVersionMismatches(pins, (name) => readInstalledVersion(root, name));
  if (mismatches.length > 0) throw new Error(`Werkzeugversionen weichen ab:\n${mismatches.join('\n')}`);

  const lockDir = join(root, LOCK_DIR);
  const reportFile = join(root, REPORT_PATH);
  acquireLock(lockDir);
  let sandboxInUse = false;
  try {
    // Ein alter Bericht darf einen abgebrochenen Lauf nicht verdecken.
    rmSync(reportFile, { force: true });
    const before = readGitState(root);
    const sources = [MUTATED_FILE, TEST_FILE].map((file) => readFileSync(join(root, file), 'utf8'));
    const startedAt = Date.now();
    const { failure, groupEnded } = await runStryker(root, timeBudgetMs, terminationWaitMs);
    if (!groupEnded) {
      sandboxInUse = true;
      throw new Error(`${failure ?? ''} Ein Unterprozess von StrykerJS läuft noch. Nach dessen Ende ${LOCK_DIR}/ löschen.`.trim());
    }
    if (failure) throw new Error(failure);
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const after = readGitState(root);
    const report = readJson(reportFile);
    // Der Bericht enthält den geprüften Quelltext und zeigt auch einen Zwischenstand, der nach dem Lauf wieder fehlt.
    const testedSources = [report.files?.[MUTATED_FILE]?.source, report.testFiles?.[TEST_FILE]?.source];
    const changedDuringRun = !isDeepStrictEqual(after, before) || !isDeepStrictEqual(testedSources, sources);

    const { problems, counts, testCount, survivors } = evaluateReport(report);
    const versions = TOOLS.map((name) => `${name} ${pins[name]}`).join(', ');
    const dirty = before.changes === '' ? '' : ' (Arbeitsbaum mit lokalen Änderungen)';
    console.log([
      '',
      `Commit: ${before.commit}${dirty}`,
      ...(changedDuringRun
        ? ['Warnung: Commit oder Arbeitsbaum haben sich während des Laufs geändert; das Ergebnis ist keinem Stand sicher zuzuordnen.']
        : []),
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
    if (!sandboxInUse) rmSync(lockDir, { recursive: true, force: true });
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
