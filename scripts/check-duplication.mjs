#!/usr/bin/env node

/*
 * Lokale Vorprüfung der Duplikatbedingung des SonarCloud-Quality-Gates
 * (höchstens 3 % Duplikate im neuen Code).
 *
 * Hier zählt jscpd, welcher Anteil der gegenüber der Merge-Basis hinzugefügten
 * Zeilen in einem Duplikat liegt. MIN_TOKENS und FAIL_PERCENT sind an 36 Commits
 * mit bekanntem Sonar-Wert kalibriert (GSPP-812): Beide roten Stände (17,9 %
 * und 4,2 %) schlagen fehl, dazu einer der 34 grünen (Sonar 2,7 %, hier 4,9 %).
 * jscpd zählt Tokens anders als Sonar und liegt bis zu 2,5 Prozentpunkte zu
 * hoch; zwischen SONAR_LIMIT_PERCENT und FAIL_PERCENT gibt es deshalb nur einen
 * Hinweis.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runGit } from './git-changed-files.mjs';
import { NotRegularFileError, readRegularFileNoFollowSync } from './regularFileRead.mjs';

export const SONAR_LIMIT_PERCENT = 3;
export const FAIL_PERCENT = 4;
const MIN_TOKENS = 120;
const MIN_LINES = 10;
const SOURCE_FILES = /\.(tsx?|mjs|js)$/;

export function readCpdExclusions(properties) {
  const match = /^sonar\.cpd\.exclusions=(.*)$/m.exec(properties);
  return match ? match[1].split(',').map((entry) => entry.trim()).filter(Boolean) : [];
}

function readTargetPath(header) {
  if (header.startsWith('+++ "')) throw new Error(`Dateiname mit Sonderzeichen wird nicht unterstützt: ${header.slice(4)}`);
  // Hinter einen Pfad mit Leerzeichen setzt Git einen Tabulator.
  return header.replace(/^\+\+\+ (?:b\/)?/, '').replace(/\t$/, '');
}

/** Liest `git diff -U0` als Map von Pfad auf die Nummern der hinzugefügten Zeilen. */
export function parseAddedLines(diff) {
  const added = new Map();
  let lines;
  let hunkLines = 0;
  for (const line of diff.split('\n')) {
    // Zeilen im Hunk sind Inhalt, auch wenn sie wie ein Dateikopf aussehen.
    if (hunkLines > 0) {
      if (!line.startsWith('\\')) hunkLines -= 1;
      continue;
    }
    if (line.startsWith('+++ ')) {
      lines = [];
      added.set(readTargetPath(line), lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[2]);
    const count = Number(hunk[3] ?? 1);
    hunkLines = Number(hunk[1] ?? 1) + count;
    for (let offset = 0; offset < count; offset += 1) lines.push(start + offset);
  }
  added.delete('/dev/null');
  return added;
}

/** Nummeriert die Zeilen eines Dateiinhalts; ein leerer Inhalt hat keine. */
export function listLineNumbers(content) {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((_line, index) => index + 1);
}

/** Verschneidet die hinzugefügten Zeilen mit den von jscpd gemeldeten Duplikaten. */
export function measureNewDuplication(addedLines, duplicates) {
  const gitPath = (file) => ({ ...file, name: file.name.replaceAll('\\', '/') });
  const sides = duplicates.flatMap(({ firstFile, secondFile }) => {
    const first = gitPath(firstFile);
    const second = gitPath(secondFile);
    return [{ own: first, other: second }, { own: second, other: first }];
  });
  const findings = new Set();
  let newLines = 0;
  let duplicatedLines = 0;

  for (const [file, lines] of addedLines) {
    const hits = new Set();
    for (const { own, other } of sides.filter((side) => side.own.name === file)) {
      const touched = lines.filter((line) => line >= own.start && line <= own.end);
      for (const line of touched) hits.add(line);
      if (touched.length > 0) {
        findings.add(`${own.name}:${own.start}-${own.end} = ${other.name}:${other.start}-${other.end}`);
      }
    }
    newLines += lines.length;
    duplicatedLines += hits.size;
  }

  const percent = newLines === 0 ? 0 : (100 * duplicatedLines) / newLines;
  return { newLines, duplicatedLines, percent, findings: [...findings] };
}

function runJscpd(ignored) {
  const output = mkdtempSync(join(tmpdir(), 'gspp-duplication-'));
  try {
    execFileSync(
      process.execPath,
      [
        'node_modules/jscpd/run-jscpd.js',
        '.',
        '--min-tokens', String(MIN_TOKENS),
        '--min-lines', String(MIN_LINES),
        // jscpd überspringt größere Dateien ohne Meldung. 4 GB liegen über den 2 GiB, die `readFileSync` höchstens liest.
        '--max-lines', '1000000000',
        '--max-size', '4gb',
        '--mode', 'weak',
        '--ignore-literals',
        '--format', 'typescript,tsx,javascript',
        '--ignore', ignored.join(','),
        '--reporters', 'json',
        '--output', output,
        '--silent',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    return JSON.parse(readFileSync(join(output, 'jscpd-report.json'), 'utf8')).duplicates;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

function main() {
  const base = process.env.PREFLIGHT_BASE ?? 'origin/develop';
  const mergeBase = runGit('merge-base', base, 'HEAD').trim();
  const exclusions = readCpdExclusions(readFileSync('sonar-project.properties', 'utf8'));

  // Die Optionen überstimmen eine persönliche Git-Konfiguration, die das Ausgabeformat ändert.
  const added = parseAddedLines(runGit(
    '-c', 'core.quotePath=false', 'diff', '-U0', '--inter-hunk-context=0', '--no-color', '--no-renames',
    '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', mergeBase, '--',
  ));
  const ignored = ['public/**', '.worktrees/**', ...exclusions];
  const isMeasured = (file) => SOURCE_FILES.test(file) && !ignored.some((pattern) => matchesGlob(file, pattern));
  for (const file of added.keys()) {
    if (!isMeasured(file)) added.delete(file);
  }
  // `git diff` kennt ungetrackte Dateien nicht, jscpd misst sie mit.
  for (const file of runGit('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(isMeasured)) {
    try {
      added.set(file, listLineNumbers(readRegularFileNoFollowSync(file).toString('utf8')));
    } catch (error) {
      if (!(error instanceof NotRegularFileError)) throw error;
    }
  }

  const hasNewLines = [...added.values()].some((lines) => lines.length > 0);
  const { newLines, duplicatedLines, percent, findings } = measureNewDuplication(added, hasNewLines ? runJscpd(ignored) : []);
  console.log(`Duplikate im neuen Code: ${percent.toFixed(1)} % (${duplicatedLines} von ${newLines} Zeilen gegenüber ${base}).`);
  if (percent <= SONAR_LIMIT_PERCENT) return;

  for (const finding of findings) console.log(`  ${finding}`);
  if (percent > FAIL_PERCENT) {
    console.error(`Über ${FAIL_PERCENT} %: SonarCloud lehnt den Stand voraussichtlich ab (Grenze ${SONAR_LIMIT_PERCENT} %).`);
    process.exitCode = 1;
  } else {
    console.log(`Hinweis: nahe an SonarClouds Grenze von ${SONAR_LIMIT_PERCENT} %.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
