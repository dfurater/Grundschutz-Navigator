#!/usr/bin/env node

/*
 * Lokaler Vorlauf des Pflichtchecks `validate` (GSPP-812).
 *
 * `npm run preflight` führt ausgewählte Prüfungen des Workflows aus und
 * läuft nach einem Fehlschlag weiter, damit ein Lauf alle Befunde nennt. Der
 * Umfang folgt `classifyChangedFiles` wie in der CI. Die Vergleichsbasis ist
 * `origin/develop`; `npm run preflight -- --base origin/main` setzt eine andere.
 *
 * Ein vollständig grüner Lauf auf sauberem Arbeitsbaum legt den Tree-Hash von
 * HEAD unter `git rev-parse --git-path preflight-tree` ab. Die Datei liegt im
 * Git-Verzeichnis des jeweiligen Arbeitsbaums und wird nie committet.
 */

import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SCOPE_DOCS_ONLY, SCOPE_FULL, determineScope } from './ci-scope.mjs';
import { runGit } from './git-changed-files.mjs';

const always = () => true;
const unlessDocsOnly = (scope) => scope !== SCOPE_DOCS_ONLY;
const onlyFull = (scope) => scope === SCOPE_FULL;

export const PREFLIGHT_STEPS = [
  { script: 'verify-node-version', runs: always },
  { script: 'verify-oscal-schemas', runs: always },
  { script: 'review-policy:check', runs: always },
  { script: 'verify-documented-versions', runs: always },
  { script: 'lint', runs: always },
  { script: 'check:duplication', runs: always },
  { script: 'test:coverage', runs: always },
  { script: 'test:browser', runs: onlyFull },
  { script: 'build', runs: unlessDocsOnly },
  { script: 'check:deployment-manifest', args: ['--dist', 'dist'], runs: unlessDocsOnly },
];

/** `npm run`-Aufrufe aus `validate.yml`, die nur die CI ausführt, mit Grund. */
export const CI_ONLY = {
  'test:profile-resolution': 'lädt den BSI-Korpus und hängt nur vom Upstream-Pin ab',
  'verify-upstream-oscal': 'lädt das go-oscal-Binary für Linux',
  'test:browser:egress-negative': 'prüft den Egress-Guard selbst, nicht die Änderung',
  'test:browser:visual': 'braucht Docker mit dem gepinnten Playwright-Image',
};

/** Führt die Schritte des Umfangs aus und liefert die Namen der fehlgeschlagenen. */
export function runSteps(scope, run) {
  return PREFLIGHT_STEPS
    .filter((step) => step.runs(scope))
    .filter((step) => !run(step.script, step.args ?? []))
    .map((step) => step.script);
}

const git = (...args) => runGit(...args).trim();

const isClean = () => git('status', '--porcelain', '--untracked-files=normal') === '';

function resolveBase(base) {
  try {
    return git('rev-parse', '--verify', `${base}^{commit}`);
  } catch (cause) {
    throw new Error(`Vergleichsbasis ${base} fehlt lokal. Abhilfe: git fetch origin develop oder --base <Ref>.`, { cause });
  }
}

function main() {
  const stamp = git('rev-parse', '--path-format=absolute', '--git-path', 'preflight-tree');
  rmSync(stamp, { force: true });

  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Aufruf: npm run preflight');
  const baseIndex = process.argv.indexOf('--base');
  const base = baseIndex === -1 ? 'origin/develop' : process.argv[baseIndex + 1];
  if (!base) throw new Error('Aufruf: npm run preflight -- --base <Ref>');
  const baseSha = resolveBase(base);

  const tree = git('rev-parse', 'HEAD^{tree}');
  const startedClean = isClean();
  const scope = startedClean
    ? determineScope({
        baseSha,
        headSha: git('rev-parse', 'HEAD'),
        fetchFn: () => undefined, // Beide Commits liegen lokal vor.
        execFile: (_command, args) => runGit(...args),
      }).scope
    : SCOPE_FULL;
  console.log(`Preflight gegen ${base}, Umfang ${scope}.`);

  const failed = runSteps(scope, (script, args) => {
    console.log(`\n▶ npm run ${script}`);
    const result = spawnSync(process.execPath, [npm, 'run', script, '--', ...args], {
      stdio: 'inherit',
      env: { ...process.env, PREFLIGHT_BASE: base },
    });
    return result.status === 0;
  });

  if (failed.length > 0) {
    console.error(`\nPreflight fehlgeschlagen: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else if (startedClean && isClean() && git('rev-parse', 'HEAD^{tree}') === tree) {
    writeFileSync(stamp, `${tree}\n`);
    console.log(`\nPreflight grün: Alle ausgeführten Prüfungen (Umfang ${scope}) sind bestanden. Verbindlich ist der CI-Job validate.`);
  } else {
    console.log('\nPreflight grün, aber ohne Beleg für HEAD: Der Arbeitsbaum war nicht durchgehend sauber oder HEAD hat sich geändert. Verbindlich ist der CI-Job validate.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
