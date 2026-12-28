#!/usr/bin/env node

/*
 * Optionaler lokaler Mutationstest für das OSCAL-Diagnosemodell (GSPP-859).
 *
 * Startet StrykerJS mit `scripts/stryker.config.mjs`, prüft den JSON-Bericht
 * und gibt jeden Status getrennt aus. Exit 1 bei abweichender Werkzeugversion,
 * Zeitüberschreitung, fehlendem Bericht, falschem Umfang, Laufzeitfehlern oder
 * nicht getötetem Kontrollmutanten. Überlebende Mutanten sind ein Befund zum
 * Einordnen und ändern den Exit-Code nicht.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runGit } from './git-changed-files.mjs';

export const MUTATED_FILE = 'src/domain/oscalDiagnostics.ts';
export const TEST_FILE = 'src/domain/oscalDiagnostics.test.ts';
export const CONTROL_TEST = 'baut die Signatur aus Validatorpin, Code und Pfad';

const CONTROL_ORIGINAL = '`${validator.name}@${validator.version}|${code}|${path}`';
const REPORTED_STATUSES = new Set(['Killed', 'Survived', 'NoCoverage', 'Timeout']);
const TIME_BUDGET_MS = 5 * 60_000;
const REPO_ROOT = new URL('../', import.meta.url);
const REPORT_PATH = 'reports/mutation/mutation.json';
const TEMP_DIR = '.stryker-tmp';
const TOOLS = ['@stryker-mutator/core', '@stryker-mutator/vitest-runner', 'vitest'];

/** Vergleicht die exakten Pins aus `package.json` mit den installierten Versionen. */
export function findVersionMismatches(pins, readInstalled) {
  return Object.entries(pins)
    .map(([name, pin]) => ({ name, pin, installed: readInstalled(name) }))
    .filter(({ pin, installed }) => pin !== installed)
    .map(({ name, pin, installed }) => `${name}: package.json ${pin}, installiert ${installed ?? 'fehlt'}`);
}

/** Fehlertext eines `spawnSync`-Ergebnisses; `undefined` bei erfolgreichem Lauf. */
export function describeRunFailure({ error, status, signal }) {
  if (error?.code === 'ETIMEDOUT') return 'Zeitbudget von fünf Minuten überschritten.';
  if (error) return `StrykerJS startet nicht: ${error.message}`;
  return status === 0 ? undefined : `StrykerJS endete mit ${signal ?? status}.`;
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
  const checkScope = (label, actual, expected) => {
    if (actual.length !== 1 || actual[0] !== expected) {
      problems.push(`${label}: erwartet ${expected}, gefunden ${actual.join(', ') || 'keine'}.`);
    }
  };
  checkScope('Mutationsdateien', Object.keys(report.files), MUTATED_FILE);
  checkScope('Testdateien', Object.keys(report.testFiles ?? {}), TEST_FILE);

  const tests = report.testFiles?.[TEST_FILE]?.tests ?? [];
  if (tests.length === 0) problems.push('Der Lauf enthält keine Tests.');

  const mutants = Object.values(report.files).flatMap((file) => file.mutants);
  const counts = { Killed: 0, Survived: 0, NoCoverage: 0, Timeout: 0, Fehler: 0 };
  for (const { status } of mutants) counts[REPORTED_STATUSES.has(status) ? status : 'Fehler'] += 1;
  if (counts.Fehler > 0) problems.push(`${counts.Fehler} Mutanten mit Fehlerstatus.`);

  const unexecuted = mutants.filter(({ status, testsCompleted }) => (
    (status === 'Killed' || status === 'Survived') && (testsCompleted ?? 0) === 0
  ));
  if (unexecuted.length > 0) problems.push(`${unexecuted.length} bewertete Mutanten ohne ausgeführten Test.`);

  const controlProblem = findControlProblem(report.files[MUTATED_FILE], tests);
  if (controlProblem) problems.push(controlProblem);

  return {
    problems,
    counts,
    testCount: tests.length,
    survivors: mutants.filter(({ status }) => status === 'Survived' || status === 'NoCoverage'),
  };
}

const readJson = (path) => JSON.parse(readFileSync(new URL(path, REPO_ROOT), 'utf8'));

function readInstalledVersion(name) {
  try {
    return readJson(`node_modules/${name}/package.json`).version;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function main() {
  const { devDependencies } = readJson('package.json');
  const pins = Object.fromEntries(TOOLS.map((name) => [name, devDependencies[name]]));
  const mismatches = findVersionMismatches(pins, readInstalledVersion);
  if (mismatches.length > 0) throw new Error(`Werkzeugversionen weichen ab:\n${mismatches.join('\n')}`);

  // Ein alter Bericht darf einen abgebrochenen Lauf nicht verdecken.
  rmSync(new URL(REPORT_PATH, REPO_ROOT), { force: true });
  const startedAt = Date.now();
  const run = spawnSync(
    process.execPath,
    ['node_modules/@stryker-mutator/core/bin/stryker.js', 'run', 'scripts/stryker.config.mjs'],
    { cwd: REPO_ROOT, stdio: 'inherit', timeout: TIME_BUDGET_MS },
  );
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const failure = describeRunFailure(run);
  if (failure) {
    // Nach einem Abbruch kann die Sandbox stehen bleiben; `npm run test` würde ihre Testkopie einsammeln.
    rmSync(new URL(TEMP_DIR, REPO_ROOT), { recursive: true, force: true });
    throw new Error(failure);
  }

  const { problems, counts, testCount, survivors } = evaluateReport(readJson(REPORT_PATH));
  const versions = TOOLS.map((name) => `${name} ${pins[name]}`).join(', ');
  const dirty = runGit('status', '--porcelain').trim() === '' ? '' : ' (Arbeitsbaum mit lokalen Änderungen)';
  console.log([
    '',
    `Commit: ${runGit('rev-parse', 'HEAD').trim()}${dirty}`,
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`\nMutationstest fehlgeschlagen: ${error.message}`);
    process.exitCode = 1;
  }
}
