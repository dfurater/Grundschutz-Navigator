#!/usr/bin/env node

// Der flache Guard-Checkout braucht beide Historien für den Drei-Punkt-Diff.
// Bei fehlenden SHAs (manueller Start), Fetch- oder Diff-Fehlern gilt full.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { getChangedFiles, validateGitSha } from './git-changed-files.mjs';

export const SCOPE_FULL = 'full';
export const SCOPE_DOCS_ONLY = 'docs_only';
export const SCOPE_MANIFEST_ONLY = 'manifest_only';

const MANIFEST_PATH = 'upstream-manifest.json';

function isDocsOnlyPath(file) {
  if (file === 'README.md') return true;
  if (!file.startsWith('docs/') || file === 'docs/REVIEW_INVARIANTS.md') return false;
  return file.endsWith('.md') || (file.startsWith('docs/assets/') && file.endsWith('.png'));
}

export function classifyChangedFiles(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) {
    return SCOPE_FULL;
  }

  if (changedFiles.length === 1 && changedFiles[0] === MANIFEST_PATH) {
    return SCOPE_MANIFEST_ONLY;
  }

  if (changedFiles.every(isDocsOnlyPath)) {
    return SCOPE_DOCS_ONLY;
  }

  return SCOPE_FULL;
}

export function fetchScopeCommits({ baseSha, headSha, execFile = execFileSync }) {
  const validatedBaseSha = validateGitSha(baseSha, 'PR_BASE_SHA');
  const validatedHeadSha = validateGitSha(headSha, 'PR_HEAD_SHA');
  for (const sha of [validatedBaseSha, validatedHeadSha]) {
    execFile('git', ['fetch', '--no-tags', 'origin', sha], {
      encoding: 'utf8',
    });
  }
}

export function determineScope({
  baseSha,
  headSha,
  fetchFn = fetchScopeCommits,
  execFile = execFileSync,
  diffFn = (refs) => getChangedFiles({ ...refs, regularOnly: true, execFile }),
} = {}) {
  try {
    fetchFn({ baseSha, headSha });
    const changedFiles = diffFn({ baseSha, headSha });
    return { scope: classifyChangedFiles(changedFiles), fallback: false };
  } catch (error) {
    return {
      scope: SCOPE_FULL,
      fallback: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function main() {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    throw new Error(
      'GITHUB_OUTPUT ist nicht gesetzt; der Entscheider kann sein Ergebnis nicht weitergeben.',
    );
  }

  const { scope, fallback, message } = determineScope({
    baseSha: process.env.PR_BASE_SHA,
    headSha: process.env.PR_HEAD_SHA,
  });

  appendFileSync(outputPath, `scope=${scope}\n`, 'utf8');
  if (fallback) {
    console.log(`::notice::Scope-Klassifikation fehlgeschlagen, Volllauf statt Skip: ${message}`);
  }
  console.log(`CI scope: ${scope}.`);
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'CI-Scope konnte nicht bestimmt werden.');
    process.exitCode = 1;
  }
}
